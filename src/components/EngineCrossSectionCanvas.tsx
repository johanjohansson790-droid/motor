import React, { useEffect, useRef } from 'react';
import { FUEL_SPECS } from '../sim/constants';
import { computeGeometry, sampleCrankKinematics } from '../sim/design/geometry';
import {
  computeValveLiftFraction,
  getCombustionFlameRgb,
} from '../sim/visual/visualModel';
import type { EngineConfig, OperatingPointResult } from '../sim/types';
import {
  DEFAULT_UNIT_PREFERENCES,
  formatPressure,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../utils/units';

export interface EngineCrossSectionCanvasProps {
  config: EngineConfig;
  previewRpm?: number;
  animate?: boolean;
  caption?: string;
  operatingPoint?: OperatingPointResult;
  units?: UnitPreferences;
}

const STROKE_BADGES: ReadonlyArray<{ label: string; bg: string; fg: string }> = [
  { label: 'PWR', bg: 'rgba(245, 158, 11, 0.22)', fg: '#fbbf24' },
  { label: 'EXH', bg: 'rgba(249, 115, 22, 0.20)', fg: '#fb923c' },
  { label: 'INT', bg: 'rgba(56, 189, 248, 0.20)', fg: '#38bdf8' },
  { label: 'CMP', bg: 'rgba(148, 163, 184, 0.20)', fg: '#cbd5e1' },
];

/**
 * True-to-scale HiDPI 2D CAD Cross-Section & Multi-Cylinder Layout Visualizer.
 * Driven directly by sampleCrankKinematics(), computeValveLiftFraction(), and
 * getCombustionFlameRgb() with shared V-bank crankpin lock, true opposed Boxer phase,
 * helical valve springs, SI spark / CI spray visuals, and visibility/reduced-motion pause.
 */
export const EngineCrossSectionCanvas: React.FC<EngineCrossSectionCanvasProps> = ({
  config,
  previewRpm = 900,
  animate = true,
  caption,
  operatingPoint,
  units,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const angleRef = useRef<number>(42);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const geom = computeGeometry(config);
    const pressurePref = units?.pressure ?? DEFAULT_UNIT_PREFERENCES.pressure;
    const fuelSpec = FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel;
    const isSI = fuelSpec.cycleType === 'spark_ignition';
    const [flameR, flameG, flameB] = getCombustionFlameRgb(config.fuelType);
    const flameR255 = Math.round(flameR * 255);
    const flameG255 = Math.round(flameG * 255);
    const flameB255 = Math.round(flameB * 255);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const shouldAnimate = animate && !prefersReducedMotion;

    let rafId = 0;
    let lastTime = performance.now();

    const drawHelicalSpring = (
      x: number,
      seatY: number,
      topY: number,
      halfWidth: number,
      coils: number,
    ) => {
      const span = topY - seatY;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x - halfWidth, seatY);
      const segments = coils * 2;
      for (let i = 1; i <= segments; i++) {
        const y = seatY + (span * i) / segments;
        const sx = i % 2 === 1 ? x + halfWidth : x - halfWidth;
        ctx.lineTo(sx, y);
      }
      ctx.stroke();
    };

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      if (shouldAnimate) {
        const visualDegPerSec = (previewRpm / 60) * 360 * 0.085;
        angleRef.current = (angleRef.current + visualDegPerSec * dt) % 720;
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || 520;
      const cssH = 264;
      if (
        canvas.width !== Math.round(cssW * dpr) ||
        canvas.height !== Math.round(cssH * dpr)
      ) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Background
      ctx.fillStyle = '#080b10';
      ctx.fillRect(0, 0, cssW, cssH);

      const thetaDeg = angleRef.current;

      // Left half: True-to-scale Cutaway of Cylinder #1 (or V / Boxer pair)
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
      const headHeightM = R + L + pistonCrownH * 0.55 + clearanceH + 0.028;
      const isV = config.bankAngleDeg > 0 && config.bankAngleDeg < 180;
      const isBoxer = config.bankAngleDeg === 180;

      const scale = isBoxer
        ? Math.min((leftW * 0.44) / headHeightM, (cssH * 0.34) / B)
        : Math.min(
            (cssH * 0.68) / (headHeightM + R * 1.15),
            (leftW * 0.55) / (isV ? headHeightM * 1.15 : B * 1.8),
          );

      const crankCx = leftW * 0.5;
      const crankCy = isBoxer ? cssH * 0.52 : cssH * 0.74;

      const drawCylinderAssembly = (bankAngleRad: number, phaseOffsetDeg: number) => {
        const cylAngle720 = (((thetaDeg + phaseOffsetDeg) % 720) + 720) % 720;
        const cylAngle360 = cylAngle720 % 360;
        const kin = sampleCrankKinematics(geom, previewRpm, cylAngle360);
        const strokePhase = Math.min(3, Math.floor(cylAngle720 / 180)) as 0 | 1 | 2 | 3;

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

        // Fuel-accurate Combustion / Gas chamber visualization
        const gasH = Math.max(2, pistonTopY - deckY);
        if (strokePhase === 0) {
          const intensity = Math.max(0.14, 1 - cylAngle360 / 135);
          ctx.fillStyle = `rgba(${flameR255}, ${flameG255}, ${flameB255}, ${(intensity * 0.62).toFixed(3)})`;
          ctx.fillRect(-halfBore + 1, deckY, borePx - 2, gasH);
        } else if (strokePhase === 2) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
          ctx.fillRect(-halfBore + 1, deckY, borePx - 2, gasH);
        } else if (strokePhase === 3) {
          const compFrac = Math.max(0, (cylAngle360 - 180) / 180);
          ctx.fillStyle = `rgba(251, 146, 60, ${(0.08 + compFrac * 0.24).toFixed(3)})`;
          ctx.fillRect(-halfBore + 1, deckY, borePx - 2, gasH);
        } else {
          ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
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

        // Cylinder head block
        const headBoxH = 15;
        ctx.fillStyle = config.headMaterial === 'aluminum' ? '#334155' : '#1e293b';
        ctx.fillRect(-halfBore - 8, deckY - headBoxH, borePx + 16, headBoxH);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1;
        ctx.strokeRect(-halfBore - 8, deckY - headBoxH, borePx + 16, headBoxH);

        // Exact raised-cosine valve lift via pure computeValveLiftFraction + helical valve springs!
        const { intakeLift, exhaustLift } = computeValveLiftFraction(
          cylAngle720,
          config.camProfile,
        );
        const maxLiftPx = Math.min(7, Math.max(4.5, borePx * 0.13));
        const intakeOpen = intakeLift * maxLiftPx;
        const exhaustOpen = exhaustLift * maxLiftPx;
        const inX = -halfBore * 0.48;
        const exX = halfBore * 0.48;
        const springHalfW = Math.max(2.2, Math.min(4.2, borePx * 0.08));

        // Helical valve springs compressing with valve lift
        drawHelicalSpring(inX, deckY - 3, deckY - 13 + intakeOpen * 0.65, springHalfW, 3);
        drawHelicalSpring(exX, deckY - 3, deckY - 13 + exhaustOpen * 0.65, springHalfW, 3);

        // Intake valve poppet (cyan)
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = config.valvesPerCylinder === 4 ? 2.4 : 2;
        ctx.beginPath();
        ctx.moveTo(inX, deckY - 13 + intakeOpen * 0.65);
        ctx.lineTo(inX, deckY + intakeOpen);
        ctx.moveTo(inX - halfBore * 0.22, deckY + intakeOpen);
        ctx.lineTo(inX + halfBore * 0.22, deckY + intakeOpen);
        ctx.stroke();

        // Exhaust valve poppet (orange)
        ctx.strokeStyle = '#f97316';
        ctx.beginPath();
        ctx.moveTo(exX, deckY - 13 + exhaustOpen * 0.65);
        ctx.lineTo(exX, deckY + exhaustOpen);
        ctx.moveTo(exX - halfBore * 0.22, deckY + exhaustOpen);
        ctx.lineTo(exX + halfBore * 0.22, deckY + exhaustOpen);
        ctx.stroke();

        // SI Spark Plug with TDC Electric Arc vs CI Direct Injector with Spray Plumes
        if (isSI) {
          // Ceramic insulator + center electrode + J-ground strap
          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(-2.2, deckY - headBoxH - 3, 4.4, headBoxH + 1);
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(0, deckY - 2);
          ctx.lineTo(0, deckY + 2.5);
          ctx.moveTo(2.4, deckY);
          ctx.lineTo(2.4, deckY + 4.2);
          ctx.lineTo(-0.5, deckY + 4.2);
          ctx.stroke();

          // Bright electric spark arc right around ignition TDC
          if (cylAngle720 >= 700 || cylAngle720 <= 18) {
            ctx.fillStyle = '#e0f2fe';
            ctx.beginPath();
            ctx.arc(0, deckY + 3.2, 3.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(-4, deckY + 3);
            ctx.lineTo(4, deckY + 3);
            ctx.moveTo(0, deckY - 0.5);
            ctx.lineTo(0, deckY + 6.5);
            ctx.stroke();
          }
        } else {
          // CI high-pressure direct injector body
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(0, deckY - headBoxH - 2);
          ctx.lineTo(0, deckY + 2.5);
          ctx.stroke();

          // Multi-plume direct injection fuel spray cones near firing TDC
          if (cylAngle720 >= 708 || cylAngle720 <= 32) {
            const sprayLen = Math.min(gasH * 0.85, halfBore * 0.72);
            const sprayAlpha = cylAngle720 <= 32 ? Math.max(0.2, 1 - cylAngle720 / 35) : 0.75;
            ctx.fillStyle = `rgba(${flameR255}, ${flameG255}, ${flameB255}, ${(sprayAlpha * 0.75).toFixed(2)})`;
            for (const dir of [-1, 1]) {
              ctx.beginPath();
              ctx.moveTo(0, deckY + 2);
              ctx.lineTo(dir * sprayLen * 0.92, deckY + 2 + sprayLen * 0.48);
              ctx.lineTo(dir * sprayLen * 0.62, deckY + 2 + sprayLen * 0.74);
              ctx.closePath();
              ctx.fill();
            }
          }
        }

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

        // 3 compression/oil rings
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (const rOff of [4, 7.5, 11]) {
          if (rOff < pistonH - 3) {
            ctx.moveTo(-halfBore + 2, pistonTopY + rOff);
            ctx.lineTo(halfBore - 2, pistonTopY + rOff);
          }
        }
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
        // Shared V-engine crankpin: Bank 1 lags Bank 0 by -bankAngleDeg so world crankpin locks identically!
        const halfAngleRad = ((config.bankAngleDeg / 2) * Math.PI) / 180;
        drawCylinderAssembly(-halfAngleRad, 0);
        drawCylinderAssembly(halfAngleRad, -config.bankAngleDeg);
      } else if (isBoxer) {
        // True opposed Boxer motion: 0 deg & 360 deg TDC opposition (both pistons move outward/inward together!)
        drawCylinderAssembly(-Math.PI / 2, 0);
        drawCylinderAssembly(Math.PI / 2, 360);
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

      // Left CAD dimension overlays (strictly via Units.mToMm)
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(
        `${config.layout} · ${Units.mToMm(config.boreM).toFixed(0)}×${Units.mToMm(config.strokeM).toFixed(0)} mm`,
        12,
        19,
      );
      ctx.fillStyle = '#64748b';
      ctx.fillText(
        `CR ${config.compressionRatio.toFixed(1)}:1 · Rod ${Units.mToMm(config.conRodLengthM).toFixed(0)} mm (λ=${geom.rodRatioLambda.toFixed(2)})`,
        12,
        34,
      );

      // Cylinder #1 active stroke badge pill
      const cyl1Phase = Math.min(3, Math.floor((((thetaDeg % 720) + 720) % 720) / 180)) as
        | 0
        | 1
        | 2
        | 3;
      const badge = STROKE_BADGES[cyl1Phase]!;
      const badgeW = 36;
      const badgeX = leftW - badgeW - 8;
      ctx.fillStyle = badge.bg;
      ctx.beginPath();
      ctx.roundRect(badgeX, 8, badgeW, 18, 4);
      ctx.fill();
      ctx.fillStyle = badge.fg;
      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge.label, badgeX + badgeW / 2, 17);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';

      // Optional live telemetry overlay bar at bottom-left when operatingPoint is supplied
      if (operatingPoint) {
        const pcpTxt = formatPressure(operatingPoint.peakCylinderPressurePa, pressurePref, 0);
        const egtTxt = formatTempC(operatingPoint.exhaustTempK, 0);
        const bstTxt = formatPressure(operatingPoint.boostGaugePa, pressurePref, 2);
        const pillX = 8;
        const pillW = Math.max(80, leftW - 18);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
        ctx.beginPath();
        ctx.roundRect(pillX, cssH - 25, pillW, 19, 4);
        ctx.fill();
        ctx.strokeStyle = 'rgba(51, 65, 85, 0.6)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(
          `PCP ${pcpTxt} · EGT ${egtTxt} · BST ${bstTxt}`,
          12,
          cssH - 12,
          Math.max(60, pillW - 8),
        );
      }

      // Right half: Top-Down Multi-Cylinder Firing Sequence & Aspiration Schematic
      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`${config.cylinders}-CYL BLOCK`, rightX + 4, 19);
      ctx.fillStyle = '#64748b';
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`FO ${geom.firingOrder.join('-')}`, rightX + 4, 34);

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
        const cx =
          startX + colIdx * (cylR * 2.45) + (banks === 2 && bankIdx === 1 ? cylR * 0.45 : 0);
        const cy =
          banks === 1 ? blockTop + blockH / 2 : blockTop + (bankIdx === 0 ? 34 : blockH - 34);

        const orderPos = Math.max(0, geom.firingOrder.indexOf(cylNum));
        const localPhase720 = (thetaDeg - orderPos * firingIntervalDeg + 720 * 4) % 720;
        const isPower = localPhase720 < 160;
        const isComp = localPhase720 >= 540;
        const isIntake = localPhase720 >= 360 && localPhase720 < 540;

        ctx.beginPath();
        ctx.arc(cx, cy, cylR, 0, Math.PI * 2);
        ctx.fillStyle = isPower
          ? `rgba(${flameR255}, ${flameG255}, ${flameB255}, 0.58)`
          : isComp
            ? 'rgba(251, 146, 60, 0.25)'
            : isIntake
              ? 'rgba(56, 189, 248, 0.22)'
              : '#090d14';
        ctx.fill();
        ctx.strokeStyle = isPower
          ? `rgb(${flameR255}, ${flameG255}, ${flameB255})`
          : '#475569';
        ctx.lineWidth = isPower ? 2 : 1.5;
        ctx.stroke();

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(cylNum), cx, cy);
      }

      // Aspiration & fuel badges below block (strict units.ts conversions + all 6 aspirations)
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#64748b';
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const dispL = Units.m3ToLiters(geom.totalDisplacementM3).toFixed(2);
      const boostTxt = formatPressure(config.targetBoostPa, pressurePref, 2);
      const aspLabel =
        config.aspiration === 'naturally_aspirated'
          ? 'NA'
          : config.aspiration === 'vgt_turbo'
            ? `VGT ${boostTxt}`
            : config.aspiration === 'compound_turbo'
              ? `TC ${boostTxt}`
              : config.aspiration === 'twin_turbo'
                ? `TWIN ${boostTxt}`
                : config.aspiration === 'sequential_turbo'
                  ? `SEQ ${boostTxt}`
                  : `TURBO ${boostTxt}`;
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
    };

    const tick = (now: number) => {
      if (document.hidden) {
        rafId = 0;
        return;
      }
      drawFrame(now);
      if (shouldAnimate) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        lastTime = performance.now();
        if (shouldAnimate && !rafId) {
          rafId = requestAnimationFrame(tick);
        } else if (!shouldAnimate) {
          drawFrame(lastTime);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    if (!document.hidden) {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [config, previewRpm, animate, operatingPoint, units]);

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
