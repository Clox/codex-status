'use strict';
require('./test-isolation');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('DEV installation and rollback preserve state and only use the isolated home', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'center-install-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, 'stub-bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'systemctl'), '#!/bin/sh\ncase "$*" in *is-active*) exit 1;; *) exit 0;; esac\n', { mode: 0o755 });
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: path.join(root, 'config'),
    XDG_CACHE_HOME: path.join(root, 'cache'), XDG_DATA_HOME: path.join(root, 'data'),
    PATH: bin + path.delimiter + process.env.PATH };
  const install = path.resolve(__dirname, '../dev/install-codex-status-dev');
  function run(file, args = []) {
    const r = spawnSync(file, args, { env, encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, r.stderr);
  }
  run(install);
  const base = path.join(root, '.local/share/codex-status-dev');
  const first = fs.realpathSync(path.join(base, 'current'));
  const marker = path.join(base, 'state', 'preferences-marker');
  fs.writeFileSync(marker, 'preserve');
  run(install);
  const second = fs.realpathSync(path.join(base, 'current'));
  assert.notEqual(first, second);
  assert.equal(fs.realpathSync(path.join(base, 'previous')), first);
  run(path.join(base, 'bin/codex-status-dev'), ['rollback']);
  assert.equal(fs.realpathSync(path.join(base, 'current')), first);
  assert.equal(fs.realpathSync(path.join(base, 'previous')), second);
  assert.equal(fs.readFileSync(marker, 'utf8'), 'preserve');
  assert.match(fs.readFileSync(path.join(root, '.local/share/applications/codex-status-dev.desktop'), 'utf8'), /Codex Status DEV/);
});
