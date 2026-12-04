import { forecastLevelTime, hourlyUseRates } from '@/lib/insights';
import { addDays, istParts } from '@/lib/time';
import type { LevelLog } from '@/types/aquasense';

// Monday 2026-11-23 00:00 IST
const T0 = Date.UTC(2026, 10, 22, 18, 30);
const H = 3_600_000;
const hh = (h: number) => String(h).padStart(2, '0');

/** `days` days of hourly levels falling `perHour(h)` % each hour, refilled to 95 below 30. */
function log(days: number, perHour: (h: number) => number): LevelLog {
  const out: LevelLog = {};
  let level = 95;
  for (let t = T0; t < addDays(T0, days); t += H) {
    const p = istParts(t);
    const h = Math.floor(p.minute / 60);
    (out[p.dateKey] ??= {})[hh(h)] = level;
    level -= perHour(h);
    if (level < 30) level = 95;
  }
  return out;
}

describe('hourlyUseRates', () => {
  it('learns the use in each hour, skipping hours with a fill', () => {
    const rates = hourlyUseRates(
      log(7, (h) => (h >= 6 && h < 9 ? 6 : 1)),
      addDays(T0, 7) - H,
      7,
    );
    expect(rates).not.toBeNull();
    expect(rates![7]).toBeCloseTo(6);
    expect(rates![2]).toBeCloseTo(1);
  });

  it('waits for 3 days of readings', () => {
    expect(
      hourlyUseRates(
        log(2, () => 1),
        addDays(T0, 2) - H,
      ),
    ).toBeNull();
    expect(hourlyUseRates({}, T0)).toBeNull();
  });
});

describe('forecastLevelTime', () => {
  const flat = Array.from({ length: 24 }, () => 2); // 2 % an hour

  it('steps forward at the hourly rates until the target', () => {
    const f = forecastLevelTime(flat, 50, 30, T0); // 20 % at 2 %/h = 10 h
    expect(f).toEqual({ at: T0 + 10 * H, overADay: false });
  });

  it('uses the busier hours', () => {
    const rates = flat.map((r, h) => (h === 0 ? 10 : r)); // midnight hour: 10 %/h
    const f = forecastLevelTime(rates, 50, 30, T0); // 10 % in hour 0, then 5 h at 2 %/h
    expect(f?.at).toBe(T0 + 6 * H);
  });

  it('rounds to 10 minutes and says when it is more than a day away', () => {
    expect(forecastLevelTime(flat, 31, 30, T0)?.at).toBe(T0 + 30 * 60_000);
    expect(
      forecastLevelTime(
        flat.map(() => 0.5),
        95,
        30,
        T0,
      )?.overADay,
    ).toBe(true);
  });

  it('has nothing to say without data, at the target, or with no use', () => {
    expect(forecastLevelTime(null, 80, 30, T0)).toBeNull();
    expect(forecastLevelTime(flat, 30, 30, T0)).toBeNull();
    expect(
      forecastLevelTime(
        flat.map(() => 0),
        80,
        30,
        T0,
      ),
    ).toBeNull();
  });
});
