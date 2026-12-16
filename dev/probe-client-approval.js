'use strict';

const assert = require('node:assert/strict');
const { AppServer } = require('../lib/codex-app-server');
const env = require('./synthetic-probe-guard').syntheticEnvironment();
const server = new AppServer(process.env.PROBE_CODEX, env, process.cwd());
let approval = false;
server.on('request', m => {
  if (m.method === 'item/commandExecution/requestApproval') {
    approval = true;
    server.respond(m.id, { decision: 'decline' });
  } else server.reject(m.id);
});
function completion(threadId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('TURN_TIMEOUT')), 20000);
    const listener = m => {
      if (m.method === 'turn/completed' && m.params.threadId === threadId) {
        clearTimeout(timer); server.off('notification', listener); resolve(m.params.turn);
      }
    };
    server.on('notification', listener);
  });
}
async function main() {
  try {
    await server.initialize();
    const start = () => server.request('thread/start', { cwd: process.cwd(), sandbox: 'read-only',
      approvalPolicy: 'on-request', approvalsReviewer: 'user' });
    const first = await start();
    let done = completion(first.thread.id);
    await server.request('turn/start', { threadId: first.thread.id, input: [{ type: 'text', text: 'approval-test' }] });
    await done;
    assert.equal(approval, true);
    const second = await start();
    done = completion(second.thread.id);
    const turn = await server.request('turn/start', { threadId: second.thread.id, input: [{ type: 'text', text: 'interrupt-test' }] });
    await new Promise(resolve => setTimeout(resolve, 400));
    await server.request('turn/interrupt', { threadId: second.thread.id, turnId: turn.turn.id });
    const interrupted = await done;
    assert.equal(interrupted.status, 'interrupted');
    console.log(JSON.stringify({ approvalRequestedAndDeclined: true, interrupt: true }));
  } finally { server.close(); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
