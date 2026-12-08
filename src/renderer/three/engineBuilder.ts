import * as THREE from 'three';
import {
  computeCylinderLayouts,
  computeWearColorMap,
  type CylinderLayout3D,
  type EngineVisualFrame,
  type RgbColor,
} from '../../sim/visual/visualModel';
import type { ComponentWearState, EngineConfig, GeometrySummary } from '../../sim/types';

export type EngineViewMode3D = 'assembled' | 'cutaway' | 'exploded' | 'thermal' | 'wear';

export interface ExplodableNode {
  object: THREE.Object3D;
  basePos: THREE.Vector3;
  explodeOffset: THREE.Vector3;
}

export interface CylinderRig3D {
  layout: CylinderLayout3D;
  pistonGroup: THREE.Group;
  conRodGroup: THREE.Group;
  combustionFlashMesh: THREE.Mesh;
  combustionFlashMat: THREE.MeshBasicMaterial;
  intakeValves: THREE.Object3D[];
  exhaustValves: THREE.Object3D[];
  valveBaseY: number;
  maxValveLiftM: number;
}

export interface BuiltEngine3D {
  root: THREE.Group;
  crankGroup: THREE.Group;
  camshafts: THREE.Object3D[];
  turboImpellers: THREE.Object3D[];
  cylinderRigs: CylinderRig3D[];
  explodables: ExplodableNode[];
  /** Material handles grouped by thermal node & cutaway role */
  materials: {
    block: THREE.MeshStandardMaterial;
    head: THREE.MeshStandardMaterial;
    valveCover: THREE.MeshStandardMaterial;
    oilPan: THREE.MeshStandardMaterial;
    piston: THREE.MeshStandardMaterial;
    conRod: THREE.MeshStandardMaterial;
    crank: THREE.MeshStandardMaterial;
    intake: THREE.MeshStandardMaterial;
    exhaust: THREE.MeshStandardMaterial;
    turboTurbine: THREE.MeshStandardMaterial;
    turboCompressor: THREE.MeshStandardMaterial;
    liner: THREE.MeshStandardMaterial;
    valve: THREE.MeshStandardMaterial;
    accent: THREE.MeshStandardMaterial;
  };
  baseColors: {
    block: THREE.Color;
    head: THREE.Color;
    valveCover: THREE.Color;
    oilPan: THREE.Color;
    piston: THREE.Color;
    conRod: THREE.Color;
    crank: THREE.Color;
    intake: THREE.Color;
    exhaust: THREE.Color;
    turboTurbine: THREE.Color;
    turboCompressor: THREE.Color;
    liner: THREE.Color;
    valve: THREE.Color;
  };
  boundingRadiusM: number;
  centerY: number;
}

function getBlockMaterialColor(mat: EngineConfig['blockMaterial']): { color: number; metalness: number; roughness: number } {
  if (mat === 'aluminum') return { color: 0xa4b0be, metalness: 0.85, roughness: 0.34 };
  if (mat === 'cgi') return { color: 0x3b4452, metalness: 0.68, roughness: 0.48 };
  return { color: 0x2c3440, metalness: 0.56, roughness: 0.60 };
}

function getHeadMaterialColor(mat: EngineConfig['headMaterial']): { color: number; metalness: number; roughness: number } {
  if (mat === 'aluminum') return { color: 0xb6c2d1, metalness: 0.86, roughness: 0.30 };
  if (mat === 'cgi') return { color: 0x485261, metalness: 0.70, roughness: 0.44 };
  return { color: 0x36404d, metalness: 0.60, roughness: 0.55 };
}

function getPistonMaterialColor(mat: EngineConfig['pistonMaterial']): { color: number; metalness: number; roughness: number } {
  if (mat === 'forged_aluminum') return { color: 0xdbe4ef, metalness: 0.86, roughness: 0.22 };
  return { color: 0xb4c0cf, metalness: 0.92, roughness: 0.24 };
}

/**
 * Procedurally constructs a physically proportioned 3D PBR internal combustion engine
 * from exact SI EngineConfig + GeometrySummary across all 9 layouts & 6 turbo topologies.
 */
export function buildProceduralEngine3D(
  config: EngineConfig,
  geometry: GeometrySummary,
): BuiltEngine3D {
  const root = new THREE.Group();
  const layouts = computeCylinderLayouts(config, geometry);

  const B = config.boreM;
  const S = config.strokeM;
  const R = geometry.crankRadiusM;
  const L = config.conRodLengthM;
  const clearanceH = S / Math.max(6, config.compressionRatio - 1);
  const pistonCrownH = B * 0.44;
  const deckHeightM = R + L + pistonCrownH * 0.55 + clearanceH;
  const borePitchM = B * 1.22;
  const isSingleBank = config.bankAngleDeg === 0;
  const isBoxer = config.bankAngleDeg === 180;
  const pairsCount = isSingleBank ? geometry.cylinders : Math.ceil(geometry.cylinders / 2);
  const blockLengthM = pairsCount * borePitchM + B * 0.52;

  const blkSpec = getBlockMaterialColor(config.blockMaterial);
  const hdSpec = getHeadMaterialColor(config.headMaterial);
  const pstSpec = getPistonMaterialColor(config.pistonMaterial);

  const materials = {
    block: new THREE.MeshStandardMaterial({
      color: blkSpec.color,
      metalness: blkSpec.metalness,
      roughness: blkSpec.roughness,
    }),
    head: new THREE.MeshStandardMaterial({
      color: hdSpec.color,
      metalness: hdSpec.metalness,
      roughness: hdSpec.roughness,
    }),
    valveCover: new THREE.MeshStandardMaterial({
      color: 0x1a222d,
      metalness: 0.48,
      roughness: 0.42,
    }),
    oilPan: new THREE.MeshStandardMaterial({
      color: 0x181f29,
      metalness: 0.52,
      roughness: 0.52,
    }),
    piston: new THREE.MeshStandardMaterial({
      color: pstSpec.color,
      metalness: pstSpec.metalness,
      roughness: pstSpec.roughness,
    }),
    conRod: new THREE.MeshStandardMaterial({
      color: 0x8692a2,
      metalness: 0.88,
      roughness: 0.30,
    }),
    crank: new THREE.MeshStandardMaterial({
      color: 0x738092,
      metalness: 0.92,
      roughness: 0.26,
    }),
    intake: new THREE.MeshStandardMaterial({
      color: 0x9fb0c4,
      metalness: 0.80,
      roughness: 0.32,
    }),
    exhaust: new THREE.MeshStandardMaterial({
      color: 0x5c4338,
      metalness: 0.65,
      roughness: 0.62,
    }),
    turboTurbine: new THREE.MeshStandardMaterial({
      color: 0x543c32,
      metalness: 0.68,
      roughness: 0.58,
    }),
    turboCompressor: new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.88,
      roughness: 0.22,
    }),
    liner: new THREE.MeshStandardMaterial({
      color: 0x6c7a89,
      metalness: 0.90,
      roughness: 0.20,
      side: THREE.DoubleSide,
    }),
    valve: new THREE.MeshStandardMaterial({
      color: 0xdde5ef,
      metalness: 0.94,
      roughness: 0.18,
    }),
    accent: new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      metalness: 0.55,
      roughness: 0.35,
    }),
  };

  const baseColors = {
    block: materials.block.color.clone(),
    head: materials.head.color.clone(),
    valveCover: materials.valveCover.color.clone(),
    oilPan: materials.oilPan.color.clone(),
    piston: materials.piston.color.clone(),
    conRod: materials.conRod.color.clone(),
    crank: materials.crank.color.clone(),
    intake: materials.intake.color.clone(),
    exhaust: materials.exhaust.color.clone(),
    turboTurbine: materials.turboTurbine.color.clone(),
    turboCompressor: materials.turboCompressor.color.clone(),
    liner: materials.liner.color.clone(),
    valve: materials.valve.color.clone(),
  };

  const explodables: ExplodableNode[] = [];
  const registerExplodable = (object: THREE.Object3D, explodeOffset: THREE.Vector3) => {
    explodables.push({
      object,
      basePos: object.position.clone(),
      explodeOffset,
    });
  };

  const camshafts: THREE.Object3D[] = [];
  const turboImpellers: THREE.Object3D[] = [];
  const cylinderRigs: CylinderRig3D[] = [];

  /* ==========================================================================
   * 1. CRANKSHAFT, COUNTERWEIGHTS, FRONT DAMPER & REAR FLYWHEEL
   * ========================================================================== */
  const crankGroup = new THREE.Group();
  root.add(crankGroup);

  const mainJournalR = B * 0.24;
  const crankPinR = B * 0.19;
  const shaftMainGeo = new THREE.CylinderGeometry(
    mainJournalR,
    mainJournalR,
    blockLengthM + B * 0.55,
    20,
  );
  shaftMainGeo.rotateX(Math.PI / 2);
  const shaftMainMesh = new THREE.Mesh(shaftMainGeo, materials.crank);
  crankGroup.add(shaftMainMesh);

  // Per-cylinder crankpins & counterweighted crank webs locked at exact crankThrowDeg
  const webThickness = B * 0.14;
  const pinLen = isSingleBank ? B * 0.42 : B * 0.28;
  const pinGeo = new THREE.CylinderGeometry(crankPinR, crankPinR, pinLen, 16);
  pinGeo.rotateX(Math.PI / 2);
  const webGeo = new THREE.BoxGeometry(B * 0.48, R + B * 0.34, webThickness);
  const cwGeo = new THREE.CylinderGeometry(R * 1.05, R * 1.05, webThickness, 16, 1, false, -Math.PI * 0.45, Math.PI * 0.9);
  cwGeo.rotateX(Math.PI / 2);

  for (const lay of layouts) {
    const throwRad = (lay.crankThrowDeg * Math.PI) / 180;
    const pinX = R * Math.sin(throwRad);
    const pinY = R * Math.cos(throwRad);

    const pinMesh = new THREE.Mesh(pinGeo, materials.crank);
    pinMesh.position.set(pinX, pinY, lay.zPosM);
    crankGroup.add(pinMesh);

    // Dual crank webs flanking the crankpin + opposing counterweight
    for (const side of [-1, 1]) {
      const webHolder = new THREE.Group();
      webHolder.position.set(0, 0, lay.zPosM + side * (pinLen * 0.5 + webThickness * 0.5));
      webHolder.rotation.z = -throwRad;

      const webMesh = new THREE.Mesh(webGeo, materials.crank);
      webMesh.position.y = R * 0.35;
      webHolder.add(webMesh);

      const cwMesh = new THREE.Mesh(cwGeo, materials.crank);
      cwMesh.rotation.z = Math.PI;
      cwMesh.position.y = -R * 0.18;
      webHolder.add(cwMesh);

      crankGroup.add(webHolder);
    }
  }

  // Front harmonic damper pulley (+Z)
  const pulleyGroup = new THREE.Group();
  pulleyGroup.position.set(0, 0, blockLengthM * 0.5 + B * 0.38);
  const pulleyGeo = new THREE.CylinderGeometry(B * 0.72, B * 0.72, B * 0.26, 28);
  pulleyGeo.rotateX(Math.PI / 2);
  const pulleyMesh = new THREE.Mesh(pulleyGeo, materials.valveCover);
  pulleyGroup.add(pulleyMesh);
  const pulleyHubGeo = new THREE.CylinderGeometry(B * 0.34, B * 0.34, B * 0.30, 18);
  pulleyHubGeo.rotateX(Math.PI / 2);
  pulleyGroup.add(new THREE.Mesh(pulleyHubGeo, materials.accent));
  crankGroup.add(pulleyGroup);
  registerExplodable(pulleyGroup, new THREE.Vector3(0, 0, B * 1.4));

  // Rear heavy flywheel + starter ring gear (-Z)
  const flywheelGroup = new THREE.Group();
  flywheelGroup.position.set(0, 0, -(blockLengthM * 0.5 + B * 0.42));
  const fwRadius = B * 1.48;
  const fwGeo = new THREE.CylinderGeometry(fwRadius, fwRadius, B * 0.28, 36);
  fwGeo.rotateX(Math.PI / 2);
  flywheelGroup.add(new THREE.Mesh(fwGeo, materials.crank));
  const ringGearGeo = new THREE.TorusGeometry(fwRadius * 1.01, B * 0.055, 8, 40);
  flywheelGroup.add(new THREE.Mesh(ringGearGeo, materials.accent));
  crankGroup.add(flywheelGroup);
  registerExplodable(flywheelGroup, new THREE.Vector3(0, 0, -B * 1.6));

  /* ==========================================================================
   * 2. CRANKCASE LOWER SKIRT & OIL PAN (SUMP)
   * ========================================================================== */
  const crankcaseW = isBoxer ? B * 2.2 : isSingleBank ? B * 1.68 : B * 2.25;
  const crankcaseH = R * 1.85 + B * 0.38;
  const crankcaseGroup = new THREE.Group();
  const crankcaseGeo = new THREE.BoxGeometry(crankcaseW, crankcaseH, blockLengthM);
  const crankcaseMesh = new THREE.Mesh(crankcaseGeo, materials.block);
  crankcaseMesh.position.y = -R * 0.12;
  crankcaseGroup.add(crankcaseMesh);
  root.add(crankcaseGroup);

  const oilPanGroup = new THREE.Group();
  const panH = B * 0.82;
  const panGeo = new THREE.BoxGeometry(crankcaseW * 0.94, panH, blockLengthM * 0.96);
  const panMesh = new THREE.Mesh(panGeo, materials.oilPan);
  oilPanGroup.position.y = -(crankcaseH * 0.5 + panH * 0.5 + R * 0.1);
  oilPanGroup.add(panMesh);
  // Deep rear oil sump well
  const sumpGeo = new THREE.BoxGeometry(crankcaseW * 0.82, panH * 0.65, blockLengthM * 0.42);
  const sumpMesh = new THREE.Mesh(sumpGeo, materials.oilPan);
  sumpMesh.position.set(0, -panH * 0.65, -blockLengthM * 0.22);
  oilPanGroup.add(sumpMesh);
  root.add(oilPanGroup);
  registerExplodable(oilPanGroup, new THREE.Vector3(0, -B * 1.9, 0));

  /* ==========================================================================
   * 3. PER-BANK CYLINDER BLOCKS, LINERS, PISTONS, RODS, HEADS, CAMS & VALVES
   * ========================================================================== */
  const bankList: Array<{ bankIndex: 0 | 1; tiltRad: number }> = isSingleBank
    ? [{ bankIndex: 0, tiltRad: 0 }]
    : [
        { bankIndex: 0, tiltRad: -((config.bankAngleDeg * Math.PI) / 180) * 0.5 },
        { bankIndex: 1, tiltRad: ((config.bankAngleDeg * Math.PI) / 180) * 0.5 },
      ];

  const linerHeight = S + pistonCrownH * 0.72 + clearanceH;
  const linerCenterY = deckHeightM - linerHeight * 0.5;
  const headHeight = B * 0.72;
  const valveCoverH = B * 0.48;
  const pistonR = B * 0.475;
  const valveR = config.valvesPerCylinder === 4 ? B * 0.165 : B * 0.21;
  const maxValveLiftM = B * 0.115;

  // Shared geometries across cylinders for high performance (minimal draw overhead)
  const linerGeo = new THREE.CylinderGeometry(B * 0.51, B * 0.51, linerHeight, 24, 1, true);
  const pistonGeo = new THREE.CylinderGeometry(pistonR, pistonR, pistonCrownH, 24);
  const ringGeo = new THREE.TorusGeometry(pistonR * 1.006, B * 0.016, 6, 28);
  ringGeo.rotateX(Math.PI / 2);
  const wristPinGeo = new THREE.CylinderGeometry(B * 0.13, B * 0.13, B * 0.78, 12);
  wristPinGeo.rotateX(Math.PI / 2);
  const rodBeamGeo = new THREE.BoxGeometry(B * 0.15, L, B * 0.12);
  const rodBigEndGeo = new THREE.CylinderGeometry(crankPinR * 1.32, crankPinR * 1.32, B * 0.20, 16);
  rodBigEndGeo.rotateX(Math.PI / 2);
  const flashGeo = new THREE.CylinderGeometry(pistonR * 0.92, pistonR * 0.92, Math.max(0.012, clearanceH * 1.1), 20);
  const valveStemGeo = new THREE.CylinderGeometry(B * 0.026, B * 0.026, headHeight * 0.85, 8);
  const valveHeadGeo = new THREE.CylinderGeometry(valveR, valveR * 0.86, B * 0.032, 14);

  for (const bank of bankList) {
    const bankRoot = new THREE.Group();
    // Negative Z rotation aligns local +Y with world (sin(tiltRad), cos(tiltRad))
    bankRoot.rotation.z = -bank.tiltRad;
    root.add(bankRoot);

    const bankCyls = layouts.filter((l) => l.bankIndex === bank.bankIndex);
    const bankZMin = Math.min(...bankCyls.map((c) => c.zPosM));
    const bankZMax = Math.max(...bankCyls.map((c) => c.zPosM));
    const bankCenterZ = (bankZMin + bankZMax) * 0.5;
    const bankLenZ = Math.max(B * 1.5, bankZMax - bankZMin + B * 1.45);

    // Outer Cylinder Block Jacket for this bank
    const blockJacketGroup = new THREE.Group();
    const jacketH = Math.max(B * 0.8, deckHeightM - R * 0.95);
    const jacketGeo = new THREE.BoxGeometry(B * 1.44, jacketH, bankLenZ);
    const jacketMesh = new THREE.Mesh(jacketGeo, materials.block);
    jacketMesh.position.set(0, deckHeightM - jacketH * 0.5, bankCenterZ);
    blockJacketGroup.add(jacketMesh);
    bankRoot.add(blockJacketGroup);

    // Cylinder Head + Valve Cover + Camshaft + Valves
    const headAssembly = new THREE.Group();
    headAssembly.position.set(0, deckHeightM, 0);
    bankRoot.add(headAssembly);
    registerExplodable(headAssembly, new THREE.Vector3(0, B * 1.55, 0));

    const headGeo = new THREE.BoxGeometry(B * 1.52, headHeight, bankLenZ * 1.01);
    const headMesh = new THREE.Mesh(headGeo, materials.head);
    headMesh.position.set(0, headHeight * 0.5, bankCenterZ);
    headAssembly.add(headMesh);

    const coverGroup = new THREE.Group();
    coverGroup.position.set(0, headHeight, 0);
    const coverGeo = new THREE.BoxGeometry(B * 1.32, valveCoverH, bankLenZ * 0.96);
    const coverMesh = new THREE.Mesh(coverGeo, materials.valveCover);
    coverMesh.position.set(0, valveCoverH * 0.5, bankCenterZ);
    coverGroup.add(coverMesh);
    // Machined top accent fin strip along valve cover
    const finGeo = new THREE.BoxGeometry(B * 0.22, B * 0.06, bankLenZ * 0.86);
    const finMesh = new THREE.Mesh(finGeo, materials.accent);
    finMesh.position.set(0, valveCoverH + B * 0.03, bankCenterZ);
    coverGroup.add(finMesh);
    headAssembly.add(coverGroup);
    registerExplodable(coverGroup, new THREE.Vector3(0, B * 1.25, 0));

    // Overhead Camshaft (rotates at 0.5 * crank speed)
    const camGroup = new THREE.Group();
    camGroup.position.set(0, headHeight * 0.85, bankCenterZ);
    const camBarGeo = new THREE.CylinderGeometry(B * 0.10, B * 0.10, bankLenZ * 0.94, 14);
    camBarGeo.rotateX(Math.PI / 2);
    camGroup.add(new THREE.Mesh(camBarGeo, materials.crank));
    const camLobeGeo = new THREE.CylinderGeometry(B * 0.16, B * 0.16, B * 0.09, 12);
    camLobeGeo.rotateX(Math.PI / 2);
    for (const c of bankCyls) {
      for (const zOff of [-B * 0.22, B * 0.22]) {
        const lobe = new THREE.Mesh(camLobeGeo, materials.valve);
        lobe.scale.set(1.0, 1.38, 1.0);
        lobe.position.set(0, B * 0.04, c.zPosM - bankCenterZ + zOff);
        camGroup.add(lobe);
      }
    }
    headAssembly.add(camGroup);
    camshafts.push(camGroup);

    // Per-cylinder Liner, Piston, Connecting Rod, Combustion Flash & 2/4 Valves
    for (const lay of bankCyls) {
      // Honed cylinder sleeve
      const linerMesh = new THREE.Mesh(linerGeo, materials.liner);
      linerMesh.position.set(0, linerCenterY, lay.zPosM);
      bankRoot.add(linerMesh);

      // Piston assembly
      const pistonGroup = new THREE.Group();
      pistonGroup.position.set(0, R + L, lay.zPosM);
      const pBody = new THREE.Mesh(pistonGeo, materials.piston);
      pBody.position.y = pistonCrownH * 0.12;
      pistonGroup.add(pBody);

      // 2 compression rings
      for (const ry of [pistonCrownH * 0.42, pistonCrownH * 0.28]) {
        const ring = new THREE.Mesh(ringGeo, materials.valveCover);
        ring.position.y = ry;
        pistonGroup.add(ring);
      }
      // Wrist pin
      const wPin = new THREE.Mesh(wristPinGeo, materials.valve);
      pistonGroup.add(wPin);
      bankRoot.add(pistonGroup);

      // Connecting rod assembly (origin at crankpin center, beam rises +Y to wrist pin!)
      const conRodGroup = new THREE.Group();
      conRodGroup.position.set(0, R, lay.zPosM);
      const bigEnd = new THREE.Mesh(rodBigEndGeo, materials.conRod);
      conRodGroup.add(bigEnd);
      const beam = new THREE.Mesh(rodBeamGeo, materials.conRod);
      beam.position.y = L * 0.5;
      conRodGroup.add(beam);
      bankRoot.add(conRodGroup);

      // Combustion flame flash volume right under cylinder head deck
      const flashMat = new THREE.MeshBasicMaterial({
        color: 0xff8a1a,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const flashMesh = new THREE.Mesh(flashGeo, flashMat);
      flashMesh.position.set(0, deckHeightM - Math.max(0.012, clearanceH * 0.6), lay.zPosM);
      bankRoot.add(flashMesh);

      // 2 or 4 Valves per cylinder
      const intakeValves: THREE.Object3D[] = [];
      const exhaustValves: THREE.Object3D[] = [];
      const valveBaseY = 0.008;
      const xOffset = B * 0.22;
      const zOffsets = config.valvesPerCylinder === 4 ? [-B * 0.21, B * 0.21] : [0];

      // Side assignment: for single-bank inline, exhaust on +X, intake on -X;
      // for V-engine, intake sits inside the V valley, exhaust exits outside the V!
      const intakeSideX = isSingleBank ? -xOffset : bank.bankIndex === 0 ? xOffset : -xOffset;
      const exhaustSideX = -intakeSideX;

      for (const zOff of zOffsets) {
        const makeValve = (vx: number) => {
          const vg = new THREE.Group();
          vg.position.set(vx, valveBaseY, lay.zPosM + zOff);
          const vHead = new THREE.Mesh(valveHeadGeo, materials.valve);
          const vStem = new THREE.Mesh(valveStemGeo, materials.valve);
          vStem.position.y = headHeight * 0.42;
          vg.add(vHead, vStem);
          headAssembly.add(vg);
          return vg;
        };
        intakeValves.push(makeValve(intakeSideX));
        exhaustValves.push(makeValve(exhaustSideX));
      }

      cylinderRigs.push({
        layout: lay,
        pistonGroup,
        conRodGroup,
        combustionFlashMesh: flashMesh,
        combustionFlashMat: flashMat,
        intakeValves,
        exhaustValves,
        valveBaseY,
        maxValveLiftM,
      });
    }

    /* ========================================================================
     * 4. INTAKE & EXHAUST MANIFOLDS PER BANK
     * ======================================================================== */
    const exhSideSign = isSingleBank ? 1 : bank.bankIndex === 0 ? -1 : 1;
    const intSideSign = -exhSideSign;

    // Exhaust manifold collector + individual runners
    const exhGroup = new THREE.Group();
    const exhX = exhSideSign * (B * 1.12);
    const exhY = deckHeightM + headHeight * 0.42;
    const exhCollectorGeo = new THREE.CylinderGeometry(B * 0.26, B * 0.26, bankLenZ * 0.96, 16);
    exhCollectorGeo.rotateX(Math.PI / 2);
    const exhCollector = new THREE.Mesh(exhCollectorGeo, materials.exhaust);
    exhCollector.position.set(exhX, exhY, bankCenterZ);
    exhGroup.add(exhCollector);

    const runnerGeo = new THREE.CylinderGeometry(B * 0.14, B * 0.14, B * 0.48, 10);
    runnerGeo.rotateZ(Math.PI / 2);
    for (const c of bankCyls) {
      const rMesh = new THREE.Mesh(runnerGeo, materials.exhaust);
      rMesh.position.set(exhSideSign * (B * 0.88), exhY, c.zPosM);
      exhGroup.add(rMesh);
    }
    bankRoot.add(exhGroup);
    registerExplodable(exhGroup, new THREE.Vector3(exhSideSign * B * 1.5, B * 0.4, 0));

    // Intake plenum + runners
    const intGroup = new THREE.Group();
    const intX = intSideSign * (isSingleBank ? B * 1.15 : B * 0.92);
    const intY = deckHeightM + headHeight * (isSingleBank ? 0.58 : 0.88);
    const intPlenumGeo = new THREE.CylinderGeometry(B * 0.30, B * 0.30, bankLenZ * 0.94, 16);
    intPlenumGeo.rotateX(Math.PI / 2);
    const intPlenum = new THREE.Mesh(intPlenumGeo, materials.intake);
    intPlenum.position.set(intX, intY, bankCenterZ);
    intGroup.add(intPlenum);
    for (const c of bankCyls) {
      const rMesh = new THREE.Mesh(runnerGeo, materials.intake);
      rMesh.position.set(intSideSign * (B * 0.82), intY - B * 0.12, c.zPosM);
      intGroup.add(rMesh);
    }
    bankRoot.add(intGroup);
    registerExplodable(intGroup, new THREE.Vector3(intSideSign * B * 1.35, B * 0.85, 0));
  }

  /* ==========================================================================
   * 5. TURBOCHARGER SYSTEM (MATCHES ALL 6 ASPIRATION TOPOLOGIES + SIZE FACTOR)
   * ========================================================================== */
  const buildTurboUnit = (
    pos: THREE.Vector3,
    explodeDir: THREE.Vector3,
    scaleMultiplier: number,
  ) => {
    const turboGroup = new THREE.Group();
    turboGroup.position.copy(pos);

    const sz = B * scaleMultiplier * Math.pow(config.turboSizeFactor ?? 1.0, 0.45);

    // Hot cast-iron turbine scroll (-Z half)
    const turbScrollGeo = new THREE.TorusGeometry(sz * 0.52, sz * 0.24, 14, 24);
    const turbScroll = new THREE.Mesh(turbScrollGeo, materials.turboTurbine);
    turbScroll.position.z = -sz * 0.36;
    turboGroup.add(turbScroll);

    // Center bearing housing (CHRA)
    const chraGeo = new THREE.CylinderGeometry(sz * 0.26, sz * 0.26, sz * 0.62, 16);
    chraGeo.rotateX(Math.PI / 2);
    turboGroup.add(new THREE.Mesh(chraGeo, materials.block));

    // Bright aluminum compressor scroll (+Z half)
    const compScrollGeo = new THREE.TorusGeometry(sz * 0.58, sz * 0.26, 14, 24);
    const compScroll = new THREE.Mesh(compScrollGeo, materials.turboCompressor);
    compScroll.position.z = sz * 0.38;
    turboGroup.add(compScroll);

    // Compressor inlet shroud + visible spinning multi-blade billet impeller wheel!
    const inletGeo = new THREE.CylinderGeometry(sz * 0.34, sz * 0.38, sz * 0.32, 18, 1, true);
    inletGeo.rotateX(Math.PI / 2);
    const inlet = new THREE.Mesh(inletGeo, materials.turboCompressor);
    inlet.position.z = sz * 0.62;
    turboGroup.add(inlet);

    const impellerGroup = new THREE.Group();
    impellerGroup.position.z = sz * 0.56;
    const nutGeo = new THREE.ConeGeometry(sz * 0.11, sz * 0.24, 10);
    nutGeo.rotateX(Math.PI / 2);
    impellerGroup.add(new THREE.Mesh(nutGeo, materials.accent));
    const bladeGeo = new THREE.BoxGeometry(sz * 0.28, sz * 0.035, sz * 0.14);
    for (let b = 0; b < 8; b++) {
      const ang = (b / 8) * Math.PI * 2;
      const blade = new THREE.Mesh(bladeGeo, materials.valve);
      blade.position.set(Math.cos(ang) * sz * 0.15, Math.sin(ang) * sz * 0.15, -sz * 0.04);
      blade.rotation.z = ang + 0.38;
      blade.rotation.y = 0.4;
      impellerGroup.add(blade);
    }
    turboGroup.add(impellerGroup);
    turboImpellers.push(impellerGroup);

    // Charge-air crossover pipe toward intake
    const pipeGeo = new THREE.CylinderGeometry(sz * 0.18, sz * 0.18, sz * 1.4, 12);
    pipeGeo.rotateZ(Math.PI / 2);
    const pipe = new THREE.Mesh(pipeGeo, materials.intake);
    pipe.position.set(-Math.sign(pos.x || 1) * sz * 0.72, sz * 0.52, sz * 0.38);
    turboGroup.add(pipe);

    root.add(turboGroup);
    registerExplodable(turboGroup, explodeDir);
  };

  if (config.aspiration !== 'naturally_aspirated') {
    const turboY = isBoxer ? deckHeightM * 0.65 : deckHeightM + headHeight * 0.35;
    if (config.aspiration === 'twin_turbo') {
      const sideX = isSingleBank ? B * 1.78 : B * 2.15;
      if (isSingleBank) {
        buildTurboUnit(
          new THREE.Vector3(sideX, turboY, blockLengthM * 0.24),
          new THREE.Vector3(B * 2.4, B * 0.8, B * 0.6),
          0.92,
        );
        buildTurboUnit(
          new THREE.Vector3(sideX, turboY, -blockLengthM * 0.24),
          new THREE.Vector3(B * 2.4, B * 0.8, -B * 0.6),
          0.92,
        );
      } else {
        buildTurboUnit(
          new THREE.Vector3(-sideX, turboY * 0.85, 0),
          new THREE.Vector3(-B * 2.4, B * 0.8, 0),
          0.92,
        );
        buildTurboUnit(
          new THREE.Vector3(sideX, turboY * 0.85, 0),
          new THREE.Vector3(B * 2.4, B * 0.8, 0),
          0.92,
        );
      }
    } else if (config.aspiration === 'sequential_turbo') {
      const sideX = isSingleBank ? B * 1.78 : B * 2.05;
      // Small fast-spool primary + larger secondary stage
      buildTurboUnit(
        new THREE.Vector3(sideX, turboY + B * 0.15, blockLengthM * 0.22),
        new THREE.Vector3(B * 2.3, B * 0.9, B * 0.6),
        0.78,
      );
      buildTurboUnit(
        new THREE.Vector3(sideX, turboY - B * 0.15, -blockLengthM * 0.22),
        new THREE.Vector3(B * 2.5, B * 0.6, -B * 0.6),
        1.10,
      );
    } else if (config.aspiration === 'compound_turbo') {
      const sideX = isSingleBank ? B * 1.82 : B * 2.05;
      // Primary turbocharger
      buildTurboUnit(
        new THREE.Vector3(sideX, turboY, B * 0.35),
        new THREE.Vector3(B * 2.4, B * 0.9, B * 0.4),
        1.14,
      );
      // Downstream mechanical power turbine coupled toward rear flywheel
      buildTurboUnit(
        new THREE.Vector3(sideX * 0.86, turboY - B * 0.95, -blockLengthM * 0.42),
        new THREE.Vector3(B * 2.1, -B * 0.4, -B * 1.0),
        0.86,
      );
    } else {
      // Single turbo or VGT
      const sideX = isSingleBank ? B * 1.82 : B * 1.95;
      buildTurboUnit(
        new THREE.Vector3(sideX, isSingleBank ? turboY : turboY + B * 0.25, 0),
        new THREE.Vector3(B * 2.4, B * 0.9, 0),
        1.18,
      );
    }
  }

  // Compute approximate bounding radius for camera framing
  const halfX = isBoxer ? deckHeightM + headHeight : B * 2.6;
  const halfY = deckHeightM + headHeight + valveCoverH;
  const halfZ = blockLengthM * 0.5 + B * 0.8;
  const boundingRadiusM = Math.max(0.45, Math.hypot(halfX, halfY * 0.65, halfZ * 0.72));
  const centerY = isBoxer ? 0 : deckHeightM * 0.34;

  return {
    root,
    crankGroup,
    camshafts,
    turboImpellers,
    cylinderRigs,
    explodables,
    materials,
    baseColors,
    boundingRadiusM,
    centerY,
  };
}

function setRgb(target: THREE.Color, rgb: RgbColor): void {
  target.setRGB(rgb.r, rgb.g, rgb.b);
}

/**
 * Updates crankshaft rotation, every piston/conrod/valve position, combustion flashes,
 * spinning turbocharger wheels, exploded offsets, and cutaway/thermal shading in real time.
 */
export function applyVisualFrameToEngine3D(
  built: BuiltEngine3D,
  frame: EngineVisualFrame,
  viewMode: EngineViewMode3D,
  explodeFactor: number,
  dtS: number,
  wearState?: ComponentWearState,
): void {
  const thetaRad = (frame.crankAngle720Deg * Math.PI) / 180;
  built.crankGroup.rotation.z = -thetaRad;

  const camRad = (frame.camAngleDeg * Math.PI) / 180;
  for (const cam of built.camshafts) {
    cam.rotation.z = -camRad;
  }

  // Spin turbocharger compressor impellers proportionally (visual scaled so blades read cleanly)
  const turboStep = Math.min(0.45, frame.turboAngularVelRadS * 0.004 * dtS);
  for (const imp of built.turboImpellers) {
    imp.rotation.z -= turboStep;
  }

  // Update each cylinder's piston, articulated connecting rod, combustion flash, and valves
  for (let i = 0; i < built.cylinderRigs.length; i++) {
    const rig = built.cylinderRigs[i]!;
    const st = frame.cylinders[i];
    if (!st) continue;

    rig.pistonGroup.position.y = st.wristPinRadiusM;

    rig.conRodGroup.position.x = st.crankPinLocalXM;
    rig.conRodGroup.position.y = st.crankPinLocalYM;
    rig.conRodGroup.rotation.z = Math.atan2(
      st.crankPinLocalXM,
      Math.max(1e-5, st.wristPinRadiusM - st.crankPinLocalYM),
    );

    const showFlash = viewMode === 'cutaway' || viewMode === 'exploded';
    rig.combustionFlashMat.opacity = showFlash ? st.combustionFlash * 0.78 : 0;

    const inLiftY = rig.valveBaseY - st.intakeValveLiftFrac * rig.maxValveLiftM;
    const exLiftY = rig.valveBaseY - st.exhaustValveLiftFrac * rig.maxValveLiftM;
    for (const v of rig.intakeValves) v.position.y = inLiftY;
    for (const v of rig.exhaustValves) v.position.y = exLiftY;
  }

  // Exploded view displacement
  const exp = viewMode === 'exploded' ? Math.max(0, Math.min(1, explodeFactor)) : 0;
  for (const node of built.explodables) {
    node.object.position
      .copy(node.basePos)
      .addScaledVector(node.explodeOffset, exp);
  }

  // Cutaway / Wear translucency vs Solid Assembled / Exploded / Thermal
  const isCutaway = viewMode === 'cutaway';
  const isWear = viewMode === 'wear';
  const cutawayMats = [
    built.materials.block,
    built.materials.head,
    built.materials.valveCover,
    built.materials.oilPan,
  ];
  for (const mat of cutawayMats) {
    const targetTrans = isCutaway || isWear;
    if (mat.transparent !== targetTrans) {
      mat.transparent = targetTrans;
      mat.depthWrite = !targetTrans;
      mat.needsUpdate = true;
    }
    mat.opacity = isCutaway ? 0.16 : isWear ? 0.30 : 1.0;
  }
  built.materials.liner.transparent = isCutaway || isWear;
  built.materials.liner.opacity = isCutaway ? 0.34 : isWear ? 0.45 : 1.0;

  // Reset all emissives first so switching modes never leaves stale glow
  built.materials.exhaust.emissive.setHex(0x000000);
  built.materials.turboTurbine.emissive.setHex(0x000000);
  built.materials.turboCompressor.emissive.setHex(0x000000);
  built.materials.piston.emissive.setHex(0x000000);
  built.materials.crank.emissive.setHex(0x000000);
  built.materials.conRod.emissive.setHex(0x000000);
  built.materials.head.emissive.setHex(0x000000);
  built.materials.valve.emissive.setHex(0x000000);

  // Thermal 8-node false-color vs Wear map vs realistic PBR metallic finishes
  const tc = frame.thermalColors;
  if (viewMode === 'thermal') {
    setRgb(built.materials.block.color, tc.block);
    setRgb(built.materials.head.color, tc.head);
    setRgb(built.materials.valveCover.color, tc.coolant);
    setRgb(built.materials.oilPan.color, tc.oil);
    setRgb(built.materials.piston.color, tc.piston);
    setRgb(built.materials.liner.color, tc.coolant);
    setRgb(built.materials.intake.color, tc.chargeAir);
    setRgb(built.materials.exhaust.color, tc.exhaustSystem);
    setRgb(built.materials.turboTurbine.color, tc.turboHousing);
    setRgb(built.materials.turboCompressor.color, tc.chargeAir);
    built.materials.conRod.color.copy(built.baseColors.conRod);
    built.materials.crank.color.copy(built.baseColors.crank);
    built.materials.valve.color.copy(built.baseColors.valve);

    built.materials.exhaust.emissive.setRGB(tc.exhaustSystem.r * 0.45, tc.exhaustSystem.g * 0.2, 0);
    built.materials.turboTurbine.emissive.setRGB(tc.turboHousing.r * 0.4, tc.turboHousing.g * 0.16, 0);
    built.materials.piston.emissive.setRGB(tc.piston.r * 0.22, tc.piston.g * 0.12, 0);
  } else if (isWear) {
    const wc = computeWearColorMap(wearState);
    // Bearings -> crank, conRod, oilPan
    setRgb(built.materials.crank.color, wc.bearings);
    setRgb(built.materials.conRod.color, wc.bearings);
    setRgb(built.materials.oilPan.color, wc.bearings);
    // Pistons -> piston, liner
    setRgb(built.materials.piston.color, wc.pistons);
    setRgb(built.materials.liner.color, wc.pistons);
    // Head gasket -> head, block
    setRgb(built.materials.head.color, wc.headGasket);
    setRgb(built.materials.block.color, wc.headGasket);
    // Turbo -> turboTurbine, turboCompressor
    setRgb(built.materials.turboTurbine.color, wc.turbo);
    setRgb(built.materials.turboCompressor.color, wc.turbo);
    // Valvetrain -> valve, valveCover
    setRgb(built.materials.valve.color, wc.valvetrain);
    setRgb(built.materials.valveCover.color, wc.valvetrain);
    // Non-wear manifolds stay subtle neutral
    built.materials.intake.color.copy(built.baseColors.intake);
    built.materials.exhaust.color.copy(built.baseColors.exhaust);

    // Subtle emissive highlight on worn/critical subsystems for instant OLED readability
    const glowScale = (r: number) => (r >= 0.45 ? Math.min(0.45, (r - 0.35) * 0.65) : 0.08);
    const bGlow = glowScale(wearState?.bearingFatigueRatio ?? 0);
    const pGlow = glowScale(wearState?.pistonThermalFatigueRatio ?? 0);
    const hGlow = glowScale(wearState?.headGasketStressRatio ?? 0);
    const tGlow = glowScale(wearState?.turboOverspeedDamageRatio ?? 0);
    const vGlow = glowScale(wearState?.valvetrainOverspeedRatio ?? 0);
    built.materials.crank.emissive.setRGB(wc.bearings.r * bGlow, wc.bearings.g * bGlow, wc.bearings.b * bGlow);
    built.materials.conRod.emissive.setRGB(wc.bearings.r * bGlow, wc.bearings.g * bGlow, wc.bearings.b * bGlow);
    built.materials.piston.emissive.setRGB(wc.pistons.r * pGlow, wc.pistons.g * pGlow, wc.pistons.b * pGlow);
    built.materials.head.emissive.setRGB(wc.headGasket.r * hGlow, wc.headGasket.g * hGlow, wc.headGasket.b * hGlow);
    built.materials.turboTurbine.emissive.setRGB(wc.turbo.r * tGlow, wc.turbo.g * tGlow, wc.turbo.b * tGlow);
    built.materials.turboCompressor.emissive.setRGB(wc.turbo.r * tGlow, wc.turbo.g * tGlow, wc.turbo.b * tGlow);
    built.materials.valve.emissive.setRGB(wc.valvetrain.r * vGlow, wc.valvetrain.g * vGlow, wc.valvetrain.b * vGlow);
  } else {
    built.materials.block.color.copy(built.baseColors.block);
    built.materials.head.color.copy(built.baseColors.head);
    built.materials.valveCover.color.copy(built.baseColors.valveCover);
    built.materials.oilPan.color.copy(built.baseColors.oilPan);
    built.materials.piston.color.copy(built.baseColors.piston);
    built.materials.conRod.color.copy(built.baseColors.conRod);
    built.materials.crank.color.copy(built.baseColors.crank);
    built.materials.liner.color.copy(built.baseColors.liner);
    built.materials.intake.color.copy(built.baseColors.intake);
    built.materials.exhaust.color.copy(built.baseColors.exhaust);
    built.materials.turboTurbine.color.copy(built.baseColors.turboTurbine);
    built.materials.turboCompressor.color.copy(built.baseColors.turboCompressor);
    built.materials.valve.color.copy(built.baseColors.valve);
  }
}

/** Disposes every GPU geometry and material cleanly (zero WebGL memory leaks). */
export function disposeBuiltEngine3D(built: BuiltEngine3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  built.root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry) geometries.add(obj.geometry);
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => materials.add(m));
      } else if (obj.material) {
        materials.add(obj.material);
      }
    }
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
}
