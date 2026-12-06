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
export function summarizeAuthUsers(rawUsers, devices = [], usersMeta = {}) {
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
    const meta = usersMeta?.[user.uid] && typeof usersMeta[user.uid] === 'object' ? usersMeta[user.uid] : {};
    const appMeta = meta.appVersion && typeof meta.appVersion === 'object' ? meta.appVersion : null;
    const pushTokens = meta.pushTokens && typeof meta.pushTokens === 'object' ? meta.pushTokens : {};
    const pushPhoneCount = Object.values(pushTokens).filter(
      (record) => typeof record?.token === 'string' && record.token.startsWith('ExponentPushToken['),
    ).length;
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
      appVersion: appMeta?.version
        ? {
            version: String(appMeta.version),
            updateId: appMeta.updateId ? String(appMeta.updateId) : null,
            channel: appMeta.channel ? String(appMeta.channel) : null,
            platform: appMeta.platform ? String(appMeta.platform) : null,
            updatedAt: Number.isFinite(appMeta.updatedAt) ? appMeta.updatedAt : null,
          }
        : null,
      pushPhoneCount,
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

/** Validate installer-only settings (dry-run & sensor/power timings) matching firmware rules. */
export function validateAdminSettingsPayload(body, maxRunMin = null) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Missing settings body.' };

  const noRiseMin = intInRange(body.noRiseMin, 2, 30, 'Dry-run check window (min)');
  if (noRiseMin.error) return { ok: false, error: noRiseMin.error };
  if (Number.isFinite(maxRunMin) && maxRunMin >= 3 && noRiseMin.value >= maxRunMin) {
    return {
      ok: false,
      error: `Dry-run check window must be less than the controller's max run time (${maxRunMin} min).`,
    };
  }
  const noRisePct = intInRange(body.noRisePct, 1, 20, 'Dry-run minimum rise (%)');
  if (noRisePct.error) return { ok: false, error: noRisePct.error };

  const linkTimeoutSec = intInRange(body.linkTimeoutSec, 20, 600, 'Running link timeout (sec)');
  if (linkTimeoutSec.error) return { ok: false, error: linkTimeoutSec.error };
  const nodeOfflineSec = intInRange(body.nodeOfflineSec, 60, 3600, 'Sensor offline timeout (sec)');
  if (nodeOfflineSec.error) return { ok: false, error: nodeOfflineSec.error };
  const restoreDelaySec = intInRange(body.restoreDelaySec, 30, 600, 'Power-restore delay (sec)');
  if (restoreDelaySec.error) return { ok: false, error: restoreDelaySec.error };

  return {
    ok: true,
    adminConfig: {
      noRiseMin: noRiseMin.value,
      noRisePct: noRisePct.value,
      linkTimeoutSec: linkTimeoutSec.value,
      nodeOfflineSec: nodeOfflineSec.value,
      restoreDelaySec: restoreDelaySec.value,
    },
  };
}

const JOIN_DEVICE_RE = /^AQS-[0-9A-F]{6}$/;
const JOIN_CODE_RE = /^[A-Z0-9]{8}$/;

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Render the public `/join?id=AQS-XXXXXX&code=XXXXXXXX` landing page that opens
 * the installed AquaSense app cleanly (and offers the backup manual code + APK link).
 */
export function renderJoinPageHtml(searchParams, options = {}) {
  const rawId = typeof searchParams?.get === 'function' ? searchParams.get('id') : searchParams?.id;
  const rawCode =
    typeof searchParams?.get === 'function' ? searchParams.get('code') : searchParams?.code;
  const rawApp =
    typeof searchParams?.get === 'function' ? searchParams.get('app') : searchParams?.app;

  const deviceId = String(rawId ?? '').trim().toUpperCase();
  const code = String(rawCode ?? '').replace(/[\s-]/g, '').toUpperCase();
  const isDev = String(rawApp ?? '').trim().toLowerCase() === 'dev';
  const valid = JOIN_DEVICE_RE.test(deviceId) && JOIN_CODE_RE.test(code);
  const apkUrl = options.apkUrl || '/download/aquasense-dev.apk';

  const roleLabel =
    valid && code[0] === 'C'
      ? 'Control (pump + view)'
      : valid && code[0] === 'V'
        ? 'View only'
        : null;

  const query = `id=${encodeURIComponent(deviceId)}&code=${encodeURIComponent(code)}`;
  const primaryScheme = isDev ? 'aquasense-dev' : 'aquasense';
  const altScheme = isDev ? 'aquasense' : 'aquasense-dev';
  const primaryUrl = `${primaryScheme}://join?${query}`;
  const altUrl = `${altScheme}://join?${query}`;
  const altLabel = isDev ? 'Open in Production app' : 'Open in AquaSense Dev';

  const body = valid
    ? `
      <div class="pill">${escapeHtml(roleLabel ?? 'Shared access')}</div>
      <h1>Join AquaSense tank</h1>
      <p class="sub">Tap below to open AquaSense and add this tank to your account.</p>
      <a class="btn primary" id="open-btn" href="${escapeHtml(primaryUrl)}">Open in AquaSense</a>
      <div class="meta">
        <div><span>Controller ID</span><strong>${escapeHtml(deviceId)}</strong></div>
        <div><span>Share code</span><strong>${escapeHtml(code)}</strong></div>
      </div>
      <div class="steps">
        Or open the app manually: <strong>Add tank → Join a shared tank</strong> and enter the ID and code above.
      </div>
      <div class="links">
        <a class="btn secondary" href="${escapeHtml(apkUrl)}">Download Android app</a>
        <a class="alt" href="${escapeHtml(altUrl)}">${escapeHtml(altLabel)}</a>
      </div>
      <script>
        (function () {
          var target = ${JSON.stringify(primaryUrl)};
          if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
            setTimeout(function () { window.location.href = target; }, 220);
          }
        })();
      </script>`
    : `
      <h1>Invalid invite link</h1>
      <p class="sub">Ask the tank owner to send a fresh invite link or scan their Family sharing QR code from inside AquaSense.</p>
      <div class="steps">
        In AquaSense, go to <strong>Add tank → Join a shared tank</strong> to enter a Controller ID and 8-character code manually.
      </div>
      <div class="links">
        <a class="btn secondary" href="${escapeHtml(apkUrl)}">Download Android app</a>
      </div>`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Join AquaSense Tank</title>
  <link rel="icon" type="image/png" href="/favicon.png" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: linear-gradient(160deg, #eff6ff 0%, #f8fafc 55%, #e0f2fe 100%);
      color: #0f172a;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: #ffffff;
      border-radius: 24px;
      padding: 28px 24px;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.1);
      text-align: center;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 18px;
      font-weight: 700;
      font-size: 18px;
      color: #0284c7;
    }
    .brand img { width: 32px; height: 32px; border-radius: 8px; }
    .pill {
      display: inline-block;
      padding: 6px 12px;
      border-radius: 999px;
      background: #e0f2fe;
      color: #0369a1;
      font-size: 13px;
      font-weight: 600;
      margin-bottom: 10px;
    }
    h1 { margin: 0 0 8px; font-size: 24px; }
    .sub { margin: 0 0 22px; color: #475569; font-size: 15px; line-height: 1.45; }
    .btn {
      display: block;
      width: 100%;
      padding: 14px 18px;
      border-radius: 14px;
      text-decoration: none;
      font-weight: 600;
      font-size: 16px;
    }
    .btn.primary { background: #0284c7; color: #ffffff; margin-bottom: 16px; }
    .btn.secondary { background: #f1f5f9; color: #0f172a; font-size: 14px; padding: 12px; }
    .meta {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 12px;
      margin-bottom: 14px;
    }
    .meta span { display: block; font-size: 12px; color: #64748b; margin-bottom: 2px; }
    .meta strong { font-size: 15px; letter-spacing: 0.4px; }
    .steps { font-size: 13px; color: #64748b; line-height: 1.45; margin-bottom: 18px; }
    .links { display: flex; flex-direction: column; gap: 10px; align-items: center; }
    .alt { font-size: 13px; color: #0284c7; text-decoration: none; margin-top: 2px; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand"><img src="/favicon.png" alt="AquaSense" /><span>AquaSense</span></div>
    ${body}
  </main>
</body>
</html>`;

  return { valid, html };
}

const APP_UPDATE_COPY = {
  en: {
    title: 'AquaSense update ready',
    body: 'Open AquaSense to update automatically.',
  },
  hi: {
    title: 'AquaSense अपडेट तैयार है',
    body: 'नया अपडेट अपने आप पाने के लिए AquaSense खोलें।',
  },
  kn: {
    title: 'AquaSense ಅಪ್‌ಡೇಟ್ ಸಿದ್ಧವಾಗಿದೆ',
    body: 'ಹೊಸ ಅಪ್‌ಡೇಟ್ ಪಡೆಯಲು AquaSense ತೆರೆಯಿರಿ.',
  },
};

/** Build deduplicated Expo push messages to nudge all registered user/family phones to update the app. */
export function buildAppUpdatePushTargets(usersData = {}, { note = '', requestedAt = Date.now() } = {}) {
  const targets = [];
  const seenTokens = new Set();
  const cleanNote = String(note ?? '').trim();

  for (const [uid, user] of Object.entries(usersData ?? {})) {
    if (!user || typeof user !== 'object') continue;
    const locale = APP_UPDATE_COPY[user.notificationLocale] ? user.notificationLocale : 'en';
    const copy = APP_UPDATE_COPY[locale];
    for (const [tokenKey, record] of Object.entries(user.pushTokens ?? {})) {
      const token = record?.token;
      if (typeof token !== 'string' || !token.startsWith('ExponentPushToken[')) continue;
      if (seenTokens.has(token)) continue;
      seenTokens.add(token);
      targets.push({
        uid,
        tokenKey,
        message: {
          to: token,
          sound: 'default',
          title: copy.title,
          body: cleanNote || copy.body,
          priority: 'high',
          channelId: 'aquasense-alerts',
          data: { appUpdate: true, requestedAt, route: '/' },
        },
      });
    }
  }

  return targets;
}
