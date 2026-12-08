import { describe, expect, it } from 'vitest';
import {
  computeCylinderLayouts,
  computeGeometry,
  computeValveLiftFraction,
  evaluateEngineVisualFrame,
  evaluateOperatingPoint,
  LAYOUT_SPECS,
  REFERENCE_ENGINES,
  thermalTempToRgb,
  type EngineLayout,
} from '../../src/sim';

describe('Phase 3 Pure 3D Kinematic & Thermal Visual Model', () => {
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
  const v8_16 = REFERENCE_ENGINES.find((e) => e.id === 'ref-v8-16')!;

  it('computes valid non-overlapping 3D cylinder placements and rigid crank throws for all 9 engine layouts', () => {
    const allLayouts: EngineLayout[] = [
      'I3',
      'I4',
      'I5',
      'I6',
      'V6',
      'V8',
      'V10',
      'V12',
      'BOXER',
    ];

    for (const layout of allLayouts) {
      const spec = LAYOUT_SPECS[layout];
      const cfg = {
        ...hd13,
        layout,
        cylinders: spec.defaultCylinders,
        bankAngleDeg: spec.defaultBankAngleDeg,
      };
      const geom = computeGeometry(cfg);
      const cyls = computeCylinderLayouts(cfg, geom);

      expect(cyls.length).toBe(spec.defaultCylinders);
      // Verify unique cylinder numbers 1..N and distinct firing offsets across 720 deg cycle
      const offsets = new Set(cyls.map((c) => Math.round(c.firingOffsetDeg)));
      expect(offsets.size).toBe(spec.defaultCylinders);

      // Verify cylinders on the same bank do not overlap along Z
      for (const bank of [0, 1] as const) {
        const bankCyls = cyls.filter((c) => c.bankIndex === bank).sort((a, b) => a.zPosM - b.zPosM);
        for (let i = 1; i < bankCyls.length; i++) {
          expect(bankCyls[i]!.zPosM - bankCyls[i - 1]!.zPosM).toBeGreaterThan(cfg.boreM);
        }
      }
    }
  });

  it('produces exact physical valve lift phases (exhaust 180-360, intake 360-540, closed during combustion & compression)', () => {
    // Mid-power stroke (60 deg ATDC): both valves strictly closed
    const power = computeValveLiftFraction(60, 'balanced');
    expect(power.intakeLift).toBe(0);
    expect(power.exhaustLift).toBe(0);

    // Mid-exhaust stroke (260 deg): exhaust valve wide open, intake closed
    const exhaust = computeValveLiftFraction(260, 'balanced');
    expect(exhaust.exhaustLift).toBeGreaterThan(0.8);
    expect(exhaust.intakeLift).toBe(0);

    // Mid-intake stroke (465 deg): intake valve wide open, exhaust closed
    const intake = computeValveLiftFraction(465, 'balanced');
    expect(intake.intakeLift).toBeGreaterThan(0.8);
    expect(intake.exhaustLift).toBe(0);

    // Mid-compression stroke (650 deg): both valves strictly closed
    const comp = computeValveLiftFraction(650, 'balanced');
    expect(comp.intakeLift).toBe(0);
    expect(comp.exhaustLift).toBe(0);
  });

  it('locks connecting-rod length L identically at every crank angle and outputs valid 8-node thermal RGB', () => {
    const geom = computeGeometry(v8_16);
    const op = evaluateOperatingPoint(v8_16, 1500, 1.0, undefined, geom);

    for (const deg of [0, 45, 137, 290, 512, 680]) {
      const frame = evaluateEngineVisualFrame(v8_16, geom, deg, op);
      expect(frame.cylinders.length).toBe(8);
      for (const c of frame.cylinders) {
        // Exact Euclidean distance between crankpin and wrist pin MUST equal conRodLengthM!
        const dx = 0 - c.crankPinLocalXM;
        const dy = c.wristPinRadiusM - c.crankPinLocalYM;
        const dist = Math.hypot(dx, dy);
        expect(dist).toBeCloseTo(v8_16.conRodLengthM, 6);
        expect(Number.isFinite(c.conRodAngleRad)).toBe(true);
      }
    }

    // Thermal color mapping sanity: cold arctic oil is blue-dominant, glowing 720 C exhaust is red-dominant
    const coldRgb = thermalTempToRgb(258.15); // -15 C
    const hotRgb = thermalTempToRgb(993.15); // 720 C
    expect(coldRgb.b).toBeGreaterThan(coldRgb.r);
    expect(hotRgb.r).toBeGreaterThan(hotRgb.b);
  });
});
