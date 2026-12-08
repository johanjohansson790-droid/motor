import { ENGINEERING_CHALLENGES } from '../challenges/challenges';
import { runDurabilityTest } from '../durability/durabilityTest';
import { generateBsfcContourMap } from '../dyno/bsfcMap';
import {
  runDynamometerTest,
  runWotSweep,
  type DynoRunOptions,
} from '../dyno/dynamometer';
import { DEFAULT_AMBIENT } from '../thermodynamics/cycleModel';
import { simulateWiebeCycle } from '../thermodynamics/wiebeLevel3';
import { runVehicleSimulation } from '../vehicle/vehicleSim';
import type {
  AmbientConditions,
  BsfcContourMap,
  ChallengeEvaluation,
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

interface PendingJob {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

/**
 * Typed async client over the Simulation Web Worker.
 * Automatically falls back to synchronous execution in environments without Web Workers (e.g. Node/Vitest).
 */
class SimulationWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingJob>();
  private workerAvailable = true;

  private ensureWorker(): Worker | null {
    if (!this.workerAvailable || typeof Worker === 'undefined') {
      return null;
    }
    if (!this.worker) {
      try {
        this.worker = new Worker(new URL('./simWorker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (event: MessageEvent<SimWorkerResponse>) => {
          const msg = event.data;
          const job = this.pending.get(msg.id);
          if (!job) return;
          this.pending.delete(msg.id);
          if (msg.type === 'error') {
            job.reject(new Error(msg.message));
          } else {
            job.resolve(msg.result);
          }
        };
        this.worker.onerror = () => {
          this.workerAvailable = false;
          this.worker?.terminate();
          this.worker = null;
          for (const [, job] of this.pending) {
            job.reject(new Error('Simulation worker failed; retrying synchronously.'));
          }
          this.pending.clear();
        };
      } catch {
        this.workerAvailable = false;
        return null;
      }
    }
    return this.worker;
  }

  public async runSweepAsync(
    config: EngineConfig,
    ambient: AmbientConditions = DEFAULT_AMBIENT,
    stepRpm = 50,
  ): Promise<DynoSweepResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return runWotSweep(config, ambient, stepRpm);
    }
    const id = this.nextId++;
    const req: SimWorkerRequest = {
      id,
      type: 'wot_sweep',
      config,
      ambient,
      stepRpm,
    };
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.postMessage(req);
      });
      return result as DynoSweepResult;
    } catch {
      return runWotSweep(config, ambient, stepRpm);
    }
  }

  public async runDynoTestAsync(
    config: EngineConfig,
    options: DynoRunOptions,
  ): Promise<DynoTestRun> {
    const worker = this.ensureWorker();
    if (!worker) {
      return runDynamometerTest(config, options);
    }
    const id = this.nextId++;
    const req: SimWorkerRequest = {
      id,
      type: 'dyno_run',
      config,
      options,
    };
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.postMessage(req);
      });
      return result as DynoTestRun;
    } catch {
      return runDynamometerTest(config, options);
    }
  }

  public async generateBsfcMapAsync(
    config: EngineConfig,
    ambient: AmbientConditions = DEFAULT_AMBIENT,
    rpmCols = 19,
    bmepRows = 14,
  ): Promise<BsfcContourMap> {
    const worker = this.ensureWorker();
    if (!worker) {
      return generateBsfcContourMap(config, ambient, rpmCols, bmepRows);
    }
    const id = this.nextId++;
    const req: SimWorkerRequest = {
      id,
      type: 'bsfc_map',
      config,
      ambient,
      rpmCols,
      bmepRows,
    };
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.postMessage(req);
      });
      return result as BsfcContourMap;
    } catch {
      return generateBsfcContourMap(config, ambient, rpmCols, bmepRows);
    }
  }

  public async runVehicleTestAsync(
    config: EngineConfig,
    vehicle: VehicleConfig,
    routeId: RouteId,
    options?: Omit<VehicleRunOptions, 'onPhysicsStep'>,
  ): Promise<VehicleRunResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return runVehicleSimulation(config, vehicle, routeId, options);
    }
    const id = this.nextId++;
    const req: SimWorkerRequest = {
      id,
      type: 'vehicle_run',
      config,
      vehicle,
      routeId,
      options,
    };
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.postMessage(req);
      });
      return result as VehicleRunResult;
    } catch {
      return runVehicleSimulation(config, vehicle, routeId, options);
    }
  }

  public async runDurabilityTestAsync(
    config: EngineConfig,
    options: DurabilityTestOptions,
  ): Promise<DurabilityTestResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return runDurabilityTest(config, options);
    }
    const id = this.nextId++;
    const req: SimWorkerRequest = {
      id,
      type: 'durability_test',
      config,
      options,
    };
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.postMessage(req);
      });
      return result as DurabilityTestResult;
    } catch {
      return runDurabilityTest(config, options);
    }
  }

  public async runWiebeCycleAsync(
    config: EngineConfig,
    rpm: number,
    throttle: number,
    ambient: AmbientConditions = DEFAULT_AMBIENT,
    options?: WiebeCycleOptions,
  ): Promise<WiebeCycleResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return simulateWiebeCycle(config, rpm, throttle, ambient, options);
    }
    const id = this.nextId++;
    const req: SimWorkerRequest = {
      id,
      type: 'wiebe_cycle',
      config,
      rpm,
      throttle,
      ambient,
      options,
    };
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.postMessage(req);
      });
      return result as WiebeCycleResult;
    } catch {
      return simulateWiebeCycle(config, rpm, throttle, ambient, options);
    }
  }

  public async evaluateChallengeAsync(
    challengeId: string,
    config: EngineConfig,
    sweep?: DynoSweepResult,
  ): Promise<ChallengeEvaluation> {
    const runSync = (): ChallengeEvaluation => {
      const challenge = ENGINEERING_CHALLENGES.find((c) => c.id === challengeId);
      if (!challenge) {
        throw new Error(`Unknown challenge id: ${challengeId}`);
      }
      return challenge.evaluate(config, sweep ?? runWotSweep(config));
    };

    const worker = this.ensureWorker();
    if (!worker) {
      return runSync();
    }
    const id = this.nextId++;
    const req: SimWorkerRequest = {
      id,
      type: 'evaluate_challenge',
      challengeId,
      config,
      sweep,
    };
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.postMessage(req);
      });
      return result as ChallengeEvaluation;
    } catch {
      return runSync();
    }
  }

  public isUsingWorker(): boolean {
    return this.worker !== null && this.workerAvailable;
  }
}

export const simClient = new SimulationWorkerClient();
