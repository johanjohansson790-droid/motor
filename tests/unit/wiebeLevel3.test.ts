import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AMBIENT,
  REFERENCE_ENGINES,
  type EngineConfig,
  type FuelType,
} from '../../src/sim';
import { simulateWiebeCycle } from '../../src/sim/thermodynamics/wiebeLevel3';

describe('Phase 4 Optional Level 3 0D Crank-Angle Wiebe + Woschni Cycle Solver', () => {
  const hd13 = REFERENCE_ENGINES[2]!; // Diesel I6
  const g13 = REFERENCE_ENGINES[6]!;  // HPDI LNG I6
  const h13 = REFERENCE_ENGINES[7]!;  // H2-ICE I6

  const baseSi: EngineConfig = {
    ...REFERENCE_ENGINES[0]!,
    id: 'wiebe-si-test',
    name: 'Wiebe SI Test',
    boreM: 0.105,
    strokeM: 0.115,
    conRodLengthM: 0.195,
    compressionRatio: 10.5,
    blockMaterial: 'aluminum',
    headMaterial: 'aluminum',
    pistonMaterial: 'forged_aluminum',
    fuelType: 'gasoline',
    injectionPressurePa: 15e6,
    injectionTimingDegBTDC: 18,
    maxFuelPerCycleKg: 140e-6,
    minLambda: 0.90,
    aspiration: 'single_turbo',
    targetBoostPa: 1.0e5,
    intercoolerEfficiency: 0.80,
    idleRpm: 750,
    governedPeakPowerRpm: 4500,
    redlineRpm: 5400,
  };

  it('satisfies non-tautological First-Law energy balance (< 1e-6) and realistic Woschni heat loss across all 6 fuels', () => {
    const cases: Array<{ fuel: FuelType; cfg: EngineConfig; rpm: number }> = [
      { fuel: 'diesel', cfg: hd13, rpm: 1300 },
      { fuel: 'lng_dual_fuel', cfg: g13, rpm: 1300 },
      { fuel: 'gasoline', cfg: { ...baseSi, fuelType: 'gasoline' }, rpm: 3000 },
      { fuel: 'ethanol_e85', cfg: { ...baseSi, fuelType: 'ethanol_e85' }, rpm: 3000 },
      { fuel: 'cng', cfg: { ...baseSi, fuelType: 'cng', compressionRatio: 12.5, injectionTimingDegBTDC: 22 }, rpm: 3000 },
      { fuel: 'hydrogen', cfg: h13, rpm: 1400 },
    ];

    for (const { fuel, cfg, rpm } of cases) {
      const res = simulateWiebeCycle(cfg, rpm, 1.0, DEFAULT_AMBIENT);
      console.log(
        `${fuel.padEnd(14)} ${res.wiebeMode.padEnd(6)} ` +
          `PCP=${(res.peakCylinderPressurePa / 1e5).toFixed(1)}bar@${res.peakPressureAngleDeg >= 0 ? '+' : ''}${res.peakPressureAngleDeg}deg ` +
          `CA10/50/90=${res.ca10Deg.toFixed(1)}/${res.ca50Deg.toFixed(1)}/${res.ca90Deg.toFixed(1)} ` +
          `dur=${res.burnDuration10To90Deg.toFixed(1)}deg ` +
          `dp=${(res.maxPressureRiseRatePaPerDeg / 1e5).toFixed(1)}bar/deg ` +
          `IMEPg/PMEP=${(res.imepGrossPa / 1e5).toFixed(1)}/${(res.pmepPa / 1e5).toFixed(2)}bar ` +
          `Qw=${(res.cycleEnergyJ.wallHeatLossFraction * 100).toFixed(1)}% ` +
          `err=${res.cycleEnergyJ.relativeError.toExponential(2)}`,
      );
      expect(res.modelLevel).toBe('level3_0d_wiebe');
      expect(res.samples).toHaveLength(721);
      expect(res.samples[0]!.crankAngleDeg).toBe(-360);
      expect(res.samples[720]!.crankAngleDeg).toBe(360);

      // Non-tautological First-Law conservation (< 1e-6)
      expect(res.cycleEnergyJ.fuelEnergyJ).toBeGreaterThan(0);
      expect(res.cycleEnergyJ.relativeError, `${fuel} First-Law relative error`).toBeLessThan(1e-6);

      // Independently verify sum of closed-cycle energy outputs equals fuelEnergyJ
      const sumOut =
        res.cycleEnergyJ.grossIndicatedWorkJ +
        res.cycleEnergyJ.wallHeatLossJ +
        res.cycleEnergyJ.deltaInternalEnergyJ +
        res.cycleEnergyJ.unburnedFuelEnergyJ;
      expect(Math.abs(res.cycleEnergyJ.fuelEnergyJ - sumOut) / res.cycleEnergyJ.fuelEnergyJ).toBeLessThan(1e-6);

      // Realistic Woschni wall heat loss share (8% .. 30% of fuel energy)
      expect(res.cycleEnergyJ.wallHeatLossFraction, `${fuel} wall heat share`).toBeGreaterThan(0.08);
      expect(res.cycleEnergyJ.wallHeatLossFraction, `${fuel} wall heat share`).toBeLessThan(0.30);

      // Burn phasing ordering: CA10 < CA50 < CA90 and realistic peak pressure angle ATDC
      expect(res.ca10Deg).toBeLessThan(res.ca50Deg);
      expect(res.ca50Deg).toBeLessThan(res.ca90Deg);
      expect(res.burnDuration10To90Deg).toBeGreaterThan(10);
      expect(res.peakPressureAngleDeg, `${fuel} theta_PCP`).toBeGreaterThanOrEqual(4);
      expect(res.peakPressureAngleDeg, `${fuel} theta_PCP`).toBeLessThanOrEqual(22);

      // Zero NaN / Infinity in samples
      for (const s of res.samples) {
        expect(Number.isFinite(s.pressurePa)).toBe(true);
        expect(Number.isFinite(s.temperatureK)).toBe(true);
        expect(s.pressurePa).toBeGreaterThan(10_000);
        expect(s.temperatureK).toBeGreaterThan(200);
      }
    }
  });

  it('distinguishes Double Wiebe (CI Diesel) from fast narrow Single Wiebe (Hydrogen)', () => {
    const dieselRes = simulateWiebeCycle(hd13, 1300, 1.0, DEFAULT_AMBIENT);
    const h2Res = simulateWiebeCycle(h13, 1300, 1.0, DEFAULT_AMBIENT);

    expect(dieselRes.wiebeMode).toBe('double');
    expect(h2Res.wiebeMode).toBe('single');
    // Fast H2 flame burns in significantly shorter CA10-90 duration than diffusion-tailed diesel
    expect(h2Res.burnDuration10To90Deg).toBeLessThan(dieselRes.burnDuration10To90Deg - 5);
    // H2 higher wallHeatLossMultiplier (1.12) & fast near-TDC combustion yields substantial Woschni wall heat share
    expect(h2Res.cycleEnergyJ.wallHeatLossFraction).toBeGreaterThan(0.10);
  });

  it('responds monotonically to timing advance (earlier CA50, earlier theta_PCP, higher PCP & dp/dtheta)', () => {
    const retarded = simulateWiebeCycle({ ...hd13, injectionTimingDegBTDC: 3.0 }, 1300, 1.0, DEFAULT_AMBIENT);
    const advanced = simulateWiebeCycle({ ...hd13, injectionTimingDegBTDC: 9.0 }, 1300, 1.0, DEFAULT_AMBIENT);

    expect(advanced.ca50Deg).toBeLessThan(retarded.ca50Deg - 3.0);
    expect(advanced.peakPressureAngleDeg).toBeLessThanOrEqual(retarded.peakPressureAngleDeg);
    expect(advanced.peakCylinderPressurePa).toBeGreaterThan(retarded.peakCylinderPressurePa + 15e5);
    expect(advanced.maxPressureRiseRatePaPerDeg).toBeGreaterThan(retarded.maxPressureRiseRatePaPerDeg);
  });

  it('produces substantially higher gas-exchange PMEP on throttled part-load SI than WOT', () => {
    const naGas: EngineConfig = {
      ...baseSi,
      aspiration: 'naturally_aspirated',
      targetBoostPa: 0,
    };
    const wot = simulateWiebeCycle(naGas, 2500, 1.0, DEFAULT_AMBIENT);
    const partLoad = simulateWiebeCycle(naGas, 2500, 0.25, DEFAULT_AMBIENT);

    expect(partLoad.pmepPa).toBeGreaterThan(wot.pmepPa + 25_000);
    expect(partLoad.cycleEnergyJ.pumpingWorkJ).toBeGreaterThan(wot.cycleEnergyJ.pumpingWorkJ);
  });

  it('handles zero-throttle motoring cleanly with zero NaN and bit-identical determinism', () => {
    const motorA = simulateWiebeCycle(hd13, 1800, 0, DEFAULT_AMBIENT);
    const motorB = simulateWiebeCycle(hd13, 1800, 0, DEFAULT_AMBIENT);

    expect(motorA).toEqual(motorB);
    expect(motorA.cycleEnergyJ.fuelEnergyJ).toBe(0);
    expect(motorA.cycleEnergyJ.relativeError).toBe(0);
    expect(motorA.peakCylinderPressurePa).toBeGreaterThan(30e5);
    expect(motorA.peakPressureAngleDeg).toBeGreaterThanOrEqual(-3);
    expect(motorA.peakPressureAngleDeg).toBeLessThanOrEqual(2);
    expect(motorA.indicatedThermalEfficiency).toBe(0);
    expect(motorA.brakeThermalEfficiency).toBe(0);
  });
});
