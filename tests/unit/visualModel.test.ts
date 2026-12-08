import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  applyVisualFrameToEngine3D,
  buildProceduralEngine3D,
  countEngine3DDrawCalls,
  disposeBuiltEngine3D,
} from '../../src/renderer/three/engineBuilder';
import {
  computeCrankGeometrySpec,
  computeCylinderLayouts,
  computeExhaustGlowRgb,
  computeGeometry,
  computeSphereToEngineClearanceM,
  computeTurboMountLayout,
  computeValveLiftFraction,
  estimateSteadyThermalNodes,
  evaluateEngineVisualFrame,
  evaluateOperatingPoint,
  getCombustionFlameRgb,
  LAYOUT_SPECS,
  REFERENCE_ENGINES,
  thermalTempToRgb,
  type AspirationType,
  type EngineLayout,
  type FuelType,
} from '../../src/sim';

describe('Phase 3/5 Pure 3D Kinematic, Layout, Collision & Thermal Visual Model', () => {
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
  const v8_16 = REFERENCE_ENGINES.find((e) => e.id === 'ref-v8-16')!;

  const ALL_LAYOUTS: EngineLayout[] = [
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

  const ALL_ASPIRATIONS: AspirationType[] = [
    'naturally_aspirated',
    'single_turbo',
    'twin_turbo',
    'sequential_turbo',
    'vgt_turbo',
    'compound_turbo',
  ];

  it('computes valid non-overlapping 3D cylinder placements and rigid crank throws for all 9 engine layouts', () => {
    for (const layout of ALL_LAYOUTS) {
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
    const power = computeValveLiftFraction(60, 'balanced');
    expect(power.intakeLift).toBe(0);
    expect(power.exhaustLift).toBe(0);

    const exhaust = computeValveLiftFraction(260, 'balanced');
    expect(exhaust.exhaustLift).toBeGreaterThan(0.8);
    expect(exhaust.intakeLift).toBe(0);

    const intake = computeValveLiftFraction(465, 'balanced');
    expect(intake.intakeLift).toBeGreaterThan(0.8);
    expect(intake.exhaustLift).toBe(0);

    const comp = computeValveLiftFraction(650, 'balanced');
    expect(comp.intakeLift).toBe(0);
    expect(comp.exhaustLift).toBe(0);
  });

  it('locks connecting-rod length L and exact conRodAngleRad sign across all 9 layouts', () => {
    for (const layout of ALL_LAYOUTS) {
      const spec = LAYOUT_SPECS[layout];
      const cfg = {
        ...v8_16,
        layout,
        cylinders: spec.defaultCylinders,
        bankAngleDeg: spec.defaultBankAngleDeg,
      };
      const geom = computeGeometry(cfg);
      const op = evaluateOperatingPoint(cfg, 1500, 1.0, undefined, geom);
      const L = cfg.conRodLengthM;

      for (const deg of [0, 45, 137, 290, 512, 680]) {
        const frame = evaluateEngineVisualFrame(cfg, geom, deg, op);
        expect(frame.cylinders.length).toBe(spec.defaultCylinders);
        for (const c of frame.cylinders) {
          // Exact Euclidean distance between crankpin and wrist pin MUST equal conRodLengthM!
          const dx = 0 - c.crankPinLocalXM;
          const dy = c.wristPinRadiusM - c.crankPinLocalYM;
          expect(Math.hypot(dx, dy)).toBeCloseTo(L, 6);

          // Rotating local rod vector (0, L) around +Z by conRodAngleRad MUST land directly on wrist pin (0, wristPinRadiusM)!
          const smallEndX = c.crankPinLocalXM - L * Math.sin(c.conRodAngleRad);
          const smallEndY = c.crankPinLocalYM + L * Math.cos(c.conRodAngleRad);
          expect(smallEndX).toBeCloseTo(0, 6);
          expect(smallEndY).toBeCloseTo(c.wristPinRadiusM, 6);
        }
      }
    }

    const coldRgb = thermalTempToRgb(258.15); // -15 C
    const hotRgb = thermalTempToRgb(993.15); // 720 C
    expect(coldRgb.b).toBeGreaterThan(coldRgb.r);
    expect(hotRgb.r).toBeGreaterThan(hotRgb.b);
  });

  it('keeps V/Boxer/Inline crank webs strictly clear of every crankpin and conrod big end along Z', () => {
    for (const layout of ALL_LAYOUTS) {
      const spec = LAYOUT_SPECS[layout];
      const cfg = {
        ...v8_16,
        layout,
        cylinders: spec.defaultCylinders,
        bankAngleDeg: spec.defaultBankAngleDeg,
      };
      const geom = computeGeometry(cfg);
      const layouts = computeCylinderLayouts(cfg, geom);
      const crankSpec = computeCrankGeometrySpec(cfg, geom, layouts);

      // Every crank web Z interval must stay strictly outside every crankpin and conrod big-end Z interval
      for (const web of crankSpec.webs) {
        const webMin = web.zPosM - web.thicknessM * 0.5;
        const webMax = web.zPosM + web.thicknessM * 0.5;

        for (const pin of crankSpec.pins) {
          const pinMin = pin.zCenterM - pin.lengthM * 0.5;
          const pinMax = pin.zCenterM + pin.lengthM * 0.5;
          // Allow tangent contact (<= 1e-6), forbid any penetration!
          const overlap = Math.min(webMax, pinMax) - Math.max(webMin, pinMin);
          expect(overlap).toBeLessThanOrEqual(1e-6);
        }

        for (const lay of layouts) {
          const rodMin = lay.zPosM - crankSpec.conRodBigEndWidthM * 0.5;
          const rodMax = lay.zPosM + crankSpec.conRodBigEndWidthM * 0.5;
          const overlap = Math.min(webMax, rodMax) - Math.max(webMin, rodMin);
          expect(overlap).toBeLessThan(0);
        }
      }
    }
  });

  it('computes physically-bounded blackbody EGT glow RGB via computeExhaustGlowRgb', () => {
    // Strictly zero below or at 480 C (753.15 K) and for non-finite inputs
    expect(computeExhaustGlowRgb(300)).toEqual([0, 0, 0]);
    expect(computeExhaustGlowRgb(753.15)).toEqual([0, 0, 0]);
    expect(computeExhaustGlowRgb(Number.NaN)).toEqual([0, 0, 0]);

    // Dull cherry red at ~550 C (823.15 K)
    const cherry = computeExhaustGlowRgb(823.15);
    expect(cherry[0]).toBeGreaterThan(0.2);
    expect(cherry[0]).toBeGreaterThan(cherry[1] * 4);
    expect(cherry[2]).toBeLessThan(0.05);

    // Incandescent orange at 820 C+ (1093.15 K)
    const orange = computeExhaustGlowRgb(1093.15);
    expect(orange[0]).toBeGreaterThanOrEqual(0.95);
    expect(orange[1]).toBeGreaterThanOrEqual(0.45);
    expect(orange[1]).toBeGreaterThan(cherry[1]);
    expect(orange[2]).toBeGreaterThan(cherry[2]);

    // Monotonically bounded in [0, 1] even at extreme temperatures
    const extreme = computeExhaustGlowRgb(1800);
    for (const ch of extreme) {
      expect(ch).toBeGreaterThanOrEqual(0);
      expect(ch).toBeLessThanOrEqual(1);
    }
  });

  it('returns distinct physically accurate combustion flame RGB colors for all 6 fuels', () => {
    const fuels: FuelType[] = [
      'diesel',
      'lng_dual_fuel',
      'gasoline',
      'ethanol_e85',
      'cng',
      'hydrogen',
    ];
    for (const f of fuels) {
      const rgb = getCombustionFlameRgb(f);
      expect(rgb).toHaveLength(3);
      for (const c of rgb) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }

    const diesel = getCombustionFlameRgb('diesel');
    const gasoline = getCombustionFlameRgb('gasoline');
    const e85 = getCombustionFlameRgb('ethanol_e85');
    const cng = getCombustionFlameRgb('cng');
    const lng = getCombustionFlameRgb('lng_dual_fuel');
    const h2 = getCombustionFlameRgb('hydrogen');

    // Diesel: deep amber (R > G >> B)
    expect(diesel[0]).toBeGreaterThan(diesel[1]);
    expect(diesel[1]).toBeGreaterThan(diesel[2] * 3);
    // Gasoline & E85: warm gold (higher G than diesel)
    expect(gasoline[1]).toBeGreaterThan(diesel[1]);
    expect(e85[1]).toBeGreaterThan(diesel[1]);
    // CNG & HPDI-LNG: cobalt blue (B > G > R)
    expect(cng[2]).toBeGreaterThan(cng[1]);
    expect(cng[1]).toBeGreaterThan(cng[0]);
    expect(lng[2]).toBeGreaterThan(lng[0]);
    // Hydrogen: pale cyan-violet (high luminance cool blue-white)
    expect(h2[2]).toBeGreaterThanOrEqual(h2[1]);
    expect(h2[0]).toBeGreaterThan(0.55);
    expect(h2[1]).toBeGreaterThan(0.70);
  });

  it('places turbos collision-free across all 9 layouts x 6 aspirations (incl. Boxer-4, turboSizeFactor=1.55 & turbine-only compound_turbo)', () => {
    const layoutVariants: Array<{ layout: EngineLayout; cylinders: number; bankAngleDeg: number }> = [
      ...ALL_LAYOUTS.map((layout) => ({
        layout,
        cylinders: LAYOUT_SPECS[layout].defaultCylinders,
        bankAngleDeg: LAYOUT_SPECS[layout].defaultBankAngleDeg,
      })),
      { layout: 'BOXER', cylinders: 4, bankAngleDeg: 180 },
    ];

    for (const variant of layoutVariants) {
      for (const aspiration of ALL_ASPIRATIONS) {
        const cfg = {
          ...v8_16,
          layout: variant.layout,
          cylinders: variant.cylinders,
          bankAngleDeg: variant.bankAngleDeg,
          aspiration,
          targetBoostPa: aspiration === 'naturally_aspirated' ? 0 : 2.2e5,
          intercoolerEfficiency: aspiration === 'naturally_aspirated' ? 0 : 0.84,
          turboSizeFactor: 1.55, // stress-test maximum oversized turbo clearance!
        };
        const geom = computeGeometry(cfg);
        const mount = computeTurboMountLayout(cfg, geom);

        if (aspiration === 'naturally_aspirated') {
          expect(mount.units.length).toBe(0);
          expect(mount.intercooler).toBeNull();
          continue;
        }

        expect(mount.intercooler).not.toBeNull();
        expect(mount.units.length).toBeGreaterThanOrEqual(1);

        if (aspiration === 'compound_turbo') {
          expect(mount.units.length).toBe(2);
          const turboUnits = mount.units.filter((u) => u.kind === 'turbocharger');
          const powerTurbines = mount.units.filter((u) => u.kind === 'power_turbine');
          expect(turboUnits.length).toBe(1);
          expect(powerTurbines.length).toBe(1);
          expect(powerTurbines[0]!.gearDriveTargetM).toBeDefined();
        } else if (aspiration === 'twin_turbo' || aspiration === 'sequential_turbo') {
          expect(mount.units.length).toBe(2);
          expect(mount.units.every((u) => u.kind === 'turbocharger')).toBe(true);
        } else {
          expect(mount.units.length).toBe(1);
          expect(mount.units[0]!.kind).toBe('turbocharger');
        }

        // Verify strictly positive 3D OBB clearance against block, heads, covers, crankcase & oil pan
        for (const u of mount.units) {
          const clearanceM = computeSphereToEngineClearanceM(
            u.positionM,
            u.envelopeRadiusM,
            cfg,
            geom,
          );
          expect(
            clearanceM,
            `Collision on ${variant.layout}(${variant.cylinders}) / ${aspiration} unit ${u.id}: clearance=${clearanceM.toFixed(4)}m`,
          ).toBeGreaterThan(0);
        }

        // Verify twin/sequential/compound units do not overlap each other
        for (let i = 0; i < mount.units.length; i++) {
          for (let j = i + 1; j < mount.units.length; j++) {
            const a = mount.units[i]!;
            const b = mount.units[j]!;
            const dist = Math.hypot(
              a.positionM[0] - b.positionM[0],
              a.positionM[1] - b.positionM[1],
              a.positionM[2] - b.positionM[2],
            );
            expect(dist).toBeGreaterThan(a.envelopeRadiusM + b.envelopeRadiusM * 0.9);
          }
        }
      }
    }
  });

  it('produces bit-identical visual frames when reusing precomputed cachedLayouts', () => {
    const geom = computeGeometry(v8_16);
    const op = evaluateOperatingPoint(v8_16, 1650, 0.9, undefined, geom);
    const thermal = estimateSteadyThermalNodes(op);
    const cachedLayouts = computeCylinderLayouts(v8_16, geom);

    for (const deg of [0, 93.5, 240, 487.25, 705]) {
      const fresh = evaluateEngineVisualFrame(v8_16, geom, deg, op, thermal);
      const cached = evaluateEngineVisualFrame(v8_16, geom, deg, op, thermal, cachedLayouts);
      expect(cached).toEqual(fresh);
    }
  });

  it('builds V12 4V Twin-Turbo within <= 110 draw calls and handles all modes, clipping & disposal cleanly', () => {
    const v12Cfg = {
      ...v8_16,
      layout: 'V12' as const,
      cylinders: 12,
      bankAngleDeg: 60,
      valvesPerCylinder: 4 as const,
      aspiration: 'twin_turbo' as const,
      intercoolerEfficiency: 0.86,
      exhaustRestrictionFactor: 1.25,
    };
    const geom = computeGeometry(v12Cfg);
    const built = buildProceduralEngine3D(v12Cfg, geom);
    const drawCalls = countEngine3DDrawCalls(built);

    expect(drawCalls).toBeLessThanOrEqual(110);
    expect(built.boundingRadiusM).toBeGreaterThan(0.45);
    expect(built.camshafts.length).toBe(4); // 2 banks × DOHC (intake + exhaust)
    expect(built.turboImpellers.length).toBe(2);
    expect(built.combustionLights.length).toBe(2);

    const op = evaluateOperatingPoint(v12Cfg, 1900, 1.0, undefined, geom);
    const hotThermal = {
      ...estimateSteadyThermalNodes(op),
      exhaustSystemTempK: 1093.15, // 820 C incandescent orange
      turboHousingTempK: 1023.15, // 750 C bright cherry-orange
    };
    const frame = evaluateEngineVisualFrame(v12Cfg, geom, 145, op, hotThermal);

    // Assembled mode: opaque liner + active EGT emissive glow!
    applyVisualFrameToEngine3D(built, frame, 'assembled', 0, 0.016);
    expect(built.materials.liner.transparent).toBe(false);
    expect(built.materials.liner.depthWrite).toBe(true);
    expect(built.materials.exhaust.emissive.r).toBeGreaterThan(0.9);
    expect(built.materials.turboTurbine.emissive.r).toBeGreaterThan(0.8);

    // Cutaway mode with local clipping plane: transparent liner + clippingPlanes synced!
    const clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0.1);
    applyVisualFrameToEngine3D(built, frame, 'cutaway', 0, 0.016, undefined, clipPlane);
    expect(built.materials.liner.transparent).toBe(true);
    expect(built.materials.liner.depthWrite).toBe(false);
    expect(built.materials.block.clippingPlanes?.length).toBe(1);

    // Exploded mode: high explode blends block opacity down & clears clipping planes
    applyVisualFrameToEngine3D(built, frame, 'exploded', 1.0, 0.016);
    expect(built.materials.block.clippingPlanes?.length).toBe(0);
    expect(built.materials.block.opacity).toBeLessThan(0.35);

    // Verify all 9 EnginePartId3D subsystems are tagged for tap-to-inspect HUD
    const taggedParts = new Set<string>();
    built.root.traverse((o) => {
      if (o.userData?.partId) taggedParts.add(String(o.userData.partId));
    });
    for (const expectedPart of [
      'block',
      'head',
      'piston',
      'crank',
      'valvetrain',
      'exhaust',
      'turbo',
      'intercooler',
      'oilPan',
    ]) {
      expect(taggedParts.has(expectedPart)).toBe(true);
    }

    // Clean GPU disposal
    expect(() => disposeBuiltEngine3D(built)).not.toThrow();
  });

  it('builds compound_turbo with a turbine-only power turbine (1 compressor scroll) and supports SOHC + all 6 fuel hardware sets', () => {
    const compCfg = {
      ...hd13,
      aspiration: 'compound_turbo' as const,
      intercoolerEfficiency: 0.85,
      valvesPerCylinder: 2 as const,
      fuelType: 'lng_dual_fuel' as const,
    };
    const geom = computeGeometry(compCfg);
    const built = buildProceduralEngine3D(compCfg, geom);
    expect(countEngine3DDrawCalls(built)).toBeLessThanOrEqual(85);
    expect(built.camshafts.length).toBe(1); // SOHC 2V -> 1 camshaft

    // Turbocharger compressor material should appear ONLY on primary compressor scroll (plus intercooler fins InstancedMesh)
    let turboCompressorMeshes = 0;
    built.root.traverse((o) => {
      if (
        o instanceof THREE.Mesh &&
        !(o instanceof THREE.InstancedMesh) &&
        o.material === built.materials.turboCompressor
      ) {
        turboCompressorMeshes += 1;
      }
    });
    expect(turboCompressorMeshes).toBe(1); // Primary turbo only — power turbine has ZERO compressor!
    disposeBuiltEngine3D(built);

    // Verify SI gaseous & liquid fuel hardware builds cleanly on Boxer-6
    for (const fuelType of ['gasoline', 'ethanol_e85', 'cng', 'hydrogen'] as const) {
      const cfg = {
        ...v8_16,
        layout: 'BOXER' as const,
        cylinders: 6,
        bankAngleDeg: 180,
        fuelType,
        compressionRatio: 10.5,
        aspiration: 'twin_turbo' as const,
      };
      const g = computeGeometry(cfg);
      const b = buildProceduralEngine3D(cfg, g);
      expect(countEngine3DDrawCalls(b)).toBeLessThanOrEqual(95);
      disposeBuiltEngine3D(b);
    }
  });
});

