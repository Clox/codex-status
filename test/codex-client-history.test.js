'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { AppServer } = require('../lib/codex-app-server');
const { itemPage, historyPage } = require('../lib/codex-client-history');

test('oversized history fails only that request and preserves concurrent RPCs and events', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'history-rpc-'));
  const binary = path.join(root, 'server');
  fs.writeFileSync(binary, `#!/usr/bin/env node
    const input = require('node:readline').createInterface({input:process.stdin});
    input.on('line', line => {
      const {id} = JSON.parse(line);
      if (id === 1) {
        process.stdout.write('{"id":1,"result":"');
        process.stdout.write('x'.repeat(16 * 1024 * 1024));
        process.stdout.write('"}\\n{"method":"stillConnected"}\\n');
      } else process.stdout.write(JSON.stringify({id,result:'åäö'})+'\\n');
    });`, {mode:0o700});
  const app = new AppServer(binary, process.env, root);
  t.after(() => { app.close(); fs.rmSync(root,{recursive:true,force:true}); });
  const events = [];
  app.on('notification', e => events.push(e.method));
  const oversized = assert.rejects(app.request('thread/turns/list'), /APP_SERVER_RESPONSE_TOO_LARGE/);
  const other = app.request('thread/read');
  await oversized;
  assert.equal(await other, 'åäö');
  assert.deepEqual(events, ['stillConnected']);
  assert.equal(app.closed, false);
  assert.equal(app.pending.size, 0);
});

test('split a large turn across pages without losing order or advancing on a rejected read', async () => {
  const entries = Array.from({length:9}, (_,i) => ({turnId:i < 2 ? 'a' : 'b',item:{id:String(i)}})).reverse();
  const calls = [];
  const server = {async request(method, p) {
    assert.equal(method,'thread/items/list');
    assert.equal(p.sortDirection,'desc');
    assert.equal(p.threadId,'thread');
    const start = Number(p.cursor || 0);
    calls.push([start,p.limit]);
    if (p.limit > 2) throw Error('APP_SERVER_RESPONSE_TOO_LARGE');
    const end = start+p.limit;
    return {data:entries.slice(start,end), nextCursor:end < entries.length ? String(end) : null};
  }};
  let cursor, ids = [];
  do {
    const page = await itemPage(server,'thread',8,cursor);
    ids.unshift(...page.turns.flatMap(turn => turn.items.map(i => i.id)));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(calls.slice(0,3), [[0,8],[0,4],[0,2]]);
  assert.deepEqual(ids,['0','1','2','3','4','5','6','7','8']);
});

test('no retries for disconnects, invalid cursor progress or an oversized single item', async () => {
  for (const reason of ['APP_SERVER_DISCONNECTED','APP_SERVER_RESPONSE_TOO_LARGE','HISTORY_PAGE_INVALID']) {
    let calls = 0;
    const server = {async request() {
      calls++;
      if (reason === 'HISTORY_PAGE_INVALID') return {data:[],nextCursor:'same'};
      throw Error(reason);
    }};
    await assert.rejects(historyPage(server,'thread/items/list',{cursor:'same',limit:reason === 'APP_SERVER_RESPONSE_TOO_LARGE' ? 1 : 100}),new RegExp(reason));
    assert.equal(calls,1);
  }
});
