#!/usr/bin/env node
'use strict';
// Run through the user systemd manager to obtain the same process view as Desktop.
// This helper is restricted to the two isolated pilot profiles.
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { processEntries, ownedRoots, DESKTOP } = require('../lib/codex-instances');
const { readThreadDatabase } = require('../lib/codex-center-threads');
const [command, profile, threadId] = process.argv.slice(2);
if (!['inspect', 'focus', 'verify', 'open'].includes(command) || !['a', 'b'].includes(profile)) {
  console.error('Usage: desktop-pilot-check.js inspect|focus|verify|open a|b [THREAD_ID]');
  process.exit(64);
}
const base = path.join(os.homedir(), '.local/share/codex-status-dev/desktop-pilot', profile);
const record = { instanceId: profile, codexHome: path.join(base, 'codex'), desktopProfile: path.join(base, 'electron') };
const roots = () => ownedRoots(record, processEntries());
let initial = roots();
const threads = readThreadDatabase(record.codexHome).rows || [];
if (command === 'inspect') {
  console.log(JSON.stringify({ profile, verifiedRoots: initial.length, threadIds: threads.map(t => t.id) }));
  process.exit(0);
}
function fail(reason) { console.error(reason); process.exit(1); }
if (command !== 'focus' && (!/^[A-Za-z0-9._:-]{1,200}$/.test(threadId || '') || !threads.some(t => t.id === threadId))) {
  fail('THREAD_NOT_IN_PILOT_PROFILE');
}
if (command === 'open' && initial.length === 0) {
  const started = spawnSync(path.join(__dirname, 'desktop-pilot'), ['start', profile], { timeout: 15000, stdio: 'ignore' });
  if (started.status !== 0) fail('PROFILE_START_FAILED');
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    initial = roots();
    if (initial.length > 1) fail('PROFILE_ROOT_AMBIGUOUS_OR_STOPPED');
    if (initial.length === 1) {
      const windows = spawnSync('wmctrl', ['-lp'], { encoding: 'utf8', timeout: 5000 });
      const matches = String(windows.stdout).split('\n').filter(line => {
        const match = line.match(/^0x[0-9a-fA-F]+\s+\d+\s+(\d+)(?:\s|$)/);
        return match && Number(match[1]) === initial[0].pid;
      });
      if (matches.length === 1) break;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
}
if (initial.length !== 1) fail('PROFILE_ROOT_AMBIGUOUS_OR_STOPPED');
const root = initial[0];
function unchanged() {
  const current = roots();
  return current.length === 1 && current[0].pid === root.pid && current[0].startTicks === root.startTicks;
}
function windowId() {
  const result = spawnSync('wmctrl', ['-lp'], { encoding: 'utf8', timeout: 5000 });
  if (result.status !== 0) fail('WINDOW_LIST_UNAVAILABLE');
  const matches = String(result.stdout).split('\n').map(line => line.match(/^(0x[0-9a-fA-F]+)\s+\d+\s+(\d+)(?:\s|$)/))
    .filter(m => m && Number(m[2]) === root.pid);
  if (matches.length !== 1) fail('WINDOW_AMBIGUOUS_OR_MISSING');
  return matches[0][1];
}
function verify() {
  if (!unchanged()) fail('PROFILE_CHANGED');
  const result = spawnSync('/usr/bin/python3', [path.join(__dirname, 'desktop-pilot-verify.py'), String(root.pid), threadId, profile],
    { encoding: 'utf8', timeout: 10000 });
  return result.status === 0 && result.stdout.trim() === 'VERIFIED' && unchanged();
}
if (command === 'verify') { if (!verify()) fail('THREAD_NOT_VERIFIED'); console.log('VERIFIED'); process.exit(0); }
const window = windowId();
if (!unchanged()) fail('PROFILE_CHANGED');
if (spawnSync('wmctrl', ['-i', '-a', window], { timeout: 5000 }).status !== 0) fail('FOCUS_FAILED');
if (command === 'focus') { console.log('FOCUSED'); process.exit(0); }
if (!unchanged()) fail('PROFILE_CHANGED');
const env = { ...process.env, HOME: path.join(base, 'home'), CODEX_HOME: record.codexHome,
  CODEX_ELECTRON_USER_DATA_PATH: record.desktopProfile, XDG_CONFIG_HOME: path.join(base, 'config'),
  XDG_CACHE_HOME: path.join(base, 'cache'), XDG_DATA_HOME: path.join(base, 'data') };
const dispatch = spawnSync(DESKTOP, ['--user-data-dir=' + record.desktopProfile, 'codex://threads/' + encodeURIComponent(threadId)],
  { env, stdio: 'ignore', timeout: 15000 });
if (dispatch.status !== 0) fail('DISPATCH_UNVERIFIED');
const deadline = Date.now() + 15000;
while (Date.now() < deadline) {
  if (verify()) { console.log('VERIFIED'); process.exit(0); }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
}
fail('THREAD_NOT_VERIFIED');
