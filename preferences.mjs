export const defaultPreferences = Object.freeze({
  autoSkills: true,
  skillLimit: 3,
  leadProvider: 'codex',
  codexModel: '',
  codexEfforts: Object.freeze({}),
  openModel: '',
  fallback: true,
  fallbackModel: '',
  parallelism: 2,
  motion: 'system',
  chatReply: true,
});

export function validModel(value, qualified = false) {
  const pattern = qualified ? /^[\w.-]+\/[\w./:@#-]{1,140}$/ : /^[\w][\w./:@#-]{0,140}$/;
  return typeof value === 'string' && (!value || pattern.test(value));
}

export function validEffort(value) {
  return typeof value === 'string' && (!value || /^[a-z][a-z0-9_-]{0,20}$/.test(value));
}

export function modelEffort(efforts, model) {
  return Object.hasOwn(efforts, model) ? efforts[model] : '';
}

export function readPreferences(saved) {
  return Object.fromEntries(Object.entries(defaultPreferences).map(([field, value]) =>
    [field, valid(field, saved?.[field]) ? saved[field] : value]));
}

export function updatePreferences(current, changes) {
  const next = { ...current };
  for (const [field, value] of Object.entries(changes)) {
    if (!Object.hasOwn(defaultPreferences, field) || !valid(field, value)) return null;
    next[field] = value;
  }
  return next;
}

function valid(key, value) {
  switch (key) {
    case 'autoSkills':
    case 'fallback':
    case 'chatReply':
      return typeof value === 'boolean';
    case 'skillLimit':
      return Number.isInteger(value) && value >= 1 && value <= 5;
    case 'parallelism':
      return Number.isInteger(value) && value >= 1 && value <= 4;
    case 'leadProvider':
      return ['codex', 'opencode'].includes(value);
    case 'motion':
      return ['system', 'reduced'].includes(value);
    case 'codexModel':
      return validModel(value);
    case 'codexEfforts':
      return value !== null && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).length <= 50 &&
        Object.entries(value).every(([model, effort]) => model && validModel(model) && validEffort(effort));
    case 'openModel':
    case 'fallbackModel':
      return validModel(value, true);
    default:
      return false;
  }
}
