const topics = [
  { pattern: /анимац|переход.{0,18}(?:плав|анимир)|\b(?:animat\w*|motion|keyframes)\b/u,
    ids: ['improve-animations', 'impeccable'], reason: 'Анимации и переходы' },
  { pattern: /интерфейс|редизайн|дизайн|в[её]рстк|внешн.{0,12}вид|\b(?:frontend|redesign|ui|ux|css|layout|typography|responsive)\b/u,
    ids: ['impeccable', 'frontend-design'], reason: 'Интерфейс и дизайн' },
  { pattern: /плейврайт|провер.{0,28}браузер|браузер.{0,20}тест|скриншот.{0,20}(?:страниц|интерфейс)|\b(?:playwright|browser tests?|e2e tests?)\b/u,
    ids: ['playwright-interactive'], reason: 'Проверка интерфейса в браузере' },
  { pattern: /ошибк|отлад|падает|сломал|не работа|регресси|зависает|\b(?:bug\w*|debug\w*|regression|stack trace)\b/u,
    ids: ['systematic-debugging'], reason: 'Поиск причины ошибки' },
  { pattern: /тест|проверь.{0,20}(?:сборк|результат)|\b(?:tests?|testing|verify|verification)\b/u,
    ids: ['verification-before-completion'], reason: 'Тесты и проверка результата' },
  { pattern: /\btdd\b|(?:сначала|через) тесты|test[- ]driven/u,
    ids: ['test-driven-development'], reason: 'Разработка через тесты' },
  { pattern: /рефактор|читаемост.{0,16}код|\b(?:refactor\w*|code audit)\b/u,
    ids: ['audit-ai-code'], reason: 'Рефакторинг и ревью кода' },
  { pattern: /пулл.?реквест|\bpull request\b|\bpr\s*#?\d+|ревью.{0,16}(?:github|ветк)|github.{0,15}ревью/u,
    ids: ['github-deep-review'], reason: 'Работа с pull request' },
  { pattern: /(?:сборк|тест|пайплайн).{0,24}github actions|github actions.{0,24}(?:пада|ошиб|fail)|\bfail(?:ing|ed)? ci\b/u,
    ids: ['gh-fix-ci'], reason: 'Диагностика GitHub Actions' },
  { pattern: /\bpdf\b|пдф/u, ids: ['pdf:pdf'], reason: 'Работа с PDF' },
  { pattern: /презентаци|слайд|\b(?:presentation|pptx|slides|deck)\b/u,
    ids: ['presentations:Presentations'], reason: 'Презентации и слайды' },
  { pattern: /электронн.{0,12}таблиц|таблиц.{0,15}(?:данных|excel)|\b(?:excel|xlsx|spreadsheet|workbook)\b/u,
    ids: ['spreadsheets:Spreadsheets'], reason: 'Электронные таблицы' },
  { pattern: /\b(?:docx|word document)\b|документ.{0,15}word/u,
    ids: ['documents:documents'], reason: 'Документы Word' },
  { pattern: /\bobsidian\b|обсидиан/u, ids: ['obsidian:obsidian-markdown'], reason: 'Заметки Obsidian' },
  { pattern: /\bremotion\b|видеоролик|смонтируй видео|\bvideo edit\w*\b/u,
    ids: ['remotion-best-practices'], reason: 'Проект видео' },
  { pattern: /сгенерируй.{0,20}(?:картинк|иллюстрац|фото)|\b(?:generate|create) (?:an? )?(?:image|illustration)\b/u,
    ids: ['imagegen'], reason: 'Генерация изображений' },
  { pattern: /\b(?:openai api|responses api|chatgpt api)\b|документаци.{0,15}openai/u,
    ids: ['openai-docs'], reason: 'Документация OpenAI' },
];

const stopWords = new Set([
  'about', 'also', 'from', 'have', 'make', 'need', 'should', 'task', 'that', 'their', 'this', 'using', 'with',
  'делай', 'добавь', 'задача', 'можно', 'нужно', 'пожалуйста', 'проект', 'сделать', 'сделай', 'чтобы', 'этого', 'этой',
]);

function words(value) {
  return new Set(value.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)?.filter((word) => !stopWords.has(word)) || []);
}

export function recommendSkills(catalog, goal, limit = 3, excluded = []) {
  const text = goal.toLowerCase().trim();
  if (!text) return [];
  const entryById = new Map(catalog.map((entry) => [entry.id.toLowerCase(), entry]));
  const skipped = new Set(excluded);
  const candidates = new Map();
  const put = (entry, score, reason) => {
    if (entry && !skipped.has(entry.id) && score > (candidates.get(entry.id)?.score || 0)) {
      candidates.set(entry.id, { id: entry.id, name: entry.name, score, reason });
    }
  };
  for (const { pattern, ids, reason } of topics) {
    if (pattern.test(text)) ids.forEach((id, rank) => put(entryById.get(id.toLowerCase()), 65 - rank * 9, reason));
  }
  const goalWords = words(text);
  const references = new Set(text.match(/[\w:-]+/g) || []);
  for (const skill of catalog) {
    const slug = skill.id.toLowerCase();
    if (slug.includes('-') || slug.includes(':')) {
      if (references.has(slug) || references.has(skill.name.toLowerCase())) put(skill, 100, 'Упомянут в задаче');
    }
    // Name matches only. Descriptions often share generic words across unrelated skills.
    const keywords = [...words(skill.name)];
    if (keywords.length >= 2 && keywords.every((word) => goalWords.has(word))) {
      put(skill, 46, 'Название совпадает с задачей');
    }
  }
  return [...candidates.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit).map(({ id, name, reason }) => ({ id, name, reason }));
}
