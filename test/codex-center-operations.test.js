'use strict';
require('./test-isolation');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { discoverDevProjects } = require('../lib/codex-center-dev-discovery');
const { readStore } = require('../lib/codex-center-store');
const { createTask } = require('../lib/codex-center');
const { threadActivity } = require('../lib/codex-center-threads');
const { attentionItems, aggregate, protectedWorktree, guardReservation, createOperations } = require('../lib/codex-center-operations');

function temp(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'center-ops-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
test('old activity is uncertain and recent file evidence can corroborate an active turn',()=>{
  const state={activeTurns:{a:{threadId:'t',startedAtMs:100}}};
  assert.equal(threadActivity('t',state,{healthy:true},2000000).state,'uncertain');
  assert.equal(threadActivity('t',state,{healthy:true,rolloutMtimeMs:1999000},2000000).state,'running');
  assert.equal(threadActivity('t',state,{healthy:false,rolloutMtimeMs:1999000},2000000).state,'unknown');
});
test('historical attention and acknowledgements are independent of thread state',()=>{
  const now=200000000;
  const threads=[{id:'a',title:'A',instanceId:'i',activity:{state:'failed',observedAtMs:now-1000}},
    {id:'b',title:'B',instanceId:'i',activity:{state:'interrupted',observedAtMs:1}}];
  const prefs={acknowledgements:{}};
  const items=attentionItems(threads,[],prefs,now);
  assert.equal(items[0].historical,false);assert.equal(items[1].historical,true);
  prefs.acknowledgements[items[0].fingerprint]='now';
  assert.equal(attentionItems(threads,[],prefs,now)[0].acknowledged,true);
  assert.equal(threads[0].activity.state,'failed');
});
test('protected checkouts cannot be reserved and generated task IDs are valid',t=>{
  const root=temp(t), repo=path.join(root,'repo'), linked=path.join(root,'linked'), storePath=path.join(root,'state','store.json');
  fs.mkdirSync(repo);
  const git=args=>{const r=spawnSync('git',['-C',repo,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);};
  git(['init','-b','main']);git(['-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','initial']);
  git(['worktree','add','-b','feature',linked]);
  const loc={home:root,configHome:path.join(root,'.config'),cacheHome:path.join(root,'.cache'),dataHome:path.join(root,'.local/share'),registry:path.join(root,'registry.json')};
  discoverDevProjects({storePath,roots:[root],loc});
  const store=readStore(storePath), project=store.projects[0], main=store.worktrees.find(w=>w.path===repo), feature=store.worktrees.find(w=>w.path===linked);
  assert.equal(protectedWorktree(main,project),true);
  assert.throws(()=>guardReservation(storePath,main.id),/WORKTREE_PROTECTED/);
  assert.doesNotThrow(()=>guardReservation(storePath,feature.id));
  const task=createTask({projectId:project.id,title:'Test task'},storePath);
  assert.match(task.id,/^task-[a-f0-9-]+$/);assert.equal(task.origin,'manual');
  const prefs={pinnedThreads:[],pinnedProjects:[],hiddenProjects:[],acknowledgements:{}};
  const view=aggregate({store:readStore(storePath),threadView:{threads:[]},inventory:{worktrees:[]},prefs});
  assert.equal(view.projects[0].counts.activeTasks,1);
});
test('DEV preferences persist separately and reject unsupported actions',t=>{
  const root=temp(t), storePath=path.join(root,'state','store.json');
  fs.mkdirSync(path.dirname(storePath),{recursive:true});
  const worker=path.join(root,'worker.js');
  fs.writeFileSync(worker,'process.send({worktrees:[],errors:[],updatedAt:Date.now()});');
  const ops=createOperations({storePath,loc:{configHome:root},workerPath:worker,getThreads:()=>({threads:[]})});
  try {
    ops.action({type:'pin-project',id:'example',enabled:true});
    ops.action({type:'preferences',notifications:true,autoSimulation:'HEADLESS'});
    assert.deepEqual(ops.view().preferences.pinnedProjects,['example']);
    assert.equal(ops.tray().notifications,true);
    assert.throws(()=>ops.action({type:'switch-account'}),/INVALID_OPERATION/);
  } finally {ops.close();}
});
