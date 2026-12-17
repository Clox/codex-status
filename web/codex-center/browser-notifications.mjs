export const notificationTypes = Object.freeze({
  completed:'Färdiga arbeten', question:'Frågor', approval:'Godkännanden',
  interrupted:'Avbrott', failed:'Fel', quota:'Kvotproblem', review:'Granskning',
  blocked:'Blockerade uppgifter', release:'Förberedda releaser'
});
const messages = Object.freeze({
  completed:'Ett arbete är färdigt.', question:'En agent behöver ett svar.',
  approval:'Ett godkännande väntar.', interrupted:'Ett arbete har avbrutits.',
  failed:'Ett arbete behöver kontrolleras.', quota:'Ett konto har ett kvotproblem.',
  review:'En granskning väntar.', blocked:'En uppgift är blockerad.', release:'En DEV-release är förberedd.'
});
const PREF = 'codex-status-browser-notifications-v1', SEEN = PREF + '-seen';
export function notificationRoute(target = {}) {
  const params = new URLSearchParams();
  if (target.releaseId) return '#client?' + new URLSearchParams({release:target.releaseId});
  if (target.accountId && target.threadId) {
    params.set('account',target.accountId); params.set('thread',target.threadId);
    return '#client?' + params;
  }
  if (target.taskId) return '#tasks?' + new URLSearchParams({item:target.taskId});
  if (target.worktreeId) return '#worktrees?' + new URLSearchParams({item:target.worktreeId});
  return '#client';
}
export function inboxNotifications(items) {
  return (items || []).filter(i=>Object.hasOwn(notificationTypes,i.notificationType) && !i.acknowledged)
    .map(i=>({key:'inbox:' + i.key,type:i.notificationType,route:notificationRoute(i.target)}));
}
export function readPreferences(storage = localStorage) {
  try {
    const p = JSON.parse(storage.getItem(PREF) || '{}');
    return {enabled:p.enabled === true,types:Array.isArray(p.types) ? p.types.filter(t=>Object.hasOwn(notificationTypes,t)) : Object.keys(notificationTypes)};
  } catch { return {enabled:false,types:Object.keys(notificationTypes)}; }
}
export function savePreferences(value, storage = localStorage) {
  storage.setItem(PREF,JSON.stringify(value));
}
export function resetSeen(storage = localStorage) { storage.removeItem(SEEN); }
// Persist before delivery so reconnects and multiple tabs do not repeat a notification.
export function claimNotifications(events, prefs, storage = localStorage) {
  if (!prefs.enabled) return [];
  let previous;
  try { previous = JSON.parse(storage.getItem(SEEN) || 'null'); } catch { return []; }
  if (previous !== null && !Array.isArray(previous)) return [];
  const seen = new Set(previous || []), deliver = [];
  for (const event of events) {
    if (!event.key || seen.has(event.key)) continue;
    seen.add(event.key);
    if (previous !== null && prefs.types.includes(event.type)) deliver.push(event);
  }
  try { storage.setItem(SEEN,JSON.stringify([...seen].slice(-2000))); } catch { return []; }
  return deliver;
}
export async function observeNotifications(events) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const run = async ()=>{
    const prefs = readPreferences(), deliveries = claimNotifications(events,prefs);
    for (const event of deliveries) {
      const options = {body:messages[event.type],tag:event.key,data:{route:event.route},icon:'/mobile-icon-192.png'};
      try {
        const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
        if (registration) await registration.showNotification('Codex Status',options);
        else {
          const n = new Notification('Codex Status',options);
          n.onclick = ()=>{ window.focus(); location.hash = event.route; n.close(); };
        }
      } catch { /* Browser or OS may suppress notifications. */ }
    }
  };
  if (navigator.locks) await navigator.locks.request(PREF,run);
  else await run();
}
export function openNotificationSettings({el,button,call,notice,getItems = ()=>[]}) {
  const dialog = el('dialog',null,'client-dialog'), head = el('div',null,'client-dialog-head');
  head.append(el('h2','Notiser på den här enheten'),button('Stäng',()=>dialog.close()));
  const content = el('div');
  dialog.append(head,content); document.body.append(dialog);
  dialog.onclose = ()=>dialog.remove(); dialog.showModal();
  function render() {
    content.replaceChildren();
    const prefs = readPreferences();
    const supported = 'Notification' in window;
    content.append(el('p','Notiser visas när klienten är öppen och ansluten. Bakgrundsleverans kräver en separat push-tjänst.'));
    const toggle = button(prefs.enabled ? 'Stäng av notiser' : 'Aktivera notiser',()=>call(async ()=>{
      if (prefs.enabled) { savePreferences({...prefs,enabled:false}); resetSeen(); render(); return; }
      if (!supported) return;
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') { notice('Webbläsaren tillåter inte notiser.',true); return; }
      resetSeen(); savePreferences({...prefs,enabled:true});
      await observeNotifications(inboxNotifications(getItems())); render();
    }));
    toggle.disabled = !supported || (Notification.permission === 'denied' && !prefs.enabled);
    content.append(el('p',supported ? 'Webbläsarbehörighet: ' + ({granted:'Tillåten',denied:'Blockerad',default:'Ej vald'}[Notification.permission]) : 'Webbläsaren stöder inte notiser.'),toggle);
    for (const [type,label] of Object.entries(notificationTypes)) {
      const row = el('label'), input = el('input'); input.type = 'checkbox'; input.checked = prefs.types.includes(type);
      input.onchange = ()=>{ const types = new Set(readPreferences().types); if (input.checked) types.add(type); else types.delete(type);
        savePreferences({...readPreferences(),types:[...types]}); };
      row.append(input,document.createTextNode(' ' + label)); content.append(row,el('br'));
    }
  }
  render();
}
