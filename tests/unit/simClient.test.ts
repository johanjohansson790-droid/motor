import { describe, expect, it, vi } from 'vitest';
import { ENGINEERING_CHALLENGES, REFERENCE_ENGINES, VEHICLE_PRESETS } from '../../src/sim';
import {
  SimAbortError,
  SimulationWorkerClient,
  simClient,
} from '../../src/sim/worker/simClient';
import type { SimWorkerRequest, SimWorkerResponse } from '../../src/sim/worker/simWorker';

class MockWorker {
  public onmessage: ((ev: MessageEvent<SimWorkerResponse>) => void) | null = null;
  public onerror: ((ev: ErrorEvent) => void) | null = null;
  public onmessageerror: ((ev: MessageEvent) => void) | null = null;
  public posted: SimWorkerRequest[] = [];
  public terminated = false;

  public postMessage(msg: SimWorkerRequest): void {
    this.posted.push(msg);
  }

  public terminate(): void {
    this.terminated = true;
  }

  public emitResult(id: number, type: Exclude<SimWorkerResponse['type'], 'error'>, result: unknown): void {
    this.onmessage?.({
      data: { id, type, result } as SimWorkerResponse,
    } as MessageEvent<SimWorkerResponse>);
  }

  public emitSimError(id: number, message: string): void {
    this.onmessage?.({
      data: { id, type: 'error', message },
    } as MessageEvent<SimWorkerResponse>);
  }

  public emitCrash(message = 'Worker OOM crash'): void {
    this.onerror?.({ message } as ErrorEvent);
  }
}

describe('SimulationWorkerClient — Coalescing, Cancellation, Recovery & Node Fallback', () => {
  const hd13 = REFERENCE_ENGINES[2]!;

  it('enforces single-flight latest-wins coalescing per slot and rejects superseded jobs with SimAbortError', async () => {
    const mock = new MockWorker();
    const client = new SimulationWorkerClient(() => mock as unknown as Worker);

    const p1 = client.runWiebeCycleAsync(hd13, 1000, 1.0, undefined, undefined, { slot: 'dyno-wiebe' });
    const p2 = client.runWiebeCycleAsync(hd13, 1200, 1.0, undefined, undefined, { slot: 'dyno-wiebe' });
    const p3 = client.runWiebeCycleAsync(hd13, 1400, 1.0, undefined, undefined, { slot: 'dyno-wiebe' });
    const p4 = client.runWiebeCycleAsync(hd13, 1600, 1.0, undefined, undefined, { slot: 'dyno-wiebe' });

    // Only job #1 was sent to the worker; #2, #3, #4 did NOT flood the worker queue
    expect(mock.posted).toHaveLength(1);
    expect(mock.posted[0]!.type).toBe('wiebe_cycle');
    if (mock.posted[0]!.type === 'wiebe_cycle') {
      expect(mock.posted[0]!.rpm).toBe(1000);
    }

    // Jobs #1, #2, #3 must reject cleanly with SimAbortError
    await expect(p1).rejects.toBeInstanceOf(SimAbortError);
    await expect(p2).rejects.toBeInstanceOf(SimAbortError);
    await expect(p3).rejects.toBeInstanceOf(SimAbortError);

    // Complete stale job #1 on worker -> client discards stale result and dispatches ONLY job #4
    mock.emitResult(mock.posted[0]!.id, 'wiebe_cycle_result', { marker: 'stale-1000' });
    expect(mock.posted).toHaveLength(2);
    if (mock.posted[1]!.type === 'wiebe_cycle') {
      expect(mock.posted[1]!.rpm).toBe(1600);
    }

    // Complete job #4 -> resolves with latest result
    mock.emitResult(mock.posted[1]!.id, 'wiebe_cycle_result', { marker: 'latest-1600' });
    const res4 = await p4;
    expect(res4).toEqual({ marker: 'latest-1600' });
    expect(client.isUsingWorker()).toBe(true);
  });

  it('keeps independent slots and unslotted calls isolated without cancelling each other', async () => {
    const mock = new MockWorker();
    const client = new SimulationWorkerClient(() => mock as unknown as Worker);

    const pA = client.runSweepAsync(hd13, undefined, 50, { slot: 'slot-a' });
    const pB = client.runSweepAsync(hd13, undefined, 50, { slot: 'slot-b' });
    const pFree = client.runSweepAsync(hd13, undefined, 50);

    expect(mock.posted).toHaveLength(3);
    mock.emitResult(mock.posted[0]!.id, 'wot_sweep_result', { id: 'a' });
    mock.emitResult(mock.posted[1]!.id, 'wot_sweep_result', { id: 'b' });
    mock.emitResult(mock.posted[2]!.id, 'wot_sweep_result', { id: 'free' });

    expect(await pA).toEqual({ id: 'a' });
    expect(await pB).toEqual({ id: 'b' });
    expect(await pFree).toEqual({ id: 'free' });
  });

  it('cancelSlot() rejects both active and queued jobs with SimAbortError and never dispatches queued job', async () => {
    const mock = new MockWorker();
    const client = new SimulationWorkerClient(() => mock as unknown as Worker);

    const p1 = client.generateBsfcMapAsync(hd13, undefined, 10, 8, 'bsfc-slot');
    const p2 = client.generateBsfcMapAsync(hd13, undefined, 10, 8, 'bsfc-slot');

    expect(mock.posted).toHaveLength(1);
    client.cancelSlot('bsfc-slot');

    await expect(p1).rejects.toSatisfy(
      (err: unknown) => err instanceof SimAbortError && err.slot === 'bsfc-slot',
    );
    await expect(p2).rejects.toSatisfy(
      (err: unknown) => err instanceof SimAbortError && err.slot === 'bsfc-slot',
    );

    // Finishing the cancelled worker turn must NOT dispatch the cancelled queued job
    mock.emitResult(mock.posted[0]!.id, 'bsfc_map_result', { stale: true });
    expect(mock.posted).toHaveLength(1);
  });

  it('supports AbortSignal for both pre-aborted and in-flight cancellation', async () => {
    const mock = new MockWorker();
    const client = new SimulationWorkerClient(() => mock as unknown as Worker);

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      client.runSweepAsync(hd13, undefined, 50, { slot: 'sig', signal: preAborted.signal }),
    ).rejects.toBeInstanceOf(SimAbortError);
    expect(mock.posted).toHaveLength(0);

    const liveController = new AbortController();
    const livePromise = client.runSweepAsync(hd13, undefined, 50, {
      slot: 'sig',
      signal: liveController.signal,
    });
    expect(mock.posted).toHaveLength(1);
    liveController.abort();
    await expect(livePromise).rejects.toBeInstanceOf(SimAbortError);
  });

  it('rejects genuine worker simulation errors directly without falling back to main-thread execution', async () => {
    const mock = new MockWorker();
    const client = new SimulationWorkerClient(() => mock as unknown as Worker);

    const promise = client.evaluateChallengeAsync('nonexistent-challenge-id', hd13);
    expect(mock.posted).toHaveLength(1);
    mock.emitSimError(mock.posted[0]!.id, 'Simulated worker domain failure');

    await expect(promise).rejects.toThrow('Simulated worker domain failure');
    // Worker remains healthy after a handled domain error
    expect(client.isUsingWorker()).toBe(true);
    expect(mock.terminated).toBe(false);
  });

  it('auto-restarts worker up to 2 times on onerror and stops cleanly after exhausting retries', async () => {
    const workers: MockWorker[] = [];
    const factory = vi.fn(() => {
      const w = new MockWorker();
      workers.push(w);
      return w as unknown as Worker;
    });
    const client = new SimulationWorkerClient(factory);

    // 1) Transient crash -> auto-restarts (worker #2) and succeeds
    const pRecover = client.runSweepAsync(hd13);
    expect(workers).toHaveLength(1);
    workers[0]!.emitCrash('transient crash 1');

    expect(workers[0]!.terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers[1]!.posted).toHaveLength(1);
    workers[1]!.emitResult(workers[1]!.posted[0]!.id, 'wot_sweep_result', { recovered: true });
    expect(await pRecover).toEqual({ recovered: true });
    expect(client.isUsingWorker()).toBe(true);

    // 2) Three consecutive crashes exceed MAX_WORKER_RESTARTS (2) -> stops restarting & rejects
    const pFail = client.runSweepAsync(hd13);
    const wStartIdx = workers.length - 1;
    workers[wStartIdx]!.emitCrash('fatal 1'); // retry 1 -> spawns worker +1
    workers[wStartIdx + 1]!.emitCrash('fatal 2'); // retry 2 -> spawns worker +2
    workers[wStartIdx + 2]!.emitCrash('fatal 3'); // crash 3 > 2 -> permanently failed

    await expect(pFail).rejects.toThrow(/Simulation worker failed after 3 crash/);
    expect(client.isUsingWorker()).toBe(false);
    expect(factory).toHaveBeenCalledTimes(4); // initial + 1 recovery + 2 retries
  });

  it('runs all solvers cleanly via dynamic import fallback in Node (no Worker) and coalesces slotted bursts', async () => {
    // Default singleton simClient runs in Node where global Worker is undefined
    expect(simClient.isUsingWorker()).toBe(false);

    const sweep = await simClient.runSweepAsync(hd13, undefined, 200);
    expect(sweep.points.length).toBeGreaterThan(3);
    expect(sweep.peakPower.powerW).toBeGreaterThan(200_000);

    const dyno = await simClient.runDynoTestAsync(hd13, {
      mode: 'wot_sweep',
      durationS: 2,
      sampleIntervalS: 0.25,
    });
    expect(dyno.samples.length).toBeGreaterThan(3);

    const bsfc = await simClient.generateBsfcMapAsync(hd13, undefined, 10, 8);
    expect(bsfc.rpmAxis).toHaveLength(10);
    expect(bsfc.bmepAxisPa).toHaveLength(8);

    const wiebe = await simClient.runWiebeCycleAsync(hd13, 1300, 1.0);
    expect(wiebe.samples.length).toBeGreaterThan(100);

    const durability = await simClient.runDurabilityTestAsync(hd13, {
      dutyProfile: 'hd_long_haul',
      targetHours: 100,
    });
    expect(durability.projectedB10LifeHours).toBeGreaterThan(0);

    const firstChallengeId = ENGINEERING_CHALLENGES[0]!.id;
    const challenge = await simClient.evaluateChallengeAsync(firstChallengeId, hd13, sweep);
    expect(challenge.challengeId).toBe(firstChallengeId);

    await expect(
      simClient.evaluateChallengeAsync('does-not-exist', hd13, sweep),
    ).rejects.toThrow(/Unknown challenge id/);

    const vehicleRes = await simClient.runVehicleTestAsync(
      hd13,
      VEHICLE_PRESETS.eu_40t_semi,
      'eu_highway_ecoloop',
      { dtS: 0.2, sampleIntervalS: 10 },
    );
    expect(vehicleRes.samples.length).toBeGreaterThan(5);

    // Coalescing burst in Node fallback: superseded jobs reject with SimAbortError, latest wins
    const nodeClient = new SimulationWorkerClient(() => null);
    const b1 = nodeClient.runSweepAsync(hd13, undefined, 300, { slot: 'node-burst' });
    const b2 = nodeClient.runSweepAsync(hd13, undefined, 250, { slot: 'node-burst' });
    const b3 = nodeClient.runSweepAsync(hd13, undefined, 200, { slot: 'node-burst' });

    await expect(b1).rejects.toBeInstanceOf(SimAbortError);
    await expect(b2).rejects.toBeInstanceOf(SimAbortError);
    const latest = await b3;
    expect(latest.points.length).toBeGreaterThan(3);
  });
});
