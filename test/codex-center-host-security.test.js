'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createCenterServer } = require('../lib/codex-center-service');

test('local center rejects rebinding hosts even for GET without Origin', async t => {
  const app = createCenterServer({port:0,sourceReadOnly:true,
    snapshotReader:()=>({privateMarker:'isolated-test'}),
    operations:{view:()=>({privateMarker:'isolated-test'})}});
  const url = new URL(await app.listen());
  t.after(()=>app.close());
  function get(path, headers={}) {
    return new Promise((resolve,reject)=>{
      const req=http.get({hostname:'127.0.0.1',port:url.port,path,headers},res=>{
        let body=''; res.on('data',c=>{body+=c;}); res.on('end',()=>resolve({status:res.statusCode,body}));
      });
      req.on('error',reject);
    });
  }
  assert.equal((await get('/api/bootstrap')).status,200);
  for (const route of ['/api/bootstrap','/api/overview','/api/operations','/']) {
    const response=await get(route,{host:'attacker.example:'+url.port});
    assert.equal(response.status,403,route);
    assert.doesNotMatch(response.body,/isolated-test/);
  }
  assert.equal((await get('/api/bootstrap',{origin:'http://attacker.example'})).status,403);
});
