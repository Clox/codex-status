import { confirmDialog, promptDialog } from './dialogs.mjs';
'use strict';

const NAV = [
  ['overview', 'Översikt', '⌂'], ['instances', 'Instanser', '▣'], ['accounts', 'Konton och kvoter', '◉'], ['threads', 'Trådar', '◷'],
  ['projects', 'Projekt', '▦'], ['worktrees', 'Worktrees', '⑂'], ['tasks', 'Utvecklingsuppgifter', '◈'],
  ['queue', 'Arbetskö', '☷'], ['settings', 'Inställningar', '⚙'],
];

const state = {
  page: location.hash.slice(1) || 'overview',
  bootstrap: null,
  snapshot: null,
  worktrees: null,
  worktreeDisk: false,
  devProjectId: null,
  tasks: null,
  threads: null,
  projects: null,
  accountView: null,
  queue: null,
  search: '',
  threadFilter: 'all',
};

const navRoot = document.getElementById('navigation');
const pageRoot = document.getElementById('page');
const notice = document.getElementById('notice');

function make(tag, text = null, className = '') {
  const element = document.createElement(tag);
  if (text !== null && text !== undefined) element.textContent = String(text);
  if (className) element.className = className;
  return element;
}

function append(parent, ...children) {
  for (const child of children) if (child) parent.append(child);
  return parent;
}

function button(label, action, { kind = '', small = false, disabled = false, title = '' } = {}) {
  const element = make('button', label, `button ${kind}${small ? ' small' : ''}`.trim());
  element.type = 'button';
  element.disabled = disabled || state.bootstrap?.readOnly === true;
  if (title) element.title = title;
  if (typeof action === 'function') element.addEventListener('click', action);
  return element;
}

function pill(label, kind = 'dim') { return make('span', label, `pill ${kind}`); }
function card(className = '') { return make('article', null, `card ${className}`.trim()); }
function sectionHead(title, description = '') {
  const header = make('div', null, 'section-head');
  const left = make('div');
  append(left, make('h2', title));
  if (description) append(left, make('p', description));
  append(header, left);
  return header;
}

function formatTime(value) {
  const date = new Date(value || 0);
  if (!value || Number.isNaN(date.valueOf())) return 'Okänd tid';
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function formatDuration(bytes) {
  if (!Number.isFinite(bytes)) return 'Okänd';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let size = bytes;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1; }
  return `${size.toFixed(index ? 1 : 0)} ${units[index]}`;
}

function activityLabel(value) {
  const labels = { running: 'Pågår', interrupted: 'Avbruten', failed: 'Fel', aborted: 'Avbruten', completed: 'Körning klar', unknown: 'Okänd status' };
  return labels[value] || 'Okänd status';
}

function activityKind(value) {
  if (value === 'running') return 'good';
  if (value === 'interrupted' || value === 'failed' || value === 'aborted') return 'warn';
  if (value === 'completed') return 'info';
  return 'dim';
}

function instanceLabel(value) {
  return ({ running: 'Körs', stopped: 'Stoppad', unknown: 'Okänd' })[value] || 'Okänd';
}

function showNotice(message, error = false) {
  notice.textContent = message;
  notice.classList.toggle('error', error);
  notice.classList.remove('hidden');
  clearTimeout(showNotice.timer);
  showNotice.timer = setTimeout(() => notice.classList.add('hidden'), 5000);
}

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['X-Codex-Center-Token'] = state.bootstrap?.token || '';
  }
  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error || `HTTP_${response.status}`);
  return data;
}

async function post(path, body = {}) {
  try {
    const result = await request(path, { method: 'POST', body: JSON.stringify(body) });
    showNotice('Ändringen sparades.');
    await refreshAll();
    return result;
  } catch (error) {
    showNotice(error.message || 'Åtgärden misslyckades.', true);
    throw error;
  }
}

function renderNavigation() {
  navRoot.replaceChildren();
  for (const [id, label, icon] of NAV) {
    const item = make('button', null, `nav-item${state.page === id ? ' active' : ''}`);
    item.type = 'button';
    item.setAttribute('aria-current', state.page === id ? 'page' : 'false');
    append(item, make('span', icon, 'nav-icon'), make('span', label));
    item.addEventListener('click', () => navigate(id));
    navRoot.append(item);
  }
}

function navigate(id) {
  state.page = NAV.some(item => item[0] === id) ? id : 'overview';
  history.replaceState(null, '', `#${state.page}`);
  document.getElementById('page-title').textContent = NAV.find(item => item[0] === state.page)[1];
  renderNavigation();
  void loadPageData(state.page);
  renderPage();
}

function metric(label, value, note, tone = '') {
  const result = card('compact');
  append(result, make('div', label, 'metric-label'), make('div', value, `metric-value ${tone}`), make('div', note, 'metric-note'));
  return result;
}

function intro(text) { return make('p', text, 'page-intro'); }

function empty(text) { return make('div', text, 'empty'); }

function renderOverview() {
  const snapshot = state.snapshot;
  if (!snapshot) return append(pageRoot, empty('Väntar på lokal status…'));
  append(pageRoot, intro('En lokal överblick över Codex-profiler, observerad aktivitet och utvecklingsarbeten. En avslutad körning visar inte att uppgiften är färdig.'));
  const stats = make('div', null, 'grid stats');
  append(stats,
    metric('Desktop-instanser', `${snapshot.counts?.runningInstances ?? 0}/${snapshot.counts?.instances ?? 0}`, 'Verifierade processägare'),
    metric('Pågående körningar', snapshot.counts?.activeTurns ?? 0, 'Från rollout-observatören', 'tone-teal'),
    metric('Behöver uppmärksamhet', snapshot.attention?.length ?? 0, 'Avbrutet, fel eller granskning', 'tone-amber'),
    metric('Lässtatus', 'Okänd', `${snapshot.counts?.unreadUnknown ?? 0} trådar saknar verifierad lässtatus`));
  pageRoot.append(stats);

  const warning = make('div', null, 'callout info');
  warning.textContent = 'Desktopens läsmarkörer och väntan på godkännande/användarsvar är inte verifierade för extern avläsning. Dessa värden visas därför som okända.';
  pageRoot.append(warning);

  const split = make('div', null, 'grid two');
  const attentionCard = card();
  attentionCard.append(sectionHead('Uppmärksamhet', 'Avbruten körning och uppgiftsgranskning hålls isär.'));
  if (!snapshot.attention?.length) attentionCard.append(empty('Inga observerade fel, avbrott eller granskningar.'));
  for (const item of (snapshot.attention || []).slice(0, 8)) {
    const row = make('div', null, 'thread-row');
    const copy = make('div');
    append(copy, make('div', item.title || 'Namnlöst arbete', 'title-line'),
      make('div', [item.project, item.instanceId, formatTime(item.updatedAt)].filter(Boolean).join(' · '), 'meta-line'));
    const status = item.type === 'blocked' || item.type === 'review' ? item.type : activityLabel(item.type);
    append(row, copy, pill(status, item.type === 'failed' || item.type === 'blocked' ? 'bad' : 'warn'));
    attentionCard.append(row);
  }
  const instanceCard = card();
  instanceCard.append(sectionHead('Desktop-instanser', 'Öppnar eller fokuserar en profil via befintlig instanshantering.'));
  for (const instance of snapshot.instances || []) {
    const row = make('div', null, 'instance-card');
    const copy = make('div');
    append(copy, make('div', instance.name, 'title-line'), make('div', instance.id, 'meta-line'));
    const controls = make('div', null, 'row');
    append(controls, pill(instanceLabel(instance.state), instance.state === 'running' ? 'good' : instance.state === 'unknown' ? 'warn' : 'dim'),
      button(instance.state === 'running' ? 'Aktivera' : 'Starta', async () => {
        try { const result = await post(`/api/instances/${encodeURIComponent(instance.id)}/open`, {}); showNotice(result.action === 'started' ? 'Instansen startades.' : 'Instansen aktiverades.'); }
        catch {}
      }, { kind: 'primary', small: true, disabled: state.bootstrap?.sourceReadOnly || instance.state === 'unknown', title: state.bootstrap?.sourceReadOnly ? 'DEV läser instanser skrivskyddat.' : instance.state === 'unknown' ? 'Processägarskapet är osäkert.' : '' }));
    append(row, copy, controls);
    instanceCard.append(row);
  }
  append(split, attentionCard, instanceCard);
  pageRoot.append(split);
  const accountPanel = card();
  const accountRows = snapshot.accountView?.accounts || [];
  accountPanel.append(sectionHead('Konton och kvoter', `${accountRows.length} kända konton · befintlig cache`));
  if (!accountRows.length) accountPanel.append(empty('Kontoregistret eller kvotcachen är inte tillgänglig.'));
  for (const account of accountRows.slice(0, 6)) {
    const row = make('div', null, 'thread-row');
    const info = make('div');
    append(info, make('div', account.label, 'title-line'), make('div', `${account.instanceName}${account.active ? ' · aktivt konto' : ''} · ${account.source}`, 'meta-line'));
    const values = make('div', null, 'row');
    append(values, pill(`5H ${account.fiveHourRemaining == null ? '?' : `${account.fiveHourRemaining}%`}`, account.usageQuality === 'verified' ? 'good' : 'dim'),
      pill(`W ${account.weeklyRemaining == null ? '?' : `${account.weeklyRemaining}%`}`, account.usageQuality === 'verified' ? 'good' : 'dim'));
    append(row, info, values); accountPanel.append(row);
  }
  if (accountRows.length > 6) accountPanel.append(button('Visa alla konton', () => navigate('accounts'), { small: true }));
  pageRoot.append(accountPanel);
  const runNotice = make('div', null, 'footer-note');
  runNotice.textContent = snapshot.activityLimitations || 'Körningsstatus och uppgiftsstatus är separata.';
  pageRoot.append(runNotice);
}

function renderInstances() {
  const instances = state.snapshot?.instances || [];
  append(pageRoot, intro('Instansraderna bygger på profilbundna processkontroller. Okänt processägarskap går inte att starta om från den här vyn.'));
  const panel = card();
  panel.append(sectionHead('Registrerade Desktop-profiler', `${instances.length} instanser i registret`));
  for (const instance of instances) {
    const row = make('div', null, 'instance-card');
    const info = make('div');
    append(info, make('div', instance.name, 'title-line'), make('div', instance.id, 'meta-line'),
      make('div', `Verifierade rötter: ${instance.verifiedRootCount} · Processer i profilen: ${instance.processCount}`, 'meta-line'));
    const controls = make('div', null, 'row');
    append(controls, pill(instanceLabel(instance.state), instance.state === 'running' ? 'good' : instance.state === 'unknown' ? 'warn' : 'dim'),
      button(instance.state === 'running' ? 'Aktivera' : 'Starta', async () => {
        try { const result = await post(`/api/instances/${encodeURIComponent(instance.id)}/open`, {}); showNotice(result.action === 'started' ? 'Instansen startades.' : 'Instansen aktiverades.'); }
        catch {}
      }, { kind: 'primary', disabled: state.bootstrap?.sourceReadOnly || instance.state === 'unknown', title: state.bootstrap?.sourceReadOnly ? 'DEV läser instanser skrivskyddat.' : '' }));
    append(row, info, controls);
    panel.append(row);
  }
  pageRoot.append(panel);
}

function renderAccounts() {
  const accountView = state.accountView || state.snapshot?.accountView;
  append(pageRoot, intro(state.bootstrap?.sourceReadOnly
    ? 'Kvoter visas från den befintliga lokala verifieringscachen. Kontobyte är avstängt i DEV.'
    : 'Kvoter visas från den befintliga lokala verifieringscachen. Kontobyte använder den befintliga verifierade instansvägen och körs endast efter att du väljer åtgärden.'));
  const notice = make('div', null, 'callout info');
  notice.textContent = 'Kontoetiketter och kvoter kommer från lokala metadata och cachade serverobservationer. Inga autentiseringsuppgifter visas. ' + (state.bootstrap?.sourceReadOnly ? 'Konton kan inte ändras här.' : 'Ett konto kan bara bytas efter bekräftelse och befintliga säkerhetskontroller.');
  pageRoot.append(notice);
  const panel = card();
  const rows = accountView?.accounts || [];
  panel.append(sectionHead('Konton och kvotstatus', `${rows.length} rader`));
  const recommendation = accountView?.recommendation;
  if (recommendation) panel.append(make('div', `Rekommendation: ${recommendation.action}${recommendation.accountLabel ? ` · ${recommendation.accountLabel}` : ''} · ${recommendation.reason || 'okänd orsak'}`, 'callout'));
  if (!rows.length) panel.append(empty('Ingen kontoinformation kunde verifieras.'));
  for (const account of rows) {
    const row = make('div', null, 'thread-row');
    const copy = make('div');
    append(copy, make('div', account.label, 'title-line'),
      pill(account.usageQuality === 'verified' ? 'Verifierad' : account.usageQuality === 'stale' ? 'Gammal cache' : 'Overifierad', account.usageQuality === 'verified' ? 'good' : account.usageQuality === 'stale' ? 'warn' : 'dim'));
    append(copy, make('div', `${account.instanceName} · ${account.active ? 'Aktivt konto' : 'Inte aktivt'} · ${account.planType || 'Plan okänd'}`, 'meta-line'));
    const resetTime = value => value ? formatTime(Number(value) * 1000) : 'okänd';
    append(copy, make('div', `5H ${account.fiveHourRemaining == null ? '?' : `${account.fiveHourRemaining}% kvar`} · reset ${resetTime(account.fiveHourResetAt)} · Weekly ${account.weeklyRemaining == null ? '?' : `${account.weeklyRemaining}% kvar`} · reset ${resetTime(account.weeklyResetAt)}`, 'meta-line'));
    append(copy, make('div', `Källa ${account.source} · senaste verifiering ${formatTime(account.lastSuccessAt)}`, 'meta-line'));
    const action = button(account.active ? 'Aktivt' : 'Byt till konto', async () => {
      if (!await confirmDialog(`Byta ${account.instanceName} till ${account.label}? Det kan starta om den valda instansen efter verifiering.`,{confirmLabel:"Byt konto"})) return;
      try {
        const result = await post('/api/accounts/switch', { instanceId: account.instanceId, accountRef: account.accountRef });
        showNotice(`Kontot byttes i ${result.instanceId}.`);
      } catch {}
    }, { kind: account.active ? '' : 'primary', small: true, disabled: state.bootstrap?.sourceReadOnly || account.active || !account.accountRef });
    append(row, copy, action);
    panel.append(row);
  }
  pageRoot.append(panel);
}

function renderThreads() {
  const payload = state.threads;
  append(pageRoot, intro('Trådmetadata läses skrivskyddat från varje registrerat Codex-hem. Aktiv och avslutad körning hämtas från rollout-observatören. Lästa/olästa markörer visas som okända tills Desktop-paritet har verifierats.'));
  const toolbar = make('div', null, 'toolbar');
  const search = make('input');
  search.type = 'search'; search.placeholder = 'Sök titel, projekt, arbetskatalog eller branch'; search.value = state.search;
  search.setAttribute('aria-label', 'Sök trådar');
  search.addEventListener('input', () => { state.search = search.value; renderThreadList(); });
  const filter = make('select'); filter.setAttribute('aria-label', 'Filtrera trådar');
  for (const [value, label] of [['all', 'Alla statusar'], ['running', 'Pågår'], ['completed', 'Körning klar'], ['interrupted', 'Avbruten'], ['failed', 'Fel'], ['unknown', 'Okänd']]) {
    const option = make('option', label); option.value = value; filter.append(option);
  }
  filter.value = state.threadFilter;
  filter.addEventListener('change', () => { state.threadFilter = filter.value; renderThreadList(); });
  append(toolbar, search, filter, button('Uppdatera', async () => { state.threads = await request('/api/threads'); renderThreadList(); }, { small: true }));
  pageRoot.append(toolbar);
  const list = make('div', null, 'card');
  list.id = 'thread-list';
  pageRoot.append(list);
  renderThreadList();
  if (!payload) void request('/api/threads').then(value => { state.threads = value; renderThreadList(); }).catch(error => showNotice(error.message, true));
}

function renderThreadList() {
  const list = document.getElementById('thread-list');
  if (!list) return;
  list.replaceChildren();
  const all = state.threads?.threads || [];
  const query = state.search.trim().toLocaleLowerCase('sv-SE');
  const filtered = all.filter(thread => {
    if (state.threadFilter !== 'all' && thread.activity.state !== state.threadFilter) return false;
    const haystack = [thread.title, thread.project?.name, thread.cwd, thread.branch, thread.instanceName, thread.activity.detail].filter(Boolean).join(' ').toLocaleLowerCase('sv-SE');
    return !query || haystack.includes(query);
  });
  list.append(sectionHead('Codex-trådar', `${filtered.length} av ${all.length} trådar`));
  if (!filtered.length) list.append(empty(state.threads ? 'Inga trådar matchar filtret.' : 'Läser lokala trådmetadata…'));
  for (const thread of filtered) {
    const row = make('div', null, 'thread-row');
    const copy = make('div');
    const title = make('div', null, 'title-line');
    append(title, make('strong', thread.title || 'Namnlös tråd'), pill(activityLabel(thread.activity.state), activityKind(thread.activity.state)));
    const project = thread.project?.name || 'Projekt okänt';
    append(copy, title, make('div', `${thread.instanceName} · ${project} · ${formatTime(thread.lastActivityAt)}`, 'meta-line'));
    append(copy, make('div', [thread.cwd, thread.branch ? `branch ${thread.branch}` : null].filter(Boolean).join(' · ') || 'Arbetskatalog och branch okända', 'mono'));
    append(copy, make('div', `Lässtatus: okänd · ${thread.activity.detail || 'Aktivitet visas enligt tillgängliga lokala signaler.'}`, 'meta-line'));
    const controls = make('div', null, 'stack');
    append(controls, pill(thread.task ? `Uppgift ${thread.task.id}: ${thread.task.status}` : 'Ingen uppgift kopplad', thread.task ? 'info' : 'dim'),
      button('Öppna tråd', null, { small: true, disabled: true, title: 'Routning av tråddeeplinks mellan samtidiga profiler är inte verifierad.' }));
    append(row, copy, controls);
    list.append(row);
  }
}

function field(label, name, options = {}) {
  const wrap = make('div', null, `field${options.span ? ' span-two' : ''}`);
  const caption = make('label', label); caption.htmlFor = name;
  const control = make(options.multiline ? 'textarea' : 'input');
  control.id = name; control.name = name;
  if (!options.multiline) control.type = options.type || 'text';
  if (options.placeholder) control.placeholder = options.placeholder;
  if (options.required) control.required = true;
  append(wrap, caption, control);
  return { wrap, control };
}

function form(title, description, fields, submitLabel, submit, className = '') {
  const panel = card(className);
  panel.append(sectionHead(title, description));
  const formEl = make('form', null, 'form-grid');
  for (const item of fields) formEl.append(item?.wrap || item);
  const actions = make('div', null, 'form-actions span-two');
  const submitButton = make('button', submitLabel, 'button primary'); submitButton.type = 'submit';
  submitButton.disabled = state.bootstrap?.readOnly === true;
  actions.append(submitButton);
  formEl.append(actions);
  formEl.addEventListener('submit', async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(formEl).entries());
    try { await submit(values); formEl.reset(); }
    catch {}
  });
  panel.append(formEl);
  return panel;
}

function renderProjects() {
  const projects = state.projects || [];
  append(pageRoot, intro(state.bootstrap?.sourceReadOnly
    ? 'DEV inventerar lokala Git-projekt och registrerar dem i sitt eget datalager. Grenar för DEV/PROD är okända tills de anges.'
    : 'Projekt läggs till uttryckligen. Grenar för DEV/PROD är lokala Git-ref-kontroller; de bevisar inte att en revision har driftsatts.'));
  if (state.bootstrap?.sourceReadOnly) pageRoot.append(button('Inventera lokala projekt igen', async () => {
    try { const result = await post('/api/dev/discover'); state.projects = await request('/api/projects'); renderPage(); showNotice(`${result.projectsAdded} nya projekt och ${result.worktreesAdded} nya worktrees registrerade i DEV.`); }
    catch {}
  }));
  const split = make('div', null, 'grid two');
  const name = field('Projekt-ID', 'id', { placeholder: 'matrik', required: true });
  const label = field('Visningsnamn', 'name', { placeholder: 'Matrik', required: true });
  const repoPath = field('Git-repository', 'path', { placeholder: '/home/user/projects/repo', required: true, span: true });
  const dev = field('Kanonisk utvecklingsgren', 'developmentBranch', { placeholder: 'codex/project-development' });
  const prod = field('Produktionsgren', 'productionBranch', { placeholder: 'main' });
  split.append(form('Registrera projekt', 'Lokal konfiguration; ingen remote hämtas.', [name, label, repoPath, dev, prod], 'Lägg till projekt', async values => {
    await post('/api/projects', { id: values.id, name: values.name, path: values.path,
      developmentBranch: values.developmentBranch || null, productionBranch: values.productionBranch || null });
    state.projects = await request('/api/projects');
    renderPage();
  }));
  const panel = card();
  panel.append(sectionHead('Registrerade projekt', `${projects.length} projekt`));
  if (!projects.length) panel.append(empty('Lägg till ett projekt för att inventera dess worktrees.'));
  for (const project of projects) {
    const row = make('div', null, 'thread-row');
    const copy = make('div');
    append(copy, make('div', project.name, 'title-line'), make('div', project.id, 'meta-line'),
      make('div', project.path, 'mono'), make('div', `DEV: ${project.developmentBranch || 'okänd'} · PROD: ${project.productionBranch || 'okänd'}`, 'meta-line'));
    append(row, copy, pill(project.quireAdapter === 'disabled' ? 'Quire frånkopplad' : project.quireAdapter || 'Quire ej ansluten', 'dim'));
    panel.append(row);
  }
  split.append(panel);
  pageRoot.append(split);
}

function availableTasks(projectId) {
  const tasks = state.tasks?.tasks || [];
  const reservations = state.tasks?.reservations || [];
  return tasks.filter(task => task.projectId === projectId && !['done', 'cancelled'].includes(task.status) &&
    !reservations.some(reservation => reservation.taskId === task.id && ['active', 'needs-review'].includes(reservation.status)));
}

function renderWorktrees() {
  append(pageRoot, intro('Worktrees läses från `git worktree list` och status hämtas från Git. Codex fortsätter att äga skapande och radering av sina worktrees.'));
  const callout = make('div', null, 'callout');
  callout.textContent = 'Reservationer samordnar arbete mellan kontrollcentrets användare. De skapar inget tekniskt skrivskydd och får inte frigöras automatiskt. Cleanup-funktionen visar endast granskningskandidater.';
  pageRoot.append(callout);
  const projects = state.projects || [];
  if (projects.length) {
    const project = make('select'); project.name = 'projectId'; project.required = true;
    for (const item of projects) { const option = make('option', item.name); option.value = item.id; project.append(option); }
    const projectField = make('div', null, 'field'); append(projectField, make('label', 'Projekt'), project);
    const worktreePath = field('Worktree-katalog', 'path', { placeholder: '/path/to/codex/worktree', required: true });
    const task = make('select'); task.name = 'taskId';
    const noTask = make('option', 'Ingen uppgift ännu'); noTask.value = ''; task.append(noTask);
    for (const item of state.tasks?.tasks || []) { const option = make('option', `${item.id} · ${item.title}`); option.value = item.id; task.append(option); }
    const taskField = make('div', null, 'field'); append(taskField, make('label', 'Koppla uppgift'), task);
    pageRoot.append(form('Registrera befintlig worktree', 'Katalogen måste redan vara en worktree för projektets Git-common-dir.', [projectField, worktreePath, taskField], 'Registrera', async values => {
      await post('/api/worktrees/register', { projectId: values.projectId, path: values.path, taskId: values.taskId || null });
      await loadPageData('worktrees'); renderPage();
    }));
  }
  const toolbar = make('div', null, 'toolbar');
  if (state.bootstrap?.sourceReadOnly) {
    const select = make('select'); select.setAttribute('aria-label', 'Projekt för worktrees');
    for (const project of projects) { const option = make('option', project.name); option.value = project.id; select.append(option); }
    select.value = state.devProjectId || '';
    select.addEventListener('change', async () => { state.devProjectId = select.value; await loadWorktrees(); renderPage(); });
    toolbar.append(select);
  }
  const checkbox = make('input'); checkbox.type = 'checkbox'; checkbox.checked = state.worktreeDisk;
  checkbox.addEventListener('change', async () => { state.worktreeDisk = checkbox.checked; await loadWorktrees(); renderPage(); });
  const label = make('label', 'Mät storlek med du (inkluderar ignorerade filer)', 'check-row'); append(label, checkbox);
  append(toolbar, label, button('Uppdatera worktrees', async () => { await loadWorktrees(); renderPage(); }, { small: true }));
  pageRoot.append(toolbar);
  if (state.bootstrap?.sourceReadOnly && state.worktrees?.branchView) {
    const view = state.worktrees.branchView;
    const details = make('details', null, 'card');
    details.append(make('summary', view.available ? `Git-brancher · ${view.branches.length}` : 'Git-brancher är okända'));
    for (const branch of view.branches) {
      details.append(make('div', `${branch.name} · ${branch.remote ? 'remote' : 'lokal'} · ${branch.head.slice(0, 8)}${branch.upstream ? ` · följer ${branch.upstream}` : ''}`, 'mono'));
    }
    pageRoot.append(details);
  }
  const list = card();
  const values = state.worktrees?.worktrees || [];
  list.append(sectionHead('Git worktrees', `${values.length} worktrees · ${formatTime(state.worktrees?.generatedAt)}`));
  if (!values.length) list.append(empty(projects.length ? 'Inga worktrees hittades.' : 'Lägg först till ett projekt.'));
  for (const worktree of values) {
    const row = make('div', null, 'worktree-card');
    const info = make('div');
    const title = make('div', null, 'title-line');
    append(title, make('strong', worktree.branch || '(detached HEAD)'), pill(worktree.status, worktree.status === 'clean' ? 'good' : worktree.status === 'dirty' ? 'warn' : 'dim'));
    append(info, title, make('div', `${worktree.projectName} · ${worktree.changes?.trackedChanges ?? '?'} ändrade · ${worktree.changes?.untrackedFiles ?? '?'} ospårade · HEAD ${worktree.head?.slice(0, 8) || 'okänd'}`, 'meta-line'),
      make('div', worktree.path, 'mono'));
    append(info, make('div', `DEV: ${worktree.integration?.development?.state || 'unknown'} · PROD: ${worktree.integration?.production?.state || 'unknown'} · Storlek: ${formatDuration(worktree.disk?.bytes)}`, 'meta-line'));
    if (worktree.reservation) append(info, make('div', `Reservation ${worktree.reservation.id} · ${worktree.reservation.status} · ${worktree.reservation.taskId || 'utan uppgift'}`, 'meta-line'));
    if (worktree.cleanup?.candidateForManualReview) append(info, make('div', 'Möjlig granskningskandidat · borttagning ej tillgänglig', 'meta-line'));
    const controls = make('div', ''); controls.className = 'stack';
    if (worktree.reservation) {
      append(controls, button('Check-in', async () => { try { await post(`/api/reservations/${encodeURIComponent(worktree.reservation.id)}/check-in`, {}); } catch {} }, { small: true }),
        button('Frigör reservation', async () => {
          if (!await confirmDialog(`Frigöra reservation ${worktree.reservation.id}? Uppgiften markeras inte som färdig.`,{confirmLabel:"Frigör"})) return;
          try { await post(`/api/reservations/${encodeURIComponent(worktree.reservation.id)}/release`, { confirmation: worktree.reservation.id }); } catch {}
        }, { small: true, kind: 'danger' }));
    } else {
      const taskSelect = make('select'); taskSelect.setAttribute('aria-label', `Uppgift för ${worktree.branch || worktree.path}`);
      const none = make('option', 'Endast worktree'); none.value = ''; taskSelect.append(none);
      for (const task of availableTasks(worktree.projectId)) { const option = make('option', `${task.id} · ${task.title}`); option.value = task.id; taskSelect.append(option); }
      const reserve = button('Reservera', async () => {
        try { await post(`/api/worktrees/${encodeURIComponent(worktree.id)}/reserve`, {
          taskId: taskSelect.value || null,
          owner: { threadId: null, instanceId: null },
        }); } catch {}
      }, { kind: 'primary', small: true });
      append(controls, taskSelect, reserve);
    }
    append(row, info, controls);
    list.append(row);
  }
  pageRoot.append(list);
}

function renderTasks() {
  const projects = state.projects || [];
  const tasks = state.tasks?.tasks || [];
  append(pageRoot, intro('En avslutad Codex-körning ändrar inte uppgiftsstatus till färdig. Slutförande är ett separat, uttryckligt projektbeslut.'));
  if (projects.length) {
    const projectSelect = make('select'); projectSelect.name = 'projectId'; projectSelect.required = true;
    for (const project of projects) { const option = make('option', project.name); option.value = project.id; projectSelect.append(option); }
    const projectField = make('div', null, 'field'); append(projectField, make('label', 'Projekt'), projectSelect);
    const taskId = field('Uppgifts-ID', 'id', { placeholder: 'issue-123', required: true });
    const title = field('Titel', 'title', { placeholder: 'Implementera funktionen', required: true });
    const quire = field('Quire-ID', 'quireId', { placeholder: 'valfritt' });
    const priority = make('select'); priority.name = 'priority';
    for (const item of ['normal', 'high', 'urgent', 'low']) { const option = make('option', item); option.value = item; priority.append(option); }
    const priorityField = make('div', null, 'field'); append(priorityField, make('label', 'Prioritet'), priority);
    const description = field('Beskrivning', 'description', { multiline: true, span: true });
    pageRoot.append(form('Skapa utvecklingsuppgift', 'Lokalt register; Quire är endast ett fält och inga Quire-ändringar skickas.', [projectField, taskId, title, quire, priorityField, description], 'Skapa uppgift', async values => {
      await post('/api/tasks', { id: values.id, projectId: values.projectId, title: values.title,
        description: values.description, quireId: values.quireId || null, priority: values.priority });
      await loadPageData('tasks'); renderPage();
    }));
  }
  const panel = card();
  panel.append(sectionHead('Utvecklingsuppgifter', `${tasks.length} uppgifter`));
  if (!tasks.length) panel.append(empty(projects.length ? 'Inga uppgifter registrerade.' : 'Lägg först till ett projekt.'));
  const threadChoices = (state.threads?.threads || []).slice(0, 300);
  for (const task of tasks) {
    const row = make('div', null, 'task-row');
    const info = make('div');
    const projectName = projects.find(project => project.id === task.projectId)?.name || 'Projekt okänt';
    append(info, make('div', task.title, 'title-line'), make('div', `${task.id} · ${projectName} · ${task.priority} · ${task.quireId ? `Quire ${task.quireId}` : 'Quire okänd'}`, 'meta-line'));
    const worktree = (state.tasks?.worktrees || []).find(item => item.id === task.worktreeId);
    append(info, make('div', worktree ? `${worktree.branch || '(detached)'} · ${worktree.path}` : 'Ingen worktree kopplad', 'mono'));
    const activeReservation = (state.tasks?.reservations || []).find(item => item.taskId === task.id && ['active', 'needs-review'].includes(item.status));
    if (activeReservation) append(info, make('div', `Reservation ${activeReservation.id} · ${activeReservation.status} · senast bekräftad ${formatTime(activeReservation.lastConfirmedAt)}`, 'meta-line'));
    const controls = make('div', null, 'stack');
    append(controls, pill(task.status, task.status === 'in-progress' ? 'good' : task.status === 'blocked' ? 'bad' : task.status === 'review' ? 'warn' : 'dim'));
    if (task.worktreeId && task.status !== 'done' && task.status !== 'cancelled') append(controls,
      button('Återuppta reservation', async () => {
        try { const result = await post(`/api/tasks/${encodeURIComponent(task.id)}/resume`, { owner: {} });
          showNotice(`Reservation redo · ${result.worktree.path}`); } catch {}
      }, { small: true, disabled: Boolean(activeReservation), title: activeReservation ? 'En aktiv reservation finns redan.' : '' }));
    if (task.status === 'in-progress' && !activeReservation) append(controls,
      button('Begär granskning', async () => {
        const reason = await promptDialog('Sammanfatta resultatet för granskning:', 'Resultat klart för manuell granskning.');
        if (reason === null) return;
        try { await post(`/api/tasks/${encodeURIComponent(task.id)}/status`, { status: 'review', reason }); } catch {}
      }, { small: true }));
    if (task.status === 'review') append(controls,
      button('Markera färdig', async () => {
        const confirmation = await promptDialog(`Skriv DONE ${task.id} för att markera uppgiften som färdig:`);
        if (confirmation === null) return;
        try { await post(`/api/tasks/${encodeURIComponent(task.id)}/status`, { status: 'done', confirmation }); } catch {}
      }, { small: true, kind: 'primary' }));
    if (threadChoices.length) {
      const select = make('select'); select.setAttribute('aria-label', `Länka Codex-tråd till ${task.id}`);
      const emptyOption = make('option', 'Välj tråd'); emptyOption.value = ''; select.append(emptyOption);
      for (const thread of threadChoices) { const option = make('option', `${thread.title || 'Namnlös tråd'} · ${thread.instanceName}`); option.value = thread.id; select.append(option); }
      append(controls, select, button('Länka tråd', async () => { if (!select.value) return; try { await post(`/api/tasks/${encodeURIComponent(task.id)}/link-thread`, { threadId: select.value }); } catch {} }, { small: true }));
    }
    append(row, info, controls);
    panel.append(row);
  }
  pageRoot.append(panel);
}

function renderQueue() {
  const ready = state.queue || [];
  append(pageRoot, intro('Kön visar lokala uppgifter som saknar väntande beroenden. Den startar inte Codex eller ändrar Quire.'));
  const panel = card(); panel.append(sectionHead('Redo för arbete', `${ready.length} uppgifter`));
  if (!ready.length) panel.append(empty('Inga uppgifter uppfyller kövillkoren.'));
  for (const task of ready) {
    const row = make('div', null, 'task-row');
    const projectName = state.projects?.find(project => project.id === task.projectId)?.name || 'Projekt okänt';
    const info = make('div');
    append(info, make('div', task.title, 'title-line'), make('div', `${task.id} · ${projectName} · ${task.priority} · ${task.dependsOn.length} beroenden klara`, 'meta-line'));
    append(row, info, pill(task.quireId ? `Quire ${task.quireId}` : 'Lokal uppgift', 'info'));
    panel.append(row);
  }
  pageRoot.append(panel);
}

function renderSettings() {
  const snapshot = state.snapshot;
  append(pageRoot, intro('Kontrollcentrets inställningar, datakällor och verifieringsgränser. Den här utvecklingsversionen körs endast lokalt.'));
  const status = card(); status.append(sectionHead('Tjänstestatus', 'Lokal process och informationskällor'));
  const grid = make('div', null, 'health-grid');
  const facts = [
    ['Serverläge', state.bootstrap?.readOnly ? 'Skrivskyddad förhandsvisning' : 'Lokala åtgärder tillgängliga'],
    ['Instansövervakning', state.bootstrap?.mode || 'Okänd'],
    ['Lässtatus', 'Okänd · DB-kvitton är interna och Desktop-paritet är inte verifierad'],
    ['Väntan på godkännande', 'Okänd · ingen verifierad koppling till befintlig Desktop App Server'],
    ['Trådlänk till profil', 'Avstängd · samtidig profilroutning ej verifierad'],
    ['Worktree-radering', 'Ej implementerad'],
    ['Quire', 'Adapter ej ansluten · ingen remote mutation'],
    ['Tjänsteadress', location.origin],
    ['Senaste statusuppdatering', formatTime(snapshot?.generatedAt)],
  ];
  for (const [key, value] of facts) append(grid, make('strong', key), make('span', value));
  status.append(grid);
  const observers = card(); observers.append(sectionHead('Rollout-observatörer', 'En separat, lokal statusfil per Codex-hem.'));
  for (const observer of snapshot?.observer || []) {
    const item = make('div', null, 'thread-row');
    append(item, make('div', observer.instanceId, 'title-line'), pill(observer.observer?.healthy ? 'Färsk heartbeat' : 'Okänd / inaktuell', observer.observer?.healthy ? 'good' : 'warn'));
    observers.append(item);
  }
  const quota = make('div', null, 'callout info');
  quota.textContent = 'Konton och kvoter visas från befintlig lokalt cachad status. Kontobyte använder codex-instance:s befintliga verifierade väg.';
  pageRoot.append(status, observers, quota);
}

function renderPage() {
  pageRoot.replaceChildren();
  switch (state.page) {
    case 'overview': renderOverview(); break;
    case 'instances': renderInstances(); break;
    case 'accounts': renderAccounts(); break;
    case 'threads': renderThreads(); break;
    case 'projects': renderProjects(); break;
    case 'worktrees': renderWorktrees(); break;
    case 'tasks': renderTasks(); break;
    case 'queue': renderQueue(); break;
    case 'settings': renderSettings(); break;
    default: state.page = 'overview'; renderOverview();
  }
}

async function loadWorktrees() {
  const query = new URLSearchParams();
  if (state.worktreeDisk) query.set('disk', '1');
  if (state.bootstrap?.sourceReadOnly && state.devProjectId) query.set('project', state.devProjectId);
  state.worktrees = await request(`/api/worktrees${query.size ? `?${query}` : ''}`);
}

async function loadPageData(page) {
  try {
    if (page === 'projects') state.projects = await request('/api/projects');
    if (page === 'worktrees') {
      [state.projects, state.tasks] = await Promise.all([request('/api/projects'), request('/api/tasks')]);
      if (state.bootstrap?.sourceReadOnly && !state.devProjectId) {
        state.devProjectId = (state.projects.find(project => project.name === 'codex-status') || state.projects[0])?.id || null;
      }
      await loadWorktrees();
    }
    if (page === 'tasks' || page === 'queue') {
      [state.projects, state.tasks] = await Promise.all([request('/api/projects'), request('/api/tasks')]);
      state.threads = await request('/api/threads').catch(() => state.threads);
      if (page === 'queue') state.queue = await request('/api/queue');
    }
    if (page === 'threads') state.threads = await request('/api/threads');
    if (page === 'accounts') state.accountView = await request('/api/accounts');
    if (page === 'overview' || page === 'instances' || page === 'settings' || page === 'accounts') state.snapshot = await request('/api/overview');
    if (state.page === page && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) renderPage();
  } catch (error) { showNotice(error.message || 'Data kunde inte läsas.', true); }
}

async function refreshAll() {
  try { state.snapshot = await request('/api/overview'); }
  catch (error) { showNotice(error.message || 'Status kunde inte läsas.', true); return; }
  if (['worktrees', 'tasks', 'queue', 'projects'].includes(state.page)) await loadPageData(state.page);
  else if (state.page === 'threads') {
    state.threads = await request('/api/threads').catch(() => state.threads);
    if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) renderPage();
  } else if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) renderPage();
  document.getElementById('updated-at').textContent = `Uppdaterad ${formatTime(state.snapshot?.generatedAt)}`;
}

async function start() {
  try {
    state.bootstrap = await request('/api/bootstrap');
    document.getElementById('service-dot').classList.add('online');
    document.getElementById('service-label').textContent = state.bootstrap.readOnly ? 'Skrivskyddad förhandsvisning' : 'Lokal tjänst aktiv';
    const mode = document.getElementById('mode-badge');
    mode.textContent = state.bootstrap.sourceReadOnly ? 'DEV · verkliga källor skrivskyddade' : state.bootstrap.readOnly ? 'Skrivskyddad' : 'Lokala åtgärder';
    mode.classList.add(state.bootstrap.sourceReadOnly || state.bootstrap.readOnly ? 'readonly' : 'local');
    if (state.bootstrap.sourceReadOnly) {
      document.title = 'Tenki DEV';
      document.querySelector('.brand strong').textContent = 'Tenki DEV';
      document.querySelector('.brand small').textContent = 'Separat datalager';
      document.getElementById('service-label').textContent = 'DEV · skrivskyddade källor';
    }
    renderNavigation();
    await refreshAll();
    await loadPageData(state.page);
    window.addEventListener('hashchange', () => navigate(location.hash.slice(1)));
    const events = new EventSource('/api/events');
    events.addEventListener('snapshot', event => {
      try { state.snapshot = JSON.parse(event.data); } catch { return; }
      document.getElementById('updated-at').textContent = `Uppdaterad ${formatTime(state.snapshot.generatedAt)}`;
      if (state.bootstrap.sourceReadOnly && state.page === 'threads') {
        void request('/api/threads').then(value => {
          state.threads = value;
          if (state.page === 'threads') renderThreadList();
        }).catch(error => showNotice(error.message, true));
      }
      if (state.bootstrap.sourceReadOnly && state.page === 'accounts') {
        state.accountView = state.snapshot.accountView;
        if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) renderPage();
      }
      if (['overview', 'instances', 'settings'].includes(state.page) && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) renderPage();
    });
    events.onerror = () => { document.getElementById('service-label').textContent = 'Återansluter…'; document.getElementById('service-dot').classList.remove('online'); };
    events.onopen = () => { document.getElementById('service-label').textContent = state.bootstrap.sourceReadOnly ? 'DEV · skrivskyddade källor' : state.bootstrap.readOnly ? 'Skrivskyddad förhandsvisning' : 'Lokal tjänst aktiv'; document.getElementById('service-dot').classList.add('online'); };
  } catch (error) {
    document.getElementById('service-label').textContent = 'Tjänsten svarar inte';
    document.getElementById('service-dot').classList.remove('online');
    pageRoot.append(make('div', `Kunde inte ansluta till Tenki: ${error.message}`, 'callout'));
  }
}

void start();
