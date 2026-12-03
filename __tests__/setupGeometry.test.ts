import { levelY } from '@/lib/flatTankGeometry';
import {
  clampEmptyCm,
  clampFullCm,
  cmForPct,
  cmToY,
  diagramScaleCm,
  dragLevels,
  flatTankPctFromY,
  nearerHandle,
  yToCm,
} from '@/lib/setupGeometry';

describe('tank setup picture geometry', () => {
  it('picks a round depth with room below the deepest mark', () => {
    expect(diagramScaleCm()).toBe(150);
    expect(diagramScaleCm(117, null, undefined)).toBe(150);
    expect(diagramScaleCm(180)).toBe(250);
    expect(diagramScaleCm(400)).toBe(500);
    expect(diagramScaleCm(790)).toBe(800);
  });
  it('maps cm to the picture and back', () => {
    expect(cmToY(0, 150, 60, 300)).toBe(60);
    expect(cmToY(150, 150, 60, 300)).toBe(360);
    expect(yToCm(cmToY(117, 150, 60, 300), 150, 60, 300)).toBe(117);
    expect(yToCm(10, 150, 60, 300)).toBe(0);
    expect(yToCm(999, 150, 60, 300)).toBe(150);
  });
  it('keeps the marks inside the controller limits', () => {
    expect(clampEmptyCm(20)).toBe(45);
    expect(clampEmptyCm(900)).toBe(800);
    expect(clampEmptyCm(117.4)).toBe(117);
    expect(clampFullCm(10, 117)).toBe(25);
    expect(clampFullCm(110, 117)).toBe(97);
    expect(clampFullCm(40, 117)).toBe(40);
  });
  it('places a level between the empty and full marks', () => {
    expect(cmForPct(0, 120, 20)).toBe(120);
    expect(cmForPct(100, 120, 20)).toBe(20);
    expect(cmForPct(50, 120, 20)).toBe(70);
  });
});

describe('dragging the start / stop lines', () => {
  const cur = { startPct: 30, stopPct: 95 };
  it('snaps to 5 % and keeps the limits', () => {
    expect(dragLevels('start', 42, cur)).toEqual({ startPct: 40, stopPct: 95 });
    expect(dragLevels('start', 1, cur).startPct).toBe(5);
    expect(dragLevels('stop', 30, cur).stopPct).toBe(50);
    expect(dragLevels('stop', 120, cur).stopPct).toBe(100);
  });
  it('never lets the lines get closer than 15 %', () => {
    expect(dragLevels('start', 90, { startPct: 30, stopPct: 70 }).startPct).toBe(55);
    expect(dragLevels('stop', 50, { startPct: 60, stopPct: 95 }).stopPct).toBe(75);
  });
  it('grabs the nearer line', () => {
    expect(nearerHandle(40, 30, 95)).toBe('start');
    expect(nearerHandle(80, 30, 95)).toBe('stop');
  });
  it('reads a touch on the tank picture like the picture draws it', () => {
    for (const pct of [0, 25, 60, 100]) {
      const y = (levelY(pct) * 150) / 200; // picture drawn 150 px wide
      expect(Math.round(flatTankPctFromY(y, 150))).toBe(pct);
    }
  });
});
