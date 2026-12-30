import { defaultPreferences, modelEffort } from '/preferences.js';

const $ = (id) => document.getElementById(id);
document.documentElement.classList.toggle('desktop', new URLSearchParams(location.search).has('desktop'));
let board = { runs: [], dotRoles: [] };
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

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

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

function button(text, className, onClick) {
  const element = node('button', className, text);
  element.type = 'button';
  element.addEventListener('click', onClick);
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
  if (detail) label.title = detail;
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
    if (checked) {
      if (pickedModels.size >= 4) {
        renderModels();
        return showError('compose-error', 'Выбери до четырёх моделей для анализа.');
      }
      pickedModels.add(model);
    } else {
      pickedModels.delete(model);
    }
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
  const advisorCount = [...pickedModels].filter((model) => !openLead || model !== $('open-lead').value.trim()).length +
    Number(openLead && $('codex-advisor').checked);
  const stages = [];
  if (advisorCount) stages.push('Анализ проекта');
  if (pickedRoles.size) stages.push(`Отчёты Dots (${pickedRoles.size}/6)`);
  stages.push($('edit').checked ? 'Правки и проверка' : 'Итоговый отчёт');
  $('steps').textContent = stages.join(' → ');
  const assistants = advisorCount + pickedRoles.size;
  $('team-count').textContent = assistants ? `Подключено: ${assistants}` : 'По желанию';
  $('toggle-roles').textContent = pickedRoles.size === 6 ? 'Снять выбор' : 'Выбрать все';
  const active = board.runs.find((run) => !['done', 'cancelled'].includes(run.status));
  $('start').disabled = submitting || Boolean(active);
  $('start').firstChild.textContent = submitting ? 'Запускаем… ' : 'Запустить команду ';
  $('start').title = active ? 'Сначала заверши или останови текущий запуск.' : '';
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
  const history = board.runs.map((run) => {
    const row = button('', 'history-row', () => navigate('run', run.id));
    const summary = node('span', 'history-summary');
    summary.append(node('b', null, run.name), node('span', null, run.goal));
    const badge = node('span');
    statusBadge(badge, run.status);
    row.append(summary, node('time', null, date.format(new Date(run.created))), badge);
    return row;
  });
  $('history').replaceChildren(...(history.length ? history : [node('p', 'muted', 'Запуски появятся после первой задачи.')]));
  $('recent').replaceChildren(...board.runs.slice(0, 4).map((run) => {
    const item = button(run.name, 'recent-item', () => navigate('run', run.id));
    item.title = run.goal;
    const badge = node('i', `recent-dot status-${run.status}`);
    item.prepend(badge);
    item.classList.toggle('selected', current === run.id);
    return item;
  }));
  $('recent').hidden = !board.runs.length;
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
      const chip = node('span', 'skill-chip', skill.id);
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
    if (task.provider === 'codex' && (task.model || task.effort)) {
      names.append(node('p', 'task-model', [task.model, task.effort && (effortNames[task.effort] || task.effort)]
        .filter(Boolean).join(' · ')));
    }
    const icon = node('span', `provider-icon ${task.provider === 'dot' ? 'dot-icon' : 'code-icon'}`,
      { codex: 'C', opencode: 'O', dot: '✳' }[task.provider]);
    icon.setAttribute('aria-hidden', 'true');
    top.append(icon, names, badge);
    row.append(top);
    if (task.error) row.append(node('p', 'error task-error', task.error));
    if (task.report) {
      const report = node('details', 'report');
      report.dataset.id = task.id;
      report.open = previous.get(task.id) ?? false;
      report.append(node('summary', null, 'Отчёт'), messageText('div', 'report-text', task.report));
      if (task.sessionId) report.append(node('p', 'task-model', `Сессия CLI · ${task.sessionId}`));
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

let refreshing = false;
async function refreshBoard() {
  if (refreshing) return;
  refreshing = true;
  try {
    const latest = await api('board');
    const version = JSON.stringify(latest);
    if (version === boardVersion) return;
    const initialize = !boardVersion;
    boardVersion = version;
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
    renderPlan();
    renderRuns();
    if (page === 'run') refreshChat();
  } catch (error) {
    showError(page === 'run' ? 'run-error' : 'compose-error', error.message);
  } finally {
    refreshing = false;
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
    await refreshBoard();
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
  if (!run) return showError('compose-error', 'Чат проекта появится после первого запуска.');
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
    return showError('compose-error', 'Введи ID модели в формате provider/model.');
  }
  if (!pickedModels.has(model) && pickedModels.size >= 4) {
    return showError('compose-error', 'Выбери до четырёх моделей для анализа.');
  }
  customModels = [...new Set([...customModels, model])];
  pickedModels.add(model);
  $('model-input').value = '';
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
  submitting = true;
  renderPlan();
  const project = $('project').value.trim();
  const provider = $('lead').value;
  try {
    const run = await api('runs', {
      project, goal: $('goal').value,
      lead: { provider, model: $(provider === 'codex' ? 'codex-model' : 'open-lead').value.trim() },
      models: [...pickedModels], dotRoles: [...pickedRoles],
      edit: $('edit').checked, codexAdvisor: $('codex-advisor').checked,
      codexModel: $('codex-model').value.trim(), skills: [...pickedSkills],
      codexEffort: $('codex-effort').value,
      autoSkills: $('auto-skills').checked, ignoredSkills: [...ignoredSkills],
      fallback: $('fallback').checked, fallbackModel: $('fallback-model').value.trim(),
    });
    localStorage.setItem('agent-board-project', project);
    navigate('run', run.id);
    await refreshBoard();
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
  const advisors = run.tasks.filter((task) => task.mode === 'review');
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
    await refreshBoard();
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

$('github-picker').addEventListener('toggle', () => {
  if ($('github-picker').open) loadRepositories();
});
$('github-checkout').addEventListener('click', async () => {
  const repository = $('github-repository').value.trim();
  if (!repository) return $('github-repository').focus();
  $('github-checkout').disabled = true;
  $('github-status').textContent = 'Открываем рабочую копию…';
  try {
    const result = await api('github/checkout', { repository });
    $('project').value = result.project;
    $('github-status').textContent = 'Рабочая копия выбрана для команды.';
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

function renderSkills() {
  const filter = $('skill-filter').value.toLowerCase().trim();
  $('skills-count').textContent = pickedSkills.size ? `Выбрано: ${pickedSkills.size}` : `${skillCatalog.length} доступно`;
  const rows = skillCatalog.filter((skill) => `${skill.id} ${skill.description}`.toLowerCase().includes(filter)).map((skill) => {
    const row = node('div', 'skill-choice');
    row.append(checkbox(skill.id, pickedSkills.has(skill.id), (checked) => {
      if (checked && pickedSkills.size >= 5) {
        showError('compose-error', 'Можно добавить в контекст до пяти навыков. Весь каталог остаётся доступен.');
        return renderSkills();
      }
      if (checked) pickedSkills.add(skill.id);
      else pickedSkills.delete(skill.id);
      showError('compose-error');
      $('skills-count').textContent = pickedSkills.size ? `Выбрано: ${pickedSkills.size}` : `${skillCatalog.length} доступно`;
      requestSuggestions();
    }, skill.description), button('Читать', 'text-btn', async () => {
      try {
        const details = await api('skill?' + new URLSearchParams({ id: skill.id }));
        $('skill-preview').textContent = details.text;
        $('skill-preview').hidden = false;
      } catch (error) {
        showError('compose-error', error.message);
      }
    }));
    return row;
  });
  $('skills-list').replaceChildren(...(rows.length ? rows : [node('p', 'muted', 'Навыки не найдены.')]));
}

async function loadSkills() {
  $('refresh-skills').disabled = true;
  try {
    const result = await api('skills');
    skillCatalog = result.skills;
    renderSkills();
    requestSuggestions();
  } catch (error) {
    showError('compose-error', error.message);
  } finally {
    $('refresh-skills').disabled = false;
  }
}

$('skills-picker').addEventListener('toggle', () => {
  if ($('skills-picker').open && !skillCatalog.length) loadSkills();
});
$('refresh-skills').addEventListener('click', loadSkills);
$('skill-filter').addEventListener('input', renderSkills);

function renderSkillPicks() {
  const manual = [...pickedSkills].map((id) => ({ id, reason: 'Выбран вручную', manual: true }));
  const automatic = suggestedSkills.filter((skill) => !pickedSkills.has(skill.id) && !ignoredSkills.has(skill.id));
  const chips = [...manual, ...automatic].slice(0, 5).map((skill) => {
    const chip = node('span', 'skill-chip');
    chip.title = skill.reason;
    const remove = button('×', 'skill-remove', () => {
      if (skill.manual) {
        pickedSkills.delete(skill.id);
        renderSkills();
      } else {
        ignoredSkills.add(skill.id);
      }
      requestSuggestions();
    });
    remove.setAttribute('aria-label', `Убрать навык ${skill.id}`);
    chip.append(node('span', null, skill.id), remove);
    return chip;
  });
  $('skill-picks').replaceChildren(...chips);
  $('reset-suggestions').hidden = !ignoredSkills.size || !$('auto-skills').checked;
}

function requestSuggestions() {
  clearTimeout(suggestionTimer);
  const version = ++suggestionVersion;
  const goal = $('goal').value.trim();
  if (!$('auto-skills').checked || !goal || pickedSkills.size === 5) {
    suggestedSkills = [];
    renderSkillPicks();
    $('skill-hint').textContent = !$('auto-skills').checked ? 'Автоподбор для этой задачи выключен.'
      : pickedSkills.size === 5 ? 'В контексте уже пять навыков.'
        : 'Навыки появятся после описания задачи.';
    return;
  }
  renderSkillPicks();
  $('skill-hint').textContent = 'Подбираем навыки по описанию…';
  suggestionTimer = setTimeout(async () => {
    try {
      const result = await api('skills/suggest', { goal, manual: [...pickedSkills], ignored: [...ignoredSkills] });
      if (version !== suggestionVersion) return;
      const changed = suggestedSkills.map((skill) => skill.id).join() !== result.skills.map((skill) => skill.id).join();
      suggestedSkills = result.skills;
      renderSkillPicks();
      $('skill-hint').textContent = suggestedSkills.length ? `Подобрано автоматически: ${suggestedSkills.length}.`
        : 'В каталоге нет подходящих навыков для этого описания.';
      if (changed && suggestedSkills.length) {
        const strip = $('skill-strip');
        strip.classList.remove('skills-found');
        void strip.offsetWidth;
        strip.classList.add('skills-found');
      }
    } catch (error) {
      if (version === suggestionVersion) $('skill-hint').textContent = error.message;
    }
  }, 250);
}

const preferenceFields = {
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
  document.documentElement.dataset.motion = next.motion;
  renderPlan();
  requestSuggestions();
}

function fillSettings(values) {
  for (const [field, id] of Object.entries(preferenceFields)) {
    const input = $(id);
    if (input.type === 'checkbox') input.checked = values[field];
    else input.value = values[field];
  }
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
  const values = Object.fromEntries(Object.entries(preferenceFields).map(([field, id]) => {
    const input = $(id);
    const type = typeof defaultPreferences[field];
    return [field, type === 'boolean' ? input.checked : type === 'number' ? Number(input.value) : input.value.trim()];
  }));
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
  const entries = messages.map((message) => {
    const entry = node('article', `chat-entry chat-${message.kind}`);
    const header = node('header');
    header.append(node('b', null, message.author));
    if (message.to) header.append(node('span', null, `→ ${message.to}`));
    header.append(node('time', null, time.format(new Date(message.at))));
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
  feed.replaceChildren(...(entries.length ? entries : [node('p', 'muted', 'Здесь появятся сообщения участников.')]));
  if (older) feed.scrollTop = feed.scrollHeight - priorHeight + priorTop;
  else feed.scrollTop = nearEnd ? feed.scrollHeight : priorTop;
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
    await refreshBoard();
  } catch (error) {
    showError('chat-error', error.message);
  } finally {
    $('chat-send').disabled = false;
  }
});

renderPlan();
await Promise.all([refreshBoard(), refreshRuntime()]);
setInterval(refreshBoard, 1250);
