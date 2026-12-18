import { confirmDialog } from './dialogs.mjs';
export function showReleases({rpc,call,el,button,notice,releaseId}) {
  if (document.querySelector('.client-release-dialog[open]')) return;
  const dialog = el('dialog',null,'client-dialog');
  dialog.classList.add('client-release-dialog');
  const head = el('div',null,'client-dialog-head');
  head.append(el('h2','DEV-releaser'),button('Stäng',()=>dialog.close()));
  const rows = el('div',null,'client-account-list');
  const desktop = ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  dialog.append(head,el('p','Aktivering väntar på att klienten är i vila. Föregående version sparas för återställning.'),rows);
  document.body.append(dialog);
  dialog.onclose = ()=>dialog.remove();
  dialog.showModal();
  function load() {
    return call(async ()=>{
      const info = await rpc('release/status');
      if (!dialog.isConnected) return;
      rows.replaceChildren();
      const request = info.request;
      if (request) {
        const labels = {requested:'Begärd',waiting:'Väntar på vila',activating:'Aktiverar',
          recovering:'Återställer efter avbrott',completed:'Slutförd',failed:'Misslyckad',canceled:'Avbruten'};
        const status = el('div',null,'client-account-card');
        status.append(el('strong','Senaste aktivering'),el('p',labels[request.state] || request.state));
        if (request.error && request.state === 'failed') status.append(el('p',request.error));
        if (desktop && request.state === 'waiting') status.append(button('Avbryt väntan',()=>call(async ()=>{
          await rpc('release/cancel',{id:request.id}); await load();
        })));
        if (desktop && ['requested','waiting','activating','recovering'].includes(request.state)) status.append(
          button('Kontrollera avbruten aktivering',()=>call(async ()=>{
            if (!await confirmDialog('Kontrollera om aktiveringsprocessen har stannat och avsluta begäran om den har stannat?',{confirmLabel:'Kontrollera'})) return;
            await rpc('release/recover',{id:request.id,confirmation:request.id}); await load();
          })));
        rows.append(status);
      }
      const busy = request && ['requested','waiting','activating','recovering'].includes(request.state);
      function card(c,label,selection) {
        if (!c) return;
        const row = el('div',null,'client-account-card');
        if (c.id===releaseId) row.classList.add('client-release-selected');
        row.append(el('strong',label),el('p',c.commit ? c.commit.slice(0,12) : 'Commit okänd'));
        if (c.branch) row.append(el('small',c.branch));
        if (c.summary) row.append(el('p',c.summary));
        if (c.createdAt) row.append(el('small','Byggd '+new Date(c.createdAt).toLocaleString('sv-SE')));
        for (const check of c.checks || []) row.append(el('small',check.name+': '+check.result));
        if (selection && selection!=='rollback') {
          if (c.changes) {
            const changes=el('details',null,'client-release-changes');
            changes.append(el('summary',c.changes.filesChanged+' ändrade filer'),
              el('small','Jämfört med '+String(c.changes.baseCommit).slice(0,12)));
            const list=el('ul');
            for (const subject of c.changes.subjects || []) list.append(el('li',subject));
            if (list.childNodes.length) changes.append(list);
            row.append(changes);
          } else row.append(el('small','Ändringar mot aktiv version är inte tillgängliga.'));
        }
        if (selection && desktop && !busy) {
          const mode = el('select');
          mode.setAttribute('aria-label','Aktiveringstid');
          for (const [value,label] of [['now','Aktivera nu om klienten är ledig'],['when-idle','Aktivera när klienten är ledig']]) {
            const option = el('option',label); option.value = value; mode.append(option);
          }
          row.append(mode,button(selection === 'rollback' ? 'Återställ' : 'Aktivera',()=>call(async ()=>{
            if (!await confirmDialog((selection === 'rollback' ? 'Återställa föregående release?' : 'Aktivera denna release?')+
              (mode.value === 'when-idle' ? ' Begäran gäller i högst 24 timmar.' : ''))) return;
            await rpc('release/activate',{selection,mode:mode.value,confirmation:selection});
            notice('Aktivering begärd.'); await load();
          })));
        }
        rows.append(row);
      }
      card(info.active,'Aktiv release');
      card(info.rollback,'Återställningsversion','rollback');
      const other = info.candidates.filter(c=>c.status === 'prepared');
      for (const c of other) card(c,'Förberedd '+c.id,c.id);
      if (!other.length) rows.append(el('p','Inga ytterligare förberedda releaser.'));
      rows.append(button('Uppdatera status',load));
    });
  }
  void load();
}
