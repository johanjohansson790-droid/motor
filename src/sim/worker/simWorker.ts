import { ENGINEERING_CHALLENGES } from '../challenges/challenges';
import {
  computeDurabilitySensitivity,
  runDurabilityTest,
} from '../durability/durabilityTest';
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
    }
  | {
      id: number;
      type: 'bsfc_map';
      config: EngineConfig;
      ambient?: AmbientConditions;
      rpmCols?: number;
      bmepRows?: number;
    }
  | {
      id: number;
      type: 'vehicle_run';
      config: EngineConfig;
      vehicle: VehicleConfig;
      routeId: RouteId;
      options?: Omit<VehicleRunOptions, 'onPhysicsStep'>;
    }
  | {
      id: number;
      type: 'durability_test';
      config: EngineConfig;
      options: DurabilityTestOptions;
    }
  | {
      id: number;
      type: 'durability_sensitivity';
      config: EngineConfig;
      dutyProfile: DurabilityDutyProfileId;
      ambient?: AmbientConditions;
    }
  | {
      id: number;
      type: 'wiebe_cycle';
      config: EngineConfig;
      rpm: number;
      throttle: number;
      ambient?: AmbientConditions;
      options?: WiebeCycleOptions;
    }
  | {
      id: number;
      type: 'evaluate_challenge';
      challengeId: string;
      config: EngineConfig;
      sweep?: DynoSweepResult;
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
      type: 'bsfc_map_result';
      result: BsfcContourMap;
    }
  | {
      id: number;
      type: 'vehicle_run_result';
      result: VehicleRunResult;
    }
  | {
      id: number;
      type: 'durability_test_result';
      result: DurabilityTestResult;
    }
  | {
      id: number;
      type: 'durability_sensitivity_result';
      result: DurabilitySensitivityItem[];
    }
  | {
      id: number;
      type: 'wiebe_cycle_result';
      result: WiebeCycleResult;
    }
  | {
      id: number;
      type: 'evaluate_challenge_result';
      result: ChallengeEvaluation;
    }
  | {
      id: number;
      type: 'error';
      message: string;
      code?: 'SIM_ERROR' | 'UNKNOWN_REQUEST';
    };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<SimWorkerRequest>) => {
  const req = event.data;
  if (!req || typeof req.id !== 'number' || typeof req.type !== 'string') {
    return;
  }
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
    } else if (req.type === 'bsfc_map') {
      const result = generateBsfcContourMap(
        req.config,
        req.ambient ?? DEFAULT_AMBIENT,
        req.rpmCols ?? 19,
        req.bmepRows ?? 14,
      );
      const response: SimWorkerResponse = {
        id: req.id,
        type: 'bsfc_map_result',
        result,
      };
      ctx.postMessage(response);
    } else if (req.type === 'vehicle_run') {
      const result = runVehicleSimulation(req.config, req.vehicle, req.routeId, req.options);
      const response: SimWorkerResponse = {
        id: req.id,
        type: 'vehicle_run_result',
        result,
      };
      ctx.postMessage(response);
    } else if (req.type === 'durability_test') {
      const result = runDurabilityTest(req.config, req.options);
      const response: SimWorkerResponse = {
        id: req.id,
        type: 'durability_test_result',
        result,
      };
      ctx.postMessage(response);
    } else if (req.type === 'durability_sensitivity') {
      const result = computeDurabilitySensitivity(
        req.config,
        req.dutyProfile,
        req.ambient,
      );
      const response: SimWorkerResponse = {
        id: req.id,
        type: 'durability_sensitivity_result',
        result,
      };
      ctx.postMessage(response);
    } else if (req.type === 'wiebe_cycle') {
      const result = simulateWiebeCycle(
        req.config,
        req.rpm,
        req.throttle,
        req.ambient ?? DEFAULT_AMBIENT,
        req.options,
      );
      const response: SimWorkerResponse = {
        id: req.id,
        type: 'wiebe_cycle_result',
        result,
      };
      ctx.postMessage(response);
    } else if (req.type === 'evaluate_challenge') {
      const challenge = ENGINEERING_CHALLENGES.find((c) => c.id === req.challengeId);
      if (!challenge) {
        throw new Error(`Unknown challenge id: ${req.challengeId}`);
      }
      const result = challenge.evaluate(req.config, req.sweep ?? runWotSweep(req.config));
      const response: SimWorkerResponse = {
        id: req.id,
        type: 'evaluate_challenge_result',
        result,
      };
      ctx.postMessage(response);
    } else {
      const unknownReq = req as { id: number; type: string };
      const response: SimWorkerResponse = {
        id: unknownReq.id,
        type: 'error',
        code: 'UNKNOWN_REQUEST',
        message: `Unknown simulation worker request type: ${unknownReq.type}`,
      };
      ctx.postMessage(response);
    }
  } catch (err) {
    const response: SimWorkerResponse = {
      id: req.id,
      type: 'error',
      code: 'SIM_ERROR',
      message: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(response);
  }
};
