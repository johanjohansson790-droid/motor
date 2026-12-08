import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EngineCrossSectionCanvas } from '../../components/EngineCrossSectionCanvas';
import { computeGeometry } from '../../sim/design/geometry';
import { evaluateOperatingPoint } from '../../sim/thermodynamics/cycleModel';
import { evaluateEngineVisualFrame } from '../../sim/visual/visualModel';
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
  type EngineViewMode3D,
} from './engineBuilder';

export type CameraPreset3D = 'iso' | 'front' | 'side' | 'top' | 'closeup';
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
  cameraPreset?: CameraPreset3D;
  cameraPresetTrigger?: number;
  slowMotionFactor?: number;
  heightPx?: number;
}

function getCameraCoords(
  preset: CameraPreset3D,
  radius: number,
  centerY: number,
): [number, number, number] {
  const d = radius * 2.45;
  switch (preset) {
    case 'front':
      return [0, centerY + d * 0.14, d * 1.05];
    case 'side':
      return [d * 1.15, centerY + d * 0.12, 0];
    case 'top':
      return [0, centerY + d * 1.35, 0.01];
    case 'closeup':
      return [d * 0.56, centerY + d * 0.28, d * 0.48];
    case 'iso':
    default:
      return [d * 0.88, centerY + d * 0.46, d * 0.86];
  }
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
  cameraPreset = 'iso',
  cameraPresetTrigger = 0,
  slowMotionFactor = 0.075,
  heightPx = 420,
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

  // Live mutable refs so 60-120 Hz animation loop never triggers React re-renders or WebGL rebuilds
  const liveRef = useRef({
    config,
    geometry,
    op: effectiveOp,
    thermalNodes,
    wearState,
    viewMode,
    explodeFactor,
    slowMotionFactor,
    crankAngle720: 28,
    needsImmediateRender: true,
  });
  if (
    liveRef.current.viewMode !== viewMode ||
    liveRef.current.explodeFactor !== explodeFactor ||
    liveRef.current.config !== config ||
    liveRef.current.wearState !== wearState
  ) {
    liveRef.current.needsImmediateRender = true;
  }
  liveRef.current.config = config;
  liveRef.current.geometry = geometry;
  liveRef.current.op = effectiveOp;
  liveRef.current.thermalNodes = thermalNodes;
  liveRef.current.wearState = wearState;
  liveRef.current.viewMode = viewMode;
  liveRef.current.explodeFactor = explodeFactor;
  liveRef.current.slowMotionFactor = slowMotionFactor;

  const sceneRefs = useRef<{
    scene: THREE.Scene | null;
    camera: THREE.PerspectiveCamera | null;
    controls: OrbitControls | null;
    built: BuiltEngine3D | null;
  }>({ scene: null, camera: null, controls: null, built: null });

  // Structural fingerprint — only rebuild 3D meshes when physical engine geometry/materials/turbo change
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
    config.aspiration,
    (config.turboSizeFactor ?? 1).toFixed(2),
  ].join('|');

  // Initialize Three.js WebGL 2 renderer, OLED studio lighting & OrbitControls once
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
    const grid = new THREE.GridHelper(3.4, 24, 0x334155, 0x16202e);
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
    controls.maxDistance = 6.5;

    sceneRefs.current = { scene, camera, controls, built: null };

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
      if (
        minRenderIntervalMs > 0 &&
        !st.needsImmediateRender &&
        lastRenderMs > 0 &&
        now - lastRenderMs < minRenderIntervalMs
      ) {
        return;
      }

      const dt = Math.min(0.08, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;
      lastRenderMs = now;
      st.needsImmediateRender = false;

      const degPerSec = (st.op.rpm / 60) * 360 * st.slowMotionFactor;
      st.crankAngle720 = (st.crankAngle720 + degPerSec * dt) % 720;

      const built = sceneRefs.current.built;
      if (built) {
        const frame = evaluateEngineVisualFrame(
          st.config,
          st.geometry,
          st.crankAngle720,
          st.op,
          st.thermalNodes,
        );
        applyVisualFrameToEngine3D(
          built,
          frame,
          st.viewMode,
          st.explodeFactor,
          dt,
          st.wearState,
        );
      }

      controls.update();
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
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

    // Position grid right underneath oil pan
    scene.children.forEach((child) => {
      if (child instanceof THREE.GridHelper) {
        child.position.y = -(config.strokeM * 0.65 + config.boreM * 1.45);
      }
    });

    const [cx, cy, cz] = getCameraCoords(cameraPreset, built.boundingRadiusM, built.centerY);
    camera.position.set(cx, cy, cz);
    controls.target.set(0, built.centerY, 0);
    controls.update();
    liveRef.current.needsImmediateRender = true;
  }, [structureKey]);

  // Apply explicit camera preset button triggers smoothly
  useEffect(() => {
    const { camera, controls, built } = sceneRefs.current;
    if (!camera || !controls || !built) return;
    const [cx, cy, cz] = getCameraCoords(cameraPreset, built.boundingRadiusM, built.centerY);
    camera.position.set(cx, cy, cz);
    controls.target.set(0, built.centerY, 0);
    controls.update();
    liveRef.current.needsImmediateRender = true;
  }, [cameraPreset, cameraPresetTrigger]);

  if (webglFailed) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span className="pill pill-warning">WebGL 2 unavailable — 2D CAD Fallback Active</span>
        <EngineCrossSectionCanvas config={config} previewRpm={rpm} />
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
