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
});
