'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {execFileSync}=require('node:child_process');
const {readProjectFile,reviewProjectDiff}=require('../lib/codex-client-files');
test('file preview confines reads to tracked regular UTF-8 files',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'client-files-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const repo=path.join(root,'repo');fs.mkdirSync(repo);
  execFileSync('git',['init','-q',repo]);
  fs.writeFileSync(path.join(repo,'source.js'),'const a = 1;');
  fs.writeFileSync(path.join(repo,'.env'),'secret');
  fs.writeFileSync(path.join(repo,'binary'),Buffer.from([0,1,2]));
  fs.symlinkSync('/etc/passwd',path.join(repo,'link'));
  execFileSync('git',['-C',repo,'add','.']);
  fs.writeFileSync(path.join(repo,'untracked'),'private');
  assert.equal(readProjectFile(repo,'source.js').text,'const a = 1;');
  for(const name of ['../outside','/etc/passwd','.git/config','.env','link','binary','untracked'])
    assert.throws(()=>readProjectFile(repo,name),undefined,name);
  execFileSync('git',['-C',repo,'-c','user.name=Test','-c','user.email=test@example.test','commit','-qm','seed']);
  execFileSync('git',['-C',repo,'branch','baseline']);
  fs.writeFileSync(path.join(repo,'source.js'),'const a = 2;');
  fs.writeFileSync(path.join(repo,'.env'),'changed-secret');
  const review=reviewProjectDiff(repo,'baseline');
  assert.match(review.diff,/const a = 2/); assert.doesNotMatch(review.diff,/changed-secret/);
  assert.match(review.status,/untracked/);
});
