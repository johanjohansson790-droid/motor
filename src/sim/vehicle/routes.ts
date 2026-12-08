/**
 * Engine Works — European & Nordic Heavy-Duty Test Routes (Strict SI Units)
 *
 * Provides 4 deterministic distance-indexed route profiles with:
 * - C^1 smooth 100 m cubic-Hermite grade blending across every segment boundary
 * - Exact closed-form elevation integration (dz/ds = gradePercent(s) / 100)
 * - ISA barometric altitude pressure lapse p_amb(z)
 * - Predictive 250 m kinematic speed-limit & stop lookahead
 */

import type { AmbientConditions } from '../types';
import type { RouteId, RouteProfile, RouteSegment } from './vehicleTypes';

const KMH_TO_MS = 1 / 3.6;
const GRADE_BLEND_LENGTH_M = 100;

export const ROUTE_PROFILES: Record<RouteId, RouteProfile> = {
  eu_highway_ecoloop: {
    id: 'eu_highway_ecoloop',
    titleKey: 'vehicle.routes.eu_highway_ecoloop.title',
    subtitleKey: 'vehicle.routes.eu_highway_ecoloop.subtitle',
    totalDistanceM: 20_000,
    startElevationM: 100,
    useAltitudePressure: false,
    maxGradePercent: 1.4,
    minGradePercent: -1.4,
    recommendedVehiclePresetId: 'eu_40t_semi',
    segments: [
      { startM: 0, endM: 2_500, gradePercent: 0.0, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'flat_start' },
      { startM: 2_500, endM: 5_000, gradePercent: 0.8, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'roll_up_1' },
      { startM: 5_000, endM: 7_500, gradePercent: -0.8, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'roll_dn_1' },
      { startM: 7_500, endM: 10_000, gradePercent: 1.4, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'hill_up' },
      { startM: 10_000, endM: 12_500, gradePercent: -1.4, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'hill_dn' },
      { startM: 12_500, endM: 15_000, gradePercent: 0.8, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'roll_up_2' },
      { startM: 15_000, endM: 17_500, gradePercent: -0.8, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'roll_dn_2' },
      { startM: 17_500, endM: 20_000, gradePercent: 0.0, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'flat_end' },
    ],
  },
  nordic_timber_hct: {
    id: 'nordic_timber_hct',
    titleKey: 'vehicle.routes.nordic_timber_hct.title',
    subtitleKey: 'vehicle.routes.nordic_timber_hct.subtitle',
    totalDistanceM: 18_000,
    startElevationM: 120,
    useAltitudePressure: true,
    maxGradePercent: 4.5,
    minGradePercent: -3.5,
    recommendedVehiclePresetId: 'nordic_74t_hct',
    segments: [
      {
        startM: 0,
        endM: 2_000,
        gradePercent: 1.0,
        speedLimitMs: 60 * KMH_TO_MS,
        surfaceCrrMultiplier: 1.08,
        labelKey: 'forest_road',
      },
      { startM: 2_000, endM: 5_500, gradePercent: 0.0, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'highway_flat' },
      { startM: 5_500, endM: 8_000, gradePercent: 4.5, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'hallandsasen_climb' },
      { startM: 8_000, endM: 9_500, gradePercent: 0.0, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'ridge_plateau' },
      { startM: 9_500, endM: 12_500, gradePercent: -3.5, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'ridge_descent' },
      { startM: 12_500, endM: 14_500, gradePercent: 1.5, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'rolling_up' },
      { startM: 14_500, endM: 16_500, gradePercent: -2.0, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'rolling_down' },
      { startM: 16_500, endM: 18_000, gradePercent: 0.0, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'sawmill_approach' },
    ],
  },
  alpine_pass_veb: {
    id: 'alpine_pass_veb',
    titleKey: 'vehicle.routes.alpine_pass_veb.title',
    subtitleKey: 'vehicle.routes.alpine_pass_veb.subtitle',
    totalDistanceM: 16_000,
    startElevationM: 1050,
    useAltitudePressure: true,
    maxGradePercent: 5.5,
    minGradePercent: -7.5,
    recommendedVehiclePresetId: 'nordic_64t_modular',
    segments: [
      { startM: 0, endM: 4_500, gradePercent: 5.5, speedLimitMs: 70 * KMH_TO_MS, labelKey: 'alpine_ascent' },
      { startM: 4_500, endM: 6_000, gradePercent: 0.0, speedLimitMs: 70 * KMH_TO_MS, labelKey: 'summit_plateau' },
      { startM: 6_000, endM: 9_000, gradePercent: -6.5, speedLimitMs: 60 * KMH_TO_MS, labelKey: 'descent_upper' },
      { startM: 9_000, endM: 12_000, gradePercent: -7.5, speedLimitMs: 60 * KMH_TO_MS, labelKey: 'descent_steep' },
      { startM: 12_000, endM: 14_500, gradePercent: -6.3, speedLimitMs: 60 * KMH_TO_MS, labelKey: 'descent_lower' },
      { startM: 14_500, endM: 16_000, gradePercent: 0.0, speedLimitMs: 70 * KMH_TO_MS, labelKey: 'valley_runoff' },
    ],
  },
  regional_distribution: {
    id: 'regional_distribution',
    titleKey: 'vehicle.routes.regional_distribution.title',
    subtitleKey: 'vehicle.routes.regional_distribution.subtitle',
    totalDistanceM: 12_000,
    startElevationM: 40,
    useAltitudePressure: false,
    maxGradePercent: 3.5,
    minGradePercent: -3.0,
    recommendedVehiclePresetId: 'eu_40t_semi',
    segments: [
      {
        startM: 0,
        endM: 2_500,
        gradePercent: 0.5,
        speedLimitMs: 50 * KMH_TO_MS,
        stopAtEnd: true,
        stopDwellS: 4.0,
        labelKey: 'urban_stop_1',
      },
      { startM: 2_500, endM: 4_500, gradePercent: 2.5, speedLimitMs: 70 * KMH_TO_MS, labelKey: 'ring_ramp' },
      {
        startM: 4_500,
        endM: 6_000,
        gradePercent: -1.5,
        speedLimitMs: 60 * KMH_TO_MS,
        stopAtEnd: true,
        stopDwellS: 4.0,
        labelKey: 'depot_stop_2',
      },
      { startM: 6_000, endM: 8_000, gradePercent: 0.0, speedLimitMs: 80 * KMH_TO_MS, labelKey: 'regional_arterial' },
      {
        startM: 8_000,
        endM: 9_500,
        gradePercent: -2.5,
        speedLimitMs: 60 * KMH_TO_MS,
        stopAtEnd: true,
        stopDwellS: 4.0,
        labelKey: 'hub_stop_3',
      },
      { startM: 9_500, endM: 11_000, gradePercent: 3.5, speedLimitMs: 60 * KMH_TO_MS, labelKey: 'bridge_climb' },
      {
        startM: 11_000,
        endM: 12_000,
        gradePercent: -3.0,
        speedLimitMs: 50 * KMH_TO_MS,
        stopAtEnd: true,
        stopDwellS: 0,
        labelKey: 'final_depot',
      },
    ],
  },
};

export const ROUTE_LIST: readonly RouteProfile[] = [
  ROUTE_PROFILES.eu_highway_ecoloop,
  ROUTE_PROFILES.nordic_timber_hct,
  ROUTE_PROFILES.alpine_pass_veb,
  ROUTE_PROFILES.regional_distribution,
];

/** Returns a route profile by ID (falls back to eu_highway_ecoloop). */
export function getRouteProfile(id: RouteId): RouteProfile {
  return ROUTE_PROFILES[id] ?? ROUTE_PROFILES.eu_highway_ecoloop;
}

/**
 * International Standard Atmosphere (ISA) barometric pressure lapse with altitude z [m ASL]:
 *   p_amb(z) = p_0 * (1 - 2.25577e-5 * z)^5.25588
 */
export function computeBarometricPressurePa(
  seaLevelPressurePa: number,
  elevationM: number,
): number {
  const safeP0 = Math.max(50_000, Number.isFinite(seaLevelPressurePa) ? seaLevelPressurePa : 101_325);
  const safeZ = Math.max(-500, Math.min(8_000, Number.isFinite(elevationM) ? elevationM : 0));
  const factor = Math.max(0.2, 1 - 2.25577e-5 * safeZ);
  return Math.max(50_000, safeP0 * Math.pow(factor, 5.25588));
}

export interface RouteSample {
  distanceM: number;
  segmentIndex: number;
  segment: RouteSegment;
  gradePercent: number;
  elevationM: number;
  speedLimitMs: number;
  surfaceCrrMultiplier: number;
  ambientPressurePa: number;
}

/**
 * Computes half-width h of the smooth cubic-Hermite grade blend centered on joint between
 * segment j and segment j+1 so blends never overlap adjacent joints.
 */
function jointHalfBlendM(segA: RouteSegment, segB: RouteSegment): number {
  const lenA = Math.max(0, segA.endM - segA.startM);
  const lenB = Math.max(0, segB.endM - segB.startM);
  return Math.min(GRADE_BLEND_LENGTH_M * 0.5, lenA * 0.45, lenB * 0.45);
}

/**
 * Samples route grade, exact analytically integrated elevation, posted speed limit,
 * surface rolling-resistance factor, and altitude-corrected ambient pressure at distanceM.
 *
 * Smoothstep grade transition across [x_j - h, x_j + h] (2h = 100 m):
 *   g(u) = g1 + (g2 - g1) * (3u^2 - 2u^3),  u = (s - (x_j - h)) / (2h)
 * Antiderivative:
 *   integral_0^u g(t) * (2h/100) dt = (2h/100) * (g1*u + (g2 - g1)*(u^3 - 0.5*u^4))
 * Because smoothstep is odd-symmetric about u = 0.5, the integral over [0, 1] equals
 * (h*g1 + h*g2)/100, guaranteeing exact elevation continuity and zero integration drift.
 */
export function sampleRouteAtDistance(
  route: RouteProfile,
  distanceM: number,
  baseAmbientPressurePa = 101_325,
): RouteSample {
  const segs = route.segments;
  const s = Math.max(0, Math.min(route.totalDistanceM, Number.isFinite(distanceM) ? distanceM : 0));

  // Locate active segment
  let segmentIndex = segs.length - 1;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]!;
    if (s < seg.endM || i === segs.length - 1) {
      segmentIndex = i;
      break;
    }
  }
  const activeSeg = segs[segmentIndex]!;

  // Compute exact piecewise-linear elevation baseline up to s
  let elevationM = route.startElevationM;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]!;
    if (s <= seg.startM) break;
    const dx = Math.min(s, seg.endM) - seg.startM;
    elevationM += (dx * seg.gradePercent) / 100;
  }

  // Apply smooth 100 m cubic-Hermite grade blend & exact elevation correction near internal joints
  let gradePercent = activeSeg.gradePercent;
  for (let j = 0; j < segs.length - 1; j++) {
    const segA = segs[j]!;
    const segB = segs[j + 1]!;
    const xJoint = segA.endM;
    const h = jointHalfBlendM(segA, segB);
    if (h <= 0) continue;

    const blendStart = xJoint - h;
    const blendEnd = xJoint + h;
    if (s > blendStart && s < blendEnd) {
      const g1 = segA.gradePercent;
      const g2 = segB.gradePercent;
      const dg = g2 - g1;
      const u = (s - blendStart) / (2 * h);
      const smooth = 3 * u * u - 2 * u * u * u;
      gradePercent = g1 + dg * smooth;

      // Exact difference between smooth-grade elevation and piecewise-linear elevation inside [blendStart, blendEnd]
      const smoothDeltaH = ((2 * h) / 100) * (g1 * u + dg * (u * u * u - 0.5 * u * u * u * u));
      const linearDeltaH =
        s <= xJoint
          ? ((s - blendStart) * g1) / 100
          : (h * g1 + (s - xJoint) * g2) / 100;
      elevationM += smoothDeltaH - linearDeltaH;
      break;
    }
  }

  const ambientPressurePa = route.useAltitudePressure
    ? computeBarometricPressurePa(baseAmbientPressurePa, elevationM)
    : baseAmbientPressurePa;

  return {
    distanceM: s,
    segmentIndex,
    segment: activeSeg,
    gradePercent,
    elevationM,
    speedLimitMs: activeSeg.speedLimitMs,
    surfaceCrrMultiplier: activeSeg.surfaceCrrMultiplier ?? 1.0,
    ambientPressurePa,
  };
}

/**
 * International Standard Atmosphere (ISA) tropospheric temperature lapse with altitude z [m ASL]:
 *   T_amb(z) = max(220 K, T_0 - 0.0065 * z)
 */
export function computeIsaTemperatureK(
  seaLevelTempK: number,
  elevationM: number,
): number {
  const safeT0 = Math.max(220, Number.isFinite(seaLevelTempK) ? seaLevelTempK : 298.15);
  const safeZ = Math.max(-500, Math.min(8_000, Number.isFinite(elevationM) ? elevationM : 0));
  return Math.max(220, safeT0 - 0.0065 * safeZ);
}

/**
 * Returns local ambient conditions (ISA barometric pressure & temperature lapse from sea level
 * when altitude effects are enabled on the route, including at startElevationM such as 1050 m ASL
 * on Alpine Pass).
 */
export function computeRouteAmbient(
  route: RouteProfile,
  elevationM: number,
  baseAmbient: AmbientConditions,
): AmbientConditions {
  if (!route.useAltitudePressure) {
    return baseAmbient;
  }
  const pressurePa = computeBarometricPressurePa(baseAmbient.pressurePa, elevationM);
  const temperatureK = computeIsaTemperatureK(baseAmbient.temperatureK, elevationM);
  return { pressurePa, temperatureK };
}

export interface LookaheadTarget {
  targetSpeedMs: number;
  upcomingStopDistM: number | null;
  upcomingStopSegIndex: number | null;
  currentLimitMs: number;
}

/**
 * Predictive kinematic speed planner looking ahead `lookaheadM` (default 250 m)
 * for upcoming lower speed limits or mandatory full delivery stops.
 */
export function computeLookaheadTargetSpeedMs(
  route: RouteProfile,
  distanceM: number,
  completedStopSegs: ReadonlySet<number>,
  lookaheadM = 250,
  planDecelMs2 = 0.75,
): LookaheadTarget {
  const segs = route.segments;
  const s = Math.max(0, Math.min(route.totalDistanceM, distanceM));
  let curIdx = segs.length - 1;
  for (let i = 0; i < segs.length; i++) {
    if (s < segs[i]!.endM || i === segs.length - 1) {
      curIdx = i;
      break;
    }
  }

  const currentLimitMs = segs[curIdx]!.speedLimitMs;
  let targetSpeedMs = currentLimitMs;
  let upcomingStopDistM: number | null = null;
  let upcomingStopSegIndex: number | null = null;

  for (let i = curIdx; i < segs.length; i++) {
    const seg = segs[i]!;
    if (seg.startM > s + lookaheadM) break;

    // Upcoming lower speed limit at seg.startM
    if (i > curIdx && seg.speedLimitMs < currentLimitMs) {
      const distToDrop = Math.max(0, seg.startM - s);
      if (distToDrop <= lookaheadM) {
        const vPlan = Math.sqrt(seg.speedLimitMs * seg.speedLimitMs + 2 * planDecelMs2 * distToDrop);
        if (vPlan < targetSpeedMs) {
          targetSpeedMs = vPlan;
        }
      }
    }

    // Upcoming full stop at seg.endM
    if (seg.stopAtEnd && !completedStopSegs.has(i)) {
      const distToStop = Math.max(0, seg.endM - s);
      if (distToStop <= lookaheadM) {
        if (upcomingStopDistM === null || distToStop < upcomingStopDistM) {
          upcomingStopDistM = distToStop;
          upcomingStopSegIndex = i;
        }
        const vStop = distToStop <= 1.5 ? 0 : Math.sqrt(2 * planDecelMs2 * (distToStop - 1.0));
        if (vStop < targetSpeedMs) {
          targetSpeedMs = vStop;
        }
      }
    }
  }

  return {
    targetSpeedMs: Math.max(0, targetSpeedMs),
    upcomingStopDistM,
    upcomingStopSegIndex,
    currentLimitMs,
  };
}
