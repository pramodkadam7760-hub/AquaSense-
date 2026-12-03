import {
  costRupees,
  energyKwh,
  formatLitres,
  formatPrice,
  formatRupees,
  summarize,
  usageByDay,
  usagePeriod,
  type UsageDay,
} from '@/lib/usage';
import type { DeviceEvent } from '@/types/aquasense';

// 2026-11-23 is a Monday. 00:00 IST = 2026-11-22T18:30:00Z.
const MON_0000_IST = Date.UTC(2026, 10, 22, 18, 30);
const at = (dayOffset: number, h: number, m = 0) =>
  MON_0000_IST + dayOffset * 86_400_000 + (h * 60 + m) * 60_000;

let n = 0;
const ev = (e: Omit<DeviceEvent, 'id'>): DeviceEvent => ({ id: `e${n++}`, ...e });
/** One fill on `day` at `h`: from → to %, running `min` minutes. */
const fill = (day: number, h: number, from: number, to: number, min: number) => [
  ev({ type: 'motor_on', at: at(day, h), startReason: 'level_low', levelPct: from }),
  ev({
    type: 'motor_off',
    at: at(day, h, min),
    stopReason: 'tank_full',
    ranSec: min * 60,
    levelPct: to,
  }),
];
const day = (litres: number, fills = litres > 0 ? 1 : 0): UsageDay => ({
  dateKey: '',
  dayStart: 0,
  litres,
  runSec: 0,
  fills,
});

describe('usageByDay', () => {
  it('turns each fill into litres on the day it finished', () => {
    const events = [
      ...fill(0, 6, 30, 95, 20),
      ...fill(0, 15, 40, 90, 15),
      ...fill(1, 6, 25, 95, 22),
    ];
    const days = usageByDay(events, at(1, 12), 2, 1000);
    expect(days.map((d) => d.litres)).toEqual([650 + 500, 700]);
    expect(days.map((d) => d.fills)).toEqual([2, 1]);
    expect(days[0]!.runSec).toBe(35 * 60);
  });

  it('counts a fill that ran past midnight on the day it stopped', () => {
    const events = [
      ev({ type: 'motor_on', at: at(0, 23, 40), startReason: 'level_low', levelPct: 30 }),
      ev({
        type: 'motor_off',
        at: at(1, 0, 20),
        stopReason: 'tank_full',
        ranSec: 2400,
        levelPct: 95,
      }),
    ];
    const days = usageByDay(events, at(1, 12), 2, 1000);
    expect(days.map((d) => d.litres)).toEqual([0, 650]);
  });

  it('ignores a pump that is still running, and a fill whose start is unknown adds time only', () => {
    const running = ev({ type: 'motor_on', at: at(0, 9), startReason: 'manual_app', levelPct: 30 });
    const orphan = ev({
      type: 'motor_off',
      at: at(0, 5),
      stopReason: 'tank_full',
      ranSec: 600,
      levelPct: 95,
    });
    const [d] = usageByDay([running, orphan], at(0, 10), 1, 1000);
    expect(d).toMatchObject({ litres: 0, runSec: 600, fills: 1 });
  });

  it('never counts a negative fill', () => {
    const [d] = usageByDay(fill(0, 6, 80, 78, 5), at(0, 12), 1, 1000);
    expect(d!.litres).toBe(0);
  });
});

describe('electricity', () => {
  it('works out units and cost', () => {
    expect(energyKwh(3600, 900)).toBeCloseTo(0.9);
    expect(costRupees(2 * 3600, { pumpWatts: 1000, pricePaise: 700 })).toBeCloseTo(14);
  });
  it('has no cost until the pump size and price are set', () => {
    expect(costRupees(3600, { pumpWatts: null, pricePaise: 700 })).toBeNull();
    expect(costRupees(3600, { pumpWatts: 900 })).toBeNull();
    expect(costRupees(3600, { pumpWatts: 900, pricePaise: 0 })).toBe(0); // free units
  });
});

describe('summarize', () => {
  it('compares with the period before', () => {
    const s = summarize([day(500), day(400), day(200)], [day(400), day(400), day(200)], {});
    expect(s.litres).toBe(1100);
    expect(s.changePct).toBe(10);
    expect(s.avgLitresPerDay).toBe(367);
    expect(s.kwh).toBeNull();
    expect(s.rupees).toBeNull();
  });

  it('does not compare a new tank, and averages from its first fill', () => {
    const s = summarize([day(0), day(0), day(600), day(400)], [day(0), day(0), day(0), day(0)], {});
    expect(s.changePct).toBeNull();
    expect(s.avgLitresPerDay).toBe(500);
  });

  it('needs fills on at least half of the previous days to compare', () => {
    const s = summarize(
      [day(100), day(100), day(100), day(100)],
      [day(0), day(0), day(0), day(50)],
      {},
    );
    expect(s.changePct).toBeNull();
  });

  it('has zeros when nothing happened', () => {
    const s = summarize([day(0), day(0)], [day(0), day(0)], { pumpWatts: 900, pricePaise: 700 });
    expect(s).toMatchObject({ litres: 0, avgLitresPerDay: 0, changePct: null, kwh: 0, rupees: 0 });
  });
});

describe('usagePeriod', () => {
  it('splits into this period and the one before', () => {
    const events = [...fill(0, 6, 30, 80, 10), ...fill(7, 6, 30, 90, 10)];
    const { days, summary } = usagePeriod(events, at(7, 12), 7, 1000, {
      pumpWatts: 900,
      pricePaise: 800,
    });
    expect(days).toHaveLength(7);
    expect(summary.litres).toBe(600);
    expect(summary.kwh).toBeCloseTo(0.15);
    expect(summary.rupees).toBeCloseTo(1.2);
  });
});

describe('formatting', () => {
  it('formats litres and rupees for India', () => {
    expect(formatLitres(1250)).toBe('1,250 L');
    expect(formatLitres(125000)).toBe('125 kL');
    expect(formatRupees(4.5)).toBe('₹4.50');
    expect(formatRupees(1234.4)).toBe('₹1,234');
    expect(formatRupees(0)).toBe('₹0');
    expect(formatPrice(700)).toBe('₹7');
    expect(formatPrice(750)).toBe('₹7.50');
  });
});
