'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const releases=require('../lib/codex-client-release');
test('preparation archives a clean trusted commit without changing active releases', t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'codex-release-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const repo=path.join(root,'repo'), base=path.join(root,'dev');
  for(const d of ['bin','lib','web','dev','systemd']) fs.mkdirSync(path.join(repo,d),{recursive:true});
  fs.mkdirSync(path.join(base,'releases'),{recursive:true});
  const write=(f,v)=>fs.writeFileSync(path.join(repo,f),v);
  write('bin/codex-client-daemon.js',''); write('lib/codex-client-manager.js','');
  write('web/index.html','hello'); write('dev/codex-status-dev','#!/bin/sh\n');
  write('systemd/codex-status-dev-mobile.service','[Unit]\n');
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
  git('init','-q'); git('add','.'); git('-c','user.name=Test','-c','user.email=test@example.test','commit','-qm','seed');
  releases.configure(base,repo);
  const c=releases.prepare(base,repo,'thread');
  assert.equal(releases.verify(base,c.id).commit,git('rev-parse','HEAD'));
  assert.equal(releases.prepare(base,repo,'thread').id,c.id);
  assert.equal(fs.existsSync(path.join(base,'current')),false);
  write('web/index.html','dirty');
  assert.throws(()=>releases.prepare(base,repo,'thread'),/RELEASE_SOURCE_DIRTY/);
  fs.writeFileSync(path.join(base,'releases',c.id,'web','index.html'),'changed');
  assert.throws(()=>releases.verify(base,c.id),/RELEASE_CHANGED/);
  assert.throws(()=>releases.verify(base,'../../current'),/RELEASE_INVALID/);
  assert.equal(releases.eligible(base,root),false);
});
test('activation guard refuses a busy client and preserves rollback on success',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'codex-activation-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const base=path.join(root,'dev'), old=path.join(base,'releases','release.old'), next=path.join(base,'releases','release.next');
  for(const d of [path.join(old,'bin'),next,path.join(root,'tools')]) fs.mkdirSync(d,{recursive:true});
  fs.writeFileSync(path.join(old,'bin','codex-client-maintenance.js'),'process.exit(1);');
  fs.writeFileSync(path.join(next,'launcher'),'#!/bin/sh\n',{mode:0o755});
  fs.writeFileSync(path.join(next,'commit'),'abc');
  fs.symlinkSync(old,path.join(base,'current'));fs.symlinkSync(next,path.join(base,'staged'));
  const ctl=path.join(root,'tools','systemctl');
  fs.writeFileSync(ctl,'#!/bin/sh\necho "$*" >> "$TEST_LOG"\n[ "$1" = "--user" ] && [ "$2" = "is-active" ] && [ "${TEST_BUSY:-0}" = 1 ]\n',{mode:0o755});
  const {spawnSync}=require('node:child_process');
  const script=path.join(__dirname,'..','bin','codex-release-activate.sh');
  const run=busy=>spawnSync('/bin/bash',[script,base,'staged'],{encoding:'utf8',
    env:{...process.env,PATH:path.dirname(ctl)+':'+process.env.PATH,TEST_LOG:path.join(root,'log'),TEST_BUSY:String(busy)}});
  assert.notEqual(run(1).status,0);
  assert.equal(fs.realpathSync(path.join(base,'current')),old);
  assert.doesNotMatch(fs.readFileSync(path.join(root,'log'),'utf8'),/ stop /);
  assert.equal(run(0).status,0);
  assert.equal(fs.realpathSync(path.join(base,'current')),next);
  assert.equal(fs.realpathSync(path.join(base,'previous')),old);
});
test('a running development thread can prepare its committed release without stopping itself',async t=>{
  const {ClientManager}=require('../lib/codex-client-manager');
  const {addProject}=require('../lib/codex-center');
  const {EventEmitter}=require('node:events');
  const {randomUUID}=require('node:crypto');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'codex-self-release-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const repo=path.join(root,'repo'), base=path.join(root,'dev');
  for(const d of ['bin','lib','web','dev','systemd']) fs.mkdirSync(path.join(repo,d),{recursive:true});
  fs.mkdirSync(path.join(base,'releases'),{recursive:true});
  for(const f of ['bin/codex-client-daemon.js','lib/codex-client-manager.js','web/index.html',
    'dev/codex-status-dev','systemd/codex-status-dev-mobile.service']) fs.writeFileSync(path.join(repo,f),'');
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'}).trim();
  git('init','-q');git('add','.');git('-c','user.name=Test','-c','user.email=test@example.test','commit','-qm','seed');
  releases.configure(base,repo);
  const store=path.join(root,'store.json');addProject({id:'test',name:'Test',path:repo},store);
  class Fake extends EventEmitter {
    async initialize(){}
    async request(method,p){
      if(method==='model/list') return {data:[{model:'test',isDefault:true}]};
      if(method==='account/read') return {account:{type:'chatgpt',email:'test@example.test'}};
      if(method==='thread/start') return {thread:{id:randomUUID()}};
      if(method==='turn/start') return {turn:{id:randomUUID()}};
      return {};
    }
    close(){}
  }
  const m=new ClientManager({root:path.join(root,'client'),storePath:store,releaseBase:base,serverFactory:()=>new Fake()});
  const a=await m.dispatch({action:'register',name:'Test'});
  const tree=await m.dispatch({action:'worktree',projectId:'test'});
  const thread=await m.dispatch({action:'start',accountId:a.id,projectId:'test',worktreeId:tree.id,writable:true,requestId:'start'});
  const fields={accountId:a.id,threadId:thread.thread.id};
  await m.dispatch({action:'send',...fields,text:'Synthetic',requestId:'send'});
  assert.equal((await m.dispatch({action:'release/check',...fields})).eligible,true);
  const candidate=await m.dispatch({action:'release/prepare',...fields});
  assert.equal(releases.verify(base,candidate.id).commit,git('rev-parse','HEAD'));
  assert.ok(m.turns.has(fields.threadId));
  assert.equal(fs.existsSync(path.join(base,'current')),false);
});
