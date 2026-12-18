'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { EventEmitter } = require('node:events');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { ClientManager } = require('../lib/codex-client-manager');
const { addProject } = require('../lib/codex-center');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'client-recovery-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const project = path.join(root, 'project'); fs.mkdirSync(project);
  execFileSync('git', ['init','-q',project]);
  execFileSync('git', ['-C',project,'-c','user.name=Test','-c','user.email=test@example.test','commit','-q','--allow-empty','-m','seed']);
  const storePath = path.join(root, 'store.json'), client = path.join(root, 'client');
  addProject({ id:'test', name:'Test', path:project }, storePath);
  const servers = [];
  class Fake extends EventEmitter {
    constructor() { super(); this.calls=[]; servers.push(this); }
    async initialize() {}
    async request(method, params) {
      this.calls.push({method,params});
      if (method === 'model/list') return {data:[{model:'test',isDefault:true}]};
      if (method === 'account/read') return { account:{type:'chatgpt',email:'test@example.test'} };
      if (method === 'thread/start') return { thread:{id:randomUUID()} };
      if (method === 'thread/resume') return { thread:{status:{type:'idle'}} };
      if (method === 'turn/start') {
        const turn = {id:randomUUID()}; this.emit('notification',{method:'turn/started',params:{threadId:params.threadId,turn}});
        return {turn};
      }
      return {};
    }
    respond(id, result) { this.answer={id,result}; }
    reject() {}
    close() {}
  }
  const options = {root:client,storePath,serverFactory:()=>new Fake()};
  const m = new ClientManager(options);
  const a = await m.dispatch({action:'register',name:'A'});
  const r = await m.dispatch({action:'start',accountId:a.id,projectId:'test',requestId:'start'});
  const fields = {accountId:a.id,threadId:r.thread.id};
  await m.dispatch({action:'send',...fields,text:'First',requestId:'first'});
  return {m,fields,server:servers[0],options,client,servers};
}
function complete(m, server, fields, status='completed') {
  server.emit('notification',{method:'turn/completed',params:{threadId:fields.threadId,
    turn:{id:m.turns.get(fields.threadId),status}}});
}
test('queue edits are revision checked and one item is sent per confirmed completion', async t => {
  const {m,fields,server}=await setup(t);
  let q=await m.dispatch({action:'queue/update',...fields,operation:'add',revision:null,text:'Second'});
  const first=q.items[0].id, stale=q.revision;
  q=await m.dispatch({action:'queue/update',...fields,operation:'add',revision:q.revision,text:'Third'});
  await assert.rejects(m.dispatch({action:'queue/update',...fields,operation:'edit',revision:stale,itemId:first,text:'old'}),/QUEUE_CONFLICT/);
  q=await m.dispatch({action:'queue/update',...fields,operation:'move',revision:q.revision,itemId:q.items[1].id,direction:'up'});
  assert.equal(q.items[0].text,'Third');
  complete(m,server,fields);
  for(let i=0;i<50 && server.calls.filter(c=>c.method==='turn/start').length<2;i++) await sleep(20);
  assert.equal(server.calls.filter(c=>c.method==='turn/start').length,2);
  assert.equal(m.state.queues[fields.threadId].items[0].state,'sent');
  complete(m,server,fields,'interrupted'); await sleep(50);
  assert.equal(m.state.queues[fields.threadId].items[1].state,'paused');
  assert.equal(server.calls.filter(c=>c.method==='turn/start').length,2);
});
test('restart expires requests, pauses queues and never replays uncertain work', async t => {
  const {m,fields,server,options}=await setup(t);
  const turnId=m.turns.get(fields.threadId);
  server.emit('request',{id:77,method:'item/tool/requestUserInput',params:{...fields,turnId,
    questions:[{id:'q',question:'Vilket?'}]}});
  const key=[...m.pending.keys()][0];
  await m.dispatch({action:'queue/update',...fields,operation:'add',revision:null,text:'Later'});
  const reopened=new ClientManager(options);
  assert.equal(reopened.status.get(fields.threadId),'unknown');
  assert.equal(reopened.state.queues[fields.threadId].items[0].state,'paused');
  assert.equal(reopened.state.requestJournal.find(e=>e.key===key).state,'expired');
  await assert.rejects(reopened.dispatch({action:'respond',key,answers:{q:'Ja'}}),/REQUEST_EXPIRED/);
  const q=reopened.state.queues[fields.threadId];
  await assert.rejects(reopened.dispatch({action:'queue/run',...fields,revision:q.revision}),/REQUIRES_REVIEW/);
  assert.equal(server.answer,undefined);
});
test('lost send response remains uncertain and blocks subsequent queue delivery', async t => {
  const {m,fields,server}=await setup(t);
  let q=await m.dispatch({action:'queue/update',...fields,operation:'add',revision:null,text:'Later'});
  complete(m,server,fields,'interrupted');
  const request=server.request.bind(server);
  server.request=async(method,p)=>{if(method==='turn/start') throw Error('APP_SERVER_TIMEOUT');return request(method,p);};
  q=await m.dispatch({action:'queue/run',...fields,revision:q.revision});
  assert.equal(q.items[0].state,'uncertain');
  assert.equal(m.status.get(fields.threadId),'unknown');
  await assert.rejects(m.dispatch({action:'queue/run',...fields,revision:q.revision}),/REQUIRES_REVIEW/);
});
test('SIGKILL recovery expires live requests and preserves paused queue', async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'client-kill-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const project=path.join(root,'project'); fs.mkdirSync(project);
  execFileSync('git',['init','-q',project]);
  execFileSync('git',['-C',project,'-c','user.name=Test','-c','user.email=test@example.test','commit','-q','--allow-empty','-m','seed']);
  const store=path.join(root,'store.json'), client=path.join(root,'client');
  addProject({id:'test',name:'Test',path:project},store);
  const {fork}=require('node:child_process');
  const child=fork(path.join(__dirname,'fixtures/client-crash-worker.js'),[client,store],{stdio:['ignore','ignore','pipe','ipc']});
  const fields=await new Promise((resolve,reject)=>{
    child.once('message',m=>m.error?reject(Error(m.error)):resolve(m));
    child.once('exit',code=>reject(Error('Unexpected exit '+code)));
  });
  const exited=new Promise(r=>child.once('exit',(code,signal)=>r({code,signal})));
  child.kill('SIGKILL'); assert.equal((await exited).signal,'SIGKILL');
  const m=new ClientManager({root:client,storePath:store,serverFactory:()=>{throw Error('NO_RESTART');}});
  assert.equal(m.status.get(fields.threadId),'unknown');
  assert.equal(m.state.queues[fields.threadId].items[0].state,'paused');
  assert.equal(m.state.requestJournal[0].state,'expired');
  assert.equal(m.pending.size,0);
  await assert.rejects(m.dispatch({action:'respond',key:m.state.requestJournal[0].key,answers:{q:'Ja'}}),/REQUEST_EXPIRED/);
});
test('concurrent clients cannot overwrite a queue and server loss expires its requests', async t=>{
  const {m,fields,server,options}=await setup(t);
  const writes=await Promise.allSettled(['One','Two'].map(text=>
    m.dispatch({action:'queue/update',...fields,operation:'add',revision:null,text})));
  assert.equal(writes.filter(r=>r.status==='fulfilled').length,1);
  assert.match(writes.find(r=>r.status==='rejected').reason.message,/QUEUE_CONFLICT/);
  const turnId=m.turns.get(fields.threadId);
  server.emit('request',{id:31,method:'item/commandExecution/requestApproval',params:{
    ...fields,turnId,command:'synthetic'}});
  const key=[...m.pending.keys()][0];
  server.emit('disconnected');
  assert.equal(m.status.get(fields.threadId),'unknown');
  assert.equal(m.state.queues[fields.threadId].items[0].state,'paused');
  assert.equal(m.state.requestJournal.find(e=>e.key===key).state,'expired');
  await assert.rejects(m.dispatch({action:'respond',key,decision:'accept'}),/REQUEST_EXPIRED/);
  assert.equal(server.answer,undefined);
  const reopened=new ClientManager(options);
  assert.equal(reopened.status.get(fields.threadId),'unknown');
});
