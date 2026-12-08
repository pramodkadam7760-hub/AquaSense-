import { arcPath, arcPoint, dayPart, skyBody } from '@/lib/sky';

// 2026-12-01 00:00 IST = 2026-11-30 18:30 UTC
const IST_MIDNIGHT = Date.UTC(2026, 10, 30, 18, 30);
const at = (h: number, m = 0) => IST_MIDNIGHT + (h * 60 + m) * 60_000;

describe('skyBody', () => {
  it('shows the sun from 05:00 to 19:00 IST', () => {
    expect(skyBody(at(5))).toEqual({ kind: 'sun', t: 0 });
    const noon = skyBody(at(12));
    expect(noon.kind).toBe('sun');
    expect(noon.t).toBeCloseTo(0.5, 5);
    expect(skyBody(at(18, 59)).kind).toBe('sun');
  });

  it('shows the moon at night, rising at sunset and setting at sunrise', () => {
    expect(skyBody(at(19))).toEqual({ kind: 'moon', t: 0 });
    expect(skyBody(at(0)).t).toBeCloseTo(0.5, 5);
    expect(skyBody(at(4, 59)).kind).toBe('moon');
    expect(skyBody(at(4, 59)).t).toBeGreaterThan(0.99);
  });

  it('never draws the sun on a night sky or the moon on a day sky', () => {
    for (let m = 0; m < 24 * 60; m++) {
      const night = dayPart(at(0, m)) === 'night';
      expect([m, skyBody(at(0, m)).kind]).toEqual([m, night ? 'moon' : 'sun']);
    }
  });
});

describe('dayPart', () => {
  it('uses 5-10 morning, 10-17 day, 17-19 evening, else night', () => {
    expect(dayPart(at(4, 59))).toBe('night');
    expect(dayPart(at(5))).toBe('morning');
    expect(dayPart(at(9, 59))).toBe('morning');
    expect(dayPart(at(10))).toBe('day');
    expect(dayPart(at(16, 59))).toBe('day');
    expect(dayPart(at(17))).toBe('evening');
    expect(dayPart(at(18, 59))).toBe('evening');
    expect(dayPart(at(19))).toBe('night');
  });
});

describe('arcPoint', () => {
  const box = { left: 100, right: 200, top: 20, bottom: 60 };

  it('starts and ends low, peaks in the middle', () => {
    expect(arcPoint(0, box)).toEqual({ x: 100, y: 60 });
    expect(arcPoint(1, box)).toEqual({ x: 200, y: 60 });
    expect(arcPoint(0.5, box)).toEqual({ x: 150, y: 20 });
  });

  it('never leaves the box', () => {
    for (let t = -0.5; t <= 1.5; t += 0.05) {
      const p = arcPoint(t, box);
      expect(p.x).toBeGreaterThanOrEqual(100);
      expect(p.x).toBeLessThanOrEqual(200);
      expect(p.y).toBeGreaterThanOrEqual(20);
      expect(p.y).toBeLessThanOrEqual(60);
    }
  });

  it('draws the track as a path', () => {
    expect(arcPath(box, 2)).toBe('M 100.0 60.0 L 150.0 20.0 L 200.0 60.0');
  });
});
