#!/usr/bin/env node
'use strict';
// One real GUI turn on Codex Status in a new worktree. Never answers requests automatically.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { addProject } = require('../lib/codex-center');
const { readStore } = require('../lib/codex-center-store');
const { clientRequest } = require('../lib/codex-client-bridge');
if (process.argv[2] !== '--confirm-real-question-run') {
  console.error('Requires authorization for one authenticated model turn.'); process.exit(64);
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
  if (Object.keys(overview.turns).length || overview.pending.length) throw Error('CLIENT_BUSY');
  const account = overview.accounts[0];
  const info = await rpc({ action: 'account', accountId: account.id });
  if (info.account?.type !== 'chatgpt' || info.limits?.ordinaryUsageAllowed !== true) throw Error('ACCOUNT_UNAVAILABLE');
  const projectId = 'codex-status-244c933ff5';
  const gui = await browser();
  const previous = new Set(overview.threads.map(t => t.threadId));
  const prompt = 'Dokumentera återhämtningen i docs/codex-client-architecture.md. ' +
    'Använd request_user_input för att först fråga användaren med markören PILOT_CHOICE om avsnittet även ska omfatta mobil återparkoppling eller enbart körningsstatus. ' +
    'Vänta på svaret och skriv sedan ett kort korrekt avsnitt enligt valet. Ändra endast den dokumentationsfilen. ' +
    'Kör git diff --check. Gör ingen commit och inga externa åtgärder.';
  await gui.evaluate(`(() => {
    const f=document.querySelector('.client-new'), p=f.querySelector('select');
    p.value=${JSON.stringify(projectId)};p.dispatchEvent(new Event('change'));
    f.querySelector('details').open=true;
    const a=f.querySelector('[aria-label="Konto"]');a.value=${JSON.stringify(account.id)};a.dispatchEvent(new Event('change'));
    const w=f.querySelector('input[type=checkbox]');w.checked=true;w.dispatchEvent(new Event('change'));
    const input=f.querySelector('textarea');input.value=${JSON.stringify(prompt)};input.dispatchEvent(new Event('input'));
    f.requestSubmit();
  })()`);
  let thread;
  for (let i=0;i<200;i++) {
    thread=(await rpc({action:'overview'})).threads.find(t=>t.projectId===projectId&&!previous.has(t.threadId));
    if(thread)break; await sleep(100);
  }
  if(!thread)throw Error('THREAD_START_UNCONFIRMED');
  started.push({thread});
  console.log(JSON.stringify({started:thread.threadId,worktree:thread.worktreeId}));
  let seen = new Set();
  const deadline=Date.now()+900000;
  while(Date.now()<deadline) {
    const state=await rpc({action:'overview'});
    for(const p of state.pending.filter(p=>p.threadId===thread.threadId&&!seen.has(p.key))) {
      seen.add(p.key);
      console.log(JSON.stringify({awaitingUser:p.method,key:p.key,questions:p.questions||[],command:p.command||null}));
    }
    const status=state.status[thread.threadId];
    if(['completed','failed','interrupted','unknown'].includes(status)) {
      console.log(JSON.stringify({thread:thread.threadId,status,requestsObserved:seen.size}));
      if(status!=='completed')process.exitCode=1;
      return;
    }
    await sleep(1000);
  }
  throw Error('PILOT_TIMEOUT');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(async()=>{
  const state=await rpc({action:'overview'}).catch(()=>null);
  if(state)for(const {thread} of started)if(state.turns[thread.threadId])
    await rpc({action:'interrupt',accountId:thread.accountId,threadId:thread.threadId}).catch(()=>{});
  for(const b of browsers){b.ws?.close();b.child.kill('SIGTERM');await sleep(250);fs.rmSync(b.profile,{recursive:true,force:true});}
});
