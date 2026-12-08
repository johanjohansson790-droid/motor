/**
 * Shared SVG chart path builders and industrial OLED comparison palette.
 */

export const SERIES_COLORS: readonly string[] = [
  '#f59e0b',
  '#38bdf8',
  '#10b981',
  '#f43f5e',
] as const;

/**
 * Builds a compact SVG polyline path string (`M x,y L x,y ...`) from finite 2D coordinates.
 */
export function buildSvgPath(pts: Array<{ x: number; y: number }>): string {
  const valid = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (valid.length === 0) return '';
  return valid
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
}

/**
 * Builds an orthogonal step-line SVG path string (e.g. discrete gear shifts over distance/time).
 */
export function buildSvgStepPath(pts: Array<{ x: number; y: number }>): string {
  const valid = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (valid.length === 0) return '';
  let d = `M${valid[0]!.x.toFixed(1)},${valid[0]!.y.toFixed(1)}`;
  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1]!;
    const cur = valid[i]!;
    d += ` L${cur.x.toFixed(1)},${prev.y.toFixed(1)} L${cur.x.toFixed(1)},${cur.y.toFixed(1)}`;
  }
  return d;
}
