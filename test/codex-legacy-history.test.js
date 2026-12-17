'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const {readLegacyHistory}=require('../lib/codex-legacy-history');
function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'legacy-history-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const home=path.join(root,'home'), dir=path.join(home,'sessions','2026');fs.mkdirSync(dir,{recursive:true});
  const threadId='01234567-1234-1234-1234-012345678901';
  const file=path.join(dir,'rollout-'+threadId+'.jsonl');
  const message=(role,text)=>({type:'response_item',payload:{type:'message',role,content:[{type:'text',text}]}});
  const rows=[{type:'session_meta',payload:{id:threadId}},message('developer','private'),
    message('user','First'),{type:'response_item',payload:{type:'reasoning',summary:['private']}},
    message('assistant','Second '+ 'å'.repeat(70000)),message('user','Third')];
  fs.writeFileSync(file,rows.map(JSON.stringify).join('\n')+'\n');
  execFileSync('python3',['-c',`import sqlite3,sys
c=sqlite3.connect(sys.argv[1]);c.execute('create table threads(id text,cwd text,rollout_path text)')
c.execute('insert into threads values(?,?,?)',(sys.argv[2],sys.argv[3],sys.argv[4]));c.commit()`,
    path.join(home,'state_5.sqlite'),threadId,root,file]);
  return {root,home,file,threadId,registry:{instances:[{instanceId:'default',codexHome:home}]}};
}
test('legacy history pages visible messages across large UTF-8 lines without exposing hidden roles',t=>{
  const {threadId,registry}=fixture(t);
  const a=readLegacyHistory('default',threadId,{registry,limit:2});
  assert.deepEqual(a.items.map(i=>i.role),['assistant','user']);
  assert.equal(a.items[1].text,'Third');assert.equal(a.accountVerified,false);
  const b=readLegacyHistory('default',threadId,{registry,limit:2,cursor:a.nextCursor});
  assert.deepEqual(b.items.map(i=>i.text),['First']);
  assert.equal(b.nextCursor,null);
  assert.throws(()=>readLegacyHistory('default',threadId,{registry,cursor:'../x'}),/INVALID_PAGE/);
});
test('legacy history resolves moved files and rejects symlinks and mismatched metadata',t=>{
  const {root,home,file,threadId,registry}=fixture(t);
  const moved=path.join(home,'archived_sessions');fs.mkdirSync(moved);
  const target=path.join(moved,path.basename(file));fs.renameSync(file,target);
  assert.equal(readLegacyHistory('default',threadId,{registry}).items.length,3);
  const outside=path.join(root,'outside');fs.renameSync(target,outside);fs.symlinkSync(outside,target);
  assert.throws(()=>readLegacyHistory('default',threadId,{registry}),/LEGACY_ROLLOUT_UNAVAILABLE/);
  fs.unlinkSync(target);fs.copyFileSync(outside,target);
  fs.writeFileSync(target,JSON.stringify({type:'session_meta',payload:{id:'other'}})+'\n');
  assert.throws(()=>readLegacyHistory('default',threadId,{registry}),/LEGACY_ROLLOUT_INVALID/);
  assert.throws(()=>readLegacyHistory('missing',threadId,{registry}),/INSTANCE_NOT_FOUND/);
});
test('compressed rollouts are read without changing source',t=>{
  const {file,threadId,registry}=fixture(t);
  const compressed=execFileSync('zstd',['-q','-c',file]);
  fs.writeFileSync(file+'.zst',compressed);fs.unlinkSync(file);
  assert.equal(readLegacyHistory('default',threadId,{registry}).items.length,3);
  assert.deepEqual(fs.readFileSync(file+'.zst'),compressed);
});
