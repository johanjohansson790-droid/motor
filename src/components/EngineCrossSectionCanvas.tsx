import React, { useEffect, useRef } from 'react';
import { computeGeometry, sampleCrankKinematics } from '../sim/design/geometry';
import type { EngineConfig } from '../sim/types';

export interface EngineCrossSectionCanvasProps {
  config: EngineConfig;
  previewRpm?: number;
  animate?: boolean;
  caption?: string;
}

/**
 * True-to-scale HiDPI 2D CAD Cross-Section & Multi-Cylinder Layout Visualizer.
 * Driven directly by sampleCrankKinematics() so bore, stroke, connecting rod length,
 * compression clearance volume, and bank angle accurately reflect the active EngineConfig.
 */
export const EngineCrossSectionCanvas: React.FC<EngineCrossSectionCanvasProps> = ({
  config,
  previewRpm = 900,
  animate = true,
  caption,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const angleRef = useRef<number>(42);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const geom = computeGeometry(config);
    let rafId = 0;
    let lastTime = performance.now();

    const render = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      if (animate) {
        // Visually readable slow-motion factor proportional to RPM (~1/12th real speed)
        const visualDegPerSec = (previewRpm / 60) * 360 * 0.085;
        angleRef.current = (angleRef.current + visualDegPerSec * dt) % 720;
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || 520;
      const cssH = 264;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Background
      ctx.fillStyle = '#080b10';
      ctx.fillRect(0, 0, cssW, cssH);

      const thetaDeg = angleRef.current;

      // Left half: True-to-scale Cutaway of Cylinder #1 (or V-bank cross-section)
      const leftW = cssW * 0.56;
      const rightX = leftW + 10;
      const rightW = cssW - rightX - 10;

      // Divider
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftW, 12);
      ctx.lineTo(leftW, cssH - 12);
      ctx.stroke();

      // Physical dimensions in meters -> pixels
      const R = geom.crankRadiusM;
      const L = config.conRodLengthM;
      const B = config.boreM;
      const S = config.strokeM;
      const clearanceH = S / Math.max(10, config.compressionRatio - 1);
      const pistonCrownH = B * 0.42;

      // Total vertical stack from crank center to cylinder head deck
      const headHeightM = R + L + pistonCrownH * 0.55 + clearanceH + 0.025;
      const isV = config.bankAngleDeg > 0 && config.bankAngleDeg < 180;
      const isBoxer = config.bankAngleDeg === 180;

      const scale = isBoxer
        ? Math.min((leftW * 0.44) / headHeightM, (cssH * 0.36) / B)
        : Math.min((cssH * 0.72) / (headHeightM + R * 1.15), (leftW * 0.55) / (isV ? headHeightM * 1.15 : B * 1.8));

      const crankCx = leftW * 0.5;
      const crankCy = isBoxer ? cssH * 0.54 : cssH * 0.77;

      const drawCylinderAssembly = (bankAngleRad: number, phaseOffsetDeg: number) => {
        const cylAngle720 = (thetaDeg + phaseOffsetDeg) % 720;
        const cylAngle360 = cylAngle720 % 360;
        const kin = sampleCrankKinematics(geom, previewRpm, cylAngle360);
        const strokePhase = Math.floor(cylAngle720 / 180); // 0=Power, 1=Exhaust, 2=Intake, 3=Compression

        ctx.save();
        ctx.translate(crankCx, crankCy);
        ctx.rotate(bankAngleRad);

        // Cylinder bore liner walls
        const borePx = B * scale;
        const halfBore = borePx / 2;
        const deckY = -(R + L + pistonCrownH * 0.52 + clearanceH) * scale;
        const linerBottomY = -(L - R - pistonCrownH * 0.15) * scale;
        const linerHeight = linerBottomY - deckY;

        // Cylinder interior cavity
        ctx.fillStyle = '#0d131c';
        ctx.fillRect(-halfBore, deckY, borePx, linerHeight);

        // Piston pin Y coordinate (upward is negative Y)
        const pinDistFromCrankM = R + L - kin.pistonPositionFromTdcM;
        const pinY = -pinDistFromCrankM * scale;
        const pistonTopY = pinY - pistonCrownH * 0.52 * scale;
        const pistonH = pistonCrownH * scale;

        // Combustion / Gas chamber visualization
        const gasH = Math.max(2, pistonTopY - deckY);
        if (strokePhase === 0) {
          // Power stroke (amber-orange combustion glow fading as piston descends)
          const intensity = Math.max(0.12, 1 - cylAngle360 / 140);
          ctx.fillStyle = `rgba(245, 158, 11, ${intensity * 0.55})`;
          ctx.fillRect(-halfBore + 1, deckY, borePx - 2, gasH);
        } else if (strokePhase === 2) {
          // Intake stroke (cool cyan fresh boost charge)
          ctx.fillStyle = 'rgba(56, 189, 248, 0.20)';
          ctx.fillRect(-halfBore + 1, deckY, borePx - 2, gasH);
        } else if (strokePhase === 3) {
          // Compression stroke (heating charge)
          const compFrac = Math.max(0, (cylAngle360 - 180) / 180);
          ctx.fillStyle = `rgba(251, 146, 60, ${0.1 + compFrac * 0.25})`;
          ctx.fillRect(-halfBore + 1, deckY, borePx - 2, gasH);
        } else {
          // Exhaust stroke
          ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
          ctx.fillRect(-halfBore + 1, deckY, borePx - 2, gasH);
        }

        // Liner steel sleeves
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-halfBore, deckY);
        ctx.lineTo(-halfBore, linerBottomY);
        ctx.moveTo(halfBore, deckY);
        ctx.lineTo(halfBore, linerBottomY);
        ctx.stroke();

        // Cylinder head block & valves (2 or 4 valves indicator)
        ctx.fillStyle = config.headMaterial === 'aluminum' ? '#334155' : '#1e293b';
        ctx.fillRect(-halfBore - 8, deckY - 12, borePx + 16, 12);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1;
        ctx.strokeRect(-halfBore - 8, deckY - 12, borePx + 16, 12);

        // Intake & Exhaust valve poppets
        const intakeOpen = strokePhase === 2 ? Math.sin((cylAngle360 / 180) * Math.PI) * 5 : 0;
        const exhaustOpen = strokePhase === 1 ? Math.sin(((cylAngle360 - 180) / 180) * Math.PI) * 5 : 0;
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = config.valvesPerCylinder === 4 ? 2.5 : 2;
        ctx.beginPath();
        ctx.moveTo(-halfBore * 0.45, deckY - 10);
        ctx.lineTo(-halfBore * 0.45, deckY + intakeOpen);
        ctx.moveTo(-halfBore * 0.68, deckY + intakeOpen);
        ctx.lineTo(-halfBore * 0.22, deckY + intakeOpen);
        ctx.stroke();

        ctx.strokeStyle = '#f97316';
        ctx.beginPath();
        ctx.moveTo(halfBore * 0.45, deckY - 10);
        ctx.lineTo(halfBore * 0.45, deckY + exhaustOpen);
        ctx.moveTo(halfBore * 0.22, deckY + exhaustOpen);
        ctx.lineTo(halfBore * 0.68, deckY + exhaustOpen);
        ctx.stroke();

        // Central direct injector nozzle
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, deckY - 13);
        ctx.lineTo(0, deckY + 2);
        ctx.stroke();

        // Crankpin position in local bank coordinates
        const crankRad = (cylAngle360 * Math.PI) / 180;
        const pinX = Math.sin(crankRad) * R * scale;
        const crankPinY = -Math.cos(crankRad) * R * scale;

        // Connecting rod
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = Math.max(4, borePx * 0.12);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pinX, crankPinY);
        ctx.lineTo(0, pinY);
        ctx.stroke();

        // Piston body
        const pistonGrad = ctx.createLinearGradient(-halfBore, pistonTopY, halfBore, pistonTopY);
        if (config.pistonMaterial === 'forged_steel') {
          pistonGrad.addColorStop(0, '#64748b');
          pistonGrad.addColorStop(0.5, '#cbd5e1');
          pistonGrad.addColorStop(1, '#475569');
        } else {
          pistonGrad.addColorStop(0, '#94a3b8');
          pistonGrad.addColorStop(0.5, '#f1f5f9');
          pistonGrad.addColorStop(1, '#64748b');
        }
        ctx.fillStyle = pistonGrad;
        ctx.fillRect(-halfBore + 2, pistonTopY, borePx - 4, pistonH);

        // Compression rings
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-halfBore + 2, pistonTopY + 5);
        ctx.lineTo(halfBore - 2, pistonTopY + 5);
        ctx.moveTo(-halfBore + 2, pistonTopY + 9);
        ctx.lineTo(halfBore - 2, pistonTopY + 9);
        ctx.stroke();

        // Wrist pin
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(0, pinY, Math.max(3, borePx * 0.08), 0, Math.PI * 2);
        ctx.fill();

        // Crankpin journal
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(pinX, crankPinY, Math.max(3.5, R * scale * 0.2), 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      };

      // Crankcase main circle
      const crankRadiusPx = R * scale;
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(crankCx, crankCy, crankRadiusPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      if (isV) {
        const halfAngleRad = ((config.bankAngleDeg / 2) * Math.PI) / 180;
        drawCylinderAssembly(-halfAngleRad, 0);
        drawCylinderAssembly(halfAngleRad, config.bankAngleDeg);
      } else if (isBoxer) {
        drawCylinderAssembly(-Math.PI / 2, 0);
        drawCylinderAssembly(Math.PI / 2, 180);
      } else {
        drawCylinderAssembly(0, 0);
      }

      // Main crankshaft axis hub
      ctx.fillStyle = '#18202c';
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(crankCx, crankCy, Math.max(5, crankRadiusPx * 0.26), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Left CAD dimension overlays
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(
        `${config.layout} · ${(config.boreM * 1000).toFixed(0)}×${(config.strokeM * 1000).toFixed(0)} mm`,
        12,
        20,
      );
      ctx.fillStyle = '#64748b';
      ctx.fillText(
        `CR ${config.compressionRatio.toFixed(1)}:1 · Rod ${(config.conRodLengthM * 1000).toFixed(0)} mm (λ=${geom.rodRatioLambda.toFixed(2)})`,
        12,
        36,
      );

      // Right half: Top-Down Multi-Cylinder Firing Sequence & Turbo Schematic
      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`${config.cylinders}-CYL BLOCK`, rightX + 4, 20);
      ctx.fillStyle = '#64748b';
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`FO ${geom.firingOrder.join('-')}`, rightX + 4, 35);

      const banks = config.bankAngleDeg === 0 ? 1 : 2;
      const perBank = Math.ceil(config.cylinders / banks);
      const cellMaxW = (rightW - 24) / Math.max(3, perBank);
      const cylR = Math.min(20, Math.max(9, cellMaxW * 0.38));
      const startX = rightX + (rightW - (perBank - 1) * (cylR * 2.45)) / 2;
      const firingIntervalDeg = 720 / Math.max(1, config.cylinders);

      // Draw cylinder block outline
      const blockPad = cylR + 12;
      const blockLeft = startX - blockPad;
      const blockW = (perBank - 1) * (cylR * 2.45) + blockPad * 2;
      const blockTop = banks === 1 ? 82 : 66;
      const blockH = banks === 1 ? 84 : 116;

      ctx.fillStyle = '#111822';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(blockLeft, blockTop, blockW, blockH, 8);
      ctx.fill();
      ctx.stroke();

      for (let i = 0; i < config.cylinders; i++) {
        const cylNum = i + 1;
        const bankIdx = banks === 1 ? 0 : i % 2;
        const colIdx = banks === 1 ? i : Math.floor(i / 2);
        const cx = startX + colIdx * (cylR * 2.45) + (banks === 2 && bankIdx === 1 ? cylR * 0.45 : 0);
        const cy = banks === 1 ? blockTop + blockH / 2 : blockTop + (bankIdx === 0 ? 34 : blockH - 34);

        const orderPos = Math.max(0, geom.firingOrder.indexOf(cylNum));
        const localPhase720 = (thetaDeg - orderPos * firingIntervalDeg + 720 * 4) % 720;
        const isPower = localPhase720 < 160;
        const isComp = localPhase720 >= 540;
        const isIntake = localPhase720 >= 360 && localPhase720 < 540;

        ctx.beginPath();
        ctx.arc(cx, cy, cylR, 0, Math.PI * 2);
        ctx.fillStyle = isPower
          ? 'rgba(245, 158, 11, 0.55)'
          : isComp
            ? 'rgba(251, 146, 60, 0.25)'
            : isIntake
              ? 'rgba(56, 189, 248, 0.22)'
              : '#090d14';
        ctx.fill();
        ctx.strokeStyle = isPower ? '#f59e0b' : '#475569';
        ctx.lineWidth = isPower ? 2 : 1.5;
        ctx.stroke();

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(cylNum), cx, cy);
      }

      // Turbo / Aspiration badge below block
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#64748b';
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const dispL = (geom.totalDisplacementM3 * 1000).toFixed(2);
      const aspLabel =
        config.aspiration === 'naturally_aspirated'
          ? 'NA'
          : config.aspiration === 'vgt_turbo'
            ? `VGT ${(config.targetBoostPa / 1e5).toFixed(2)} bar`
            : config.aspiration === 'compound_turbo'
              ? `TC ${(config.targetBoostPa / 1e5).toFixed(2)} bar`
              : `TURBO ${(config.targetBoostPa / 1e5).toFixed(2)} bar`;
      ctx.fillText(`Vd ${dispL} L · ${aspLabel}`, rightX + 4, cssH - 34);
      const fuelBadgeMap: Record<EngineConfig['fuelType'], string> = {
        diesel: 'DIESEL',
        lng_dual_fuel: 'HPDI LNG',
        gasoline: 'GASOLINE',
        ethanol_e85: 'E85 SI',
        cng: 'CNG SI',
        hydrogen: 'H₂-ICE',
      };
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(
        `${config.valvesPerCylinder}V/cyl · ${fuelBadgeMap[config.fuelType]} · ${Math.round(geom.estimatedDryMassKg)} kg`,
        rightX + 4,
        cssH - 16,
      );

      ctx.restore();

      if (animate) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [config, previewRpm, animate]);

  return (
    <div>
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: '264px',
          display: 'block',
          borderRadius: '8px',
          border: '1px solid var(--border-subtle)',
        }}
        aria-label="2D Engine CAD Cross-Section"
      />
      {caption && (
        <p className="field-hint" style={{ marginTop: 6 }}>
          {caption}
        </p>
      )}
    </div>
  );
};
