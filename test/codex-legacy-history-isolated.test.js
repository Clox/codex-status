'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const legacy=require('../lib/codex-legacy-history');

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'codex-legacy-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const home=path.join(root,'home'), dir=path.join(home,'sessions','2026','12');
  fs.mkdirSync(dir,{recursive:true});
  const thread='test-thread', file=path.join(dir,'rollout-'+thread+'.jsonl');
  const line=o=>JSON.stringify(o)+'\n';
  const msg=(role,text)=>({type:'response_item',payload:{type:'message',role,content:[{type:'text',text}]}});
  fs.writeFileSync(file,line({type:'session_meta',payload:{id:thread}})+line(msg('user','first'))+
    line({type:'response_item',payload:{type:'reasoning',summary:'hidden'}})+
    line(msg('assistant','x'.repeat(70000)))+line(msg('user','last')));
  execFileSync('python3',['-c',
    'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute("create table threads (id text,cwd text,rollout_path text)"); c.execute("insert into threads values (?,?,?)",sys.argv[2:]); c.commit()',
    path.join(home,'state_5.sqlite'),thread,root,file]);
  const registry={instances:[{instanceId:'instance',codexHome:home}]};
  return {root,home,file,thread,registry};
}
test('legacy history pages across chunk boundaries, hides reasoning and preserves order',t=>{
  const f=fixture(t), pages=[];
  let cursor=null;
  do {
    const p=legacy.readLegacyHistory('instance',f.thread,{registry:f.registry,limit:1,cursor});
    assert.equal(p.accountVerified,false); pages.push(...p.items); cursor=p.nextCursor;
  } while(cursor);
  assert.deepEqual(pages.map(p=>[p.role,p.text.slice(0,5)]),[['user','last'],['assistant','xxxxx'],['user','first']]);
  assert.equal(pages[1].text.length,70000);
});
test('legacy history rejects foreign identities, invalid cursors and mismatched session metadata',t=>{
  const f=fixture(t);
  assert.throws(()=>legacy.readLegacyHistory('other',f.thread,{registry:f.registry}),/INSTANCE_NOT_FOUND/);
  assert.throws(()=>legacy.readLegacyHistory('instance','../x',{registry:f.registry}),/INVALID_ID/);
  assert.throws(()=>legacy.readLegacyHistory('instance',f.thread,{registry:f.registry,cursor:'1'}),/INVALID_PAGE/);
  fs.writeFileSync(f.file,JSON.stringify({type:'session_meta',payload:{id:'another'}})+'\n');
  assert.throws(()=>legacy.readLegacyHistory('instance',f.thread,{registry:f.registry}),/LEGACY_ROLLOUT_INVALID/);
});
test('legacy history worker returns bounded pages without blocking the caller',async t=>{
  const f=fixture(t);
  const page=await legacy.runWorker('read','instance',f.thread,{registry:f.registry,limit:1});
  assert.equal(page.items[0].text,'last');
  assert.ok(page.nextCursor);
  await assert.rejects(legacy.runWorker('read','instance','../bad',{registry:f.registry}),/INVALID_ID/);
});
