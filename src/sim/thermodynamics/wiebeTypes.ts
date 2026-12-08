/**
 * Engine Works — Phase 4 Optional Level 3 0D Crank-Angle Wiebe + Woschni Cycle Types (Internal SI Units)
 *
 * Strictly opt-in 1 deg CA 0D thermodynamic cycle solver over 720 deg (-360..+360 deg, 0 deg = Firing TDC):
 * - Volume: m^3
 * - Pressure: Pa
 * - Temperature: K
 * - Energy: J
 * - Heat release & loss rates: J/deg CA
 * - Woschni heat transfer coefficient: W/(m^2*K)
 *
 * Scientific honesty: Level 3 0D single-zone Wiebe + Woschni model — NOT 1D gas dynamics / CFD.
 */

import type {
  AmbientConditions,
  OperatingPointOverrides,
  OperatingPointResult,
  ThermalNodesState,
} from '../types';

export interface WiebeCycleOptions {
  /** Output crank-angle sampling resolution in deg CA (default 1 deg -> 721 points from -360 to +360) */
  crankAngleStepDeg?: number;
  /** Optional 8-node thermal state for area-weighted combustion chamber wall temperature Tw */
  thermalNodes?: ThermalNodesState;
  /** Optional explicit lumped combustion chamber wall temperature override in K */
  wallTempK?: number;
  /** Optional operating point overrides forwarded to Level 1 boundary anchoring */
  overrides?: OperatingPointOverrides;
  /** Activate motored engine braking (enables VEB+ decompression loop near TDC on 4-valve CI) */
  engineBrakeActive?: boolean;
  /** Engine brake mode ('veb_plus' default on 4V CI when engineBrakeActive is true; else 'exhaust_brake') */
  engineBrakeType?: 'exhaust_brake' | 'veb_plus';
}

export interface WiebeCycleSample {
  /** Crank angle in degrees (-360..+360; 0 deg = firing TDC) */
  crankAngleDeg: number;
  /** Instantaneous cylinder volume in m^3 */
  volumeM3: number;
  /** Instantaneous in-cylinder absolute pressure in Pa */
  pressurePa: number;
  /** Parallel true RK4 motored reference pressure in Pa (zero heat release) */
  motoredPressurePa: number;
  /** Instantaneous pressure derivative dp/dtheta in Pa/deg CA */
  dpDThetaPaPerDeg: number;
  /** Instantaneous bulk gas temperature in K */
  temperatureK: number;
  /** Normalized Wiebe cumulative mass fraction burned x_b (0..1) */
  burnFraction: number;
  /** Gross chemical heat release rate dQ_chem/dtheta in J/deg CA */
  heatReleaseRateJPerDeg: number;
  /** Net apparent heat release rate (dQ_chem/dtheta - dQ_wall/dtheta) in J/deg CA */
  netHeatReleaseRateJPerDeg: number;
  /** Instantaneous Woschni wall heat loss rate dQ_wall/dtheta in J/deg CA */
  wallHeatLossRateJPerDeg: number;
  /** Instantaneous Woschni convective heat transfer coefficient h_g in W/(m^2*K) */
  woschniCoeffWM2K: number;
}

/** Non-tautological closed-cycle First-Law energy balance per cylinder per 720 deg cycle (all J). */
export interface WiebeCycleEnergyBalance {
  /** Total fuel chemical energy per cylinder per cycle Q_fuel (J) */
  fuelEnergyJ: number;
  /** Chemical heat released Q_chem = eta_c * Q_fuel (J) */
  chemicalHeatReleasedJ: number;
  /** Independently integrated gross indicated work W_gross over -180..+180 deg (J) */
  grossIndicatedWorkJ: number;
  /** Independently integrated gas-exchange pumping work W_pump (J, positive = loss) */
  pumpingWorkJ: number;
  /** Net indicated work W_net = W_gross - W_pump (J) */
  netIndicatedWorkJ: number;
  /** Independently integrated Woschni wall heat loss Q_wall over -180..+180 deg (J) */
  wallHeatLossJ: number;
  /** Change in closed-cycle gas internal energy U(+180 deg) - U(-180 deg) (J) */
  deltaInternalEnergyJ: number;
  /** Unburned fuel energy Q_fuel * (1 - eta_c) (J) */
  unburnedFuelEnergyJ: number;
  /** Absolute First-Law residual |Q_fuel - (W_gross + Q_wall + deltaU + Q_unburned)| (J) */
  residualJ: number;
  /** Relative First-Law error (< 1e-6 on fueled cycles; 0 when fuelEnergyJ === 0) */
  relativeError: number;
  /** Wall heat loss share Q_wall / Q_fuel (0 when fuelEnergyJ === 0) */
  wallHeatLossFraction: number;
}

export interface WiebeCycleResult {
  modelLevel: 'level3_0d_wiebe';
  engineId: string;
  rpm: number;
  throttle: number;
  ambient: AmbientConditions;
  /** Double Wiebe (premixed + diffusion) for CI; single Wiebe for SI */
  wiebeMode: 'single' | 'double';
  /** 721 samples at 1 deg CA across -360..+360 deg */
  samples: WiebeCycleSample[];
  /** Trapped cylinder charge mass anchored to Level 1 volumetric efficiency [kg] */
  trappedMassKg: number;
  /** Estimated internal exhaust residual gas fraction x_res (0..0.12) */
  residualGasFraction: number;
  peakCylinderPressurePa: number;
  /** Crank angle of peak cylinder pressure in deg ATDC */
  peakPressureAngleDeg: number;
  /** Maximum pressure rise rate dp/dtheta in Pa/deg CA */
  maxPressureRiseRatePaPerDeg: number;
  /** Eng (2002) combustion ringing intensity [W/m^2] */
  ringingIntensityWM2: number;
  /** Livengood-Wu / Douaud-Eyzat crank-angle SI knock integral (>= 1.0 = autoignition; 0 for CI) */
  wiebeKnockIntegral: number;
  /** Crank angle (deg ATDC) where Livengood-Wu knock integral crosses 1.0, or null if knock-free */
  knockOnsetAngleDeg: number | null;
  /** Cam-profile intake valve closing angle (deg relative to firing TDC) */
  ivcDeg: number;
  /** Cam-profile exhaust valve opening angle (deg ATDC) */
  evoDeg: number;
  /** True when engine braking / VEB+ decompression mode was active */
  engineBrakeActive: boolean;
  peakGasTempK: number;
  meanWallTempK: number;
  /** Start of combustion in deg CA relative to firing TDC (negative = BTDC) */
  socDeg: number;
  /** Crank angle at 10% mass fraction burned (deg CA relative to firing TDC) */
  ca10Deg: number;
  /** Crank angle at 50% mass fraction burned (deg CA relative to firing TDC) */
  ca50Deg: number;
  /** Crank angle at 90% mass fraction burned (deg CA relative to firing TDC) */
  ca90Deg: number;
  /** Rapid combustion duration CA90 - CA10 in deg CA */
  burnDuration10To90Deg: number;
  imepGrossPa: number;
  pmepPa: number;
  imepNetPa: number;
  fmepPa: number;
  bmepPa: number;
  indicatedThermalEfficiency: number;
  brakeThermalEfficiency: number;
  cycleEnergyJ: WiebeCycleEnergyBalance;
  /** Anchoring Level 1 operating point result for side-by-side comparison */
  level1Reference: OperatingPointResult;
}
