import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  computeCrankGeometrySpec,
  computeCylinderLayouts,
  computeEngineBlockMetrics,
  computeTurboMountLayout,
  computeWearColorMap,
  type CylinderLayout3D,
  type EngineVisualFrame,
  type RgbColor,
} from '../../sim/visual/visualModel';
import type { ComponentWearState, EngineConfig, GeometrySummary } from '../../sim/types';

export type EngineViewMode3D = 'assembled' | 'cutaway' | 'exploded' | 'thermal' | 'wear';

export type EnginePartId3D =
  | 'block'
  | 'head'
  | 'piston'
  | 'crank'
  | 'valvetrain'
  | 'exhaust'
  | 'turbo'
  | 'intercooler'
  | 'oilPan';

export interface ExplodableNode {
  object: THREE.Object3D;
  basePos: THREE.Vector3;
  explodeOffset: THREE.Vector3;
  /** True for moving internals (pistons/conrods) whose base kinematic position updates every frame */
  isKinematic?: boolean;
}

export interface ValveInstanceSlot {
  valveMesh: THREE.InstancedMesh;
  springMesh: THREE.InstancedMesh;
  instanceIndex: number;
  x: number;
  z: number;
  valveBaseY: number;
  springSeatY: number;
}

export interface PistonInstanceSlot {
  ringsMesh: THREE.InstancedMesh;
  pinMesh: THREE.InstancedMesh;
  instanceIndex: number;
  z: number;
}

export interface CylinderRig3D {
  layout: CylinderLayout3D;
  pistonGroup: THREE.Group;
  conRodGroup: THREE.Group;
  pistonExplodeOffset: THREE.Vector3;
  conRodExplodeOffset: THREE.Vector3;
  pistonInstances: PistonInstanceSlot;
  combustionFlashMesh: THREE.Mesh;
  combustionFlashMat: THREE.MeshBasicMaterial;
  chamberLocalY: number;
  intakeValves: ValveInstanceSlot[];
  exhaustValves: ValveInstanceSlot[];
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
  combustionLights: THREE.PointLight[];
  textures: THREE.Texture[];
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
    silicone: THREE.MeshStandardMaterial;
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
  oilPanBottomY: number;
  zBoundsM: { min: number; max: number };
}

// Reusable scratch transforms to guarantee zero per-frame allocations at 60-120 Hz
const _scratchMatrix = new THREE.Matrix4();
const _scratchPos = new THREE.Vector3();
const _scratchQuat = new THREE.Quaternion();
const _scratchScale = new THREE.Vector3(1, 1, 1);

function noopRaycast(): void {
  // Intentionally empty: decorative shadows & flash volumes never intercept tap-to-inspect rays
}

function tagPart(object: THREE.Object3D, partId: EnginePartId3D): void {
  object.userData.partId = partId;
  object.traverse((child) => {
    if (!child.userData.partId) {
      child.userData.partId = partId;
    }
  });
}

function getBlockMaterialColor(mat: EngineConfig['blockMaterial']): {
  color: number;
  metalness: number;
  roughness: number;
} {
  if (mat === 'aluminum') return { color: 0xa4b0be, metalness: 0.85, roughness: 0.34 };
  if (mat === 'cgi') return { color: 0x3b4452, metalness: 0.68, roughness: 0.48 };
  return { color: 0x2c3440, metalness: 0.56, roughness: 0.60 };
}

function getHeadMaterialColor(mat: EngineConfig['headMaterial']): {
  color: number;
  metalness: number;
  roughness: number;
} {
  if (mat === 'aluminum') return { color: 0xb6c2d1, metalness: 0.86, roughness: 0.30 };
  if (mat === 'cgi') return { color: 0x485261, metalness: 0.70, roughness: 0.44 };
  return { color: 0x36404d, metalness: 0.60, roughness: 0.55 };
}

function getPistonMaterialColor(mat: EngineConfig['pistonMaterial']): {
  color: number;
  metalness: number;
  roughness: number;
} {
  if (mat === 'forged_aluminum') return { color: 0xdbe4ef, metalness: 0.86, roughness: 0.22 };
  return { color: 0xb4c0cf, metalness: 0.92, roughness: 0.24 };
}

/**
 * Normalizes attributes (non-indexed, position + normal + uv) and merges geometries into
 * one single BufferGeometry draw call while disposing every intermediate input buffer.
 */
function safeMergeGeometries(inputs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (inputs.length === 0) {
    return new THREE.BufferGeometry();
  }
  const normalized: THREE.BufferGeometry[] = [];
  for (const raw of inputs) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const pos = g.getAttribute('position');
    if (!g.getAttribute('uv') && pos) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
    }
    // Strip extra attributes so mergeGeometries never rejects mismatched schemas
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    normalized.push(g);
    raw.dispose();
  }
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  return merged ?? new THREE.BufferGeometry();
}

/** Creates a 256x256 procedural sand-cast metal micro-grain texture (offline, <0.2 MB VRAM). */
function createCastMetalTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  let seed = 0x51a7f3c9;
  for (let i = 0; i < size * size; i++) {
    // Deterministic xorshift32 sand-cast speckle
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const fine = (seed & 0xff) / 255;
    const x = i % size;
    const y = (i / size) | 0;
    const mottling = 0.5 + 0.5 * Math.sin(x * 0.14) * Math.cos(y * 0.14);
    const v = Math.max(90, Math.min(245, Math.round(145 + fine * 72 + mottling * 22)));
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.needsUpdate = true;
  return tex;
}

/** Creates a 256x256 procedural anisotropic brushed/honed metal texture. */
function createBrushedMetalTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  let seed = 0x2468ace1;
  for (let y = 0; y < size; y++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const rowBase = 172 + ((seed & 0x3f) - 32);
    for (let x = 0; x < size; x++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const micro = ((seed & 0x1f) - 16) * 0.65;
      const sheen = Math.sin((x / size) * Math.PI * 4) * 8;
      const v = Math.max(115, Math.min(248, Math.round(rowBase + micro + sheen)));
      const idx = (y * size + x) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.needsUpdate = true;
  return tex;
}

/** Creates a soft 256x256 radial contact shadow decal texture (zero shadow-map GPU overhead). */
function createContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.48);
  grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.36)');
  grad.addColorStop(0.78, 'rgba(0, 0, 0, 0.10)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Transforms a bank-local coordinate into world space matching `bankRoot.rotation.z = -tiltRad`. */
function bankLocalToWorld(
  lx: number,
  ly: number,
  lz: number,
  tiltRad: number,
): THREE.Vector3 {
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);
  return new THREE.Vector3(lx * cosT + ly * sinT, -lx * sinT + ly * cosT, lz);
}

/** Builds a sculpted teardrop crank web with integrated counterweight fan via ExtrudeGeometry. */
function createTeardropCrankWebGeo(
  R: number,
  B: number,
  thickness: number,
  isCenterFlyingWeb: boolean,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  if (isCenterFlyingWeb) {
    // Compact contoured flying cheek joining split crankpins with zero counterweight overhang
    const rPin = B * 0.25;
    const rMid = B * 0.30;
    shape.absarc(0, R, rPin, 0, Math.PI, false);
    shape.lineTo(-rMid, 0);
    shape.absarc(0, 0, rMid, Math.PI, Math.PI * 2, false);
    shape.lineTo(rPin, R);
  } else {
    // Sculpted teardrop: rounded crankpin nose at +Y, broad counterweighted fan lobe at -Y
    const rTop = B * 0.27;
    const rCw = Math.max(R * 1.06, B * 0.62);
    const fanHalfAngle = Math.PI * 0.36;
    shape.absarc(0, R, rTop, 0, Math.PI, false);
    shape.quadraticCurveTo(
      -B * 0.34,
      R * 0.15,
      -Math.sin(fanHalfAngle) * rCw,
      -Math.cos(fanHalfAngle) * rCw,
    );
    shape.absarc(0, 0, rCw, -Math.PI * 0.5 - fanHalfAngle, -Math.PI * 0.5 + fanHalfAngle, false);
    shape.quadraticCurveTo(B * 0.34, R * 0.15, rTop, R);
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: Math.min(thickness * 0.12, B * 0.014),
    bevelSize: Math.min(thickness * 0.10, B * 0.012),
    bevelSegments: 1,
    curveSegments: 12,
  });
  geo.translate(0, 0, -thickness * 0.5);
  return geo;
}

/** Builds a sculpted arched main bearing cap saddle via ExtrudeGeometry. */
function createMainBearingCapGeo(mainJournalR: number, B: number): THREE.BufferGeometry {
  const halfW = mainJournalR * 1.95;
  const capH = mainJournalR * 1.55;
  const depth = B * 0.21;
  const shape = new THREE.Shape();
  shape.moveTo(-halfW, 0);
  shape.lineTo(-halfW, -capH * 0.65);
  shape.quadraticCurveTo(-halfW * 0.55, -capH, 0, -capH);
  shape.quadraticCurveTo(halfW * 0.55, -capH, halfW, -capH * 0.65);
  shape.lineTo(halfW, 0);
  shape.absarc(0, 0, mainJournalR * 1.04, 0, Math.PI, true);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: B * 0.01,
    bevelSize: B * 0.01,
    bevelSegments: 1,
    curveSegments: 10,
  });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

/** Builds a sculpted LatheGeometry dished/bowl piston with 3 crisp machined ring lands. */
function createDishedPistonGeo(
  pistonR: number,
  pistonCrownH: number,
  isCI: boolean,
): THREE.BufferGeometry {
  const topY = pistonCrownH * 0.55;
  const botY = -pistonCrownH * 0.45;
  const bowlDepth = isCI ? pistonCrownH * 0.24 : pistonCrownH * 0.10;
  const bowlR = isCI ? pistonR * 0.56 : pistonR * 0.72;
  const grooveD = pistonR * 0.075;
  const grooveH = pistonCrownH * 0.045;
  const r1Y = topY - pistonCrownH * 0.14;
  const r2Y = topY - pistonCrownH * 0.27;
  const r3Y = topY - pistonCrownH * 0.40;

  const pts: THREE.Vector2[] = [
    // Inner skirt floor -> bowl center
    new THREE.Vector2(0.0005, topY - bowlDepth * (isCI ? 0.45 : 1.0)),
    ...(isCI
      ? [
          // Mexican-hat CI combustion bowl pip
          new THREE.Vector2(bowlR * 0.45, topY - bowlDepth),
          new THREE.Vector2(bowlR * 0.88, topY - bowlDepth * 0.82),
        ]
      : [new THREE.Vector2(bowlR * 0.65, topY - bowlDepth * 0.92)]),
    new THREE.Vector2(bowlR, topY),
    new THREE.Vector2(pistonR * 0.96, topY),
    new THREE.Vector2(pistonR, topY - pistonCrownH * 0.04),
    // Ring land 1
    new THREE.Vector2(pistonR, r1Y + grooveH * 0.5),
    new THREE.Vector2(pistonR - grooveD, r1Y + grooveH * 0.4),
    new THREE.Vector2(pistonR - grooveD, r1Y - grooveH * 0.4),
    new THREE.Vector2(pistonR, r1Y - grooveH * 0.5),
    // Ring land 2
    new THREE.Vector2(pistonR, r2Y + grooveH * 0.5),
    new THREE.Vector2(pistonR - grooveD, r2Y + grooveH * 0.4),
    new THREE.Vector2(pistonR - grooveD, r2Y - grooveH * 0.4),
    new THREE.Vector2(pistonR, r2Y - grooveH * 0.5),
    // Oil ring land 3
    new THREE.Vector2(pistonR, r3Y + grooveH * 0.6),
    new THREE.Vector2(pistonR - grooveD * 1.15, r3Y + grooveH * 0.5),
    new THREE.Vector2(pistonR - grooveD * 1.15, r3Y - grooveH * 0.5),
    new THREE.Vector2(pistonR, r3Y - grooveH * 0.6),
    // Tapered skirt
    new THREE.Vector2(pistonR * 0.99, botY + pistonCrownH * 0.08),
    new THREE.Vector2(pistonR * 0.94, botY),
    new THREE.Vector2(pistonR * 0.78, botY),
    new THREE.Vector2(pistonR * 0.72, botY + pistonCrownH * 0.30),
    new THREE.Vector2(0.0005, botY + pistonCrownH * 0.30),
  ];

  return new THREE.LatheGeometry(pts, 24);
}

/** Builds a merged tapered H-beam connecting rod with big-end split cap & small-end wrist eye. */
function createHBeamConRodGeo(
  L: number,
  crankPinR: number,
  bigEndWidth: number,
  B: number,
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Big-end bearing ring (centered at y = 0)
  const bigEnd = new THREE.CylinderGeometry(crankPinR * 1.38, crankPinR * 1.38, bigEndWidth, 16);
  bigEnd.rotateX(Math.PI / 2);
  parts.push(bigEnd);

  // Split cap bolt shoulders on ±X of big end
  for (const s of [-1, 1]) {
    const boss = new THREE.BoxGeometry(crankPinR * 0.55, crankPinR * 1.35, bigEndWidth * 0.84);
    boss.translate(s * crankPinR * 1.28, -crankPinR * 0.05, 0);
    parts.push(boss);
  }

  // Tapered central H-beam web (extends from big end up to small end)
  const beamStart = crankPinR * 1.05;
  const beamEnd = L - B * 0.14;
  const beamH = Math.max(0.02, beamEnd - beamStart);
  const beamMidY = (beamStart + beamEnd) * 0.5;

  const web = new THREE.CylinderGeometry(B * 0.065, B * 0.115, beamH, 4, 1);
  web.rotateY(Math.PI / 4);
  web.scale(1.1, 1.0, 0.45);
  web.translate(0, beamMidY, 0);
  parts.push(web);

  // Twin H-beam outer flange ribs (±X edges along the tapered shaft)
  const tiltAngle = Math.atan2(B * 0.045, beamH);
  for (const s of [-1, 1]) {
    const rib = new THREE.BoxGeometry(B * 0.036, beamH, bigEndWidth * 0.68);
    rib.rotateZ(s * tiltAngle);
    rib.translate(s * B * 0.088, beamMidY, 0);
    parts.push(rib);
  }

  // Small-end wrist-pin eye (centered at y = L)
  const smallEnd = new THREE.CylinderGeometry(B * 0.175, B * 0.175, bigEndWidth * 0.92, 14);
  smallEnd.rotateX(Math.PI / 2);
  smallEnd.translate(0, L, 0);
  parts.push(smallEnd);

  return safeMergeGeometries(parts);
}

/** Builds an egg/pear-shaped eccentric camshaft lobe with nose pointing straight DOWN (-Y). */
function createEccentricCamLobeGeo(baseR: number, noseLift: number, width: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const noseR = baseR * 0.55;
  const noseCenterY = -(baseR * 0.45 + noseLift);

  // Upper base circle arc (0 -> PI)
  shape.absarc(0, 0, baseR, 0, Math.PI, false);
  // Left flank sweeping smoothly to downward cam nose
  shape.quadraticCurveTo(-baseR * 0.96, noseCenterY * 0.55, -noseR, noseCenterY);
  // Downward lift nose
  shape.absarc(0, noseCenterY, noseR, Math.PI, Math.PI * 2, false);
  // Right flank returning to base circle
  shape.quadraticCurveTo(baseR * 0.96, noseCenterY * 0.55, baseR, 0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: false,
    curveSegments: 10,
  });
  geo.translate(0, 0, -width * 0.5);
  return geo;
}

/** Builds a 3D helical valve spring anchored at y = 0 rising to y = freeHeight. */
function createHelicalValveSpringGeo(
  coilR: number,
  freeHeight: number,
  wireR: number,
  turns = 4.5,
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const ang = u * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(ang) * coilR, u * freeHeight, Math.sin(ang) * coilR));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, 24, wireR, 4, false);
}

/** Builds a smooth serpentine ribbed harmonic damper pulley via LatheGeometry. */
function createSerpentinePulleyGeo(outerR: number, depth: number): THREE.BufferGeometry {
  const halfD = depth * 0.5;
  const innerR = outerR * 0.52;
  const grooveR = outerR * 0.92;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(innerR, -halfD),
    new THREE.Vector2(outerR, -halfD),
    new THREE.Vector2(outerR, -halfD * 0.72),
    // 4 multi-V serpentine belt grooves
    new THREE.Vector2(grooveR, -halfD * 0.55),
    new THREE.Vector2(outerR * 0.98, -halfD * 0.38),
    new THREE.Vector2(grooveR, -halfD * 0.18),
    new THREE.Vector2(outerR * 0.98, 0),
    new THREE.Vector2(grooveR, halfD * 0.18),
    new THREE.Vector2(outerR * 0.98, halfD * 0.38),
    new THREE.Vector2(grooveR, halfD * 0.55),
    new THREE.Vector2(outerR, halfD * 0.72),
    new THREE.Vector2(outerR, halfD),
    new THREE.Vector2(innerR, halfD),
    new THREE.Vector2(innerR, -halfD),
  ];
  const geo = new THREE.LatheGeometry(pts, 28);
  geo.rotateX(Math.PI / 2);
  return geo;
}

/** Builds a toothed starter ring gear merged into one BufferGeometry around the flywheel. */
function createStarterRingGearGeo(fwRadius: number, B: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const ring = new THREE.TorusGeometry(fwRadius * 1.005, B * 0.048, 8, 40);
  parts.push(ring);

  const toothCount = 44;
  const toothW = (2 * Math.PI * fwRadius) / (toothCount * 2.1);
  const toothH = B * 0.075;
  const toothD = B * 0.11;
  for (let i = 0; i < toothCount; i++) {
    const ang = (i / toothCount) * Math.PI * 2;
    const t = new THREE.BoxGeometry(toothW, toothH, toothD);
    t.rotateZ(ang);
    t.translate(
      Math.cos(ang + Math.PI * 0.5) * (fwRadius + toothH * 0.55),
      Math.sin(ang + Math.PI * 0.5) * (fwRadius + toothH * 0.55),
      0,
    );
    parts.push(t);
  }
  return safeMergeGeometries(parts);
}

/** Helper to generate a smooth curved CatmullRom TubeGeometry along 3D control points. */
function createCurvedTubeGeo(
  points: THREE.Vector3[],
  radius: number,
  tubularSegments = 16,
  radialSegments = 8,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
}

/**
 * Procedurally constructs a physically proportioned, instanced 3D PBR internal combustion
 * engine from exact SI EngineConfig + GeometrySummary across all 9 layouts & 6 aspirations.
 * Engineered to stay <= 110 draw calls even on a 48-valve V12 Twin-Turbo!
 */
export function buildProceduralEngine3D(
  config: EngineConfig,
  geometry: GeometrySummary,
): BuiltEngine3D {
  const root = new THREE.Group();
  const m = computeEngineBlockMetrics(config, geometry);
  const layouts = computeCylinderLayouts(config, geometry);
  const crankSpec = computeCrankGeometrySpec(config, geometry, layouts);
  const turboLayout = computeTurboMountLayout(config, geometry);

  const B = m.boreM;
  const S = m.strokeM;
  const R = m.crankRadiusM;
  const L = m.conRodLengthM;
  const clearanceH = m.clearanceHeightM;
  const pistonCrownH = m.pistonCrownHeightM;
  const deckHeightM = m.deckHeightM;
  const headHeight = m.headHeightM;
  const valveCoverH = m.valveCoverHeightM;
  const blockLengthM = m.blockLengthM;
  const isSingleBank = m.isSingleBank;
  const isBoxer = m.isBoxer;
  const isCI = config.fuelType === 'diesel' || config.fuelType === 'lng_dual_fuel';

  // Procedural 256x256 PBR micro-detail textures (cleanly disposed in disposeBuiltEngine3D)
  const textures: THREE.Texture[] = [];
  const castTex = createCastMetalTexture();
  if (castTex) textures.push(castTex);
  const brushedTex = createBrushedMetalTexture();
  if (brushedTex) textures.push(brushedTex);
  const shadowTex = createContactShadowTexture();
  if (shadowTex) textures.push(shadowTex);

  const blkSpec = getBlockMaterialColor(config.blockMaterial);
  const hdSpec = getHeadMaterialColor(config.headMaterial);
  const pstSpec = getPistonMaterialColor(config.pistonMaterial);

  const materials = {
    block: new THREE.MeshStandardMaterial({
      color: blkSpec.color,
      metalness: blkSpec.metalness,
      roughness: blkSpec.roughness,
      bumpMap: castTex,
      bumpScale: B * 0.014,
      roughnessMap: castTex,
    }),
    head: new THREE.MeshStandardMaterial({
      color: hdSpec.color,
      metalness: hdSpec.metalness,
      roughness: hdSpec.roughness,
      bumpMap: config.headMaterial === 'aluminum' ? brushedTex : castTex,
      bumpScale: B * 0.009,
    }),
    valveCover: new THREE.MeshStandardMaterial({
      color: 0x1a222d,
      metalness: 0.48,
      roughness: 0.42,
      bumpMap: castTex,
      bumpScale: B * 0.006,
    }),
    oilPan: new THREE.MeshStandardMaterial({
      color: 0x181f29,
      metalness: 0.52,
      roughness: 0.52,
      bumpMap: castTex,
      bumpScale: B * 0.008,
    }),
    piston: new THREE.MeshStandardMaterial({
      color: pstSpec.color,
      metalness: pstSpec.metalness,
      roughness: pstSpec.roughness,
      bumpMap: brushedTex,
      bumpScale: B * 0.005,
    }),
    conRod: new THREE.MeshStandardMaterial({
      color: 0x8692a2,
      metalness: 0.88,
      roughness: 0.30,
      bumpMap: brushedTex,
      bumpScale: B * 0.006,
    }),
    crank: new THREE.MeshStandardMaterial({
      color: 0x738092,
      metalness: 0.92,
      roughness: 0.25,
      bumpMap: brushedTex,
      bumpScale: B * 0.005,
    }),
    intake: new THREE.MeshStandardMaterial({
      color: 0xa3b4c8,
      metalness: 0.82,
      roughness: 0.30,
      bumpMap: brushedTex,
      bumpScale: B * 0.006,
    }),
    exhaust: new THREE.MeshStandardMaterial({
      color: 0x5c4338,
      metalness: 0.65,
      roughness: 0.62,
      bumpMap: castTex,
      bumpScale: B * 0.015,
    }),
    turboTurbine: new THREE.MeshStandardMaterial({
      color: 0x543c32,
      metalness: 0.68,
      roughness: 0.58,
      bumpMap: castTex,
      bumpScale: B * 0.015,
    }),
    turboCompressor: new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.88,
      roughness: 0.22,
      bumpMap: brushedTex,
      bumpScale: B * 0.005,
    }),
    liner: new THREE.MeshStandardMaterial({
      color: 0x6c7a89,
      metalness: 0.90,
      roughness: 0.20,
      side: THREE.DoubleSide,
      bumpMap: brushedTex,
      bumpScale: B * 0.004,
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
    silicone: new THREE.MeshStandardMaterial({
      color: 0x1d4ed8,
      metalness: 0.08,
      roughness: 0.44,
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
  const registerExplodable = (
    object: THREE.Object3D,
    explodeOffset: THREE.Vector3,
    isKinematic = false,
  ) => {
    explodables.push({
      object,
      basePos: object.position.clone(),
      explodeOffset,
      isKinematic,
    });
  };

  const camshafts: THREE.Object3D[] = [];
  const turboImpellers: THREE.Object3D[] = [];
  const cylinderRigs: CylinderRig3D[] = [];

  /* ==========================================================================
   * 1. CRANKSHAFT (MERGED SCULPTED TEARDROP WEBS), MAIN CAPS, PULLEY & FLYWHEEL
   * ========================================================================== */
  const crankGroup = new THREE.Group();
  root.add(crankGroup);
  registerExplodable(crankGroup, new THREE.Vector3(0, -B * 0.95, 0));

  const mainJournalR = B * 0.24;
  const crankPinR = B * 0.19;
  const crankParts: THREE.BufferGeometry[] = [];

  // Central main crankshaft journal spine
  const spineGeo = new THREE.CylinderGeometry(
    mainJournalR,
    mainJournalR,
    blockLengthM + B * 0.58,
    18,
  );
  spineGeo.rotateX(Math.PI / 2);
  crankParts.push(spineGeo);

  // Non-overlapping crankpins (shared wide pins for same-throw V pairs, split pins for split V/Boxer)
  for (const pin of crankSpec.pins) {
    const throwRad = (pin.throwDeg * Math.PI) / 180;
    const pinGeo = new THREE.CylinderGeometry(crankPinR, crankPinR, pin.lengthM, 14);
    pinGeo.rotateX(Math.PI / 2);
    pinGeo.translate(R * Math.sin(throwRad), R * Math.cos(throwRad), pin.zCenterM);
    crankParts.push(pinGeo);
  }

  // Sculpted ExtrudeGeometry teardrop counterweights & center flying webs
  const outerWebTemplate = createTeardropCrankWebGeo(R, B, crankSpec.webThicknessM, false);
  const centerWebTemplate = createTeardropCrankWebGeo(R, B, crankSpec.centerWebThicknessM, true);
  for (const w of crankSpec.webs) {
    const throwRad = (w.throwDeg * Math.PI) / 180;
    const g = (w.isCenterFlyingWeb ? centerWebTemplate : outerWebTemplate).clone();
    g.rotateZ(-throwRad);
    g.translate(0, 0, w.zPosM);
    crankParts.push(g);
  }
  outerWebTemplate.dispose();
  centerWebTemplate.dispose();

  const mergedCrankMesh = new THREE.Mesh(safeMergeGeometries(crankParts), materials.crank);
  tagPart(mergedCrankMesh, 'crank');
  crankGroup.add(mergedCrankMesh);

  // Front serpentine ribbed harmonic damper pulley (+Z)
  const pulleyGroup = new THREE.Group();
  pulleyGroup.position.set(0, 0, m.pulleyZM);
  const pulleyMesh = new THREE.Mesh(
    createSerpentinePulleyGeo(B * 0.74, B * 0.28),
    materials.valveCover,
  );
  pulleyGroup.add(pulleyMesh);
  const pulleyHubGeo = new THREE.CylinderGeometry(B * 0.34, B * 0.34, B * 0.32, 16);
  pulleyHubGeo.rotateX(Math.PI / 2);
  pulleyGroup.add(new THREE.Mesh(pulleyHubGeo, materials.accent));
  tagPart(pulleyGroup, 'crank');
  crankGroup.add(pulleyGroup);
  registerExplodable(pulleyGroup, new THREE.Vector3(0, 0, B * 1.45));

  // Rear heavy flywheel + 44-tooth starter ring gear (-Z)
  const flywheelGroup = new THREE.Group();
  flywheelGroup.position.set(0, 0, m.flywheelZM);
  const fwRadius = m.flywheelRadiusM;
  const fwGeo = new THREE.CylinderGeometry(fwRadius, fwRadius, B * 0.26, 32);
  fwGeo.rotateX(Math.PI / 2);
  flywheelGroup.add(new THREE.Mesh(fwGeo, materials.crank));
  flywheelGroup.add(new THREE.Mesh(createStarterRingGearGeo(fwRadius, B), materials.accent));
  tagPart(flywheelGroup, 'crank');
  crankGroup.add(flywheelGroup);
  registerExplodable(flywheelGroup, new THREE.Vector3(0, 0, -B * 1.6));

  // Sculpted arched main bearing caps (1 InstancedMesh for all N+1 journals!)
  const capGeo = createMainBearingCapGeo(mainJournalR, B);
  const mainCapsInst = new THREE.InstancedMesh(
    capGeo,
    materials.block,
    crankSpec.mainCapZPositionsM.length,
  );
  crankSpec.mainCapZPositionsM.forEach((zCap, idx) => {
    _scratchMatrix.makeTranslation(0, 0, zCap);
    mainCapsInst.setMatrixAt(idx, _scratchMatrix);
  });
  mainCapsInst.instanceMatrix.needsUpdate = true;
  tagPart(mainCapsInst, 'crank');
  root.add(mainCapsInst);

  /* ==========================================================================
   * 2. CRANKCASE LOWER SKIRT, OIL PAN (SUMP) & SPIN-ON OIL FILTER
   * ========================================================================== */
  const crankcaseW = m.crankcaseWidthM;
  const crankcaseH = m.crankcaseHeightM;
  const ccParts: THREE.BufferGeometry[] = [];
  const ccCore = new THREE.BoxGeometry(crankcaseW, crankcaseH, blockLengthM);
  ccCore.translate(0, -R * 0.12, 0);
  ccParts.push(ccCore);
  // Lower pan mounting rail flange
  const flange = new THREE.BoxGeometry(crankcaseW * 1.07, B * 0.12, blockLengthM * 1.02);
  flange.translate(0, -(crankcaseH * 0.5 + R * 0.12 - B * 0.06), 0);
  ccParts.push(flange);
  const crankcaseMesh = new THREE.Mesh(safeMergeGeometries(ccParts), materials.block);
  tagPart(crankcaseMesh, 'block');
  root.add(crankcaseMesh);

  const oilPanGroup = new THREE.Group();
  const panH = m.oilPanHeightM;
  oilPanGroup.position.y = -(crankcaseH * 0.5 + panH * 0.5 + R * 0.1);
  const panParts: THREE.BufferGeometry[] = [];
  panParts.push(new THREE.BoxGeometry(crankcaseW * 0.94, panH, blockLengthM * 0.96));
  // Deep rear oil sump well
  const sumpGeo = new THREE.BoxGeometry(crankcaseW * 0.82, panH * 0.65, blockLengthM * 0.42);
  sumpGeo.translate(0, -panH * 0.65, -blockLengthM * 0.22);
  panParts.push(sumpGeo);
  // Cast bottom cooling fins along oil pan
  for (let fi = -2; fi <= 2; fi++) {
    const fin = new THREE.BoxGeometry(B * 0.05, B * 0.07, blockLengthM * 0.84);
    fin.translate(fi * crankcaseW * 0.17, -panH * 0.52, 0);
    panParts.push(fin);
  }
  const oilPanMesh = new THREE.Mesh(safeMergeGeometries(panParts), materials.oilPan);
  oilPanGroup.add(oilPanMesh);

  // Spin-on oil filter canister mounted cleanly on lower cold side (-X)
  const oilFilterParts: THREE.BufferGeometry[] = [];
  const filterCan = new THREE.CylinderGeometry(B * 0.36, B * 0.36, B * 0.88, 16);
  filterCan.rotateZ(Math.PI * 0.38);
  filterCan.translate(-(crankcaseW * 0.5 + B * 0.36), panH * 0.18, blockLengthM * 0.14);
  oilFilterParts.push(filterCan);
  const filterBoss = new THREE.CylinderGeometry(B * 0.22, B * 0.26, B * 0.32, 12);
  filterBoss.rotateZ(Math.PI * 0.5);
  filterBoss.translate(-(crankcaseW * 0.5 + B * 0.08), panH * 0.26, blockLengthM * 0.14);
  oilFilterParts.push(filterBoss);
  const oilFilterMesh = new THREE.Mesh(safeMergeGeometries(oilFilterParts), materials.accent);
  oilPanGroup.add(oilFilterMesh);

  tagPart(oilPanGroup, 'oilPan');
  root.add(oilPanGroup);
  registerExplodable(oilPanGroup, new THREE.Vector3(0, -B * 2.25, 0));

  /* ==========================================================================
   * 3. PER-BANK BLOCK JACKETS, LINERS, PISTONS, RODS, HEADS, CAMS, VALVES & MANIFOLDS
   * ========================================================================== */
  const bankList: Array<{ bankIndex: 0 | 1; tiltRad: number }> = isSingleBank
    ? [{ bankIndex: 0, tiltRad: 0 }]
    : [
        { bankIndex: 0, tiltRad: -m.halfBankRad },
        { bankIndex: 1, tiltRad: m.halfBankRad },
      ];

  const linerHeight = S + pistonCrownH * 0.72 + clearanceH;
  const linerCenterY = deckHeightM - linerHeight * 0.5;
  const pistonR = B * 0.475;
  const valveR = config.valvesPerCylinder === 4 ? B * 0.162 : B * 0.205;
  const maxValveLiftM = B * 0.115;
  const springFreeH = headHeight * 0.56;

  // Shared high-fidelity procedural geometries reused across all cylinders
  const linerGeo = new THREE.CylinderGeometry(B * 0.51, B * 0.51, linerHeight, 20, 1, true);
  const pistonGeo = createDishedPistonGeo(pistonR, pistonCrownH, isCI);

  // 3 merged piston rings per cylinder (instanced per bank!)
  const ringTopY = pistonCrownH * 0.55;
  const ringTripletParts: THREE.BufferGeometry[] = [
    ringTopY - pistonCrownH * 0.14,
    ringTopY - pistonCrownH * 0.27,
    ringTopY - pistonCrownH * 0.40,
  ].map((ry) => {
    const r = new THREE.TorusGeometry(pistonR * 1.005, B * 0.015, 5, 22);
    r.rotateX(Math.PI / 2);
    r.translate(0, ry, 0);
    return r;
  });
  const ringTripletGeo = safeMergeGeometries(ringTripletParts);

  const wristPinGeo = new THREE.CylinderGeometry(B * 0.125, B * 0.125, B * 0.76, 10);
  wristPinGeo.rotateX(Math.PI / 2);

  const conRodGeo = createHBeamConRodGeo(L, crankPinR, crankSpec.conRodBigEndWidthM, B);

  const flashGeo = new THREE.CylinderGeometry(
    pistonR * 0.92,
    pistonR * 0.92,
    Math.max(0.012, clearanceH * 1.1),
    18,
  );

  // Merged poppet valve unit (tulip head at y = 0 + stem rising +Y)
  const valveUnitParts: THREE.BufferGeometry[] = [];
  valveUnitParts.push(new THREE.CylinderGeometry(valveR, valveR * 0.84, B * 0.032, 12));
  const vStem = new THREE.CylinderGeometry(B * 0.026, B * 0.026, headHeight * 0.86, 8);
  vStem.translate(0, headHeight * 0.43, 0);
  valveUnitParts.push(vStem);
  const valveUnitGeo = safeMergeGeometries(valveUnitParts);

  const valveSpringGeo = createHelicalValveSpringGeo(
    valveR * 0.78,
    springFreeH,
    B * 0.016,
    4.5,
  );

  // Track world-space exhaust & intake manifold endpoints per bank for continuous plumbing
  interface BankPortEndpoints {
    bankIndex: 0 | 1;
    tiltRad: number;
    exhSideSign: number;
    exhRearWorld: THREE.Vector3;
    exhMidWorld: THREE.Vector3;
    intFrontWorld: THREE.Vector3;
    intMidWorld: THREE.Vector3;
  }
  const bankEndpoints: BankPortEndpoints[] = [];

  for (const bank of bankList) {
    const bankRoot = new THREE.Group();
    bankRoot.rotation.z = -bank.tiltRad;
    root.add(bankRoot);

    const bankCyls = layouts.filter((l) => l.bankIndex === bank.bankIndex);
    const bankZMin = Math.min(...bankCyls.map((c) => c.zPosM));
    const bankZMax = Math.max(...bankCyls.map((c) => c.zPosM));
    const bankCenterZ = (bankZMin + bankZMax) * 0.5;
    const bankLenZ = Math.max(B * 1.5, bankZMax - bankZMin + B * 1.45);

    // Outer Cylinder Block Jacket
    const jacketH = Math.max(B * 0.8, deckHeightM - R * 0.95);
    const jacketMesh = new THREE.Mesh(
      new THREE.BoxGeometry(B * 1.44, jacketH, bankLenZ),
      materials.block,
    );
    jacketMesh.position.set(0, deckHeightM - jacketH * 0.5, bankCenterZ);
    tagPart(jacketMesh, 'block');
    bankRoot.add(jacketMesh);

    // Instanced honed liners for this bank (1 draw call per bank!)
    const linerInst = new THREE.InstancedMesh(linerGeo, materials.liner, bankCyls.length);
    bankCyls.forEach((c, idx) => {
      _scratchMatrix.makeTranslation(0, linerCenterY, c.zPosM);
      linerInst.setMatrixAt(idx, _scratchMatrix);
    });
    linerInst.instanceMatrix.needsUpdate = true;
    tagPart(linerInst, 'block');
    bankRoot.add(linerInst);

    // Instanced piston rings & wrist pins for this bank (2 draw calls total per bank!)
    const ringsInst = new THREE.InstancedMesh(ringTripletGeo, materials.valveCover, bankCyls.length);
    const pinsInst = new THREE.InstancedMesh(wristPinGeo, materials.valve, bankCyls.length);
    tagPart(ringsInst, 'piston');
    tagPart(pinsInst, 'piston');
    bankRoot.add(ringsInst, pinsInst);

    // Cylinder Head Assembly (explodes cleanly along local +Y)
    const headAssembly = new THREE.Group();
    headAssembly.position.set(0, deckHeightM, 0);
    bankRoot.add(headAssembly);
    registerExplodable(headAssembly, new THREE.Vector3(0, B * 1.55, 0));

    const headMesh = new THREE.Mesh(
      new THREE.BoxGeometry(B * 1.52, headHeight, bankLenZ * 1.01),
      materials.head,
    );
    headMesh.position.set(0, headHeight * 0.5, bankCenterZ);
    tagPart(headMesh, 'head');
    headAssembly.add(headMesh);

    // Valve cover + machined top accent strip + fuel-specific top hardware
    const coverGroup = new THREE.Group();
    coverGroup.position.set(0, headHeight, 0);
    const coverMesh = new THREE.Mesh(
      new THREE.BoxGeometry(B * 1.32, valveCoverH, bankLenZ * 0.96),
      materials.valveCover,
    );
    coverMesh.position.set(0, valveCoverH * 0.5, bankCenterZ);
    coverGroup.add(coverMesh);

    const finMesh = new THREE.Mesh(
      new THREE.BoxGeometry(B * 0.22, B * 0.06, bankLenZ * 0.86),
      materials.accent,
    );
    finMesh.position.set(0, valveCoverH + B * 0.03, bankCenterZ);
    coverGroup.add(finMesh);

    // Fuel-specific top hardware (merged into 1-2 draw calls per bank!)
    const exhSideSign = isSingleBank ? 1 : bank.bankIndex === 0 ? -1 : 1;
    const intSideSign = -exhSideSign;
    const fuelHardwareMetal: THREE.BufferGeometry[] = [];
    const fuelHardwareAccent: THREE.BufferGeometry[] = [];

    if (isCI) {
      // CI Diesel / HPDI LNG: Forged common-rail accumulator + curved injector lines + injectors
      const railX = intSideSign * B * 0.44;
      const railY = valveCoverH + B * 0.14;
      const rail = new THREE.CylinderGeometry(B * 0.075, B * 0.075, bankLenZ * 0.88, 12);
      rail.rotateX(Math.PI / 2);
      rail.translate(railX, railY, bankCenterZ);
      fuelHardwareMetal.push(rail);

      if (config.fuelType === 'lng_dual_fuel') {
        // Dual-fuel HPDI secondary cryogenic methane gas rail
        const gasRail = new THREE.CylinderGeometry(B * 0.065, B * 0.065, bankLenZ * 0.86, 10);
        gasRail.rotateX(Math.PI / 2);
        gasRail.translate(intSideSign * B * 0.28, railY + B * 0.09, bankCenterZ);
        fuelHardwareAccent.push(gasRail);
      }

      for (const c of bankCyls) {
        // Central injector body
        const inj = new THREE.CylinderGeometry(B * 0.065, B * 0.055, B * 0.22, 8);
        inj.translate(0, valveCoverH + B * 0.10, c.zPosM);
        fuelHardwareMetal.push(inj);
        // Curved high-pressure steel feed line from common-rail to injector
        const line = createCurvedTubeGeo(
          [
            new THREE.Vector3(railX, railY, c.zPosM),
            new THREE.Vector3(railX * 0.55, railY + B * 0.11, c.zPosM),
            new THREE.Vector3(0, valveCoverH + B * 0.18, c.zPosM),
          ],
          B * 0.022,
          8,
          6,
        );
        fuelHardwareMetal.push(line);
      }
    } else {
      // SI Gasoline / E85 / CNG / H2: Individual coil-on-plug packs + gaseous or liquid fuel rail
      const isGaseousSI = config.fuelType === 'cng' || config.fuelType === 'hydrogen';
      const railX = intSideSign * B * 0.46;
      const railY = valveCoverH + B * 0.11;
      const rail = new THREE.CylinderGeometry(
        isGaseousSI ? B * 0.085 : B * 0.055,
        isGaseousSI ? B * 0.085 : B * 0.055,
        bankLenZ * 0.86,
        10,
      );
      rail.rotateX(Math.PI / 2);
      rail.translate(railX, railY, bankCenterZ);
      fuelHardwareMetal.push(rail);

      if (isGaseousSI) {
        // Gas pressure regulator block at front of rail
        const reg = new THREE.BoxGeometry(B * 0.24, B * 0.22, B * 0.26);
        reg.translate(railX, railY + B * 0.04, bankZMax + B * 0.22);
        fuelHardwareMetal.push(reg);
      }

      for (const c of bankCyls) {
        // Ignition coil-on-plug cap
        const coil = new THREE.BoxGeometry(B * 0.22, B * 0.16, B * 0.22);
        coil.translate(0, valveCoverH + B * 0.10, c.zPosM);
        fuelHardwareAccent.push(coil);
        // Port/DI fuel injector boss
        const inj = new THREE.CylinderGeometry(B * 0.04, B * 0.04, B * 0.18, 6);
        inj.rotateZ(-intSideSign * 0.35);
        inj.translate(railX * 0.85, valveCoverH * 0.85, c.zPosM);
        fuelHardwareMetal.push(inj);
      }
    }

    if (fuelHardwareMetal.length > 0) {
      coverGroup.add(new THREE.Mesh(safeMergeGeometries(fuelHardwareMetal), materials.valve));
    }
    if (fuelHardwareAccent.length > 0) {
      coverGroup.add(new THREE.Mesh(safeMergeGeometries(fuelHardwareAccent), materials.accent));
    }
    tagPart(coverGroup, 'head');
    headAssembly.add(coverGroup);
    registerExplodable(coverGroup, new THREE.Vector3(0, B * 1.25, 0));

    // Valve X-positions in bank frame
    const xOffset = B * 0.23;
    const intakeSideX = isSingleBank ? -xOffset : bank.bankIndex === 0 ? xOffset : -xOffset;
    const exhaustSideX = -intakeSideX;
    const zOffsets = config.valvesPerCylinder === 4 ? [-B * 0.21, B * 0.21] : [0];
    const camY = headHeight * 0.92;

    // Phased DOHC (4V) / SOHC (2V) Camshafts — every lobe rotated to exact (firingOffsetDeg + peakDeg)/2!
    const lobeGeoTemplate = createEccentricCamLobeGeo(B * 0.095, B * 0.085, B * 0.085);
    const buildPhasedCamshaft = (
      camX: number,
      mode: 'intake' | 'exhaust' | 'both',
    ): THREE.Group => {
      const camGroup = new THREE.Group();
      camGroup.position.set(camX, camY, bankCenterZ);
      const parts: THREE.BufferGeometry[] = [];

      const bar = new THREE.CylinderGeometry(B * 0.082, B * 0.082, bankLenZ * 0.96, 12);
      bar.rotateX(Math.PI / 2);
      parts.push(bar);

      // Front cam sprocket gear
      const sprocket = new THREE.CylinderGeometry(B * 0.20, B * 0.20, B * 0.08, 18);
      sprocket.rotateX(Math.PI / 2);
      sprocket.translate(0, 0, bankLenZ * 0.50);
      parts.push(sprocket);

      for (const c of bankCyls) {
        const localZ = c.zPosM - bankCenterZ;
        if (mode === 'intake' || mode === 'both') {
          // Intake peak lift occurs at cylAngle720 = 463 deg -> camAngle = (firingOffset + 463)/2
          const peakCamRad = (((c.firingOffsetDeg + 463) * 0.5) * Math.PI) / 180;
          const lobeZs = mode === 'both' ? [-B * 0.14] : zOffsets;
          for (const lz of lobeZs) {
            const lobe = lobeGeoTemplate.clone();
            lobe.rotateZ(peakCamRad);
            lobe.translate(0, 0, localZ + lz);
            parts.push(lobe);
          }
        }
        if (mode === 'exhaust' || mode === 'both') {
          // Exhaust peak lift occurs at cylAngle720 = 258 deg -> camAngle = (firingOffset + 258)/2
          const peakCamRad = (((c.firingOffsetDeg + 258) * 0.5) * Math.PI) / 180;
          const lobeZs = mode === 'both' ? [B * 0.14] : zOffsets;
          for (const lz of lobeZs) {
            const lobe = lobeGeoTemplate.clone();
            lobe.rotateZ(peakCamRad);
            lobe.translate(0, 0, localZ + lz);
            parts.push(lobe);
          }
        }
      }

      const camMesh = new THREE.Mesh(safeMergeGeometries(parts), materials.crank);
      tagPart(camMesh, 'valvetrain');
      camGroup.add(camMesh);
      headAssembly.add(camGroup);
      camshafts.push(camGroup);
      return camGroup;
    };

    if (config.valvesPerCylinder === 4) {
      // DOHC: dedicated intake and exhaust camshafts positioned directly over valve rows
      buildPhasedCamshaft(intakeSideX, 'intake');
      buildPhasedCamshaft(exhaustSideX, 'exhaust');
    } else {
      // SOHC: single overhead camshaft centered between intake & exhaust valves + rocker arms
      buildPhasedCamshaft(0, 'both');
      const rockerParts: THREE.BufferGeometry[] = [];
      for (const c of bankCyls) {
        const rocker = new THREE.BoxGeometry(xOffset * 2.15, B * 0.06, B * 0.12);
        rocker.translate(0, headHeight * 0.84, c.zPosM);
        rockerParts.push(rocker);
      }
      const rockersMesh = new THREE.Mesh(safeMergeGeometries(rockerParts), materials.valve);
      tagPart(rockersMesh, 'valvetrain');
      headAssembly.add(rockersMesh);
    }
    lobeGeoTemplate.dispose();

    // Instanced Valves & Compressing Helical Valve Springs for this bank (2 draw calls total!)
    const totalValvesOnBank = bankCyls.length * zOffsets.length * 2;
    const bankValvesInst = new THREE.InstancedMesh(valveUnitGeo, materials.valve, totalValvesOnBank);
    const bankSpringsInst = new THREE.InstancedMesh(valveSpringGeo, materials.crank, totalValvesOnBank);
    tagPart(bankValvesInst, 'valvetrain');
    tagPart(bankSpringsInst, 'valvetrain');
    headAssembly.add(bankValvesInst, bankSpringsInst);

    let valveInstCursor = 0;
    const valveBaseY = 0.008;
    const springSeatY = headHeight * 0.22;

    // Per-cylinder Piston, H-Beam ConRod, Combustion Flash & Valve Instance Bindings
    bankCyls.forEach((lay, bankCylIdx) => {
      const pistonGroup = new THREE.Group();
      pistonGroup.position.set(0, R + L, lay.zPosM);
      const pBody = new THREE.Mesh(pistonGeo, materials.piston);
      tagPart(pBody, 'piston');
      pistonGroup.add(pBody);
      bankRoot.add(pistonGroup);
      const pistonExplodeOffset = new THREE.Vector3(0, B * 0.72, 0);
      registerExplodable(pistonGroup, pistonExplodeOffset, true);

      const conRodGroup = new THREE.Group();
      conRodGroup.position.set(0, R, lay.zPosM);
      const rodMesh = new THREE.Mesh(conRodGeo, materials.conRod);
      tagPart(rodMesh, 'crank');
      conRodGroup.add(rodMesh);
      bankRoot.add(conRodGroup);
      const conRodExplodeOffset = new THREE.Vector3(0, -B * 0.35, 0);
      registerExplodable(conRodGroup, conRodExplodeOffset, true);

      const chamberLocalY = deckHeightM - Math.max(0.012, clearanceH * 0.6);
      const flashMat = new THREE.MeshBasicMaterial({
        color: 0xff8a1a,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const flashMesh = new THREE.Mesh(flashGeo, flashMat);
      flashMesh.position.set(0, chamberLocalY, lay.zPosM);
      flashMesh.raycast = noopRaycast;
      bankRoot.add(flashMesh);

      const intakeValves: ValveInstanceSlot[] = [];
      const exhaustValves: ValveInstanceSlot[] = [];

      for (const zOff of zOffsets) {
        const inIdx = valveInstCursor++;
        intakeValves.push({
          valveMesh: bankValvesInst,
          springMesh: bankSpringsInst,
          instanceIndex: inIdx,
          x: intakeSideX,
          z: lay.zPosM + zOff,
          valveBaseY,
          springSeatY,
        });
        const exIdx = valveInstCursor++;
        exhaustValves.push({
          valveMesh: bankValvesInst,
          springMesh: bankSpringsInst,
          instanceIndex: exIdx,
          x: exhaustSideX,
          z: lay.zPosM + zOff,
          valveBaseY,
          springSeatY,
        });
      }

      cylinderRigs.push({
        layout: lay,
        pistonGroup,
        conRodGroup,
        pistonExplodeOffset,
        conRodExplodeOffset,
        pistonInstances: {
          ringsMesh: ringsInst,
          pinMesh: pinsInst,
          instanceIndex: bankCylIdx,
          z: lay.zPosM,
        },
        combustionFlashMesh: flashMesh,
        combustionFlashMat: flashMat,
        chamberLocalY,
        intakeValves,
        exhaustValves,
        valveBaseY,
        maxValveLiftM,
      });
    });

    /* ========================================================================
     * 4. CONTINUOUS CURVED CatmullRomCurve3 EXHAUST & INTAKE MANIFOLDS PER BANK
     * ======================================================================== */
    const exhGroup = new THREE.Group();
    const exhParts: THREE.BufferGeometry[] = [];
    const exhColX = exhSideSign * (B * 1.18);
    const exhColY = deckHeightM + headHeight * 0.34;
    const exhRearZ = bankZMin - B * 0.35;

    // Main exhaust collector log
    exhParts.push(
      createCurvedTubeGeo(
        [
          new THREE.Vector3(exhColX, exhColY, bankZMax + B * 0.16),
          new THREE.Vector3(exhColX, exhColY, bankCenterZ),
          new THREE.Vector3(exhColX, exhColY, exhRearZ),
        ],
        B * 0.24,
        14,
        10,
      ),
    );
    // Curved individual exhaust runners sweeping from head ports into collector
    for (const c of bankCyls) {
      exhParts.push(
        createCurvedTubeGeo(
          [
            new THREE.Vector3(exhSideSign * B * 0.74, deckHeightM + headHeight * 0.46, c.zPosM),
            new THREE.Vector3(exhSideSign * B * 1.04, deckHeightM + headHeight * 0.42, c.zPosM - B * 0.04),
            new THREE.Vector3(exhColX, exhColY, c.zPosM - B * 0.10),
          ],
          B * 0.145,
          10,
          8,
        ),
      );
    }
    const exhMesh = new THREE.Mesh(safeMergeGeometries(exhParts), materials.exhaust);
    tagPart(exhMesh, 'exhaust');
    exhGroup.add(exhMesh);
    bankRoot.add(exhGroup);
    registerExplodable(exhGroup, new THREE.Vector3(exhSideSign * B * 1.45, B * 0.4, 0));

    // Curved intake plenum & runners
    const intGroup = new THREE.Group();
    const intParts: THREE.BufferGeometry[] = [];
    const intPlenX = intSideSign * (isSingleBank ? B * 1.16 : B * 0.88);
    const intPlenY = deckHeightM + headHeight * (isSingleBank ? 0.56 : 0.88);
    const intFrontZ = bankZMax + B * 0.32;

    intParts.push(
      createCurvedTubeGeo(
        [
          new THREE.Vector3(intPlenX, intPlenY, bankZMin - B * 0.18),
          new THREE.Vector3(intPlenX, intPlenY, bankCenterZ),
          new THREE.Vector3(intPlenX, intPlenY, intFrontZ),
        ],
        B * 0.28,
        14,
        10,
      ),
    );
    for (const c of bankCyls) {
      intParts.push(
        createCurvedTubeGeo(
          [
            new THREE.Vector3(intSideSign * B * 0.74, deckHeightM + headHeight * 0.48, c.zPosM),
            new THREE.Vector3(intSideSign * (isSingleBank ? B * 1.02 : B * 0.84), intPlenY - B * 0.08, c.zPosM),
            new THREE.Vector3(intPlenX, intPlenY, c.zPosM),
          ],
          B * 0.15,
          10,
          8,
        ),
      );
    }
    const intMesh = new THREE.Mesh(safeMergeGeometries(intParts), materials.intake);
    tagPart(intMesh, 'head');
    intGroup.add(intMesh);
    bankRoot.add(intGroup);
    registerExplodable(intGroup, new THREE.Vector3(intSideSign * B * 1.30, B * 0.85, 0));

    bankEndpoints.push({
      bankIndex: bank.bankIndex,
      tiltRad: bank.tiltRad,
      exhSideSign,
      exhRearWorld: bankLocalToWorld(exhColX, exhColY, exhRearZ, bank.tiltRad),
      exhMidWorld: bankLocalToWorld(exhColX, exhColY, bankCenterZ, bank.tiltRad),
      intFrontWorld: bankLocalToWorld(intPlenX, intPlenY, intFrontZ, bank.tiltRad),
      intMidWorld: bankLocalToWorld(intPlenX, intPlenY, bankCenterZ, bank.tiltRad),
    });
  }

  /* ==========================================================================
   * 5. COLLISION-FREE TURBOCHARGERS, COMPOUND POWER TURBINE, PLUMBING & INTERCOOLER
   * ========================================================================== */
  const turboSizeMod = Math.pow(Math.max(0.5, config.turboSizeFactor ?? 1.0), 0.45);
  const exhaustUpPipeParts: THREE.BufferGeometry[] = [];
  const chargePipeParts: THREE.BufferGeometry[] = [];
  const siliconeParts: THREE.BufferGeometry[] = [];
  const oilFeedParts: THREE.BufferGeometry[] = [];

  const compressorOutlets: THREE.Vector3[] = [];
  const turbineOutlets: THREE.Vector3[] = [];
  let primaryTurbineOutletForCompound: THREE.Vector3 | null = null;
  let powerTurbineInletPos: THREE.Vector3 | null = null;

  for (const unit of turboLayout.units) {
    const turboGroup = new THREE.Group();
    const pos = new THREE.Vector3(...unit.positionM);
    turboGroup.position.copy(pos);

    const sz = B * unit.scaleMultiplier * turboSizeMod;
    const turbZ = unit.turbineZSign * sz * 0.36;
    const compZ = -unit.turbineZSign * sz * 0.38;

    if (unit.kind === 'power_turbine') {
      // TRUE TURBINE-ONLY MECHANICAL POWER TURBINE + REAR FLYWHEEL GEAR DRIVE HOUSING
      const ptTurbineParts: THREE.BufferGeometry[] = [];
      const ptScroll = new THREE.TorusGeometry(sz * 0.54, sz * 0.24, 12, 22);
      ptScroll.translate(0, 0, turbZ);
      ptTurbineParts.push(ptScroll);
      const ptInletNeck = new THREE.CylinderGeometry(sz * 0.20, sz * 0.22, sz * 0.44, 10);
      ptInletNeck.translate(0, sz * 0.56, turbZ);
      ptTurbineParts.push(ptInletNeck);
      const ptMesh = new THREE.Mesh(safeMergeGeometries(ptTurbineParts), materials.turboTurbine);
      turboGroup.add(ptMesh);

      // Visible spinning exhaust turbine wheel (merged 1 draw call)
      const impellerGroup = new THREE.Group();
      impellerGroup.position.z = turbZ - sz * 0.22;
      const impParts: THREE.BufferGeometry[] = [];
      const hub = new THREE.CylinderGeometry(sz * 0.14, sz * 0.16, sz * 0.22, 10);
      hub.rotateX(Math.PI / 2);
      impParts.push(hub);
      for (let b = 0; b < 8; b++) {
        const ang = (b / 8) * Math.PI * 2;
        const blade = new THREE.BoxGeometry(sz * 0.24, sz * 0.032, sz * 0.14);
        blade.rotateY(0.38);
        blade.rotateZ(ang + 0.35);
        blade.translate(Math.cos(ang) * sz * 0.15, Math.sin(ang) * sz * 0.15, 0);
        impParts.push(blade);
      }
      impellerGroup.add(new THREE.Mesh(safeMergeGeometries(impParts), materials.exhaust));
      turboGroup.add(impellerGroup);
      turboImpellers.push(impellerGroup);

      // Cast-aluminum hydrodynamic coupling & gear-train housing connecting directly to rear flywheel!
      const gearParts: THREE.BufferGeometry[] = [];
      const coupling = new THREE.CylinderGeometry(sz * 0.30, sz * 0.32, sz * 0.52, 14);
      coupling.rotateX(Math.PI / 2);
      coupling.translate(0, 0, turbZ + sz * 0.42);
      gearParts.push(coupling);

      if (unit.gearDriveTargetM) {
        const targetLocal = new THREE.Vector3(...unit.gearDriveTargetM).sub(pos);
        const startLocal = new THREE.Vector3(0, 0, turbZ + sz * 0.48);
        const midLocal = startLocal.clone().lerp(targetLocal, 0.5);
        const driveSpan = createCurvedTubeGeo(
          [startLocal, midLocal, targetLocal.clone().multiplyScalar(0.72)],
          sz * 0.24,
          10,
          10,
        );
        gearParts.push(driveSpan);
      }
      turboGroup.add(new THREE.Mesh(safeMergeGeometries(gearParts), materials.head));

      powerTurbineInletPos = pos.clone().add(new THREE.Vector3(0, sz * 0.64, turbZ));
      turbineOutlets.push(pos.clone().add(new THREE.Vector3(0, 0, turbZ - sz * 0.32)));
    } else {
      // FULL TURBOCHARGER: Hot Turbine Scroll + CHRA (+ VGT actuator) + Aluminum Compressor + Billet Wheel
      const turbScrollParts: THREE.BufferGeometry[] = [];
      const turbScroll = new THREE.TorusGeometry(sz * 0.52, sz * 0.24, 12, 22);
      turbScroll.translate(0, 0, turbZ);
      turbScrollParts.push(turbScroll);
      const turbFlange = new THREE.BoxGeometry(sz * 0.42, sz * 0.36, sz * 0.16);
      turbFlange.translate(-Math.sign(pos.x || 1) * sz * 0.38, -sz * 0.44, turbZ);
      turbScrollParts.push(turbFlange);
      turboGroup.add(new THREE.Mesh(safeMergeGeometries(turbScrollParts), materials.turboTurbine));

      // CHRA center bearing housing (+ VGT electronic actuator on vgt_turbo)
      const chraParts: THREE.BufferGeometry[] = [];
      const chra = new THREE.CylinderGeometry(sz * 0.26, sz * 0.26, sz * 0.64, 14);
      chra.rotateX(Math.PI / 2);
      chraParts.push(chra);
      if (config.aspiration === 'vgt_turbo') {
        const act = new THREE.BoxGeometry(sz * 0.34, sz * 0.30, sz * 0.36);
        act.translate(0, sz * 0.42, 0);
        chraParts.push(act);
      }
      turboGroup.add(new THREE.Mesh(safeMergeGeometries(chraParts), materials.block));

      // Bright aluminum compressor scroll + bellmouth inlet shroud (merged 1 draw call)
      const compParts: THREE.BufferGeometry[] = [];
      const compScroll = new THREE.TorusGeometry(sz * 0.58, sz * 0.26, 12, 22);
      compScroll.translate(0, 0, compZ);
      compParts.push(compScroll);
      const inlet = new THREE.CylinderGeometry(sz * 0.34, sz * 0.38, sz * 0.32, 16, 1, true);
      inlet.rotateX(Math.PI / 2);
      inlet.translate(0, 0, compZ + (-unit.turbineZSign) * sz * 0.24);
      compParts.push(inlet);
      turboGroup.add(new THREE.Mesh(safeMergeGeometries(compParts), materials.turboCompressor));

      // Visible spinning 8-blade billet compressor impeller wheel (merged 1 draw call!)
      const impellerGroup = new THREE.Group();
      impellerGroup.position.z = compZ + (-unit.turbineZSign) * sz * 0.18;
      const impParts: THREE.BufferGeometry[] = [];
      const nut = new THREE.ConeGeometry(sz * 0.11, sz * 0.24, 10);
      nut.rotateX(Math.PI / 2);
      impParts.push(nut);
      for (let b = 0; b < 8; b++) {
        const ang = (b / 8) * Math.PI * 2;
        const blade = new THREE.BoxGeometry(sz * 0.28, sz * 0.034, sz * 0.14);
        blade.rotateY(0.4);
        blade.rotateZ(ang + 0.38);
        blade.translate(Math.cos(ang) * sz * 0.15, Math.sin(ang) * sz * 0.15, -sz * 0.04);
        impParts.push(blade);
      }
      impellerGroup.add(new THREE.Mesh(safeMergeGeometries(impParts), materials.valve));
      turboGroup.add(impellerGroup);
      turboImpellers.push(impellerGroup);

      // Braided stainless turbo oil feed line from main block oil gallery to CHRA top
      const galleryPoint = new THREE.Vector3(
        Math.sign(pos.x || 1) * Math.min(Math.abs(pos.x), m.crankcaseWidthM * 0.48),
        Math.max(0, R * 0.35),
        Math.max(-blockLengthM * 0.44, Math.min(blockLengthM * 0.44, pos.z)),
      );
      const chraTop = pos.clone().add(new THREE.Vector3(0, sz * 0.28, 0));
      const feedMid = galleryPoint
        .clone()
        .lerp(chraTop, 0.5)
        .add(new THREE.Vector3(Math.sign(pos.x || 1) * B * 0.18, B * 0.18, 0));
      oilFeedParts.push(createCurvedTubeGeo([galleryPoint, feedMid, chraTop], B * 0.032, 10, 6));

      // Exhaust feed up-pipe(s) from cylinder bank collector(s) -> turbine scroll inlet
      const turbineInlet = pos.clone().add(new THREE.Vector3(0, -sz * 0.40, turbZ));
      const matchingBanks =
        unit.exhaustSourceBank === 'both'
          ? bankEndpoints
          : bankEndpoints.filter((be) => be.bankIndex === unit.exhaustSourceBank);

      for (const be of matchingBanks) {
        const startPt =
          turboLayout.mountingStyle === 'v_valley' || turboLayout.mountingStyle === 'boxer_rear_low'
            ? be.exhRearWorld
            : be.exhMidWorld;
        const midPt = startPt.clone().lerp(turbineInlet, 0.5);
        if (turboLayout.mountingStyle === 'v_valley') {
          // Sweep smoothly behind the cylinder head up into the valley turbine
          midPt.z = Math.min(startPt.z, turbineInlet.z) - B * 0.32;
          midPt.y = Math.max(startPt.y, turbineInlet.y * 0.85);
        } else if (turboLayout.mountingStyle === 'boxer_rear_low') {
          midPt.y = Math.min(startPt.y, turbineInlet.y) - B * 0.25;
        }
        exhaustUpPipeParts.push(createCurvedTubeGeo([startPt, midPt, turbineInlet], B * 0.19, 14, 8));
      }

      const compOut = pos.clone().add(new THREE.Vector3(0, sz * 0.56, compZ));
      compressorOutlets.push(compOut);

      const turbOut = pos.clone().add(new THREE.Vector3(0, 0, turbZ + unit.turbineZSign * sz * 0.28));
      if (config.aspiration === 'compound_turbo' && unit.role === 'primary') {
        primaryTurbineOutletForCompound = turbOut;
      } else {
        turbineOutlets.push(turbOut);
      }
    }

    tagPart(turboGroup, 'turbo');
    root.add(turboGroup);
    registerExplodable(turboGroup, new THREE.Vector3(...unit.explodeOffsetM));
  }

  // Compound turbo exhaust transfer duct: primary turbine exit -> downstream power turbine inlet
  if (primaryTurbineOutletForCompound && powerTurbineInletPos) {
    const mid = primaryTurbineOutletForCompound
      .clone()
      .lerp(powerTurbineInletPos, 0.5)
      .add(new THREE.Vector3(B * 0.32, B * 0.12, -B * 0.22));
    exhaustUpPipeParts.push(
      createCurvedTubeGeo(
        [primaryTurbineOutletForCompound, mid, powerTurbineInletPos],
        B * 0.20,
        14,
        8,
      ),
    );
  }

  if (exhaustUpPipeParts.length > 0) {
    const upPipesMesh = new THREE.Mesh(safeMergeGeometries(exhaustUpPipeParts), materials.exhaust);
    tagPart(upPipesMesh, 'exhaust');
    root.add(upPipesMesh);
    registerExplodable(upPipesMesh, new THREE.Vector3(0, B * 0.5, -B * 0.85));
  }

  if (oilFeedParts.length > 0) {
    const oilFeedMesh = new THREE.Mesh(safeMergeGeometries(oilFeedParts), materials.valve);
    tagPart(oilFeedMesh, 'turbo');
    root.add(oilFeedMesh);
  }

  /* ==========================================================================
   * 6. REAR DOWNPIPE + DPF/SCR AFTERTREATMENT CANISTER (SCALED BY exhaustRestrictionFactor)
   * ========================================================================== */
  const downpipeGroup = new THREE.Group();
  const dpParts: THREE.BufferGeometry[] = [];
  const restScale = Math.max(0.7, Math.min(1.5, config.exhaustRestrictionFactor ?? 1.0));
  const canR = B * (0.42 + 0.30 * restScale);
  const canLen = B * (1.35 + 1.05 * restScale);
  const dpStartSources =
    turbineOutlets.length > 0 ? turbineOutlets : bankEndpoints.map((be) => be.exhRearWorld);

  const canX = isBoxer
    ? m.flywheelRadiusM + canR + B * 0.42
    : isSingleBank
      ? B * 1.65 + canR * 0.4
      : Math.max(B * 1.55, m.flywheelRadiusM + canR * 0.35);
  const canY = isBoxer ? -B * 0.55 : Math.max(B * 0.1, deckHeightM * 0.38);
  const canZ = m.flywheelZM - canLen * 0.62 - B * 0.55;
  const canInlet = new THREE.Vector3(canX, canY, canZ + canLen * 0.52);

  for (const src of dpStartSources) {
    const mid = src
      .clone()
      .lerp(canInlet, 0.5)
      .add(new THREE.Vector3(0, -B * 0.14, -B * 0.25));
    dpParts.push(createCurvedTubeGeo([src, mid, canInlet], B * 0.20, 14, 8));
  }

  // Tapered cylindrical DPF/SCR canister body + tailpipe stub
  const dpfBody = new THREE.CylinderGeometry(canR, canR, canLen, 18);
  dpfBody.rotateX(Math.PI / 2);
  dpfBody.translate(canX, canY, canZ);
  dpParts.push(dpfBody);

  const dpfInCone = new THREE.CylinderGeometry(B * 0.22, canR, B * 0.32, 16);
  dpfInCone.rotateX(Math.PI / 2);
  dpfInCone.translate(canX, canY, canZ + canLen * 0.5 + B * 0.16);
  dpParts.push(dpfInCone);

  const dpfOutCone = new THREE.CylinderGeometry(canR, B * 0.22, B * 0.32, 16);
  dpfOutCone.rotateX(Math.PI / 2);
  dpfOutCone.translate(canX, canY, canZ - canLen * 0.5 - B * 0.16);
  dpParts.push(dpfOutCone);

  const tailStub = new THREE.CylinderGeometry(B * 0.21, B * 0.21, B * 0.55, 12);
  tailStub.rotateX(Math.PI / 2);
  tailStub.translate(canX, canY, canZ - canLen * 0.5 - B * 0.56);
  dpParts.push(tailStub);

  const dpMesh = new THREE.Mesh(safeMergeGeometries(dpParts), materials.exhaust);
  downpipeGroup.add(dpMesh);
  tagPart(downpipeGroup, 'exhaust');
  root.add(downpipeGroup);
  registerExplodable(downpipeGroup, new THREE.Vector3(B * 0.8, -B * 0.3, -B * 1.9));

  /* ==========================================================================
   * 7. FRONT FINNED INTERCOOLER (InstancedMesh FINS) + CHARGE-AIR PIPING & SILICONE COUPLERS
   * ========================================================================== */
  const ic = turboLayout.intercooler;
  if (ic) {
    const icGroup = new THREE.Group();
    icGroup.position.set(...ic.positionM);

    const tankW = B * 0.36;
    const coreW = Math.max(B * 0.8, ic.widthM - tankW * 2);
    const icHousingParts: THREE.BufferGeometry[] = [];

    // Left & right cast-aluminum end tanks
    for (const s of [-1, 1]) {
      const tank = new THREE.BoxGeometry(tankW, ic.heightM, ic.depthM * 1.12);
      tank.translate(s * (coreW * 0.5 + tankW * 0.5), 0, 0);
      icHousingParts.push(tank);

      const neck = new THREE.CylinderGeometry(B * 0.19, B * 0.21, B * 0.36, 12);
      neck.rotateX(Math.PI / 2);
      neck.translate(s * (coreW * 0.5 + tankW * 0.5), ic.heightM * 0.26, -ic.depthM * 0.65);
      icHousingParts.push(neck);
    }
    // Top & bottom core rails
    for (const sy of [-1, 1]) {
      const rail = new THREE.BoxGeometry(coreW, B * 0.08, ic.depthM);
      rail.translate(0, sy * (ic.heightM * 0.5 - B * 0.04), 0);
      icHousingParts.push(rail);
    }
    icGroup.add(new THREE.Mesh(safeMergeGeometries(icHousingParts), materials.intake));

    // Instanced louvred aluminum cooling fins (1 draw call for entire core!)
    const finH = (ic.heightM - B * 0.20) / Math.max(6, ic.finCount * 2.1);
    const finGeo = new THREE.BoxGeometry(coreW * 0.98, Math.max(0.004, finH), ic.depthM * 0.94);
    const finsInst = new THREE.InstancedMesh(finGeo, materials.turboCompressor, ic.finCount);
    for (let i = 0; i < ic.finCount; i++) {
      const fy =
        -(ic.heightM * 0.5 - B * 0.14) +
        ((ic.heightM - B * 0.28) * i) / Math.max(1, ic.finCount - 1);
      _scratchMatrix.makeTranslation(0, fy, 0);
      finsInst.setMatrixAt(i, _scratchMatrix);
    }
    finsInst.instanceMatrix.needsUpdate = true;
    icGroup.add(finsInst);

    tagPart(icGroup, 'intercooler');
    root.add(icGroup);
    registerExplodable(icGroup, new THREE.Vector3(...ic.explodeOffsetM));

    // Metallic charge-air piping: Compressor outlet(s) -> Hot Tank (+X) & Cold Tank (-X) -> Intake Plenum(s)
    const hotTankNeckWorld = new THREE.Vector3(
      ic.positionM[0] + (coreW * 0.5 + tankW * 0.5),
      ic.positionM[1] + ic.heightM * 0.26,
      ic.positionM[2] - ic.depthM * 0.72,
    );
    const coldTankNeckWorld = new THREE.Vector3(
      ic.positionM[0] - (coreW * 0.5 + tankW * 0.5),
      ic.positionM[1] + ic.heightM * 0.26,
      ic.positionM[2] - ic.depthM * 0.72,
    );

    const addSiliconeCoupler = (pt: THREE.Vector3, dir: THREE.Vector3) => {
      const c = new THREE.CylinderGeometry(B * 0.215, B * 0.215, B * 0.24, 12);
      const q = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        dir.clone().normalize(),
      );
      c.applyQuaternion(q);
      c.translate(pt.x, pt.y, pt.z);
      siliconeParts.push(c);
    };

    for (const compOut of compressorOutlets) {
      if (compOut.x < -B * 0.2) {
        // Left-bank compressor (V/Boxer twin-turbo): sweep cleanly forward along -X outside head,
        // then curve ahead of the front damper pulley into the intercooler hot end-tank
        const frontOuter = new THREE.Vector3(
          compOut.x * 0.92,
          Math.max(compOut.y, ic.positionM[1] + ic.heightM * 0.18),
          Math.max(m.pulleyZM + B * 0.24, ic.positionM[2] - ic.depthM * 1.15),
        );
        const frontCross = new THREE.Vector3(
          0,
          ic.positionM[1] + ic.heightM * 0.34,
          ic.positionM[2] - ic.depthM * 0.92,
        );
        chargePipeParts.push(
          createCurvedTubeGeo([compOut, frontOuter, frontCross, hotTankNeckWorld], B * 0.175, 20, 8),
        );
      } else {
        const mid = new THREE.Vector3(
          Math.max(compOut.x, hotTankNeckWorld.x) + B * 0.18,
          (compOut.y + hotTankNeckWorld.y) * 0.5 + B * 0.15,
          (compOut.z + hotTankNeckWorld.z) * 0.5 + B * 0.2,
        );
        chargePipeParts.push(
          createCurvedTubeGeo([compOut, mid, hotTankNeckWorld], B * 0.175, 16, 8),
        );
      }
      addSiliconeCoupler(hotTankNeckWorld, new THREE.Vector3(0, 0, -1));
    }

    for (const be of bankEndpoints) {
      const target = be.intFrontWorld;
      const mid = new THREE.Vector3(
        Math.min(target.x, coldTankNeckWorld.x) - B * 0.12,
        Math.max(target.y, coldTankNeckWorld.y) + B * 0.14,
        (target.z + coldTankNeckWorld.z) * 0.5,
      );
      chargePipeParts.push(createCurvedTubeGeo([coldTankNeckWorld, mid, target], B * 0.175, 16, 8));
      addSiliconeCoupler(target, target.clone().sub(mid));
    }
    addSiliconeCoupler(coldTankNeckWorld, new THREE.Vector3(0, 0, -1));
  } else if (compressorOutlets.length > 0 && bankEndpoints.length > 0) {
    // Non-intercooled turbo: direct curved charge crossover from compressor(s) to intake plenum(s)
    for (let i = 0; i < compressorOutlets.length; i++) {
      const compOut = compressorOutlets[i]!;
      const target = bankEndpoints[Math.min(i, bankEndpoints.length - 1)]!.intFrontWorld;
      const mid = compOut
        .clone()
        .lerp(target, 0.5)
        .add(new THREE.Vector3(0, B * 0.55, B * 0.25));
      chargePipeParts.push(createCurvedTubeGeo([compOut, mid, target], B * 0.17, 14, 8));
    }
  }

  if (chargePipeParts.length > 0) {
    const chargeMesh = new THREE.Mesh(safeMergeGeometries(chargePipeParts), materials.intake);
    tagPart(chargeMesh, 'intercooler');
    root.add(chargeMesh);
    registerExplodable(chargeMesh, new THREE.Vector3(0, B * 0.65, B * 1.25));
  }
  if (siliconeParts.length > 0) {
    const silMesh = new THREE.Mesh(safeMergeGeometries(siliconeParts), materials.silicone);
    tagPart(silMesh, 'intercooler');
    root.add(silMesh);
    registerExplodable(silMesh, new THREE.Vector3(0, B * 0.65, B * 1.25));
  }

  /* ==========================================================================
   * 8. POOLED NON-SHADOW COMBUSTION POINT LIGHTS & EXACT Box3 FRAMING + CONTACT SHADOW
   * ========================================================================== */
  const combustionLights = [
    new THREE.PointLight(0xff8a1a, 0, B * 4.8, 2),
    new THREE.PointLight(0xff8a1a, 0, B * 4.8, 2),
  ];
  for (const light of combustionLights) {
    light.castShadow = false;
    root.add(light);
  }

  // Exact Box3 bounding sphere framing across I3–V12 & Boxer (before contact shadow plane)
  root.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(root);
  const bCenter = bbox.getCenter(new THREE.Vector3());
  const bSphere = bbox.getBoundingSphere(new THREE.Sphere());
  const boundingRadiusM = Math.max(0.45, bSphere.radius * 0.94);
  const centerY = bCenter.y;
  const oilPanBottomY = Number.isFinite(bbox.min.y) ? bbox.min.y : m.oilPanBottomYM;
  const zBoundsM = {
    min: -blockLengthM * 0.56,
    max: blockLengthM * 0.56,
  };

  // Soft radial contact shadow decal right underneath oil pan
  if (shadowTex) {
    const shadowW = Math.max(crankcaseW * 2.1, (bbox.max.x - bbox.min.x) * 1.15);
    const shadowL = Math.max(blockLengthM * 1.45, (bbox.max.z - bbox.min.z) * 1.12);
    const shadowGeo = new THREE.PlaneGeometry(shadowW, shadowL);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.set(0, oilPanBottomY - 0.006, 0);
    shadowMesh.raycast = noopRaycast;
    root.add(shadowMesh);
  }

  return {
    root,
    crankGroup,
    camshafts,
    turboImpellers,
    cylinderRigs,
    explodables,
    combustionLights,
    textures,
    materials,
    baseColors,
    boundingRadiusM,
    centerY,
    oilPanBottomY,
    zBoundsM,
  };
}

function setRgb(target: THREE.Color, rgb: RgbColor): void {
  target.setRGB(rgb.r, rgb.g, rgb.b);
}

/**
 * Updates crankshaft rotation, every piston/ring/wrist-pin/conrod/valve/helical-spring position,
 * combustion flashes + pooled PointLights, spinning turbocharger wheels, live EGT blackbody glow,
 * exploded offsets, local clipping plane, and cutaway/thermal/wear shading in real time.
 */
export function applyVisualFrameToEngine3D(
  built: BuiltEngine3D,
  frame: EngineVisualFrame,
  viewMode: EngineViewMode3D,
  explodeFactor: number,
  dtS: number,
  wearState?: ComponentWearState,
  clipPlane?: THREE.Plane,
): void {
  const thetaRad = (frame.crankAngle720Deg * Math.PI) / 180;
  built.crankGroup.rotation.z = -thetaRad;

  const camRad = (frame.camAngleDeg * Math.PI) / 180;
  for (const cam of built.camshafts) {
    cam.rotation.z = -camRad;
  }

  // Spin turbocharger compressor & compound power-turbine wheels proportionally
  const turboStep = Math.min(0.45, frame.turboAngularVelRadS * 0.004 * dtS);
  for (const imp of built.turboImpellers) {
    imp.rotation.z -= turboStep;
  }

  const exp = viewMode === 'exploded' ? Math.max(0, Math.min(1, explodeFactor)) : 0;
  const showFlash = viewMode === 'cutaway' || viewMode === 'exploded';
  const [fr, fg, fb] = frame.combustionFlameRgb;

  // Track top 2 flashing cylinders for pooled non-shadow PointLight illumination
  let top1Flash = 0;
  let top1RigIdx = -1;
  let top2Flash = 0;
  let top2RigIdx = -1;

  // Track which InstancedMeshes need GPU matrix upload once after the cylinder loop
  const dirtyInstanced = new Set<THREE.InstancedMesh>();

  for (let i = 0; i < built.cylinderRigs.length; i++) {
    const rig = built.cylinderRigs[i]!;
    const st = frame.cylinders[i];
    if (!st) continue;

    // Kinematic piston + exploded staging offset
    const pistonY = st.wristPinRadiusM + rig.pistonExplodeOffset.y * exp;
    rig.pistonGroup.position.y = pistonY;

    // Sync instanced piston rings & wrist pin to piston Y
    _scratchMatrix.makeTranslation(0, pistonY, rig.pistonInstances.z);
    rig.pistonInstances.ringsMesh.setMatrixAt(rig.pistonInstances.instanceIndex, _scratchMatrix);
    rig.pistonInstances.pinMesh.setMatrixAt(rig.pistonInstances.instanceIndex, _scratchMatrix);
    dirtyInstanced.add(rig.pistonInstances.ringsMesh);
    dirtyInstanced.add(rig.pistonInstances.pinMesh);

    // Mechanically locked connecting rod using pure visualModel `conRodAngleRad` + exploded offset
    rig.conRodGroup.position.x = st.crankPinLocalXM + rig.conRodExplodeOffset.x * exp;
    rig.conRodGroup.position.y = st.crankPinLocalYM + rig.conRodExplodeOffset.y * exp;
    rig.conRodGroup.rotation.z = st.conRodAngleRad;

    // Fuel-colored combustion flash volume
    rig.combustionFlashMat.color.setRGB(fr, fg, fb);
    rig.combustionFlashMat.opacity = showFlash ? st.combustionFlash * 0.78 : 0;
    if (showFlash && st.combustionFlash > 0.02) {
      if (st.combustionFlash > top1Flash) {
        top2Flash = top1Flash;
        top2RigIdx = top1RigIdx;
        top1Flash = st.combustionFlash;
        top1RigIdx = i;
      } else if (st.combustionFlash > top2Flash) {
        top2Flash = st.combustionFlash;
        top2RigIdx = i;
      }
    }

    // Update instanced poppet valves + dynamically compressing helical valve springs (1 - 0.32 * lift)
    const inLiftY = rig.valveBaseY - st.intakeValveLiftFrac * rig.maxValveLiftM;
    const inSpringScaleY = 1 - 0.32 * st.intakeValveLiftFrac;
    for (const slot of rig.intakeValves) {
      _scratchPos.set(slot.x, inLiftY, slot.z);
      _scratchScale.set(1, 1, 1);
      _scratchMatrix.compose(_scratchPos, _scratchQuat, _scratchScale);
      slot.valveMesh.setMatrixAt(slot.instanceIndex, _scratchMatrix);

      _scratchPos.set(slot.x, slot.springSeatY, slot.z);
      _scratchScale.set(1, inSpringScaleY, 1);
      _scratchMatrix.compose(_scratchPos, _scratchQuat, _scratchScale);
      slot.springMesh.setMatrixAt(slot.instanceIndex, _scratchMatrix);

      dirtyInstanced.add(slot.valveMesh);
      dirtyInstanced.add(slot.springMesh);
    }

    const exLiftY = rig.valveBaseY - st.exhaustValveLiftFrac * rig.maxValveLiftM;
    const exSpringScaleY = 1 - 0.32 * st.exhaustValveLiftFrac;
    for (const slot of rig.exhaustValves) {
      _scratchPos.set(slot.x, exLiftY, slot.z);
      _scratchScale.set(1, 1, 1);
      _scratchMatrix.compose(_scratchPos, _scratchQuat, _scratchScale);
      slot.valveMesh.setMatrixAt(slot.instanceIndex, _scratchMatrix);

      _scratchPos.set(slot.x, slot.springSeatY, slot.z);
      _scratchScale.set(1, exSpringScaleY, 1);
      _scratchMatrix.compose(_scratchPos, _scratchQuat, _scratchScale);
      slot.springMesh.setMatrixAt(slot.instanceIndex, _scratchMatrix);

      dirtyInstanced.add(slot.valveMesh);
      dirtyInstanced.add(slot.springMesh);
    }
  }

  dirtyInstanced.forEach((im) => {
    im.instanceMatrix.needsUpdate = true;
  });

  // Modulate pooled non-shadow combustion PointLights inside top 2 active firing chambers
  const lightTargets: Array<[number, number]> = [
    [top1RigIdx, top1Flash],
    [top2RigIdx, top2Flash],
  ];
  for (let li = 0; li < built.combustionLights.length; li++) {
    const light = built.combustionLights[li]!;
    const pair = lightTargets[li];
    if (pair && pair[0] >= 0 && pair[1] > 0.02) {
      const rig = built.cylinderRigs[pair[0]]!;
      const cosT = Math.cos(rig.layout.bankTiltRad);
      const sinT = Math.sin(rig.layout.bankTiltRad);
      const ly = rig.chamberLocalY;
      light.position.set(ly * sinT, ly * cosT, rig.layout.zPosM);
      light.color.setRGB(fr, fg, fb);
      light.intensity = pair[1] * 2.1;
    } else {
      light.intensity = 0;
    }
  }

  // Static exploded view displacement (kinematic pistons/conrods already staged above)
  for (const node of built.explodables) {
    if (node.isKinematic) continue;
    node.object.position
      .copy(node.basePos)
      .addScaledVector(node.explodeOffset, exp);
  }

  // Cutaway / Wear / High-Explode transparency & WebGL needsUpdate + depthWrite sync
  const isCutaway = viewMode === 'cutaway';
  const isWear = viewMode === 'wear';
  const isExploded = viewMode === 'exploded';
  const isClippedCutaway = isCutaway && Boolean(clipPlane);

  // Blend block jacket down to 0.22 opacity at high explodeFactor so crank/pistons/rods stay unobstructed
  const blockExplodeFade = isExploded && exp > 0.2 ? Math.min(1, (exp - 0.2) / 0.65) : 0;
  const blockTargetTrans = isCutaway || isWear || blockExplodeFade > 0.01;
  const blockTargetOpacity = isCutaway
    ? isClippedCutaway
      ? 0.42
      : 0.16
    : isWear
      ? 0.30
      : 1 - 0.78 * blockExplodeFade;

  if (built.materials.block.transparent !== blockTargetTrans) {
    built.materials.block.transparent = blockTargetTrans;
    built.materials.block.depthWrite = !blockTargetTrans;
    built.materials.block.needsUpdate = true;
  }
  built.materials.block.opacity = blockTargetOpacity;

  const shellMats = [
    built.materials.head,
    built.materials.valveCover,
    built.materials.oilPan,
  ];
  for (const mat of shellMats) {
    const targetTrans = isCutaway || isWear;
    if (mat.transparent !== targetTrans) {
      mat.transparent = targetTrans;
      mat.depthWrite = !targetTrans;
      mat.needsUpdate = true;
    }
    mat.opacity = isCutaway ? (isClippedCutaway ? 0.48 : 0.16) : isWear ? 0.30 : 1.0;
  }

  // Fix WebGL liner transparency bug: always sync depthWrite & needsUpdate on toggle!
  const linerTargetTrans = isCutaway || isWear || blockExplodeFade > 0.25;
  if (built.materials.liner.transparent !== linerTargetTrans) {
    built.materials.liner.transparent = linerTargetTrans;
    built.materials.liner.depthWrite = !linerTargetTrans;
    built.materials.liner.needsUpdate = true;
  }
  built.materials.liner.opacity = isCutaway
    ? isClippedCutaway
      ? 0.55
      : 0.34
    : isWear
      ? 0.45
      : 1 - 0.60 * blockExplodeFade;

  // Apply or clear optional hardware Z-clipping plane across exterior shell materials
  const clipTargetMats = [
    built.materials.block,
    built.materials.head,
    built.materials.valveCover,
    built.materials.oilPan,
    built.materials.liner,
    built.materials.intake,
    built.materials.exhaust,
  ];
  for (const mat of clipTargetMats) {
    const wantsClip = isClippedCutaway && clipPlane !== undefined;
    const hasClip = (mat.clippingPlanes?.length ?? 0) > 0;
    if (wantsClip && clipPlane) {
      if (!hasClip || mat.clippingPlanes![0] !== clipPlane) {
        mat.clippingPlanes = [clipPlane];
        mat.needsUpdate = true;
      }
    } else if (hasClip) {
      mat.clippingPlanes = [];
      mat.needsUpdate = true;
    }
  }

  // Reset all emissives first so switching modes never leaves stale glow
  built.materials.exhaust.emissive.setHex(0x000000);
  built.materials.turboTurbine.emissive.setHex(0x000000);
  built.materials.turboCompressor.emissive.setHex(0x000000);
  built.materials.piston.emissive.setHex(0x000000);
  built.materials.crank.emissive.setHex(0x000000);
  built.materials.conRod.emissive.setHex(0x000000);
  built.materials.head.emissive.setHex(0x000000);
  built.materials.valve.emissive.setHex(0x000000);

  // Thermal 8-node false-color vs Wear map vs realistic PBR metallic finishes + live EGT blackbody glow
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

    built.materials.exhaust.emissive.setRGB(
      tc.exhaustSystem.r * 0.45,
      tc.exhaustSystem.g * 0.2,
      0,
    );
    built.materials.turboTurbine.emissive.setRGB(
      tc.turboHousing.r * 0.4,
      tc.turboHousing.g * 0.16,
      0,
    );
    built.materials.piston.emissive.setRGB(tc.piston.r * 0.22, tc.piston.g * 0.12, 0);
  } else if (isWear) {
    const wc = computeWearColorMap(wearState);
    setRgb(built.materials.crank.color, wc.bearings);
    setRgb(built.materials.conRod.color, wc.bearings);
    setRgb(built.materials.oilPan.color, wc.bearings);
    setRgb(built.materials.piston.color, wc.pistons);
    setRgb(built.materials.liner.color, wc.pistons);
    setRgb(built.materials.head.color, wc.headGasket);
    setRgb(built.materials.block.color, wc.headGasket);
    setRgb(built.materials.turboTurbine.color, wc.turbo);
    setRgb(built.materials.turboCompressor.color, wc.turbo);
    setRgb(built.materials.valve.color, wc.valvetrain);
    setRgb(built.materials.valveCover.color, wc.valvetrain);
    built.materials.intake.color.copy(built.baseColors.intake);
    built.materials.exhaust.color.copy(built.baseColors.exhaust);

    const glowScale = (r: number) => (r >= 0.45 ? Math.min(0.45, (r - 0.35) * 0.65) : 0.08);
    const bGlow = glowScale(wearState?.bearingFatigueRatio ?? 0);
    const pGlow = glowScale(wearState?.pistonThermalFatigueRatio ?? 0);
    const hGlow = glowScale(wearState?.headGasketStressRatio ?? 0);
    const tGlow = glowScale(wearState?.turboOverspeedDamageRatio ?? 0);
    const vGlow = glowScale(wearState?.valvetrainOverspeedRatio ?? 0);
    built.materials.crank.emissive.setRGB(
      wc.bearings.r * bGlow,
      wc.bearings.g * bGlow,
      wc.bearings.b * bGlow,
    );
    built.materials.conRod.emissive.setRGB(
      wc.bearings.r * bGlow,
      wc.bearings.g * bGlow,
      wc.bearings.b * bGlow,
    );
    built.materials.piston.emissive.setRGB(
      wc.pistons.r * pGlow,
      wc.pistons.g * pGlow,
      wc.pistons.b * pGlow,
    );
    built.materials.head.emissive.setRGB(
      wc.headGasket.r * hGlow,
      wc.headGasket.g * hGlow,
      wc.headGasket.b * hGlow,
    );
    built.materials.turboTurbine.emissive.setRGB(
      wc.turbo.r * tGlow,
      wc.turbo.g * tGlow,
      wc.turbo.b * tGlow,
    );
    built.materials.turboCompressor.emissive.setRGB(
      wc.turbo.r * tGlow,
      wc.turbo.g * tGlow,
      wc.turbo.b * tGlow,
    );
    built.materials.valve.emissive.setRGB(
      wc.valvetrain.r * vGlow,
      wc.valvetrain.g * vGlow,
      wc.valvetrain.b * vGlow,
    );
  } else {
    // Assembled, Cutaway, Exploded: realistic metallic PBR + live physical EGT blackbody incandescence!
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

    const [er, eg, eb] = frame.exhaustGlowRgb;
    built.materials.exhaust.emissive.setRGB(er, eg, eb);
    const [tr, tg, tb] = frame.turboGlowRgb;
    built.materials.turboTurbine.emissive.setRGB(tr, tg, tb);
  }
}

/** Counts total WebGL draw calls (1 per Mesh / InstancedMesh) in a built engine scene. */
export function countEngine3DDrawCalls(built: BuiltEngine3D): number {
  let count = 0;
  built.root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      count += 1;
    }
  });
  return count;
}

/** Disposes every GPU geometry, instanced buffer, material, and procedural texture cleanly. */
export function disposeBuiltEngine3D(built: BuiltEngine3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  built.root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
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
  built.textures.forEach((t) => t.dispose());
}
