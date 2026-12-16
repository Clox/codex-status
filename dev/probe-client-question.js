'use strict';
// Synthetic model only. Exercise the installed App Server's question protocol.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const http = require('node:http'), assert = require('node:assert/strict');
const { AppServer } = require('../lib/codex-app-server');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-question-probe-'));
const accountsDir = path.join(root, 'accounts'), home = path.join(accountsDir, 'one');
const profile = path.join(home, 'codex'), project = path.join(root, 'project');
fs.mkdirSync(profile, { recursive: true }); fs.mkdirSync(project);
let sawTool = false, asked = false, server;
const model = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk;
  const input = JSON.parse(raw);
  const names = (input.tools || []).map(t => t.name || t.type);
  const finished = (input.input || []).some(i => i.type === 'function_call_output');
  sawTool ||= (input.tools || []).some(t => t.name === 'message_user' &&
    t.tools?.some(tool => tool.name === 'request_user_input'));
  const item = !finished && sawTool ? { id: 'fc', type: 'function_call', status: 'completed',
    call_id: 'call', namespace: 'message_user', name: 'request_user_input', arguments: JSON.stringify({ questions: [
      { id: 'q', header: 'Val', question: 'Fortsätta?', isOther: true,
        options: [{ label: 'Ja', description: 'Fortsätt' }, { label: 'Nej', description: 'Avstå' }] }
    ] }) } : { id: 'msg', type: 'message', role: 'assistant', status: 'completed',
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
  server = new AppServer(process.env.CODEX_BIN || process.env.HOME + '/.local/bin/codex', env, home, { accountsDir, home }, { userQuestions: true, experimentalApi: true });
  server.on('request', m => {
    if (m.method === 'item/tool/requestUserInput') {
      asked = true; server.respond(m.id, { answers: { q: { answers: ['Ja'] } } });
    } else server.reject(m.id);
  });
  await server.initialize();
  const thread = await server.request('thread/start', { cwd: project, sandbox: 'read-only',
    approvalPolicy: 'on-request' });
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('QUESTION_TIMEOUT')), 20000);
    server.on('notification', m => {
      if (m.method === 'turn/completed' && m.params.threadId === thread.thread.id) {
        clearTimeout(timer); resolve(m.params.turn.status);
      }
    });
  });
  await server.request('turn/start', { threadId: thread.thread.id, input: [{ type: 'text', text: 'Synthetic question' }] });
  const status = await done;
  console.log(JSON.stringify({ toolAvailable: sawTool, questionReceived: asked, status, synthetic: true }));
  assert.equal(asked, true); assert.equal(status, 'completed');
}
main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => {
  server?.close(); model.close(); fs.rmSync(root, { recursive: true, force: true });
});
