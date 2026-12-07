import {
  runDynamometerTest,
  runWotSweep,
  type DynoRunOptions,
} from '../dyno/dynamometer';
import { DEFAULT_AMBIENT } from '../thermodynamics/cycleModel';
import type {
  AmbientConditions,
  DynoSweepResult,
  DynoTestRun,
  EngineConfig,
} from '../types';

export type SimWorkerRequest =
  | {
      id: number;
      type: 'wot_sweep';
      config: EngineConfig;
      ambient?: AmbientConditions;
      stepRpm?: number;
    }
  | {
      id: number;
      type: 'dyno_run';
      config: EngineConfig;
      options: DynoRunOptions;
    };

export type SimWorkerResponse =
  | {
      id: number;
      type: 'wot_sweep_result';
      result: DynoSweepResult;
    }
  | {
      id: number;
      type: 'dyno_run_result';
      result: DynoTestRun;
    }
  | {
      id: number;
      type: 'error';
      message: string;
    };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<SimWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'wot_sweep') {
      const result = runWotSweep(req.config, req.ambient ?? DEFAULT_AMBIENT, req.stepRpm ?? 50);
      const response: SimWorkerResponse = {
        id: req.id,
        type: 'wot_sweep_result',
        result,
      };
      ctx.postMessage(response);
    } else if (req.type === 'dyno_run') {
      const result = runDynamometerTest(req.config, req.options);
      const response: SimWorkerResponse = {
        id: req.id,
        type: 'dyno_run_result',
        result,
      };
      ctx.postMessage(response);
    }
  } catch (err) {
    const response: SimWorkerResponse = {
      id: req.id,
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(response);
  }
};
