import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EngineCrossSectionCanvas } from '../../components/EngineCrossSectionCanvas';
import { computeGeometry } from '../../sim/design/geometry';
import { evaluateOperatingPoint } from '../../sim/thermodynamics/cycleModel';
import {
  computeCylinderLayouts,
  evaluateEngineVisualFrame,
  type CylinderLayout3D,
} from '../../sim/visual/visualModel';
import type {
  ComponentWearState,
  EngineConfig,
  OperatingPointResult,
  ThermalNodesState,
} from '../../sim/types';
import {
  detectGraphicsCapabilities,
  type GraphicsCapabilities,
} from '../graphicsCapabilities';
import {
  applyVisualFrameToEngine3D,
  buildProceduralEngine3D,
  disposeBuiltEngine3D,
  type BuiltEngine3D,
  type EnginePartId3D,
  type EngineViewMode3D,
} from './engineBuilder';

export type CameraPreset3D = 'iso' | 'front' | 'side' | 'top' | 'closeup';
export type { EnginePartId3D };
export { detectGraphicsCapabilities, type GraphicsCapabilities };

export interface EngineScene3DProps {
  config: EngineConfig;
  rpm: number;
  throttle?: number;
  operatingPoint?: OperatingPointResult;
  thermalNodes?: ThermalNodesState;
  wearState?: ComponentWearState;
  viewMode: EngineViewMode3D;
  explodeFactor?: number;
  /** Cutaway longitudinal Z-slice ratio in [0..1] (1 = unclipped full engine). */
  clipZRatio?: number;
  cameraPreset?: CameraPreset3D;
  cameraPresetTrigger?: number;
  slowMotionFactor?: number;
  heightPx?: number;
  /** Called on crisp tap (<8px travel) on an engine subsystem mesh or empty canvas (null). */
  onInspectPart?: (partId: EnginePartId3D | null) => void;
}

interface CameraTransitionState {
  active: boolean;
  elapsedS: number;
  durationS: number;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
}

const CAMERA_DAMP_K = 6.5;
const CAMERA_DAMP_NORM = 1 - (1 + CAMERA_DAMP_K) * Math.exp(-CAMERA_DAMP_K);

function criticallyDampedAlpha(u: number): number {
  const clamped = Math.max(0, Math.min(1, u));
  if (clamped >= 1) return 1;
  return (1 - (1 + CAMERA_DAMP_K * clamped) * Math.exp(-CAMERA_DAMP_K * clamped)) / CAMERA_DAMP_NORM;
}

function getCameraCoords(
  preset: CameraPreset3D,
  radius: number,
  centerY: number,
): [number, number, number] {
  const d = radius * 2.45;
  switch (preset) {
    case 'front':
      return [0, centerY + d * 0.14, d * 1.08];
    case 'side':
      return [d * 1.18, centerY + d * 0.12, 0];
    case 'top':
      return [0, centerY + d * 1.38, 0.01];
    case 'closeup':
      return [d * 0.56, centerY + d * 0.28, d * 0.48];
    case 'iso':
    default:
      return [d * 0.88, centerY + d * 0.46, d * 0.88];
  }
}

function resolvePartIdFromObject(obj: THREE.Object3D | null): EnginePartId3D | null {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    const pid = curr.userData?.partId as EnginePartId3D | undefined;
    if (pid) return pid;
    curr = curr.parent;
  }
  return null;
}

export const EngineScene3D: React.FC<EngineScene3DProps> = ({
  config,
  rpm,
  throttle = 0.65,
  operatingPoint,
  thermalNodes,
  wearState,
  viewMode,
  explodeFactor = 0.72,
  clipZRatio = 1,
  cameraPreset = 'iso',
  cameraPresetTrigger = 0,
  slowMotionFactor = 0.075,
  heightPx = 420,
  onInspectPart,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(false);

  const geometry = useMemo(() => computeGeometry(config), [config]);
  const effectiveOp = useMemo(
    () =>
      operatingPoint ??
      evaluateOperatingPoint(config, rpm, throttle, undefined, geometry),
    [operatingPoint, config, rpm, throttle, geometry],
  );

  // Structural fingerprint — only rebuild 3D meshes & cached layouts when physical structure changes
  const structureKey = [
    config.layout,
    config.cylinders,
    config.bankAngleDeg,
    config.boreM.toFixed(4),
    config.strokeM.toFixed(4),
    config.conRodLengthM.toFixed(4),
    config.compressionRatio.toFixed(2),
    config.blockMaterial,
    config.headMaterial,
    config.pistonMaterial,
    config.valvesPerCylinder,
    config.fuelType,
    config.aspiration,
    (config.turboSizeFactor ?? 1).toFixed(2),
    config.intercoolerEfficiency.toFixed(2),
    config.exhaustRestrictionFactor.toFixed(2),
  ].join('|');

  // Cache static CylinderLayout3D[] per structureKey to eliminate 60-120 Hz per-frame allocations
  const cachedLayouts = useMemo<CylinderLayout3D[]>(
    () => computeCylinderLayouts(config, geometry),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structureKey],
  );

  // Live mutable refs so 60-120 Hz animation loop never triggers React re-renders or WebGL rebuilds
  const liveRef = useRef({
    config,
    geometry,
    cachedLayouts,
    op: effectiveOp,
    thermalNodes,
    wearState,
    viewMode,
    explodeFactor,
    clipZRatio,
    slowMotionFactor,
    onInspectPart,
    crankAngle720: 28,
    needsImmediateRender: true,
  });
  if (
    liveRef.current.viewMode !== viewMode ||
    liveRef.current.explodeFactor !== explodeFactor ||
    liveRef.current.clipZRatio !== clipZRatio ||
    liveRef.current.config !== config ||
    liveRef.current.wearState !== wearState
  ) {
    liveRef.current.needsImmediateRender = true;
  }
  liveRef.current.config = config;
  liveRef.current.geometry = geometry;
  liveRef.current.cachedLayouts = cachedLayouts;
  liveRef.current.op = effectiveOp;
  liveRef.current.thermalNodes = thermalNodes;
  liveRef.current.wearState = wearState;
  liveRef.current.viewMode = viewMode;
  liveRef.current.explodeFactor = explodeFactor;
  liveRef.current.clipZRatio = clipZRatio;
  liveRef.current.slowMotionFactor = slowMotionFactor;
  liveRef.current.onInspectPart = onInspectPart;

  const sceneRefs = useRef<{
    scene: THREE.Scene | null;
    renderer: THREE.WebGLRenderer | null;
    camera: THREE.PerspectiveCamera | null;
    controls: OrbitControls | null;
    built: BuiltEngine3D | null;
    clipPlane: THREE.Plane;
    hasFramedInitial: boolean;
  }>({
    scene: null,
    renderer: null,
    camera: null,
    controls: null,
    built: null,
    clipPlane: new THREE.Plane(new THREE.Vector3(0, 0, -1), 10),
    hasFramedInitial: false,
  });

  const cameraTransitionRef = useRef<CameraTransitionState>({
    active: false,
    elapsedS: 0,
    durationS: 0.38,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    startTarget: new THREE.Vector3(),
    endTarget: new THREE.Vector3(),
  });

  // Initialize Three.js WebGL 2 renderer, OLED studio lighting, tap raycaster & OrbitControls once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const { isSoftwareRenderer } = detectGraphicsCapabilities();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareRenderer,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    renderer.setPixelRatio(
      isSoftwareRenderer ? 1 : Math.min(2, window.devicePixelRatio || 1),
    );
    renderer.setClearColor(0x07090c, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.localClippingEnabled = false;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D Engine Viewport');

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07090c);

    // Metallic studio reflections via procedural RoomEnvironment (zero external HDRI files!)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    // Precision OLED 3-point lighting
    const keyLight = new THREE.DirectionalLight(0xfff4e0, 2.2);
    keyLight.position.set(2.4, 3.2, 2.6);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x7dd3fc, 1.1);
    fillLight.position.set(-2.6, 1.5, -1.8);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xf59e0b, 0.85);
    rimLight.position.set(0.5, -1.8, -2.5);
    scene.add(rimLight);

    // Subtle test-cell grid floor
    const grid = new THREE.GridHelper(3.6, 24, 0x334155, 0x16202e);
    grid.position.y = -0.46;
    scene.add(grid);

    const width = container.clientWidth || 640;
    const height = container.clientHeight || heightPx;
    renderer.setSize(width, height, false);

    const camera = new THREE.PerspectiveCamera(40, width / Math.max(1, height), 0.02, 40);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.42;
    controls.maxDistance = 7.2;

    // Immediately yield smooth camera preset transition to any user touch/drag/pinch input
    const handleControlsStart = () => {
      cameraTransitionRef.current.active = false;
    };
    controls.addEventListener('start', handleControlsStart);

    // Tap-only Raycaster (zero continuous raycasting; triggers only on pointerup with < 8px travel)
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let pointerDownInfo: { x: number; y: number; pointerId: number } | null = null;

    const handlePointerDown = (ev: PointerEvent) => {
      if (!ev.isPrimary) return;
      pointerDownInfo = { x: ev.clientX, y: ev.clientY, pointerId: ev.pointerId };
    };

    const handlePointerUp = (ev: PointerEvent) => {
      if (!pointerDownInfo || ev.pointerId !== pointerDownInfo.pointerId) return;
      const distPx = Math.hypot(ev.clientX - pointerDownInfo.x, ev.clientY - pointerDownInfo.y);
      pointerDownInfo = null;
      if (distPx >= 8) return;

      const cb = liveRef.current.onInspectPart;
      const built = sceneRefs.current.built;
      if (!cb || !built) return;

      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(built.root.children, true);

      const isCutaway = liveRef.current.viewMode === 'cutaway';
      const isClipping = isCutaway && liveRef.current.clipZRatio < 0.99;
      const clipPlane = sceneRefs.current.clipPlane;

      let fallbackPart: EnginePartId3D | null = null;
      let solidPart: EnginePartId3D | null = null;

      for (const hit of hits) {
        if (!hit.object.visible) continue;
        const mesh = hit.object as THREE.Mesh;
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;

        // Skip geometry fragments discarded by the active local Z-clipping plane
        if (
          isClipping &&
          mat &&
          Array.isArray(mat.clippingPlanes) &&
          mat.clippingPlanes.length > 0 &&
          clipPlane.distanceToPoint(hit.point) < -1e-4
        ) {
          continue;
        }

        const pid = resolvePartIdFromObject(hit.object);
        if (!pid) continue;

        const isGhostShell = Boolean(mat && mat.transparent && mat.opacity < 0.25);
        if (!fallbackPart) fallbackPart = pid;
        if (!isCutaway || !isGhostShell) {
          solidPart = pid;
          break;
        }
      }

      cb(solidPart ?? fallbackPart ?? null);
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    sceneRefs.current = {
      scene,
      renderer,
      camera,
      controls,
      built: null,
      clipPlane: sceneRefs.current.clipPlane,
      hasFramedInitial: false,
    };

    // ResizeObserver keeps aspect ratio sharp across iPad split-view / rotation
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(120, Math.round(entry.contentRect.width));
      const h = Math.max(120, Math.round(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      liveRef.current.needsImmediateRender = true;
    });
    ro.observe(container);

    let rafId = 0;
    let lastNow = performance.now();
    let lastRenderMs = 0;
    const minRenderIntervalMs = isSoftwareRenderer ? 110 : 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);

      if (document.hidden) {
        lastNow = now;
        return;
      }

      const st = liveRef.current;
      const tr = cameraTransitionRef.current;
      if (
        minRenderIntervalMs > 0 &&
        !st.needsImmediateRender &&
        !tr.active &&
        lastRenderMs > 0 &&
        now - lastRenderMs < minRenderIntervalMs
      ) {
        return;
      }

      const dt = Math.min(0.08, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;
      lastRenderMs = now;
      st.needsImmediateRender = false;

      // Advance critically-damped camera preset transition (~380 ms)
      if (tr.active) {
        tr.elapsedS += dt;
        const alpha = criticallyDampedAlpha(tr.elapsedS / Math.max(0.05, tr.durationS));
        camera.position.lerpVectors(tr.startPos, tr.endPos, alpha);
        controls.target.lerpVectors(tr.startTarget, tr.endTarget, alpha);
        if (tr.elapsedS >= tr.durationS) {
          camera.position.copy(tr.endPos);
          controls.target.copy(tr.endTarget);
          tr.active = false;
        }
      }

      const degPerSec = (st.op.rpm / 60) * 360 * st.slowMotionFactor;
      st.crankAngle720 = (st.crankAngle720 + degPerSec * dt) % 720;

      const built = sceneRefs.current.built;
      if (built) {
        // Hardware Z-clipping plane active only in Cutaway mode when clipZRatio < 0.99
        const isClipping = st.viewMode === 'cutaway' && st.clipZRatio < 0.99;
        if (renderer.localClippingEnabled !== isClipping) {
          renderer.localClippingEnabled = isClipping;
        }
        let activeClipPlane: THREE.Plane | undefined;
        if (isClipping) {
          const clampedRatio = Math.max(0.02, Math.min(0.99, st.clipZRatio));
          const clipZ =
            built.zBoundsM.min + (built.zBoundsM.max - built.zBoundsM.min) * clampedRatio;
          sceneRefs.current.clipPlane.constant = clipZ;
          activeClipPlane = sceneRefs.current.clipPlane;
        }

        const frame = evaluateEngineVisualFrame(
          st.config,
          st.geometry,
          st.crankAngle720,
          st.op,
          st.thermalNodes,
          st.cachedLayouts,
        );
        applyVisualFrameToEngine3D(
          built,
          frame,
          st.viewMode,
          st.explodeFactor,
          dt,
          st.wearState,
          activeClipPlane,
        );
      }

      controls.update();
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.removeEventListener('start', handleControlsStart);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      controls.dispose();
      if (sceneRefs.current.built) {
        scene.remove(sceneRefs.current.built.root);
        disposeBuiltEngine3D(sceneRefs.current.built);
        sceneRefs.current.built = null;
      }
      grid.geometry.dispose();
      if (Array.isArray(grid.material)) {
        grid.material.forEach((m) => m.dispose());
      } else {
        grid.material.dispose();
      }
      envTarget.dispose();
      renderer.dispose();
      container.innerHTML = '';
    };
  }, [heightPx]);

  // Rebuild parametric engine meshes whenever structural EngineConfig changes
  useEffect(() => {
    const { scene, camera, controls } = sceneRefs.current;
    if (!scene || !camera || !controls) return;

    if (sceneRefs.current.built) {
      scene.remove(sceneRefs.current.built.root);
      disposeBuiltEngine3D(sceneRefs.current.built);
    }

    const built = buildProceduralEngine3D(config, geometry);
    scene.add(built.root);
    sceneRefs.current.built = built;

    // Position grid right underneath exact Box3 oil pan bottom
    scene.children.forEach((child) => {
      if (child instanceof THREE.GridHelper) {
        child.position.y = built.oilPanBottomY - 0.012;
      }
    });

    const [cx, cy, cz] = getCameraCoords(cameraPreset, built.boundingRadiusM, built.centerY);
    cameraTransitionRef.current.active = false;
    camera.position.set(cx, cy, cz);
    controls.target.set(0, built.centerY, 0);
    controls.update();
    sceneRefs.current.hasFramedInitial = true;
    liveRef.current.needsImmediateRender = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureKey]);

  // Smooth ~380 ms critically-damped camera preset transition (cancels on user OrbitControls input)
  useEffect(() => {
    const { camera, controls, built, hasFramedInitial } = sceneRefs.current;
    if (!camera || !controls || !built) return;
    const [cx, cy, cz] = getCameraCoords(cameraPreset, built.boundingRadiusM, built.centerY);

    if (!hasFramedInitial) {
      camera.position.set(cx, cy, cz);
      controls.target.set(0, built.centerY, 0);
      controls.update();
      sceneRefs.current.hasFramedInitial = true;
      liveRef.current.needsImmediateRender = true;
      return;
    }

    const tr = cameraTransitionRef.current;
    tr.startPos.copy(camera.position);
    tr.endPos.set(cx, cy, cz);
    tr.startTarget.copy(controls.target);
    tr.endTarget.set(0, built.centerY, 0);
    tr.elapsedS = 0;
    tr.durationS = 0.38;
    tr.active = true;
    liveRef.current.needsImmediateRender = true;
  }, [cameraPreset, cameraPresetTrigger]);

  if (webglFailed) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span className="pill pill-warning">WebGL 2 unavailable — 2D CAD Fallback Active</span>
        <EngineCrossSectionCanvas
          config={config}
          previewRpm={rpm}
          operatingPoint={effectiveOp}
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid="engine-3d-viewport"
      style={{
        width: '100%',
        height: heightPx,
        borderRadius: 'var(--radius-sm)',
        overflow: 'hidden',
        border: '1px solid var(--border-subtle)',
        background: '#07090c',
        position: 'relative',
      }}
    />
  );
};

export default EngineScene3D;
