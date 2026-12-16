'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { ClientManager } = require('../lib/codex-client-manager');
const { AppServer } = require('../lib/codex-app-server');
const { addProject } = require('../lib/codex-center');

async function main() {
  const root = path.join(process.cwd(), 'workflow');
  const project = path.join(root, 'project');
  fs.mkdirSync(project, { recursive: true });
  execFileSync('git', ['init', '-q', project]);
  execFileSync('git', ['-C', project, '-c', 'user.name=Test', '-c', 'user.email=test@example.test',
    'commit', '-q', '--allow-empty', '-m', 'seed']);
  const storePath = path.join(root, 'store.json');
  addProject({ id: 'test', name: 'Test', path: project }, storePath);
  const factory = (binary, env, home) => {
    fs.mkdirSync(env.CODEX_HOME, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(env.CODEX_HOME, 'config.toml'),
      'model = "test-model"\nmodel_provider = "local_test"\n[model_providers.local_test]\nname = "Synthetic"\n' +
      'base_url = "' + process.env.PROBE_MODEL_URL + '"\nwire_api = "responses"\nrequires_openai_auth = false\n');
    const server = new AppServer(binary, env, home, { accountsDir: path.dirname(home), home });
    const request = server.request.bind(server);
    server.request = (method, params) => {
      if (method === 'account/read') return Promise.resolve({ account: { type: 'chatgpt', email: home + '@example.test' } });
      if (method === 'account/rateLimits/read') return Promise.resolve({ ordinaryUsageAllowed: true });
      return request(method, params);
    };
    server.on('request', m => server.reject(m.id));
    return server;
  };
  const make = () => new ClientManager({ root: path.join(root, 'client'), storePath,
    binary: process.env.PROBE_CODEX, serverFactory: factory });
  let manager = make();
  const wait = async threadId => {
    for (let i = 0; i < 300; i++) {
      if (['completed', 'failed', 'interrupted'].includes(manager.status.get(threadId))) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('WORKFLOW_TIMEOUT');
  };
  try {
    const accounts = await Promise.all(['A', 'B'].map(name => manager.dispatch({ action: 'register', name })));
    const starts = await Promise.all(accounts.map((a, i) => manager.dispatch({
      action: 'start', accountId: a.id, projectId: 'test', requestId: 'start' + i
    })));
    const fields = starts.map((s, i) => ({ accountId: accounts[i].id, threadId: s.thread.id }));
    const empty = await manager.dispatch({ action: 'read', ...fields[0] });
    assert.equal(empty.thread.turns.length, 0);
    await Promise.all(fields.map((f, i) => manager.dispatch({ action: 'send', ...f, text: 'Synthetic probe', requestId: 'send' + i })));
    await Promise.all(fields.map(f => wait(f.threadId)));
    for (const f of fields) {
      assert.equal(manager.status.get(f.threadId), 'completed');
      const read = await manager.dispatch({ action: 'read', ...f });
      assert.ok(read.thread.turns.length);
    }
    manager.close();
    manager = make();
    await manager.dispatch({ action: 'resume', ...fields[0] });
    await manager.dispatch({ action: 'send', ...fields[0], text: 'Synthetic continuation', requestId: 'continued' });
    await wait(fields[0].threadId);
    assert.equal(manager.status.get(fields[0].threadId), 'completed');
    console.log(JSON.stringify({ clientWorkflow: true, simultaneousSyntheticProfiles: 2, emptyRead: true,
      streamed: manager.sequence > 0, restartAndContinue: true, realAuthentication: false }));
  } finally { manager.close(); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
