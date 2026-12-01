#!/usr/bin/env node
// Registers a controller so a customer can add it in the app ("Add tank") — no server needed.
//
//   node tools/register-device.mjs AQS-0A1B2C            # makes a new 8-character claim code
//   node tools/register-device.mjs AQS-0A1B2C Abc12345   # uses this code (e.g. already printed)
//   node tools/register-device.mjs AQS-0A1B2C --project aquasense-prod
//
// Writes claimCodes/{id} (secret: no app user can read it) and devices/{id}/public
// { exists: true, claimed: false }, then prints the ID + code for the label / QR code.
// Uses the Firebase CLI login (`npx firebase-tools login`). Default project: .firebaserc.
import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DEVICE_ID_RE = /^AQS-[0-9A-F]{6}$/; // same as src/lib/validation.ts
const CLAIM_CODE_RE = /^[A-Za-z0-9]{8}$/;
// No 0/O, 1/l/I: easy to read off a label. Still matches CLAIM_CODE_RE.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const pIdx = args.indexOf('--project');
const project = pIdx >= 0 ? args[pIdx + 1] : undefined;
if (pIdx >= 0) args.splice(pIdx, 2);
const force = args.includes('--force');
const [rawId, rawCode] = args.filter((a) => a !== '--force');

const id = (rawId ?? '').trim().toUpperCase();
if (!DEVICE_ID_RE.test(id)) fail('Usage: node tools/register-device.mjs AQS-XXXXXX [CODE] [--project id]');
const code = rawCode ?? Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
if (!CLAIM_CODE_RE.test(code)) fail('The claim code must be exactly 8 letters or digits.');

const cli = (...a) =>
  execFileSync('npx', ['--yes', 'firebase-tools', ...a, ...(project ? ['--project', project] : [])], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

// Don't silently reset a tank someone already owns.
let current = null;
try {
  current = JSON.parse(cli('database:get', `/devices/${id}/public`) || 'null');
} catch {
  current = null;
}
if (current?.claimed === true && !force) {
  fail(`${id} is already claimed by a customer. Use --force only if you are re-labelling it.`);
}

const dir = mkdtempSync(join(tmpdir(), 'aqs-register-'));
try {
  const file = join(dir, 'update.json');
  writeFileSync(
    file,
    JSON.stringify({
      [`claimCodes/${id}`]: code,
      [`devices/${id}/public/exists`]: true,
      [`devices/${id}/public/claimed`]: current?.claimed === true ? true : false,
    }),
  );
  cli('database:update', '/', file, '--force');
} catch (e) {
  fail(`Could not write to the database: ${String(e?.stderr || e?.message || e).split('\n')[0]}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`✔ Registered ${id}`);
console.log(`  Device ID : ${id}`);
console.log(`  Claim code: ${code}`);
console.log('  Print both on the controller label (and in the QR code). Keep the code private.');
