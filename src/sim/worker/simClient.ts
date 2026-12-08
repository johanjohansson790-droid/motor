import type { DynoRunOptions } from '../dyno/dynamometer';
import type {
  AmbientConditions,
  BsfcContourMap,
  ChallengeEvaluation,
  DurabilityDutyProfileId,
  DurabilitySensitivityItem,
  DurabilityTestOptions,
  DurabilityTestResult,
  DynoSweepResult,
  DynoTestRun,
  EngineConfig,
  RouteId,
  VehicleConfig,
  VehicleRunOptions,
  VehicleRunResult,
  WiebeCycleOptions,
  WiebeCycleResult,
} from '../types';
import type { SimWorkerRequest, SimWorkerResponse } from './simWorker';

const DEFAULT_AMBIENT: AmbientConditions = {
  pressurePa: 101_325,
  temperatureK: 298.15,
};

/**
 * Thrown when a slotted simulation job is superseded by a newer request,
 * explicitly cancelled via `cancelSlot(slot)`, or aborted via `AbortSignal`.
 * Never triggers synchronous main-thread fallback execution.
 */
export class SimAbortError extends Error {
  public readonly slot?: string;

  public constructor(message = 'Simulation job aborted or superseded.', slot?: string) {
    super(message);
    this.name = 'SimAbortError';
    this.slot = slot;
    Object.setPrototypeOf(this, SimAbortError.prototype);
  }
}

export interface SimCallOptions {
  /** Optional single-flight latest-wins slot key (at most 1 active + 1 latest queued job per slot). */
  slot?: string;
  /** Optional AbortSignal to cancel this job cleanly with SimAbortError. */
  signal?: AbortSignal;
}

export type SimCallArg = SimCallOptions | string;

type SimRequestPayload =
  | Omit<Extract<SimWorkerRequest, { type: 'wot_sweep' }>, 'id'>
  | Omit<Extract<SimWorkerRequest, { type: 'dyno_run' }>, 'id'>
  | Omit<Extract<SimWorkerRequest, { type: 'bsfc_map' }>, 'id'>
  | Omit<Extract<SimWorkerRequest, { type: 'vehicle_run' }>, 'id'>
  | Omit<Extract<SimWorkerRequest, { type: 'durability_test' }>, 'id'>
  | Omit<Extract<SimWorkerRequest, { type: 'durability_sensitivity' }>, 'id'>
  | Omit<Extract<SimWorkerRequest, { type: 'wiebe_cycle' }>, 'id'>
  | Omit<Extract<SimWorkerRequest, { type: 'evaluate_challenge' }>, 'id'>;

interface InternalJob<T = unknown> {
  slot?: string;
  payload: SimRequestPayload;
  fallback: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
  aborted: boolean;
  settled: boolean;
  retriesUsed: number;
  workerMsgId: number | null;
  cleanupSignal?: () => void;
}

interface SlotState {
  active: InternalJob | null;
  queued: InternalJob | null;
}

export type WorkerFactory = () => Worker | null;

function normalizeCallOptions(arg?: SimCallArg): SimCallOptions {
  if (!arg) return {};
  return typeof arg === 'string' ? { slot: arg } : arg;
}

/**
 * Typed async client over the Simulation Web Worker.
 * - Zero static runtime imports of heavy solvers (main UI bundle stays free of physics engines).
 * - Dynamic `await import(...)` fallback ONLY when Web Workers are unavailable (e.g. Node/Vitest).
 * - Single-flight latest-wins slot coalescing (<= 1 active + <= 1 pending per slot).
 * - Bounded worker auto-restart (up to 2 retries on `onerror`); never silently falls back to
 *   main-thread sync execution on genuine simulation errors or `SimAbortError`.
 */
export class SimulationWorkerClient {
  private static readonly MAX_WORKER_RESTARTS = 2;

  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, InternalJob>();
  private slots = new Map<string, SlotState>();
  private workerAvailable = true;
  private workerPermanentlyFailed = false;
  private workerCrashCount = 0;
  private readonly workerFactory?: WorkerFactory;

  public constructor(workerFactory?: WorkerFactory) {
    this.workerFactory = workerFactory;
  }

  private createWorkerInstance(): Worker | null {
    if (this.workerFactory) {
      return this.workerFactory();
    }
    if (typeof Worker === 'undefined') {
      return null;
    }
    // Keep literal `new URL('./simWorker.ts', import.meta.url)` so Vite bundles the worker chunk cleanly.
    return new Worker(new URL('./simWorker.ts', import.meta.url), {
      type: 'module',
    });
  }

  private ensureWorker(): Worker | null {
    if (!this.workerAvailable || this.workerPermanentlyFailed) {
      return null;
    }
    if (!this.worker) {
      try {
        const instance = this.createWorkerInstance();
        if (!instance) {
          this.workerAvailable = false;
          return null;
        }
        instance.onmessage = (event: MessageEvent<SimWorkerResponse>) => {
          this.handleWorkerMessage(event.data);
        };
        instance.onerror = (event: ErrorEvent) => {
          const reason =
            typeof event?.message === 'string' && event.message.length > 0
              ? event.message
              : 'Simulation worker encountered an unhandled runtime error.';
          this.handleWorkerCrash(instance, reason);
        };
        instance.onmessageerror = () => {
          this.handleWorkerCrash(
            instance,
            'Simulation worker message serialization/deserialization failed.',
          );
        };
        this.worker = instance;
      } catch {
        this.workerAvailable = false;
        return null;
      }
    }
    return this.worker;
  }

  private handleWorkerMessage(msg: SimWorkerResponse): void {
    if (!msg || typeof msg.id !== 'number') return;
    const job = this.pending.get(msg.id);
    if (!job) return;

    this.pending.delete(msg.id);
    job.workerMsgId = null;
    // Worker processed a message cleanly -> reset consecutive crash counter
    this.workerCrashCount = 0;

    if (!job.settled) {
      job.settled = true;
      job.cleanupSignal?.();
      job.cleanupSignal = undefined;
      if (msg.type === 'error') {
        job.reject(new Error(msg.message));
      } else {
        job.resolve(msg.result);
      }
    }

    this.finishJob(job);
  }

  private handleWorkerCrash(crashedWorker: Worker, reason: string): void {
    // Ignore stale error events from an already-terminated worker instance
    if (this.worker !== crashedWorker) {
      return;
    }

    try {
      crashedWorker.terminate();
    } catch {
      // Ignore termination errors
    }
    this.worker = null;

    const inFlightJobs = Array.from(this.pending.values());
    this.pending.clear();
    for (const job of inFlightJobs) {
      job.workerMsgId = null;
    }

    this.workerCrashCount += 1;
    const canRestart = this.workerCrashCount <= SimulationWorkerClient.MAX_WORKER_RESTARTS;
    if (!canRestart) {
      this.workerAvailable = false;
      this.workerPermanentlyFailed = true;
    }

    for (const job of inFlightJobs) {
      if (job.aborted || job.settled) {
        this.finishJob(job);
        continue;
      }

      if (canRestart && job.retriesUsed < SimulationWorkerClient.MAX_WORKER_RESTARTS) {
        job.retriesUsed += 1;
        this.dispatchOnWorkerOrFail(job, reason);
      } else {
        this.settleReject(
          job,
          new Error(
            `Simulation worker failed after ${this.workerCrashCount} crash(es): ${reason}`,
          ),
        );
        this.finishJob(job);
      }
    }
  }

  private settleReject(job: InternalJob, err: Error): void {
    if (job.settled) return;
    job.settled = true;
    job.cleanupSignal?.();
    job.cleanupSignal = undefined;
    job.reject(err);
  }

  private abortJob(job: InternalJob, err: SimAbortError): void {
    job.aborted = true;
    this.settleReject(job, err);
  }

  private finishJob(job: InternalJob): void {
    if (!job.slot) return;
    const slotState = this.slots.get(job.slot);
    if (!slotState || slotState.active !== job) return;

    slotState.active = null;

    while (slotState.queued) {
      const next = slotState.queued;
      slotState.queued = null;
      if (!next.aborted && !next.settled) {
        slotState.active = next;
        this.startJob(next);
        return;
      }
    }

    this.slots.delete(job.slot);
  }

  private dispatchOnWorkerOrFail(job: InternalJob, crashReason?: string): void {
    const worker = this.ensureWorker();
    if (!worker) {
      this.settleReject(
        job,
        new Error(
          crashReason
            ? `Simulation worker could not restart: ${crashReason}`
            : 'Simulation worker is unavailable after repeated crashes.',
        ),
      );
      this.finishJob(job);
      return;
    }

    const id = this.nextId++;
    job.workerMsgId = id;
    this.pending.set(id, job);
    const req = { ...job.payload, id } as SimWorkerRequest;
    try {
      worker.postMessage(req);
    } catch (err) {
      this.pending.delete(id);
      job.workerMsgId = null;
      this.settleReject(
        job,
        err instanceof Error ? err : new Error(String(err)),
      );
      this.finishJob(job);
    }
  }

  private startJob(job: InternalJob): void {
    if (job.aborted || job.settled) {
      this.finishJob(job);
      return;
    }

    if (this.workerPermanentlyFailed) {
      this.settleReject(
        job,
        new Error('Simulation worker is unavailable after repeated crashes.'),
      );
      this.finishJob(job);
      return;
    }

    const worker = this.ensureWorker();
    if (worker) {
      this.dispatchOnWorkerOrFail(job);
      return;
    }

    // No-Worker environment fallback (e.g. Node/Vitest) via dynamic import
    void this.runNoWorkerFallback(job);
  }

  private async runNoWorkerFallback(job: InternalJob): Promise<void> {
    try {
      // Yield one microtask so synchronous bursts on the same slot coalesce before running heavy solvers.
      await Promise.resolve();
      if (job.aborted || job.settled) {
        return;
      }
      const result = await job.fallback();
      if (!job.aborted && !job.settled) {
        job.settled = true;
        job.cleanupSignal?.();
        job.cleanupSignal = undefined;
        job.resolve(result);
      }
    } catch (err) {
      if (!job.aborted && !job.settled) {
        this.settleReject(
          job,
          err instanceof Error ? err : new Error(String(err)),
        );
      }
    } finally {
      this.finishJob(job);
    }
  }

  private enqueue<T>(
    payload: SimRequestPayload,
    fallback: () => Promise<T>,
    callArg?: SimCallArg,
  ): Promise<T> {
    const { slot, signal } = normalizeCallOptions(callArg);

    if (signal?.aborted) {
      return Promise.reject(new SimAbortError('Simulation job aborted by signal.', slot));
    }

    return new Promise<T>((resolve, reject) => {
      const job: InternalJob<T> = {
        slot,
        payload,
        fallback,
        resolve,
        reject,
        aborted: false,
        settled: false,
        retriesUsed: 0,
        workerMsgId: null,
      };

      if (signal) {
        const onAbort = () => {
          const abortErr = new SimAbortError('Simulation job aborted by signal.', slot);
          if (slot) {
            const slotState = this.slots.get(slot);
            if (slotState && slotState.queued === (job as InternalJob)) {
              slotState.queued = null;
              if (!slotState.active) {
                this.slots.delete(slot);
              }
            }
          }
          this.abortJob(job as InternalJob, abortErr);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        job.cleanupSignal = () => signal.removeEventListener('abort', onAbort);
      }

      if (!slot) {
        this.startJob(job as InternalJob);
        return;
      }

      let slotState = this.slots.get(slot);
      if (!slotState) {
        slotState = { active: null, queued: null };
        this.slots.set(slot, slotState);
      }

      if (slotState.queued) {
        const supersededQueued = slotState.queued;
        slotState.queued = null;
        this.abortJob(
          supersededQueued,
          new SimAbortError(`Superseded by newer job in slot "${slot}".`, slot),
        );
      }

      if (slotState.active) {
        if (!slotState.active.aborted) {
          this.abortJob(
            slotState.active,
            new SimAbortError(`Superseded by newer job in slot "${slot}".`, slot),
          );
        }
        slotState.queued = job as InternalJob;
      } else {
        slotState.active = job as InternalJob;
        this.startJob(job as InternalJob);
      }
    });
  }

  /**
   * Cancels any active and queued job in the specified slot with `SimAbortError`.
   */
  public cancelSlot(slot: string): void {
    const slotState = this.slots.get(slot);
    if (!slotState) return;

    if (slotState.queued) {
      const queued = slotState.queued;
      slotState.queued = null;
      this.abortJob(queued, new SimAbortError(`Simulation slot "${slot}" cancelled.`, slot));
    }

    if (slotState.active && !slotState.active.aborted) {
      this.abortJob(
        slotState.active,
        new SimAbortError(`Simulation slot "${slot}" cancelled.`, slot),
      );
    }

    if (!slotState.active && !slotState.queued) {
      this.slots.delete(slot);
    }
  }

  public runSweepAsync(
    config: EngineConfig,
    ambient: AmbientConditions = DEFAULT_AMBIENT,
    stepRpm = 50,
    callOptions?: SimCallArg,
  ): Promise<DynoSweepResult> {
    return this.enqueue(
      {
        type: 'wot_sweep',
        config,
        ambient,
        stepRpm,
      },
      async () => {
        const { runWotSweep } = await import('../dyno/dynamometer');
        return runWotSweep(config, ambient, stepRpm);
      },
      callOptions,
    );
  }

  public runDynoTestAsync(
    config: EngineConfig,
    options: DynoRunOptions,
    callOptions?: SimCallArg,
  ): Promise<DynoTestRun> {
    return this.enqueue(
      {
        type: 'dyno_run',
        config,
        options,
      },
      async () => {
        const { runDynamometerTest } = await import('../dyno/dynamometer');
        return runDynamometerTest(config, options);
      },
      callOptions,
    );
  }

  public generateBsfcMapAsync(
    config: EngineConfig,
    ambient: AmbientConditions = DEFAULT_AMBIENT,
    rpmCols = 19,
    bmepRows = 14,
    callOptions?: SimCallArg,
  ): Promise<BsfcContourMap> {
    return this.enqueue(
      {
        type: 'bsfc_map',
        config,
        ambient,
        rpmCols,
        bmepRows,
      },
      async () => {
        const { generateBsfcContourMap } = await import('../dyno/bsfcMap');
        return generateBsfcContourMap(config, ambient, rpmCols, bmepRows);
      },
      callOptions,
    );
  }

  public runVehicleTestAsync(
    config: EngineConfig,
    vehicle: VehicleConfig,
    routeId: RouteId,
    options?: Omit<VehicleRunOptions, 'onPhysicsStep'>,
    callOptions?: SimCallArg,
  ): Promise<VehicleRunResult> {
    return this.enqueue(
      {
        type: 'vehicle_run',
        config,
        vehicle,
        routeId,
        options,
      },
      async () => {
        const { runVehicleSimulation } = await import('../vehicle/vehicleSim');
        return runVehicleSimulation(config, vehicle, routeId, options);
      },
      callOptions,
    );
  }

  public runDurabilityTestAsync(
    config: EngineConfig,
    options: DurabilityTestOptions,
    callOptions?: SimCallArg,
  ): Promise<DurabilityTestResult> {
    return this.enqueue(
      {
        type: 'durability_test',
        config,
        options,
      },
      async () => {
        const { runDurabilityTest } = await import('../durability/durabilityTest');
        return runDurabilityTest(config, options);
      },
      callOptions,
    );
  }

  public computeDurabilitySensitivityAsync(
    config: EngineConfig,
    dutyProfile: DurabilityDutyProfileId,
    ambient?: AmbientConditions,
    callOptions?: SimCallArg,
  ): Promise<DurabilitySensitivityItem[]> {
    return this.enqueue(
      {
        type: 'durability_sensitivity',
        config,
        dutyProfile,
        ambient,
      },
      async () => {
        const { computeDurabilitySensitivity } = await import('../durability/durabilityTest');
        return computeDurabilitySensitivity(config, dutyProfile, ambient);
      },
      callOptions,
    );
  }

  public runWiebeCycleAsync(
    config: EngineConfig,
    rpm: number,
    throttle: number,
    ambient: AmbientConditions = DEFAULT_AMBIENT,
    options?: WiebeCycleOptions,
    callOptions?: SimCallArg,
  ): Promise<WiebeCycleResult> {
    return this.enqueue(
      {
        type: 'wiebe_cycle',
        config,
        rpm,
        throttle,
        ambient,
        options,
      },
      async () => {
        const { simulateWiebeCycle } = await import('../thermodynamics/wiebeLevel3');
        return simulateWiebeCycle(config, rpm, throttle, ambient, options);
      },
      callOptions,
    );
  }

  public evaluateChallengeAsync(
    challengeId: string,
    config: EngineConfig,
    sweep?: DynoSweepResult,
    callOptions?: SimCallArg,
  ): Promise<ChallengeEvaluation> {
    return this.enqueue(
      {
        type: 'evaluate_challenge',
        challengeId,
        config,
        sweep,
      },
      async () => {
        const [{ ENGINEERING_CHALLENGES }, { runWotSweep }] = await Promise.all([
          import('../challenges/challenges'),
          import('../dyno/dynamometer'),
        ]);
        const challenge = ENGINEERING_CHALLENGES.find((c) => c.id === challengeId);
        if (!challenge) {
          throw new Error(`Unknown challenge id: ${challengeId}`);
        }
        return challenge.evaluate(config, sweep ?? runWotSweep(config));
      },
      callOptions,
    );
  }

  public isUsingWorker(): boolean {
    return this.worker !== null && this.workerAvailable && !this.workerPermanentlyFailed;
  }

  public terminate(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore termination errors
      }
      this.worker = null;
    }
    for (const [, job] of this.pending) {
      this.abortJob(job, new SimAbortError('Simulation client terminated.', job.slot));
    }
    this.pending.clear();
    for (const [slotName, slotState] of this.slots) {
      if (slotState.queued) {
        this.abortJob(
          slotState.queued,
          new SimAbortError('Simulation client terminated.', slotName),
        );
      }
      if (slotState.active && !slotState.active.aborted) {
        this.abortJob(
          slotState.active,
          new SimAbortError('Simulation client terminated.', slotName),
        );
      }
    }
    this.slots.clear();
  }
}

export const simClient = new SimulationWorkerClient();
