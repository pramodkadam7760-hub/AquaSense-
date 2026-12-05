function istDateKey(timestamp) {
  return new Date(timestamp + 330 * 60_000).toISOString().slice(0, 10);
}

/** Estimate daily water filled from completed pump-run level rises and tank capacity. */
export function waterAnalytics(rawEvents, tankLitres, now) {
  const events = Object.values(rawEvents ?? {})
    .filter((event) => event && Number.isFinite(event.at))
    .sort((a, b) => a.at - b.at);
  const fills = [];
  let open = null;
  for (const event of events) {
    if (event.type === 'motor_on') {
      open = event;
    } else if (event.type === 'motor_off') {
      const from = Number.isFinite(open?.levelPct) ? open.levelPct : null;
      const to = Number.isFinite(event.levelPct) ? event.levelPct : null;
      fills.push({
        at: event.at,
        litres: from == null || to == null || !tankLitres
          ? 0
          : Math.max(0, to - from) * tankLitres / 100,
        runSec: Number(event.ranSec) || 0,
      });
      open = null;
    }
  }

  const shifted = new Date(now + 330 * 60_000);
  const todayStart = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  const dayKeys = Array.from({ length: 7 }, (_, index) =>
    new Date(todayStart - (6 - index) * 86400000).toISOString().slice(0, 10),
  );
  const daily = dayKeys.map((date) => ({ date, litres: 0, fills: 0, runSec: 0 }));
  const dayByKey = new Map(daily.map((day) => [day.date, day]));
  for (const fill of fills) {
    const bucket = dayByKey.get(istDateKey(fill.at));
    if (!bucket) continue;
    bucket.litres += fill.litres;
    bucket.fills++;
    bucket.runSec += fill.runSec;
  }
  for (const day of daily) day.litres = Math.round(day.litres);

  const litres = daily.reduce((sum, day) => sum + day.litres, 0);
  const fillsCount = daily.reduce((sum, day) => sum + day.fills, 0);
  const runSec = daily.reduce((sum, day) => sum + day.runSec, 0);
  return {
    tankLitres: Number.isFinite(tankLitres) && tankLitres > 0 ? tankLitres : null,
    days: 7,
    estimatedLitres: litres,
    averageLitresPerDay: Math.round(litres / 7),
    fills: fillsCount,
    pumpRunMinutes: Math.round(runSec / 60),
    daily,
  };
}
