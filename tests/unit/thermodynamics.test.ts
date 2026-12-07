import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AMBIENT,
  evaluateOperatingPoint,
  REFERENCE_ENGINES,
  runWotSweep,
} from '../../src/sim';

describe('Thermodynamics, Energy Balance & Loss Accounting', () => {
  it('enforces exact torque-power relationship P = T * omega across every operating point', () => {
    for (const engine of REFERENCE_ENGINES) {
      const sweep = runWotSweep(engine, DEFAULT_AMBIENT, 100);
      for (const pt of sweep.points) {
        const expectedPowerW = pt.torqueNm * pt.angularVelocityRadS;
        expect(pt.brakePowerW).toBeCloseTo(expectedPowerW, 4);
      }
    }
  });

  it('derives BMEP strictly from IMEP_gross - PMEP - FMEP + CompoundMEP without double-counting', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const compoundConfig = { ...hd13, aspiration: 'compound_turbo' as const };

    for (const cfg of [hd13, compoundConfig]) {
      const sweep = runWotSweep(cfg, DEFAULT_AMBIENT, 100);
      for (const pt of sweep.points) {
        expect(pt.imepNetPa).toBeCloseTo(pt.imepGrossPa - pt.pmepPa, 3);
        expect(pt.bmepPa).toBeCloseTo(
          pt.imepNetPa - pt.fmepPa + pt.compoundMepPa,
          3,
        );
        // Verify torque matches BMEP * Vd / (4 * pi)
        const expectedTorque = (pt.bmepPa * sweep.geometry.totalDisplacementM3) / (4 * Math.PI);
        expect(pt.torqueNm).toBeCloseTo(expectedTorque, 3);
      }
    }
  });

  it('strictly obeys the First Law of Thermodynamics (Energy Balance < 1e-6 error) and physically realistic efficiencies', () => {
    for (const engine of REFERENCE_ENGINES) {
      const sweep = runWotSweep(engine, DEFAULT_AMBIENT, 100);
      for (const pt of sweep.points) {
        const eb = pt.energyBalance;
        if (eb.fuelPowerW > 0 && pt.brakePowerW >= 0) {
          const sumOut =
            eb.brakePowerW +
            eb.frictionPowerW +
            eb.pumpingPowerW +
            eb.coolantHeatPowerW +
            eb.exhaustEnthalpyPowerW +
            eb.unburnedFuelPowerW;

          expect(eb.relativeError).toBeLessThan(1e-6);
          expect(sumOut).toBeCloseTo(eb.fuelPowerW, 2);
          // Brake mechanical energy must NEVER exceed fuel chemical energy
          expect(eb.brakePowerW).toBeLessThan(eb.fuelPowerW);
          // Realistic heavy-duty CI thermal efficiency ceiling
          expect(pt.brakeThermalEfficiency).toBeGreaterThan(0.1);
          expect(pt.brakeThermalEfficiency).toBeLessThan(0.56);
        }
      }
    }
  });

  it('produces physically distinct combustion, fuel consumption, and CO2 for LNG Dual-Fuel vs Diesel', () => {
    const diesel13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const lng13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-g13-lng')!;

    const ptDiesel = evaluateOperatingPoint(diesel13, 1300, 1.0);
    const ptLng = evaluateOperatingPoint(lng13, 1300, 1.0);

    expect(ptDiesel.bsfcKgPerJ).not.toBeNull();
    expect(ptLng.bsfcKgPerJ).not.toBeNull();
    expect(ptDiesel.specificCo2KgPerJ).not.toBeNull();
    expect(ptLng.specificCo2KgPerJ).not.toBeNull();

    // Because CH4 has ~17% higher LHV (50 MJ/kg vs 42.7 MJ/kg), mass BSFC is lower for LNG
    expect(ptLng.bsfcKgPerJ!).toBeLessThan(ptDiesel.bsfcKgPerJ!);
    // Tank-to-wheel specific CO2 must be notably lower for HPDI LNG than pure diesel
    expect(ptLng.specificCo2KgPerJ!).toBeLessThan(ptDiesel.specificCo2KgPerJ! * 0.85);
  });

  it('handles zero-throttle motoring (engine braking) without NaN or divide-by-zero', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const motoring = evaluateOperatingPoint(hd13, 1800, 0);
    expect(motoring.torqueNm).toBeLessThan(0);
    expect(motoring.brakePowerW).toBeLessThan(0);
    expect(motoring.fuelMassFlowKgS).toBe(0);
    expect(motoring.bsfcKgPerJ).toBeNull();
    expect(Number.isFinite(motoring.exhaustTempK)).toBe(true);
    expect(motoring.exhaustTempK).toBeGreaterThan(250);
  });

  it('conserves energy when turbo-compound recovers exhaust enthalpy', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const single = evaluateOperatingPoint({ ...hd13, aspiration: 'single_turbo' }, 1300, 1.0);
    const compound = evaluateOperatingPoint({ ...hd13, aspiration: 'compound_turbo' }, 1300, 1.0);

    expect(compound.compoundPowerW).toBeGreaterThan(0);
    expect(compound.energyBalance.relativeError).toBeLessThan(1e-6);
    expect(compound.brakeThermalEfficiency).toBeGreaterThan(single.brakeThermalEfficiency);
    expect(compound.exhaustTempK).toBeLessThan(single.exhaustTempK + 30);
  });
});
