'use strict';
require('./test-isolation');
const test=require('node:test');
const assert=require('node:assert/strict');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const clone=v=>JSON.parse(JSON.stringify(v));
async function fixture() {
  const {ComposerSync}=await import('../web/codex-center/composer-sync.mjs');
  let value={revision:null,text:'',images:[],files:[]};
  const rpc=async (action,p)=>{
    if(action==='composer/read') return clone(value);
    assert.equal(action,'composer/write');
    if(p.revision!==value.revision) throw Error('DRAFT_CONFLICT');
    value={revision:(value.revision||0)+1,text:p.text,images:p.images,files:p.files};
    return clone(value);
  };
  function client() {
    const state={status:null,value:null};
    const sync=new ComposerSync(rpc,{delay:5,status:s=>state.status=s.state});
    sync.bind({threadId:'thread',accountId:'account'},null,v=>state.value=v);
    return {sync,state};
  }
  return {client,read:()=>clone(value)};
}
test('revisiting or focusing a clean draft receives the other device version',async()=>{
  const f=await fixture(), a=f.client(), b=f.client();
  await sleep(20);
  a.sync.update({text:'hello',images:['data:image/png;base64,AA=='],files:[{name:'a.txt',text:'a'}]});
  await sleep(30);
  await b.sync.refresh();
  assert.equal(b.state.value.text,'hello');
  assert.equal(b.state.value.files[0].name,'a.txt');
  a.sync.dispose(); b.sync.dispose();
});
test('concurrent edits preserve local and require an explicit conflict choice',async()=>{
  const f=await fixture(), a=f.client(), b=f.client();
  await sleep(20);
  a.sync.update({text:'first'}); await sleep(30);
  b.sync.update({text:'second'}); await sleep(30);
  assert.equal(b.state.status,'conflict');
  assert.equal(f.read().text,'first');
  b.sync.resolve(false); await sleep(30);
  assert.equal(f.read().text,'second');
  await a.sync.refresh();
  assert.equal(a.state.value.text,'second');
  a.sync.dispose(); b.sync.dispose();
});
test('refresh detects remote changes while a local edit is pending',async()=>{
  const f=await fixture(), a=f.client(), b=f.client();
  await sleep(20);
  b.sync.delay=1000;
  b.sync.update({text:'local'});
  a.sync.update({text:'remote'}); await sleep(30);
  await b.sync.refresh();
  assert.equal(b.state.status,'conflict');
  b.sync.resolve(true);
  assert.equal(b.state.value.text,'remote');
  a.sync.dispose(); b.sync.dispose();
});
