'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {inboxItems}=require('../lib/codex-client-inbox');
test('inbox separates actionable requests, results, review and acknowledged items',()=>{
  const state={threads:{t:{accountId:'a',projectId:'p',title:'Thread',completedAt:20,readAt:0}},
    accounts:[{id:'a',name:'A'}],requestJournal:[{key:'r',createdAt:10}],inboxAck:{}};
  const pending=new Map([['r',{accountId:'a',params:{threadId:'t'}}]]);
  const store={tasks:[{id:'task',projectId:'p',title:'Review',status:'review',updatedAt:'2026-01-01'}],reservations:[]};
  const list=inboxItems(state,new Map([['t','completed']]),pending,store);
  assert.equal(list[0].category,'waiting'); assert.equal(list[0].actionable,true);
  assert.deepEqual(new Set(list.map(i=>i.category)),new Set(['waiting','result','review']));
  const review=list.find(i=>i.category==='review'); state.inboxAck[review.key]=42;
  assert.equal(inboxItems(state,new Map([['t','completed']]),pending,store).find(i=>i.key===review.key).acknowledged,true);
});
test('prepared releases have stable acknowledgeable notification keys',()=>{
  const state={threads:{},accounts:[],requestJournal:[],inboxAck:{}};
  const releases=[{id:'release.abc',commit:'a'.repeat(40),createdAt:42}];
  const list=inboxItems(state,new Map(),new Map(),{tasks:[],reservations:[]},releases);
  assert.equal(list[0].notificationType,'release');
  assert.equal(list[0].target.releaseId,'release.abc');
  state.inboxAck[list[0].key]=43;
  assert.equal(inboxItems(state,new Map(),new Map(),{tasks:[],reservations:[]},releases)[0].acknowledged,true);
});
