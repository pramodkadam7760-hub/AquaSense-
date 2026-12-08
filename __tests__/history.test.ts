import {
  groupItemsByDay,
  historyItems,
  levelPointsForDay,
  runMinutesByDay,
  weekSummary,
} from '@/lib/history';
import type { DeviceEvent } from '@/types/aquasense';

// 2026-11-23 is a Monday. 00:00 IST = 2026-11-22T18:30:00Z.
const MON_0000_IST = Date.UTC(2026, 10, 22, 18, 30);
const at = (dayOffset: number, h: number, m = 0) =>
  MON_0000_IST + dayOffset * 86_400_000 + (h * 60 + m) * 60_000;

let n = 0;
const ev = (e: Omit<DeviceEvent, 'id'>): DeviceEvent => ({ id: `e${n++}`, ...e });

describe('historyItems', () => {
  it('pairs a start with its stop into one fill', () => {
    const items = historyItems([
      ev({
        type: 'motor_off',
        at: at(0, 6, 14),
        stopReason: 'tank_full',
        ranSec: 840,
        levelPct: 95,
      }),
      ev({ type: 'motor_on', at: at(0, 6), startReason: 'schedule', levelPct: 28 }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'fill',
      startAt: at(0, 6),
      endAt: at(0, 6, 14),
      fromPct: 28,
      toPct: 95,
      ranSec: 840,
      startReason: 'schedule',
      stopReason: 'tank_full',
    });
  });

  it('keeps a running fill and other events as alerts, newest first', () => {
    const items = historyItems([
      ev({ type: 'motor_on', at: at(0, 15), startReason: 'level_low', levelPct: 30 }),
      ev({ type: 'node_offline', at: at(0, 12) }),
      ev({ type: 'motor_on', at: at(0, 6), startReason: 'manual_app', levelPct: 40 }),
      ev({ type: 'motor_off', at: at(0, 6, 10), stopReason: 'sensor', ranSec: 600 }),
    ]);
    expect(items.map((i) => i.kind)).toEqual(['fill', 'alert', 'fill']);
    expect(items[0]).toMatchObject({ kind: 'fill', endAt: null, startReason: 'level_low' });
    expect(items[2]).toMatchObject({ kind: 'fill', stopReason: 'sensor' });
  });

  it('keeps a stop whose start is missing, timed from its run length', () => {
    const items = historyItems([
      ev({ type: 'motor_off', at: at(0, 7), stopReason: 'tank_full', ranSec: 600 }),
    ]);
    expect(items[0]).toMatchObject({ kind: 'fill', startAt: at(0, 6, 50), startReason: null });
  });

  it('groups items by IST day', () => {
    const items = historyItems([
      ev({ type: 'device_boot', at: at(1, 0, 10) }),
      ev({ type: 'device_boot', at: at(0, 23, 50) }),
    ]);
    expect(groupItemsByDay(items).map((g) => g.items.length)).toEqual([1, 1]);
  });
});

describe('week numbers', () => {
  const events = [
    ev({ type: 'motor_off', at: at(0, 6, 14), stopReason: 'tank_full', ranSec: 840 }),
    ev({ type: 'motor_off', at: at(2, 15), stopReason: 'tank_full', ranSec: 600 }),
  ];
  it('sums pump minutes per day', () => {
    const days = runMinutesByDay(events, at(2, 18));
    expect(days).toHaveLength(7);
    expect(days.slice(-3).map((d) => d.runMin)).toEqual([14, 0, 10]);
  });
  it('summarises the week', () => {
    expect(weekSummary(events, at(2, 18))).toEqual({ fills: 2, totalRunMin: 24, avgRunMin: 12 });
  });
});

describe('levelPointsForDay', () => {
  const day = at(5, 0); // Saturday 00:00 IST

  it('keeps only that day, with a level, oldest first', () => {
    const pts = levelPointsForDay(
      [
        ev({ type: 'motor_off', at: at(5, 7), levelPct: 80 }),
        ev({ type: 'motor_on', at: at(5, 6), levelPct: 30 }),
        ev({ type: 'node_offline', at: at(5, 8), levelPct: null }),
        ev({ type: 'motor_on', at: at(4, 23), levelPct: 50 }),
      ],
      day,
      at(6, 1),
      null,
    );
    expect(pts.map((p) => p.pct)).toEqual([30, 80]);
  });

  it('adds the live level for today only', () => {
    const now = at(5, 10);
    expect(levelPointsForDay([], day, now, 64)).toEqual([{ at: now, pct: 64 }]);
    expect(levelPointsForDay([], at(4, 0), now, 64)).toEqual([]);
  });

  it('merges hourly /levels readings for zero-fill days and keeps event points within 10 min', () => {
    const now = at(5, 10);
    const pts = levelPointsForDay(
      [ev({ type: 'motor_on', at: at(5, 8) + 3 * 60_000, levelPct: 28 })],
      day,
      now,
      70,
      { 0: 80, 4: 60, 8: 31, 12: 50 }, // 08:00 is within 10 min of event -> event wins; 12:00 is future -> skipped
    );
    expect(pts.map((p) => p.pct)).toEqual([80, 60, 28, 70]);
  });
});
