'use strict';
// Synthetic model only. Exercise the installed App Server's question protocol.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const http = require('node:http'), assert = require('node:assert/strict');
const { AppServer } = require('../lib/codex-app-server');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-question-probe-'));
const accountsDir = path.join(root, 'accounts'), home = path.join(accountsDir, 'one');
const profile = path.join(home, 'codex'), project = path.join(root, 'project');
fs.mkdirSync(profile, { recursive: true }); fs.mkdirSync(project);
let server;
const model = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk;
  const input = JSON.parse(raw);
  const item = { id: 'msg', type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: 'Klart', annotations: [] }] };
  const response = { id: 'resp', object: 'response', status: 'completed', output: [item],
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
  const events = [{ type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item },
    { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response }];
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join(''));
});
async function main() {
  await new Promise(r => model.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(profile, 'config.toml'), 'model = "test"\nmodel_provider = "local_test"\n' +
    '[model_providers.local_test]\nname = "Synthetic"\nbase_url = "http://127.0.0.1:' + model.address().port +
    '/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n');
  const env = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: home, CODEX_HOME: profile, LANG: 'C.UTF-8',
    XDG_CONFIG_HOME: home + '/config', XDG_CACHE_HOME: home + '/cache', XDG_DATA_HOME: home + '/data' };
  server = new AppServer(process.env.CODEX_BIN || process.env.HOME + '/.local/bin/codex', env, home,
    { accountsDir, home }, { userQuestions: true, experimentalApi: true });
  server.on('request', m => server.reject(m.id));
  await server.initialize();
  const modes = await server.request('collaborationMode/list');
  assert.ok(modes.data.some(m => m.mode === 'plan') && modes.data.some(m => m.mode === 'default'));
  console.log(JSON.stringify({ modes: modes.data.map(x => ({ mode: x.mode, model: x.model, name: x.name })) }));
  const thread = await server.request('thread/start', { cwd: project, sandbox: 'read-only', approvalPolicy: 'on-request' });
  for (const mode of ['plan', 'default']) {
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('PLAN_TIMEOUT')), 20000);
      const listener = m => {
        if (m.method === 'turn/completed' && m.params.threadId === thread.thread.id) {
          clearTimeout(timer); server.off('notification', listener); resolve(m.params.turn.status);
        }
      };
      server.on('notification', listener);
    });
    await server.request('turn/start', { threadId: thread.thread.id, input: [{ type: 'text', text: 'Synthetic plan' }],
      collaborationMode: { mode, settings: { model: 'test', developer_instructions: null } } });
    assert.equal(await done, 'completed');
  }
  const compactEvents = [];
  const compacted = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('COMPACT_TIMEOUT')), 20000);
    const listener = m => {
      if (m.params?.threadId === thread.thread.id) compactEvents.push(m.method);
      if (m.method === 'turn/completed' && m.params.threadId === thread.thread.id) {
        clearTimeout(timer); server.off('notification', listener); resolve(m.params.turn.status);
      }
    };
    server.on('notification', listener);
  });
  await server.request('thread/compact/start', { threadId: thread.thread.id });
  assert.equal(await compacted, 'completed');
  console.log(JSON.stringify({ compactionCompleted: true, events: compactEvents.filter(x => x.startsWith('turn/') || x.startsWith('item/')), synthetic: true }));
  console.log(JSON.stringify({ planAndDefaultCompleted: true, synthetic: true }));
}
main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => {
  server?.close(); model.close(); fs.rmSync(root, { recursive: true, force: true });
});
