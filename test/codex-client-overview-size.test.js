'use strict';
require('./test-isolation');
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {ClientManager}=require('../lib/codex-client-manager');

test('thread snapshots stay small and reject a different account',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'codex-overview-size-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const manager=new ClientManager({root:path.join(root,'client'),storePath:path.join(root,'store.json')});
  for(let i=0;i<12000;i++) {
    const id='thread-'+i;
    manager.state.threads[id]={accountId:'a',title:'Arbete '+i,projectId:'project-'+i%300};
    manager.status.set(id,'ready');
  }
  manager.live.set('thread-1',new Map([['item',{id:'item',text:'Pågående svar'}]]));
  const all=await manager.dispatch({action:'overview'});
  const one=await manager.dispatch({action:'overview',accountId:'a',threadId:'thread-1'});
  assert.equal(all.threads.length,12000);
  assert.deepEqual(Object.keys(one).sort(),['epoch','live','sequence']);
  assert.equal(one.live['thread-1'][0].text,'Pågående svar');
  assert.ok(Buffer.byteLength(JSON.stringify(one))<1024);
  assert.ok(Buffer.byteLength(JSON.stringify(all))>1000000);
  await assert.rejects(manager.dispatch({action:'overview',accountId:'other',threadId:'thread-1'}),/THREAD_NOT_OWNED/);
  manager.close();
});
