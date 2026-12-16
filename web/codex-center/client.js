import { mountWorkspaceLayout } from './workspace-layout.js';

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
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
function inline(parent, text) {
  const pattern = /(`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    parent.append(document.createTextNode(text.slice(last, m.index)));
    const s = m[0];
    if (s.startsWith('`')) parent.append(el('code', s.slice(1, -1)));
    else if (s.startsWith('**')) parent.append(el('strong', s.slice(2, -2)));
    else {
      const match = s.match(/^\[([^\]]+)\]\((.+)\)$/);
      const href = safeLink(match[2]);
      if (href) { const a = el('a', match[1]); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; parent.append(a); }
      else parent.append(document.createTextNode(s));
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
function markdown(text) {
  const root = el('div', null, 'client-markdown');
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const code = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      const pre = el('pre'), c = el('code'); highlight(c, code.join('\n')); pre.append(c);
      const box = el('div', null, 'client-code');
      box.append(button('Kopiera', () => navigator.clipboard.writeText(c.textContent)), pre); root.append(box);
    } else if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i+1])) {
      const table = el('table'); const cells = s => s.trim().replace(/^\||\|$/g, '').split('|');
      const row = (s, tag) => { const tr = el('tr'); for (const v of cells(s)) { const td = el(tag); inline(td, v.trim()); tr.append(td); } table.append(tr); };
      row(line, 'th'); i++;
      while (i + 1 < lines.length && lines[i+1].includes('|')) row(lines[++i], 'td');
      root.append(table);
    } else if (line.trim()) {
      const heading = line.match(/^(#{1,6})\s+(.*)/), list = line.match(/^\s*[-*]\s+(.*)/);
      const p = el(heading ? 'h' + Math.min(heading[1].length + 2, 6) : 'p');
      inline(p, heading ? heading[2] : list ? '• ' + list[1] : line); root.append(p);
    }
  }
  return root;
}

export function mountClient(host, { request, data, notice, navigationHost }) {
  const rpc = (action, fields = {}) => request('/api/client', { action, ...fields });
  let overview = null, selected = null, epoch = null, sequence = 0, items = new Map(), active = false;
  let visibleItems = 300;
  let models = [], images = [], files = [], pollBusy = false, selectionVersion = 0, pending = [], threadFloor = 0, opening = false, submitting = false;
  const accountInfo = new Map(), accountModels = new Map(), loginInfo = new Map(), groupOpen = new Map(), requestNodes = new Map();
  let sideParts = null, accountDialog = null, inboxDialog = null, inboxPage = null, queueView = null, threadSearch = '';
  let editingQueueId = null, queueEditText = '', queueLoading = 0, lastInboxRefresh = 0;
  const scrollPositions = new Map(), imageDrafts = new Map();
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
    scrollPositions.set(key, history.scrollTop);
    try {
      localStorage.setItem('codex-draft-text:' + key, input.value);
      localStorage.setItem('codex-draft-scroll:' + key, String(history.scrollTop));
    } catch { notice('Utkastet kunde inte sparas lokalt.', true); }
  }
  function saveImages() {
    if (!selected) return;
    const key = draftKey(selected), value = { images: [...images], files: [...files] };
    imageDrafts.set(key, value);
    void imageStore('readwrite', key, value).catch(() => notice('Bilderna kunde inte sparas lokalt.', true));
  }
  function restoreDraft(t, version) {
    const key = draftKey(t);
    try { input.value = localStorage.getItem('codex-draft-text:' + key) || ''; } catch { input.value = ''; }
    const cached = imageDrafts.get(key) || {}; images = [...(cached.images || [])]; files = [...(cached.files || [])]; imageInput.value = ''; renderImages();
    if (!imageDrafts.has(key)) void imageStore('readonly', key).then(value => {
      if (!imageDrafts.has(key)) imageDrafts.set(key, Array.isArray(value) ? { images: value, files: [] } : value || {});
      if (version === selectionVersion && draftKey(selected) === key) {
        images = [...(imageDrafts.get(key).images || [])]; files = [...(imageDrafts.get(key).files || [])]; renderImages();
      }
    }).catch(() => {});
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
  const composer = el('form', null, 'client-composer'), input = el('textarea');
  input.placeholder = 'Skriv till Codex…'; input.rows = 2; input.setAttribute('aria-label', 'Meddelande till Codex');
  const controls = el('div', null, 'client-controls'), imageInput = el('input');
  imageInput.type = 'file'; imageInput.accept = 'image/png,image/jpeg,image/webp,image/gif,text/*,.js,.ts,.json,.md,.py,.sh,.yaml,.yml,.csv,.txt'; imageInput.setAttribute('aria-label', 'Bifoga bilder eller textfiler'); imageInput.multiple = true;
  const model = select('Modell'), effort = select('Resonemangsnivå');
  const mode = select('Arbetsläge'); option(mode, 'default', 'Standard'); mode.hidden = true;
  const continuePlan = button('Implementera planen', () => {
    mode.value = 'default'; saveSettings();
    if (!input.value.trim()) input.value = 'Implementera den godkända planen.';
    saveDraft(); input.focus();
  });
  continuePlan.hidden = true;
  const send = el('button', 'Skicka', 'button client-send'); send.type = 'submit';
  const interrupt = button('Avbryt', () => call(async () => { await rpc('interrupt', selected); }));
  const steer = button('Ge instruktion', () => submit(true));
  const enqueue = button('Köa till nästa körning', () => call(async () => {
    if (!selected || !input.value.trim()) return;
    if (images.length || files.length) throw Error('QUEUE_TEXT_ONLY');
    const fields = selectedFields(), value = input.value;
    await rpc('queue/update', { ...fields, operation:'add', revision:queueView?.revision ?? null,
      text:value, model:model.value || null, effort:effort.value || null, mode:mode.value });
    if (draftKey(selected) === draftKey(fields) && input.value === value) { input.value = ''; saveDraft(); }
    await loadQueue();
  }));
  const queuePanel = el('details', null, 'client-queue');
  const recoveryPanel = el('details', null, 'client-queue');
  recoveryPanel.hidden = true;
  const settings = el('details', null, 'client-compose-settings');
  const modelField = el('label', 'Modell'), effortField = el('label', 'Resonemang'), modeField = el('label', 'Arbetsläge');
  modelField.append(model); effortField.append(effort); modeField.append(mode);
  settings.append(el('summary', 'Modell och arbetsläge'), modelField, effortField, modeField,
    button('Konton', showAccounts));
  const attach = el('label', 'Bifoga', 'client-attach'); attach.append(imageInput);
  controls.append(attach, settings, el('span', null, 'client-control-spacer'), enqueue, steer, interrupt, send, continuePlan);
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
  input.oninput = saveDraft;
  const sharedDraft = el('details', null, 'client-shared-draft');
  sharedDraft.append(el('summary', 'Delat textutkast'),
    el('small', 'Spara eller hämta text mellan enheter. Bilagor stannar på den här enheten.'));
  sharedDraft.append(button('Spara text', () => call(async () => {
    const fields = selectedFields(), value = input.value;
    if (!fields.threadId) return;
    const draft = await rpc('draft/read', fields);
    if (draft.text && draft.text !== value && !confirm('Ersätt det sparade textutkastet?')) return;
    await rpc('draft/write', { ...fields, revision: draft.revision, text: value });
    notice('Textutkastet är sparat för båda enheterna.');
  })), button('Hämta text', () => call(async () => {
    const fields = selectedFields();
    if (!fields.threadId) return;
    const draft = await rpc('draft/read', fields);
    if (draftKey(selected) !== draftKey(fields)) return;
    if (input.value && input.value !== draft.text && !confirm('Ersätt texten i meddelandefältet?')) return;
    input.value = draft.text; saveDraft();
  })));
  composer.append(input, previews, controls, queuePanel, recoveryPanel, sharedDraft); main.append(toolbar, history, waits, composer);
  if (navigationHost) { navigationHost.append(side); shell.classList.add('client-integrated'); } else shell.append(side);
  shell.append(main); host.append(shell);
  const unmountLayout = navigationHost ? mountWorkspaceLayout(host) : () => {};
  function setRoute(thread, replace = false) {
    const params = new URLSearchParams();
    if (thread) { params.set('account', thread.accountId); params.set('thread', thread.threadId); }
    else params.set('new', '1');
    const hash = '#client?' + params;
    if (location.hash !== hash) window.history[replace ? 'replaceState' : 'pushState'](null, '', hash);
  }
  async function followRoute() {
    const [page, query = ''] = location.hash.slice(1).split('?');
    if (page && page !== 'client') return;
    const params = new URLSearchParams(query), accountId = params.get('account'), threadId = params.get('thread');
    if (accountId && threadId) {
      if (selected?.accountId === accountId && selected?.threadId === threadId) return;
      const thread = overview?.threads.find(t => t.accountId === accountId && t.threadId === threadId && !t.archived);
      if (thread) { await openThread(thread, false); return; }
      notice('Konversationen är inte tillgänglig. Välj en annan i navigationen.', true);
      newThread(false); return;
    }
    if (params.has('new') || !query) { if (selected || !toolbar.querySelector('.client-new')) newThread(false); }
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
    CLIENT_SERVICE_UNAVAILABLE:'Codex-tjänsten är inte tillgänglig just nu.',
    DRAFT_CONFLICT:'Utkastet ändrades på en annan enhet. Hämta det innan du sparar igen.',
    ACTIVE_RESERVATION_REQUIRED:'Arbetskopians reservation är inte längre knuten till denna tråd. Granska samordningen.',
    WORKTREE_PATH_CHANGED:'Arbetskopians sökväg har ändrats. Granska den innan du fortsätter.',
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
  function friendly(error) { return messages[error?.message] || 'Åtgärden kunde inte slutföras. Kontrollera status och försök igen.'; }
  function call(fn) { return Promise.resolve().then(fn).catch(e => notice(friendly(e), true)); }
  function selectedFields() { return selected ? { accountId: selected.accountId, threadId: selected.threadId } : {}; }
  const statusLabels = { ready:'Redo', running:'Arbetar', tool:'Verktygsarbete', 'waiting-approval':'Väntar på godkännande',
    'waiting-input':'Väntar på svar', completed:'Avslutad', interrupted:'Avbruten', failed:'Fel', unknown:'Okänd kontakt' };
  function setEfforts() {
    effort.replaceChildren(); option(effort, '', 'Standardnivå');
    const m = models.find(x => x.model === model.value) || models.find(x => x.isDefault);
    for (const e of m?.supportedReasoningEfforts || []) option(effort, e.reasoningEffort, e.reasoningEffort);
  }
  function saveSettings() {
    if (!selected) return;
    try { localStorage.setItem('codex-settings:' + draftKey(selected), JSON.stringify({ model: model.value, effort: effort.value, mode: mode.value })); } catch {}
  }
  function restoreSettings(t) {
    try {
      const value = JSON.parse(localStorage.getItem('codex-settings:' + draftKey(t)) || '{}');
      if ([...model.options].some(o => o.value === value.model)) model.value = value.model;
      setEfforts();
      if ([...effort.options].some(o => o.value === value.effort)) effort.value = value.effort;
      if ([...mode.options].some(o => o.value === value.mode)) mode.value = value.mode;
    } catch {}
  }
  model.onchange = () => { setEfforts(); saveSettings(); };
  effort.onchange = saveSettings;
  mode.onchange = saveSettings;
  let modelLoad = 0;
  async function loadModels(accountId) {
    const version = ++modelLoad;
    models = []; model.replaceChildren(); option(model, '', 'Standardmodell'); setEfforts();
    mode.replaceChildren(); option(mode, 'default', 'Standard'); mode.hidden = true;
    if (!accountId) return;
    try {
      const r = await rpc('models', { accountId }); if (version !== modelLoad) return; models = r.data || [];
      for (const m of models) if (!m.hidden) option(model, m.model, m.displayName || m.model);
      setEfforts();
      const modes = await rpc('modes', { accountId }).catch(() => null);
      if (version !== modelLoad) return;
      if (modes?.data?.some(m => m.mode === 'plan') && models.some(m => m.isDefault && !m.hidden)) {
        option(mode, 'plan', 'Planering'); mode.hidden = false;
        if (selected) restoreSettings(selected);
      }
    } catch (e) { notice(friendly(e), true); }
  }
  function accountChoice() {
    return overview?.preferredAccount || (overview?.accounts.length === 1 ? overview.accounts[0].id : '');
  }
  function updateContext() {
    if (!selected) return;
    const label = toolbar.querySelector('[data-run-status]');
    if (!label) return;
    const status = overview?.status?.[selected.threadId], running = Boolean(overview?.turns?.[selected.threadId]);
    send.disabled = submitting || running || status === 'unknown'; send.hidden = running;
    steer.disabled = submitting || !running || status === 'unknown';
    steer.hidden = interrupt.hidden = !running;
    enqueue.disabled = submitting || !queueView;
    interrupt.disabled = !running;
    mode.disabled = running || submitting;
    const thread = overview?.threads?.find(t => t.threadId === selected.threadId);
    continuePlan.hidden = running || status !== 'completed' || thread?.lastMode !== 'plan';
    const recover = toolbar.querySelector('[data-recover]');
    if (recover) recover.textContent = status === 'unknown' ? 'Kontrollera och återanslut' : 'Återanslut';
    const compact = toolbar.querySelector('[data-compact]');
    if (compact) compact.disabled = running || submitting || status === 'unknown';
    const usage = overview?.usage?.[selected.threadId], total = usage?.last?.totalTokens;
    label.textContent = [status === 'unknown' ? 'Kontakt förlorad. Kontrollera och återanslut före nytt meddelande.' : statusLabels[status] || 'Redo',
      Number.isFinite(total) ? total.toLocaleString('sv-SE') + ' kontexttoken' : '',
      usage?.modelContextWindow ? 'Fönster ' + usage.modelContextWindow.toLocaleString('sv-SE') : ''].filter(Boolean).join(' · ');
  }
  const inboxLabels = { waiting:'Väntar på mig', result:'Nytt resultat', review:'Granskning',
    problem:'Tekniskt problem', unknown:'Okänd status' };
  const queueLabels = { queued:'Köad', paused:'Pausad', sending:'Skickar', sent:'Skickad', uncertain:'Osäker' };
  async function loadInbox() {
    inboxPage = await rpc('inbox/list');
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
        row.append(editor, button('Spara ändring', () => call(async () => {
          await changeQueue('edit', { itemId:item.id, text:queueEditText }); editingQueueId = null; renderQueue();
        })), button('Avbryt redigering', () => { editingQueueId = null; renderQueue(); }));
      } else {
        row.append(el('p', item.text));
        if (['queued','paused'].includes(item.state)) row.append(
          button('Redigera', () => { editingQueueId = item.id; queueEditText = item.text; renderQueue(); }),
          button('Flytta upp', () => call(() => changeQueue('move', { itemId:item.id, direction:'up' }))),
          button('Flytta ned', () => call(() => changeQueue('move', { itemId:item.id, direction:'down' }))));
        if (item.state !== 'sending') row.append(button('Ta bort', () => call(async () => {
          if (item.state === 'uncertain' && !confirm('Kontrollera historiken först. Ta bort den osäkra köposten?')) return;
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
  function showReleases() {
    const dialog = el('dialog', null, 'client-dialog');
    const head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Förberedda DEV-releaser'), button('Stäng', () => dialog.close()));
    const rows = el('div', null, 'client-account-list');
    dialog.append(head, el('p', 'Aktivering görs på datorn när klienten är i vila. Föregående release sparas för rollback.'), rows);
    document.body.append(dialog); dialog.onclose = () => dialog.remove(); dialog.showModal();
    void call(async () => {
      const candidates = await rpc('release/list');
      if (!candidates.length) rows.append(el('p', 'Inga förberedda kandidater.'));
      for (const candidate of candidates) {
        const row = el('div', null, 'client-account-card');
        const command = '~/.local/share/codex-status-dev/bin/codex-status-dev activate-pending ' + candidate.id;
        row.append(el('strong', candidate.id), el('p', candidate.commit.slice(0, 12)),
          el('small', { active:'Aktiv', rollback:'Återställningsversion', prepared:'Väntar på aktivering' }[candidate.status] || ''));
        if (candidate.status === 'prepared') row.append(el('code', command),
          button('Kopiera kommando', () => call(() => navigator.clipboard.writeText(command))));
        rows.append(row);
      }
    });
  }
  function showProjectFile() {
    const fields = selectedFields(), dialog = el('dialog', null, 'client-dialog');
    const head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Visa lokal projektfil'), button('Stäng', () => dialog.close()));
    const inputPath = el('input'); inputPath.placeholder = 'Relativ sökväg i arbetskopian';
    const preview = el('pre'), attach = button('Bifoga som text', () => call(async () => {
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
    inputPath.oninput = () => { file = null; attach.disabled = true; preview.textContent = ''; };
    dialog.append(head, el('p', 'Endast spårade textfiler inom arbetskopian kan visas.'), inputPath, read, preview, attach);
    document.body.append(dialog); dialog.onclose = () => dialog.remove(); dialog.showModal();
  }
  async function showDiff(worktreeId) {
    const result = await rpc('worktree/diff', { worktreeId });
    const dialog = el('dialog', null, 'client-dialog');
    const head = el('div', null, 'client-dialog-head');
    head.append(el('h2', 'Granska arbetskopia'), button('Stäng', () => dialog.close()));
    dialog.append(head, el('p', 'Jämfört med ' + result.base), el('pre', result.status || 'Ren arbetskopia'),
      el('pre', result.diff || 'Ingen spårad skillnad.'));
    document.body.append(dialog); dialog.onclose = () => dialog.remove(); dialog.showModal();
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
          const name = prompt('Lokalt kontonamn', a.name);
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
            if (!confirm('Logga ut denna profil och starta en ny inloggning? Pågående körningar måste vara avslutade.')) return;
            await rpc('logout', { accountId:a.id });
            accountInfo.delete(a.id); await startLogin(a.id);
          })), button('Logga ut', () => call(async () => {
            if (!confirm('Logga ut? Konversationerna finns kvar och kan öppnas när du loggar in på samma konto igen.')) return;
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
  function renderSide() {
    if (!sideParts) {
      side.append(button('＋ Ny konversation', () => newThread()));
      const search = el('input'); search.placeholder = 'Sök konversationer'; search.value = threadSearch;
      const list = el('div', null, 'client-thread-list');
      const inbox = el('div', null, 'client-inbox');
      const tools = el('details', null, 'client-side-tools');
      tools.append(el('summary', 'Klientverktyg'), button('Arbetskö', () => { location.hash = 'queue'; }),
        button('Hantera konton', showAccounts), button('DEV-releaser', showReleases));
      side.append(inbox, search, el('h2', 'Projekt'), list, tools);
      sideParts = { search, list, inbox };
      search.oninput = () => { threadSearch = search.value; renderSide(); };
    }
    const { search, list, inbox } = sideParts;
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
    list.replaceChildren();
    const groups = new Map();
    for (const t of overview?.threads || []) {
      if (t.archived || !(t.title || t.threadId).toLowerCase().includes(search.value.toLowerCase())) continue;
      const key = pinned.includes(t.threadId) ? '' : t.projectId;
      if (!groups.has(key)) groups.set(key, []); groups.get(key).push(t);
    }
    const projects = data()?.projects || [];
    if (!search.value.trim()) for (const project of projects)
      if (!groups.has(project.id)) groups.set(project.id, []);
    const sorted = [...groups].sort(([a], [b]) => Number(!b) - Number(!a) ||
      Number(Boolean(projects.find(p => p.id === b)?.pinned)) - Number(Boolean(projects.find(p => p.id === a)?.pinned)));
    for (const [key, threads] of sorted) {
      const project = projects.find(p => p.id === key);
      const name = key ? project?.name || key : 'Fästa konversationer';
      const group = el('details'); group.open = groupOpen.get(key) ?? true;
      group.ontoggle = () => groupOpen.set(key, group.open);
      const summary = el('summary', name);
      if (project) {
        const create = button('＋', e => { e.preventDefault(); e.stopPropagation(); newThread(true, project.id); });
        create.title = 'Ny konversation i ' + name; create.setAttribute('aria-label', create.title);
        const pin = button(project.pinned ? 'Lossa projekt' : 'Fäst projekt', e => {
          e.preventDefault(); e.stopPropagation();
          void call(async () => {
            const result = await request('/api/operations/action', { type:'pin-project', id:project.id, enabled:!project.pinned });
            project.pinned = result.preferences.pinnedProjects.includes(project.id); renderSide();
          });
        });
        summary.append(create, pin);
      }
      group.append(summary);
      for (const t of threads) {
        const state = overview.status?.[t.threadId], running = overview.turns?.[t.threadId];
        const unread = t.completedAt > (t.readAt || 0);
        const b = button('', () => call(() => openThread(t)));
        const badge = ['waiting-approval','waiting-input','unknown','failed'].includes(state) ? statusLabels[state] :
          running ? 'Arbetar' : unread ? 'Oläst' : '';
        b.append(el('span', t.title || t.threadId.slice(0, 12), 'client-thread-title'));
        if (badge) b.append(el('small', badge, 'client-thread-badge ' + (running ? 'running' : state || 'unread')));
        b.title = badge || 'Redo';
        if (selected?.threadId === t.threadId) b.setAttribute('aria-current', 'page');
        b.className = 'client-thread' + (selected?.threadId === t.threadId ? ' selected' : '');
        group.append(b);
      }
      list.append(group);
    }
    if (!groups.size) list.append(el('p', 'Inga konversationer matchar.', 'client-muted'));
    accountDialog?.renderAccounts?.();
  }
  function newThread(navigate = true, projectId = '') {
    if (navigate) setRoute(null);
    document.dispatchEvent(new Event('codex-navigation-selected'));
    saveDraft();
    toolbar.replaceChildren(); history.replaceChildren(); waits.replaceChildren(); requestNodes.clear();
    ++selectionVersion; ++queueLoading; queueView = null; editingQueueId = null;
    opening = false; selected = null; active = false; items.clear(); composer.hidden = true;
    const form = el('form', null, 'client-new');
    const heading = el('h2', 'Ny konversation');
    const intro = el('p', 'Välj projekt och beskriv vad Codex ska göra.', 'client-muted');
    const project = select('Projekt'); option(project, '', 'Välj projekt');
    for (const p of data()?.projects || []) option(project, p.id, p.name);
    project.value = projectId;
    const projectLabel = el('label', 'Projekt'); projectLabel.append(project);
    const prompt = el('textarea'); prompt.rows = 7; prompt.placeholder = 'Vad vill du att Codex ska hjälpa till med?';
    const promptLabel = el('label', 'Meddelande'); promptLabel.append(prompt);
    try { prompt.value = sessionStorage.getItem('codex-new-draft') || ''; } catch {}
    prompt.oninput = () => { try { sessionStorage.setItem('codex-new-draft', prompt.value); } catch {} };
    const advanced = el('details', null, 'client-advanced'); advanced.append(el('summary', 'Fler inställningar'));
    const account = select('Konto'); option(account, '', 'Automatiskt');
    for (const a of overview?.accounts || []) option(account, a.id, a.name);
    const accountLabel = el('label', 'Konto'); accountLabel.append(account);
    const modelLabel = el('label', 'Modell'); modelLabel.append(model);
    const effortLabel = el('label', 'Resonemang'); effortLabel.append(effort);
    const modeLabel = el('label', 'Arbetsläge'); modeLabel.append(mode);
    const write = el('input'); write.type = 'checkbox';
    const writeLabel = el('label', null, 'client-check'); writeLabel.append(write, document.createTextNode('Tillåt filändringar i en separat arbetskopia'));
    const tree = select('Arbetskopia'); option(tree, '', 'Skapa en ny vid start');
    const treeLabel = el('label', 'Arbetskopia'); treeLabel.append(tree); treeLabel.hidden = true;
    const base = select('Basgren');
    const baseLabel = el('label', 'Bas för ny arbetskopia'); baseLabel.append(base); baseLabel.hidden = true;
    const task = select('Utvecklingsuppgift'); option(task, '', 'Ingen befintlig uppgift');
    const taskLabel = el('label', 'Koppla till uppgift'); taskLabel.append(task); taskLabel.hidden = true;
    function trees() {
      tree.replaceChildren(); option(tree, '', 'Skapa en ny vid start');
      base.replaceChildren(); option(base, '', 'Projektets utvecklingsgren');
      for (const w of (data()?.worktrees || []).filter(w => w.projectId === project.value && w.branch))
        option(base, w.branch, w.branch);
      task.replaceChildren(); option(task, '', 'Ingen befintlig uppgift');
      for (const t of (data()?.tasks || []).filter(t => t.projectId === project.value)) option(task, t.id, t.title);
      for (const t of (data()?.worktrees || []).filter(t => t.projectId === project.value && !t.protected))
        option(tree, t.id, t.branch || t.path);
    }
    project.onchange = trees; trees();
    write.onchange = () => { treeLabel.hidden = taskLabel.hidden = !write.checked; baseLabel.hidden = !write.checked || !!tree.value; };
    tree.onchange = () => { baseLabel.hidden = !write.checked || !!tree.value; };
    account.onchange = () => call(() => loadModels(account.value || accountChoice()));
    advanced.append(accountLabel, modelLabel, effortLabel, modeLabel, writeLabel, treeLabel, baseLabel, taskLabel);
    const submit = el('button', 'Starta och skicka', 'button client-primary'); submit.type = 'submit';
    const startId = crypto.randomUUID(); let submitted = false, preparedTreeId = null;
    form.onsubmit = e => {
      e.preventDefault(); if (submitted) return;
      const value = prompt.value.trim();
      if (!project.value || !value) { notice('Välj projekt och skriv ett meddelande.', true); return; }
      submitted = true; submit.disabled = true;
      void call(async () => {
        let started;
        try {
          let treeId = write.checked ? tree.value || null : null;
          if (write.checked && !treeId) {
            preparedTreeId ||= (await rpc('worktree', { projectId: project.value, baseBranch: base.value || null })).id;
            treeId = preparedTreeId;
          }
          else if (treeId) {
            const chosen = (data()?.worktrees || []).find(t => t.id === treeId);
            if (chosen && !chosen.registered) treeId = (await rpc('register-tree', { projectId: project.value, path: chosen.path })).id;
          }
          const modelChoice = model.value || null, effortChoice = effort.value || null, modeChoice = mode.value;
          started = await rpc('start', { projectId: project.value, worktreeId: treeId, writable: write.checked,
            taskId: write.checked ? task.value || null : null, title: value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 100),
            accountId: account.value || null, model: modelChoice, requestId: startId });
          const fields = { accountId: started.accountId, threadId: started.thread.id };
          await refresh(); await openThread(fields);
          if ([...model.options].some(o => o.value === modelChoice)) model.value = modelChoice || '';
          setEfforts(); if (effortChoice) effort.value = effortChoice; mode.value = modeChoice; saveSettings();
          if (draftKey(selected) === draftKey(fields)) { input.value = value; saveDraft(); }
          await rpc('send', { ...fields, text: value, model: modelChoice, effort: effortChoice, mode: modeChoice, requestId: crypto.randomUUID() });
          if (draftKey(selected) === draftKey(fields) && input.value === value) { input.value = ''; saveDraft(); }
          try { if (sessionStorage.getItem('codex-new-draft') === value) sessionStorage.removeItem('codex-new-draft'); } catch {}
          await refresh().catch(() => {});
        } catch (error) {
          if (started) notice(friendly(error) + ' Kontrollera tråden före nytt försök.', true);
          else notice(friendly(error), true);
          throw error;
        } finally { submitted = false; submit.disabled = false; }
      });
    };
    form.append(heading, intro, projectLabel, promptLabel, advanced, submit);
    toolbar.append(form); renderSide(); void call(() => loadModels(accountChoice()));
  }
  function putItem(item) {
    if (!item?.id) return;
    const old = items.get(item.id);
    items.set(item.id, { ...old, ...item });
  }
  async function openThread(t, navigate = true) {
    if (navigate) setRoute(t);
    document.dispatchEvent(new Event('codex-navigation-selected'));
    saveDraft();
    modelField.append(model); effortField.append(effort); modeField.append(mode);
    const version = ++selectionVersion;
    queueView = null; editingQueueId = null; ++queueLoading;
    selected = t; visibleItems = 300; restoreDraft(t, version);
    try { localStorage.setItem('codex-client-selected', JSON.stringify({ accountId: t.accountId, threadId: t.threadId })); } catch {}
    items = new Map(); composer.hidden = true; opening = true;
    toolbar.replaceChildren(el('p', 'Öppnar konversation…', 'client-muted'));
    history.replaceChildren(); waits.replaceChildren(); requestNodes.clear();
    let r, snapshot;
    try {
      r = await rpc('read', { accountId: t.accountId, threadId: t.threadId });
      if (version !== selectionVersion) return;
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
    for (const item of snapshot.live?.[t.threadId] || []) putItem(item);
    threadFloor = snapshot.sequence; opening = false;
    await rpc('mark-read', { accountId: t.accountId, threadId: t.threadId });
    await Promise.all([loadQueue(), loadInbox()]);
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
    const recoverButton = button('Återanslut', () => call(async () => {
      await rpc('resume', selectedFields()); await openThread(t);
    }));
    recoverButton.dataset.recover = '';
    const compactButton = button('Komprimera kontext', () => call(async () => {
      if (!confirm('Komprimera konversationens kontext? Det kan använda modellkvot.')) return;
      await rpc('compact', { ...selectedFields(), requestId: crypto.randomUUID() });
      await refresh();
    }));
    compactButton.dataset.compact = '';
    const actions = el('details', null, 'client-thread-actions');
    actions.append(el('summary', 'Åtgärder'),
      button('Fäst / lossa', () => {
        pinned = pinned.includes(t.threadId) ? pinned.filter(x => x !== t.threadId) : [...pinned, t.threadId];
        localStorage.setItem('codex-client-pins', JSON.stringify(pinned)); renderSide();
      }),
      recoverButton,
      compactButton,
      button('Visa lokal fil', showProjectFile),
      ...(meta.worktreeId ? [button('Granska diff', () => call(() => showDiff(meta.worktreeId)))] : []),
      button('Markera oläst', () => call(async () => {
        await rpc('mark-read', { ...selectedFields(), read:false }); await refresh();
      })),
      button('Förgrena', () => call(async () => {
        const f = await rpc('fork', selectedFields()); await refresh();
        await openThread({ threadId: f.thread.id, accountId: t.accountId });
      })),
      button('Byt namn', () => call(async () => {
        const name = prompt('Trådtitel', r.thread?.name || '');
        if (name) { await rpc('rename', { ...selectedFields(), name }); await refresh(); toolbar.firstChild.querySelector('strong').textContent = name; }
      })),
      button('Arkivera', () => call(async () => {
        if (!confirm('Arkivera tråden?')) return;
        await rpc('archive', selectedFields()); selected = null; composer.hidden = true;
        toolbar.replaceChildren(); history.replaceChildren(); await refresh();
      })));
    toolbar.replaceChildren(context, actions);
    composer.hidden = false;
    if (meta.writable) void call(async () => {
      const check = await rpc('release/check', { accountId:t.accountId, threadId:t.threadId });
      if (!check.eligible || version !== selectionVersion) return;
      actions.append(button('Förbered DEV', () => call(async () => {
        if (!confirm('Förbered en DEV-release från arbetskopians committade HEAD?')) return;
        const candidate = await rpc('release/prepare', { accountId:t.accountId, threadId:t.threadId });
        notice('Förberedd ' + candidate.id + '. Öppna DEV-releaser för aktivering.');
      })));
    });
    updateContext(); renderHistory(); history.scrollTop = savedScroll(t) ?? history.scrollHeight;
    renderSide(); renderWaits(overview?.pending || []); await loadModels(t.accountId);
    if (version === selectionVersion) restoreSettings(t);
  }
  function renderHistory() {
    const atBottom = history.scrollHeight - history.scrollTop - history.clientHeight < 80;
    const expanded = new Set([...history.querySelectorAll('details[open]')].map(d => d.dataset.item));
    const previousTop = history.scrollTop;
    history.replaceChildren();
    const all = [...items.values()];
    if (all.length > visibleItems) history.append(button('Visa äldre meddelanden', () => {
      const height = history.scrollHeight; visibleItems += 300; renderHistory();
      history.scrollTop = history.scrollHeight - height + previousTop;
    }));
    for (const item of all.slice(-visibleItems)) {
      const box = el('article', null, 'client-item');
      if (item.type === 'userMessage') {
        box.append(el('strong', 'Du'));
        for (const part of item.content || []) {
          if (part.type === 'text') box.append(markdown(part.text));
          else if (part.type === 'image' && /^data:image\/(png|jpeg|webp|gif);base64,/.test(part.url || '')) {
            const img = el('img'); img.src = part.url; img.alt = 'Bifogad bild'; img.className = 'client-message-image'; box.append(img);
          }
        }
      } else if (item.type === 'agentMessage') box.append(el('strong', 'Codex'),
        button('Kopiera text', () => navigator.clipboard.writeText(item.text || '')), markdown(item.text));
      else {
        const d = el('details'); d.dataset.item = item.id; d.open = expanded.has(item.id);
        const title = item.type === 'commandExecution' ? 'Kommando · ' + (item.command || '') :
          item.type === 'fileChange' ? 'Filändringar' : item.type === 'turnDiff' ? 'Diff' :
          item.type === 'turnPlan' ? 'Plan' : item.type || 'Aktivitet';
        d.append(el('summary', title + (item.status ? ' · ' + item.status : '')));
        if (item.type === 'turnPlan') {
          if (item.explanation) d.append(el('p', item.explanation));
          for (const step of item.plan || []) d.append(el('p', (step.status || '') + ' · ' + step.step));
        } else {
          const content = item.aggregatedOutput || item.text || JSON.stringify(item.changes || item, null, 2);
          d.append(button('Kopiera', () => navigator.clipboard.writeText(content)), el('pre', content));
        }
        box.append(d);
      }
      history.append(box);
    }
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
    } catch (e) { notice(e.message + ' · Kontrollera trådens status före nytt försök.', true); }
    finally { submitting = false; updateContext(); }
  }
  composer.onsubmit = e => { e.preventDefault(); void submit(); };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing && !send.disabled) {
      e.preventDefault(); void submit();
    }
  });
  async function addImages(incoming) {
    const key = draftKey(selected);
    if (!key) return;
    const additions = [], fileAdditions = [];
    for (const f of [...incoming]) {
      if (['image/png','image/jpeg','image/webp','image/gif'].includes(f.type)) {
        if (f.size > 1400000) throw Error('Bilden är för stor');
        additions.push(await new Promise((resolve, reject) => {
          const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(f);
        }));
      } else {
        if (f.size > 262144 || !(f.type.startsWith('text/') || /\.(js|ts|json|md|py|sh|ya?ml|csv|txt)$/i.test(f.name)))
          throw Error('Endast bilder och textfiler upp till tillåten storlek stöds');
        const text = await f.text();
        if (text.includes('\0')) throw Error('Binärfilen stöds inte');
        fileAdditions.push({ name: f.name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120), text });
      }
    }
    if (draftKey(selected) !== key) return;
    if (images.length + additions.length > 4 || files.length + fileAdditions.length > 4) throw Error('För många bilagor');
    images.push(...additions); files.push(...fileAdditions);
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
  async function poll() {
    if (!host.isConnected || pollBusy) return;
    pollBusy = true;
    try {
      const r = await rpc('events', { epoch, after: sequence });
      epoch = r.epoch; sequence = r.sequence;
      if (r.reset) {
        const current = selected;
        await refresh();
        if (current && draftKey(selected) === draftKey(current)) await openThread(current);
        return;
      }
      let changed = false, refreshNeeded = false;
      for (const e of r.events) {
        const p = e.params || {};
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
        if (e.method === 'item/agentMessage/delta') {
          const old = items.get(p.itemId) || { id: p.itemId, type: 'agentMessage', text: '' };
          putItem({ ...old, text: (old.text || '') + p.delta }); changed = true;
        }
        if (e.method === 'client/disconnected') notice('App Server tappade kontakten. Kontrollera status före nytt försök.', true);
      }
      if (changed) renderHistory();
      if (refreshNeeded) await refresh();
      else if (Date.now() - lastInboxRefresh > 15000) await loadInbox();
    } catch { /* Retry on the next poll. */ }
    finally { pollBusy = false; }
  }
  void call(async () => {
    await refresh(); epoch = overview.epoch; sequence = overview.sequence;
    let last;
    try { last = JSON.parse(localStorage.getItem('codex-client-selected') || 'null'); } catch {}
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    if (params.has('new')) { newThread(false); return; }
    if (params.has('thread')) { await followRoute(); return; }
    const thread = overview.threads.find(t => t.threadId === last?.threadId && t.accountId === last?.accountId && !t.archived);
    if (thread) { setRoute(thread, true); await openThread(thread, false); } else newThread(false);
  });
  history.addEventListener('scroll', () => { if (!opening && selected) saveDraft(); }, { passive: true });
  const timer = setInterval(() => {
    if (!host.isConnected) dispose(); else void poll();
  }, 1000);
  function dispose() {
    clearInterval(timer); document.removeEventListener('codex-client-route', onRoute);
    document.removeEventListener('codex-client-unmount', dispose);
    side.remove(); unmountLayout();
  }
  document.addEventListener('codex-client-unmount', dispose, { once:true });
}
