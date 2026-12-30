import { defaultPreferences, limits, modelEffort } from '/preferences.js';
import { $, node, button, icon, iconButton, openDialog, setupUI, setTab, toast } from '/ui.js';

setupUI();
document.documentElement.classList.toggle('desktop', Boolean(window.desktopBoard));
let board = { runs: [], dotRoles: [], profiles: [], presets: [] };
const providerNames = { codex: 'Codex', opencode: 'OpenCode', dot: 'Dot' };
const pickedProfiles = new Set();
const profileSkills = new Set();
let editing;
let skillScope = 'task';
let libraryReady = false;
let boardVersion = '';
let runtime;
let current;
let page = 'compose';
let customModels = [];
let skillCatalog = [];
let chatMessages = [];
let earlierMessages = [];
let chatMore = false;
let chatOwner;
let preferences = defaultPreferences;
let suggestedSkills = [];
let suggestionTimer;
let suggestionVersion = 0;
let submitting = false;
const pickedModels = new Set();
const pickedRoles = new Set();
const pickedSkills = new Set();
const ignoredSkills = new Set();
const draftEfforts = new Map();
const settingsEfforts = new Map();
const effortNames = {
  none: 'Без рассуждения', minimal: 'Минимальный', low: 'Низкий', medium: 'Средний',
  high: 'Высокий', xhigh: 'Очень высокий', max: 'Максимальный', ultra: 'Ультра', persistent: 'Длительный',
};
const statusNames = {
  running: 'В работе', waiting: 'Ожидает Dot', blocked: 'Нужно действие',
  done: 'Готово', failed: 'Ошибка', queued: 'В очереди', skipped: 'Пропущено', cancelled: 'Остановлено',
};
const time = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' });

function messageText(tag, className, text) {
  const element = node(tag, className);
  let start = 0;
  for (const match of text.matchAll(/\*\*([^*\n]+)\*\*|`([^`\n]+)`/g)) {
    element.append(text.slice(start, match.index), node(match[1] ? 'strong' : 'code', null, match[1] || match[2]));
    start = match.index + match[0].length;
  }
  element.append(text.slice(start));
  return element;
}

function showError(id, text = '') {
  $(id).textContent = text;
  $(id).hidden = !text;
}

async function api(path, body) {
  const options = body === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  const response = await fetch(`/api/${path}`, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Запрос не выполнен.');
  return data;
}

function navigate(next, id) {
  const changedRun = next === 'run' && chatOwner !== id;
  if (page === 'settings') setAppearance(preferences);
  page = next;
  current = id;
  const views = { compose: 'compose', run: 'run-page', history: 'history-page', settings: 'settings-page' };
  for (const [name, element] of Object.entries(views)) $(element).hidden = next !== name;
  $('breadcrumb').textContent = { compose: 'Новая задача', run: 'Запуск команды',
    history: 'История запусков', settings: 'Настройки' }[next];
  for (const [view, name] of [['compose', 'show-compose'], ['history', 'show-history'],
    ['run', 'show-chat'], ['settings', 'show-settings']]) {
    const active = next === view;
    $(name).classList.toggle('active', active);
    if (active) $(name).setAttribute('aria-current', 'page');
    else $(name).removeAttribute('aria-current');
  }
  showError('run-error');
  showError('chat-error');
  if (changedRun) {
    chatOwner = id;
    chatMessages = [];
    earlierMessages = [];
    chatMore = false;
    $('chat-feed').replaceChildren();
    $('chat-text').value = '';
    $('chat-search').value = '';
    $('chat-reply').checked = preferences.chatReply;
  }
  if (next === 'settings') {
    fillSettings(preferences);
    $('settings-feedback').textContent = '';
  }
  renderRuns();
  if (next === 'run') refreshChat();
  window.scrollTo(0, 0);
}

function checkbox(text, checked, onChange, detail) {
  const label = node('label', 'choice');
  const input = node('input');
  input.type = 'checkbox';
  input.checked = checked;
  const description = node('span', null, text);
  if (detail) {
    description.append(node('small', null, detail));
    label.title = detail;
  }
  label.append(input, description);
  input.addEventListener('change', () => onChange(input.checked));
  return label;
}

function renderRoles() {
  $('roles').replaceChildren(...board.dotRoles.map((role) =>
    checkbox(role.name, pickedRoles.has(role.id), (checked) => {
      if (checked) pickedRoles.add(role.id);
      else pickedRoles.delete(role.id);
      renderPlan();
    }, role.brief)));
}

function renderModels() {
  const models = [...new Set([...(runtime?.models || []), ...customModels, ...pickedModels])];
  const datalist = models.map((model) => {
    const option = node('option');
    option.value = model;
    return option;
  });
  $('available-models').replaceChildren(...datalist);
  $('models').replaceChildren(...models.map((model) => checkbox(model, pickedModels.has(model), (checked) => {
    if (checked) pickedModels.add(model);
    else pickedModels.delete(model);
    showError('compose-error');
    renderPlan();
  })));
  if (!models.length) {
    $('models').append(node('p', 'muted', runtime ? 'Можно ввести известный ID модели вручную.' : 'Получаем список моделей…'));
  }
}

function renderPlan() {
  const openLead = $('lead').value === 'opencode';
  $('codex-model-row').hidden = openLead && !$('codex-advisor').checked;
  $('open-lead-row').hidden = !openLead;
  $('codex-advisor-row').hidden = !openLead;
  $('fallback-row').hidden = openLead;
  $('fallback-model').disabled = !$('fallback').checked;
  const model = $('codex-model').value.trim();
  renderEfforts('codex-effort', model, draftEfforts.get(model) ?? modelEffort(preferences.codexEfforts, model));
  drawRoster(openLead);
}

function renderEfforts(id, model, selected) {
  const control = $(id);
  const entry = runtime?.codexModels?.find((item) => item.id === model);
  const choices = entry?.efforts || [];
  const first = node('option', null, 'Из настроек Codex');
  first.value = '';
  control.replaceChildren(first, ...choices.map((level) => {
    const option = node('option', null, `${effortNames[level.id] || level.id} (${level.id})`);
    option.value = level.id;
    option.title = level.description;
    return option;
  }));
  control.disabled = !choices.length;
  control.value = choices.some((level) => level.id === selected) ? selected : '';
  $(`${id}-hint`).textContent = entry
    ? id === 'pref-codex-effort' ? 'Уровень запоминается отдельно для каждой модели.' : 'Доступные уровни из каталога Codex.'
    : 'Укажи модель из каталога, чтобы выбрать уровень.';
}

function statusBadge(element, status) {
  element.className = `status status-${status}`;
  element.textContent = statusNames[status] || status;
}

function renderRuns() {
  const term = $('history-filter').value.trim().toLowerCase();
  const state = $('history-status').value;
  const history = board.runs.filter((run) =>
    (!state || (state === 'active' ? !['done', 'cancelled'].includes(run.status) : run.status === state)) &&
    [run.project, run.goal, ...run.tasks.flatMap((task) => [task.name, task.model])].join(' ').toLowerCase().includes(term)
  ).map((run) => {
    const row = button('', 'history-row', () => navigate('run', run.id));
    const summary = node('span', 'history-summary');
    summary.append(node('b', null, run.name), node('span', null, run.goal));
    const badge = node('span');
    statusBadge(badge, run.status);
    row.append(summary, node('time', null, date.format(new Date(run.created))), badge);
    return row;
  });
  $('history').replaceChildren(...(history.length ? history : [node('p', 'muted', board.runs.length ? 'Запусков с этими параметрами нет.' : 'Запуски появятся после первой задачи.')]));
  $('recent').replaceChildren(...board.runs.slice(0, 4).map((run) => {
    const item = button(run.goal, 'recent-item', () => navigate('run', run.id));
    item.title = run.goal;
    const badge = node('i', `recent-dot status-${run.status}`);
    item.prepend(badge);
    item.classList.toggle('selected', current === run.id);
    return item;
  }));
  $('recent-block').hidden = !board.runs.length;
  const run = board.runs.find((item) => item.id === current);
  if (page === 'run' && run) renderRun(run);
}

function renderRun(run) {
  $('run-project').textContent = run.project;
  $('run-title').textContent = run.name;
  $('run-goal').textContent = run.goal;
  const skills = run.skills || [];
  $('run-skills').hidden = !skills.length;
  $('run-skills').replaceChildren(node('span', null, 'Навыки запуска'),
    ...skills.map((skill) => {
      const chip = node('span', 'skill-chip', shortSkill(skill.id));
      chip.title = skill.reason || 'Выбран вручную';
      return chip;
    }));
  statusBadge($('run-status'), run.status);
  $('stop').hidden = ['done', 'cancelled'].includes(run.status);
  const tasks = [...run.tasks, ...(run.chatTasks || [])];
  const dotWaiting = tasks.some((task) => task.status === 'waiting');
  $('handoff').hidden = !dotWaiting;
  if (run.dot && $('dot-message').dataset.batch !== run.dot.batch) {
    $('dot-message').value = run.dot.message;
    $('dot-message').dataset.batch = run.dot.batch;
    $('dot-json').value = '';
  }
  showError('dot-error', run.dot?.error);

  const previous = new Map($('tasks').dataset.run === run.id
    ? [...$('tasks').querySelectorAll('details')].map((detail) => [detail.dataset.id, detail.open])
    : []);
  const finalTask = run.tasks.at(-1);
  const rows = tasks.map((task) => {
    const row = node('article', 'task-row');
    const top = node('div', 'task-top');
    const provider = { codex: 'Codex', opencode: 'OpenCode', dot: 'Dots' }[task.provider];
    const badge = node('span');
    statusBadge(badge, task.status);
    const names = node('div');
    names.append(node('h3', null, task.name), node('p', null,
      task.participant ? 'Ответ в общем чате' :
        task === finalTask ? (task.mode === 'edit' ? 'Исполнение и проверка' : 'Итоговый отчёт') : provider));
    if ((task.model && task.model !== task.name) || task.effort) {
      const prefix = task.provider === 'dot' && !task.dotParametersReported ? 'Запрошено · ' : '';
      names.append(node('p', 'task-model', prefix + [task.model, task.effort && (effortNames[task.effort] || task.effort)]
        .filter(Boolean).join(' · ')));
    }
    const mark = node('span', 'provider-icon');
    mark.append(icon(task.provider));
    if (task.skills?.length) names.append(node('p', 'task-model', task.skills.map((skill) => skill.id).join(', ')));
    top.append(mark, names, badge);
    row.append(top);
    if (task.error) row.append(node('p', 'error task-error', task.error));
    if (task.report) {
      const report = node('details', 'report');
      report.dataset.id = task.id;
      report.open = previous.get(task.id) ?? false;
      report.append(node('summary', null, 'Отчёт'), messageText('div', 'report-text', task.report));
      if (task.sessionId) report.append(node('p', 'task-model', `Сессия CLI · ${task.sessionId}`));
      if (task.provider === 'dot') report.append(node('p', 'task-model',
        task.dotAgentId ? `ID по данным Dot · ${task.dotAgentId}` : 'Dot не передал ID агента.'));
      row.append(report);
    }
    if (['failed', 'waiting'].includes(task.status)) {
      const actions = node('div', 'row-actions');
      if (task.status === 'failed') actions.append(button('Повторить', 'quiet', () => updateRun('retry', task.id)));
      if (task !== finalTask || task.quota) actions.append(button('Пропустить', 'text-btn', () => updateRun('skip', task.id)));
      row.append(actions);
    }
    return row;
  });
  $('tasks').dataset.run = run.id;
  $('tasks').replaceChildren(...rows);
  $('progress').textContent = `${tasks.filter((task) => task.status === 'done').length} / ${tasks.length}`;
  const chosen = $('chat-target').value;
  $('chat-target').replaceChildren(node('option', null, 'Вся команда'), ...run.tasks.map((task) => {
    const option = node('option', null, task.name);
    option.value = task.id;
    return option;
  }));
  $('chat-target').options[0].value = '';
  $('chat-target').value = run.tasks.some((task) => task.id === chosen) ? chosen : '';
  $('chat-reply').disabled = run.cancelled === true;
  $('events').replaceChildren(...[...run.events].reverse().map((entry) => {
    const item = node('li');
    item.append(node('time', null, time.format(new Date(entry.at))), node('span', null, entry.text));
    return item;
  }));
}

let refreshing;
function refreshBoard(force = false) {
  if (refreshing) return force ? refreshing.then(() => refreshBoard(true)) : refreshing;
  refreshing = loadBoard().finally(() => { refreshing = null; });
  return refreshing;
}

async function loadBoard() {
  try {
    const latest = await api('board?revision=' + boardVersion);
    if (!latest) return;
    const initialize = !boardVersion;
    boardVersion = latest.revision;
    board = latest;
    const updated = latest.preferences || defaultPreferences;
    if (JSON.stringify(updated) !== JSON.stringify(preferences) || initialize) applyPreferences(updated, initialize);
    if (initialize) {
      renderRoles();
      const previous = board.runs[0];
      $('project').value = previous?.project || localStorage.getItem('agent-board-project') || '';
      if (previous && new URLSearchParams(location.search).has('chat')) {
        openChat(previous.id);
      } else if (previous && !['done', 'cancelled'].includes(previous.status)) {
        navigate('run', previous.id);
      }
    }
    $('project-list').replaceChildren(...[...new Set(board.runs.map((r) => r.project))].map((project) => new Option(project, project)));
    renderProfiles();
    renderPresets();
    renderPlan();
    renderRuns();
    if (page === 'run') refreshChat();
  } catch (error) {
    showError(page === 'run' ? 'run-error' : 'compose-error', error.message);
  }
}

async function refreshRuntime(update = false) {
  $('refresh-models').disabled = true;
  try {
    runtime = await api('runtime', update ? {} : undefined);
    for (const [provider, prefix] of [['codex', 'codex'], ['opencode', 'open']]) {
      $(`${prefix}-connection`).textContent = runtime[provider] ? 'Найден' : 'Не найден';
      $(`${prefix}-connection`).title = runtime[provider] || '';
      $(`${prefix}-indicator`).classList.toggle('ready', Boolean(runtime[provider]));
    }
    if (runtime.modelError) $('open-connection').title = runtime.modelError;
    if (runtime.codexModels?.length) {
      $('codex-models').replaceChildren(...runtime.codexModels.map((model) => {
        const option = node('option', null, model.name);
        option.value = model.id;
        return option;
      }));
    }
    renderModels();
    renderPlan();
    renderSettingsControls();
    if ($('profile-dialog').open) updateProfileFields($('profile-effort').value);
  } catch (error) {
    showError('compose-error', error.message);
  } finally {
    $('refresh-models').disabled = false;
  }
}

async function updateRun(action, task) {
  showError('run-error');
  try {
    await api(action, { id: current, task });
    await refreshBoard(true);
  } catch (error) {
    showError('run-error', error.message);
  }
}

$('show-compose').addEventListener('click', () => navigate('compose'));
$('show-history').addEventListener('click', () => navigate('history'));
$('show-settings').addEventListener('click', () => navigate('settings'));
function openChat(id) {
  navigate('run', id);
  $('project-chat').focus({ preventScroll: true });
  $('project-chat').scrollIntoView();
}
$('show-chat').addEventListener('click', () => {
  const run = board.runs.find((item) => item.id === current) || board.runs[0];
  if (!run) return toast('Чат проекта появится после первого запуска.');
  openChat(run.id);
});
$('refresh-models').addEventListener('click', () => refreshRuntime(true));
$('stop').addEventListener('click', () => updateRun('stop'));
$('toggle-roles').addEventListener('click', () => {
  const all = pickedRoles.size === board.dotRoles.length;
  pickedRoles.clear();
  if (!all) board.dotRoles.forEach((role) => pickedRoles.add(role.id));
  renderRoles();
  renderPlan();
});
for (const id of ['lead', 'codex-model', 'open-lead', 'edit', 'codex-advisor', 'fallback']) {
  $(id).addEventListener('input', renderPlan);
}
$('codex-effort').addEventListener('change', () => {
  draftEfforts.set($('codex-model').value.trim(), $('codex-effort').value);
});
$('goal').addEventListener('input', () => {
  $('goal-length').textContent = `${$('goal').value.length} / 3000`;
  requestSuggestions();
});
$('auto-skills').addEventListener('change', requestSuggestions);
$('reset-suggestions').addEventListener('click', () => {
  ignoredSkills.clear();
  requestSuggestions();
});

function addModel() {
  const model = $('model-input').value.trim();
  if (!/^[\w.-]+\/[\w./:@#-]{1,140}$/.test(model)) {
    return showError('team-error', 'Введи ID модели в формате provider/model.');
  }
  customModels = [...new Set([...customModels, model])];
  pickedModels.add(model);
  $('model-input').value = '';
  showError('team-error');
  showError('compose-error');
  renderModels();
  renderPlan();
}

$('add-model').addEventListener('click', addModel);
$('model-input').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  addModel();
});

$('plan').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('compose-error');
  if (submitting || $('start').disabled) return;
  submitting = true;
  renderPlan();
  const project = $('project').value.trim();
  const provider = $('lead').value;
  try {
    const run = await api('runs', {
      project, goal: $('goal').value,
      lead: { provider, model: $(provider === 'codex' ? 'codex-model' : 'open-lead').value.trim() },
      models: extraModels(), dotRoles: [...pickedRoles], profiles: [...pickedProfiles],
      edit: $('edit').checked, codexAdvisor: $('codex-advisor').checked,
      codexModel: $('codex-model').value.trim(), skills: [...pickedSkills],
      codexEffort: $('codex-effort').value,
      autoSkills: $('auto-skills').checked, ignoredSkills: [...ignoredSkills],
      fallback: $('fallback').checked, fallbackModel: $('fallback-model').value.trim(),
    });
    localStorage.setItem('agent-board-project', project);
    navigate('run', run.id);
    await refreshBoard(true);
  } catch (error) {
    showError('compose-error', error.message);
  } finally {
    submitting = false;
    renderPlan();
  }
});

$('reuse').addEventListener('click', () => {
  const run = board.runs.find((item) => item.id === current);
  const lead = run.tasks.find((task) => task.id === run.initialLead) || run.tasks.at(-1);
  $('project').value = run.project;
  $('goal').value = run.goal;
  $('goal').dispatchEvent(new Event('input'));
  $('lead').value = lead.provider;
  $(lead.provider === 'codex' ? 'codex-model' : 'open-lead').value = lead.model;
  $('edit').checked = lead.mode === 'edit';
  $('fallback').checked = run.fallbackModel != null;
  $('fallback-model').value = run.fallbackModel || '';
  const advisors = run.tasks.filter((task) => task.mode === 'review' && !task.profileId);
  pickedProfiles.clear();
  const used = run.tasks.filter((task) => task.profileId);
  for (const task of used) if (board.profiles.some((item) => item.id === task.profileId)) pickedProfiles.add(task.profileId);
  if (pickedProfiles.size !== used.length) toast('Удалённые профили не добавлены. Проверь состав команды.');
  $('codex-advisor').checked = advisors.some((task) => task.provider === 'codex');
  const codexTask = lead.provider === 'codex' ? lead : advisors.find((task) => task.provider === 'codex');
  if (lead.provider !== 'codex') $('codex-model').value = codexTask?.model || '';
  draftEfforts.clear();
  if (codexTask?.model) draftEfforts.set(codexTask.model, codexTask.effort || '');
  pickedModels.clear();
  pickedRoles.clear();
  pickedSkills.clear();
  ignoredSkills.clear();
  $('auto-skills').checked = run.autoSkills ?? preferences.autoSkills;
  for (const skill of run.skills || []) if (skill.source !== 'auto') pickedSkills.add(skill.id);
  for (const skill of run.ignoredSkills || []) ignoredSkills.add(skill);
  for (const task of advisors) {
    if (task.provider === 'opencode') pickedModels.add(task.model);
    if (task.provider === 'dot') pickedRoles.add(task.id);
  }
  navigate('compose');
  renderModels();
  renderRoles();
  renderSkills();
  renderPlan();
  requestSuggestions();
});

$('copy-dot').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('dot-message').value);
    $('copy-dot').textContent = 'Сообщение скопировано';
    setTimeout(() => { $('copy-dot').textContent = 'Скопировать сообщение'; }, 1800);
  } catch {
    $('dot-message').closest('details').open = true;
    $('dot-message').select();
  }
});

$('import').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('run-error');
  try {
    let report;
    try {
      report = JSON.parse($('dot-json').value.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      throw new Error('Вставь корректный JSON с отчётами из чата Dot.');
    }
    await api('dot', { id: current, report });
    $('dot-json').value = '';
    await refreshBoard(true);
  } catch (error) {
    showError('run-error', error.message);
  }
});

async function loadRepositories() {
  $('github-status').textContent = 'Получаем репозитории…';
  try {
    const result = await api('github');
    $('github-repositories').replaceChildren(...result.repositories.map(({ slug }) => {
      const option = node('option');
      option.value = slug;
      return option;
    }));
    $('github-status').textContent = result.repositories.length
      ? `Доступно в каталоге: ${result.repositories.length}. Можно ввести другой репозиторий по имени.`
      : 'Введи полный адрес или имя репозитория. Git использует доступ твоей учётной записи.';
  } catch (error) {
    $('github-status').textContent = error.message;
  }
}

$('github-toggle').addEventListener('click', () => {
  $('github-picker').hidden = !$('github-picker').hidden;
  if (!$('github-picker').hidden) {
    $('github-repository').focus();
    loadRepositories();
  }
});
$('github-checkout').addEventListener('click', async () => {
  const repository = $('github-repository').value.trim();
  if (!repository) return $('github-repository').focus();
  $('github-checkout').disabled = true;
  $('github-status').textContent = 'Открываем рабочую копию…';
  try {
    const result = await api('github/checkout', { repository });
    $('project').value = result.project;
    $('github-picker').hidden = true;
    toast('Рабочая копия подключена.');
  } catch (error) {
    $('github-status').textContent = error.message;
  } finally {
    $('github-checkout').disabled = false;
  }
});
$('github-repository').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('github-checkout').click();
  }
});

function extraModels() {
  return [...pickedModels].filter((model) => $('lead').value !== 'opencode' || model !== $('open-lead').value.trim());
}

function drawRoster(openLead) {
  const withCodex = openLead && $('codex-advisor').checked;
  const advisors = extraModels();
  const profiles = board.profiles.filter((item) => pickedProfiles.has(item.id));
  const dots = pickedRoles.size + profiles.filter((item) => item.provider === 'dot').length;
  const total = 1 + Number(withCodex) + advisors.length + pickedRoles.size + profiles.length;
  const local = total - dots - 1;
  const leader = $('lead').value;
  const model = $(openLead ? 'open-lead' : 'codex-model').value.trim();
  const effort = !openLead && $('codex-effort').value;
  const edit = $('edit').checked;
  const rows = [];
  function row(provider, title, caption, info, change, badge = '') {
    const item = button('', 'roster-row', change);
    const mark = node('span', 'provider-icon');
    mark.append(icon(provider));
    const name = node('span', 'roster-name');
    name.append(node('b', null, title));
    if (badge) name.append(node('span', 'badge', badge));
    if (caption) name.append(node('small', null, caption));
    const status = node('span', 'roster-info', info);
    item.append(mark, name, status, icon('right'));
    rows.push(item);
  }
  const formatModel = (slug) => runtime?.codexModels?.find((item) => item.id === slug)?.name || slug;
  const mainInfo = [formatModel(model) || 'По умолчанию', effort && effortNames[effort]].filter(Boolean).join(' · ');
  row(leader, providerNames[leader], '', mainInfo, () => openDialog('lead-picker'), 'Ведущий');
  if (withCodex) row('codex', 'Codex', '', formatModel($('codex-model').value) || 'По умолчанию',
    () => openDialog('lead-picker'), 'Анализ');
  if (!openLead || advisors.length) row('opencode', 'OpenCode', '',
    advisors.length ? `Выбрано моделей · ${advisors.length}` : 'Выбрать модели', () => openTeam('open-tab'));
  row('dot', 'Dot', '', pickedRoles.size ? `Выбрано ролей · ${pickedRoles.size}` : 'Выбрать роли',
    () => openTeam('dot-tab'), '6.2 Astra · Ultra');
  for (const profile of profiles) {
    row(profile.provider, profile.name, '', [formatModel(profile.model), effortNames[profile.effort]].filter(Boolean).join(' · ') || 'По умолчанию',
      () => editProfile(profile), providerNames[profile.provider]);
    const line = node('div', 'custom-line');
    line.append(rows.pop(), iconButton('close', `Убрать ${profile.name} из команды`, () => {
      pickedProfiles.delete(profile.id);
      renderProfiles();
      renderPlan();
    }));
    rows.push(line);
  }
  $('roster').replaceChildren(...rows);
  $('roster').classList.toggle('has-custom', profiles.length > 0);
  $('steps').textContent = [local && `Анализ (${local})`, dots && `Dot (${dots})`, edit ? 'Правки и проверка' : 'Итоговый отчёт'].filter(Boolean).join('  →  ');
  $('team-count').textContent = total;
  $('agent-count').textContent = `${total} / ${limits.team}`;
  $('nav-agents').textContent = total;
  $('toggle-roles').textContent = pickedRoles.size === board.dotRoles.length ? 'Снять выбор' : 'Выбрать все';
  $('permission-text').textContent = edit ? 'Правки разрешены' : 'Только отчёт';
  $('permission-text').parentElement.title = edit ? 'Нажми, чтобы запретить ведущему изменять проект' : 'Разрешить ведущему вносить правки в проект';
  $('lock-icon').replaceChildren(icon(edit ? 'compose' : 'lock'));
  const active = board.runs.find((run) => !['done', 'cancelled'].includes(run.status));
  $('active-run').hidden = !active;
  const error = total > limits.team ? `Лимит команды — ${limits.team} агента вместе с ведущим. Убери лишних помощников.` : '';
  if (!$('team-picker').open || error || $('team-error').textContent.startsWith('Лимит')) showError('team-error', error);
  const notice = error || (active ? 'Сначала заверши текущий запуск в чате.' :
    (dots ? 'После запуска передай сообщение своему Dot. Отчёты загрузятся из файла.' : ''));
  showError('plan-notice', notice);
  $('start').disabled = submitting || Boolean(active || error);
  $('start-label').textContent = submitting ? 'Запускаем…' : 'Запустить';
  $('start').title = notice;
}

function openTeam(tab = 'profiles-tab') {
  if (page !== 'compose') navigate('compose');
  $('profile-search').value = '';
  renderProfiles();
  setTab($('team-picker').querySelector('.tabs'), tab);
  openDialog('team-picker');
  renderPlan();
}
$('show-team').onclick = () => openTeam();
$('add-agent').onclick = () => openTeam();
$('history-filter').oninput = renderRuns;
$('history-status').onchange = renderRuns;
$('codex-effort').addEventListener('change', renderPlan);
if (window.desktopBoard) {
  $('browse').hidden = false;
  $('browse').onclick = async () => {
    try {
      const path = await window.desktopBoard.pickProject();
      if (path) $('project').value = path;
    } catch (error) { showError('compose-error', error.message); }
  };
}

function updateProfileFields(effort) {
  const provider = $('profile-provider').value;
  const field = $('profile-model');
  field.setAttribute('list', provider === 'codex' ? 'codex-models' : 'available-models');
  field.placeholder = provider === 'codex' ? 'Из настроек Codex' : 'provider/model или из настроек OpenCode';
  $('profile-dot').hidden = provider !== 'dot';
  $('profile-model-row').hidden = provider === 'dot';
  $('profile-effort-row').hidden = provider !== 'codex';
  renderEfforts('profile-effort', field.value.trim(), effort ?? modelEffort(preferences.codexEfforts, field.value.trim()));
  $('profile-skills').textContent = profileSkills.size ? `Личные навыки · ${profileSkills.size}` : '+ Личные навыки';
}

function editProfile(profile, clone = false) {
  editing = clone ? null : profile?.id;
  $('profile-title').textContent = editing ? 'Настроить агента' : 'Новый агент';
  $('save-profile').textContent = editing ? 'Сохранить' : 'Сохранить и добавить';
  $('profile-name').value = clone ? '' : profile?.name || '';
  const tab = $('team-picker').querySelector('.tabs').dataset.value;
  $('profile-provider').value = profile?.provider || ({ 'dot-tab': 'dot', 'open-tab': 'opencode' }[tab] || 'codex');
  $('profile-model').value = profile?.model || '';
  $('profile-brief').value = profile?.brief || '';
  profileSkills.clear();
  for (const skill of profile?.skills || []) profileSkills.add(skill);
  showError('profile-error');
  updateProfileFields(profile?.effort);
  openDialog('profile-dialog', 'profile-name');
}

$('new-profile').onclick = () => editProfile();
$('profile-provider').onchange = () => {
  $('profile-model').value = '';
  updateProfileFields();
};
$('profile-model').oninput = () => updateProfileFields();
$('profile-search').oninput = renderProfiles;
$('profile-form').onsubmit = async (event) => {
  event.preventDefault();
  $('save-profile').disabled = true;
  try {
    const item = await api('library', {
      kind: 'profile', id: editing || undefined, name: $('profile-name').value,
      provider: $('profile-provider').value, brief: $('profile-brief').value, model: $('profile-model').value.trim(),
      effort: $('profile-effort').value, skills: [...profileSkills],
    });
    if (!editing) pickedProfiles.add(item.id);
    $('profile-search').value = '';
    await refreshBoard(true);
    $('profile-dialog').close();
    setTab($('team-picker').querySelector('.tabs'), 'profiles-tab');
  } catch (error) {
    showError('profile-error', error.message);
  } finally { $('save-profile').disabled = false; }
};

function removeItem(kind, item) {
  $('remove-title').textContent = `Удалить «${item.name}»?`;
  $('remove-info').textContent = kind === 'profile'
    ? 'Агент исчезнет из сохранённых наборов. Уже запущенные задачи и отчёты сохранятся.'
    : 'Выбранные сейчас агенты и навыки останутся в задаче.';
  $('remove-confirm').onclick = async () => {
    try {
      await api('library', { kind, id: item.id, remove: true });
      if (kind === 'profile') pickedProfiles.delete(item.id);
      await refreshBoard(true);
      $('remove-dialog').close();
    } catch (error) { $('remove-info').textContent = error.message; }
  };
  openDialog('remove-dialog');
}

function renderProfiles() {
  const term = $('profile-search').value.toLowerCase().trim();
  $('profile-search').hidden = board.profiles.length < 6 && !term;
  const items = board.profiles.filter((item) => [item.name, item.model, item.provider, item.brief].join(' ').toLowerCase().includes(term));
  const rows = items.map((item) => {
    const row = node('div', 'choice-row');
    const info = [providerNames[item.provider], item.model, effortNames[item.effort], item.skills.length && `Навыки · ${item.skills.length}`].filter(Boolean).join(' · ');
    row.append(checkbox(item.name, pickedProfiles.has(item.id), (checked) => {
      if (checked) pickedProfiles.add(item.id);
      else pickedProfiles.delete(item.id);
      renderPlan();
    }, info), iconButton('compose', 'Изменить', () => editProfile(item)),
    iconButton('copy', 'Дублировать', () => editProfile(item, true)),
    iconButton('trash', 'Удалить', () => removeItem('profile', item)));
    return row;
  });
  $('profiles').replaceChildren(...(rows.length ? rows : [node('p', 'empty', term ? 'Роль не найдена.' : 'Здесь будут твои роли Codex, Dot и OpenCode.')]));
}

function openPresets() {
  if (page !== 'compose') navigate('compose');
  showError('preset-error');
  openDialog('presets-dialog');
}
$('save-team').onclick = openPresets;
$('show-presets').onclick = openPresets;
$('preset-form').onsubmit = async (event) => {
  event.preventDefault();
  $('save-preset').disabled = true;
  try {
    await api('library', { kind: 'preset', name: $('preset-name').value, profiles: [...pickedProfiles],
      dotRoles: [...pickedRoles], models: extraModels(), skills: [...pickedSkills], autoSkills: $('auto-skills').checked });
    $('preset-name').value = '';
    showError('preset-error');
    await refreshBoard(true);
  } catch (error) { showError('preset-error', error.message); }
  finally { $('save-preset').disabled = false; }
};

function renderPresets() {
  const rows = board.presets.map((item) => {
    const row = node('div', 'choice-row');
    const use = button(item.name, 'preset-title', () => {
      const template = [[pickedProfiles, item.profiles], [pickedRoles, item.dotRoles], [pickedModels, item.models],
        [pickedSkills, item.skills], [ignoredSkills, []]];
      for (const [picked, ids] of template) {
        picked.clear();
        ids.forEach((id) => picked.add(id));
      }
      $('auto-skills').checked = item.autoSkills;
      renderRoles();
      renderModels();
      renderProfiles();
      renderPlan();
      requestSuggestions();
      $('presets-dialog').close();
      toast(`Выбран набор «${item.name}»`);
    });
    use.append(node('small', null, `Помощники · ${item.profiles.length + item.dotRoles.length + item.models.length}    Навыки · ${item.skills.length}${item.autoSkills ? ' + авто' : ''}`));
    row.append(use, iconButton('trash', 'Удалить набор', () => removeItem('preset', item)));
    return row;
  });
  $('presets').replaceChildren(...(rows.length ? rows : [node('p', 'empty', 'Сохранённые наборы будут здесь.')]));
}

function shortSkill(id) {
  const [scope, name] = id.split(':');
  return name && (scope === name || /^app-[a-f0-9]{28,}$/.test(scope)) ? name : id;
}

function activeSkills() {
  if (skillScope === 'profile') return new Set(profileSkills);
  return new Set([...pickedSkills, ...suggestedSkills.map((item) => item.id)]);
}

function openSkills(scope = 'task', tab = 'all') {
  if (scope === 'task' && page !== 'compose') navigate('compose');
  skillScope = scope;
  $('skills-title').textContent = scope === 'profile' ? 'Личные навыки агента' : 'Навыки команды';
  $('auto-area').hidden = scope === 'profile';
  $('skill-filter').value = '';
  showError('skills-error');
  setTab($('skill-tabs'), tab);
  openDialog('skills-picker', 'skill-filter');
  if (!libraryReady) loadSkills();
}
$('skills-picker').onclose = () => {
  if (skillScope === 'profile') updateProfileFields($('profile-effort').value);
  skillScope = 'task';
};
$('open-skills').onclick = () => openSkills();
$('show-skills').onclick = () => openSkills();
$('profile-skills').onclick = () => openSkills('profile');
$('skill-tabs').addEventListener('tabchange', renderSkills);
$('refresh-skills').onclick = () => loadSkills();
$('skill-filter').oninput = renderSkills;
$('clear-skills').onclick = () => {
  if (skillScope === 'profile') profileSkills.clear();
  else {
    pickedSkills.clear();
    ignoredSkills.clear();
    $('auto-skills').checked = false;
    requestSuggestions();
  }
  renderSkills();
};

function setSkill(ids, checked) {
  const personal = skillScope === 'profile';
  const selection = personal ? profileSkills : pickedSkills;
  for (const id of ids) {
    if (checked) selection.add(id);
    else selection.delete(id);
    if (!personal) {
      if (!checked && $('auto-skills').checked) ignoredSkills.add(id);
      else ignoredSkills.delete(id);
    }
  }
  if (!personal) requestSuggestions();
  renderSkills();
}

async function favoriteSkill(skill) {
  const ids = new Set(preferences.favorites);
  if (ids.has(skill.id)) ids.delete(skill.id);
  else ids.add(skill.id);
  try {
    preferences = await api('settings', { favorites: [...ids] });
    renderSkills();
  } catch (error) { showError('skills-error', error.message); }
}

async function readSkill(skill) {
  try {
    const details = await api('skill?' + new URLSearchParams({ id: skill.id }));
    $('skill-title').textContent = skill.id;
    $('skill-preview').textContent = details.text;
    openDialog('skill-reader');
    $('skill-preview').scrollTop = 0;
  } catch (error) { showError('skills-error', error.message); }
}

function renderSkills() {
  const filter = $('skill-filter').value.toLowerCase().trim();
  const tab = $('skill-tabs').dataset.value;
  const chosen = activeSkills();
  const favorites = new Set(preferences.favorites);
  const known = new Set(skillCatalog.map((skill) => skill.id));
  const missing = [...chosen].filter((id) => !known.has(id)).map((id) => ({ id, missing: true }));
  const shown = [...missing, ...skillCatalog].filter((skill) =>
    (tab !== 'favorite' || favorites.has(skill.id)) && (tab !== 'selected' || chosen.has(skill.id)) &&
    `${skill.id} ${skill.description || ''}`.toLowerCase().includes(filter));
  $('skills-count').textContent = `${chosen.size} / ${skillCatalog.length}`;
  $('select-skills').disabled = !shown.some((skill) => !skill.missing && !chosen.has(skill.id));
  $('select-skills').onclick = () => setSkill(shown.filter((skill) => !skill.missing).map((skill) => skill.id), true);
  $('clear-skills').disabled = !chosen.size;
  const scroll = $('skills-list').scrollTop;
  const focused = document.activeElement?.closest('[data-skill]');
  const rows = shown.map((skill) => {
    const row = node('div', 'choice-row');
    row.dataset.skill = skill.id;
    const auto = skillScope === 'task' && !pickedSkills.has(skill.id) && chosen.has(skill.id);
    const description = skill.missing ? 'Нет в каталоге. Убери навык или обнови список.' : skill.description;
    row.append(checkbox(shortSkill(skill.id), chosen.has(skill.id), (checked) => setSkill([skill.id], checked), description));
    if (auto) row.append(node('span', 'badge', 'Авто'));
    const favorite = iconButton('star', favorites.has(skill.id) ? 'Убрать из избранного' : 'Добавить в избранное', () => favoriteSkill(skill));
    favorite.setAttribute('aria-pressed', favorites.has(skill.id));
    if (!skill.missing || favorites.has(skill.id)) row.append(favorite);
    if (!skill.missing) row.append(iconButton('book', 'Прочитать SKILL.md', () => readSkill(skill)));
    return row;
  });
  const empty = tab === 'favorite' ? 'Нажми звезду рядом с навыком, чтобы добавить его сюда.' :
    tab === 'selected' && !chosen.size ? 'Пока ничего не выбрано.' : 'Нет подходящих навыков.';
  $('skills-list').replaceChildren(...(rows.length ? rows : [node('p', 'empty', libraryReady ? empty : 'Открываем каталог…')]));
  $('skills-list').scrollTop = scroll;
  if (focused) rows.find((row) => row.dataset.skill === focused.dataset.skill)?.querySelector('input').focus({ preventScroll: true });
}

async function loadSkills() {
  $('refresh-skills').disabled = true;
  try {
    const result = await api('skills');
    skillCatalog = result.skills;
    libraryReady = true;
    $('nav-skills').textContent = skillCatalog.length;
    renderSkills();
    requestSuggestions();
  } catch (error) {
    showError($('skills-picker').open ? 'skills-error' : 'compose-error', error.message);
  } finally { $('refresh-skills').disabled = false; }
}

function renderSkillPicks() {
  suggestedSkills = suggestedSkills.filter((skill) => !pickedSkills.has(skill.id) && !ignoredSkills.has(skill.id));
  const manual = [...pickedSkills].map((id) => ({ id, reason: 'Выбран вручную' }));
  const all = [...manual, ...suggestedSkills];
  const chips = all.slice(0, 4).map((skill) => {
    const chip = node('span', 'skill-chip');
    chip.title = skill.reason;
    chip.append(node('span', null, shortSkill(skill.id)), iconButton('close', `Убрать навык ${skill.id}`, () => setSkill([skill.id], false)));
    return chip;
  });
  if (all.length > chips.length) chips.push(button(`+${all.length - chips.length}`, 'pill', () => openSkills('task', 'selected')));
  $('skill-picks').replaceChildren(...chips);
  $('skill-state').textContent = [all.length || '', $('auto-skills').checked && 'Авто'].filter(Boolean).join(' · ') || '+';
  $('reset-suggestions').hidden = !ignoredSkills.size || !$('auto-skills').checked;
  if ($('skills-picker').open && skillScope === 'task') renderSkills();
}

function requestSuggestions() {
  clearTimeout(suggestionTimer);
  const version = ++suggestionVersion;
  const goal = $('goal').value.trim();
  if (!$('auto-skills').checked || !goal) {
    suggestedSkills = [];
    renderSkillPicks();
    $('skill-hint').textContent = !$('auto-skills').checked ? 'Доступен ручной выбор из всего каталога.'
      : `По описанию задачи подберём до ${preferences.skillLimit} навыков. Ручной выбор без ограничения.`;
    return;
  }
  renderSkillPicks();
  $('skill-hint').textContent = 'Ищем подходящие навыки…';
  suggestionTimer = setTimeout(async () => {
    try {
      const result = await api('skills/suggest', { goal, manual: [...pickedSkills], ignored: [...ignoredSkills] });
      if (version !== suggestionVersion) return;
      suggestedSkills = result.skills;
      renderSkillPicks();
      $('skill-hint').textContent = suggestedSkills.length ? `Подобрано автоматически · ${suggestedSkills.length}` :
        'Дополнительных совпадений по описанию нет.';
    } catch (error) {
      if (version === suggestionVersion) $('skill-hint').textContent = error.message;
    }
  }, 250);
}

const lightMode = matchMedia('(prefers-color-scheme: light)');
lightMode.addEventListener('change', () => setAppearance(page === 'settings' ? readForm() : preferences));
function setAppearance(values) {
  const root = document.documentElement;
  for (const key of ['accent', 'font', 'size', 'density', 'motion', 'sidebar', 'wave', 'recent', 'shortcuts']) {
    root.dataset[key] = values[key];
  }
  root.dataset.theme = values.theme === 'system' ? (lightMode.matches ? 'light' : 'graphite') : values.theme;
  window.desktopBoard?.setTheme(root.dataset.theme);
  $('toggle-sidebar').setAttribute('aria-expanded', values.sidebar);
  for (const dot of $('swatches').children) dot.setAttribute('aria-pressed', dot.dataset.accent === values.accent);
}

function readForm() {
  return Object.fromEntries(Object.entries(preferenceFields).map(([field, id]) => {
    const input = $(id);
    const type = typeof defaultPreferences[field];
    return [field, type === 'boolean' ? input.checked : type === 'number' ? Number(input.value) : input.value.trim()];
  }));
}

for (const [field, max] of [['pref-skill-limit', limits.suggestions], ['pref-parallelism', limits.parallelism]]) {
  for (let i = 1; i <= max; i++) $(field).append(new Option(String(i), String(i)));
}
for (const [id, label] of Object.entries({ neutral: 'Монохром', mint: 'Мята', blue: 'Голубой', peach: 'Персик', lilac: 'Сирень' })) {
  const swatch = button('', 'swatch', () => {
    $('pref-accent').value = id;
    setAppearance(readForm());
  });
  swatch.title = label;
  swatch.setAttribute('aria-label', label);
  swatch.dataset.accent = id;
  $('swatches').append(swatch);
}
$('appearance').onchange = () => setAppearance(readForm());
$('toggle-sidebar').onclick = async () => {
  if (page === 'settings') {
    $('pref-sidebar').checked = !$('pref-sidebar').checked;
    return setAppearance(readForm());
  }
  try {
    preferences = await api('settings', { sidebar: !preferences.sidebar });
    setAppearance(preferences);
  } catch (error) { toast(error.message); }
};

function renderCommands() {
  const phrase = $('command-query').value.toLowerCase().trim();
  const actions = [
    ['Новая задача', 'compose', () => { navigate('compose'); $('goal').focus(); }],
    ['Добавить агента', 'agents', () => openTeam()],
    ['Настроить ведущего', 'codex', () => { navigate('compose'); openDialog('lead-picker'); }],
    ['Выбрать роли Dot', 'dot', () => openTeam('dot-tab')],
    ['Выбрать модели OpenCode', 'opencode', () => openTeam('open-tab')],
    ['Выбрать навыки', 'layers', () => openSkills()],
    ['Мои наборы', 'bookmark', openPresets],
    ['История запусков', 'clock', () => navigate('history')],
    ['Настройки', 'settings', () => navigate('settings')],
    ...board.runs.map((run) => [run.name + ' · ' + run.goal, 'chat', () => navigate('run', run.id)]),
  ].filter(([title]) => title.toLowerCase().includes(phrase));
  const rows = actions.slice(0, 40).map(([title, type, act]) => {
    const entry = button('', 'command', () => { $('commands-dialog').close(); act(); });
    entry.append(icon(type), node('span', null, title));
    return entry;
  });
  $('commands').replaceChildren(...(rows.length ? rows : [node('p', 'empty', 'Ничего не найдено.')]));
  $('commands').scrollTop = 0;
}
$('open-commands').onclick = () => {
  $('command-query').value = '';
  renderCommands();
  openDialog('commands-dialog', 'command-query');
};
$('command-query').oninput = renderCommands;
$('commands-dialog').onkeydown = (event) => {
  const items = [$('command-query'), ...$('commands').querySelectorAll('button')];
  if (event.key === 'Enter' && event.target === items[0]) {
    event.preventDefault();
    items[1]?.click();
  }
  const increment = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (increment) {
    event.preventDefault();
    items[(items.indexOf(event.target) + increment + items.length) % items.length].focus();
  }
};
document.addEventListener('keydown', (event) => {
  if (!preferences.shortcuts || !event.ctrlKey || event.isComposing || event.repeat || document.querySelector('dialog[open]')) return;
  if (event.code === 'KeyK') {
    event.preventDefault();
    $('open-commands').click();
  } else if (event.key === 'Enter') {
    if (page === 'compose' && !$('start').disabled && event.target !== $('github-repository')) {
      event.preventDefault();
      $('plan').requestSubmit();
    } else if (page === 'run' && event.target === $('chat-text') && !$('chat-send').disabled) {
      event.preventDefault();
      $('chat-form').requestSubmit();
    }
  }
});
$('chat-search').oninput = () => renderChat();
$('export-run').onclick = () => {
  const run = board.runs.find((item) => item.id === current);
  if (!run) return;
  const lines = ['# ' + run.name, run.goal, date.format(new Date(run.created)), statusNames[run.status]];
  if (run.skills?.length) lines.push('## Навыки', run.skills.map((skill) => skill.id).join(', '));
  for (const task of [...run.tasks, ...(run.chatTasks || [])]) {
    lines.push('## ' + task.name, [providerNames[task.provider], task.model, task.effort, statusNames[task.status]].filter(Boolean).join(' · '));
    if (task.sessionId) lines.push('Сессия CLI · ' + task.sessionId);
    if (task.provider === 'dot') {
      lines.push(task.dotAgentId ? 'ID по данным Dot · ' + task.dotAgentId : 'ID агента не передан.');
      if (!task.dotParametersReported) lines.push('Модель и уровень указаны по запросу, Dot не передал параметры запуска.');
    }
    if (task.question) lines.push(task.question);
    if (task.report || task.error) lines.push(task.report || task.error);
  }
  const link = node('a');
  link.href = URL.createObjectURL(new Blob([lines.join('\n\n')], { type: 'text/markdown;charset=utf-8' }));
  link.download = `Agent-Board-${run.id.slice(0, 8)}.md`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};

const preferenceFields = {
  theme: 'pref-theme', accent: 'pref-accent', font: 'pref-font', size: 'pref-size', density: 'pref-density',
  sidebar: 'pref-sidebar', wave: 'pref-wave', recent: 'pref-recent', chatScroll: 'pref-chat-scroll',
  showTime: 'pref-show-time', shortcuts: 'pref-shortcuts',
  autoSkills: 'pref-auto-skills', skillLimit: 'pref-skill-limit',
  leadProvider: 'pref-lead', codexModel: 'pref-codex', openModel: 'pref-opencode',
  fallback: 'pref-fallback', fallbackModel: 'pref-fallback-model',
  parallelism: 'pref-parallelism', motion: 'pref-motion', chatReply: 'pref-chat-reply',
};

function applyPreferences(next, initial = false) {
  const draftFields = {
    autoSkills: 'auto-skills', leadProvider: 'lead', codexModel: 'codex-model',
    openModel: 'open-lead', fallback: 'fallback', fallbackModel: 'fallback-model',
    chatReply: 'chat-reply',
  };
  for (const [field, id] of Object.entries(draftFields)) {
    const key = $(id).type === 'checkbox' ? 'checked' : 'value';
    if (initial || $(id)[key] === preferences[field]) $(id)[key] = next[field];
  }
  preferences = next;
  setAppearance(next);
  renderPlan();
  requestSuggestions();
}

function fillSettings(values) {
  for (const [field, id] of Object.entries(preferenceFields)) {
    const input = $(id);
    if (input.type === 'checkbox') input.checked = values[field];
    else input.value = values[field];
  }
  setAppearance(values);
  settingsEfforts.clear();
  for (const [model, effort] of Object.entries(values.codexEfforts)) settingsEfforts.set(model, effort);
  renderSettingsControls();
}

function renderSettingsControls() {
  $('pref-fallback-model').disabled = !$('pref-fallback').checked;
  $('pref-skill-limit').disabled = !$('pref-auto-skills').checked;
  const model = $('pref-codex').value.trim();
  renderEfforts('pref-codex-effort', model, settingsEfforts.get(model));
}

for (const id of ['pref-fallback', 'pref-auto-skills']) $(id).addEventListener('change', renderSettingsControls);
$('pref-codex').addEventListener('input', renderSettingsControls);
$('pref-codex-effort').addEventListener('change', () => {
  const model = $('pref-codex').value.trim();
  const effort = $('pref-codex-effort').value;
  if (effort) settingsEfforts.set(model, effort);
  else settingsEfforts.delete(model);
});
$('reset-settings').addEventListener('click', () => {
  fillSettings(defaultPreferences);
  $('settings-feedback').textContent = 'Нажми «Сохранить настройки», чтобы применить значения.';
});
$('settings-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('save-settings').disabled = true;
  const values = readForm();
  values.codexEfforts = Object.fromEntries(settingsEfforts);
  try {
    const saved = await api('settings', values);
    applyPreferences(saved);
    $('settings-feedback').textContent = 'Настройки сохранены.';
  } catch (error) {
    $('settings-feedback').textContent = error.message;
  } finally {
    $('save-settings').disabled = false;
  }
});

function renderChat(older = false) {
  const feed = $('chat-feed');
  const priorHeight = feed.scrollHeight;
  const priorTop = feed.scrollTop;
  const nearEnd = priorHeight - feed.clientHeight - priorTop < 50;
  const messages = [...new Map([...earlierMessages, ...chatMessages].map((message) => [message.id, message])).values()];
  const term = $('chat-search').value.toLowerCase().trim();
  const entries = messages.filter((message) =>
    [message.author, message.to, message.text].join(' ').toLowerCase().includes(term)).map((message) => {
    const entry = node('article', `chat-entry chat-${message.kind}`);
    const header = node('header');
    header.append(node('b', null, message.author));
    if (message.to) header.append(node('span', null, `→ ${message.to}`));
    if (preferences.showTime) header.append(node('time', null, time.format(new Date(message.at))));
    header.append(iconButton('copy', 'Скопировать сообщение', async () => {
      try { await navigator.clipboard.writeText(message.text); toast('Сообщение скопировано'); }
      catch { toast('Нет доступа к буферу обмена.'); }
    }));
    entry.append(header, messageText('p', null, message.text));
    if (message.kind === 'browser' && message.url) {
      const open = node('a', 'quiet', 'Открыть в браузере ↗');
      open.href = message.url;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      const controls = node('div', 'row-actions');
      controls.append(open, button('Ответить агенту', 'text-btn', () => {
        $('chat-target').value = message.participant || '';
        $('chat-text').value = `По запросу о странице ${message.url}:\n`;
        $('chat-text').focus();
      }));
      entry.append(controls);
    }
    return entry;
  });
  feed.replaceChildren(...(entries.length ? entries : [node('p', 'muted', term ? 'Среди загруженных сообщений совпадений нет.' : 'Здесь появятся сообщения участников.')]));
  if (older) feed.scrollTop = feed.scrollHeight - priorHeight + priorTop;
  else feed.scrollTop = nearEnd && preferences.chatScroll && !term ? feed.scrollHeight : priorTop;
  $('chat-older').hidden = !chatMore;
}

async function refreshChat(older = false) {
  if (!current) return;
  const run = current;
  const params = new URLSearchParams({ id: run });
  if (older) {
    const id = (earlierMessages[0] || chatMessages[0])?.id;
    if (!id) return;
    params.set('before', id);
  }
  try {
    const result = await api('chat?' + params);
    if (current !== run) return;
    if (older) {
      earlierMessages = [...result.messages, ...earlierMessages];
      chatMore = result.more;
    } else {
      if (earlierMessages.length) {
        const first = result.messages[0]?.id;
        const split = chatMessages.findIndex((item) => item.id === first);
        if (split > 0) earlierMessages.push(...chatMessages.slice(0, split));
      }
      chatMessages = result.messages;
      if (!earlierMessages.length) chatMore = result.more;
    }
    renderChat(older);
  } catch (error) {
    if (current === run) showError('chat-error', error.message);
  }
}

$('chat-older').addEventListener('click', () => refreshChat(true));
$('chat-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('chat-error');
  $('chat-send').disabled = true;
  const run = current;
  try {
    await api('chat', { id: run, text: $('chat-text').value, target: $('chat-target').value,
      reply: !$('chat-reply').disabled && $('chat-reply').checked });
    if (current === run) $('chat-text').value = '';
    await refreshBoard(true);
  } catch (error) {
    showError('chat-error', error.message);
  } finally {
    $('chat-send').disabled = false;
  }
});

renderPlan();
await Promise.all([refreshBoard(), refreshRuntime(), loadSkills()]);
setInterval(() => refreshBoard(), 1250);
