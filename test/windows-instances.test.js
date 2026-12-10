'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { locations, readInstances } = require('../windows/codex-instances');

test('virtualized instances survive a fresh launch with different AppData paths', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-instances-persistence-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const env = { USERPROFILE: temp, APPDATA: path.join(temp, 'roaming'), LOCALAPPDATA: path.join(temp, 'local') };
  const loc = locations(env);
  const legacy = loc.legacyStores[1];
  const original = path.join(legacy.root, 'second');
  fs.mkdirSync(path.join(original, 'codex-home'), { recursive: true });
  fs.mkdirSync(path.join(original, 'desktop-profile'), { recursive: true });
  fs.writeFileSync(path.join(original, 'codex-home', 'auth.json'), '{"test":"preserved"}');
  fs.writeFileSync(path.join(original, 'desktop-profile', 'Local State'), 'profile-state');
  fs.mkdirSync(path.dirname(legacy.registry), { recursive: true });
  fs.writeFileSync(legacy.registry, JSON.stringify({ version: 1, instances: [
    { id: 'second', name: 'Second', codexHome: 'old-logical-path', desktopProfile: 'old-logical-profile' },
  ] }));
  const recovered = readInstances(loc);
  assert.equal(recovered[1].name, 'Second');
  assert.equal(fs.readFileSync(path.join(recovered[1].codexHome, 'auth.json'), 'utf8'), '{"test":"preserved"}');
  assert.equal(fs.readFileSync(path.join(recovered[1].desktopProfile, 'Local State'), 'utf8'), 'profile-state');
  assert.ok(fs.existsSync(path.join(original, 'codex-home', 'auth.json')));
  const nextLaunch = locations({ ...env, APPDATA: path.join(temp, 'different-roaming'), LOCALAPPDATA: path.join(temp, 'different-local') });
  assert.deepEqual(readInstances(nextLaunch).slice(1), recovered.slice(1));
});
