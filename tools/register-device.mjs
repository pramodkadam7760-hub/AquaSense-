#!/usr/bin/env node
// Registers a controller: the customer can add it in the app ("Add tank") and the controller can
// sign in to Firebase. No server needed (Spark plan).
//
//   node tools/register-device.mjs AQS-0A1B2C                      # new claim code + controller login
//   node tools/register-device.mjs AQS-0A1B2C ABC12345             # use this claim code (already printed)
//   node tools/register-device.mjs AQS-0A1B2C --project aquasense-prod
//   node tools/register-device.mjs AQS-0A1B2C --login-only         # new controller login, claim untouched
//
// Writes claimCodes/{id} (secret: no app user can read it) and devices/{id}/public
// { exists: true, claimed: false }. Creates the Firebase Auth account `device_{id}` that the
// controller firmware signs in with (docs/AQUASENSE_SPEC.md section 12), then prints:
//   - the label: controller ID, claim code, hotspot (setup Wi-Fi) password
//   - one `provision ...` line to paste into the controller's Serial console at the factory.
// Running it again gives the controller a new login password: provision the controller again.
// Uses the Firebase CLI login (`npx firebase-tools login`). Default project: .firebaserc.
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEVICE_ID_RE = /^AQS-[0-9A-F]{6}$/; // same as src/lib/validation.ts
const CLAIM_CODE_RE = /^[A-Za-z0-9]{8}$/;
// Capitals and digits only: the app's claim field types in capitals. No 0/O, 1/I: easy to read.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const pIdx = args.indexOf('--project');
let project = pIdx >= 0 ? args[pIdx + 1] : undefined;
if (pIdx >= 0) args.splice(pIdx, 2);
const force = args.includes('--force');
const loginOnly = args.includes('--login-only');
const [rawId, rawCode] = args.filter((a) => !a.startsWith('--'));

const id = (rawId ?? '').trim().toUpperCase();
if (!DEVICE_ID_RE.test(id)) {
  fail('Usage: node tools/register-device.mjs AQS-XXXXXX [CODE] [--project id] [--login-only]');
}
// A code given by hand is stored in capitals: the app turns whatever is typed into capitals.
const code =
  rawCode?.replace(/[\s-]/g, '').toUpperCase() ??
  Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
if (!CLAIM_CODE_RE.test(code)) fail('The claim code must be exactly 8 letters or digits.');

// Which Firebase project, and is it Production? The controller firmware has both built in
// (firmware/controller/cloud_config.h) and is told which one to use by `provision`.
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
project ??= readJson('.firebaserc').projects?.default;
if (!project) fail('No Firebase project: pass --project or set a default in .firebaserc.');
const prodFile = 'firebase/prod/google-services.json';
const prodProject = existsSync(join(ROOT, prodFile))
  ? readJson(prodFile).project_info.project_id
  : null;
const env = project === prodProject ? 'prod' : 'dev';

const cli = (...a) =>
  execFileSync('npx', ['--yes', 'firebase-tools', ...a, '--project', project], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const firstLine = (e) => String(e?.stderr || e?.message || e).split('\n')[0];
let retired;
try {
  retired = JSON.parse(cli('database:get', `/retiredControllers/${id}`) || 'null');
} catch (e) {
  fail(`Could not verify whether ${id} is retired: ${firstLine(e)}`);
}
if (retired === true) {
  fail(`${id} was permanently retired. Register a new controller ID instead.`);
}

const dir = mkdtempSync(join(tmpdir(), 'aqs-register-'));
try {
  // 1. Claim code + public flags (skipped with --login-only)
  if (!loginOnly) {
    // Don't silently reset a tank someone already owns.
    let current = null;
    try {
      current = JSON.parse(cli('database:get', `/devices/${id}/public`) || 'null');
    } catch {
      current = null;
    }
    if (current?.claimed === true && !force) {
      fail(
        `${id} is already claimed by a customer. Use --login-only to give its controller a new ` +
          'login, or --force only if you are re-labelling it.',
      );
    }
    const file = join(dir, 'update.json');
    writeFileSync(
      file,
      JSON.stringify({
        [`claimCodes/${id}`]: code,
        [`devices/${id}/public/exists`]: true,
        [`devices/${id}/public/claimed`]: current?.claimed === true,
      }),
    );
    try {
      cli('database:update', '/', file, '--force');
    } catch (e) {
      fail(`Could not write to the database: ${firstLine(e)}`);
    }
  }

  // 2. Controller login: Firebase Auth account uid `device_{id}` with a random password.
  // `auth:import` sets the uid (normal sign-up cannot), so only this account passes the rules.
  // The password is lowercase hex because the controller's Serial console lowercases input.
  const password = randomBytes(16).toString('hex');
  const hashKey = randomBytes(32);
  const salt = randomBytes(16);
  const hash = createHmac('sha256', hashKey)
    .update(Buffer.concat([Buffer.from(password), salt]))
    .digest();
  const users = join(dir, 'users.json');
  writeFileSync(
    users,
    JSON.stringify({
      users: [
        {
          localId: `device_${id}`,
          email: `${id.toLowerCase()}@devices.aquasense.invalid`,
          emailVerified: true,
          passwordHash: hash.toString('base64'),
          salt: salt.toString('base64'),
        },
      ],
    }),
  );
  try {
    const out = cli(
      'auth:import',
      users,
      '--hash-algo=HMAC_SHA256',
      `--hash-key=${hashKey.toString('base64')}`,
      '--hash-input-order=PASSWORD_FIRST',
    );
    if (!/Imported successfully/.test(out))
      fail(`Could not create the controller login: ${out.trim()}`);
  } catch (e) {
    fail(`Could not create the controller login: ${firstLine(e)}`);
  }

  // 3. Setup hotspot password (printed on the label; not the claim code, not the login)
  const hotspot = randomBytes(8).toString('hex');

  console.log(`✔ Registered ${id} in ${project} (${env})`);
  console.log('');
  console.log('  Label (and QR code):');
  console.log(`    Device ID       : ${id}`);
  if (!loginOnly) console.log(`    Claim code      : ${code}`);
  console.log(`    Setup Wi-Fi     : AquaSense-${id.slice(4)}`);
  console.log(`    Setup password  : ${hotspot}`);
  if (!loginOnly) {
    // The app reads all three: claim the tank and join the setup Wi-Fi without typing
    console.log(`    QR code text    : ${JSON.stringify({ deviceId: id, claim: code, hotspot })}`);
  }
  console.log('');
  console.log("  Controller Serial console (paste, then 'reboot'):");
  console.log(`    provision ${id.toLowerCase()} ${hotspot} ${env} ${password}`);
  console.log('');
  console.log('  Keep the claim code and the provision line private. The provision line is the');
  console.log("  controller's Firebase password: never print it on a label.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
