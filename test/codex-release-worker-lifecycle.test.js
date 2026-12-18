'use strict';
// Real daemon, RPC guard, release worker and switch. The only systemctl on the
// worker's PATH is a fixture shim. A supervisor owns every process it can stop.
require('./test-isolation');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const releases = require('../lib/codex-client-release');
const activation = require('../lib/codex-release-activation');
const { clientRequest } = require('../lib/codex-client-bridge');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await sleep(50); }
  throw Error('Timed out: ' + label);
}
function exitOf(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise(resolve => child.once('exit', resolve));
}

test('real isolated daemon and worker guard, switch, rollback and recover', { timeout: 90000 }, async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'crw-'));
  const base = path.join(temp, 'base'), source = path.join(temp, 'src'), tools = path.join(temp, 'tools');
  const supervisorSocket = path.join(temp, 's'), clientRoot = path.join(base, 'state', 'client');
  const storePath = path.join(base, 'state', 'store.json');
  const write = (file, data, mode = 0o644) => {
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data, { mode });
  };
  fs.mkdirSync(source, { recursive: true });
  for (const dir of ['bin', 'lib', 'web']) fs.cpSync(path.join(__dirname, '..', dir), path.join(source, dir), { recursive: true });
  write(path.join(source, 'dev', 'codex-status-dev'), '#!/bin/sh\nexec systemctl --user start codex-status-dev-client.service\n', 0o755);
  write(path.join(source, 'systemd', 'codex-status-dev-mobile.service'), '[Unit]\nDescription=Fixture\n');
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', source, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  git('add', '.'); git('commit', '-qm', 'first');
  fs.mkdirSync(path.join(base, 'releases'), { recursive: true });
  releases.configure(base, source);
  const first = releases.prepare(base, source, null);
  write(path.join(source, 'web', 'fixture.txt'), 'second'); git('add', '.'); git('commit', '-qm', 'second');
  const second = releases.prepare(base, source, null);
  const target = id => path.join(base, 'releases', id);
  const current = () => fs.realpathSync(path.join(base, 'current'));
  fs.symlinkSync(target(first.id), path.join(base, 'current'));
  write(path.join(base, 'bin', 'codex-status-dev'), fs.readFileSync(path.join(target(first.id), 'launcher')), 0o755);

  fs.mkdirSync(tools);
  // An allowlisted PATH prevents a missing shim from falling back to host systemctl.
  for (const command of ['flock', 'readlink', 'dirname', 'mkdir', 'install', 'ln', 'mv']) {
    const binary = execFileSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', command], { encoding: 'utf8' }).trim();
    fs.symlinkSync(binary, path.join(tools, command));
  }
  fs.symlinkSync(process.execPath, path.join(tools, 'node'));
  write(path.join(tools, 'systemctl'), `#!${process.execPath}
const net = require('node:net');
const socket = net.connect(process.env.CODEX_TEST_SUPERVISOR);
let body = '';
socket.on('connect', () => socket.end(JSON.stringify(process.argv.slice(2))));
socket.on('data', data => body += data);
socket.on('end', () => { try { const r = JSON.parse(body); if (r.output) process.stdout.write(r.output); process.exitCode = r.code; } catch { process.exitCode = 1; } });
socket.on('error', () => { process.exitCode = 1; });
`, 0o755);

  const env = { ...process.env, HOME: temp, PATH: tools, CODEX_TEST_SUPERVISOR: supervisorSocket,
    CODEX_CLIENT_ROOT: clientRoot, CODEX_CENTER_STORE: storePath, CODEX_STATUS_DEV_BASE: base,
    CODEX_CLIENT_BINARY: path.join(temp, 'no-codex'), XDG_CONFIG_HOME: path.join(temp, 'config'),
    XDG_CACHE_HOME: path.join(temp, 'cache'), XDG_DATA_HOME: path.join(temp, 'data') };
  let daemon = null, failNextStart = false;
  const workers = new Set(), starts = [];
  async function stopDaemon() {
    if (!daemon) return;
    const child = daemon; daemon = null;
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exitOf(child);
  }
  async function startDaemon() {
    if (daemon) return 0;
    if (failNextStart) { failNextStart = false; return 1; }
    const selected = current();
    starts.push(selected);
    daemon = spawn(process.execPath, [path.join(selected, 'bin', 'codex-client-daemon.js')],
      { env, stdio: 'ignore' });
    const child = daemon;
    await until(() => child.exitCode !== null || fs.existsSync(path.join(clientRoot, 'client.sock')), 'daemon socket');
    if (child.exitCode !== null) { daemon = null; return 1; }
    return 0;
  }
  const supervisor = net.createServer({ allowHalfOpen: true }, socket => {
    let payload = '';
    socket.on('data', chunk => payload += chunk);
    socket.on('end', async () => {
      let code = 1, output = '';
      try {
        const args = JSON.parse(payload);
        if (args[0] !== '--user') throw Error('Unsupported systemctl');
        const op = args[1], units = args.slice(2);
        if (op === 'is-active') {
          const unit = units.at(-1);
          code = unit === 'codex-status-dev-client.service' && daemon && daemon.exitCode === null ? 0 : 1;
        } else if (op === 'stop' && units.includes('codex-status-dev-client.service')) {
          await stopDaemon(); code = 0;
        } else if (op === 'start' && units[0] === 'codex-status-dev-client.service') {
          code = await startDaemon();
        } else if (op === 'show' && /^codex-status-dev-release-[a-f0-9-]+\.service$/.test(units[0])) {
          output = 'inactive\n'; code = 0;
        }
      } catch { code = 1; }
      socket.end(JSON.stringify({ code, output }));
    });
    socket.on('error', () => {});
  });
  await new Promise(resolve => supervisor.listen(supervisorSocket, resolve));
  t.after(async () => {
    for (const child of workers) child.kill('SIGKILL');
    await stopDaemon();
    await new Promise(resolve => supervisor.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const stateFile = path.join(clientRoot, 'state.json');
  const seed = threads => write(stateFile, JSON.stringify({ version: 1, accounts: [], threads, requests: {}, audit: [] }));
  seed({ 'fixture-thread': { lastStatus: 'unknown' } });
  assert.equal(await startDaemon(), 0);
  await assert.rejects(clientRequest(storePath, { action: 'maintenance-lock' }), /CLIENT_NOT_QUIESCENT/);
  function launch(selection, mode) {
    let child, done;
    const request = activation.requestActivation(base, selection, mode, selection, r => {
      child = spawn(process.execPath, [path.join(current(), 'bin', 'codex-release-worker.js'), base, r.id],
        { env, stdio: 'ignore' });
      workers.add(child);
      done = exitOf(child).then(() => workers.delete(child));
    });
    return { request, child, done };
  }
  let run = launch(second.id, 'now');
  await run.done;
  assert.equal(activation.readRequest(base).error, 'CLIENT_NOT_QUIESCENT');
  assert.equal(current(), target(first.id));

  run = launch(second.id, 'when-idle');
  await until(() => activation.readRequest(base).state === 'waiting', 'waiting for idle');
  activation.cancelActivation(base, run.request.id);
  await run.done;
  assert.equal(activation.readRequest(base).state, 'canceled');
  assert.equal(current(), target(first.id));

  // Kill a waiting worker and explicitly recover its durable request.
  run = launch(second.id, 'when-idle');
  await until(() => activation.readRequest(base).state === 'waiting', 'second waiting worker');
  run.child.kill('SIGKILL'); await run.done;
  // Recovery uses systemctl show. Run it in a child so the supervisor remains responsive.
  const recovery = spawn(process.execPath, ['-e',
    'require(process.argv[1]).recoverActivation(process.argv[2],process.argv[3],process.argv[3])',
    require.resolve('../lib/codex-release-activation'), base, run.request.id], { env, stdio: 'ignore' });
  await exitOf(recovery);
  assert.equal(recovery.exitCode, 0);
  assert.equal(activation.readRequest(base).error, 'RELEASE_WORKER_STOPPED');

  // The queued request must retry the real guard once the fixture is idle.
  run = launch(second.id, 'when-idle');
  await until(() => activation.readRequest(base).state === 'waiting', 'waiting before idle');
  await stopDaemon();
  seed({});
  const marker = path.join(clientRoot, 'preserved-marker');
  write(marker, 'persisted');
  assert.equal(await startDaemon(), 0);
  await clientRequest(storePath, { action: 'maintenance-lock' });
  await assert.rejects(clientRequest(storePath, { action: 'composer/read' }), /CLIENT_MAINTENANCE/);
  await clientRequest(storePath, { action: 'maintenance-unlock' });
  await run.done;
  assert.equal(activation.readRequest(base).state, 'completed');
  assert.equal(current(), target(second.id));
  assert.equal(fs.realpathSync(path.join(base, 'previous')), target(first.id));
  assert.equal(fs.readFileSync(marker, 'utf8'), 'persisted');

  run = launch('rollback', 'now'); await run.done;
  assert.equal(activation.readRequest(base).state, 'completed');
  assert.equal(current(), target(first.id));
  failNextStart = true;
  run = launch(second.id, 'now'); await run.done;
  assert.equal(activation.readRequest(base).error, 'RELEASE_START_FAILED_ROLLED_BACK');
  assert.equal(current(), target(first.id));
  assert.equal(starts.at(-1), target(first.id));
  assert.ok(daemon && daemon.exitCode === null);
  assert.equal(fs.readFileSync(marker, 'utf8'), 'persisted');
  await clientRequest(storePath, { action: 'maintenance-lock' });
  await clientRequest(storePath, { action: 'maintenance-unlock' });

  // Interrupt after the actual symlink switch but before the new services start.
  // Recovery must use the recorded original and restart the real isolated daemon.
  const interruptedId = require('node:crypto').randomUUID();
  activation.writeRequest(base, {id:interruptedId,state:'activating',originalRelease:first.id,
    originalPrevious:second.id,originalMobile:false,originalNotifier:false});
  const switcher = spawn('/bin/bash', [path.join(current(),'bin','codex-release-activate.sh'),base,second.id],
    {env,stdio:'ignore'});
  await exitOf(switcher);
  assert.equal(switcher.exitCode,0);
  assert.equal(current(),target(second.id));
  assert.equal(daemon,null);
  activation.writeRequest(base,{...activation.readRequest(base),state:'recovering'});
  const recoveryWorker=spawn(process.execPath,[path.join(current(),'bin','codex-release-worker.js'),base,interruptedId,'--recover'],
    {env,stdio:'ignore'});
  await exitOf(recoveryWorker);
  assert.equal(activation.readRequest(base).error,'RELEASE_INTERRUPTION_ROLLED_BACK');
  assert.equal(current(),target(first.id));
  assert.ok(daemon && daemon.exitCode===null);
  assert.equal(fs.readFileSync(marker,'utf8'),'persisted');
});
