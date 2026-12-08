import { describe, expect, it } from 'vitest';
import {
  computeGeometry,
  computeMeanPistonSpeed,
  computePeakPistonAcceleration,
  generateKinematicsCurve,
  REFERENCE_ENGINES,
  sampleCrankKinematics,
} from '../../src/sim';

describe('Engine Geometry & Slider-Crank Kinematics', () => {
  it('computes exact displacement matching verified Volvo D13 (131x158mm I6 = 12.777 L)', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const geom = computeGeometry(hd13);
    const dispL = geom.totalDisplacementM3 * 1000;
    expect(dispL).toBeCloseTo(12.7772, 3);
    expect(geom.cylinders).toBe(6);
    expect(geom.firingOrder).toEqual([1, 5, 3, 6, 2, 4]);
    expect(geom.estimatedDryMassKg).toBeGreaterThan(1050);
    expect(geom.estimatedDryMassKg).toBeLessThan(1350);
  });

  it('computes exact displacement matching verified Scania DC16 (130x154mm V8 = 16.353 L)', () => {
    const v8 = REFERENCE_ENGINES.find((e) => e.id === 'ref-v8-16')!;
    const geom = computeGeometry(v8);
    const dispL = geom.totalDisplacementM3 * 1000;
    expect(dispL).toBeCloseTo(16.3526, 3);
    expect(geom.cylinders).toBe(8);
    expect(geom.firingOrder).toHaveLength(8);
  });

  it('computes exact displacement for Volvo D11 (10.837 L) and D16 (16.123 L)', () => {
    const hd11 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd11-i6')!;
    const hd16 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd16-i6')!;
    expect(computeGeometry(hd11).totalDisplacementM3 * 1000).toBeCloseTo(10.8366, 3);
    expect(computeGeometry(hd16).totalDisplacementM3 * 1000).toBeCloseTo(16.1233, 3);
  });

  it('satisfies exact TDC and BDC boundary conditions for piston position and velocity', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const geom = computeGeometry(hd13);
    const tdc = sampleCrankKinematics(geom, 1500, 0);
    const bdc = sampleCrankKinematics(geom, 1500, 180);

    expect(tdc.pistonPositionFromTdcM).toBeCloseTo(0, 10);
    expect(tdc.pistonVelocityMs).toBeCloseTo(0, 10);
    expect(tdc.cylinderVolumeM3).toBeCloseTo(geom.clearanceVolumeM3, 10);

    expect(bdc.pistonPositionFromTdcM).toBeCloseTo(hd13.strokeM, 10);
    expect(Math.abs(bdc.pistonVelocityMs)).toBeLessThan(1e-10);
    expect(bdc.cylinderVolumeM3).toBeCloseTo(
      geom.clearanceVolumeM3 + geom.cylinderDisplacementM3,
      10,
    );

    // Compression ratio check: V(BDC) / V(TDC) === CR
    expect(bdc.cylinderVolumeM3 / tdc.cylinderVolumeM3).toBeCloseTo(hd13.compressionRatio, 6);
  });

  it('matches analytical peak acceleration at TDC and exact mean piston speed', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const geom = computeGeometry(hd13);
    const sp = computeMeanPistonSpeed(hd13.strokeM, 1800);
    // 2 * 0.158 * (1800/60) = 9.48 m/s
    expect(sp).toBeCloseTo(9.48, 6);

    const aMax = computePeakPistonAcceleration(geom, 1800);
    const tdc = sampleCrankKinematics(geom, 1800, 0);
    expect(tdc.pistonAccelerationMs2).toBeCloseTo(aMax, 4);

    const curve = generateKinematicsCurve(geom, 1800, 5);
    expect(curve.length).toBe(73);
    for (const s of curve) {
      expect(Math.abs(s.pistonAccelerationMs2)).toBeLessThanOrEqual(aMax + 1e-3);
    }
  });

  it('scales 1-3 L aluminum builds to realistic mass (~95-160 kg) and inertia (~0.18-0.32 kg*m^2) while preserving HD-13 ~1195 kg', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const hd13Geom = computeGeometry(hd13);
    expect(hd13Geom.estimatedDryMassKg).toBeGreaterThan(1170);
    expect(hd13Geom.estimatedDryMassKg).toBeLessThan(1225);

    const smallI3 = {
      ...hd13,
      id: 'small-14-i3',
      layout: 'I3' as const,
      cylinders: 3,
      boreM: 0.082,
      strokeM: 0.088,
      conRodLengthM: 0.145,
      compressionRatio: 10.5,
      blockMaterial: 'aluminum' as const,
      headMaterial: 'aluminum' as const,
      pistonMaterial: 'forged_aluminum' as const,
      fuelType: 'gasoline' as const,
      aspiration: 'single_turbo' as const,
      targetBoostPa: 1.0e5,
      intercoolerEfficiency: 0.78,
      coolingSystem: 'standard' as const,
      lubricationSystem: 'standard' as const,
    };
    const i3Geom = computeGeometry(smallI3);
    expect(i3Geom.totalDisplacementM3 * 1000).toBeCloseTo(1.394, 2);
    expect(i3Geom.estimatedDryMassKg).toBeGreaterThan(95);
    expect(i3Geom.estimatedDryMassKg).toBeLessThan(160);
    expect(i3Geom.rotationalInertiaKgM2).toBeGreaterThan(0.16);
    expect(i3Geom.rotationalInertiaKgM2).toBeLessThan(0.32);

    // Intercooler effectiveness and exhaust aftertreatment restriction monotonically add mass and cost
    const lowIc = computeGeometry({ ...hd13, intercoolerEfficiency: 0.45 });
    const highIc = computeGeometry({ ...hd13, intercoolerEfficiency: 0.88 });
    expect(highIc.estimatedDryMassKg).toBeGreaterThan(lowIc.estimatedDryMassKg + 5);
    expect(highIc.estimatedCostEur).toBeGreaterThan(lowIc.estimatedCostEur + 300);

    const freeExh = computeGeometry({ ...hd13, exhaustRestrictionFactor: 0.75 });
    const heavyDpf = computeGeometry({ ...hd13, exhaustRestrictionFactor: 1.45 });
    expect(heavyDpf.estimatedDryMassKg).toBeGreaterThan(freeExh.estimatedDryMassKg + 15);
    expect(heavyDpf.estimatedCostEur).toBeGreaterThan(freeExh.estimatedCostEur + 1000);
  });

  it('exposes analytical 9-layout crank-harmonic balance (zero 1st/2nd unbalance on I6/V12/BOXER-6 vs balance-shaft coupling on I3/I4/V6)', () => {
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;

    for (const [layout, cylinders] of [
      ['I6', 6],
      ['V12', 12],
      ['BOXER', 6],
    ] as const) {
      const g = computeGeometry({ ...hd13, layout, cylinders });
      expect(g.primaryUnbalance, `${layout}-${cylinders} primary`).toBe(0);
      expect(g.secondaryUnbalance, `${layout}-${cylinders} secondary`).toBe(0);
      expect(g.requiresBalanceShaft, `${layout}-${cylinders} balance shaft`).toBe(false);
    }

    const i3 = computeGeometry({ ...hd13, layout: 'I3', cylinders: 3 });
    expect(i3.primaryUnbalance).toBeGreaterThan(0.5);
    expect(i3.secondaryUnbalance).toBeGreaterThan(0.5);
    expect(i3.requiresBalanceShaft).toBe(true);

    const i4 = computeGeometry({ ...hd13, layout: 'I4', cylinders: 4 });
    expect(i4.primaryUnbalance).toBe(0);
    expect(i4.secondaryUnbalance).toBeGreaterThan(0.8);
    expect(i4.requiresBalanceShaft).toBe(true);

    const v6 = computeGeometry({ ...hd13, layout: 'V6', cylinders: 6 });
    expect(v6.primaryUnbalance).toBeGreaterThan(0.2);
    expect(v6.requiresBalanceShaft).toBe(true);

    const boxer4 = computeGeometry({ ...hd13, layout: 'BOXER', cylinders: 4 });
    expect(boxer4.primaryUnbalance).toBe(0);
    expect(boxer4.secondaryUnbalance).toBeGreaterThan(0);
    expect(boxer4.requiresBalanceShaft).toBe(false);
  });
});
