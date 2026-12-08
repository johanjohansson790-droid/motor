import { PHYSICS } from '../constants';
import { runDynamometerTest } from '../dyno/dynamometer';
import { DEFAULT_AMBIENT, evaluateOperatingPoint } from '../thermodynamics/cycleModel';
import { getVehiclePreset } from '../vehicle/drivetrain';
import {
  evaluateGearAwareGrade,
  HEAVY_TRUCK_74T_GRADE_SCENARIO,
} from '../vehicle/gradeCheck';
import { runVehicleSimulation } from '../vehicle/vehicleSim';
import type {
  ChallengeCriterionResult,
  ChallengeDefinition,
  ChallengeEvaluation,
  ChallengeMedal,
  DynoSweepResult,
  EngineConfig,
  GeometrySummary,
  OperatingPointResult,
} from '../types';

export interface ChallengeEvalOptions {
  /** Optional deterministic evaluation timestamp (ms since epoch) instead of Date.now() */
  evaluatedAt?: number;
}

type InternalChallengeEvaluator = (
  config: EngineConfig,
  sweep: DynoSweepResult,
  options?: ChallengeEvalOptions,
) => ChallengeEvaluation;

function computeMedal(allRequiredPassed: boolean, totalScore: number): ChallengeMedal {
  if (!allRequiredPassed) return 'none';
  if (totalScore >= 85) return 'gold';
  if (totalScore >= 70) return 'silver';
  return 'bronze';
}

function finalizeEvaluation(
  challengeId: string,
  config: EngineConfig,
  criteria: ChallengeCriterionResult[],
  evaluatedAt?: number,
): ChallengeEvaluation {
  const allRequiredPassed = criteria.every((c) => c.passed);
  const totalWeight = criteria.reduce((sum, c) => sum + c.weight, 0);
  const weightedScore =
    totalWeight > 0
      ? criteria.reduce((sum, c) => sum + c.score * c.weight, 0) / totalWeight
      : 0;
  const totalScore = Math.round(Math.min(100, Math.max(0, weightedScore)));
  return {
    challengeId,
    engineId: config.id,
    engineName: config.name,
    allRequiredPassed,
    totalScore,
    medal: computeMedal(allRequiredPassed, totalScore),
    criteria,
    evaluatedAt:
      evaluatedAt !== undefined && Number.isFinite(evaluatedAt) ? evaluatedAt : Date.now(),
  };
}

/**
 * Deterministically solves the exact throttle setting (via bisection) required to deliver
 * a fixed road-load brake power at a specified engine speed, ensuring fair apples-to-apples
 * part-load cruise BSFC comparison across engines of different displacement or BMEP calibration.
 */
function solveOperatingPointForBrakePower(
  config: EngineConfig,
  geometry: GeometrySummary,
  rpm: number,
  targetPowerW: number,
): { op: OperatingPointResult; reachedTarget: boolean } {
  const wotOp = evaluateOperatingPoint(config, rpm, 1.0, DEFAULT_AMBIENT, geometry);
  if (wotOp.brakePowerW < targetPowerW) {
    return { op: wotOp, reachedTarget: false };
  }

  let lo = 0.02;
  let hi = 1.0;
  for (let iter = 0; iter < 28; iter++) {
    const mid = 0.5 * (lo + hi);
    const op = evaluateOperatingPoint(config, rpm, mid, DEFAULT_AMBIENT, geometry);
    if (op.brakePowerW < targetPowerW) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const solvedOp = evaluateOperatingPoint(
    config,
    rpm,
    0.5 * (lo + hi),
    DEFAULT_AMBIENT,
    geometry,
  );
  return { op: solvedOp, reachedTarget: true };
}

function scoreMinTarget(actual: number, target: number, goldValue: number): number {
  if (actual < target) {
    return Math.max(0, Math.min(59, (actual / Math.max(1e-6, target)) * 59));
  }
  if (goldValue <= target) return 100;
  const frac = Math.min(1, (actual - target) / (goldValue - target));
  return 70 + 30 * frac;
}

function scoreMaxTarget(actual: number, maxAllowed: number, goldValue: number): number {
  if (actual > maxAllowed) {
    const over = (actual - maxAllowed) / Math.max(1e-6, maxAllowed);
    return Math.max(0, 59 - over * 120);
  }
  if (maxAllowed <= goldValue) return 100;
  const frac = Math.min(1, (maxAllowed - actual) / (maxAllowed - goldValue));
  return 70 + 30 * frac;
}

interface InternalChallengeDefinition extends Omit<ChallengeDefinition, 'evaluate'> {
  evaluate: InternalChallengeEvaluator;
}

/**
 * 10 Multi-Criteria Heavy-Duty Engineering Challenges.
 * Every evaluation uses real physics outputs from the simulation engine.
 */
const INTERNAL_ENGINEERING_CHALLENGES: readonly InternalChallengeDefinition[] = [
  {
    id: 'challenge-euro6-13l',
    titleKey: 'challenges.euro6_13l.title',
    subtitleKey: 'challenges.euro6_13l.subtitle',
    descriptionKey: 'challenges.euro6_13l.description',
    difficulty: 'standard',
    category: 'long_haul',
    recommendedPresetId: 'ref-hd13-i6',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const dispL = sweep.geometry.totalDisplacementM3 * 1000;
      const peakHp = sweep.peakPower.powerW / PHYSICS.METRIC_HP_WATTS;
      const peakTorque = sweep.peakTorque.torqueNm;
      const bestBsfcGkWh = sweep.bestBsfc.bsfcKgPerJ * 3.6e9;
      const layoutOk = config.layout === 'I6' && config.fuelType === 'diesel';
      const dispOk = dispL >= 12.2 && dispL <= 13.3;
      const safetyOk = sweep.overallStatus !== 'critical';

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'config',
          labelKey: 'challenges.criteria.i6_diesel_13l',
          passed: layoutOk && dispOk,
          actualDisplay: `${config.layout} ${dispL.toFixed(2)} L`,
          targetDisplay: 'I6 Diesel 12.2–13.3 L',
          score: layoutOk && dispOk ? 100 : 0,
          weight: 15,
        },
        {
          id: 'power',
          labelKey: 'challenges.criteria.min_power',
          passed: peakHp >= 500,
          actualDisplay: `${peakHp.toFixed(0)} hk (${(sweep.peakPower.powerW / 1000).toFixed(0)} kW)`,
          targetDisplay: '≥ 500 hk (368 kW)',
          score: scoreMinTarget(peakHp, 500, 560),
          weight: 25,
        },
        {
          id: 'torque',
          labelKey: 'challenges.criteria.min_torque',
          passed: peakTorque >= 2500,
          actualDisplay: `${peakTorque.toFixed(0)} Nm`,
          targetDisplay: '≥ 2 500 Nm',
          score: scoreMinTarget(peakTorque, 2500, 2850),
          weight: 25,
        },
        {
          id: 'bsfc',
          labelKey: 'challenges.criteria.max_bsfc',
          passed: bestBsfcGkWh > 0 && bestBsfcGkWh <= 198,
          actualDisplay: `${bestBsfcGkWh.toFixed(1)} g/kWh`,
          targetDisplay: '≤ 198 g/kWh',
          score: scoreMaxTarget(bestBsfcGkWh, 198, 182),
          weight: 20,
        },
        {
          id: 'safety',
          labelKey: 'challenges.criteria.no_critical_limits',
          passed: safetyOk,
          actualDisplay: sweep.overallStatus.toUpperCase(),
          targetDisplay: 'OK / WARNING',
          score: sweep.overallStatus === 'ok' ? 100 : safetyOk ? 75 : 0,
          weight: 15,
        },
      ];

      return finalizeEvaluation('challenge-euro6-13l', config, criteria, options?.evaluatedAt);
    },
  },
  {
    id: 'challenge-economy-11l',
    titleKey: 'challenges.economy_11l.title',
    subtitleKey: 'challenges.economy_11l.subtitle',
    descriptionKey: 'challenges.economy_11l.description',
    difficulty: 'standard',
    category: 'economy',
    recommendedPresetId: 'ref-hd11-i6',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const dispL = sweep.geometry.totalDisplacementM3 * 1000;
      const peakHp = sweep.peakPower.powerW / PHYSICS.METRIC_HP_WATTS;
      const massKg = sweep.geometry.estimatedDryMassKg;
      // P2-2: Fair fixed road-load cruise BSFC: exact 130 kW @ 1200 rpm via deterministic bisection
      const CRUISE_ROAD_LOAD_W = 130_000;
      const CRUISE_RPM = 1200;
      const { op: cruiseOp, reachedTarget: reachedRoadLoad } = solveOperatingPointForBrakePower(
        config,
        sweep.geometry,
        CRUISE_RPM,
        CRUISE_ROAD_LOAD_W,
      );
      const cruiseBsfcGkWh =
        reachedRoadLoad && cruiseOp.bsfcKgPerJ !== null ? cruiseOp.bsfcKgPerJ * 3.6e9 : 999;

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'disp',
          labelKey: 'challenges.criteria.max_displacement',
          passed: dispL <= 11.2 && config.fuelType === 'diesel',
          actualDisplay: `${dispL.toFixed(2)} L`,
          targetDisplay: '≤ 11.2 L Diesel',
          score: dispL <= 11.2 && config.fuelType === 'diesel' ? 100 : 0,
          weight: 15,
        },
        {
          id: 'power',
          labelKey: 'challenges.criteria.min_power',
          passed: peakHp >= 450,
          actualDisplay: `${peakHp.toFixed(0)} hk`,
          targetDisplay: '≥ 450 hk',
          score: scoreMinTarget(peakHp, 450, 500),
          weight: 20,
        },
        {
          id: 'cruise_bsfc',
          labelKey: 'challenges.criteria.cruise_bsfc',
          passed: reachedRoadLoad && cruiseBsfcGkWh <= 204,
          actualDisplay: reachedRoadLoad
            ? `${cruiseBsfcGkWh.toFixed(1)} g/kWh`
            : `${(cruiseOp.brakePowerW / 1000).toFixed(0)} kW (< 130 kW)`,
          targetDisplay: '≤ 204 g/kWh @ 130 kW / 1200 rpm',
          score: reachedRoadLoad ? scoreMaxTarget(cruiseBsfcGkWh, 204, 184) : 0,
          weight: 35,
        },
        {
          id: 'mass',
          labelKey: 'challenges.criteria.max_mass',
          passed: massKg <= 1120,
          actualDisplay: `${massKg.toFixed(0)} kg`,
          targetDisplay: '≤ 1 120 kg',
          score: scoreMaxTarget(massKg, 1120, 960),
          weight: 15,
        },
        {
          id: 'safety',
          labelKey: 'challenges.criteria.no_critical_limits',
          passed: sweep.overallStatus !== 'critical',
          actualDisplay: sweep.overallStatus.toUpperCase(),
          targetDisplay: 'OK / WARNING',
          score: sweep.overallStatus === 'ok' ? 100 : sweep.overallStatus === 'warning' ? 75 : 0,
          weight: 15,
        },
      ];

      return finalizeEvaluation('challenge-economy-11l', config, criteria, options?.evaluatedAt);
    },
  },
  {
    id: 'challenge-timber-74t',
    titleKey: 'challenges.timber_74t.title',
    subtitleKey: 'challenges.timber_74t.subtitle',
    descriptionKey: 'challenges.timber_74t.description',
    difficulty: 'advanced',
    category: 'heavy_haul',
    recommendedPresetId: 'ref-hd16-i6',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const peakTorque = sweep.peakTorque.torqueNm;
      const vehicle74t = getVehiclePreset('nordic_74t_hct');
      const grade = evaluateGearAwareGrade(
        config,
        vehicle74t,
        HEAVY_TRUCK_74T_GRADE_SCENARIO.gradePercent,
        DEFAULT_AMBIENT,
        0,
        HEAVY_TRUCK_74T_GRADE_SCENARIO.targetSpeedMs,
      );
      const climbKmh = grade.maxSustainableSpeedMs * 3.6;

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'grade_climb',
          labelKey: 'challenges.criteria.grade_74t_climb',
          passed: grade.canMaintainSpeed,
          actualDisplay: `${climbKmh.toFixed(1)} km/h (G${grade.bestGear})`,
          targetDisplay: '≥ 46.0 km/h (74 t @ 4.5%)',
          score: scoreMinTarget(climbKmh, 46, 54),
          weight: 35,
        },
        {
          id: 'torque',
          labelKey: 'challenges.criteria.min_torque',
          passed: peakTorque >= 3500,
          actualDisplay: `${peakTorque.toFixed(0)} Nm`,
          targetDisplay: '≥ 3 500 Nm',
          score: scoreMinTarget(peakTorque, 3500, 3950),
          weight: 25,
        },
        {
          id: 'plateau',
          labelKey: 'challenges.criteria.torque_plateau',
          passed: sweep.torquePlateauSpanRpm >= 300,
          actualDisplay: `${sweep.torquePlateauSpanRpm.toFixed(0)} rpm`,
          targetDisplay: '≥ 300 rpm (≥95% T_max)',
          score: scoreMinTarget(sweep.torquePlateauSpanRpm, 300, 550),
          weight: 20,
        },
        {
          id: 'safety',
          labelKey: 'challenges.criteria.no_critical_limits',
          passed: sweep.overallStatus !== 'critical',
          actualDisplay: sweep.overallStatus.toUpperCase(),
          targetDisplay: 'OK / WARNING',
          score: sweep.overallStatus === 'ok' ? 100 : sweep.overallStatus === 'warning' ? 75 : 0,
          weight: 20,
        },
      ];

      return finalizeEvaluation('challenge-timber-74t', config, criteria, options?.evaluatedAt);
    },
  },
  {
    id: 'challenge-budget-9l',
    titleKey: 'challenges.budget_9l.title',
    subtitleKey: 'challenges.budget_9l.subtitle',
    descriptionKey: 'challenges.budget_9l.description',
    difficulty: 'standard',
    category: 'distribution',
    recommendedPresetId: 'ref-hd9-i6',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const dispL = sweep.geometry.totalDisplacementM3 * 1000;
      const peakHp = sweep.peakPower.powerW / PHYSICS.METRIC_HP_WATTS;
      const peakTorque = sweep.peakTorque.torqueNm;
      const costEur = sweep.geometry.estimatedCostEur;

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'disp',
          labelKey: 'challenges.criteria.max_displacement',
          passed: dispL <= 9.6,
          actualDisplay: `${dispL.toFixed(2)} L`,
          targetDisplay: '≤ 9.6 L',
          score: dispL <= 9.6 ? 100 : 0,
          weight: 15,
        },
        {
          id: 'power',
          labelKey: 'challenges.criteria.min_power',
          passed: peakHp >= 380,
          actualDisplay: `${peakHp.toFixed(0)} hk`,
          targetDisplay: '≥ 380 hk',
          score: scoreMinTarget(peakHp, 380, 440),
          weight: 25,
        },
        {
          id: 'torque',
          labelKey: 'challenges.criteria.min_torque',
          passed: peakTorque >= 1650,
          actualDisplay: `${peakTorque.toFixed(0)} Nm`,
          targetDisplay: '≥ 1 650 Nm',
          score: scoreMinTarget(peakTorque, 1650, 1950),
          weight: 20,
        },
        {
          id: 'budget',
          labelKey: 'challenges.criteria.max_cost',
          passed: costEur <= 21_500,
          actualDisplay: `€${costEur.toLocaleString('en-US')}`,
          targetDisplay: '≤ €21,500',
          score: scoreMaxTarget(costEur, 21_500, 17_500),
          weight: 25,
        },
        {
          id: 'safety',
          labelKey: 'challenges.criteria.no_critical_limits',
          passed: sweep.overallStatus !== 'critical',
          actualDisplay: sweep.overallStatus.toUpperCase(),
          targetDisplay: 'OK / WARNING',
          score: sweep.overallStatus === 'ok' ? 100 : sweep.overallStatus === 'warning' ? 75 : 0,
          weight: 15,
        },
      ];

      return finalizeEvaluation('challenge-budget-9l', config, criteria, options?.evaluatedAt);
    },
  },
  {
    id: 'challenge-flagship-v8',
    titleKey: 'challenges.flagship_v8.title',
    subtitleKey: 'challenges.flagship_v8.subtitle',
    descriptionKey: 'challenges.flagship_v8.description',
    difficulty: 'master',
    category: 'high_output',
    recommendedPresetId: 'ref-v8-16',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const dispL = sweep.geometry.totalDisplacementM3 * 1000;
      const peakHp = sweep.peakPower.powerW / PHYSICS.METRIC_HP_WATTS;
      const peakTorque = sweep.peakTorque.torqueNm;
      const maxPistonSpeed = sweep.maxMeanPistonSpeedMs;

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'v8_layout',
          labelKey: 'challenges.criteria.v8_max_175l',
          passed: config.layout === 'V8' && dispL <= 17.5,
          actualDisplay: `${config.layout} ${dispL.toFixed(2)} L`,
          targetDisplay: 'V8 ≤ 17.5 L',
          score: config.layout === 'V8' && dispL <= 17.5 ? 100 : 0,
          weight: 15,
        },
        {
          id: 'power',
          labelKey: 'challenges.criteria.min_power',
          passed: peakHp >= 770,
          actualDisplay: `${peakHp.toFixed(0)} hk`,
          targetDisplay: '≥ 770 hk',
          score: scoreMinTarget(peakHp, 770, 840),
          weight: 25,
        },
        {
          id: 'torque',
          labelKey: 'challenges.criteria.min_torque',
          passed: peakTorque >= 3700,
          actualDisplay: `${peakTorque.toFixed(0)} Nm`,
          targetDisplay: '≥ 3 700 Nm',
          score: scoreMinTarget(peakTorque, 3700, 4100),
          weight: 25,
        },
        {
          id: 'piston_speed',
          labelKey: 'challenges.criteria.max_piston_speed',
          passed: maxPistonSpeed <= 11.6,
          actualDisplay: `${maxPistonSpeed.toFixed(2)} m/s`,
          targetDisplay: '≤ 11.60 m/s',
          score: scoreMaxTarget(maxPistonSpeed, 11.6, 10.2),
          weight: 15,
        },
        {
          id: 'safety',
          labelKey: 'challenges.criteria.all_limits_ok',
          passed: sweep.overallStatus === 'ok',
          actualDisplay: sweep.overallStatus.toUpperCase(),
          targetDisplay: 'OK (No warnings)',
          score: sweep.overallStatus === 'ok' ? 100 : 0,
          weight: 20,
        },
      ];

      return finalizeEvaluation('challenge-flagship-v8', config, criteria, options?.evaluatedAt);
    },
  },
  {
    id: 'challenge-green-lng',
    titleKey: 'challenges.green_lng.title',
    subtitleKey: 'challenges.green_lng.subtitle',
    descriptionKey: 'challenges.green_lng.description',
    difficulty: 'advanced',
    category: 'low_carbon',
    recommendedPresetId: 'ref-g13-lng',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const dispL = sweep.geometry.totalDisplacementM3 * 1000;
      const peakHp = sweep.peakPower.powerW / PHYSICS.METRIC_HP_WATTS;
      const peakTorque = sweep.peakTorque.torqueNm;
      const bestBtePct = sweep.bestBsfc.brakeThermalEfficiency * 100;

      // Best specific CO2 at peak efficiency point (g CO2 / kWh)
      const bestPt =
        sweep.points.find((p) => p.rpm === sweep.bestBsfc.rpm) ?? sweep.points[0]!;
      const specificCo2GkWh =
        bestPt.specificCo2KgPerJ !== null ? bestPt.specificCo2KgPerJ * 3.6e9 : 999;

      const fuelDisplayLabels: Record<EngineConfig['fuelType'], string> = {
        diesel: 'Diesel',
        lng_dual_fuel: 'LNG Dual-Fuel',
        gasoline: 'Bensin / Gasoline',
        ethanol_e85: 'E85',
        cng: 'CNG',
        hydrogen: 'H₂',
      };

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'lng_fuel',
          labelKey: 'challenges.criteria.lng_dual_fuel_13l',
          passed: config.fuelType === 'lng_dual_fuel' && dispL <= 13.3,
          actualDisplay: `${fuelDisplayLabels[config.fuelType]} ${dispL.toFixed(2)} L`,
          targetDisplay: 'LNG Dual-Fuel ≤ 13.3 L',
          score: config.fuelType === 'lng_dual_fuel' && dispL <= 13.3 ? 100 : 0,
          weight: 20,
        },
        {
          id: 'power_torque',
          labelKey: 'challenges.criteria.min_power_and_torque',
          passed: peakHp >= 460 && peakTorque >= 2300,
          actualDisplay: `${peakHp.toFixed(0)} hk / ${peakTorque.toFixed(0)} Nm`,
          targetDisplay: '≥ 460 hk & ≥ 2 300 Nm',
          score:
            0.5 * scoreMinTarget(peakHp, 460, 520) +
            0.5 * scoreMinTarget(peakTorque, 2300, 2650),
          weight: 25,
        },
        {
          id: 'bte',
          labelKey: 'challenges.criteria.min_thermal_eff',
          passed: bestBtePct >= 43.0,
          actualDisplay: `${bestBtePct.toFixed(1)} %`,
          targetDisplay: '≥ 43.0 % BTE',
          score: scoreMinTarget(bestBtePct, 43.0, 46.5),
          weight: 25,
        },
        {
          id: 'co2',
          labelKey: 'challenges.criteria.max_co2',
          passed: specificCo2GkWh <= 490,
          actualDisplay: `${specificCo2GkWh.toFixed(0)} g CO₂/kWh`,
          targetDisplay: '≤ 490 g CO₂/kWh',
          score: scoreMaxTarget(specificCo2GkWh, 490, 430),
          weight: 15,
        },
        {
          id: 'safety',
          labelKey: 'challenges.criteria.no_critical_limits',
          passed: sweep.overallStatus !== 'critical',
          actualDisplay: sweep.overallStatus.toUpperCase(),
          targetDisplay: 'OK / WARNING',
          score: sweep.overallStatus === 'ok' ? 100 : sweep.overallStatus === 'warning' ? 75 : 0,
          weight: 15,
        },
      ];

      return finalizeEvaluation('challenge-green-lng', config, criteria, options?.evaluatedAt);
    },
  },
  {
    id: 'challenge-transient-response',
    titleKey: 'challenges.transient_response.title',
    subtitleKey: 'challenges.transient_response.subtitle',
    descriptionKey: 'challenges.transient_response.description',
    difficulty: 'advanced',
    category: 'transient',
    recommendedPresetId: 'ref-hd13-i6',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const peakHp = sweep.peakPower.powerW / PHYSICS.METRIC_HP_WATTS;
      const isTurbo = config.aspiration !== 'naturally_aspirated';
      const transientRun = runDynamometerTest(config, {
        mode: 'transient_tip_in',
        durationS: 6,
        dtS: 0.01,
        sampleIntervalS: 0.1,
        targetRpm: Math.round((config.idleRpm + config.governedPeakPowerRpm) * 0.58),
      });
      const lagS = transientRun.summary.boostRiseTime10To90S ?? 9.9;
      const turboMapClean =
        !sweep.hasCompressorSurge &&
        !sweep.hasCompressorChoke &&
        !sweep.hasTurboOverspeed &&
        transientRun.summary.surgeEvents === 0;

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'turbo_required',
          labelKey: 'challenges.criteria.turbo_and_power',
          passed: isTurbo && peakHp >= 500,
          actualDisplay: `${isTurbo ? config.aspiration : 'NA'} · ${peakHp.toFixed(0)} hk`,
          targetDisplay: 'Turbo · ≥ 500 hk',
          score: isTurbo ? scoreMinTarget(peakHp, 500, 620) : 0,
          weight: 25,
        },
        {
          id: 'boost_lag',
          labelKey: 'challenges.criteria.max_boost_lag',
          passed: isTurbo && lagS <= 1.35,
          actualDisplay: isTurbo ? `${lagS.toFixed(2)} s` : '—',
          targetDisplay: '≤ 1.35 s (10→90% boost)',
          score: isTurbo ? scoreMaxTarget(lagS, 1.35, 0.55) : 0,
          weight: 35,
        },
        {
          id: 'compressor_map',
          labelKey: 'challenges.criteria.clean_compressor_map',
          passed: isTurbo && turboMapClean,
          actualDisplay: turboMapClean ? 'OK (0 surge/choke)' : 'SURGE / CHOKE / OVERSPEED',
          targetDisplay: '0 Surge · 0 Choke · 0 Overspeed',
          score: isTurbo && turboMapClean ? 100 : 0,
          weight: 25,
        },
        {
          id: 'safety',
          labelKey: 'challenges.criteria.no_critical_limits',
          passed: sweep.overallStatus !== 'critical',
          actualDisplay: sweep.overallStatus.toUpperCase(),
          targetDisplay: 'OK / WARNING',
          score: sweep.overallStatus === 'ok' ? 100 : sweep.overallStatus === 'warning' ? 75 : 0,
          weight: 15,
        },
      ];

      return finalizeEvaluation('challenge-transient-response', config, criteria, options?.evaluatedAt);
    },
  },
  {
    id: 'challenge-si-e85-cng',
    titleKey: 'challenges.si_e85_cng.title',
    subtitleKey: 'challenges.si_e85_cng.subtitle',
    descriptionKey: 'challenges.si_e85_cng.description',
    difficulty: 'master',
    category: 'spark_efficiency',
    recommendedPresetId: 'ref-hd11-i6',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const peakHp = sweep.peakPower.powerW / PHYSICS.METRIC_HP_WATTS;
      const bestBtePct = sweep.bestBsfc.brakeThermalEfficiency * 100;
      const isCleanSiFuel =
        config.fuelType === 'ethanol_e85' || config.fuelType === 'cng';
      const knockFree = sweep.maxKnockIndex < 0.92;

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'si_fuel',
          labelKey: 'challenges.criteria.si_e85_or_cng',
          passed: isCleanSiFuel,
          actualDisplay: config.fuelType.toUpperCase(),
          targetDisplay: 'E85 eller CNG (Tändstift)',
          score: isCleanSiFuel ? 100 : 0,
          weight: 20,
        },
        {
          id: 'power',
          labelKey: 'challenges.criteria.min_power',
          passed: peakHp >= 420,
          actualDisplay: `${peakHp.toFixed(0)} hk`,
          targetDisplay: '≥ 420 hk',
          score: scoreMinTarget(peakHp, 420, 540),
          weight: 25,
        },
        {
          id: 'bte',
          labelKey: 'challenges.criteria.min_thermal_eff',
          passed: bestBtePct >= 36.0,
          actualDisplay: `${bestBtePct.toFixed(1)} %`,
          targetDisplay: '≥ 36.0 % BTE',
          score: scoreMinTarget(bestBtePct, 36.0, 41.0),
          weight: 25,
        },
        {
          id: 'knock',
          labelKey: 'challenges.criteria.knock_free',
          passed: isCleanSiFuel && knockFree,
          actualDisplay: `Knock ${sweep.maxKnockIndex.toFixed(2)}`,
          targetDisplay: '< 0.92 (Knackfri)',
          score: isCleanSiFuel ? scoreMaxTarget(sweep.maxKnockIndex, 0.92, 0.65) : 0,
          weight: 30,
        },
      ];

      return finalizeEvaluation('challenge-si-e85-cng', config, criteria, options?.evaluatedAt);
    },
  },
  {
    id: 'challenge-eu40t-ecoloop',
    titleKey: 'challenges.eu40t_ecoloop.title',
    subtitleKey: 'challenges.eu40t_ecoloop.subtitle',
    descriptionKey: 'challenges.eu40t_ecoloop.description',
    difficulty: 'standard',
    category: 'long_haul',
    recommendedPresetId: 'ref-hd13-i6',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const vehicle40t = getVehiclePreset('eu_40t_semi');
      const run = runVehicleSimulation(config, vehicle40t, 'eu_highway_ecoloop', {
        dtS: 0.05,
        sampleIntervalS: 2.0,
        createdAt: 0,
        runId: `ch-eu40t-${config.id}`,
      });

      const energyKwhPer100Km = (run.summary.fuelEnergyPerM * 100_000) / 3.6e6;
      const co2GPerKm = run.summary.co2MassPerM * 1e6;
      const avgSpeedKmh = run.summary.avgSpeedMs * 3.6;
      const maxCoolantC = run.summary.maxCoolantTempK - 273.15;
      const noCritical =
        run.summary.overallStatus !== 'critical' && sweep.overallStatus !== 'critical';

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'route_completed',
          labelKey: 'challenges.criteria.route_completed',
          passed: run.completed && !run.stalledOnGrade,
          actualDisplay: `${(run.summary.distanceM / 1000).toFixed(1)} km`,
          targetDisplay: '20.0 km (0 stopp)',
          score: run.completed && !run.stalledOnGrade ? 100 : 0,
          weight: 15,
        },
        {
          id: 'energy_per_100km',
          labelKey: 'challenges.criteria.max_energy_per_100km',
          passed: run.completed && energyKwhPer100Km <= 345,
          actualDisplay: `${energyKwhPer100Km.toFixed(0)} kWh/100 km`,
          targetDisplay: '≤ 345 kWh/100 km',
          score: run.completed ? scoreMaxTarget(energyKwhPer100Km, 345, 290) : 0,
          weight: 25,
        },
        {
          id: 'co2_per_km',
          labelKey: 'challenges.criteria.max_co2_per_km',
          passed: run.completed && co2GPerKm <= 920,
          actualDisplay: `${co2GPerKm.toFixed(0)} g CO₂/km`,
          targetDisplay: '≤ 920 g CO₂/km',
          score: run.completed ? scoreMaxTarget(co2GPerKm, 920, 650) : 0,
          weight: 25,
        },
        {
          id: 'avg_speed',
          labelKey: 'challenges.criteria.min_avg_speed',
          passed: run.completed && avgSpeedKmh >= 74,
          actualDisplay: `${avgSpeedKmh.toFixed(1)} km/h`,
          targetDisplay: '≥ 74.0 km/h',
          score: run.completed ? scoreMinTarget(avgSpeedKmh, 74, 80) : 0,
          weight: 15,
        },
        {
          id: 'thermal_safety',
          labelKey: 'challenges.criteria.thermal_envelope',
          passed: maxCoolantC < 105 && noCritical,
          actualDisplay: `${maxCoolantC.toFixed(1)} °C · ${run.summary.overallStatus.toUpperCase()}`,
          targetDisplay: '< 105 °C & 0 critical',
          score:
            maxCoolantC < 105 && noCritical
              ? scoreMaxTarget(maxCoolantC, 105, 92)
              : 0,
          weight: 20,
        },
      ];

      return finalizeEvaluation('challenge-eu40t-ecoloop', config, criteria, options?.evaluatedAt);
    },
  },
  {
    id: 'challenge-alpine-veb-descent',
    titleKey: 'challenges.alpine_veb_descent.title',
    subtitleKey: 'challenges.alpine_veb_descent.subtitle',
    descriptionKey: 'challenges.alpine_veb_descent.description',
    difficulty: 'master',
    category: 'heavy_haul',
    recommendedPresetId: 'ref-hd16-i6',
    evaluate: (config: EngineConfig, sweep: DynoSweepResult, options?: ChallengeEvalOptions) => {
      const vehicle64t = getVehiclePreset('nordic_64t_modular');
      const run = runVehicleSimulation(config, vehicle64t, 'alpine_pass_veb', {
        dtS: 0.05,
        sampleIntervalS: 2.0,
        createdAt: 0,
        runId: `ch-alpine64t-${config.id}`,
      });

      const minClimbKmh = (run.summary.minClimbSpeedMs ?? 0) * 3.6;
      const peakBrakeC = run.summary.peakServiceBrakeTempK - 273.15;
      const vebSharePct = run.summary.vebBrakingShare * 100;
      const maxCoolantC = run.summary.maxCoolantTempK - 273.15;
      const maxPistonC = run.summary.maxPistonTempK - 273.15;
      const noCritical =
        run.completed &&
        !run.stalledOnGrade &&
        run.summary.overallStatus !== 'critical' &&
        sweep.overallStatus !== 'critical';

      const criteria: ChallengeCriterionResult[] = [
        {
          id: 'climb_speed',
          labelKey: 'challenges.criteria.min_climb_speed',
          passed: run.completed && minClimbKmh >= 40,
          actualDisplay: `${minClimbKmh.toFixed(1)} km/h`,
          targetDisplay: '≥ 40.0 km/h (+5.5%)',
          score: run.completed ? scoreMinTarget(minClimbKmh, 40, 50) : 0,
          weight: 25,
        },
        {
          id: 'brake_temp',
          labelKey: 'challenges.criteria.max_brake_temp',
          passed: run.completed && peakBrakeC < 350,
          actualDisplay: `${peakBrakeC.toFixed(0)} °C`,
          targetDisplay: '< 350 °C (0 fade)',
          score: run.completed ? scoreMaxTarget(peakBrakeC, 350, 220) : 0,
          weight: 25,
        },
        {
          id: 'veb_share',
          labelKey: 'challenges.criteria.min_veb_share',
          passed: run.completed && vebSharePct >= 55,
          actualDisplay: `${vebSharePct.toFixed(0)} %`,
          targetDisplay: '≥ 55 % VEB+',
          score: run.completed ? scoreMinTarget(vebSharePct, 55, 78) : 0,
          weight: 20,
        },
        {
          id: 'thermal_envelope',
          labelKey: 'challenges.criteria.thermal_envelope',
          passed: maxCoolantC < 108 && maxPistonC < 380,
          actualDisplay: `${maxCoolantC.toFixed(0)} °C / ${maxPistonC.toFixed(0)} °C`,
          targetDisplay: 'Coolant < 108 °C · Piston < 380 °C',
          score:
            maxCoolantC < 108 && maxPistonC < 380
              ? 0.5 * scoreMaxTarget(maxCoolantC, 108, 95) +
                0.5 * scoreMaxTarget(maxPistonC, 380, 320)
              : 0,
          weight: 15,
        },
        {
          id: 'safety',
          labelKey: 'challenges.criteria.no_critical_limits',
          passed: noCritical,
          actualDisplay: run.summary.overallStatus.toUpperCase(),
          targetDisplay: '0 critical limits',
          score: noCritical
            ? run.summary.overallStatus === 'ok'
              ? 100
              : 80
            : 0,
          weight: 15,
        },
      ];

      return finalizeEvaluation('challenge-alpine-veb-descent', config, criteria, options?.evaluatedAt);
    },
  },
];

export const ENGINEERING_CHALLENGES: readonly ChallengeDefinition[] =
  INTERNAL_ENGINEERING_CHALLENGES.map((ch) => ({
    id: ch.id,
    titleKey: ch.titleKey,
    subtitleKey: ch.subtitleKey,
    descriptionKey: ch.descriptionKey,
    difficulty: ch.difficulty,
    category: ch.category,
    recommendedPresetId: ch.recommendedPresetId,
    evaluate: (config: EngineConfig, sweep: DynoSweepResult) => ch.evaluate(config, sweep),
  }));

const INTERNAL_CHALLENGE_MAP = new Map<string, InternalChallengeDefinition>(
  INTERNAL_ENGINEERING_CHALLENGES.map((ch) => [ch.id, ch]),
);

/**
 * Deterministic challenge evaluation helper accepting an optional `evaluatedAt` timestamp
 * instead of wall-clock `Date.now()` when provided.
 */
export function evaluateChallenge(
  challengeOrId: string | ChallengeDefinition,
  config: EngineConfig,
  sweep: DynoSweepResult,
  options?: ChallengeEvalOptions,
): ChallengeEvaluation {
  const id = typeof challengeOrId === 'string' ? challengeOrId : challengeOrId.id;
  const internal = INTERNAL_CHALLENGE_MAP.get(id);
  if (internal) {
    return internal.evaluate(config, sweep, options);
  }
  if (typeof challengeOrId !== 'string') {
    const res = challengeOrId.evaluate(config, sweep);
    return options?.evaluatedAt !== undefined && Number.isFinite(options.evaluatedAt)
      ? { ...res, evaluatedAt: options.evaluatedAt }
      : res;
  }
  throw new Error(`Unknown challenge ID: ${challengeOrId}`);
}


