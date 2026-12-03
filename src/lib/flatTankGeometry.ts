// FlatTank picture geometry (viewBox 200 × 260). Shared by the tank drawing and the setup's
// draggable start / stop lines, so a touch lands exactly where the line is drawn.
export const FLAT_TANK = { viewW: 200, viewH: 260, bottom: 244, span: 190 } as const; // 0 % at 244, 100 % at 54

/** Water surface y for a level (0..100). */
export function levelY(pct: number): number {
  'worklet';
  return 244 - (Math.max(0, Math.min(100, pct)) / 100) * 190;
}
