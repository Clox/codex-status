#!/usr/bin/env node
'use strict';
// Two real model turns in a newly created test project. Never retries a model turn.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { addProject } = require('../lib/codex-center');
const { readStore } = require('../lib/codex-center-store');
const { clientRequest } = require('../lib/codex-client-bridge');
if (process.argv[2] !== '--confirm-real-parallel-pilot') {
  console.error('Requires authorization for two authenticated model turns.'); process.exit(64);
}
const base = path.join(os.homedir(), '.local/share/codex-status-dev/state');
const store = path.join(base, 'store.json');
const rpc = body => clientRequest(store, body);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browsers = [];
const started = [];
async function browser() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-parallel-gui-'));
  const child = spawn(process.env.CHROME_BIN || 'google-chrome', ['--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--app=http://127.0.0.1:8767/#client'], { stdio: 'ignore' });
  const result = { profile, child }; browsers.push(result);
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  result.ws = ws;
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0; const pending = new Map();
  ws.onmessage = event => {
    const message = JSON.parse(event.data), item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    message.error ? item.reject(Error(message.error.message)) : item.resolve(message.result);
  };
  result.evaluate = expression => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve: r => r.exceptionDetails ? reject(Error('GUI_EVALUATION_FAILED')) : resolve(r.result.value), reject });
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
  });
  result.wait = async expression => {
    for (let i = 0; i < 150; i++) {
      if (await result.evaluate(expression).catch(() => false)) return;
      await sleep(100);
    }
    throw Error('GUI_TIMEOUT');
  };
  await result.wait("!!document.querySelector('.client-new')");
  return result;
}
async function main() {
  const overview = await rpc({ action: 'overview' });
  const accounts = [];
  for (const account of overview.accounts) {
    const info = await rpc({ action: 'account', accountId: account.id }).catch(() => null);
    if (info?.account?.type === 'chatgpt' && info.limits?.ordinaryUsageAllowed === true) accounts.push(account);
    if (accounts.length === 2) break;
  }
  if (accounts.length < 2) throw Error('TWO_AVAILABLE_ACCOUNTS_REQUIRED');
  const parent = path.join(base, 'pilot-projects'); fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const project = fs.mkdtempSync(path.join(parent, 'parallel-'));
  const projectId = 'parallel-pilot-' + crypto.randomUUID();
  execFileSync('git', ['init', '-q', '-b', 'main', project]);
  fs.writeFileSync(path.join(project, 'sum.js'), 'exports.sum = (a, b) => a - b;\n');
  fs.writeFileSync(path.join(project, 'format.js'), 'exports.format = s => s.toUpperCase();\n');
  const test = (module, fn, args, expected) =>
    "const test = require('node:test');\nconst assert = require('node:assert/strict');\n" +
    "test('pilot', async () => { await new Promise(r => setTimeout(r, 12000)); " +
    "assert.equal(require('./" + module + "')." + fn + "(" + args + "), " + expected + "); });\n";
  fs.writeFileSync(path.join(project, 'sum.test.js'), test('sum', 'sum', '2, 3', '5'));
  fs.writeFileSync(path.join(project, 'format.test.js'), test('format', 'format', "'AbC'", "'abc'"));
  execFileSync('git', ['-C', project, 'add', '.']);
  execFileSync('git', ['-C', project, '-c', 'user.name=Codex Status Pilot', '-c', 'user.email=pilot@example.test',
    'commit', '-q', '-m', 'Seed isolated parallel pilot']);
  addProject({ id: projectId, name: 'Parallellt GUI-prov ' + projectId.slice(-8), path: project,
    developmentBranch: 'main' }, store);
  console.log(JSON.stringify({ projectId, project, accounts: accounts.map(a => a.name) }));
  const prompts = [
    'PILOT A. Rätta sum.js så att addition fungerar. Kör node --test sum.test.js. ' +
    'Om verktyget stöder frågor, fråga med markören PILOT_CHOICE om negativa tal också ska testas och alternativen Ja och Nej. ' +
    'Om verktyget stöder begäran om godkännande, begär godkännande för exakt pwd i arbetskopian för att verifiera katalogen. ' +
    'Ändra endast sum.js och vid behov sum.test.js. Inga externa åtgärder.',
    'PILOT B. Rätta format.js så att format returnerar gemener. Kör node --test format.test.js. ' +
    'Ändra endast format.js och vid behov format.test.js. Inga externa åtgärder.'
  ];
  for (let i = 0; i < 2; i++) {
    const gui = await browser();
    const previous = new Set((await rpc({ action: 'overview' })).threads.map(t => t.threadId));
    await gui.evaluate(`(() => {
      const f=document.querySelector('.client-new'), p=f.querySelector('select');
      p.value=${JSON.stringify(projectId)};p.dispatchEvent(new Event('change'));
      f.querySelector('details').open=true;
      const a=f.querySelector('[aria-label="Konto"]');a.value=${JSON.stringify(accounts[i].id)};a.dispatchEvent(new Event('change'));
      const w=f.querySelector('input[type=checkbox]');w.checked=true;w.dispatchEvent(new Event('change'));
      const p2=f.querySelector('textarea');p2.value=${JSON.stringify(prompts[i])};p2.dispatchEvent(new Event('input'));
      f.requestSubmit();
    })()`);
    let thread;
    for (let j = 0; j < 200; j++) {
      thread = (await rpc({ action: 'overview' })).threads.find(t => t.projectId === projectId && !previous.has(t.threadId));
      if (thread) break;
      await sleep(100);
    }
    if (!thread) throw Error('THREAD_START_UNCONFIRMED');
    started.push({ gui, thread, index: i, submitted: Date.now(), handled: new Set(), steered: false });
    console.log(JSON.stringify({ started: thread.threadId, account: accounts[i].name, worktree: thread.worktreeId }));
  }
  const deadline = Date.now() + 240000;
  let overlap = false;
  while (Date.now() < deadline) {
    const state = await rpc({ action: 'overview' });
    const running = started.filter(s => state.turns[s.thread.threadId]);
    if (running.length === 2) overlap = true;
    for (const s of started) {
      const { thread, gui } = s;
      for (const p of state.pending.filter(p => p.threadId === thread.threadId && !s.handled.has(p.key))) {
        // Only a person using the visible GUI may answer a real request.
        s.handled.add(p.key);
        console.log(JSON.stringify({ awaitingUser: p.method, thread: thread.threadId }));
      }
      if (s.index === 0 && !s.steered && state.turns[thread.threadId] && Date.now() - s.submitted > 4000) {
        const sent = await gui.evaluate(`(() => {const c=document.querySelector('.client-composer');
          const b=[...c.querySelectorAll('button')].find(b=>b.textContent==='Ge instruktion');
          if(!b||b.disabled)return false;c.querySelector('textarea').value='Lägg också till ett test för negativa tal i sum.test.js och kör det.';
          c.querySelector('textarea').dispatchEvent(new Event('input'));b.click();return true;})()`);
        if (sent) { s.steered = true; console.log(JSON.stringify({ steeringSent: thread.threadId })); }
      }
    }
    if (started.every(s => ['completed', 'failed', 'interrupted', 'unknown'].includes(state.status[s.thread.threadId]))) {
      let passed = true;
      for (const s of started) {
        const tree = readStore(store).worktrees.find(w => w.id === s.thread.worktreeId);
        const file = s.index === 0 ? 'sum.test.js' : 'format.test.js';
        let testPassed = false;
        if (tree && state.status[s.thread.threadId] === 'completed') {
          try {
            execFileSync('/usr/bin/bwrap', ['--unshare-all', '--die-with-parent', '--ro-bind', '/usr', '/usr',
              '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
              '--ro-bind', process.execPath, '/node', '--ro-bind', tree.path, '/project', '--dev', '/dev',
              '--proc', '/proc', '--tmpfs', '/tmp', '--chdir', '/project', '/node', '--test', file],
              { timeout: 30000, stdio: 'pipe' });
            testPassed = true;
          } catch {}
        }
        passed &&= testPassed;
        console.log(JSON.stringify({ thread: s.thread.threadId, status: state.status[s.thread.threadId],
          worktree: s.thread.worktreeId, isolatedTestPassed: testPassed, requestsObserved: s.handled.size, steering: s.steered }));
      }
      console.log(JSON.stringify({ overlappingTurns: overlap }));
      if (!passed) process.exitCode = 1;
      return;
    }
    await sleep(1000);
  }
  throw Error('PILOT_TIMEOUT');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  // Interrupt only this probe's still-running turns. Never resend or approve other requests.
  const state = await rpc({ action: 'overview' }).catch(() => null);
  if (state) for (const s of started) if (state.turns[s.thread.threadId]) {
    await rpc({ action: 'interrupt', accountId: s.thread.accountId, threadId: s.thread.threadId }).catch(() => {});
  }
  for (const b of browsers) {
    b.ws?.close(); b.child.kill('SIGTERM');
    await sleep(250); fs.rmSync(b.profile, { recursive: true, force: true });
  }
});
