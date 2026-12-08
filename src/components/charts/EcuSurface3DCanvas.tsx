import React, { useEffect, useRef, useState } from 'react';

interface EcuSurface3DProps {
  rpmAxis: number[];
  loadAxis: number[];
  values: number[][];
  unit: string;
  formatValue: (v: number) => string;
  selectedCell: { r: number; c: number };
  onSelectCell: (r: number, c: number) => void;
  dragHint: string;
}

/** Maps normalized height t in [0,1] into an industrial OLED color ramp. */
function surfaceColor(t: number): string {
  const clamped = Math.min(1, Math.max(0, t));
  if (clamped < 0.25) {
    const k = clamped / 0.25;
    return `rgb(${Math.round(14 + 24 * k)}, ${Math.round(64 + 104 * k)}, ${Math.round(138 + 82 * k)})`;
  }
  if (clamped < 0.55) {
    const k = (clamped - 0.25) / 0.3;
    return `rgb(${Math.round(38 - 22 * k)}, ${Math.round(168 + 17 * k)}, ${Math.round(220 - 91 * k)})`;
  }
  if (clamped < 0.8) {
    const k = (clamped - 0.55) / 0.25;
    return `rgb(${Math.round(16 + 229 * k)}, ${Math.round(185 - 27 * k)}, ${Math.round(129 - 118 * k)})`;
  }
  const k = (clamped - 0.8) / 0.2;
  return `rgb(${Math.round(245 - 6 * k)}, ${Math.round(158 - 90 * k)}, ${Math.round(11 + 57 * k)})`;
}

export const EcuSurface3DCanvas: React.FC<EcuSurface3DProps> = ({
  rpmAxis,
  loadAxis,
  values,
  unit,
  formatValue,
  selectedCell,
  onSelectCell,
  dragHint,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [yaw, setYaw] = useState<number>(-0.62);
  const [pitch, setPitch] = useState<number>(0.54);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startYaw: number;
    startPitch: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, startYaw: -0.62, startPitch: 0.54, moved: false });
  const projectedNodesRef = useRef<Array<{ r: number; c: number; sx: number; sy: number }>>([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 640;
    const height = canvas.clientHeight || 340;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Background OLED gradient
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#0a0e14');
    bg.addColorStop(1, '#06080b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const nR = rpmAxis.length;
    const nC = loadAxis.length;
    if (nR < 2 || nC < 2) return;

    let vMin = Infinity;
    let vMax = -Infinity;
    for (let r = 0; r < nR; r++) {
      for (let c = 0; c < nC; c++) {
        const v = values[r]?.[c] ?? 0;
        if (v < vMin) vMin = v;
        if (v > vMax) vMax = v;
      }
    }
    const vSpan = Math.max(1e-9, vMax - vMin);

    const cx = width * 0.5;
    const cy = height * 0.58;
    const scale = Math.min(width * 0.34, height * 0.52);

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const project = (nx: number, ny: number, nz: number) => {
      // Rotate around vertical Z axis by yaw, then tilt by pitch
      const rx = nx * cosY - ny * sinY;
      const ry = nx * sinY + ny * cosY;
      const sy = ry * sinP - nz * cosP;
      const depth = ry * cosP + nz * sinP;
      return {
        sx: cx + rx * scale,
        sy: cy + sy * scale,
        depth,
      };
    };

    // Draw base floor grid (z = 0)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let r = 0; r < nR; r++) {
      const nx = (r / (nR - 1)) * 2 - 1;
      const p0 = project(nx, -1, 0);
      const p1 = project(nx, 1, 0);
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
    }
    for (let c = 0; c < nC; c++) {
      const ny = (c / (nC - 1)) * 2 - 1;
      const p0 = project(-1, ny, 0);
      const p1 = project(1, ny, 0);
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.lineTo(p1.sx, p1.sy);
      ctx.stroke();
    }

    // Project all mesh vertices
    const grid: Array<Array<{ sx: number; sy: number; depth: number; norm: number }>> = [];
    const nodesFlat: Array<{ r: number; c: number; sx: number; sy: number }> = [];

    for (let r = 0; r < nR; r++) {
      const row: Array<{ sx: number; sy: number; depth: number; norm: number }> = [];
      const nx = (r / (nR - 1)) * 2 - 1;
      for (let c = 0; c < nC; c++) {
        const ny = (c / (nC - 1)) * 2 - 1;
        const raw = values[r]?.[c] ?? vMin;
        const norm = (raw - vMin) / vSpan;
        const nz = 0.08 + norm * 1.05;
        const p = project(nx, ny, nz);
        row.push({ ...p, norm });
        nodesFlat.push({ r, c, sx: p.sx, sy: p.sy });
      }
      grid.push(row);
    }
    projectedNodesRef.current = nodesFlat;

    // Collect quads and painter's-sort back-to-front by average depth
    interface Quad {
      pts: Array<{ sx: number; sy: number }>;
      depth: number;
      avgNorm: number;
      touchesSelected: boolean;
    }
    const quads: Quad[] = [];
    for (let r = 0; r < nR - 1; r++) {
      for (let c = 0; c < nC - 1; c++) {
        const p00 = grid[r]![c]!;
        const p10 = grid[r + 1]![c]!;
        const p11 = grid[r + 1]![c + 1]!;
        const p01 = grid[r]![c + 1]!;
        const avgDepth = (p00.depth + p10.depth + p11.depth + p01.depth) * 0.25;
        const avgNorm = (p00.norm + p10.norm + p11.norm + p01.norm) * 0.25;
        const touchesSelected =
          (selectedCell.r === r || selectedCell.r === r + 1) &&
          (selectedCell.c === c || selectedCell.c === c + 1);
        quads.push({
          pts: [p00, p10, p11, p01],
          depth: avgDepth,
          avgNorm,
          touchesSelected,
        });
      }
    }
    quads.sort((a, b) => a.depth - b.depth);

    // Render shaded quads + crisp wireframe
    for (const q of quads) {
      ctx.beginPath();
      ctx.moveTo(q.pts[0]!.sx, q.pts[0]!.sy);
      ctx.lineTo(q.pts[1]!.sx, q.pts[1]!.sy);
      ctx.lineTo(q.pts[2]!.sx, q.pts[2]!.sy);
      ctx.lineTo(q.pts[3]!.sx, q.pts[3]!.sy);
      ctx.closePath();
      ctx.fillStyle = surfaceColor(q.avgNorm);
      ctx.globalAlpha = q.touchesSelected ? 0.96 : 0.84;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = q.touchesSelected
        ? 'rgba(255, 255, 255, 0.8)'
        : 'rgba(7, 9, 12, 0.55)';
      ctx.lineWidth = q.touchesSelected ? 1.5 : 0.9;
      ctx.stroke();
    }

    // Selected cell pillar + crisp beacon
    const sr = Math.min(nR - 1, Math.max(0, selectedCell.r));
    const sc = Math.min(nC - 1, Math.max(0, selectedCell.c));
    const selPt = grid[sr]?.[sc];
    if (selPt) {
      const nx = (sr / (nR - 1)) * 2 - 1;
      const ny = (sc / (nC - 1)) * 2 - 1;
      const floorPt = project(nx, ny, 0);
      ctx.beginPath();
      ctx.moveTo(floorPt.sx, floorPt.sy);
      ctx.lineTo(selPt.sx, selPt.sy);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(selPt.sx, selPt.sy, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = '#07090c';
      ctx.fill();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }

    // Axis corner labels
    ctx.font = '600 11px "SF Mono", ui-monospace, monospace';
    ctx.fillStyle = '#94a3b8';
    const rpmStart = project(-1, -1.16, 0);
    const rpmEnd = project(1, -1.16, 0);
    const loadEnd = project(-1.18, 1, 0);
    ctx.textAlign = 'center';
    ctx.fillText(`${rpmAxis[0]} rpm`, rpmStart.sx, rpmStart.sy);
    ctx.fillText(`${rpmAxis[nR - 1]} rpm`, rpmEnd.sx, rpmEnd.sy);
    ctx.fillText(`Load ${Math.round((loadAxis[nC - 1] ?? 1) * 100)}%`, loadEnd.sx, loadEnd.sy);

    // Top-left min/max Z readout
    ctx.textAlign = 'left';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(
      `Z: ${formatValue(vMin)} – ${formatValue(vMax)} ${unit}`,
      14,
      22,
    );
  }, [rpmAxis, loadAxis, values, unit, formatValue, selectedCell, yaw, pitch]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startYaw: yaw,
      startPitch: pitch,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragRef.current.moved = true;
    }
    setYaw(dragRef.current.startYaw + dx * 0.0085);
    setPitch(Math.min(1.25, Math.max(0.18, dragRef.current.startPitch + dy * 0.007)));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasTap = dragRef.current.active && !dragRef.current.moved;
    dragRef.current.active = false;
    if (wasTap && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      let best: { r: number; c: number } | null = null;
      let bestDist = 34 * 34;
      for (const n of projectedNodesRef.current) {
        const d = (n.sx - lx) ** 2 + (n.sy - ly) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = { r: n.r, c: n.c };
        }
      }
      if (best) onSelectCell(best.r, best.c);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{dragHint}</span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setYaw(-0.62);
            setPitch(0.54);
          }}
        >
          Reset 3D
        </button>
      </div>
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{
          width: '100%',
          height: 340,
          borderRadius: 'var(--radius-sm)',
          border: '1px solid var(--border-subtle)',
          touchAction: 'none',
          cursor: 'grab',
          display: 'block',
        }}
        aria-label="Interactive 3D ECU Calibration Surface"
      />
    </div>
  );
};
