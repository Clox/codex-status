import { confirmDialog, promptDialog } from './dialogs.mjs';
import { mountWorkspaceLayout } from './workspace-layout.js';
import { mountProjectNavigation, threadKey, workspaceThreads } from './project-navigation.mjs';
import { showReleases as openReleases } from './release-ui.js';
import { inboxNotifications, observeNotifications, openNotificationSettings } from './browser-notifications.mjs';
import { ComposerSync } from './composer-sync.mjs';

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
const glyphs = {
  attach:'M8 12.5 15 5.5a3.5 3.5 0 0 1 5 5l-9 9a5 5 0 0 1-7-7l9-9',
  settings:'M4 7h10m4 0h2M4 17h2m4 0h10M14 4v6M7 14v6',
  send:'M12 19V5m-6 6 6-6 6 6', terminal:'m5 7 5 5-5 5m8 0h6',
  file:'M6 3h8l5 5v13H6zM14 3v6h5', plan:'M5 6h2m4 0h8M5 12h2m4 0h8M5 18h2m4 0h8',
  activity:'M3 12h4l3-7 4 14 3-7h4', check:'m5 12 4 4L19 6',
  link:'M10 13a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-2 2M14 11a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l2-2'
};
function glyph(name) {
  const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg'), path=document.createElementNS(ns,'path');
  for (const [key,value] of Object.entries({viewBox:'0 0 24 24',width:'16',height:'16',fill:'none',
    stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))
    svg.setAttribute(key,value);
  path.setAttribute('d',glyphs[name] || glyphs.activity); svg.append(path); return svg;
}
function button(label, fn) {
  const n = el('button', label, 'button small');
  n.type = 'button'; n.onclick = fn; return n;
}
function select(label) {
  const n = el('select'); n.setAttribute('aria-label', label); return n;
}
function option(n, value, label) {
  const o = el('option', label); o.value = value; n.append(o);
}
function safeLink(url) {
  try { const u = new URL(url); return ['https:', 'http:'].includes(u.protocol) ? u.href : null; } catch { return null; }
}
function inline(parent, text, openFile) {
  const pattern = /(`[^`\n]+`|\[[^\]\n]+\]\([^\s)]+\)|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
  let last = 0;
  const filePath = value => /^(?:[\w.-]+\/)*[\w.-]+\.[a-zA-Z0-9]{1,10}$/.test(value) &&
    !value.split('/').some(part => part === '..' || part === '.');
  for (const m of text.matchAll(pattern)) {
    parent.append(document.createTextNode(text.slice(last, m.index)));
    const s = m[0];
    if (s.startsWith('`')) {
      const value = s.slice(1, -1), code = el('code', value);
      if (openFile && filePath(value)) {
        const link = button(value, () => openFile(value)); link.className = 'client-file-link';
        link.replaceChildren(code); parent.append(link);
      } else parent.append(code);
    } else if (s.startsWith('**')) parent.append(el('strong', s.slice(2, -2)));
    else if (s.startsWith('*')) parent.append(el('em', s.slice(1, -1)));
    else {
      const match = s.match(/^\[([^\]]+)\]\((.+)\)$/), href = safeLink(match[2]);
      if (href) { const a = el('a', match[1]); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; parent.append(a); }
      else if (openFile && filePath(match[2])) {
        const link = button(match[1], () => openFile(match[2])); link.className = 'client-file-link'; parent.append(link);
      } else parent.append(document.createTextNode(s));
    }
    last = m.index + s.length;
  }
  parent.append(document.createTextNode(text.slice(last)));
}
function highlight(node, text) {
  const tokens = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:const|let|var|function|return|if|else|for|while|class|new|import|from|export|async|await|def|from|in|try|catch|throw|true|false|null|None|True|False)\b|\b\d+(?:\.\d+)?\b)/g;
  let last = 0;
  for (const m of text.matchAll(tokens)) {
    node.append(document.createTextNode(text.slice(last, m.index)));
    const token = m[0], span = el('span', token, /^['"]/.test(token) ? 'syntax-string' : /^\d/.test(token) ? 'syntax-number' : 'syntax-keyword');
    node.append(span); last = m.index + token.length;
  }
  node.append(document.createTextNode(text.slice(last)));
}
function markdown(text, openFile) {
  const root = el('div', null, 'client-markdown'), lines = String(text || '').split('\n');
  let list = null, listType = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], fence = line.match(/^\s*(```|~~~)(.*)/);
    if (fence) {
      list = null;
      const code = [];
      while (++i < lines.length && !lines[i].trimStart().startsWith(fence[1])) code.push(lines[i]);
      const pre = el('pre'), c = el('code'); highlight(c, code.join('\n')); pre.append(c);
      const box = el('div', null, 'client-code');
      if (fence[2].trim()) box.append(el('small', fence[2].trim().slice(0, 30)));
      box.append(button('Kopiera', () => navigator.clipboard.writeText(c.textContent)), pre); root.append(box);
    } else if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i+1])) {
      list = null;
      const table = el('table'), cells = s => s.trim().replace(/^\||\|$/g, '').split('|');
      const row = (s, tag) => { const tr = el('tr'); for (const v of cells(s)) { const td = el(tag); inline(td, v.trim(), openFile); tr.append(td); } table.append(tr); };
      row(line, 'th'); i++;
      while (i + 1 < lines.length && lines[i+1].includes('|')) row(lines[++i], 'td');
      root.append(table);
    } else {
      const entry = line.match(/^\s*(?:([-*+])|(\d+)\.)\s+(.*)/);
      if (entry) {
        const type = entry[2] ? 'ol' : 'ul';
        if (!list || listType !== type) {
          list = el(type); listType = type;
          if (type === 'ol') list.start = Number(entry[2]);
          root.append(list);
        }
        const li = el('li'); inline(li, entry[3], openFile); list.append(li); continue;
      }
      list = null;
      if (!line.trim()) continue;
      const heading = line.match(/^(#{1,6})\s+(.*)/), quote = line.match(/^>\s?(.*)/);
      if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) { root.append(el('hr')); continue; }
      const p = el(heading ? 'h' + Math.min(heading[1].length + 2, 6) : quote ? 'blockquote' : 'p');
      inline(p, heading ? heading[2] : quote ? quote[1] : line, openFile); root.append(p);
    }
  }
  return root;
}

export function mountClient(host, { request, data, notice, navigationHost }) {
  const rpc = (action, fields = {}) => request('/api/client', { action, ...fields });
  let overview = null, selected = null, epoch = null, sequence = 0, items = new Map(), active = false, disposed=false;
  const isCurrent=()=>!disposed && host.isConnected && ['', 'client'].includes(location.hash.slice(1).split('?')[0]);
  let legacySelection=null;
  const historyPageSize = 300;
  const readItems = (fields, cursor) => rpc('read', { ...fields, itemLimit:historyPageSize, ...(cursor ? {cursor} : {}) });
  let visibleItems = historyPageSize, historyCursor = null, loadingHistory = null;
  let models = [], images = [], files = [], pollBusy = false, selectionVersion = 0, pending = [], threadFloor = 0, opening = false, submitting = false;
  const accountInfo = new Map(), accountModels = new Map(), loginInfo = new Map(), requestNodes = new Map();
  let sideParts = null, accountDialog = null, inboxDialog = null, inboxPage = null, queueView = null, threadSearch = '';
  let editingQueueId = null, queueEditText = '', queueEditImages = [], queueEditFiles = [], queueLoading = 0, lastInboxRefresh = 0;
  const scrollPositions = new Map(), imageDrafts = new Map();
  const syncNotice = el('div', null, 'client-sync-status');
  const syncIndicator=el('small','', 'client-sync-indicator');
  syncNotice.setAttribute('role','status'); syncNotice.setAttribute('aria-live','polite'); syncNotice.hidden=true;
  let syncScope = null;
  const sync = new ComposerSync(rpc, {status:({state,remote}) => {
    syncIndicator.textContent=state==='saved'?'Synkat':state==='saving'?'Sparar…':state==='loading'?'Hämtar…':'';
    syncIndicator.title='Utkast synkroniseras mellan enheter';
    syncNotice.replaceChildren(); syncNotice.hidden=state==='saved';
    syncNotice.dataset.state=state;
    if (state==='saved') return;
    if (state==='conflict') {
      syncNotice.append(el('span','Utkastet har ändrats på en annan enhet.'));
      const preview=el('details'); preview.append(el('summary','Visa sparat utkast'),el('pre',remote?.text || '(Ingen text)'),
        el('small',((remote?.images?.length || 0)+(remote?.files?.length || 0))+' bilagor'));
      syncNotice.append(preview,button('Använd sparat',()=>sync.resolve(true)),button('Behåll detta',()=>sync.resolve(false)));
    } else if (state==='offline') {
      syncNotice.append(el('span','Utkastet är kvar lokalt. Synkronisering misslyckades.'),button('Försök igen',()=>sync.retry()));
    } else syncNotice.append(el('span',state==='loading'?'Hämtar utkast…':'Sparar utkast…'));
  }});
  const draftValue=()=>({text:input.value,images:[...images],files:[...files]});
  function bindThreadSync(t,version) {
    if (version!==selectionVersion || draftKey(selected)!==draftKey(t)) return;
    syncScope={accountId:t.accountId,threadId:t.threadId};
    composer.insertBefore(syncNotice,composer.firstChild);
    controls.insertBefore(syncIndicator,controls.querySelector('.client-control-spacer'));
    sync.bind(syncScope,draftValue(),value=>{
      if (version!==selectionVersion || draftKey(selected)!==draftKey(t)) return;
      input.value=value.text; images=value.images; files=value.files;
      growComposer(); renderImages(); saveImages(); saveDraft();
    });
  }
  const draftKey = t => t ? t.accountId + ':' + t.threadId : '';
  let draftDatabase;
  function imageStore(mode, key, value) {
    if (!draftDatabase) draftDatabase = new Promise((resolve, reject) => {
      const open = indexedDB.open('codex-client-drafts', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('images');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    return draftDatabase.then(db => new Promise((resolve, reject) => {
      const tx = db.transaction('images', mode), store = tx.objectStore('images');
      const req = mode === 'readonly' ? store.get(key) : value.images.length || value.files.length ? store.put(value, key) : store.delete(key);
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    }));
  }
  function saveDraft() {
    if (!selected) return;
    const key = draftKey(selected);
    if (history.childElementCount) scrollPositions.set(key, history.scrollTop);
    try {
      localStorage.setItem('codex-draft-text:' + key, input.value);
      if (history.childElementCount) localStorage.setItem('codex-draft-scroll:' + key, String(history.scrollTop));
    } catch { notice('Utkastet kunde inte sparas lokalt.', true); }
    if (syncScope?.threadId===selected.threadId && syncScope?.accountId===selected.accountId) sync.update(draftValue());
  }
  function saveImages() {
    if (!selected) return;
    const key = draftKey(selected), value = { images: [...images], files: [...files] };
    imageDrafts.set(key, value);
    void imageStore('readwrite', key, value).catch(() => notice('Bilderna kunde inte sparas lokalt.', true));
  }
  function restoreDraft(t, version) {
    sync.unbind(); syncScope=null;
    const key = draftKey(t);
    try { input.value = localStorage.getItem('codex-draft-text:' + key) || ''; } catch { input.value = ''; }
    growComposer();
    const cached = imageDrafts.get(key) || {}; images = [...(cached.images || [])]; files = [...(cached.files || [])]; imageInput.value = ''; renderImages();
    if (!imageDrafts.has(key)) void imageStore('readonly', key).then(value => {
      if (!imageDrafts.has(key)) imageDrafts.set(key, Array.isArray(value) ? { images: value, files: [] } : value || {});
      if (version === selectionVersion && draftKey(selected) === key) {
        images = [...(imageDrafts.get(key).images || [])]; files = [...(imageDrafts.get(key).files || [])]; renderImages();
      }
    }).catch(() => {}).finally(()=>bindThreadSync(t,version));
    else bindThreadSync(t,version);
  }
  function savedScroll(t) {
    const key = draftKey(t);
    try { return scrollPositions.get(key) ?? (localStorage.getItem('codex-draft-scroll:' + key) !== null ?
      Number(localStorage.getItem('codex-draft-scroll:' + key)) : null); } catch { return null; }
  }
  let pinned = [];
  try { pinned = JSON.parse(localStorage.getItem('codex-client-pins') || '[]'); } catch {}
  const shell = el('div', null, 'client-layout'), side = el('aside', null, 'client-side');
  const main = el('div', null, 'client-main'), toolbar = el('div', null, 'client-toolbar');
  const history = el('div', null, 'client-history'), waits = el('div', null, 'client-waits');
  const searchPanel = el('div', null, 'client-history-search'), searchInput = el('input');
  searchInput.type = 'search'; searchInput.placeholder = 'Sök i konversationen';
  searchInput.setAttribute('aria-label', 'Sök i konversationen');
  const searchCount = el('small'); searchCount.setAttribute('aria-live', 'polite');
  const searchResults=el('div',null,'client-search-results');
  let searchTimer=null, searchGeneration=0, searchCursor=null, searchRows=[];
  let searchIndex = -1, searchMatches = [];
  searchPanel.hidden = true;
  function findMessages() {
    const query = searchInput.value.trim().toLocaleLowerCase('sv-SE');
    searchMatches = query ? [...items.values()].filter(item => {
      const content = item.text || item.aggregatedOutput || (item.content || []).filter(p => p.type === 'text').map(p => p.text).join(' ');
      return String(content || '').toLocaleLowerCase('sv-SE').includes(query);
    }).map(item => item.id) : [];
    searchIndex = -1; searchCount.textContent = searchMatches.length + ' träffar';
  }
  function jumpToMessage(id) {
    const all = [...items.keys()], index = all.indexOf(id);
    if (index < 0) return;
    if (index < all.length - visibleItems) visibleItems = all.length - index;
    if (!renderedItems.has(id)) renderHistory();
    const node = [...history.querySelectorAll('[data-message-id]')].find(n => n.dataset.messageId === id);
    if (node) { node.scrollIntoView({ block:'center' }); node.focus({ preventScroll:true }); }
  }
  function nextMatch(direction) {
    if (searchRows.length) {
      searchIndex=(searchIndex+direction+searchRows.length)%searchRows.length;
      searchCount.textContent=(searchIndex+1)+' av '+searchRows.length+(searchCursor?' +':'');
      void call(()=>openSearchResult(searchRows[searchIndex])); return;
    }
    if (!searchMatches.length) return;
    searchIndex = (searchIndex + direction + searchMatches.length) % searchMatches.length;
    searchCount.textContent = (searchIndex + 1) + ' av ' + searchMatches.length;
    jumpToMessage(searchMatches[searchIndex]);
  }
  async function openSearchResult(result) {
    if (!selected || !result.itemId) return;
    const fields=selectedFields(), version=selectionVersion;
    if (!items.has(result.itemId)) {
      // Search results and older bookmarks use turn cursors. New links to
      // paged messages use item cursors, which are a different opaque format.
      const cursor = result.turnCursor;
      let page;
      try {
        page = cursor?.startsWith('items:') ? await readItems(fields, cursor.slice(6)) :
          await rpc('read', { ...fields, limit:1, cursor });
      } catch (error) {
        if (version !== selectionVersion) return;
        if (error.message !== 'APP_SERVER_RESPONSE_TOO_LARGE') throw error;
      }
      if (version!==selectionVersion) return;
      const found=new Map();
      for (const turn of page?.thread?.turns || []) for (const item of turn.items || [])
        if (item.id) {found.set(item.id,item);messageCursors.set(item.id,cursor);}
      if (!found.has(result.itemId)) {
        await loadFullHistory(result.itemId);
        if (version !== selectionVersion) return;
        if (!items.has(result.itemId)) throw Error('HISTORY_MESSAGE_MISSING');
      } else items=new Map([...found,...items]);
      visibleItems=Math.max(visibleItems,items.size);
      renderHistory();
    }
    jumpToMessage(result.itemId);
  }
  function drawSearchResults() {
    searchResults.replaceChildren();
    for (const result of searchRows) {
      const row=button(result.snippet || 'Öppna meddelande',()=>call(()=>openSearchResult(result)));
      row.className='client-search-result'; searchResults.append(row);
    }
    if (searchCursor) searchResults.append(button('Fler träffar',()=>call(()=>searchRemote(true))));
  }
  async function searchRemote(append=false) {
    const term=searchInput.value.trim(), fields=selectedFields(), version=searchGeneration, selection=selectionVersion;
    if (!term || !fields.threadId) return;
    try {
      const page=await rpc('history/search',{...fields,searchTerm:term,limit:30,...(append?{cursor:searchCursor}:{})});
      if (version!==searchGeneration || selection!==selectionVersion) return;
      if (!Array.isArray(page.data)) throw Error('SEARCH_UNSUPPORTED');
      searchRows=append?[...searchRows,...page.data]:page.data; searchCursor=page.nextCursor || null; searchIndex=-1;
      searchCount.textContent=searchRows.length+(searchCursor?' + träffar':' träffar');
      searchAll.hidden=true; drawSearchResults();
    } catch {
      if (version!==searchGeneration || selection!==selectionVersion) return;
      searchAll.hidden=false; searchCount.textContent=searchMatches.length+' träffar i laddad historik';
    }
  }
  searchInput.oninput = () => {
    findMessages(); clearTimeout(searchTimer); ++searchGeneration; searchCursor=null; searchRows=[];
    searchResults.replaceChildren(); searchAll.hidden=false;
    if (searchInput.value.trim()) searchTimer=setTimeout(()=>void searchRemote(),300);
  };
  searchInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); nextMatch(e.shiftKey ? -1 : 1); } };
  const searchAll = button('Sök i hela historiken', () => call(async () => {
    searchAll.disabled = true;
    try { await loadFullHistory(); findMessages(); }
    finally { searchAll.disabled = false; }
  }));
  searchPanel.append(searchInput, searchCount, button('Föregående', () => nextMatch(-1)),
    button('Nästa', () => nextMatch(1)), searchAll, button('Stäng', () => {
      searchPanel.hidden = true; clearTimeout(searchTimer); ++searchGeneration;
    }),searchResults);
  const renderedItems = new Map(), messageCursors=new Map();
  const composer = el('form', null, 'client-composer'), input = el('textarea');
  input.placeholder = 'Skriv till Codex…'; input.rows = 2; input.setAttribute('aria-label', 'Meddelande till Codex');
  const controls = el('div', null, 'client-controls'), imageInput = el('input');
  imageInput.type = 'file'; imageInput.accept = 'image/png,image/jpeg,image/webp,image/gif,text/*,.js,.ts,.json,.md,.py,.sh,.yaml,.yml,.csv,.txt'; imageInput.setAttribute('aria-label', 'Bifoga bilder eller textfiler'); imageInput.multiple = true;
  const model = select('Modell'), effort = select('Resonemangsnivå');
  const mode = select('Arbetsläge'); option(mode, 'default', 'Standard'); mode.hidden = true;
  let preparingPlan=false;
  async function preparePlan() {
    if (!selected || preparingPlan || !modelsReady) return;
    const fields=selectedFields(), current=overview?.threads?.find(t=>t.threadId===fields.threadId);
    if (!current || overview?.turns?.[fields.threadId] || overview?.status?.[fields.threadId]!=='completed' ||
        current.lastMode!=='plan') return;
    const chosen={model:model.value || null,effort:effort.value || null};
    preparingPlan=true;
    try {
      if (!current.writable && !await confirmDialog('Skapa eller återanvänd en separat arbetskopia och starta implementationen i Standard med skrivbehörighet där. Ditt utkast bevaras.', {title:'Implementera planen',confirmLabel:'Implementera'})) return;
      if (!current.writable) {
        await rpc('prepare-implementation',fields);
      }
      if (!selected || draftKey(selected)!==draftKey(fields)) { await refresh(); return; }
      mode.value='default'; saveSettings();
      await rpc('send',{...fields,text:'Implementera den godkända planen.',...chosen,mode:'default',requestId:crypto.randomUUID()});
      await refresh();
    } catch (e) { notice('Implementeringen kunde inte förberedas. '+friendly(e),true); }
    finally { preparingPlan=false; }
  }
  const send = el('button', 'Skicka', 'button client-send'); send.type = 'submit';
  const interrupt = button('Avbryt', () => call(async () => { await rpc('interrupt', selected); }));
  const steer = button('Ge instruktion', () => submit(true));
  const enqueue = button('Köa till nästa körning', () => call(async () => {
    if (!selected || (!input.value.trim() && !images.length && !files.length)) return;
    const fields = selectedFields(), value = input.value, queuedImages=[...images], queuedFiles=[...files];
    await rpc('queue/update', { ...fields, operation:'add', revision:queueView?.revision ?? null,
      text:value, images:queuedImages, files:queuedFiles, model:model.value || null, effort:effort.value || null, mode:mode.value });
    if (draftKey(selected) === draftKey(fields)) {
      if (input.value===value) input.value='';
      images=images.filter((v,i)=>i>=queuedImages.length || v!==queuedImages[i]);
      files=files.filter((v,i)=>i>=queuedFiles.length || v!==queuedFiles[i]);
      renderImages(); saveImages(); saveDraft();
    }
    await loadQueue();
  }));
  const queuePanel = el('details', null, 'client-queue');
  const recoveryPanel = el('details', null, 'client-queue');
  recoveryPanel.hidden = true;
  const settings = el('details', null, 'client-compose-settings');
  const modelField = el('label', 'Modell'), effortField = el('label', 'Resonemang'), modeField = el('label', 'Arbetsläge');
  modelField.append(model); effortField.append(effort); modeField.append(mode);
  const settingsSummary = el('summary', 'Modell och arbetsläge');
  const settingsPopup = el('div', null, 'client-compose-popup');
  settings.append(settingsSummary, settingsPopup);
  settingsPopup.append(modelField, effortField, modeField,
    button('Spara som projektstandard',()=>call(()=>saveSharedPreferences(selected?.projectId, {
      model:model.value || null,effort:effort.value || null,mode:mode.value || null
    }))), button('Konton', showAccounts));
  const attach = el('label', null, 'client-attach'); attach.append(glyph('attach'),el('span','Bifoga'),imageInput);
  send.prepend(glyph('send'));
  controls.append(attach, settings, el('span', null, 'client-control-spacer'), enqueue, steer, interrupt, send);
  const previews = el('div', null, 'client-previews');
  function renderImages() {
    previews.replaceChildren();
    images.forEach((url, index) => {
      const row = el('span'); const img = el('img'); img.src = url; img.alt = 'Bilaga ' + (index + 1); img.width = 64;
      row.append(img, button('Ta bort', () => { images.splice(index, 1); renderImages(); saveImages(); saveDraft(); })); previews.append(row);
    });
    files.forEach((file, index) => {
      const row = el('span'); row.append(el('small', file.name), button('Ta bort', () => {
        files.splice(index, 1); renderImages(); saveImages(); saveDraft();
      })); previews.append(row);
    });
  }
  input.oninput = () => { growComposer(); saveDraft(); };
  function growComposer() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, Math.max(90, window.innerHeight * .22)) + 'px';
  }
  const activityIndicator=el('div',null,'client-working');
  activityIndicator.hidden=true; activityIndicator.setAttribute('role','status');
  const workingText=el('span','Arbetar...','client-working-text');
  const workingTime=el('small','', 'client-working-time');
  activityIndicator.append(el('span',null,'client-working-spinner'),workingText,workingTime);
  const composerSurface=el('div',null,'client-composer-surface');
  composerSurface.append(input,previews,controls);
  composer.append(composerSurface, queuePanel, recoveryPanel); main.append(toolbar, searchPanel, history, activityIndicator, waits, composer);
  if (navigationHost) { navigationHost.append(side); shell.classList.add('client-integrated'); } else shell.append(side);
  shell.append(main); host.append(shell);
  const unmountLayout = navigationHost ? mountWorkspaceLayout(host) : () => {};
  function setRoute(thread, replace = false) {
    if (!isCurrent()) return;
    const params = new URLSearchParams();
    if (thread) { params.set('account', thread.accountId); params.set('thread', thread.threadId); }
    else params.set('new', '1');
    const hash = '#client?' + params;
    if (location.hash !== hash) window.history[replace ? 'replaceState' : 'pushState'](null, '', hash);
  }
  async function followRoute() {
    if (!isCurrent()) return;
    const [page, query = ''] = location.hash.slice(1).split('?');
    if (page && page !== 'client') return;
    const params = new URLSearchParams(query), accountId = params.get('account'), threadId = params.get('thread');
    if (params.get('release')) { showReleases(params.get('release')); return; }
    if (params.get('legacy') && params.get('instance')) {
      if (legacySelection?.threadId!==params.get('legacy') || legacySelection?.instanceId!==params.get('instance'))
        await openLegacy({threadId:params.get('legacy'),instanceId:params.get('instance')},false);
      return;
    }
    if (accountId && threadId) {
      if (selected?.accountId === accountId && selected?.threadId === threadId) {
        if (params.get('message')) {
          if (!items.has(params.get('message'))) {
            if (params.get('cursor')) await openSearchResult({itemId:params.get('message'),turnCursor:params.get('cursor')});
            else await loadFullHistory(params.get('message'));
          }
          jumpToMessage(params.get('message'));
        }
        return;
      }
      const thread = overview?.threads.find(t => t.accountId === accountId && t.threadId === threadId && !t.archived);
      if (thread) { await openThread(thread, false); return; }
      notice('Konversationen är inte tillgänglig. Välj en annan i navigationen.', true);
      newThread(false); return;
    }
    if (params.has('new') || !query) { if (selected || !toolbar.querySelector('.client-new')) newThread(false, params.get('project') || ''); }
  }
  const onRoute = () => { void call(followRoute); };
  document.addEventListener('codex-client-route', onRoute);
  const messages = {
    ACCOUNT_SELECTION_REQUIRED:'Välj konto under Fler inställningar eller kontrollera att ett konto är inloggat.',
    CHATGPT_LOGIN_REQUIRED:'Logga in på kontot innan du startar en konversation.',
    ACCOUNT_USAGE_LIMITED:'Kontot har nått sin användningsgräns.',
    ACCOUNT_BUSY:'Vänta tills kontots pågående arbete är klart innan du loggar ut.',
    LOGIN_EXPIRED:'Inloggningen har gått ut. Starta en ny inloggning.',
    WORKTREE_RESERVED:'Arbetskopian används redan av ett annat arbete.',
    WORKTREE_PROTECTED:'Den här arbetskopian är skyddad. Skapa en ny.',
    REQUEST_ALREADY_SENT:'Begäran kan redan ha skickats. Kontrollera konversationslistan.',
    APP_SERVER_RESPONSE_TOO_LARGE:'En enskild post är för stor för att visas. Övriga konversationer är fortfarande tillgängliga.',
    HISTORY_PAGE_INVALID:'Historiken kunde inte läsas. Försök igen.',
    HISTORY_MESSAGE_MISSING:'Meddelandet kunde inte hittas i historiken.',
    CLIENT_SERVICE_UNAVAILABLE:'Codex-tjänsten är inte tillgänglig just nu.',
    DRAFT_CONFLICT:'Utkastet ändrades på en annan enhet. Hämta det innan du sparar igen.',
    ACTIVE_RESERVATION_REQUIRED:'Arbetskopians reservation är inte längre knuten till denna tråd. Granska samordningen.',
    WORKTREE_PATH_CHANGED:'Arbetskopians sökväg har ändrats. Granska den innan du fortsätter.',
    MODEL_UNAVAILABLE:'Den valda modellen är inte tillgänglig för kontot.',
    MODEL_INFO_UNAVAILABLE:'Modellinformationen kunde inte hämtas.',
    EFFORT_UNAVAILABLE:'Resonemangsnivån stöds inte av modellen.',
    MODE_UNAVAILABLE:'Arbetsläget stöds inte av den här Codex-versionen eller modellen.',
    INVALID_MODE:'Arbetsläget är ogiltigt.',
    QUEUE_CONFLICT:'Kön ändrades på en annan enhet. Hämta den igen och kontrollera ändringen.',
    QUEUE_TEXT_ONLY:'Kön stöder text. Skicka bilagor direkt eller som instruktion.',
    QUEUE_REVIEW_REQUIRED:'En köpost är osäker. Kontrollera historiken innan du tar bort den.',
    FILE_PATH_INVALID:'Sökvägen är inte tillåten. Ange en relativ sökväg i arbetskopian.',
    FILE_NOT_TRACKED:'Filen måste vara spårad av Git.',
    FILE_NOT_ALLOWED:'Filen kan inte visas som text.',
    RELEASE_SOURCE_DIRTY:'Committa arbetskopians ändringar innan du förbereder en release.',
    RELEASE_REVIEW_REQUIRED:'Kontrollera arbetskopians status innan du förbereder en release.',
    TURN_STATE_REQUIRES_REVIEW:'Codex rapporterar en aktiv körning. Kontrollera dess status innan du fortsätter.',
    TURN_STATE_UNKNOWN:'Körningens status kunde inte verifieras.',
    REQUEST_EXPIRED:'Begäran gäller inte längre. Kontrollera den aktuella körningen.'
  };
  Object.assign(messages,{
    INVALID_TASK_TITLE:'Uppgiftens titel kunde inte användas. Ingen implementation startades.',
    PLAN_NOT_COMPLETED:'Planeringen måste vara avslutad innan den kan implementeras.',
    PLAN_WORKTREE_MISMATCH:'Den förberedda arbetskopian kunde inte verifieras. Den har bevarats för granskning.',
    PLAN_RESUME_FAILED:'Codex kunde inte återuppta tråden med skrivbehörighet. Arbetskopian och reservationen har sparats för ett nytt försök.',
    WORKTREE_CREATE_FAILED:'Git kunde inte skapa arbetskopian. Kontrollera diskutrymme och projektets Git-status.',
    DEVELOPMENT_BRANCH_UNAVAILABLE:'Projektets utvecklingsgren kunde inte hittas.',
    WORKTREE_RESERVED:'Arbetskopian har en annan aktiv reservation. Granska samordningen.',
    WORKTREE_PROTECTED:'Arbetskopian är skyddad och kan inte användas för skrivning.',
    WORKTREE_PROJECT_MISMATCH:'Arbetskopian tillhör inte det förväntade projektet.'
  });
  function friendly(error) { return messages[error?.message] || ('Åtgärden kunde inte slutföras'+(/^[A-Z0-9_]+$/.test(error?.message || '') ? ' ('+error.message+')' : '')+'. Kontrollera status före nytt försök.'); }
  function call(fn) { return Promise.resolve().then(fn).catch(e => notice(friendly(e), true)); }
  function selectedFields() { return selected ? { accountId: selected.accountId, threadId: selected.threadId } : {}; }
  const statusLabels = { ready:'Redo', running:'Arbetar', tool:'Verktygsarbete', 'waiting-approval':'Väntar på godkännande',
    'waiting-input':'Väntar på svar', completed:'Avslutad', interrupted:'Avbruten', failed:'Fel', unknown:'Okänd kontakt' };
  const settingsMenus=()=>document.querySelectorAll('.client-compose-settings[open], .client-new-options[open]');
  const dismissSettings=e=>{
    for(const menu of settingsMenus()) if(!menu.contains(e.target)) menu.open=false;
  };
  const escapeSettings=e=>{
    if(e.key!=='Escape' || document.querySelector('dialog[open]')) return;
    const menus=[...settingsMenus()];
    for(const menu of menus) menu.open=false;
    menus.at(-1)?.querySelector('summary')?.focus();
  };
  document.addEventListener('pointerdown',dismissSettings);
  document.addEventListener('keydown',escapeSettings);
  function setEfforts() {
    effort.replaceChildren(); option(effort, '', 'Standardnivå');
    const m = models.find(x => x.model === model.value);
    for (const e of m?.supportedReasoningEfforts || []) {
      const labels = { low:'Låg', medium:'Medel', high:'Hög', xhigh:'Extra High', max:'Max', ultra:'Ultra', persistent:'Persistent' };
      option(effort, e.reasoningEffort, labels[e.reasoningEffort] || e.reasoningEffort);
    }
  }
  function updateSettingsSummary() {
    const current = models.find(m => m.model === model.value) || models.find(m => m.isDefault && !m.hidden);
    const name = current?.displayName || current?.model || 'Standardmodell';
    settingsSummary.textContent = [name, ({max:'Max',xhigh:'Extra High',high:'Hög',medium:'Medel',low:'Låg'})[effort.value] || effort.value || 'Standardnivå', mode.value === 'plan' ? 'Planering' : 'Standard'].join(' · ');
  }
  function saveSettings() {
    updateSettingsSummary();
    if (!selected) return;
    try { localStorage.setItem('codex-settings:' + draftKey(selected), JSON.stringify({ model: model.value, effort: effort.value, mode: mode.value })); } catch {}
  }
  async function saveSharedPreferences(projectId, values) {
    const scope=projectId?{projectId}:{};
    const previous=await rpc('composer/preferences/read',scope);
    await rpc('composer/preferences/write',{...scope,revision:previous.revision ?? null,values});
    notice('Standardval sparade för dator och mobil.');
  }
  async function sharedPreferences(projectId) {
    const global=await rpc('composer/preferences/read',{}).catch(()=>null);
    const project=projectId?await rpc('composer/preferences/read',{projectId}).catch(()=>null):null;
    return {...(global?.values || {}),...(project?.values || {})};
  }
  function restoreSettings(t) {
    try {
      const value = JSON.parse(localStorage.getItem('codex-settings:' + draftKey(t)) || '{}');
      if ([...model.options].some(o => o.value === value.model)) model.value = value.model;
      setEfforts();
      if ([...effort.options].some(o => o.value === value.effort)) effort.value = value.effort;
      if ([...mode.options].some(o => o.value === value.mode)) mode.value = value.mode;
      updateSettingsSummary();
    } catch {}
  }
  model.onchange = () => { setEfforts(); saveSettings(); };
  effort.onchange = saveSettings;
  mode.onchange = saveSettings;
  let modelLoad = 0;
  let modelsReady = false;
  async function loadModels(accountId) {
    const version = ++modelLoad;
    modelsReady = false;
    models = []; model.replaceChildren(); setEfforts();
    mode.replaceChildren(); mode.hidden = true;
    updateSettingsSummary();
    if (!accountId) { notice('Välj ett konto för att hämta modeller.', true); return; }
    try {
      const r = await rpc('models', { accountId }); if (version !== modelLoad) return;
      models = (r.data || []).filter(m => !m.hidden);
      if (!models.length) throw Error('MODEL_INFO_UNAVAILABLE');
      for (const m of models) option(model, m.model, m.displayName || m.model);
      model.value = (models.find(m => m.isDefault) || models[0]).model;
      setEfforts();
      const modes = await rpc('modes', { accountId });
      if (version !== modelLoad) return;
      for (const m of modes.data || []) {
        if (m.mode === 'default' || m.mode === 'plan')
          option(mode, m.mode, m.mode === 'plan' ? 'Planering' : 'Standard');
      }
      mode.hidden = mode.options.length < 2;
      if (selected) restoreSettings(selected);
      modelsReady = true; updateSettingsSummary();
    } catch (e) {
      if (version !== modelLoad) return;
      models = []; model.replaceChildren(); effort.replaceChildren(); mode.replaceChildren();
      notice('Kunde inte hämta modell- eller arbetslägesinformation. Försök igen. ' + friendly(e), true);
    }
  }
  function accountChoice() {
    return overview?.preferredAccount || (overview?.accounts.length === 1 ? overview.accounts[0].id : '');
  }
  function formatElapsed(ms) {
    const seconds=Math.max(0,Math.floor(ms/1000));
    return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  }
  const elapsedTimer=setInterval(()=>{
    if (activityIndicator.hidden || !selected || !activityIndicator.isConnected) return;
    const started=overview?.startedAt?.[selected.threadId];
    if (started) workingTime.textContent=formatElapsed(Date.now()-started);
  },1000);
  function updateContext() {
    if (!selected) return;
    const label = toolbar.querySelector('[data-run-status]');
    if (!label) return;
    const status = overview?.status?.[selected.threadId], running = Boolean(overview?.turns?.[selected.threadId]);
    const working=running && ['running','tool'].includes(status);
    activityIndicator.hidden=!working;
    const observedType=overview?.activity?.[selected.threadId]?.itemType;
    const observedCommand=overview?.activity?.[selected.threadId]?.command || '';
    const started=overview?.startedAt?.[selected.threadId];
    workingTime.textContent=working && started ? formatElapsed(Date.now()-started) : '';
    workingText.textContent=observedType==='commandExecution' ? (/test|pytest|jest|vitest/i.test(observedCommand) ? 'Kör tester...' : 'Kör terminalkommando...') :
      observedType==='reasoning' ? 'Tänker...' : 'Arbetar...';
    send.disabled = submitting || running || status === 'unknown'; send.hidden = running;
    steer.disabled = submitting || !running || status === 'unknown';
    steer.hidden = interrupt.hidden = !running;
    enqueue.disabled = submitting || !queueView;
    interrupt.disabled = !running;
    mode.disabled = running || submitting;
    const thread = overview?.threads?.find(t => t.threadId === selected.threadId);
    const actual=thread?.appliedSettings || thread?.requestedSettings;
    const applied=toolbar.querySelector('[data-applied-settings]');
    if (applied) applied.textContent=actual ? [thread?.appliedSettings?'Bekräftad körning':'Begärda inställningar',actual.model,actual.effort || 'Standardnivå',
      actual.mode==='plan'?'Planering':'Standard',actual.sandbox==='workspaceWrite'?'Skrivbehörighet':'Skrivskyddad'].filter(Boolean).join(' · ') : 'Senaste körningens inställningar är inte verifierade';
    const recover = toolbar.querySelector('[data-recover]');
    if (recover) recover.textContent = status === 'unknown' ? 'Kontrollera och återanslut' : 'Återanslut';
    const compact = toolbar.querySelector('[data-compact]');
    if (compact) compact.disabled = running || submitting || status === 'unknown';
    const handoff=toolbar.querySelector('[data-handoff]');
    if (handoff) handoff.hidden=!['limited','failed','unknown'].includes(status);
    const usage = overview?.usage?.[selected.threadId], total = usage?.last?.totalTokens;
    const activity = overview?.activity?.[selected.threadId];
    const activityNames = {commandExecution:'Terminal', fileChange:'Filändringar', mcpToolCall:'MCP-verktyg',
      dynamicToolCall:'Verktyg', webSearch:'Webbsökning', collabAgentToolCall:'Underagent',
      agentMessage:'Agentsvar', imageView:'Bildvisning', imageGeneration:'Bildgenerering'};
    const observed = running && activity ? 'Senast observerat: ' +
      (activityNames[activity.itemType] || ({'turn/plan/updated':'Planering','turn/diff/updated':'Diff',
        'turn/started':'Start','item/completed':'Avslutad aktivitet'}[activity.method] || 'Aktivitet')) : '';
    label.textContent = [status === 'unknown' ? 'Kontakt förlorad. Kontrollera och återanslut före nytt meddelande.' : statusLabels[status] || 'Redo', observed,
      Number.isFinite(total) ? total.toLocaleString('sv-SE') + ' token i senaste rapporten' : '',
      usage?.modelContextWindow ? 'Fönster ' + usage.modelContextWindow.toLocaleString('sv-SE') : ''].filter(Boolean).join(' · ');
  }
  const inboxLabels = { waiting:'Väntar på mig', result:'Nytt resultat', review:'Granskning',
    problem:'Tekniskt problem', unknown:'Okänd status' };
  const queueLabels = { queued:'Köad', paused:'Pausad', sending:'Skickar', sent:'Skickad', uncertain:'Osäker' };
  async function loadInbox() {
    inboxPage = await rpc('inbox/list');
    void observeNotifications(inboxNotifications(inboxPage.items)).catch(() => {});
    lastInboxRefresh = Date.now();
    renderSide();
    if (inboxDialog?.refresh) void call(() => inboxDialog.refresh());
  }
  async function loadQueue() {
    const version = ++queueLoading, fields = selectedFields();
    if (!fields.threadId) { queueView = null; renderQueue(); return; }
    const result = await rpc('queue/read', fields);
    if (version !== queueLoading || draftKey(selected) !== draftKey(fields)) return;
    queueView = result; renderQueue(); updateContext();
    const records = await rpc('recovery/list', fields);
    if (version !== queueLoading || draftKey(selected) !== draftKey(fields)) return;
    recoveryPanel.replaceChildren(el('summary', 'Tidigare begäranden · ' + records.length));
    recoveryPanel.hidden = !records.length;
    for (const record of records) {
      const row = el('div', null, 'client-queue-row');
      row.append(el('small', record.state === 'uncertain' ? 'Svar osäkert' : 'Begäran utgången'),
        el('p', record.summary), el('small', 'Begäran kan inte besvaras igen. Kontrollera historiken.'));
      for (const q of record.questions || []) row.append(el('p', q.question));
      recoveryPanel.append(row);
    }
  }
  async function changeQueue(operation, extra = {}) {
    const fields = selectedFields();
    try { await rpc('queue/update', { ...fields, operation, revision:queueView?.revision ?? null, ...extra }); }
    finally { await loadQueue(); }
  }
  function renderQueue() {
    const entries = (queueView?.items || []).filter(i => i.state !== 'sent');
    queuePanel.replaceChildren(el('summary', 'Meddelandekö · ' + entries.length));
    if (!entries.length) queuePanel.append(el('small', 'Köa text från meddelandefältet för nästa körning.'));
    for (const item of entries) {
      const row = el('div', null, 'client-queue-row');
      row.append(el('small', queueLabels[item.state] || item.state));
      if (editingQueueId === item.id) {
        const editor = el('textarea'); editor.value = queueEditText; editor.oninput = () => { queueEditText = editor.value; };
        const preview=el('div',null,'client-previews');
        function draw() {
          preview.replaceChildren();
          for (const [kind,list] of [['Bild',queueEditImages],['Fil',queueEditFiles]]) list.forEach((v,i)=>{
            const chip=el('span',kind==='Bild'?'Bild '+(i+1):v.name);
            chip.append(button('Ta bort',()=>{list.splice(i,1);draw();})); preview.append(chip);
          });
        }
        const add=el('input'); add.type='file'; add.multiple=true; add.accept=imageInput.accept;
        add.setAttribute('aria-label','Bifoga till köpost');
        add.onchange=()=>call(async()=>{
          const chosen=[...add.files]; add.value='';
          const next=await readAttachments(chosen);
          if (queueEditImages.length+next.images.length>4 || queueEditFiles.length+next.files.length>4) throw Error('För många bilagor');
          queueEditImages.push(...next.images); queueEditFiles.push(...next.files); draw();
        });
        draw();
        row.append(editor,preview,add, button('Spara ändring', () => call(async () => {
          await changeQueue('edit', { itemId:item.id, text:queueEditText,images:queueEditImages,files:queueEditFiles }); editingQueueId = null; renderQueue();
        })), button('Avbryt redigering', () => { editingQueueId = null; renderQueue(); }));
      } else {
        row.append(el('p', item.text));
        if (item.images?.length || item.files?.length) row.append(el('small',
          [item.images?.length ? item.images.length+' bilder' : '',...(item.files||[]).map(f=>f.name)].filter(Boolean).join(' · ')));
        if (['queued','paused'].includes(item.state)) row.append(
          button('Redigera', () => { editingQueueId = item.id; queueEditText = item.text;
            queueEditImages=[...(item.images||[])]; queueEditFiles=[...(item.files||[])]; renderQueue(); }),
          button('Flytta upp', () => call(() => changeQueue('move', { itemId:item.id, direction:'up' }))),
          button('Flytta ned', () => call(() => changeQueue('move', { itemId:item.id, direction:'down' }))));
        if (item.state !== 'sending') row.append(button('Ta bort', () => call(async () => {
          if (item.state === 'uncertain' && !await confirmDialog('Kontrollera historiken först. Ta bort den osäkra köposten?', {confirmLabel:'Ta bort'})) return;
          await changeQueue('delete', { itemId:item.id });
        })));
      }
      queuePanel.append(row);
    }
    if (entries.length) {
      if (entries.some(i => i.state === 'queued'))
        queuePanel.append(button('Pausa kön', () => call(() => changeQueue('pause'))));
      const run = button('Skicka nästa och fortsätt kön', () => call(async () => {
        try { await rpc('queue/run', { ...selectedFields(), revision:queueView.revision }); }
        finally { await loadQueue(); }
      }));
      run.disabled = Boolean(overview?.turns?.[selected?.threadId]) ||
        overview?.status?.[selected?.threadId] === 'unknown' || entries[0].state === 'uncertain' || entries[0].state === 'sending';
      queuePanel.append(run);
    }
  }
  async function openInboxTarget(item) {
    inboxDialog?.close();
    const t = item.target;
    if (t.releaseId) { showReleases(t.releaseId); return; }
    if (t.threadId) return openThread(overview?.threads.find(x => x.threadId === t.threadId) || t);
    if (t.taskId) { location.hash = 'tasks?item=' + encodeURIComponent(t.taskId); return; }
    if (t.worktreeId) { location.hash = 'worktrees?item=' + encodeURIComponent(t.worktreeId); return; }
    if (t.accountId) showAccounts();
  }
  function showInbox() {
    if (inboxDialog?.isConnected) return;
    const dialog = el('dialog', null, 'client-dialog'); inboxDialog = dialog;
    const head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Gemensam inkorg'), button('Stäng', () => dialog.close()));
    const search = el('input'); search.placeholder = 'Sök i inkorgen';
    const category = select('Typ av uppmärksamhet'); option(category, '', 'Alla typer');
    for (const [value, label] of Object.entries(inboxLabels)) option(category, value, label);
    const archived = el('input'); archived.type = 'checkbox';
    const label = el('label', 'Visa kvitterade '); label.append(archived);
    const rows = el('div', null, 'client-account-list'); let cursor = null, generation = 0;
    async function load(append = false) {
      const version = ++generation;
      const page = await rpc('inbox/list', { query:search.value, category:category.value,
        includeAcknowledged:archived.checked, after:append ? cursor : null });
      if (version !== generation || !dialog.isConnected) return;
      if (!append) rows.replaceChildren();
      cursor = page.next;
      for (const item of page.items) {
        const row = el('div', null, 'client-account-card');
        row.append(el('small', inboxLabels[item.category]), el('p', item.title),
          button('Öppna', () => call(() => openInboxTarget(item))));
        if (item.target.worktreeId) row.append(button('Granska diff', () => call(() => showDiff(item.target.worktreeId))));
        if (!item.actionable) row.append(button(item.acknowledged ? 'Markera oläst' : 'Kvittera', () => call(async () => {
          await rpc('inbox/ack', { key:item.key, enabled:!item.acknowledged });
          await load(); await loadInbox();
        })));
        rows.append(row);
      }
      if (!page.items.length && !append) rows.append(el('p', 'Inga poster matchar.'));
      more.hidden = !cursor;
    }
    const more = button('Visa fler', () => call(() => load(true)));
    search.onchange = category.onchange = archived.onchange = () => void call(() => load());
    dialog.refresh = () => load();
    dialog.append(head, search, category, label, rows, more); document.body.append(dialog);
    dialog.onclose = () => { dialog.remove(); inboxDialog = null; };
    dialog.showModal(); void call(() => load());
  }
  function showReleases(releaseId) {
    return openReleases({rpc,call,el,button,notice,releaseId:typeof releaseId==='string'?releaseId:null});
  }
  function showProjectFile(initialPath = '') {
    const fields = selectedFields(), dialog = el('dialog', null, 'client-dialog');
    const head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Visa lokal projektfil'), button('Stäng', () => dialog.close()));
    const inputPath = el('input'); inputPath.placeholder = 'Relativ sökväg i arbetskopian';
    if (typeof initialPath === 'string') inputPath.value = initialPath;
    const preview = el('pre'), artifactPreview=el('div',null,'client-artifact-preview');
    let artifactUrl=null;
    function clearArtifact() {
      artifactPreview.replaceChildren();
      if (artifactUrl) { URL.revokeObjectURL(artifactUrl); artifactUrl=null; }
    }
    const artifact=button('Visa bild eller PDF',()=>call(async()=>{
      clearArtifact();
      const path=inputPath.value, result=await rpc('file/artifact',{...fields,path});
      if (inputPath.value!==path || !dialog.isConnected) return;
      const mime=result.mime, encoded=String(result.dataUrl || '');
      if (!['image/png','image/jpeg','image/webp','application/pdf'].includes(mime) ||
          !encoded.startsWith('data:'+mime+';base64,') || encoded.length>2800000) throw Error('Ogiltigt filformat.');
      if (mime.startsWith('image/')) {
        const img=el('img'); img.src=encoded; img.alt=result.name || 'Projektbild'; artifactPreview.append(img);
      } else {
        const bytes=Uint8Array.from(atob(encoded.split(',')[1]),c=>c.charCodeAt(0));
        artifactUrl=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
        const link=el('a','Hämta PDF'); link.href=artifactUrl; link.download=result.name || 'dokument.pdf';
        artifactPreview.append(link);
      }
    }));
    const attach = button('Bifoga som text', () => call(async () => {
      if (!file || draftKey(selected) !== draftKey(fields)) return;
      if (files.length >= 4) throw Error('TOO_MANY_FILES');
      files.push(file); renderImages(); saveImages(); saveDraft(); dialog.close();
    }));
    let file = null; attach.disabled = true;
    const read = button('Visa fil', () => call(async () => {
      file = null; attach.disabled = true;
      const result = await rpc('file/read', { ...fields, path:inputPath.value });
      if (draftKey(selected) !== draftKey(fields)) return;
      file = result; preview.textContent = file.text; attach.disabled = false;
    }));
    inputPath.oninput = () => { file = null; attach.disabled = true; preview.textContent = ''; clearArtifact(); };
    dialog.append(head, el('p', 'Visa spårade textfiler, bilder eller PDF inom arbetskopian.'), inputPath, read, artifact, preview, artifactPreview, attach);
    document.body.append(dialog); dialog.onclose = () => {clearArtifact();dialog.remove();}; dialog.showModal();
  }
  async function showDiff(worktreeId) {
    const result = await rpc('worktree/diff', { worktreeId });
    const dialog = el('dialog', null, 'client-dialog client-review-dialog');
    const head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Granska arbetskopia'), button('Stäng', () => dialog.close()));
    dialog.append(head, el('p', 'Jämfört med ' + result.base));
    const status = el('details'); status.open = Boolean(result.status);
    status.append(el('summary', 'Ocommitterade ändringar'), el('pre', result.status || 'Ren arbetskopia'));
    dialog.append(status);
    if (result.commits?.length) {
      const commits = el('details'); commits.append(el('summary', 'Senaste commits'));
      for (const c of result.commits) commits.append(el('p', c.commit.slice(0, 10) + ' · ' + c.title));
      dialog.append(commits);
    }
    const files = el('div', null, 'client-review-files');
    const sections = String(result.diff || '').split(/(?=^diff --git )/m).filter(Boolean);
    sections.forEach((section, index) => {
      const lines = section.split('\n'), title = result.files?.[index] || lines[0];
      const details = el('details'); details.append(el('summary', title));
      let rendered = false;
      details.ontoggle = () => {
        if (!details.open || rendered) return;
        rendered = true;
        const patch = el('pre', null, 'client-patch');
        for (const line of lines.slice(0, 5000)) {
          const cls = line.startsWith('+') && !line.startsWith('+++') ? 'patch-add' :
            line.startsWith('-') && !line.startsWith('---') ? 'patch-remove' :
              line.startsWith('@@') ? 'patch-hunk' : '';
          patch.append(el('span', line + '\n', cls));
        }
        if (lines.length > 5000) patch.append(document.createTextNode('Visningen är avkortad.\n'));
        details.append(patch);
      };
      files.append(details);
    });
    if (!sections.length) files.append(el('p', 'Ingen spårad skillnad.'));
    dialog.append(files); document.body.append(dialog); dialog.onclose = () => dialog.remove(); dialog.showModal();
  }
  async function refresh() {
    overview = await rpc('overview');
    await Promise.all([loadInbox(), loadQueue()]);
    renderSide(); renderWaits(overview.pending || []); updateContext();
  }
  async function checkAccount(accountId) {
    const r = await rpc('account', { accountId });
    accountInfo.set(accountId, r);
    if (r.account) {
      const models = await rpc('models', { accountId }).catch(() => null);
      if (models) accountModels.set(accountId, models.data || []);
    } else accountModels.delete(accountId);
    return r;
  }
  function showAccounts() {
    if (accountDialog?.isConnected) { accountDialog.showModal(); return; }
    const dialog = el('dialog', null, 'client-dialog'); accountDialog = dialog;
    const head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Codex-konton'), button('Stäng', () => dialog.close()));
    const intro = el('p', 'Lägg till ett konto och logga in med ChatGPT. Codex kan sedan välja konto för nya arbeten.', 'client-muted');
    const rows = el('div', null, 'client-account-list');
    const form = el('form', null, 'client-account-form');
    const label = el('label', 'Namn på det nya kontot');
    const name = el('input'); name.placeholder = 'Till exempel Privat'; name.required = true;
    try { name.value = sessionStorage.getItem('codex-account-draft') || ''; } catch {}
    name.oninput = () => { try { sessionStorage.setItem('codex-account-draft', name.value); } catch {} };
    label.append(name);
    const add = el('button', 'Lägg till konto', 'button'); add.type = 'submit';
    form.append(label, add);
    form.onsubmit = e => {
      e.preventDefault(); const value = name.value.trim(); if (!value) return;
      add.disabled = true;
      void call(async () => {
        try {
          const a = await rpc('register', { name: value });
          if (name.value.trim() === value) { name.value = ''; try { sessionStorage.removeItem('codex-account-draft'); } catch {} }
          await checkAccount(a.id).catch(() => {});
          await refresh(); renderAccounts(); notice('Kontot är tillagt. Logga in för att använda det.');
        } finally { add.disabled = false; }
      });
    };
    const choiceLabel = el('label', 'Konto för nya arbeten'), choice = select('Konto för nya arbeten');
    choiceLabel.append(choice);
    choice.onchange = () => call(async () => {
      await rpc('preference', { accountId: choice.value || null }); await refresh(); notice('Kontovalet är sparat');
    });
    function quotaText(window, fallback) {
      if (!window || !Number.isFinite(window.usedPercent)) return null;
      const minutes = window.windowDurationMins;
      const label = minutes === 300 ? '5 timmar' : minutes === 10080 ? 'Vecka' : fallback;
      const left = Math.max(0, Math.min(100, 100 - window.usedPercent));
      const reset = window.resetsAt ? new Intl.DateTimeFormat('sv-SE', { dateStyle:'short', timeStyle:'short' }).format(new Date(window.resetsAt * 1000)) : null;
      return label + ': ' + left + ' % kvar' + (reset ? ' · återställs ' + reset : '');
    }
    async function startLogin(accountId) {
      const r = await rpc('login', { accountId });
      const url = safeLink(r.verificationUrl);
      if (!url || !url.startsWith('https://')) throw Error('LOGIN_URL_INVALID');
      loginInfo.set(accountId, { code:r.userCode, url }); renderAccounts();
    }
    function renderAccounts() {
      if (!dialog.isConnected) return;
      rows.replaceChildren();
      choice.replaceChildren(); option(choice, '', 'Automatiskt');
      for (const a of overview?.accounts || []) option(choice, a.id, a.name);
      choice.value = overview?.preferredAccount || '';
      for (const a of overview?.accounts || []) {
        const info = accountInfo.get(a.id);
        const row = el('article', null, 'client-account-card');
        const title = el('div', null, 'client-account-heading');
        title.append(el('strong', a.name), el('span', info?.account ? 'Inloggad' : info?.error ? 'Status kunde inte hämtas' : info ? 'Utloggad' : 'Kontrollerar…',
          'client-badge' + (info?.account ? ' online' : '')));
        row.append(title, button('Byt lokalt namn', () => call(async () => {
          const name = await promptDialog('Lokalt kontonamn', a.name);
          if (!name?.trim()) return;
          await rpc('rename-account', { accountId: a.id, name: name.trim() });
          await refresh(); renderAccounts();
        })));
        if (info?.account) {
          if (info.account.email) row.append(el('p', info.account.email, 'client-muted'));
          row.append(el('small', (a.running || 0) + ' pågående körningar'));
          const names = (accountModels.get(a.id) || []).filter(m => !m.hidden).map(m => m.displayName || m.model);
          if (names.length) row.append(el('p', 'Modeller · ' + names.join(', '), 'client-muted'));
          const limits = info.limits?.rateLimits;
          for (const line of [quotaText(limits?.primary, 'Första perioden'), quotaText(limits?.secondary, 'Andra perioden')])
            if (line) row.append(el('p', line, 'client-quota'));
          row.append(button('Återautentisera', () => call(async () => {
            if (!await confirmDialog('Logga ut denna profil och starta en ny inloggning? Pågående körningar måste vara avslutade.',{confirmLabel:'Återautentisera'})) return;
            await rpc('logout', { accountId:a.id });
            accountInfo.delete(a.id); await startLogin(a.id);
          })), button('Logga ut', () => call(async () => {
            if (!await confirmDialog('Logga ut? Konversationerna finns kvar och kan öppnas när du loggar in på samma konto igen.',{confirmLabel:'Logga ut'})) return;
            await rpc('logout', { accountId: a.id }); loginInfo.delete(a.id);
            await checkAccount(a.id); await refresh(); renderAccounts();
          })));
        } else if (loginInfo.has(a.id)) {
          const loginLink = el('a', 'Öppna inloggningssidan'); loginLink.href = loginInfo.get(a.id).url;
          loginLink.target = '_blank'; loginLink.rel = 'noopener noreferrer';
          row.append(loginLink, el('p', 'Öppna inloggningssidan och ange koden nedan.'),
            el('strong', loginInfo.get(a.id).code, 'client-login-code'),
            button('Kopiera kod', () => navigator.clipboard.writeText(loginInfo.get(a.id).code)),
            ...(location.hostname.endsWith('.ts.net') ? [] : [button('Öppna standardwebbläsaren', () => call(async () => {
              await rpc('open-login', { accountId: a.id }); notice('Inloggningen öppnas i standardwebbläsaren');
            }))]));
        } else if (info?.error) {
          row.append(button('Försök igen', () => call(async () => { await checkAccount(a.id); renderAccounts(); })));
        } else if (info) {
          row.append(button('Logga in', () => call(() => startLogin(a.id))));
        }
        rows.append(row);
      }
    }
    dialog.renderAccounts = renderAccounts;
    dialog.append(head, intro, rows, form, choiceLabel);
    document.body.append(dialog);
    const timer = setInterval(() => {
      void Promise.all((overview?.accounts || []).map(a => checkAccount(a.id)
        .catch(() => accountInfo.set(a.id, { error:true })))).then(renderAccounts);
    }, 60000);
    dialog.onclose = () => { clearInterval(timer); dialog.remove(); accountDialog = null; };
    dialog.showModal(); renderAccounts();
    void call(async () => {
      await Promise.all((overview?.accounts || []).map(a => checkAccount(a.id).catch(() => accountInfo.set(a.id, { error: true }))));
      renderAccounts();
    });
  }
  async function pinThread(t, enabled) {
    const key = threadKey(t);
    const result = await request('/api/operations/action', { type:'pin-thread', id:key, enabled });
    if (data()?.preferences) data().preferences.pinnedThreads = result.preferences.pinnedThreads;
    pinned = pinned.filter(x => x !== t.threadId && x !== key);
    try { localStorage.setItem('codex-client-pins', JSON.stringify(pinned)); } catch {}
    renderSide();
  }
  function renderSide() {
    if (!sideParts) {
      side.append(button('＋ Ny konversation', () => newThread()));
      const inbox = el('div', null, 'client-inbox');
      const nav = el('nav', null, 'project-navigation'); nav.setAttribute('aria-label', 'Projekt och konversationer');
      const tools = el('details', null, 'client-side-tools');
      tools.append(el('summary', 'Klientverktyg'), button('Arbetskö', () => { location.hash = 'queue'; }),
        button('Hantera konton', showAccounts), button('Snabbväxling · Ctrl+K', showPalette),
        button('Arbetsytans utseende', showWorkspaceSettings), button('DEV-releaser', showReleases),
        button('Notiser på den här enheten', () => openNotificationSettings({el,button,call,notice,getItems:()=>inboxPage?.items || []})));
      side.append(inbox, nav, tools);
      const navigation = mountProjectNavigation(nav, {
        create: id => newThread(true, id),
        open: t => {
          if (t.legacy) { void call(()=>openLegacy(t)); return; }
          void call(() => openThread(t));
        },
        pinProject: p => call(async () => {
          const result = await request('/api/operations/action', { type:'pin-project', id:p.id, enabled:!p.pinned });
          p.pinned = result.preferences.pinnedProjects.includes(p.id); renderSide();
        }),
        hideProject: p => call(async () => {
          const result = await request('/api/operations/action', { type:'hide-project', id:p.id, enabled:!p.hidden });
          p.hidden = result.preferences.hiddenProjects.includes(p.id); renderSide();
        }),
        pinThread: (t, enabled) => call(() => pinThread(t, enabled)),
        rename: t => call(async () => {
          const name = await promptDialog('Konversationens titel', t.title || '');
          if (!name?.trim()) return;
          await rpc('rename', { accountId:t.accountId, threadId:t.threadId, name:name.trim() }); await refresh();
        }),
        archive: t => call(async () => {
          if (!await confirmDialog('Arkivera konversationen?',{confirmLabel:'Arkivera'})) return;
          await rpc('archive', { accountId:t.accountId, threadId:t.threadId });
          if (selected && threadKey(selected) === threadKey(t)) {
            selected = null; composer.hidden = true; toolbar.replaceChildren(); history.replaceChildren(); waits.replaceChildren();
          }
          await refresh();
        })
      });
      sideParts = { inbox, navigation };
    }
    const { inbox, navigation } = sideParts;
    inbox.replaceChildren();
    const inboxButton = button('Inkorg · ' + (inboxPage?.unread || 0), showInbox);
    inboxButton.setAttribute('aria-label', 'Visa inkorg, ' + (inboxPage?.unread || 0) + ' uppmärksamhetsbehov');
    inbox.append(inboxButton);
    if (inboxPage?.items?.length) {
      const preview = el('details', null, 'client-inbox-preview');
      preview.append(el('summary', 'Senaste behov'));
      for (const item of inboxPage.items.slice(0, 3))
        preview.append(button(inboxLabels[item.category] + ' · ' + item.title, () => call(() => openInboxTarget(item))));
      inbox.append(preview);
    }
    navigation.update({ projects:data()?.projects || [], threads:workspaceThreads(overview?.threads || [], data()?.threads || []),
      pinned:[...pinned, ...(data()?.preferences?.pinnedThreads || [])],
      selectedKey:selected ? threadKey(selected) : legacySelection ? threadKey({...legacySelection,legacy:true}) : '', overview });
    accountDialog?.renderAccounts?.();
  }
  function applyWorkspacePreferences() {
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('codex-workspace-prefs') || '{}'); } catch {}
    const size = ['small','normal','large'].includes(prefs.size) ? prefs.size : 'normal';
    document.body.dataset.workspaceText = size;
    document.body.classList.toggle('workspace-compact', prefs.compact === true);
    return { size, compact:prefs.compact === true };
  }
  applyWorkspacePreferences();
  function showWorkspaceSettings() {
    const dialog = el('dialog', null, 'client-dialog'), head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Arbetsytans utseende'), button('Stäng', () => dialog.close()));
    const prefs = applyWorkspacePreferences(), size = select('Textstorlek');
    for (const [value, label] of [['small','Liten'],['normal','Normal'],['large','Stor']]) option(size, value, label);
    size.value = prefs.size;
    const compact = el('input'); compact.type = 'checkbox'; compact.checked = prefs.compact;
    const sizeLabel = el('label', 'Textstorlek'), compactLabel = el('label', 'Kompakt visning');
    sizeLabel.append(size); compactLabel.append(compact);
    const save = () => {
      try { localStorage.setItem('codex-workspace-prefs', JSON.stringify({size:size.value,compact:compact.checked})); }
      catch { notice('Inställningarna kunde inte sparas.', true); return; }
      applyWorkspacePreferences();
    };
    size.onchange = compact.onchange = save;
    dialog.append(head, sizeLabel, compactLabel, el('p', 'Valen sparas på den här enheten.'));
    document.body.append(dialog); dialog.onclose = () => dialog.remove(); dialog.showModal();
  }
  function showPalette() {
    if (document.querySelector('.client-palette[open]')) return;
    const dialog = el('dialog', null, 'client-dialog client-palette'), search = el('input');
    search.type = 'search'; search.placeholder = 'Sök konversation eller kommando…';
    search.setAttribute('aria-label', 'Sök konversation eller kommando');
    const list = el('div', null, 'client-palette-list');
    const commands = [
      ['Ny konversation', () => newThread()], ['Visa inkorg', showInbox], ['Hantera konton', showAccounts],
      ['Arbetsytans utseende', showWorkspaceSettings], ['DEV-releaser', showReleases]
    ];
    function draw() {
      const q = search.value.trim().toLocaleLowerCase('sv-SE');
      const matches = commands.map(([title, run]) => ({title, run, kind:'Kommando'}));
      const projects = new Map((data()?.projects || []).map(p => [p.id, p.name]));
      for (const t of workspaceThreads(overview?.threads || [], data()?.threads || [])) if (!t.archived) {
        const project = projects.get(t.projectId) || '';
        matches.push({title:t.title || t.threadId, kind:(project || 'Konversation') + (t.legacy ? ' · Äldre' : ''),
          run:() => t.legacy ? call(()=>openLegacy(t)) :
            call(() => openThread(t))});
      }
      list.replaceChildren();
      for (const item of matches.filter(m => (m.title + ' ' + m.kind).toLocaleLowerCase('sv-SE').includes(q)).slice(0, 60)) {
        const row = button(item.title, () => { dialog.close(); item.run(); });
        row.append(el('small', item.kind)); list.append(row);
      }
      if (!list.childElementCount) list.append(el('p', 'Inga träffar.'));
    }
    search.oninput = draw;
    dialog.onkeydown = e => {
      const rows = [...list.querySelectorAll('button')], index = rows.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); if (!rows.length) return;
        rows[(index + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus();
      } else if (e.key === 'Enter' && document.activeElement === search) {
        e.preventDefault(); rows[0]?.click();
      }
    };
    dialog.append(search, list, button('Stäng', () => dialog.close()));
    document.body.append(dialog); dialog.onclose = () => dialog.remove(); draw(); dialog.showModal(); search.focus();
  }
  const onShortcut = e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !e.isComposing &&
        !document.querySelector('dialog[open]')) { e.preventDefault(); showPalette(); }
  };
  document.addEventListener('keydown', onShortcut);
  function showHandoff() {
    if (!selected) return;
    const source = selectedFields(), meta = overview?.threads.find(t => t.threadId === source.threadId);
    const dialog = el('dialog', null, 'client-dialog'), head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Förbered överlämning'), button('Stäng', () => dialog.close()));
    const title = el('input'); title.value = meta?.title || 'Överlämning'; title.maxLength = 160;
    const summary = el('textarea'); summary.rows = 10; summary.maxLength = 20000;
    const loading=el('small','Hämtar verifierad trådkontext…','client-muted');
    summary.disabled=true;
    void call(async()=>{
      try {
        const context=await rpc('handoff/context',source);
        title.value=context.title || title.value; summary.value=context.summary || '';
        loading.textContent=context.truncated?'Äldre delar av historiken är utelämnade.':'Granska sammanfattningen före du sparar.';
      } catch {
        const recent=[...items.values()].filter(i=>['userMessage','agentMessage'].includes(i.type)).slice(-8);
        summary.value=recent.map(i=>(i.type==='userMessage'?'Användare':'Codex')+': '+
          (i.text || (i.content||[]).filter(p=>p.type==='text').map(p=>p.text).join(' '))).join('\n\n').slice(-12000);
        loading.textContent='Verifierad historik kunde inte hämtas. Visar endast lokalt laddad kontext.';
      } finally {summary.disabled=false;save.disabled=false;}
    });
    const save = button('Spara överlämning', () => call(async () => {
      const result = await rpc('handoff/create', { ...source, title:title.value, summary:summary.value });
      dialog.close(); notice('Överlämningen är sparad.'); newThread(true, result.projectId, result);
    }));
    save.disabled=true;
    const titleLabel = el('label', 'Titel'), summaryLabel = el('label', 'Granska sammanfattningen');
    titleLabel.append(title); summaryLabel.append(summary);
    dialog.append(head, el('p', 'Redigera innehållet innan det sparas. En ny konversation skapas först när du skickar ett meddelande.'),
      titleLabel, loading, summaryLabel, save);
    document.body.append(dialog); dialog.onclose = () => dialog.remove(); dialog.showModal();
  }
  function legacyHandoff(t, cwd, messages) {
    const dialog=el('dialog',null,'client-dialog'), head=el('div',null,'client-dialog-head');
    head.append(el('h2','Förbered överlämning'),button('Stäng',()=>dialog.close()));
    const summary=el('textarea'); summary.rows=10; summary.maxLength=20000;
    summary.setAttribute('aria-label','Granska sammanfattningen');
    summary.value='Källa: '+(t.title || t.threadId)+'\nTråd-ID: '+t.threadId+'\nDesktop-instans: '+t.instanceId+
      '\nUrsprungligt konto: ej verifierat'+(cwd?'\nArbetskatalog: '+cwd:'')+'\n\nBeskriv mål, genomfört arbete och nästa steg här.';
    const excerpts=el('details',null,'client-legacy-excerpts'); excerpts.append(el('summary','Välj utdrag ur laddad historik'));
    const choices=[];
    for (const msg of messages.slice(-50)) {
      const label=el('label'), check=el('input'); check.type='checkbox';
      label.append(check,document.createTextNode((msg.role||'Aktivitet')+' · '+String(msg.text||'').slice(0,100)));
      excerpts.append(label); choices.push([check,msg]);
    }
    excerpts.append(button('Lägg till valda utdrag',()=>{
      const text=choices.filter(([check])=>check.checked).map(([,msg])=>(msg.role||'Aktivitet')+': '+String(msg.text||'').slice(0,4000)).join('\n\n');
      if (!text) return;
      if (summary.value.length+text.length+2>20000) {notice('Utdragen ryms inte i sammanfattningen.',true);return;}
      summary.value+='\n\n'+text; choices.forEach(([check])=>{check.checked=false;});
    }));
    dialog.append(head,el('p','Granska sammanfattningen före en ny konversation. Ursprungligt konto är okänt.'),excerpts,summary,
      button('Använd sammanfattning',()=>{
        if (!summary.value.trim()) return;
        dialog.close(); newThread(true,t.projectId || '',{summary:summary.value});
      }));
    document.body.append(dialog); dialog.onclose=()=>dialog.remove(); dialog.showModal();
  }
  async function openLegacy(t, navigate=true) {
    activityIndicator.hidden=true;
    if (!isCurrent()) return;
    if (navigate) window.history.pushState(null,'','#client?'+new URLSearchParams({legacy:t.threadId,instance:t.instanceId}));
    document.dispatchEvent(new Event('codex-navigation-selected'));
    saveDraft(); sync.unbind(); syncScope=null;
    const version=++selectionVersion;
    ++queueLoading; ++searchGeneration; clearTimeout(searchTimer);
    selected=null; opening=false; active=false; legacySelection=t; composer.hidden=true; searchPanel.hidden=true;
    waits.replaceChildren(); requestNodes.clear(); history.replaceChildren();
    const inventory=(data()?.threads || []).find(x=>x.id===t.threadId && x.instanceId===t.instanceId);
    t={...t,title:t.title || inventory?.title,projectId:t.projectId || inventory?.project?.id};
    legacySelection=t;
    const context=el('div',null,'client-context');
    context.append(el('strong',t.title || 'Äldre konversation'),el('small','Skrivskyddad historik · Ursprungligt konto ej verifierat'));
    const actions=el('details',null,'client-thread-actions'); actions.append(el('summary','Fortsätt'));
    const account=select('Kontoprofil att kontrollera'); option(account,'','Välj kontoprofil');
    for (const a of overview?.accounts || []) option(account,a.id,a.name);
    const feedback=el('small','Välj en autentiserad profil för att kontrollera åtkomst.');
    const check=button('Kontrollera konto',()=>call(async()=>{
      const accountId=account.value; if (!accountId) return;
      check.disabled=true; adopt.disabled=true; feedback.textContent='Kontrollerar…';
      try {
        const r=await rpc('legacy/check',{instanceId:t.instanceId,threadId:t.threadId,accountId});
        if (version!==selectionVersion || account.value!==accountId) return;
        adopt.disabled=!r.available;
        feedback.textContent=r.available?'Tråden finns i den valda profilen.':'Tråden kunde inte verifieras i den valda profilen.';
      } finally {check.disabled=false;}
    }));
    const adopt=button('Öppna med verifierat konto',()=>call(async()=>{
      if (!account.value || adopt.disabled) return;
      adopt.disabled=true;
      const r=await rpc('legacy/adopt',{instanceId:t.instanceId,threadId:t.threadId,accountId:account.value});
      await refresh(); await openThread(r);
    })); adopt.disabled=true;
    account.onchange=()=>{adopt.disabled=true;feedback.textContent='Kontrollera den valda profilen.';};
    let cwd='';
    const messages=[];
    actions.append(account,check,feedback,adopt,button('Förbered ny tråd',()=>legacyHandoff(t,cwd,messages)));
    toolbar.replaceChildren(context,actions); renderSide();
    const loading=el('p','Hämtar historik…','client-muted'); history.append(loading);
    async function page(cursor=null) {
      const result=await rpc('legacy/read',{instanceId:t.instanceId,threadId:t.threadId,limit:30,...(cursor?{cursor}:{})});
      if (version!==selectionVersion) return;
      cwd=result.cwd || cwd;
      if (cursor) messages.unshift(...(result.items || [])); else messages.push(...(result.items || []));
      const oldHeight=history.scrollHeight, top=history.scrollTop;
      loading.remove();
      const more=el('div',null,'client-legacy-more');
      if (result.nextCursor) more.append(button('Hämta äldre meddelanden',()=>call(async()=>{
        await page(result.nextCursor); more.remove();
      })));
      const fragment=document.createDocumentFragment(); fragment.append(more);
      for (const msg of result.items || []) {
        const box=el('article',null,'client-item '+(msg.role==='user'?'client-user-message':'client-agent-message'));
        box.append(el('strong',msg.role==='user'?'Du':msg.role==='assistant'?'Codex':msg.role || 'Aktivitet'),
          markdown(msg.text)); fragment.append(box);
      }
      if (cursor) {
        const anchor=history.firstChild?.classList.contains('client-legacy-more')?history.firstChild.nextSibling:history.firstChild;
        history.insertBefore(fragment,anchor);
        history.scrollTop=history.scrollHeight-oldHeight+top;
      } else {
        history.replaceChildren(fragment);
        if (!(result.items || []).length) history.append(el('p','Ingen läsbar historik hittades.','client-muted'));
        history.scrollTop=history.scrollHeight;
      }
    }
    try {await page();}
    catch (e) {
      if (version===selectionVersion) history.replaceChildren(el('p','Historiken kunde inte hämtas.','client-muted'),
        button('Försök igen',()=>call(()=>page())));
      throw e;
    }
  }
  function newThread(navigate = true, projectId = '', handoff = null) {
    activityIndicator.hidden=true;
    if (!isCurrent()) return;
    if (navigate) {
      setRoute(null);
      if (projectId) window.history.replaceState(null, '', '#client?' + new URLSearchParams({ new:'1', project:projectId }));
    }
    document.dispatchEvent(new Event('codex-navigation-selected'));
    saveDraft(); sync.unbind(); syncScope=null;
    toolbar.replaceChildren(); history.replaceChildren(); waits.replaceChildren(); requestNodes.clear();
    ++selectionVersion; ++queueLoading; queueView = null; editingQueueId = null;
    opening = false; selected = null; legacySelection=null; active = false; historyCursor = null; items.clear(); renderedItems.clear(); searchPanel.hidden = true; composer.hidden = true;
    const form = el('form', null, 'client-new');
    const heading = el('h2', 'Vad vill du arbeta med?');
    const prompt = el('textarea'); prompt.rows = 3; prompt.placeholder = 'Skriv ett meddelande till Codex…';
    prompt.setAttribute('aria-label', 'Meddelande till Codex');
    const grow = () => { prompt.style.height = 'auto'; prompt.style.height = Math.min(prompt.scrollHeight, 280) + 'px'; };
    let newScope=null, newLoad=0;
    let legacyHandoff = null;
    if (new URLSearchParams(location.hash.split('?')[1] || '').get('handoff') === 'legacy') {
      try {
        legacyHandoff = JSON.parse(localStorage.getItem('codex-legacy-handoff') || 'null');
      } catch {}
    }
    let pendingHandoff=handoff || legacyHandoff;
    const attachments = { images:[], files:[] }, previews = el('div', null, 'client-previews');
    const newValue=()=>({text:prompt.value,images:[...attachments.images],files:[...attachments.files]});
    const localKey=scope=>'new:'+(scope.projectId || '');
    function saveNew() {
      if (!newScope) return;
      const key=localKey(newScope), value=newValue();
      try { localStorage.setItem('codex-draft-text:'+key,value.text); } catch {}
      imageDrafts.set(key,{images:value.images,files:value.files});
      void imageStore('readwrite',key,{images:value.images,files:value.files}).catch(()=>{});
      if (syncScope===newScope) sync.update(value);
    }
    prompt.oninput = () => { grow(); saveNew(); };
    async function bindNew() {
      saveNew(); sync.unbind(); syncScope=null;
      const generation=++newLoad;
      const scope=project.value ? {projectId:project.value} : {};
      newScope=scope;
      const key=localKey(scope);
      try { prompt.value=localStorage.getItem('codex-draft-text:'+key) || ''; } catch { prompt.value=''; }
      attachments.images=[]; attachments.files=[]; drawAttachments(); grow();
      const saved=imageDrafts.get(key) || await imageStore('readonly',key).catch(()=>null);
      if (generation!==newLoad || !form.isConnected) return;
      if (!imageDrafts.has(key) && saved) {
        attachments.images=[...(saved.images||[])]; attachments.files=[...(saved.files||[])]; drawAttachments();
      }
      if (pendingHandoff) {
        const incoming=pendingHandoff; pendingHandoff=null;
        if (!prompt.value || await confirmDialog('Ersätt det lokala utkastet med överlämningen?',{confirmLabel:'Ersätt'})) {
          prompt.value=incoming.summary || ''; grow(); saveNew();
        }
      }
      syncScope=scope;
      newBar.insertBefore(syncIndicator,newBar.lastChild);
      // Move the status into this form while composing a new conversation.
      form.append(syncNotice);
      sync.bind(scope,newValue(),value=>{
        if (newScope!==scope || !form.isConnected) return;
        prompt.value=value.text; attachments.images=value.images; attachments.files=value.files;
        grow(); drawAttachments(); saveNew();
      });
    }
    const attachInput = el('input'); attachInput.type = 'file'; attachInput.multiple = true;
    attachInput.accept = imageInput.accept; attachInput.setAttribute('aria-label', 'Bifoga bilder eller textfiler');
    const attach = el('label', null, 'client-attach'); attach.append(glyph('attach'),el('span','Bifoga'),attachInput);
    function drawAttachments() {
      previews.replaceChildren();
      for (const [kind, list] of Object.entries(attachments)) list.forEach((value, index) => {
        const row = el('span');
        if (kind === 'images') { const img = el('img'); img.src = value; img.alt = 'Bifogad bild'; row.append(img); }
        else row.append(el('small', value.name));
        row.append(button('Ta bort', () => { list.splice(index, 1); drawAttachments(); saveNew(); })); previews.append(row);
      });
    }
    async function addAttachments(incoming) {
      const next = await readAttachments(incoming);
      if (attachments.images.length + next.images.length > 4 || attachments.files.length + next.files.length > 4)
        throw Error('För många bilagor');
      attachments.images.push(...next.images); attachments.files.push(...next.files); drawAttachments(); saveNew();
    }
    attachInput.onchange = () => { const chosen = [...attachInput.files]; attachInput.value = ''; void call(() => addAttachments(chosen)); };
    form.addEventListener('paste', e => {
      if (e.clipboardData?.files.length) { e.preventDefault(); const chosen = [...e.clipboardData.files]; void call(() => addAttachments(chosen)); }
    });
    form.addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
    form.addEventListener('drop', e => {
      if (e.dataTransfer?.files.length) { e.preventDefault(); const chosen = [...e.dataTransfer.files]; void call(() => addAttachments(chosen)); }
    });
    const project = select('Projekt'); option(project, '', 'Välj projekt');
    for (const p of data()?.projects || []) option(project, p.id, p.name);
    const account = select('Konto'); option(account, '', 'Välj konto');
    for (const a of overview?.accounts || []) option(account, a.id, a.name);
    const labeled = (name, field) => { const label = el('label', name); label.append(field); return label; };
    const write = el('input'); write.type = 'checkbox';
    const writeLabel = el('label', null, 'client-check');
    writeLabel.append(write, document.createTextNode('Tillåt filändringar'));
    const tree = select('Arbetskopia'); option(tree, '', 'Skapa en ny vid start');
    const treeLabel = labeled('Arbetskopia', tree);
    const base = select('Basgren'), baseLabel = labeled('Basgren för ny arbetskopia', base);
    const task = select('Utvecklingsuppgift'), taskLabel = labeled('Koppla till uppgift', task);
    const advanced = el('details', null, 'client-new-options');
    advanced.append(el('summary', 'Arbetskopia och behörigheter'), writeLabel, treeLabel, baseLabel, taskLabel);
    const options = el('details', null, 'client-new-options'), optionSummary = el('summary', 'Modell och arbetsläge');
    const updateOptions = () => {
      const current = models.find(m => m.model === model.value) || models.find(m => m.isDefault && !m.hidden);
      optionSummary.textContent = [current?.displayName || current?.model || 'Standardmodell',
        ({max:'Max',xhigh:'Extra High',high:'Hög',medium:'Medel',low:'Låg'})[effort.value] || effort.value || 'Standardnivå', mode.value === 'plan' ? 'Planering' : 'Standard'].join(' · ');
    };
    options.append(optionSummary, labeled('Modell', model), labeled('Resonemang', effort), labeled('Arbetsläge', mode));
    options.addEventListener('change', updateOptions);
    const controls = el('div', null, 'client-new-controls');
    controls.append(labeled('Projekt', project), labeled('Konto', account));
    const handoffPanel = el('details', null, 'client-new-options');
    handoffPanel.append(el('summary', 'Sparade överlämningar'));
    let handoffLoaded = false;
    handoffPanel.ontoggle = () => {
      if (!handoffPanel.open || handoffLoaded) return;
      handoffLoaded = true;
      void call(async () => {
        const list = await rpc('handoff/list'), choice = select('Överlämning');
        option(choice, '', 'Välj överlämning');
        for (const h of list) option(choice, h.id, h.title);
        const load = button('Granska och använd', () => call(async () => {
          if (!choice.value) return;
          const h = await rpc('handoff/read', { id:choice.value });
          if (prompt.value && !await confirmDialog('Ersätt det aktuella utkastet med överlämningen?',{confirmLabel:'Ersätt'})) return;
          if (has(project, h.projectId) && project.value!==h.projectId) {
            project.value = h.projectId; await bindNew(); await applyDefaults();
          }
          prompt.value = h.summary; prompt.oninput();
          handoffPanel.open = false; prompt.focus();
        }));
        const remove = button('Ta bort', () => call(async () => {
          if (!choice.value || !await confirmDialog('Ta bort den sparade överlämningen?',{confirmLabel:'Ta bort'})) return;
          await rpc('handoff/delete', { id:choice.value }); choice.selectedOptions[0].remove();
        }));
        handoffPanel.append(choice, load, remove);
      });
    };
    const context = el('small', '', 'client-muted');
    const submit = el('button', 'Starta och skicka', 'button client-send'); submit.type = 'submit'; submit.prepend(glyph('send'));
    const footer = el('div', null, 'client-new-footer');
    const defaults = el('details', null, 'client-new-options');
    defaults.append(el('summary', 'Standardval'));
    const readDefaults = key => { try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch { return {}; } };
    const globalKey = 'codex-new-defaults', projectKey = () => globalKey + ':' + project.value;
    const has = (field, value) => [...field.options].some(o => o.value === value);
    let loadVersion = 0, preparedTreeId = null, submitted = false;
    function contextUpdate() {
      const accountName = account.selectedOptions[0]?.textContent || 'Inget konto';
      const treeName = !write.checked ? 'Skrivskyddad' : tree.value ? tree.selectedOptions[0]?.textContent :
        'Ny arbetskopia · ' + (base.value || data()?.projects.find(p => p.id === project.value)?.developmentBranch || 'HEAD');
      context.textContent = [account.value ? accountName : 'Välj konto', treeName].join(' · ');
      treeLabel.hidden = taskLabel.hidden = !write.checked;
      baseLabel.hidden = !write.checked || !!tree.value;
    }
    function trees() {
      preparedTreeId = null;
      tree.replaceChildren(); option(tree, '', 'Skapa en ny vid start');
      base.replaceChildren(); option(base, '', 'Projektets utvecklingsgren');
      task.replaceChildren(); option(task, '', 'Ingen befintlig uppgift');
      for (const w of (data()?.worktrees || []).filter(w => w.projectId === project.value)) {
        if (w.branch) option(base, w.branch, w.branch);
        if (!w.protected) option(tree, w.id, w.branch || w.path);
      }
      for (const t of (data()?.tasks || []).filter(t => t.projectId === project.value)) option(task, t.id, t.title);
      contextUpdate();
    }
    async function applyDefaults() {
      const global = readDefaults(globalKey), local = project.value ? readDefaults(projectKey()) : {};
      const version = ++loadVersion, projectId=project.value;
      const shared=await sharedPreferences(projectId);
      if (version!==loadVersion || project.value!==projectId) return;
      const prefs = { ...global, ...local, ...shared };
      account.value = has(account, prefs.account) && prefs.account ? prefs.account : accountChoice() || overview?.accounts[0]?.id || '';
      write.checked = prefs.writable === true;
      trees();
      if (has(base, prefs.base)) base.value = prefs.base;
      contextUpdate();
      await loadModels(account.value);
      if (version !== loadVersion) return;
      if (has(model, prefs.model)) model.value = prefs.model;
      setEfforts();
      if (has(effort, prefs.effort)) effort.value = prefs.effort;
      if (has(mode, prefs.mode)) mode.value = prefs.mode;
      updateOptions();
    }
    function saveDefaults(key) {
      try {
        localStorage.setItem(key, JSON.stringify({ account:account.value, model:model.value,
          effort:effort.value, mode:mode.value, writable:write.checked, base:base.value, ...(key === globalKey ? { project:project.value } : {}) }));
        void call(()=>saveSharedPreferences(key===globalKey?null:project.value,{
          model:model.value || null,effort:effort.value || null,mode:mode.value || null
        }));
      } catch { notice('Standardvalen kunde inte sparas.', true); }
    }
    defaults.append(button('Spara globalt', () => saveDefaults(globalKey)),
      button('Spara för projektet', () => { if (project.value) saveDefaults(projectKey()); }));
    const savedProject = readDefaults(globalKey).project;
    project.value = has(project, projectId) && projectId ? projectId :
      has(project, savedProject) ? savedProject : (data()?.projects?.length === 1 ? data().projects[0].id : '');
    project.onchange = () => { void bindNew(); void call(applyDefaults); };
    account.onchange = () => { ++loadVersion; void call(async () => { await loadModels(account.value); updateOptions(); }); contextUpdate(); };
    write.onchange = tree.onchange = base.onchange = contextUpdate;
    tree.onchange = () => { preparedTreeId = null; contextUpdate(); };
    base.onchange = () => { preparedTreeId = null; contextUpdate(); };
    const startId = crypto.randomUUID();
    form.onsubmit = e => {
      e.preventDefault(); if (submitted) return;
      const value = prompt.value.trim();
      if (!project.value || !account.value || !value) { notice('Välj projekt och konto samt skriv ett meddelande.', true); return; }
      const submittedScope=project.value ? {projectId:project.value} : {}, submittedDraft=newValue();
      submitted = true; submit.disabled = true;
      void call(async () => {
        let started;
        try {
          let treeId = write.checked ? tree.value || null : null;
          if (write.checked && !treeId) {
            preparedTreeId ||= (await rpc('worktree', { projectId:project.value, baseBranch:base.value || null })).id;
            treeId = preparedTreeId;
          } else if (treeId) {
            const chosen = (data()?.worktrees || []).find(t => t.id === treeId);
            if (chosen && !chosen.registered) treeId = (await rpc('register-tree', { projectId:project.value, path:chosen.path })).id;
          }
          if (!modelsReady) throw Error('MODEL_INFO_UNAVAILABLE');
          if (!modelsReady) throw Error('MODEL_INFO_UNAVAILABLE');
          const modelChoice = model.value || null, effortChoice = effort.value || null, modeChoice = mode.value || 'default';
          started = await rpc('start', { projectId:project.value, worktreeId:treeId, writable:write.checked,
            taskId:write.checked ? task.value || null : null, title:value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 100),
            accountId:account.value, model:modelChoice, effort:effortChoice, mode:modeChoice, requestId:startId });
          const fields = { accountId:started.accountId, threadId:started.thread.id };
          await refresh(); await openThread(fields);
          if ([...model.options].some(o => o.value === modelChoice)) model.value = modelChoice || '';
          setEfforts(); if (effortChoice) effort.value = effortChoice; mode.value = modeChoice; saveSettings();
          if (draftKey(selected) === draftKey(fields)) { input.value = value; saveDraft(); }
          await rpc('send', { ...fields, text:value, images:attachments.images, files:attachments.files, model:modelChoice, effort:effortChoice, mode:modeChoice, requestId:crypto.randomUUID() });
          if (draftKey(selected) === draftKey(fields) && input.value === value) { input.value = ''; saveDraft(); }
          try {
            sync.clear(submittedScope,submittedDraft);
            if (localStorage.getItem('codex-draft-text:'+localKey(submittedScope))===submittedDraft.text) {
              localStorage.removeItem('codex-draft-text:'+localKey(submittedScope));
              imageDrafts.delete(localKey(submittedScope));
              void imageStore('readwrite',localKey(submittedScope),{images:[],files:[]}).catch(()=>{});
            }
            if (legacyHandoff && localStorage.getItem('codex-legacy-handoff') &&
                JSON.parse(localStorage.getItem('codex-legacy-handoff')).source === legacyHandoff.source)
              localStorage.removeItem('codex-legacy-handoff');
          } catch {}
          await refresh().catch(() => {});
        } catch (error) {
          if (started) notice(friendly(error) + ' Kontrollera konversationen före nytt försök.', true);
          throw error;
        } finally { submitted = false; submit.disabled = false; }
      });
    };
    prompt.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
    });
    footer.append(defaults);
    const newSurface=el('div',null,'client-new-surface'), newBar=el('div',null,'client-new-bar');
    newBar.append(attach,options,el('span',null,'client-control-spacer'),submit);
    newSurface.append(prompt,previews,controls,newBar);
    form.append(heading,newSurface,context,advanced,handoffPanel,footer);
    toolbar.append(form); renderSide(); void bindNew(); void call(applyDefaults); grow(); prompt.focus();
  }
  function putItem(item) {
    if (!item?.id) return;
    const old = items.get(item.id);
    items.set(item.id, { ...old, ...item });
  }
  async function openThread(t, navigate = true) {
    if (!isCurrent()) return;
    if (navigate) setRoute(t);
    document.dispatchEvent(new Event('codex-navigation-selected'));
    saveDraft();
    modelField.append(model); effortField.append(effort); modeField.append(mode);
    const version = ++selectionVersion;
    queueView = null; editingQueueId = null; ++queueLoading;
    activityIndicator.hidden=true; legacySelection=null; selected = t; visibleItems = historyPageSize; restoreDraft(t, version);
    try { localStorage.setItem('codex-client-selected', JSON.stringify({ accountId: t.accountId, threadId: t.threadId })); } catch {}
    items = new Map(); historyCursor = null; renderedItems.clear(); messageCursors.clear(); searchPanel.hidden = true; searchInput.value = ''; composer.hidden = true; opening = true;
    toolbar.replaceChildren(el('p', 'Öppnar konversation…', 'client-muted'));
    history.replaceChildren(); waits.replaceChildren(); requestNodes.clear();
    let r, snapshot;
    try {
      r = await readItems({ accountId: t.accountId, threadId: t.threadId });
      if (version !== selectionVersion) return;
      historyCursor = r.nextCursor || null;
      for (const turn of r.thread?.turns || []) for (const item of turn.items || []) putItem(item);
      snapshot = await rpc('overview', { accountId: t.accountId, threadId: t.threadId });
    } catch (error) {
      if (version === selectionVersion) {
        opening = false;
        toolbar.replaceChildren(el('p', 'Konversationen kunde inte öppnas.'), button('Försök igen', () => call(() => openThread(t, false))));
      }
      throw error;
    }
    if (version !== selectionVersion) return;
    // The live cache can extend further back than the first saved page.
    // Do not append those older events after the latest answer.
    const live = snapshot.live?.[t.threadId] || [];
    const overlap = live.findIndex(item => items.has(item.id));
    for (const item of live.slice(Math.max(0, overlap))) putItem(item);
    threadFloor = snapshot.sequence; opening = false;
    await rpc('mark-read', { accountId: t.accountId, threadId: t.threadId });
    await Promise.all([loadQueue(), loadInbox()]);
    if (version!==selectionVersion || !isCurrent()) return;
    const recorded = overview?.threads.find(x => x.threadId === t.threadId);
    if (recorded) recorded.readAt = Date.now();
    active = Boolean(overview?.turns?.[t.threadId]);
    const meta = overview?.threads.find(x => x.threadId === t.threadId) || t;
    const projectName = data()?.projects.find(p => p.id === meta.projectId)?.name || meta.projectId || '';
    const tree = data()?.worktrees.find(w => w.id === meta.worktreeId);
    const accountName = overview?.accounts.find(a => a.id === t.accountId)?.name || '';
    const context = el('div', null, 'client-context');
    context.append(el('strong', r.thread?.name || t.title || 'Konversation'),
      el('small', [projectName, tree?.branch || (meta.writable ? 'Separat arbetskopia' : 'Skrivskyddad'),
        accountName].filter(Boolean).join(' · ')));
    const runStatus = el('small'); runStatus.dataset.runStatus = ''; context.append(runStatus);
    const appliedSettings=el('small'); appliedSettings.dataset.appliedSettings=''; context.append(appliedSettings);
    const recoverButton = button('Återanslut', () => call(async () => {
      await rpc('resume', selectedFields()); await openThread(t);
    }));
    recoverButton.dataset.recover = '';
    const compactButton = button('Komprimera kontext', () => call(async () => {
      if (!await confirmDialog('Komprimera konversationens kontext? Det kan använda modellkvot.',{confirmLabel:'Komprimera'})) return;
      await rpc('compact', { ...selectedFields(), requestId: crypto.randomUUID() });
      await refresh();
    }));
    compactButton.dataset.compact = '';
    const actions = el('details', null, 'client-thread-actions');
    actions.append(el('summary', 'Åtgärder'),
      button('Fäst / lossa', () => call(() => pinThread(t,
        ![...pinned, ...(data()?.preferences?.pinnedThreads || [])].some(x => x === t.threadId || x === threadKey(t))))),
      recoverButton,
      compactButton,
      button('Visa lokal fil', showProjectFile),
      button('Förbered överlämning', showHandoff),
      ...(meta.worktreeId ? [button('Granska diff', () => call(() => showDiff(meta.worktreeId)))] : []),
      button('Markera oläst', () => call(async () => {
        await rpc('mark-read', { ...selectedFields(), read:false }); await refresh();
      })),
      button('Förgrena', () => call(async () => {
        const f = await rpc('fork', selectedFields()); await refresh();
        await openThread({ threadId: f.thread.id, accountId: t.accountId });
      })),
      button('Byt namn', () => call(async () => {
        const name = await promptDialog('Trådtitel', r.thread?.name || '');
        if (name) { await rpc('rename', { ...selectedFields(), name }); await refresh(); toolbar.firstChild.querySelector('strong').textContent = name; }
      })),
      button('Arkivera', () => call(async () => {
        if (!await confirmDialog('Arkivera tråden?',{confirmLabel:'Arkivera'})) return;
        await rpc('archive', selectedFields()); selected = null; composer.hidden = true;
        toolbar.replaceChildren(); history.replaceChildren(); await refresh();
      })));
    const handoffButton=button('Förbered fortsättning',showHandoff); handoffButton.dataset.handoff=''; handoffButton.hidden=true;
    toolbar.replaceChildren(context, handoffButton, button('Sök', () => {
      searchPanel.hidden = !searchPanel.hidden;
      if (!searchPanel.hidden) { findMessages(); searchInput.focus(); }
    }), actions);
    composer.hidden = false;
    if (meta.writable) void call(async () => {
      const check = await rpc('release/check', { accountId:t.accountId, threadId:t.threadId });
      if (!check.eligible || version !== selectionVersion) return;
      actions.append(button('Förbered DEV', () => call(async () => {
        if (!await confirmDialog('Förbered en DEV-release från arbetskopians committade HEAD?',{confirmLabel:'Förbered'})) return;
        const candidate = await rpc('release/prepare', { accountId:t.accountId, threadId:t.threadId });
        notice('Förberedd ' + candidate.id + '. Öppna DEV-releaser för aktivering.');
      })));
    });
    updateContext(); renderHistory(); history.scrollTop = savedScroll(t) ?? history.scrollHeight;
    const message = new URLSearchParams(location.hash.split('?')[1] || '').get('message');
    if (message) {
      const cursor=new URLSearchParams(location.hash.split('?')[1] || '').get('cursor');
      if (!items.has(message)) {
        if (cursor) await openSearchResult({itemId:message,turnCursor:cursor}); else await loadFullHistory(message);
        if (version !== selectionVersion) return;
      }
      jumpToMessage(message);
    }
    renderSide(); renderWaits(overview?.pending || []); await loadModels(t.accountId);
    if (version === selectionVersion) restoreSettings(t);
  }
  async function loadFullHistory(untilId) {
    const version = selectionVersion;
    while (selected && version === selectionVersion && historyCursor && !items.has(untilId)) {
      await fetchOlderPage();
    }
  }
  function fetchOlderPage() {
    const fields = selectedFields(), cursor = historyCursor, version = selectionVersion;
    if (loadingHistory?.version === version) return loadingHistory.promise;
    const promise = readItems(fields, cursor).then(page => {
      if (version !== selectionVersion || !selected) return 0;
      const older = new Map();
      for (const turn of page.thread?.turns || []) for (const item of turn.items || []) {
        if (!item.id) continue;
        older.set(item.id, item);
        messageCursors.set(item.id, 'items:' + cursor);
      }
      const before = items.size;
      items = new Map([...older, ...items]);
      historyCursor = page.nextCursor || null;
      return items.size - before;
    }).finally(() => {
      if (loadingHistory?.version === version) loadingHistory = null;
    });
    loadingHistory = {version, promise};
    return promise;
  }
  async function loadOlderHistory(control) {
    if (!selected || !historyCursor || control.disabled) return;
    const version = selectionVersion;
    control.disabled = true;
    control.textContent = 'Hämtar äldre meddelanden…';
    try {
      const count = await fetchOlderPage();
      if (version !== selectionVersion || !selected) return;
      const height = history.scrollHeight, top = history.scrollTop;
      visibleItems += count;
      renderHistory();
      history.scrollTop = history.scrollHeight - height + top;
    } finally {
      control.disabled = false;
      control.textContent = 'Hämta äldre meddelanden';
    }
  }
  function activityDetails(item, expanded) {
    const type=item.type, d=el('details',null,'client-activity'); d.dataset.item=item.id; d.open=expanded;
    const names={functionCallOutput:'Verktygsresultat',hookPrompt:'Instruktion',subAgentActivity:'Underagent',sleep:'Väntan',enteredReviewMode:'Granskning startad',exitedReviewMode:'Granskning avslutad',contextCompaction:'Kontextkomprimering',commandExecution:'Terminal',fileChange:'Filändringar',turnDiff:'Diff',turnPlan:'Plan',
      mcpToolCall:'MCP-verktyg',dynamicToolCall:'Verktyg',webSearch:'Webbsökning',
      collabAgentToolCall:'Underagent',imageView:'Bildvisning',imageGeneration:'Bildgenerering',
      reasoning:'Resonemang'};
    const summary=el('summary'), icon=el('span',null,'client-activity-icon');
    icon.append(glyph(type==='commandExecution'?'terminal':type==='fileChange'||type==='turnDiff'?'file':type==='turnPlan'?'plan':'activity'));
    const title=el('span',null,'client-activity-title');
    title.append(el('strong',names[type] || ('Händelse · '+(type || 'okänd'))));
    const detail=type==='commandExecution'?item.command:type==='mcpToolCall'?[item.server,item.tool].filter(Boolean).join(' / '):
      type==='webSearch'?item.query:type==='dynamicToolCall'?item.tool:null;
    if (detail) title.append(el('span',String(detail),'client-activity-description'));
    const labels={inProgress:'Pågår',completed:'Klar',failed:'Fel',declined:'Avvisad'};
    const state=el('span',labels[item.status] || item.status || '', 'client-activity-state');
    state.dataset.status=item.status || '';
    summary.append(icon,title,state); d.append(summary);
    if (type==='turnPlan') {
      if (item.explanation) d.append(el('p',item.explanation));
      const list=el('ul',null,'client-plan-list');
      for (const step of item.plan || []) {
        const row=el('li'); row.dataset.status=step.status || '';
        row.append(el('span',({completed:'Klar',inProgress:'Pågår',pending:'Väntar'})[step.status] || step.status || ''),
          document.createTextNode(step.step || '')); list.append(row);
      }
      d.append(list);
    } else if (type==='fileChange' && Array.isArray(item.changes)) {
      const list=el('div',null,'client-change-list');
      for (const change of item.changes) {
        const row=el('details'); row.append(el('summary',change.path || 'Filändring'));
        if (change.diff) row.append(el('pre',String(change.diff).slice(0,100000)));
        list.append(row);
      }
      d.append(list);
    } else {
      let output=item.aggregatedOutput || item.text || item.result || item.error;
      if (output && typeof output!=='string') output=JSON.stringify(output,null,2);
      if (!output) output=JSON.stringify(item,null,2);
      output=String(output).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
      const body=el('div',null,'client-activity-body');
      const meta=[Number.isInteger(item.exitCode)?'Exitkod '+item.exitCode:'',item.durationMs!=null?item.durationMs+' ms':''].filter(Boolean);
      if (meta.length) body.append(el('small',meta.join(' · ')));
      const pre=el('pre',output.slice(0,100000),type==='commandExecution'?'client-terminal-output':'');
      body.append(button('Kopiera',()=>navigator.clipboard.writeText(output)),pre);
      if (output.length>100000) body.append(el('small','Utdata är avkortad i visningen.'));
      d.append(body);
    }
    return d;
  }
  function renderHistory() {
    const atBottom = history.scrollHeight - history.scrollTop - history.clientHeight < 80;
    const previousTop = history.scrollTop;
    const all = [...items.values()], nodes = [];
    if (all.length > visibleItems) nodes.push(button('Visa äldre meddelanden', () => {
      const height = history.scrollHeight, top = history.scrollTop;
      visibleItems += 300; renderHistory(); history.scrollTop = history.scrollHeight - height + top;
    })); else if (historyCursor) nodes.push(button('Hämta äldre meddelanden', event => {
      const control = event.currentTarget;
      void call(() => loadOlderHistory(control));
    }));
    const visibleIds = new Set();
    for (const item of all.slice(-visibleItems)) {
      visibleIds.add(item.id);
      const cached = renderedItems.get(item.id);
      if (cached?.item === item) { nodes.push(cached.box); continue; }
      const expanded = cached?.box.querySelector('details')?.open || false;
      const box = el('article', null, 'client-item');
      box.dataset.messageId = item.id; box.tabIndex = -1;
      if (item.type === 'userMessage') {
        box.classList.add('client-user-message');
        box.append(el('strong', 'Du'));
        for (const part of item.content || []) {
          if (part.type === 'text') box.append(markdown(part.text, showProjectFile));
          else if (part.type === 'image' && /^data:image\/(png|jpeg|webp|gif);base64,/.test(part.url || '')) {
            const img = el('img'); img.src = part.url; img.alt = 'Bifogad bild'; img.className = 'client-message-image'; box.append(img);
          }
        }
      } else if (item.type === 'plan' || item.type === 'agentMessage') {
        box.classList.add('client-agent-message');
        const raw=item.text || (Array.isArray(item.content) ? item.content.map(x=>x.text || '').join('\n') : '');
        const proposed=raw.match(/<proposed_plan>([\s\S]*?)<\/proposed_plan>/);
        const plan=item.type==='plan' || Boolean(proposed);
        const body=proposed ? proposed[1].trim() : raw;
        box.append(el('strong',plan ? 'Codex · Implementationsplan' : 'Codex'),
          button('Kopiera text',()=>navigator.clipboard.writeText(body)), markdown(body,showProjectFile));
        if (plan && overview?.status?.[selected?.threadId]==='completed' && overview?.threads?.find(t=>t.threadId===selected?.threadId)?.lastMode==='plan')
          box.append(button('Implementera planen',()=>void preparePlan()));

      } else {
        box.classList.add('client-tool-item');
        box.append(activityDetails(item,expanded));
      }
      const link=button('Kopiera länk', () => call(async () => {
        const url = new URL(location.href), params = new URLSearchParams(url.hash.split('?')[1] || '');
        params.set('message', item.id);
        if (messageCursors.get(item.id)) params.set('cursor',messageCursors.get(item.id)); else params.delete('cursor');
        url.hash = 'client?' + params;
        await navigator.clipboard.writeText(url.href);
      }));
      link.className='client-message-link'; link.setAttribute('aria-label','Kopiera länk'); link.title='Kopiera länk';
      link.replaceChildren(glyph('link')); box.append(link);
      renderedItems.set(item.id, { item, box }); nodes.push(box);
    }
    for (const key of renderedItems.keys()) if (!visibleIds.has(key)) renderedItems.delete(key);
    // Keep unchanged nodes mounted so selection and open tool details survive streaming.
    let cursor = history.firstChild;
    for (const node of nodes) {
      if (node === cursor) cursor = cursor.nextSibling;
      else history.insertBefore(node, cursor);
    }
    while (cursor) { const next = cursor.nextSibling; cursor.remove(); cursor = next; }
    history.scrollTop = atBottom ? history.scrollHeight : previousTop;
  }
  function renderWaits(requests) {
    pending = requests;
    const visible = requests.filter(p => p.threadId === selected?.threadId && p.accountId === selected?.accountId);
    for (const [key, node] of requestNodes) if (!visible.some(p => p.key === key)) {
      node.remove(); requestNodes.delete(key);
    }
    for (const p of visible) {
      if (requestNodes.has(p.key)) continue;
      const box = el('div', null, 'client-request'); box.append(el('strong', 'Codex väntar på dig'));
      if (p.method === 'item/tool/requestUserInput') {
        const fields = {};
        for (const q of p.questions || []) {
          const label = el('label', (q.header ? q.header + ' · ' : '') + q.question);
          const field = el(q.options?.length ? 'select' : 'input');
          if (q.options?.length) {
            option(field, '', 'Välj svar');
            for (const o of q.options) option(field, o.label, o.label + (o.description ? ' · ' + o.description : ''));
            if (q.isOther) {
              option(field, '__other__', 'Eget svar');
              const other = el('input'); other.placeholder = 'Eget svar'; other.hidden = true;
              if (q.isSecret) other.type = 'password';
              field.onchange = () => { other.hidden = field.value !== '__other__'; };
              fields[q.id] = () => field.value === '__other__' ? other.value : field.value;
              label.append(field, other);
            }
          } else if (q.isSecret) field.type = 'password';
          fields[q.id] ||= () => field.value;
          if (!field.parentNode) label.append(field);
          box.append(label);
        }
        box.append(button('Svara', () => call(async () => {
          await rpc('respond', { key: p.key, answers: Object.fromEntries(Object.entries(fields).map(([k,read]) => [k,read()])) });
          await refresh();
        })));
      } else {
        if (p.reason) box.append(el('p', p.reason));
        if (p.cwd) box.append(el('small', 'Arbetskatalog: ' + p.cwd));
        box.append(el('pre', p.command || JSON.stringify(p.changes || p.networkApprovalContext || {}, null, 2)));
        const supported = p.method !== 'item/commandExecution/requestApproval' ||
          ((!p.kind || p.kind === 'command') && !p.networkApprovalContext);
        if (!supported) box.append(el('p', 'Den här typen av godkännande stöds ännu inte.'));
        for (const [label, decision] of (supported ? [['Godkänn en gång', 'accept'], ['Neka', 'decline']] : [['Neka', 'decline']]))
          box.append(button(label, () => call(async () => { await rpc('respond', { key: p.key, decision }); await refresh(); })));
      }
      requestNodes.set(p.key, box); waits.append(box);
    }
  }
  async function submit(steering = false) {
    if (!selected || submitting) return;
    if (!steering && !modelsReady) { notice('Modellinformationen är inte tillgänglig. Hämta kontots modeller igen.', true); return; }
    const value = input.value, fields = selectedFields(), sentImages = [...images], sentFiles = [...files];
    if (!value.trim() && !images.length && !files.length) return;
    submitting = true; updateContext();
    try {
      await rpc(steering ? 'steer' : 'send', { ...fields, text: value, images: sentImages, files: sentFiles,
        model: model.value || null, effort: effort.value || null, ...(steering ? {} : { mode: mode.value }), requestId: crypto.randomUUID() });
      await refresh().catch(() => {});
      if (selected && draftKey(selected) === draftKey(fields)) {
        if (input.value === value) input.value = '';
        images = images.filter((image, index) => index >= sentImages.length || image !== sentImages[index]);
        files = files.filter((file, index) => index >= sentFiles.length || file !== sentFiles[index]);
        imageInput.value = ''; renderImages(); saveImages(); saveDraft();
      }
    } catch (e) { notice(friendly(e) + ' · Kontrollera trådens status före nytt försök.', true); }
    finally { submitting = false; updateContext(); }
  }
  composer.onsubmit = e => { e.preventDefault(); void submit(); };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing && !send.disabled) {
      e.preventDefault(); void submit();
    }
  });
  async function readAttachments(incoming) {
    const images = [], files = [];
    for (const f of [...incoming]) {
      if (['image/png','image/jpeg','image/webp','image/gif'].includes(f.type)) {
        if (f.size > 1400000) throw Error('Bilden är för stor');
        images.push(await new Promise((resolve, reject) => {
          const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(f);
        }));
      } else {
        if (f.size > 262144 || !(f.type.startsWith('text/') || /\.(js|ts|json|md|py|sh|ya?ml|csv|txt)$/i.test(f.name)))
          throw Error('Endast bilder och textfiler upp till tillåten storlek stöds');
        const text = await f.text();
        if (text.includes('\0')) throw Error('Binärfilen stöds inte');
        files.push({ name:f.name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120), text });
      }
    }
    return { images, files };
  }
  async function addImages(incoming) {
    const key = draftKey(selected);
    if (!key) return;
    const additions = await readAttachments(incoming);
    if (draftKey(selected) !== key) return;
    if (images.length + additions.images.length > 4 || files.length + additions.files.length > 4) throw Error('För många bilagor');
    images.push(...additions.images); files.push(...additions.files);
    renderImages(); saveImages(); saveDraft();
  }
  imageInput.onchange = () => call(() => addImages(imageInput.files));
  composer.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); void call(() => addImages(files)); }
  });
  composer.addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  composer.addEventListener('drop', e => {
    if (e.dataTransfer?.files.length) { e.preventDefault(); void call(() => addImages(e.dataTransfer.files)); }
  });
  let pollFailures = 0, pollTimer = null, lastDraftRefresh=0;
  async function poll() {
    if (!host.isConnected || pollBusy) return;
    pollBusy = true;
    try {
      if (!document.hidden && sync.current?.state==='saved' && Date.now()-lastDraftRefresh>15000) {
        lastDraftRefresh=Date.now(); void sync.refresh();
      }
      const r = await rpc('events', { epoch, after: sequence,compact:true,
        ...(selected?{threadId:selected.threadId,accountId:selected.accountId}:{}) });
      const reconnected=pollFailures>0; pollFailures = 0; epoch = r.epoch; sequence = r.sequence;
      if (r.reset) {
        const current = selected;
        await refresh();
        if (current && draftKey(selected) === draftKey(current)) await openThread(current);
        return;
      }
      let changed = false, refreshNeeded = reconnected;
      for (const e of r.events) {
        const p = e.params || {};
        if (e.method==='thread/settings/updated') {
          const thread=overview?.threads?.find(t=>t.threadId===p.threadId);
          if (thread && p.threadSettings) thread.appliedSettings=p.threadSettings;
          if (selected?.threadId===p.threadId) updateContext();
        }
        if (overview && p.threadId && ['turn/started','turn/completed','item/started','item/completed',
          'turn/plan/updated','turn/diff/updated'].includes(e.method)) {
          overview.activity ||= {};
          const previous=overview.activity[p.threadId];
          if (e.method==='turn/started' || e.method==='turn/completed' || e.method==='item/started')
            overview.activity[p.threadId] = {method:e.method,itemType:p.item?.type || null,command:p.item?.command || null,itemId:p.item?.id || null,observedAt:Date.now()};
          else if (e.method==='item/completed' && previous?.itemId===p.item?.id)
            overview.activity[p.threadId] = {method:e.method,observedAt:Date.now()};
          if (selected?.threadId === p.threadId) updateContext();
        }
        if (e.method === 'client/release' && p.id)
          void observeNotifications([{key:'release:' + p.id,type:'release',route:'#client?' + new URLSearchParams({release:p.id})}]).catch(() => {});
        if (e.method === 'thread/tokenUsage/updated') {
          if (overview) overview.usage[p.threadId] = p.tokenUsage;
          updateContext();
        }
        if (e.method === 'account/login/completed') {
          loginInfo.delete(e.accountId);
          void call(async () => {
            accountInfo.set(e.accountId, await rpc('account', { accountId: e.accountId }));
            renderSide(); await loadModels(accountChoice());
          });
        }
        if (e.method.startsWith('client/') || e.method === 'serverRequest/resolved' ||
            e.method === 'turn/started' || e.method === 'turn/completed' || e.method.startsWith('account/')) refreshNeeded = true;
        if (opening || e.sequence <= threadFloor || !selected || p.threadId !== selected.threadId || e.accountId !== selected.accountId) continue;
        if ((e.method === 'item/started' || e.method === 'item/completed') && p.item) { putItem(p.item); changed = true; }
        if (['item/commandExecution/outputDelta', 'item/fileChange/outputDelta'].includes(e.method)) {
          const old = items.get(p.itemId) || { id: p.itemId, type: e.method.includes('commandExecution') ? 'commandExecution' : 'fileChange' };
          putItem({ ...old, aggregatedOutput: ((old.aggregatedOutput || '') + p.delta).slice(-200000) }); changed = true;
        }
        if (e.method === 'turn/diff/updated') {
          putItem({ id: 'diff:' + p.turnId, type: 'turnDiff', text: p.diff }); changed = true;
        }
        if (e.method === 'turn/plan/updated') {
          putItem({ id: 'plan:' + p.turnId, type: 'turnPlan', plan: p.plan, explanation: p.explanation }); changed = true;
        }
        if (e.method === 'item/plan/delta') {
          const old=items.get(p.itemId) || {id:p.itemId,type:'plan',text:''};
          putItem({...old,text:(old.text || '')+p.delta}); changed=true;
        }
        if (e.method === 'item/agentMessage/delta') {
          const old = items.get(p.itemId) || { id: p.itemId, type: 'agentMessage', text: '' };
          putItem({ ...old, text: (old.text || '') + p.delta }); changed = true;
        }
        if (e.method === 'client/disconnected') notice('App Server tappade kontakten. Kontrollera status före nytt försök.', true);
      }
      if (changed) renderHistory();
      if (refreshNeeded) await refresh();
      if (selected && r.events.some(e=>e.method==='turn/completed' && e.params?.threadId===selected.threadId)) {
        const fields=selectedFields(), version=selectionVersion;
        const final=await readItems(fields);
        if (version===selectionVersion) {
          for (const turn of final.thread?.turns || []) for (const item of turn.items || []) putItem(item);
          renderHistory();
        }
      }
      else if (Date.now() - lastInboxRefresh > 15000) await loadInbox();
    } catch {
      pollFailures = Math.min(6, pollFailures + 1);
      if (pollFailures===1 && overview) {
        for (const id of Object.keys(overview.turns || {})) overview.status[id]='unknown';
        activityIndicator.hidden=true; updateContext(); renderSide();
        notice('Kontakten med klienten förlorades. Körstatus behöver verifieras.',true);
      }
    }
    finally { pollBusy = false; }
  }
  void call(async () => {
    await refresh(); if (!isCurrent()) return;
    epoch = overview.epoch; sequence = overview.sequence;
    let last;
    try { last = JSON.parse(localStorage.getItem('codex-client-selected') || 'null'); } catch {}
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    if (params.has('new')) { newThread(false, params.get('project') || ''); return; }
    if (params.has('release')) { newThread(false); showReleases(params.get('release')); return; }
    if (params.has('thread') || params.has('legacy')) { await followRoute(); return; }
    const thread = overview.threads.find(t => t.threadId === last?.threadId && t.accountId === last?.accountId && !t.archived);
    if (thread) { setRoute(thread, true); await openThread(thread, false); } else newThread(false);
  });
  history.addEventListener('scroll', () => { if (!opening && selected) saveDraft(); }, { passive: true });
  function schedulePoll(immediate = false) {
    clearTimeout(pollTimer);
    if (disposed) return;
    const running = Object.keys(overview?.turns || {}).length > 0;
    const delay = pollFailures ? Math.min(60000, 1000 * 2 ** pollFailures) :
      document.hidden ? 30000 : running ? 1000 : 5000;
    pollTimer = setTimeout(async () => {
      if (!host.isConnected) { dispose(); return; }
      await poll(); schedulePoll();
    }, immediate ? 0 : delay);
  }
  const onVisibility = () => {
    schedulePoll(true);
    if (!document.hidden) {
      if (sync.current?.state==='offline') sync.retry(); else void sync.refresh();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onVisibility);
  window.addEventListener('focus', onVisibility);
  schedulePoll(true);
  function dispose() {
    disposed = true; clearInterval(elapsedTimer); ++selectionVersion; ++queueLoading; ++searchGeneration; clearTimeout(pollTimer);
    sync.dispose(); clearTimeout(searchTimer);
    document.removeEventListener('keydown', onShortcut);
    document.removeEventListener('pointerdown',dismissSettings); document.removeEventListener('keydown',escapeSettings);
    delete document.body.dataset.workspaceText; document.body.classList.remove('workspace-compact');
    document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('online', onVisibility);
    window.removeEventListener('focus',onVisibility);
    document.removeEventListener('codex-client-route', onRoute);
    document.removeEventListener('codex-client-unmount', dispose);
    sideParts?.navigation.destroy(); side.remove(); unmountLayout();
  }
  document.addEventListener('codex-client-unmount', dispose, { once:true });
}
