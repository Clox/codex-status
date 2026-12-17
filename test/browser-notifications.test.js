'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const storage = () => {
  const values = new Map();
  return {getItem:k=>values.get(k) ?? null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
};
test('notification preferences are opt-in and baseline does not replay history',async ()=>{
  const n = await import('../web/codex-center/browser-notifications.mjs'), s = storage();
  const events = n.inboxNotifications([{key:'old',notificationType:'completed',title:'Private title',
    target:{accountId:'a',threadId:'t'}},{key:'bad',notificationType:'unsupported'}]);
  assert.equal(n.readPreferences(s).enabled,false);
  assert.deepEqual(n.claimNotifications(events,n.readPreferences(s),s),[]);
  n.savePreferences({enabled:true,types:['completed']},s);
  assert.deepEqual(n.claimNotifications(events,n.readPreferences(s),s),[]);
  const fresh = [{key:'new',type:'completed',route:'#client'},{key:'question',type:'question',route:'#client'}];
  assert.deepEqual(n.claimNotifications(fresh,n.readPreferences(s),s),[fresh[0]]);
  assert.deepEqual(n.claimNotifications(fresh,n.readPreferences(s),s),[]);
  assert.equal(JSON.stringify(events).includes('Private title'),false);
  assert.equal(events[0].route,'#client?account=a&thread=t');
});
test('reset establishes a fresh baseline and routes encode IDs',async ()=>{
  const n = await import('../web/codex-center/browser-notifications.mjs'), s = storage();
  const prefs = {enabled:true,types:['question']};
  n.claimNotifications([],prefs,s);
  const event = {key:'question',type:'question',route:'#client'};
  assert.deepEqual(n.claimNotifications([event],prefs,s),[event]);
  n.resetSeen(s);
  assert.deepEqual(n.claimNotifications([event],prefs,s),[]);
  assert.equal(n.notificationRoute({taskId:'a&b'}),'#tasks?item=a%26b');
  assert.equal(n.notificationRoute({releaseId:'release.a&b'}),'#client?release=release.a%26b');
  assert.equal(n.notificationRoute({accountId:'a',threadId:'t&x'}),'#client?account=a&thread=t%26x');
});
test('inbox classifies requests, outcomes and quota without exposing titles to notification payloads',()=>{
  const {inboxItems} = require('../lib/codex-client-inbox');
  const state = {threads:{t:{accountId:'a',projectId:'p',title:'Private',completedAt:1}},
    inboxAck:{},requestJournal:[],accounts:[{id:'a',name:'Private'}],accountIssues:{a:{code:'QUOTA_LIMIT',at:2}}};
  const pending = new Map([['q',{accountId:'a',method:'item/tool/requestUserInput',params:{threadId:'t'}}],
    ['p',{accountId:'a',method:'item/commandExecution/requestApproval',params:{threadId:'t'}}]]);
  const items = inboxItems(state,new Map([['t','completed']]),pending,{tasks:[],reservations:[]});
  assert.deepEqual(new Set(items.map(i=>i.notificationType)),new Set(['completed','question','approval','quota']));
});
