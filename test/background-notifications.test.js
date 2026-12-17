'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { privateOrigin, tailnetAddress, config, readPrivateJson, writePrivateJson,
  publishPrivate, desktopNotify, snapshot, deliver } = require('../lib/codex-background-notifications');
const mobile = {origin:'https://notify.example.ts.net',topic:'abcdefghijklmnopqrstuvwx',
  token:'tk_abcdefghijklmnopqrstuv',appOrigin:'https://dev.example.ts.net'};
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'codex-notify-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true})); return dir;
}
test('only private HTTPS Tailnet origins and authenticated topic configuration are accepted',()=>{
  assert.equal(privateOrigin(mobile.origin).hostname,'notify.example.ts.net');
  for (const origin of ['http://notify.example.ts.net','https://example.com','https://a.ts.net.evil.test',
    'https://x@a.ts.net','https://a.ts.net:8443','https://a.ts.net/path','https://a.ts.net/?x=1'])
    assert.throws(()=>privateOrigin(origin),/NOTIFY_ORIGIN_INVALID/);
  for (const addr of ['100.64.0.1','100.127.255.254','fd7a:115c:a1e0::1']) assert.equal(tailnetAddress(addr),true);
  for (const addr of ['127.0.0.1','100.128.0.1','10.0.0.1','2001:db8::1','::1']) assert.equal(tailnetAddress(addr),false);
  assert.throws(()=>config({mobile:{enabled:true,...mobile,token:''}}),/NOTIFY_MOBILE_INVALID/);
  assert.deepEqual(config({}),{types:['completed','question','approval','interrupted','failed','quota','review','blocked','release'],desktop:false,mobile:null});
  assert.equal(config({mobile:{enabled:true,...mobile}}).mobile.origin,mobile.origin);
  assert.equal(config({mobile:{enabled:true,...mobile,appOrigin:'https://dev.example.ts.net:8447'}}).mobile.appOrigin,
    'https://dev.example.ts.net:8447');
  assert.throws(()=>config({mobile:{enabled:true,...mobile,origin:'https://notify.example.ts.net:8447'}}),/NOTIFY_ORIGIN_INVALID/);
  assert.throws(()=>config({types:['secret']}),/NOTIFY_TYPES_INVALID/);
});
test('private JSON rejects public permissions and symlinks',t=>{
  const dir=temp(t), file=path.join(dir,'private.json');
  writePrivateJson(file,{value:1});
  assert.equal(fs.statSync(file).mode & 0o077,0);
  assert.deepEqual(readPrivateJson(file,{}),{value:1});
  fs.chmodSync(file,0o644);
  assert.throws(()=>readPrivateJson(file,{}),/NOTIFY_FILE_PERMISSIONS/);
  const link=path.join(dir,'link'); fs.symlinkSync(file,link);
  assert.throws(()=>readPrivateJson(link,{}),/NOTIFY_FILE_PERMISSIONS/);
});
test('mobile publishes generic text only, pins DNS, and refuses public DNS or redirects',async ()=>{
  let options, body;
  const request = (o,cb)=>{
    options=o;
    const req=new EventEmitter();
    req.setTimeout=()=>{}; req.end=b=>{
      body=b;
      const res=new EventEmitter(); res.statusCode=200; res.resume=()=>{};
      cb(res); process.nextTick(()=>res.emit('end'));
    }; return req;
  };
  await publishPrivate(mobile,'approval',{lookup:async()=>[{address:'100.64.1.2',family:4}],request});
  assert.equal(options.hostname,'notify.example.ts.net');
  assert.equal(options.path,'/'+mobile.topic);
  assert.equal(options.headers.Authorization,'Bearer '+mobile.token);
  assert.equal(options.headers.Click,mobile.appOrigin+'/#client');
  assert.equal(body,'Ett godkännande väntar.');
  options.lookup('ignored',{},(err,addr,family)=>{assert.ifError(err);assert.equal(addr,'100.64.1.2');assert.equal(family,4);});
  await assert.rejects(publishPrivate(mobile,'approval',{lookup:async()=>[
    {address:'100.64.1.2',family:4},{address:'8.8.8.8',family:4}],request}),/NOTIFY_NOT_TAILNET/);
  const redirect=(o,cb)=>{
    const req=new EventEmitter();req.setTimeout=()=>{};req.end=()=>{
      const res=new EventEmitter();res.statusCode=302;res.resume=()=>{};cb(res);process.nextTick(()=>res.emit('end'));
    };return req;
  };
  await assert.rejects(publishPrivate(mobile,'approval',{lookup:async()=>[{address:'100.64.1.2',family:4}],request:redirect}),/NOTIFY_HTTP_FAILED/);
});
test('desktop notifications use fixed arguments without shell or private content',async ()=>{
  let args;
  await desktopNotify('failed',async (...a)=>{args=a;});
  assert.equal(args[0],'notify-send'); assert.deepEqual(args[1],['--app-name=Tenki','Tenki','Ett arbete behöver kontrolleras.']);
});
test('snapshot only includes live pending requests and strips titles and account data',async t=>{
  const dir=temp(t), root=path.join(dir,'client'), store=path.join(dir,'store.json');
  writePrivateJson(path.join(root,'state.json'),{version:1,threads:{t:{accountId:'a',title:'Private',lastStatus:'running'}},
    accounts:[{id:'a',name:'Private'}],inboxAck:{},requestJournal:[
      {key:'q',threadId:'t',accountId:'a',method:'item/tool/requestUserInput',state:'pending',createdAt:1,summary:'Private'}]});
  assert.deepEqual(await snapshot(root,store,async()=>false),[]);
  const events=await snapshot(root,store,async()=>true);
  assert.equal(events.length,1); assert.equal(events[0].type,'question');
  assert.equal(JSON.stringify(events).includes('Private'),false);
});
test('delivery baselines independently, retries failures and deduplicates across restarts',async ()=>{
  const cfg=config({desktop:true,mobile:{enabled:true,...mobile},types:['question','failed']});
  const old=[{key:'old',type:'failed'}], fresh=[...old,{key:'new',type:'question'}];
  let calls=0, fail=true;
  const send=async()=>{calls++;}, push=async()=>{if(fail) throw Error('offline');};
  const first=await deliver(old,cfg,{},send,push);
  assert.equal(calls,0);
  const second=await deliver(fresh,cfg,first.state,send,push);
  assert.equal(calls,1); assert.deepEqual(second.failures,['mobile']);
  fail=false;
  const third=await deliver(fresh,cfg,second.state,send,push);
  assert.equal(calls,1); assert.deepEqual(third.failures,[]);
  assert.deepEqual((await deliver(fresh,cfg,third.state,send,push)).failures,[]);
  const disabled=await deliver(fresh,config({}),third.state,send,push);
  assert.deepEqual(disabled.state,{});
});
test('isolated notifier executable delivers after baseline and survives restart',t=>{
  const dir=temp(t), state=path.join(dir,'state'), client=path.join(state,'client');
  const capture=path.join(dir,'notifications'), fake=path.join(dir,'notify-send');
  fs.writeFileSync(fake,'#!/bin/sh\nprintf "%s\\n" "$@" >> "$CAPTURE"\n',{mode:0o700});
  writePrivateJson(path.join(state,'notifier-config.json'),{desktop:true,types:['completed']});
  const data={version:1,threads:{t:{accountId:'a',title:'Private',lastStatus:'ready'}},
    accounts:[],inboxAck:{},requestJournal:[]};
  writePrivateJson(path.join(client,'state.json'),data);
  const {execFileSync}=require('node:child_process');
  const run=()=>execFileSync(process.execPath,[path.join(__dirname,'../bin/codex-client-notifier.js'),'--once'],{
    env:{...process.env,CODEX_STATUS_DEV_BASE:dir,CAPTURE:capture,PATH:dir+path.delimiter+process.env.PATH}});
  run();
  assert.equal(fs.existsSync(capture),false);
  data.threads.t.completedAt=Date.now(); data.threads.t.lastStatus='completed';
  writePrivateJson(path.join(client,'state.json'),data);
  run();
  const first=fs.readFileSync(capture,'utf8');
  assert.match(first,/Ett arbete är färdigt/); assert.doesNotMatch(first,/Private/);
  run(); assert.equal(fs.readFileSync(capture,'utf8'),first);
});
test('private publisher performs a TLS POST to an isolated ntfy-compatible endpoint',async t=>{
  const {spawnSync}=require('node:child_process');
  if (spawnSync('openssl',['version']).status !== 0) { t.skip('openssl unavailable'); return; }
  const dir=temp(t), key=path.join(dir,'key.pem'), cert=path.join(dir,'cert.pem');
  const generated=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-keyout',key,'-out',cert,'-subj','/CN=notify.example.ts.net',
    '-addext','subjectAltName=DNS:notify.example.ts.net'],{stdio:'ignore'});
  assert.equal(generated.status,0);
  const https=require('node:https'), received=[];
  const server=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},async (req,res)=>{
    let body=''; for await (const chunk of req) body+=chunk;
    received.push({url:req.url,authorization:req.headers.authorization,body}); res.writeHead(200).end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  await publishPrivate(mobile,'question',{
    lookup:async()=>[{address:'100.64.1.2',family:4}],
    // Test transport maps the validated Tailnet address to the isolated local
    // server. TLS hostname and certificate validation remain enabled.
    request:(opts,cb)=>https.request({...opts,port:server.address().port,ca:fs.readFileSync(cert),
      lookup:(_host,options,done)=>options?.all ? done(null,[{address:'127.0.0.1',family:4}]) : done(null,'127.0.0.1',4)},cb)
  });
  assert.deepEqual(received,[{url:'/'+mobile.topic,authorization:'Bearer '+mobile.token,body:'En agent behöver ett svar.'}]);
});
