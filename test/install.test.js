'use strict';
require('./test-isolation');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const installer = path.join(__dirname, '..', 'install.sh');

test('existing installation verifies and updates payload without changing private state', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-status-install-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const configDir = path.join(home, '.config', 'codex-account-switcher');
  const cacheDir = path.join(home, '.cache', 'codex-account-switcher');
  const binDir = path.join(home, '.local', 'bin');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  const fakeBin = path.join(home, 'fake-bin');
  fs.mkdirSync(fakeBin);
  const launched = path.join(home, 'unexpected-launch');
  for (const name of ['chatgpt', 'systemd-run', 'codex-auth']) {
    const executable = path.join(fakeBin, name);
    fs.writeFileSync(executable, `#!/bin/sh\nprintf '%s\\n' '${name}' >> '${launched}'\nexit 90\n`, { mode: 0o755 });
  }
  const privateFiles = [
    [path.join(configDir, 'accounts.conf'), 'ACCOUNT_1=private\n'],
    [path.join(configDir, 'status-preferences.json'), '{"autoMode":"HEADLESS"}\n'],
    [path.join(cacheDir, 'auto-continue.json'), '{"status":"blocked"}\n'],
    [path.join(cacheDir, 'account-switch.json'), '{"phase":"completed"}\n'],
    [path.join(cacheDir, 'manual-resume.json'), '{"attempts":{}}\n'],
    [path.join(binDir, 'codex-usage-resets'), 'legacy-local-file\n'],
    [path.join(home, '.codex', 'auth.json'), '{"tokens":{"account_id":"test-a"}}\n'],
    [path.join(home, '.codex', 'accounts', 'registry.json'), '{"active_account_key":"test-key"}\n'],
    [path.join(home, '.codex', 'sessions', 'one.json'), 'session\n'],
    [path.join(home, '.codex', 'state_5.sqlite'), 'sqlite\n'],
    [path.join(home, '.codex', 'rollout.jsonl'), 'rollout\n'],
  ];
  for (const [file, content] of privateFiles) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const priorCenterPayloads = [
    [path.join(binDir, 'codex-center'), 'previous-center-cli\n'],
    [path.join(binDir, 'codex-center-open'), 'previous-center-launcher\n'],
    [path.join(home, '.local', 'lib', 'codex-center-service.js'), 'previous-center-service\n'],
    [path.join(home, '.local', 'share', 'codex-status', 'control-center', 'web', 'app.js'), 'previous-center-web\n'],
    [path.join(home, '.config', 'systemd', 'user', 'codex-center.service'), 'previous-center-unit\n'],
    [path.join(home, '.local', 'share', 'applications', 'codex-status-center.desktop'), 'previous-center-desktop\n'],
  ];
  for (const [file, content] of priorCenterPayloads) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined,
    CODEX_STATUS_PREFERENCES: undefined, CODEX_AUTO_CONTINUE_STATE: undefined,
    HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    CHATGPT_LAUNCHER: path.join(fakeBin, 'chatgpt'),
    PATH: `${fakeBin}:${process.env.PATH}` };
  const run = mode => spawnSync('bash', [installer, mode], { env, encoding: 'utf8' });

  const before = run('--verify');
  assert.equal(before.status, 1);
  assert.equal(fs.existsSync(path.join(binDir, 'codex-account')), false);
  const updated = run('--update');
  assert.equal(updated.status, 0, updated.stderr);
  const after = run('--verify');
  assert.equal(after.status, 0, after.stderr);
  assert.match(after.stdout, /0 payload files differ/);
  const repeated = run('--update');
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.match(repeated.stdout, /0 payload files differ/);
  const backupRoot = path.join(home, '.local', 'state', 'codex-auth-setup-backups');
  const backupDirectories = fs.readdirSync(backupRoot);
  assert.equal(backupDirectories.length, 1);
  for (const [file, content] of priorCenterPayloads) {
    const relativePath = path.relative(home, file);
    assert.equal(fs.readFileSync(path.join(backupRoot, backupDirectories[0], relativePath), 'utf8'), content);
  }
  assert.equal(fs.readFileSync(path.join(binDir, 'codex-status-viewport'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'bin', 'codex-status-viewport'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(binDir, 'codex-account-switch-core'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'bin', 'codex-account-switch-core'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(binDir, 'codex-center'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'bin', 'codex-center'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(home, '.local', 'lib', 'codex-status-viewport.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'lib', 'codex-status-viewport.js'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(home, '.local', 'lib', 'codex-display-snapshots.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'lib', 'codex-display-snapshots.js'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(home, '.local', 'lib', 'codex-desktop-attempt-history.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'lib', 'codex-desktop-attempt-history.js'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(home, '.local', 'lib', 'codex-center-service.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'lib', 'codex-center-service.js'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(home, '.local', 'share', 'codex-status', 'control-center', 'web', 'app.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'web', 'codex-center', 'app.js'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(home, '.config', 'systemd', 'user', 'codex-center.service'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'systemd', 'codex-center.service'), 'utf8'));
  assert.equal(fs.existsSync(path.join(home, '.local', 'share', 'applications', 'codex-status-center.desktop')), true);
  assert.equal(fs.existsSync(path.join(home, '.config', 'systemd', 'user', 'default.target.wants', 'codex-center.service')), false);
  assert.equal(fs.existsSync(path.join(home, '.local', 'share', 'codex-status', 'control-center', 'store.json')), false);
  for (const [file, content] of privateFiles) assert.equal(fs.readFileSync(file, 'utf8'), content);
  assert.equal(fs.existsSync(backupRoot), true);
  assert.equal(fs.existsSync(path.join(home, '.config', 'codex-status', 'account-pool')), false);
  assert.equal(fs.existsSync(path.join(home, '.config', 'codex-status', 'instances.json')), false);
  assert.equal(fs.existsSync(path.join(home, '.local', 'share', 'codex-status', 'instances')), false);
  assert.equal(fs.existsSync(launched), false);
});

test('state-preserving update migrates an old DESKTOP preference to HEADLESS', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-status-mode-update-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const config = path.join(home, '.config', 'codex-account-switcher');
  const cache = path.join(home, '.cache', 'codex-account-switcher');
  fs.mkdirSync(config, { recursive: true });
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(path.join(config, 'accounts.conf'), 'ACCOUNT_1=private\n');
  fs.writeFileSync(path.join(config, 'status-preferences.json'),
    JSON.stringify({ version: 2, autoMode: 'DESKTOP' }));
  fs.writeFileSync(path.join(cache, 'auto-continue.json'), JSON.stringify({
    status: 'desktop-preflight', phase: 'semantic-readiness', pending: { fingerprint: 'old' },
    desktopAttemptHistory: [{ outcome: 'fallback-headless', errorKind: 'CHAT_ACTIONS_COUNT_0' }],
  }));
  const resume = path.join(cache, 'manual-resume.json');
  const committed = '{"attempts":{"old":{"strategy":"DESKTOP","status":"SEND_UNCONFIRMED"}}}\n';
  fs.writeFileSync(resume, committed);
  const result = spawnSync('bash', [installer, '--update'], {
    env: { ...process.env, NODE_TEST_CONTEXT: undefined,
      CODEX_STATUS_PREFERENCES: undefined, CODEX_AUTO_CONTINUE_STATE: undefined,
      HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'),
      XDG_CACHE_HOME: path.join(home, '.cache'),
      CODEX_SYSTEMCTL_BIN: path.join(__dirname, 'fixtures', 'systemctl-test') },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(JSON.parse(fs.readFileSync(path.join(config, 'status-preferences.json'))).autoMode,
    'HEADLESS');
  const state = JSON.parse(fs.readFileSync(path.join(cache, 'auto-continue.json')));
  assert.equal(state.status, 'idle');
  assert.equal(state.pending, null);
  assert.equal(state.desktopAttemptHistory.length, 1);
  assert.equal(fs.readFileSync(resume, 'utf8'), committed);
});
