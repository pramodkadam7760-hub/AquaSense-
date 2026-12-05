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

function parseAuthTime(value) {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Build dashboard summaries for signed-in human accounts (excluding `device_*` controller logins). */
export function summarizeAuthUsers(rawUsers, devices = []) {
  const ownedByUid = new Map();
  for (const device of devices) {
    if (!device?.ownerUid) continue;
    let list = ownedByUid.get(device.ownerUid);
    if (!list) {
      list = [];
      ownedByUid.set(device.ownerUid, list);
    }
    list.push({ id: device.id, name: device.name, online: device.online === true });
  }

  const users = [];
  for (const user of rawUsers ?? []) {
    if (!user?.uid || user.uid.startsWith('device_')) continue;
    const providerData = Array.isArray(user.providerData) ? user.providerData : [];
    const googleInfo = providerData.find((item) => item?.providerId === 'google.com') ?? null;
    const providers = [...new Set(providerData.map((item) => item?.providerId).filter(Boolean))];
    users.push({
      uid: user.uid,
      displayName: user.displayName || googleInfo?.displayName || null,
      email: user.email || googleInfo?.email || null,
      providers,
      googleUid: googleInfo?.uid || null,
      emailVerified: user.emailVerified === true,
      createdAt: parseAuthTime(user.metadata?.creationTime),
      lastSignInAt: parseAuthTime(user.metadata?.lastSignInTime),
      disabled: user.disabled === true,
      isAdmin: user.customClaims?.admin === true,
      devices: ownedByUid.get(user.uid) ?? [],
    });
  }

  return users.sort(
    (a, b) =>
      (b.lastSignInAt ?? 0) - (a.lastSignInAt ?? 0) ||
      (b.createdAt ?? 0) - (a.createdAt ?? 0) ||
      String(a.email || a.uid).localeCompare(String(b.email || b.uid)),
  );
}

/** Compare two semantic versions like "1.9.0" vs "1.8.6". */
export function compareVersions(a, b) {
  const left = String(a ?? '').split('.').map((n) => parseInt(n, 10) || 0);
  const right = String(b ?? '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

function intInRange(value, min, max, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    return { error: `${label} must be a whole number between ${min} and ${max}.` };
  }
  return { value: n };
}

function numInRange(value, min, max, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    return { error: `${label} must be between ${min} and ${max}.` };
  }
  return { value: Math.round(n * 10) / 10 };
}

/** Validate complete controller + dry-run + info settings matching firmware & RTDB rules. */
export function validateAdminSettingsPayload(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Missing settings body.' };

  const fullCm = numInRange(body.fullCm, 25, 780, 'Full distance (cm)');
  if (fullCm.error) return { ok: false, error: fullCm.error };
  const emptyCm = numInRange(body.emptyCm, 45, 800, 'Empty distance (cm)');
  if (emptyCm.error) return { ok: false, error: emptyCm.error };
  if (emptyCm.value < fullCm.value + 20) {
    return { ok: false, error: 'Empty distance must be at least 20 cm more than full distance.' };
  }

  const startPct = intInRange(body.startPct, 5, 80, 'Start level (%)');
  if (startPct.error) return { ok: false, error: startPct.error };
  const stopPct = intInRange(body.stopPct, 50, 100, 'Stop level (%)');
  if (stopPct.error) return { ok: false, error: stopPct.error };
  if (stopPct.value < startPct.value + 15) {
    return { ok: false, error: 'Stop level must be at least 15% above start level.' };
  }

  if (typeof body.autoRefill !== 'boolean') {
    return { ok: false, error: 'Auto refill must be true or false.' };
  }

  const minOffSec = intInRange(body.minOffSec, 30, 1800, 'Rest time (sec)');
  if (minOffSec.error) return { ok: false, error: minOffSec.error };
  const maxRunMin = intInRange(body.maxRunMin, 3, 240, 'Max run time (min)');
  if (maxRunMin.error) return { ok: false, error: maxRunMin.error };

  const noRiseMin = intInRange(body.noRiseMin, 2, 30, 'Dry-run check window (min)');
  if (noRiseMin.error) return { ok: false, error: noRiseMin.error };
  if (noRiseMin.value >= maxRunMin.value) {
    return { ok: false, error: 'Dry-run check window must be less than max run time.' };
  }
  const noRisePct = intInRange(body.noRisePct, 1, 20, 'Dry-run minimum rise (%)');
  if (noRisePct.error) return { ok: false, error: noRisePct.error };

  const linkTimeoutSec = intInRange(body.linkTimeoutSec, 20, 600, 'Running link timeout (sec)');
  if (linkTimeoutSec.error) return { ok: false, error: linkTimeoutSec.error };
  const nodeOfflineSec = intInRange(body.nodeOfflineSec, 60, 3600, 'Sensor offline timeout (sec)');
  if (nodeOfflineSec.error) return { ok: false, error: nodeOfflineSec.error };
  const restoreDelaySec = intInRange(body.restoreDelaySec, 30, 600, 'Power-restore delay (sec)');
  if (restoreDelaySec.error) return { ok: false, error: restoreDelaySec.error };

  let infoPatch = null;
  if (body.name !== undefined || body.tankLitres !== undefined) {
    infoPatch = {};
    if (body.name !== undefined) {
      const name = String(body.name ?? '').trim();
      if (name.length < 1 || name.length > 40) {
        return { ok: false, error: 'Tank name must be 1 to 40 characters.' };
      }
      infoPatch.name = name;
    }
    if (body.tankLitres !== undefined) {
      const tankLitres = intInRange(body.tankLitres, 100, 100000, 'Tank capacity (L)');
      if (tankLitres.error) return { ok: false, error: tankLitres.error };
      infoPatch.tankLitres = tankLitres.value;
    }
  }

  return {
    ok: true,
    infoPatch,
    config: {
      fullCm: fullCm.value,
      emptyCm: emptyCm.value,
      startPct: startPct.value,
      stopPct: stopPct.value,
      autoRefill: body.autoRefill,
      minOffSec: minOffSec.value,
      maxRunMin: maxRunMin.value,
    },
    adminConfig: {
      noRiseMin: noRiseMin.value,
      noRisePct: noRisePct.value,
      linkTimeoutSec: linkTimeoutSec.value,
      nodeOfflineSec: nodeOfflineSec.value,
      restoreDelaySec: restoreDelaySec.value,
    },
  };
}
