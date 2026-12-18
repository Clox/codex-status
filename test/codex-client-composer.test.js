'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {ClientManager}=require('../lib/codex-client-manager');
const {attachmentInput}=require('../lib/codex-client-composer');
const {addProject}=require('../lib/codex-center');
const {EventEmitter}=require('node:events');
const {randomUUID}=require('node:crypto');
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX8AAAAASUVORK5CYII=';
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'composer-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const project=path.join(root,'project');fs.mkdirSync(project);
  require('node:child_process').execFileSync('git',['init','-q',project]);
  require('node:child_process').execFileSync('git',['-C',project,'-c','user.name=Test','-c','user.email=test@example.test',
    'commit','-q','--allow-empty','-m','seed']);
  const storePath=path.join(root,'store.json');addProject({id:'project',name:'Project',path:project},storePath);
  const calls=[];
  class Server extends EventEmitter {
    async initialize() {}
    async request(method,params) {
      calls.push({method,params});
      if(method==='model/list') return {data:[{model:'test',isDefault:true}]};
      if(method==='account/read') return {account:{type:'chatgpt',email:'test@example.test'}};
      if(method==='account/rateLimits/read') return {ordinaryUsageAllowed:true};
      if(method==='thread/start') return {thread:{id:randomUUID()}};
      if(method==='turn/start') return {turn:{id:randomUUID()}};
      if(method==='thread/searchOccurrences') return {data:[{itemId:'item',turnCursor:'cursor'}],nextCursor:null};
      return {};
    }
    close() {}
  }
  const options={root:path.join(root,'client'),storePath,serverFactory:()=>new Server()};
  return {manager:new ClientManager(options),options,calls};
}
test('drafts and preferences persist per scope and reject stale or invalid writes',async t=>{
  const {manager:m,options}=fixture(t), scope={projectId:'project'};
  const initial=await m.dispatch({action:'composer/read',scope});
  assert.equal(initial.revision,null);
  const saved=await m.dispatch({action:'composer/write',scope,revision:null,text:'Draft',images:[png],files:[{name:'a.txt',text:'hello'}]});
  await assert.rejects(m.dispatch({action:'composer/write',scope,revision:null,text:'stale'}),/DRAFT_CONFLICT/);
  const reopened=new ClientManager(options);
  assert.deepEqual(await reopened.dispatch({action:'composer/read',scope}),saved);
  assert.equal((await reopened.dispatch({action:'composer/read',scope:{}})).text,'');
  await assert.rejects(m.dispatch({action:'composer/read',scope:{projectId:'missing'}}),/PROJECT_NOT_FOUND/);
  const pref=await m.dispatch({action:'composer/preferences/write',projectId:'project',revision:null,values:{model:'gpt-5.2',mode:'plan'}});
  assert.deepEqual((await reopened.dispatch({action:'composer/preferences/read',projectId:'project'})).values,pref.values);
  assert.deepEqual((await m.dispatch({action:'composer/preferences/read'})).values,{});
  await assert.rejects(m.dispatch({action:'composer/preferences/write',revision:null,values:{mode:'unsafe'}}),/INVALID_PREFERENCES/);
});
test('attachment validation rejects spoofed images, traversal and oversized payloads',()=>{
  assert.equal(attachmentInput({images:[png]}).images.length,1);
  assert.throws(()=>attachmentInput({images:['data:image/png;base64,AAAA']}),/INVALID_IMAGES/);
  assert.throws(()=>attachmentInput({files:[{name:'../secret',text:'x'}]}),/INVALID_FILES/);
  assert.throws(()=>attachmentInput({files:[{name:'a',text:'x'.repeat(262145)}]}),/INVALID_FILES/);
  assert.throws(()=>attachmentInput({images:Array(5).fill(png)}),/INVALID_ATTACHMENTS/);
});
test('queued attachments reach the real protocol shape and are removed after delivery',async t=>{
  const {manager:m,calls}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'});
  const s=await m.dispatch({action:'start',accountId:a.id,projectId:'project',requestId:'start'});
  const fields={accountId:a.id,threadId:s.thread.id};
  const q=await m.dispatch({action:'queue/update',...fields,operation:'add',revision:null,text:'',images:[png],files:[{name:'a.txt',text:'hello'}]});
  const result=await m.dispatch({action:'queue/run',...fields,revision:q.revision});
  assert.equal(result.items[0].state,'sent');
  assert.equal(result.items[0].images,undefined);
  const input=calls.find(c=>c.method==='turn/start').params.input;
  assert.equal(input[0].type,'image');assert.equal(input[0].url,png);
  assert.match(input[1].text,/hello/);
  const search=await m.dispatch({action:'history/search',...fields,searchTerm:'hello',limit:5});
  assert.equal(search.data[0].itemId,'item');
  assert.deepEqual(calls.at(-1).params,{threadId:fields.threadId,searchTerm:'hello',limit:5});
});
test('thread drafts cannot be read with another account',async t=>{
  const {manager:m}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'}),b=await m.dispatch({action:'register',name:'B'});
  const s=await m.dispatch({action:'start',accountId:a.id,projectId:'project',requestId:'start'});
  await assert.rejects(m.dispatch({action:'composer/read',scope:{accountId:b.id,threadId:s.thread.id}}),/THREAD_NOT_OWNED/);
});
test('legacy adoption requires account-visible history and never grants write access',async t=>{
  const {manager:m,options}=fixture(t);
  const a=await m.dispatch({action:'register',name:'A'});
  const server=await m.server(a.id), original=server.request.bind(server);
  const threadId='legacy-thread', cwd=path.join(path.dirname(options.storePath),'project');
  m.legacyReader=async()=>({cwd});
  let visible=false;
  server.request=async(method,params)=>{
    if(method==='thread/list') {
      assert.equal(params.currentAccountOnly,true);assert.deepEqual(params.includedThreadIds,[threadId]);
      return {data:visible&&!params.archived?[{id:threadId,cwd,name:'Legacy'}]:[]};
    }
    return original(method,params);
  };
  const fields={instanceId:'default',threadId,accountId:a.id};
  assert.deepEqual(await m.dispatch({action:'legacy/check',...fields}),{available:false});
  await assert.rejects(m.dispatch({action:'legacy/adopt',...fields}),/LEGACY_ACCOUNT_HISTORY_UNAVAILABLE/);
  visible=true;
  assert.deepEqual(await m.dispatch({action:'legacy/adopt',...fields}),{accountId:a.id,threadId});
  assert.equal(m.state.threads[threadId].writable,false);
  assert.equal(m.status.get(threadId),'unknown');
});
