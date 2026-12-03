// Geometry for the tank setup pictures (app/tank-setup.tsx, src/components/setup/).
// Distances are whole centimetres from the sensor face down to the water; the picture maps
// 0 cm (sensor) .. scaleCm (tank bottom) onto a vertical span. Pure functions, unit-tested.
import { FLAT_TANK } from './flatTankGeometry';
import { LIMITS } from './validation';

/** Same limits as the controller (validation.ts / firmware validateConfig). */
export const SETUP_LIMITS = {
  minFullCm: LIMITS.fullCmMin, // sensor blind zone + 5 cm
  minEmptyCm: LIMITS.fullCmMin + LIMITS.emptyCmGapMin,
  maxEmptyCm: LIMITS.emptyCmMax,
  gapCm: LIMITS.emptyCmGapMin, // full must be at least this far above empty
  levelStep: 5,
} as const;

/** A round depth for the picture that fits every mark with some room below (100..800 cm). */
export function diagramScaleCm(...values: (number | null | undefined)[]): number {
  const deepest = Math.max(
    100,
    ...values.filter((v): v is number => v != null && Number.isFinite(v)),
  );
  const withRoom = deepest * 1.15;
  const step = withRoom > 300 ? 100 : 50;
  return Math.min(SETUP_LIMITS.maxEmptyCm, Math.ceil(withRoom / step) * step);
}

/** cm below the sensor → y in the picture (top = sensor face, top + height = scaleCm). */
export function cmToY(cm: number, scaleCm: number, top: number, height: number): number {
  return top + (Math.max(0, Math.min(scaleCm, cm)) / scaleCm) * height;
}

/** y in the picture → whole cm below the sensor (clamped to the picture). */
export function yToCm(y: number, scaleCm: number, top: number, height: number): number {
  const cm = ((y - top) / height) * scaleCm;
  return Math.round(Math.max(0, Math.min(scaleCm, cm)));
}

/** The empty mark: deep enough for a full mark above it, not deeper than the sensor can measure. */
export function clampEmptyCm(cm: number): number {
  return Math.round(Math.max(SETUP_LIMITS.minEmptyCm, Math.min(SETUP_LIMITS.maxEmptyCm, cm)));
}

/** The full mark: out of the sensor's blind zone and at least `gapCm` above the empty mark. */
export function clampFullCm(cm: number, emptyCm: number): number {
  const max = Math.max(SETUP_LIMITS.minFullCm, emptyCm - SETUP_LIMITS.gapCm);
  return Math.round(Math.max(SETUP_LIMITS.minFullCm, Math.min(max, cm)));
}

/** Where a level (%) sits between the empty and full marks, in cm below the sensor. */
export function cmForPct(pct: number, emptyCm: number, fullCm: number): number {
  return emptyCm - (Math.max(0, Math.min(100, pct)) / 100) * (emptyCm - fullCm);
}

export type LevelHandle = 'start' | 'stop';

/**
 * Start/stop levels after dragging one of them to `pct`: snapped to 5 %, start 5–80, stop 50–100,
 * and stop at least 15 % above start (the dragged line stops at the other one).
 */
export function dragLevels(
  which: LevelHandle,
  pct: number,
  current: { startPct: number; stopPct: number },
): { startPct: number; stopPct: number } {
  const step = SETUP_LIMITS.levelStep;
  const snapped = Math.round(pct / step) * step;
  if (which === 'start') {
    const max = Math.min(LIMITS.startPctMax, current.stopPct - LIMITS.stopStartGapMin);
    return { ...current, startPct: Math.max(LIMITS.startPctMin, Math.min(max, snapped)) };
  }
  const min = Math.max(LIMITS.stopPctMin, current.startPct + LIMITS.stopStartGapMin);
  return { ...current, stopPct: Math.max(min, Math.min(LIMITS.stopPctMax, snapped)) };
}

/** Which line a touch at `pct` grabs: the nearer one. */
export function nearerHandle(pct: number, startPct: number, stopPct: number): LevelHandle {
  return Math.abs(pct - startPct) <= Math.abs(pct - stopPct) ? 'start' : 'stop';
}

/** FlatTank picture: touch y (px, from its top) → level %. Mirrors FlatTank's levelY(). */
export function flatTankPctFromY(y: number, width: number): number {
  const viewY = (y * FLAT_TANK.viewW) / width;
  return Math.max(0, Math.min(100, ((FLAT_TANK.bottom - viewY) / FLAT_TANK.span) * 100));
}
