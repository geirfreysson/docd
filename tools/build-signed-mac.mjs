#!/usr/bin/env node
// A Developer ID signed, notarized and stapled macOS build on this Mac: the same steps as the
// release workflow's macOS job (.github/workflows/release.yml), for building a release
// locally.   npm run dist:signed
//
// Signing identity: the "Developer ID Application" certificate in the login keychain (import
// the .p12 once: double-click it, or `security import DeveloperID.p12 -k login.keychain-db
// -T /usr/bin/codesign`). DOCD_SIGN_IDENTITY picks one when there are several.
//
// Notarization, either of:
//   APPLE_API_KEY=/path/AuthKey_XXXX.p8  APPLE_API_KEY_ID=XXXX  APPLE_API_ISSUER=<uuid>
//   APPLE_KEYCHAIN_PROFILE=<name>   (made once with `xcrun notarytool store-credentials <name>`)
//
// Output: dist/DOCD-<version>-arm64.dmg and dist/mac-arm64/DOCD.app, both verified.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
const fail = (msg) => { console.error(`dist:signed: ${msg}`); process.exit(1); };
const run = (cmd, args, opts = {}) => {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: root, env, ...opts });
  if (r.status !== 0) fail(`${cmd} failed`);
};
const out = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', env }).stdout || '';

if (process.platform !== 'darwin') fail('macOS only.');

// ---------------------------------------------------------------- identity
const ids = [...out('security', ['find-identity', '-v', '-p', 'codesigning']).matchAll(/"Developer ID Application: ([^"]+)"/g)].map((m) => m[1]);
let identity = env.DOCD_SIGN_IDENTITY?.replace(/^Developer ID Application: /, '');
if (identity && !ids.includes(identity)) fail(`DOCD_SIGN_IDENTITY "${identity}" isn't in the keychain. Found: ${ids.join('; ') || 'none'}.`);
if (!identity) {
  if (!ids.length) fail('No "Developer ID Application" certificate in the keychain. Import the .p12 (double-click it), then run this again.');
  if (ids.length > 1) fail(`Several Developer ID identities; pick one with DOCD_SIGN_IDENTITY: ${ids.join('; ')}.`);
  identity = ids[0];
}
console.log(`Signing as: Developer ID Application: ${identity}`);

// ---------------------------------------------------------------- notarization credentials
const profile = env.APPLE_KEYCHAIN_PROFILE;
const apiKey = env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER;
if (!profile && !apiKey) fail('Set APPLE_API_KEY (path to the .p8), APPLE_API_KEY_ID and APPLE_API_ISSUER, or APPLE_KEYCHAIN_PROFILE (xcrun notarytool store-credentials).');
if (apiKey && !fs.existsSync(env.APPLE_API_KEY)) fail(`APPLE_API_KEY: no such file ${env.APPLE_API_KEY} (it is the path to AuthKey_XXXX.p8).`);
const notaryArgs = profile ? ['--keychain-profile', profile]
  : ['--key', env.APPLE_API_KEY, '--key-id', env.APPLE_API_KEY_ID, '--issuer', env.APPLE_API_ISSUER];

// ---------------------------------------------------------------- build, sign, notarize the app
run('node', ['tools/sync-skill.mjs']);
run('node', ['tools/vendor-pi.mjs']);
fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
run('npx', ['electron-builder', '--mac', 'dmg', '--arm64', '--publish', 'never',
  `-c.mac.identity=${identity}`,
  '-c.mac.hardenedRuntime=true',
  '-c.mac.gatekeeperAssess=false',
  '-c.mac.entitlements=build/entitlements.mac.plist',
  '-c.mac.entitlementsInherit=build/entitlements.mac.plist',
  '-c.mac.notarize=true']);

// ---------------------------------------------------------------- notarize and staple the DMG
const dmg = fs.readdirSync(path.join(root, 'dist')).filter((f) => f.endsWith('.dmg')).map((f) => path.join('dist', f))[0];
if (!dmg) fail('electron-builder made no DMG.');
run('xcrun', ['notarytool', 'submit', dmg, ...notaryArgs, '--wait']);
run('xcrun', ['stapler', 'staple', dmg]);

// ---------------------------------------------------------------- verify
const app = 'dist/mac-arm64/DOCD.app';
run('node', ['tools/verify-release-bundle.mjs', `${app}/Contents/Resources`]);
run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
run('spctl', ['--assess', '--type', 'execute', '--verbose=4', app]);
run('xcrun', ['stapler', 'validate', app]);
run('xcrun', ['stapler', 'validate', dmg]);
console.log(`\nSigned, notarized and stapled: ${dmg}`);
