'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../web/codex-center/project-navigation.mjs');

test('groups pinned threads, sorts projects and keeps accounts distinct', async () => {
  const { buildGroups, threadKey } = await load();
  const projects = [{id:'a',name:'Alfa'}, {id:'b',name:'Beta',pinned:true}];
  const threads = [
    {accountId:'one',threadId:'x',projectId:'a',title:'Äldre',updatedAt:10},
    {accountId:'two',threadId:'x',projectId:'a',title:'Nyare',updatedAt:20},
    {accountId:'one',threadId:'y',projectId:'b',title:'Beta',updatedAt:15}
  ];
  const result = buildGroups({projects, threads, pinned:[threadKey(threads[0])]});
  assert.deepEqual(result.map(g => g.id), ['', 'b', 'a']);
  assert.equal(result[0].threads[0].accountId, 'one');
  assert.equal(result[2].threads[0].accountId, 'two');
});

test('search, status filter, hidden projects and archive are respected', async () => {
  const { buildGroups } = await load();
  const projects = [{id:'a',name:'Alfa'}, {id:'b',name:'Hemligt',hidden:true}];
  const threads = [
    {accountId:'one',threadId:'1',projectId:'a',title:'Bygg',completedAt:8},
    {accountId:'one',threadId:'2',projectId:'b',title:'Dold'},
    {accountId:'one',threadId:'3',projectId:'a',title:'Arkiv',archived:true}
  ];
  assert.deepEqual(buildGroups({projects,threads,filter:'attention'}).map(g=>g.id), ['a']);
  assert.deepEqual(buildGroups({projects,threads,filter:'hidden'}).map(g=>g.id), ['b']);
  assert.equal(buildGroups({projects,threads,query:'BYGG'})[0].threads[0].threadId, '1');
  assert.equal(buildGroups({projects,threads,query:'Arkiv'}).length, 0);
});

test('status distinguishes pending, running, unknown, failed and unread', async () => {
  const { threadBadge } = await load();
  const t = {threadId:'x',completedAt:20,readAt:10};
  assert.equal(threadBadge(t, {pending:[{threadId:'x',method:'item/commandExecution/requestApproval'}]}).kind, 'attention');
  assert.equal(threadBadge(t, {turns:{x:'turn'},status:{x:'running'}}).kind, 'running');
  assert.equal(threadBadge(t, {turns:{x:'turn'},status:{x:'unknown'}}).text, 'Okänd status');
  assert.equal(threadBadge(t, {status:{x:'failed'}}).kind, 'failed');
  assert.equal(threadBadge(t, {}).kind, 'unread');
  assert.equal(threadBadge({...t,readAt:20}, {}), null);
});

test('large project inventory groups all conversations without losing entries', async () => {
  const { buildGroups } = await load();
  const projects = Array.from({length:100}, (_,i) => ({id:'p'+i,name:'Projekt '+i}));
  const threads = Array.from({length:5000}, (_,i) => ({accountId:'a',threadId:String(i),projectId:'p'+(i%100),title:'Tråd '+i,updatedAt:i}));
  const groups = buildGroups({projects, threads});
  assert.equal(groups.length, 100);
  assert.equal(groups.reduce((sum,g) => sum + g.threads.length,0), 5000);
  assert.equal(groups[0].threads[0].threadId, '4999');
});

test('older Desktop records stay read-only and do not duplicate owned threads', async () => {
  const {workspaceThreads,threadKey,threadBadge}=await import('../web/codex-center/project-navigation.mjs');
  const list=workspaceThreads([{accountId:'a',threadId:'owned'}],[
    {id:'owned',instanceId:'old'}, {id:'old',instanceId:'desktop',project:{id:'p'},activity:{state:'unknown'}}
  ]);
  assert.equal(list.length,2);
  assert.equal(list[1].legacy,true);
  assert.equal(threadKey(list[1]),'desktop:old');
  assert.match(threadBadge(list[1],{}).text,/Äldre/);
});
