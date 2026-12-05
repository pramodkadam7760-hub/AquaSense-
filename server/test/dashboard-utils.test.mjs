import test from 'node:test';
import assert from 'node:assert/strict';

import { waterAnalytics } from '../dashboard-utils.mjs';

const NOW = Date.UTC(2026, 11, 4, 12, 0);

test('estimates seven-day litres from completed fills and configured tank capacity', () => {
  const events = {
    a: { type: 'motor_on', at: NOW - 360_000, levelPct: 20 },
    b: { type: 'motor_off', at: NOW - 60_000, levelPct: 60, ranSec: 300 },
  };

  const result = waterAnalytics(events, 1000, NOW);
  assert.equal(result.tankLitres, 1000);
  assert.equal(result.estimatedLitres, 400);
  assert.equal(result.fills, 1);
  assert.equal(result.pumpRunMinutes, 5);
  assert.equal(result.daily.length, 7);
  assert.equal(result.daily.at(-1).litres, 400);
});

test('groups a late-night UTC fill into the correct India calendar day', () => {
  const at = Date.UTC(2026, 11, 3, 19, 0); // 00:30 on Dec 4 in IST
  const result = waterAnalytics({
    a: { type: 'motor_on', at: at - 60_000, levelPct: 10 },
    b: { type: 'motor_off', at, levelPct: 20, ranSec: 60 },
  }, 500, NOW);

  assert.equal(result.daily.at(-1).date, '2026-12-04');
  assert.equal(result.daily.at(-1).litres, 50);
});

test('does not invent water volume when tank capacity or fill start level is unknown', () => {
  const events = {
    a: { type: 'motor_on', at: NOW - 60_000 },
    b: { type: 'motor_off', at: NOW, levelPct: 80, ranSec: 60 },
  };
  const result = waterAnalytics(events, null, NOW);
  assert.equal(result.tankLitres, null);
  assert.equal(result.estimatedLitres, 0);
  assert.equal(result.fills, 1);
});

test('ignores incomplete pump runs and negative level changes for volume estimates', () => {
  const result = waterAnalytics({
    a: { type: 'motor_on', at: NOW - 100_000, levelPct: 80 },
    b: { type: 'motor_off', at: NOW - 50_000, levelPct: 20, ranSec: 50 },
    c: { type: 'motor_on', at: NOW - 20_000, levelPct: 25 },
  }, 1000, NOW);
  assert.equal(result.estimatedLitres, 0);
  assert.equal(result.fills, 1);
});
