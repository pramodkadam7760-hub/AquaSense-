import { minutesToNextFill } from '@/lib/scheduleText';
import { schedulesKey as keyOf } from '@/lib/scheduleText';
import type { Schedule } from '@/types/aquasense';

// 2026-11-23 is a Monday. 00:00 IST = 2026-11-22T18:30:00Z.
const MON_0000_IST = Date.UTC(2026, 10, 22, 18, 30);
const at = (dayOffset: number, h: number, m = 0) =>
  MON_0000_IST + dayOffset * 86_400_000 + (h * 60 + m) * 60_000;

const fill = (time: string, days: number[], enabled = true): Schedule => ({
  id: `f${time}`,
  type: 'fill',
  enabled,
  days,
  time,
  updatedAt: 0,
});
const pause = (from: string, to: string, days: number[]): Schedule => ({
  id: `p${from}`,
  type: 'pause',
  enabled: true,
  days,
  from,
  to,
  updatedAt: 0,
});

describe('minutesToNextFill', () => {
  it('finds a fill later today', () => {
    expect(minutesToNextFill([fill('06:00', [1, 2, 3, 4, 5, 6, 7])], at(0, 5, 30))).toBe(30);
  });
  it('rolls to the next allowed day', () => {
    // Saturday 07:00 -> next Mon–Fri fill is Monday 06:00 = 47 h later
    expect(minutesToNextFill([fill('06:00', [1, 2, 3, 4, 5])], at(5, 7))).toBe(47 * 60);
  });
  it('skips fills inside quiet hours and disabled fills', () => {
    const s = [
      fill('23:00', [1, 2, 3, 4, 5, 6, 7]),
      fill('07:00', [1], false),
      pause('22:00', '05:30', [1, 2, 3, 4, 5, 6, 7]),
    ];
    expect(minutesToNextFill(s, at(0, 8))).toBeNull();
  });
});

describe('schedulesKey', () => {
  it('is "<entries>:<newest updatedAt>", "0:0" for none (same as the controller)', () => {
    expect(keyOf([])).toBe('0:0');
    expect(keyOf([{ updatedAt: 5 }, { updatedAt: 1764812345678 }, { updatedAt: 9 }])).toBe(
      '3:1764812345678',
    );
  });
});
