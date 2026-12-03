#!/usr/bin/env node
// Publishes controller firmware for updates over the air (firmware/controller/ota_update.h).
//
//   node tools/release-firmware.mjs dev                 # owners update from the app (More → About)
//   node tools/release-firmware.mjs prod --auto         # controllers also install it by themselves
//   node tools/release-firmware.mjs dev --skip-build    # use the last build (same version)
//   ... --build-path <dir>                              # arduino-cli build folder (default: temp)
//
// 1. reads FW_VERSION from controller.ino and refuses a version that is not newer than the
//    published one (bump FW_VERSION first)
// 2. builds with arduino-cli (Minimal SPIFFS partition, the one with two OTA slots)
// 3. copies it to firmware-releases/firmware/controller-<version>.bin and deploys Firebase Hosting
// 4. checks the file is served unchanged (size, MD5)
// 5. writes the release note /firmware/controller {version, url, size, md5, auto, releasedAt}.
//    Database rules let no app write it; controllers only install exactly that file.
// Uses your Firebase CLI login. firmware-releases/ is not in git.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKETCH = join(ROOT, 'firmware/controller');
const bIdx = process.argv.indexOf('--build-path');
const BUILD = bIdx > 0 ? process.argv[bIdx + 1] : join(tmpdir(), 'aquasense-controller-build');
const PUBLIC = join(ROOT, 'firmware-releases');
const FQBN = 'esp32:esp32:esp32:PartitionScheme=min_spiffs';

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

const args = process.argv.slice(2);
const env = args.find((a) => a === 'dev' || a === 'prod');
if (!env) fail('Usage: node tools/release-firmware.mjs dev|prod [--auto] [--skip-build]');
const auto = args.includes('--auto');
const skipBuild = args.includes('--skip-build');
const project =
  env === 'prod'
    ? readJson('firebase/prod/google-services.json').project_info.project_id
    : readJson('.firebaserc').projects.default;

const version = readFileSync(join(SKETCH, 'controller.ino'), 'utf8').match(
  /#define FW_VERSION\s+"(\d+\.\d+\.\d+)"/,
)?.[1];
if (!version) fail('FW_VERSION not found in firmware/controller/controller.ino');
if (!existsSync(join(SKETCH, 'cloud_config.h')))
  fail('firmware/controller/cloud_config.h is missing');

const cli = (...a) =>
  execFileSync('npx', ['--yes', 'firebase-tools', ...a, '--project', project], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
const newer = (a, b) => {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

// 1. Not older than or equal to what controllers already have
let published = null;
try {
  published = JSON.parse(cli('database:get', '/firmware/controller') || 'null');
} catch {
  published = null;
}
if (published?.version && !newer(version, published.version)) {
  fail(`${project} already publishes ${published.version}. Bump FW_VERSION above it first.`);
}

// 2. Build
const bin = join(BUILD, 'controller.ino.bin');
if (!skipBuild) {
  console.log(`Building controller ${version} (a few minutes)…`);
  try {
    execFileSync('arduino-cli', ['compile', '--fqbn', FQBN, '--build-path', BUILD, SKETCH], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    fail(`Build failed:\n${String(e.stdout || '') + String(e.stderr || '')}`);
  }
}
if (!existsSync(bin)) fail(`No build at ${bin}`);
const image = readFileSync(bin);
if (!image.includes(Buffer.from(version))) fail(`The build does not contain version ${version}`);
const md5 = createHash('md5').update(image).digest('hex');

// 3. Upload with Firebase Hosting
const file = `controller-${version}.bin`;
mkdirSync(join(PUBLIC, 'firmware'), { recursive: true });
copyFileSync(bin, join(PUBLIC, 'firmware', file));
console.log(`Uploading ${file} (${image.length} bytes) to ${project}…`);
try {
  cli('deploy', '--only', 'hosting', '--non-interactive');
} catch (e) {
  fail(
    `Hosting deploy failed: ${String(e.stderr || e.message)
      .split('\n')
      .slice(-6)
      .join('\n')}`,
  );
}
const url = `https://${project}.web.app/firmware/${file}`;

// 4. Served exactly as built?
const res = await fetch(url, { headers: { 'accept-encoding': 'identity' } });
const served = Buffer.from(await res.arrayBuffer());
if (
  !res.ok ||
  served.length !== image.length ||
  createHash('md5').update(served).digest('hex') !== md5
) {
  fail(`${url} is not served correctly (HTTP ${res.status}, ${served.length} bytes)`);
}

// 5. Release note
const note = { version, url, size: image.length, md5, auto, releasedAt: { '.sv': 'timestamp' } };
const tmp = join(tmpdir(), `aqs-release-${process.pid}.json`);
writeFileSync(tmp, JSON.stringify(note));
try {
  cli('database:set', '/firmware/controller', tmp, '--force');
} catch (e) {
  fail(`Could not write the release note: ${String(e.stderr || e.message).split('\n')[0]}`);
} finally {
  rmSync(tmp, { force: true });
}

console.log(`✔ Controller firmware ${version} released on ${project} (${env})`);
console.log(`  ${url}`);
console.log(`  ${image.length} bytes, MD5 ${md5}`);
console.log(
  auto
    ? '  Controllers install it by themselves when the pump is off.'
    : '  Owners install it from More → About → Update controller.',
);
