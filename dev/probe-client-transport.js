'use strict';

const assert = require('node:assert/strict');
const { AppServer } = require('../lib/codex-app-server');
const binary = process.env.PROBE_CODEX;
const env = require('./synthetic-probe-guard').syntheticEnvironment();
const cwd = process.cwd();
const isolation = process.env.PROBE_ISOLATED ? { home: env.HOME, accountsDir: require('node:path').dirname(env.HOME) } : null;
async function connect() {
  const server = new AppServer(binary, env, cwd, isolation, {experimentalApi:true});
  server.on('request', m => {
    if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(m.method))
      server.respond(m.id, { decision: 'decline' });
    else server.reject(m.id);
  });
  return server.initialize();
}
async function main() {
  let server = await connect();
  const events = [];
  server.on('notification', e => events.push(e.method));
  try {
    await server.request('account/read', { refreshToken: false });
    await server.request('model/list', { limit: 5 });
    const start = await server.request('thread/start', { cwd, sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' });
    const threadId = start.thread.id;
    const initial = await server.request('thread/read', { threadId, includeTurns: true });
    assert.equal(initial.thread.turns.length, 0);
    const liveResume = await server.request('thread/resume', { threadId, sandbox: 'read-only', approvalPolicy: 'on-request' });
    assert.equal(liveResume.thread.id, threadId);
    const writable = await server.request('thread/start', { cwd, sandbox: 'workspace-write', approvalPolicy: 'on-request' });
    assert.equal(writable.sandbox.type, 'workspaceWrite');
    const completion = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('TURN_TIMEOUT')), 30000);
      server.on('notification', m => {
        if (m.method === 'turn/completed' && m.params.threadId === threadId) { clearTimeout(timer); resolve(m.params.turn); }
      });
    });
    await server.request('turn/start', { threadId, input: [{ type: 'text', text: 'Synthetic probe' }] });
    const turn = await completion;
    assert.equal(turn.status, 'completed');
    const read = await server.request('thread/read', { threadId, includeTurns: true });
    assert.ok(read.thread.turns.length);
    const page = await server.request('thread/turns/list', { threadId, itemsView: 'full', sortDirection: 'asc', limit: 100 });
    assert.ok(page.data.length && page.data[0].items.length);
    const newest = await server.request('thread/turns/list', { threadId, itemsView: 'full', sortDirection: 'desc', limit: 30 });
    assert.equal(newest.data[0].id, page.data.at(-1).id);
    const secondDone = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('SECOND_TURN_TIMEOUT')), 30000);
      const listener = m => {
        if (m.method === 'turn/completed' && m.params.threadId === threadId) {
          clearTimeout(timer); server.off('notification', listener); resolve(m.params.turn);
        }
      };
      server.on('notification', listener);
    });
    await server.request('turn/start', {threadId, input:[{type:'text',text:'Second synthetic probe'}]});
    assert.equal((await secondDone).status, 'completed');
    const firstPage = await server.request('thread/turns/list', {threadId, itemsView:'full', sortDirection:'desc', limit:1});
    assert.ok(firstPage.nextCursor);
    const olderPage = await server.request('thread/turns/list', {threadId, itemsView:'full', sortDirection:'desc', limit:1, cursor:firstPage.nextCursor});
    assert.notEqual(firstPage.data[0].id, olderPage.data[0].id);
    assert.equal(olderPage.data[0].id, turn.id);
    const matches = await server.request('thread/searchOccurrences', {threadId,searchTerm:'synthetic probe',limit:1});
    assert.equal(matches.data.length,1);
    assert.ok(matches.nextCursor);
    const more = await server.request('thread/searchOccurrences', {threadId,searchTerm:'synthetic probe',limit:1,cursor:matches.nextCursor});
    assert.equal(more.data.length,1);
    const anchor = await server.request('thread/turns/list', {threadId,itemsView:'full',sortDirection:'desc',
      limit:1,cursor:matches.data[0].turnCursor});
    assert.equal(anchor.data[0].id,matches.data[0].turnId);
    const fork = await server.request('thread/fork', { threadId, sandbox: 'read-only', approvalPolicy: 'on-request' });
    assert.notEqual(fork.thread.id, threadId);
    server.close();
    server = await connect();
    const resumed = await server.request('thread/resume', { threadId, sandbox: 'read-only', approvalPolicy: 'on-request' });
    assert.equal(resumed.thread.id, threadId);
    const list = await server.request('thread/list', { limit: 20 });
    assert.ok(list.data.some(t => t.id === threadId));
    console.log(JSON.stringify({ initialize: true, accountRead: true, models: true, start: true,
      completed: true, read: true, fork: true, restartResume: true, list: true, searchAndAnchor:true,
      toolEvents: events.some(m => m === 'item/started'), streamingEvents: events.filter(m => m.includes('delta')).length }));
  } finally { server.close(); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
