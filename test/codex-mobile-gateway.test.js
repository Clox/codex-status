'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), http=require('node:http');
const {createMobileGateway}=require('../lib/codex-mobile-gateway');
const key='a'.repeat(64), origin='https://test.ts.net:8447', host='test.ts.net:8447';
function listen(server) { return new Promise(r=>server.listen(0,'127.0.0.1',()=>r(server.address().port))); }
function close(server) { return new Promise(r=>server.close(r)); }
function request(port,path,{method='GET',headers={},body=''}={}) {
  return new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port,path,method,headers:{host,...headers}},res=>{
      let text='';res.on('data',x=>text+=x);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text}));
    });req.on('error',reject);req.end(body);
  });
}
test('mobile gateway requires private origin, pairing, same-origin POST and allowed actions',async t=>{
  assert.throws(()=>createMobileGateway({origin:'http://public.example',pairingKey:key}),/TAILNET/);
  const seen=[];
  const upstream=http.createServer((req,res)=>{seen.push({url:req.url,headers:req.headers});res.end('upstream');});
  const up=await listen(upstream);
  let now=1000;
  const gateway=createMobileGateway({origin,pairingKey:key,upstreamPort:up,now:()=>now});
  const port=await listen(gateway);
  t.after(async()=>{await close(gateway);await close(upstream);});
  assert.equal((await request(port,'/',{headers:{host:'evil.ts.net'}})).status,403);
  assert.match((await request(port,'/')).text,/Parkopplingsnyckel/);
  assert.equal((await request(port,'/api/bootstrap')).status,401);
  assert.equal((await request(port,'/login',{method:'POST',body:'key='+key})).status,403);
  assert.equal((await request(port,'/login',{method:'POST',headers:{origin},body:'key=wrong'})).status,403);
  const login=await request(port,'/login',{method:'POST',headers:{origin},body:'key='+key});
  assert.equal(login.status,303);
  const cookie=login.headers['set-cookie'][0];
  assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);
  const headers={cookie:cookie.split(';')[0],origin};
  assert.equal((await request(port,'/api/bootstrap',{headers})).text,'upstream');
  assert.equal((await request(port,'/api/client',{method:'POST',headers:{...headers,origin:'https://evil.ts.net'},body:'{"action":"send"}'})).status,403);
  assert.equal((await request(port,'/api/client',{method:'POST',headers,body:'{"action":"maintenance-lock"}'})).status,403);
  assert.equal((await request(port,'/api/client',{method:'POST',headers,body:'{"action":"send"}'})).status,200);
  assert.equal(seen.at(-1).headers.origin,'http://127.0.0.1:'+up);
  assert.equal(seen.at(-1).headers.cookie,undefined);
  now+=9*3600000;
  assert.equal((await request(port,'/api/bootstrap',{headers})).status,401);
});
