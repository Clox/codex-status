'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { execFileSync } = require('node:child_process');
const { ClientManager } = require('../lib/codex-client-manager');
const { addProject } = require('../lib/codex-center');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'client-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'project'); fs.mkdirSync(project);
  execFileSync('git', ['init', '-q', project]);
  execFileSync('git', ['-C', project, '-c', 'user.name=Test', '-c', 'user.email=test@example.test',
    'commit', '-q', '--allow-empty', '-m', 'seed']);
  const storePath = path.join(root, 'store.json');
  addProject({ id: 'test', name: 'Test', path: project }, storePath);
  const servers = [];
  class Fake extends EventEmitter {
    constructor(_binary, env) { super(); this.env = env; this.calls = []; servers.push(this); }
    async initialize() { return this; }
    async request(method, params) {
      this.calls.push({ method, params });
      if (method === 'model/list') return {data:[{model:'test',isDefault:true}]};
      if (method === 'account/read') return { account: { type: 'chatgpt', email: 'test@example.test' } };
      if (method === 'account/rateLimits/read') return { ordinaryUsageAllowed: true };
      if (method === 'thread/start') return { thread: { id: require('node:crypto').randomUUID() } };
      if (method === 'thread/resume') return { thread: { status: { type: 'idle' } } };
      if (method === 'turn/start') return { turn: { id: require('node:crypto').randomUUID() } };
      if (method === 'thread/fork') return { thread: { id: require('node:crypto').randomUUID() } };
      return {};
    }
    respond(id, result) { this.response = { id, result }; }
    reject(id) { this.rejection = id; }
    close() {}
  }
  const manager = new ClientManager({ root: path.join(root, 'client'), storePath,
    serverFactory: (...args) => new Fake(...args) });
  return { manager, servers, root, project, storePath };
}

test('isolated accounts, explicit selection and durable request deduplication', async t => {
  const { manager: m, servers } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  const b = await m.dispatch({ action: 'register', name: 'B' });
  await Promise.all([m.server(a.id),m.server(b.id)]);
  const requests=servers.map(server=>server.request.bind(server));
  for (const [i,server] of servers.entries()) server.request=async(method,params)=>
    method==='model/list' ? {data:[]} : requests[i](method,params);
  await assert.rejects(m.dispatch({ action: 'start', projectId: 'test', requestId: 'start1' }), /ACCOUNT_SELECTION_REQUIRED/);
  for (const [i,server] of servers.entries()) server.request=requests[i];
  assert.notEqual(servers[0].env.CODEX_HOME, servers[1].env.CODEX_HOME);
  const r = await m.dispatch({ action: 'start', accountId: a.id, projectId: 'test', requestId: 'start2' });
  const fields = { accountId: a.id, threadId: r.thread.id };
  await assert.rejects(m.dispatch({ action: 'read', ...fields, accountId: b.id }), /THREAD_NOT_OWNED/);
  await m.dispatch({ action: 'send', ...fields, text: 'hello', requestId: 'message1' });
  await assert.rejects(m.dispatch({ action: 'send', ...fields, text: 'hello', requestId: 'message1' }), /REQUEST_ALREADY_SENT/);
  await assert.rejects(m.dispatch({ action: 'send', ...fields, text: 'hello', requestId: 'message2' }), /TURN_ALREADY_ACTIVE/);
  await m.dispatch({ action: 'interrupt', ...fields });
  servers[0].emit('notification', { method: 'turn/completed', params: { threadId: r.thread.id, turn: { id: m.turns.get(r.thread.id) } } });
  assert.equal((await m.dispatch({ action: 'overview' })).turns[r.thread.id], undefined);
});

test('approval requires an explicit response and unsupported requests are rejected', async t => {
  const { manager: m, servers } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  await m.server(a.id);
  const s = servers[0];
  const r = await m.dispatch({ action: 'start', accountId: a.id, projectId: 'test', requestId: 'start' });
  await m.dispatch({ action: 'send', accountId: a.id, threadId: r.thread.id, text: 'test', requestId: 'send' });
  s.emit('request', { id: 8, method: 'item/commandExecution/requestApproval', params: {
    threadId: r.thread.id, turnId: m.turns.get(r.thread.id), command: 'pwd' } });
  assert.equal(s.response, undefined);
  const p = (await m.dispatch({ action: 'overview' })).pending[0];
  await assert.rejects(m.dispatch({ action: 'respond', key: p.key, decision: 'acceptForSession' }), /INVALID_DECISION/);
  await m.dispatch({ action: 'respond', key: p.key, decision: 'decline' });
  assert.deepEqual(s.response, { id: 8, result: { decision: 'decline' } });
  s.emit('request', { id: 9, method: 'item/tool/call', params: {} });
  assert.equal(s.rejection, 9);
});

test('explicit quota failures pause queued work and preserve a handoff status', async t => {
  const {manager:m, servers} = fixture(t);
  const a = await m.dispatch({action:'register', name:'A'});
  const r = await m.dispatch({action:'start', accountId:a.id, projectId:'test', requestId:'start'});
  await m.dispatch({action:'send', accountId:a.id, threadId:r.thread.id, text:'work', requestId:'send'});
  const turnId = m.turns.get(r.thread.id), s = servers[0];
  m.state.queues[r.thread.id] = {revision:'old', items:[{state:'queued'}]};
  s.emit('notification', {method:'error', params:{threadId:r.thread.id, turnId, willRetry:true,
    error:{codexErrorInfo:'rateLimitExceeded'}}});
  assert.equal(m.state.accountIssues?.[a.id], undefined);
  s.emit('notification', {method:'turn/completed', params:{threadId:r.thread.id,
    turn:{id:turnId, status:'failed', error:{codexErrorInfo:'rateLimitExceeded'}}}});
  assert.equal(m.state.accountIssues[a.id].code, 'QUOTA_LIMIT');
  assert.equal(m.status.get(r.thread.id), 'limited');
  assert.equal(m.state.queues[r.thread.id].items[0].state, 'paused');
});

test('writing requires an unprotected registered worktree and reservation', async t => {
  const { manager: m, project } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  await assert.rejects(m.dispatch({ action: 'start', accountId: a.id, projectId: 'test',
    writable: true, requestId: 'start1' }), /WORKTREE_REQUIRED/);
  const tree = await m.dispatch({ action: 'worktree', projectId: 'test' });
  assert.notEqual(tree.path, project);
  const r = await m.dispatch({ action: 'start', accountId: a.id, projectId: 'test',
    worktreeId: tree.id, writable: true, requestId: 'start2' });
  const meta = (await m.dispatch({ action: 'overview' })).threads.find(x => x.threadId === r.thread.id);
  assert.equal(meta.writable, true);
  assert.ok(meta.reservationId);
  await assert.rejects(m.dispatch({ action: 'start', accountId: a.id, projectId: 'test',
    worktreeId: tree.id, writable: true, requestId: 'start3' }), /WORKTREE_RESERVED/);
});

test('resume and send reject a reservation transferred to another thread', async t => {
  const { manager: m, storePath, servers } = fixture(t);
  const { transact } = require('../lib/codex-center-store');
  const a = await m.dispatch({ action: 'register', name: 'A' });
  const tree = await m.dispatch({ action: 'worktree', projectId: 'test' });
  const r = await m.dispatch({ action: 'start', accountId: a.id, projectId: 'test',
    worktreeId: tree.id, writable: true, requestId: 'start' });
  const fields = { accountId: a.id, threadId: r.thread.id };
  transact(storePath, store => {
    store.reservations.find(x => x.worktreeId === tree.id).owner.threadId = 'another-thread';
  });
  await assert.rejects(m.dispatch({ action: 'resume', ...fields }), /ACTIVE_RESERVATION_REQUIRED/);
  await assert.rejects(m.dispatch({ action: 'send', ...fields, text: 'test', requestId: 'send' }),
    /ACTIVE_RESERVATION_REQUIRED/);
  assert.equal(servers[0].calls.some(c => c.method === 'turn/start'), false);
});

test('mount namespace hides other client and legacy credentials', t => {
  const { root } = fixture(t);
  const accountsDir = path.join(root, 'accounts');
  const home = path.join(accountsDir, 'a');
  const other = path.join(accountsDir, 'b');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(other);
  fs.writeFileSync(path.join(home, 'marker'), 'a'); fs.writeFileSync(path.join(other, 'marker'), 'b');
  const legacy = path.join(root, 'legacy.json'); fs.writeFileSync(legacy, 'synthetic');
  const { isolatedLaunch } = require('../lib/codex-app-server');
  const launch = isolatedLaunch('/bin/sh', ['-c',
    'test -c /dev/null && test -w /dev/null && test -f "$1/a/marker" && test ! -e "$1/b/marker" && test ! -s "$2"', 'sh', accountsDir, legacy],
    { accountsDir, home, legacyPaths: [legacy] });
  const result = require('node:child_process').spawnSync(launch.binary, launch.args);
  assert.equal(result.status, 0);
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'synthetic');
});

test('login opens only the verified official URL through the default browser', async t => {
  const { manager: m, servers, root } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  await m.server(a.id);
  const s = servers[0];
  let url = 'https://auth.openai.com/codex/device';
  s.request = async method => method === 'account/read' ? { account: null } :
    { type: 'chatgptDeviceCode', verificationUrl: url, userCode: 'TEST' };
  const bin = path.join(root, 'xdg-open'), output = path.join(root, 'opened');
  fs.writeFileSync(bin, '#!/bin/sh\nprintf "%s" "$1" > "$TEST_BROWSER_OUTPUT"\n', { mode: 0o755 });
  const originalPath = process.env.PATH;
  process.env.PATH = root + path.delimiter + originalPath;
  process.env.TEST_BROWSER_OUTPUT = output;
  try {
    await assert.rejects(m.dispatch({ action: 'open-login', accountId: a.id }), /LOGIN_EXPIRED/);
    await m.dispatch({ action: 'login', accountId: a.id });
    await m.dispatch({ action: 'open-login', accountId: a.id });
    for (let i = 0; i < 50 && !fs.existsSync(output); i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(fs.readFileSync(output, 'utf8'), url);
    url = 'https://example.test/steal';
    await assert.rejects(m.dispatch({ action: 'login', accountId: a.id }), /LOGIN_URL_INVALID/);
  } finally { process.env.PATH = originalPath; delete process.env.TEST_BROWSER_OUTPUT; }
});

test('automatic selection uses verified availability and never rotates an assigned task', async t => {
  const { manager: m, servers } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  const b = await m.dispatch({ action: 'register', name: 'B' });
  await Promise.all([m.server(a.id), m.server(b.id)]);
  for (const [i, server] of servers.entries()) {
    const original = server.request.bind(server);
    server.request = async (method, params) => {
      if (method === 'account/rateLimits/read') return { ordinaryUsageAllowed: true, rateLimits: {
        primary: { usedPercent: i ? 20 : 100, windowDurationMins: 300 },
        secondary: { usedPercent: 10, windowDurationMins: 10080 } } };
      if (method === 'model/list') return { data: [{ model: 'test', hidden: false }] };
      return original(method, params);
    };
  }
  const r = await m.dispatch({ action: 'start', projectId: 'test', requestId: 'auto1', model: 'test' });
  assert.equal(r.accountId, b.id);
  await assert.rejects(m.dispatch({ action: 'start', projectId: 'test', requestId: 'auto2', model: 'missing' }),
    /ACCOUNT_SELECTION_REQUIRED/);
});

test('user messages do not imply tool activity', async t => {
  const { manager: m, servers } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  await m.server(a.id);
  const s = servers[0];
  s.emit('notification', { method: 'turn/started', params: { threadId: 'thread', turn: { id: 'turn' } } });
  s.emit('notification', { method: 'item/started', params: { threadId: 'thread', item: { id: 'user', type: 'userMessage' } } });
  assert.equal(m.status.get('thread'), 'running');
  s.emit('notification', { method: 'item/started', params: { threadId: 'thread', item: { id: 'cmd', type: 'commandExecution' } } });
  assert.equal(m.status.get('thread'), 'tool');
});

test('reconnection snapshots preserve streamed text and reject stale cursors', async t => {
  const { manager: m, servers } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  await m.server(a.id);
  const r = await m.dispatch({ action: 'start', accountId: a.id, projectId: 'test', requestId: 'start' });
  const thread = r.thread.id;
  const s = servers[0], epoch = m.epoch;
  s.emit('notification', { method: 'item/started', params: { threadId: thread, item: { id: 'item', type: 'agentMessage', text: '' } } });
  s.emit('notification', { method: 'item/agentMessage/delta', params: { threadId: thread, itemId: 'item', delta: 'Hej ' } });
  const fields = { accountId: a.id, threadId: thread };
  const first = await m.dispatch({ action: 'overview', ...fields });
  assert.equal(first.live[thread][0].text, 'Hej ');
  s.emit('notification', { method: 'item/agentMessage/delta', params: { threadId: thread, itemId: 'item', delta: 'världen' } });
  const events = await m.dispatch({ action: 'events', epoch, after: first.sequence });
  assert.equal(events.events.length, 1);
  assert.equal((await m.dispatch({ action: 'overview', ...fields })).live[thread][0].text, 'Hej världen');
  assert.equal((await m.dispatch({ action: 'events', epoch: 'old', after: 0 })).reset, true);
});

test('question choices are validated and responses cannot be replayed', async t => {
  const { manager: m, servers } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  await m.server(a.id);
  const s = servers[0];
  const r = await m.dispatch({ action: 'start', accountId: a.id, projectId: 'test', requestId: 'start' });
  await m.dispatch({ action: 'send', accountId: a.id, threadId: r.thread.id, text: 'test', requestId: 'send' });
  const request = { id: 12, method: 'item/tool/requestUserInput',
    params: { threadId: r.thread.id, turnId: m.turns.get(r.thread.id), questions: [{ id: 'q', options: [{ label: 'Yes' }], isOther: false }] } };
  s.emit('request', request);
  const key = (await m.dispatch({ action: 'overview' })).pending[0].key;
  await assert.rejects(m.dispatch({ action: 'respond', key, answers: { q: 'No' } }), /INVALID_ANSWERS/);
  await m.dispatch({ action: 'respond', key, answers: { q: 'Yes' } });
  await assert.rejects(m.dispatch({ action: 'respond', key, answers: { q: 'Yes' } }), /REQUEST_EXPIRED/);
  s.emit('request', request);
  assert.notEqual((await m.dispatch({ action: 'overview' })).pending[0].key, key);
});

test('late approvals cannot target another thread or a completed turn', async t => {
  const {manager:m,servers}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'});
  const r=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const fields={accountId:a.id,threadId:r.thread.id};
  await m.dispatch({action:'send',...fields,text:'test',requestId:'send'});
  const turn=m.turns.get(fields.threadId), server=servers[0];
  server.emit('request',{id:20,method:'item/fileChange/requestApproval',
    params:{threadId:fields.threadId,turnId:turn}});
  const key=(await m.dispatch({action:'overview'})).pending[0].key;
  server.emit('notification',{method:'turn/completed',params:{threadId:fields.threadId,turn:{id:turn,status:'completed'}}});
  await assert.rejects(m.dispatch({action:'respond',key,decision:'accept'}),/REQUEST_EXPIRED/);
  server.emit('request',{id:21,method:'item/fileChange/requestApproval',
    params:{threadId:fields.threadId,turnId:turn}});
  assert.equal(server.rejection,21);
});

test('maintenance refuses active work and blocks new actions while locked', async t => {
  const {manager:m}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'});
  const r=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  await m.dispatch({action:'send',accountId:a.id,threadId:r.thread.id,text:'test',requestId:'send'});
  await assert.rejects(m.dispatch({action:'maintenance-lock'}),/CLIENT_NOT_QUIESCENT/);
  m.turns.clear();
  await m.dispatch({action:'maintenance-lock'});
  await assert.rejects(m.dispatch({action:'register',name:'B'}),/CLIENT_MAINTENANCE/);
  await m.dispatch({action:'maintenance-unlock'});
  await m.dispatch({action:'rename-account',accountId:a.id,name:'Renamed'});
  assert.equal((await m.dispatch({action:'overview'})).accounts[0].name,'Renamed');
});

test('ambiguous start is never retried until explicitly reconciled', async t => {
  const {manager:m,servers}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'});
  const r=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const fields={accountId:a.id,threadId:r.thread.id}, server=servers[0], original=server.request.bind(server);
  server.request=async(method,p)=>{if(method==='turn/start') throw Error('APP_SERVER_TIMEOUT');return original(method,p);};
  await assert.rejects(m.dispatch({action:'send',...fields,text:'test',requestId:'one'}),/TIMEOUT/);
  await assert.rejects(m.dispatch({action:'send',...fields,text:'test',requestId:'two'}),/REQUIRES_REVIEW/);
  await m.dispatch({action:'resume',...fields});
  assert.equal(m.status.get(fields.threadId),'ready');
});

test('new worktrees use the configured development branch and validate overrides', async t => {
  const {manager:m,project,storePath}=fixture(t);
  const {transact}=require('../lib/codex-center-store');
  const git=(...args)=>execFileSync('git',['-C',project,...args],{encoding:'utf8'}).trim();
  const original=git('rev-parse','HEAD');
  git('branch','canonical');
  git('-c','user.name=Test','-c','user.email=test@example.test','commit','-q','--allow-empty','-m','later');
  transact(storePath,s=>{s.projects[0].developmentBranch='canonical';});
  const tree=await m.dispatch({action:'worktree',projectId:'test'});
  assert.equal(execFileSync('git',['-C',tree.path,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),original);
  assert.equal(tree.baseBranch,'canonical');
  await assert.rejects(m.dispatch({action:'worktree',projectId:'test',baseBranch:'--bad'}),/BRANCH_INVALID/);
});

test('text attachments are bounded and passed as data', async t => {
  const {manager:m,servers}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'});
  const r=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const fields={accountId:a.id,threadId:r.thread.id};
  await m.dispatch({action:'send',...fields,files:[{name:'example.txt',text:'hello'}],requestId:'one'});
  const input=servers[0].calls.find(c=>c.method==='turn/start').params.input;
  assert.match(input[0].text,/example.txt/);
  m.turns.clear();
  await assert.rejects(m.dispatch({action:'send',...fields,files:[{name:'../secret',text:'x'}],requestId:'two'}),/INVALID_FILES/);
});

test('unsupported network or terminal approvals cannot be accepted', async t => {
  const {manager:m,servers}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'});
  const r=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  await m.dispatch({action:'send',accountId:a.id,threadId:r.thread.id,text:'test',requestId:'send'});
  const s=servers[0], turnId=m.turns.get(r.thread.id);
  s.emit('request',{id:55,method:'item/commandExecution/requestApproval',params:{
    threadId:r.thread.id,turnId,kind:'writeStdin'}});
  const key=(await m.dispatch({action:'overview'})).pending[0].key;
  await assert.rejects(m.dispatch({action:'respond',key,decision:'accept'}),/UNSUPPORTED_APPROVAL_KIND/);
  assert.equal(s.response,undefined);
  await m.dispatch({action:'respond',key,decision:'decline'});
  assert.equal(s.response.result.decision,'decline');
});

test('shared text drafts are durable, account-bound and reject stale writes', async t => {
  const { manager: m, root, storePath } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  const b = await m.dispatch({ action: 'register', name: 'B' });
  const thread = await m.dispatch({ action: 'start', accountId: a.id, projectId: 'test', requestId: 'start' });
  const fields = { accountId: a.id, threadId: thread.thread.id };
  const initial = await m.dispatch({ action: 'draft/read', ...fields });
  assert.deepEqual(initial, { revision: null, text: '' });
  const saved = await m.dispatch({ action: 'draft/write', ...fields, revision: null, text: 'Hej' });
  await assert.rejects(m.dispatch({ action: 'draft/write', ...fields, revision: null, text: 'Äldre' }), /DRAFT_CONFLICT/);
  await assert.rejects(m.dispatch({ action: 'draft/read', ...fields, accountId: b.id }), /THREAD_NOT_OWNED/);
  await assert.rejects(m.dispatch({ action: 'draft/write', ...fields, revision: saved.revision, text: 'x'.repeat(100001) }), /INVALID_DRAFT/);
  const reopened = new ClientManager({ root: path.join(root, 'client'), storePath });
  assert.deepEqual(await reopened.dispatch({ action: 'draft/read', ...fields }), saved);
  await reopened.dispatch({ action: 'draft/write', ...fields, revision: saved.revision, text: '' });
  assert.equal((await reopened.dispatch({ action: 'draft/read', ...fields })).text, '');
});

test('plan mode is negotiated and explicitly reset before implementation', async t => {
  const { manager: m, servers } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  const r = await m.dispatch({ action: 'start', accountId: a.id, projectId: 'test', requestId: 'start' });
  const fields = { accountId: a.id, threadId: r.thread.id }, server = servers[0];
  const request = server.request.bind(server);
  let supported = true;
  server.request = async (method, params) => {
    if (method === 'collaborationMode/list') return { data: supported ? [{ mode: 'plan' }, { mode: 'default' }] : [] };
    if (method === 'model/list') return { data: [{ model: 'test', isDefault: true }] };
    return request(method, params);
  };
  await assert.rejects(m.dispatch({ action: 'send', ...fields, text: 'x', mode: 'invalid', requestId: 'bad' }), /INVALID_MODE/);
  supported = false;
  await assert.rejects(m.dispatch({ action: 'send', ...fields, text: 'x', mode: 'plan', requestId: 'unsupported' }), /MODE_UNAVAILABLE/);
  assert.equal(server.calls.filter(c => c.method === 'turn/start').length, 0);
  supported = true;
  await m.dispatch({ action: 'send', ...fields, text: 'Planera', mode: 'plan', requestId: 'plan' });
  assert.equal(server.calls.find(c => c.method === 'turn/start').params.collaborationMode.mode, 'plan');
  server.emit('notification', { method: 'turn/completed', params: { threadId: r.thread.id,
    turn: { id: m.turns.get(r.thread.id), status: 'completed' } } });
  await m.dispatch({ action: 'send', ...fields, text: 'Implementera', mode: 'default', requestId: 'implement' });
  assert.equal(server.calls.filter(c => c.method === 'turn/start').at(-1).params.collaborationMode.mode, 'default');
});

test('compaction requires an idle thread and never retries an uncertain request', async t => {
  const { manager: m, servers } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  const r = await m.dispatch({ action: 'start', accountId: a.id, projectId: 'test', requestId: 'start' });
  const fields = { accountId: a.id, threadId: r.thread.id }, server = servers[0];
  await m.dispatch({ action: 'send', ...fields, text: 'Hej', requestId: 'send' });
  await assert.rejects(m.dispatch({ action: 'compact', ...fields, requestId: 'busy' }), /TURN_ALREADY_ACTIVE/);
  server.emit('notification', { method: 'turn/completed', params: { threadId: r.thread.id,
    turn: { id: m.turns.get(r.thread.id), status: 'completed' } } });
  const request = server.request.bind(server);
  server.request = async (method, params) => {
    if (method === 'thread/compact/start') throw Error('APP_SERVER_TIMEOUT');
    return request(method, params);
  };
  await assert.rejects(m.dispatch({ action: 'compact', ...fields, requestId: 'compact' }), /TIMEOUT/);
  assert.equal(m.status.get(r.thread.id), 'unknown');
  await assert.rejects(m.dispatch({ action: 'compact', ...fields, requestId: 'retry' }), /REQUIRES_REVIEW/);
});

test('paged history requests newest turns first and preserves chronological order', async t => {
  const {manager:m, servers} = fixture(t);
  const a = await m.dispatch({action:'register',name:'A'});
  const started = await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const server = servers[0], request = server.request.bind(server);
  server.request = async (method, params) => {
    if (method === 'thread/read') return {thread:{id:started.thread.id}};
    if (method === 'thread/turns/list') {
      assert.equal(params.sortDirection,'desc');
      return params.cursor ? {data:[{id:'one'}]} : {data:[{id:'three'},{id:'two'}],nextCursor:'older'};
    }
    return request(method,params);
  };
  const fields={accountId:a.id,threadId:started.thread.id};
  const page=await m.dispatch({action:'read',...fields,limit:30});
  assert.deepEqual(page.thread.turns.map(t=>t.id),['two','three']);
  assert.equal(page.nextCursor,'older');
  assert.equal((await m.dispatch({action:'read',...fields,limit:30,cursor:'older'})).thread.turns[0].id,'one');
  await assert.rejects(m.dispatch({action:'read',...fields,limit:101}),/INVALID_PAGE/);
});

test('handoffs require source ownership and shared drafts never leak in overview', async t => {
  const {manager:m}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'}), b=await m.dispatch({action:'register',name:'B'});
  const start=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const fields={accountId:a.id,threadId:start.thread.id};
  await assert.rejects(m.dispatch({action:'handoff/create',...fields,accountId:b.id,title:'T',summary:'S'}),/THREAD_NOT_OWNED/);
  const handoff=await m.dispatch({action:'handoff/create',...fields,title:'T',summary:'S'});
  assert.equal((await m.dispatch({action:'handoff/read',id:handoff.id})).summary,'S');
  await m.dispatch({action:'draft/write',...fields,revision:null,text:'private draft'});
  assert.equal((await m.dispatch({action:'overview'})).threads[0].sharedDraft,undefined);
});
test('compact event polling excludes other threads content and scoped snapshots reject other accounts',async t=>{
  const {manager:m}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'}),b=await m.dispatch({action:'register',name:'B'});
  const start=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const threadId=start.thread.id, after=m.sequence;
  m.emitEvent(a.id,'item/agentMessage/delta',{threadId,delta:'selected'});
  m.emitEvent(b.id,'item/agentMessage/delta',{threadId:'other',delta:'private'});
  m.emitEvent(b.id,'turn/completed',{threadId:'other',turn:{id:'turn',status:'completed',items:['private']}});
  const result=await m.dispatch({action:'events',epoch:m.epoch,after,compact:true,accountId:a.id,threadId});
  assert.equal(result.events.length,2);
  assert.equal(result.events[0].params.delta,'selected');
  assert.equal(result.events[1].params.turn.items,undefined);
  assert.equal(result.sequence,m.sequence);
  const snapshot=await m.dispatch({action:'overview',accountId:a.id,threadId});
  assert.equal(snapshot.threads,undefined);
  await assert.rejects(m.dispatch({action:'overview',accountId:b.id,threadId}),/THREAD_NOT_OWNED/);
  await assert.rejects(m.dispatch({action:'events',epoch:m.epoch,after,compact:true,accountId:b.id,threadId}),/THREAD_NOT_OWNED/);
});

test('model capabilities are account-bound and applied to each turn', async t => {
  const { manager: m, servers } = fixture(t);
  const a = await m.dispatch({ action: 'register', name: 'A' });
  await m.server(a.id);
  const server = servers[0], request = server.request.bind(server);
  server.request = async (method, params) => {
    if (method === 'model/list') return params.cursor
      ? { data: [{ model:'luna', supportedReasoningEfforts:[{reasoningEffort:'xhigh'},{reasoningEffort:'max'}] }] }
      : { data: [{ model:'other', isDefault:true, supportedReasoningEfforts:[{reasoningEffort:'low'}] }], nextCursor:'next' };
    return request(method, params);
  };
  assert.equal((await m.dispatch({ action:'models', accountId:a.id })).data.length, 2);
  await assert.rejects(m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'bad',
    model:'other',effort:'max'}), /EFFORT_UNAVAILABLE/);
  const r = await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start',model:'luna',effort:'xhigh'});
  await m.dispatch({action:'send',accountId:a.id,threadId:r.thread.id,text:'Hej',model:'luna',effort:'xhigh',mode:'default',requestId:'send'});
  const turn = server.calls.find(c => c.method === 'turn/start');
  assert.equal(turn.params.collaborationMode.settings.model, 'luna');
  assert.equal(turn.params.collaborationMode.settings.reasoning_effort, 'xhigh');
  assert.equal(turn.params.sandboxPolicy.type, 'readOnly');
});

test('plan events, observed settings and guarded implementation preserve the same thread', async t => {
  const {manager:m,servers}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'});
  const r=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const fields={accountId:a.id,threadId:r.thread.id}, server=servers[0];
  const request=server.request.bind(server);
  server.request=async(method,params)=>method==='collaborationMode/list'
    ? {data:[{mode:'plan'},{mode:'default'}]} : request(method,params);
  await m.dispatch({action:'send',...fields,text:'Plan',model:'test',mode:'plan',requestId:'plan'});
  server.emit('notification',{method:'item/plan/delta',params:{threadId:r.thread.id,itemId:'plan1',delta:'# Plan'}});
  server.emit('notification',{method:'item/completed',params:{threadId:r.thread.id,item:{id:'plan1',type:'plan',text:'# Full plan'}}});
  server.emit('notification',{method:'thread/settings/updated',params:{threadId:r.thread.id,
    threadSettings:{model:'test',effort:'high',collaborationMode:{mode:'plan'},sandboxPolicy:{type:'readOnly'},approvalPolicy:'on-request'}}});
  assert.equal(m.live.get(r.thread.id).get('plan1').text,'# Full plan');
  assert.equal(m.state.threads[r.thread.id].appliedSettings.mode,'plan');
  await assert.rejects(m.dispatch({action:'prepare-implementation',...fields,worktreeId:'missing'}),/TURN_STATE_REQUIRES_REVIEW/);
  server.emit('notification',{method:'turn/completed',params:{threadId:r.thread.id,turn:{id:m.turns.get(r.thread.id),status:'completed'}}});
  const tree=await m.dispatch({action:'worktree',projectId:'test'});
  await m.dispatch({action:'stage-plan-worktree',...fields,worktreeId:tree.id});
  await m.dispatch({action:'prepare-implementation',...fields});
  await m.dispatch({action:'send',...fields,text:'Implement',model:'test',mode:'default',requestId:'implement'});
  const turn=server.calls.filter(c=>c.method==='turn/start').at(-1).params;
  assert.equal(turn.collaborationMode.mode,'default');
  assert.equal(turn.collaborationMode.settings.model,'test');
  assert.equal(turn.sandboxPolicy.type,'workspaceWrite');
  assert.equal(turn.cwd,m.state.threads[r.thread.id].cwd);
  assert.equal(m.state.threads[r.thread.id].writable,true);
});


test('multiline plan titles and failed resume reuse one checkout and reservation', async t => {
  const {manager:m,servers,storePath}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'});
  const r=await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const fields={accountId:a.id,threadId:r.thread.id}, server=servers[0];
  const original=server.request.bind(server);
  server.request=async(method,params)=>method==='collaborationMode/list'?{data:[{mode:'plan'},{mode:'default'}]}:original(method,params);
  await m.dispatch({action:'send',...fields,text:'=== TENKI ===\n\nStor plan',mode:'plan',requestId:'plan'});
  m.state.threads[r.thread.id].title='=== TENKI ===\n\nStor plan';
  server.emit('notification',{method:'turn/completed',params:{threadId:r.thread.id,turn:{id:m.turns.get(r.thread.id),status:'completed'}}});
  const request=server.request.bind(server); let fail=true;
  server.request=async(method,params)=>{
    if(method==='thread/resume' && fail){fail=false;throw Error('APP_SERVER_TIMEOUT');}
    return request(method,params);
  };
  await assert.rejects(m.dispatch({action:'prepare-implementation',...fields}),/PLAN_RESUME_FAILED/);
  const prep={...m.state.threads[r.thread.id].planPreparation};
  assert.ok(prep.worktreeId);assert.ok(prep.reservationId);
  await m.dispatch({action:'prepare-implementation',...fields});
  await m.dispatch({action:'prepare-implementation',...fields});
  const store=JSON.parse(fs.readFileSync(storePath,'utf8'));
  assert.equal(store.worktrees.filter(w=>w.id===prep.worktreeId).length,1);
  assert.equal(store.reservations.filter(w=>w.worktreeId===prep.worktreeId).length,1);
  assert.equal(store.tasks.filter(w=>w.id===prep.taskId).length,1);
  assert.equal(m.state.threads[r.thread.id].writable,true);
});

test('item paging is scoped and resume and fork never request a full transcript', async t => {
  const {manager:m,servers} = fixture(t);
  const a = await m.dispatch({action:'register',name:'A'});
  const b = await m.dispatch({action:'register',name:'B'});
  const start = await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const fields = {accountId:a.id,threadId:start.thread.id};
  const server = servers[0], request = server.request.bind(server);
  server.request = async (method,params) => {
    if (method === 'thread/read') {
      assert.equal(params.includeTurns,false);
      return {thread:{id:fields.threadId}};
    }
    if (method === 'thread/turns/list') assert.fail('item pages must not hydrate full turns');
    if (method === 'thread/items/list') return {
      data:[{turnId:'one',item:{id:params.cursor ? 'older' : 'newer'}}],
      nextCursor:params.cursor ? null : 'before'
    };
    return request(method,params);
  };
  const page = await m.dispatch({action:'read',...fields,itemLimit:1});
  assert.equal(page.thread.turns[0].items[0].id,'newer');
  assert.equal(page.nextCursor,'before');
  const earlier = await m.dispatch({action:'read',...fields,itemLimit:1,cursor:page.nextCursor});
  assert.equal(earlier.thread.turns[0].items[0].id,'older');
  assert.equal(earlier.nextCursor,null);
  await assert.rejects(m.dispatch({action:'read',...fields,itemLimit:1,accountId:b.id}),/THREAD_NOT_OWNED/);
  for (const invalid of [{itemLimit:0},{itemLimit:301},{itemLimit:1,limit:10},{itemLimit:10,cursor:'x'.repeat(4097)}])
    await assert.rejects(m.dispatch({action:'read',...fields,...invalid}),/INVALID_PAGE/);
  m.loaded.delete(fields.threadId);
  await m.dispatch({action:'resume',...fields});
  await m.dispatch({action:'fork',...fields});
  for (const method of ['thread/resume','thread/fork'])
    assert.equal(server.calls.find(c=>c.method===method).params.excludeTurns,true);
});
