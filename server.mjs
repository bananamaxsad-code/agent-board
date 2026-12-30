import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectCLI, listCodexModels, listModels } from './agents.mjs';
import { checkoutRepository, listRepositories, repositorySlug, SkillsCatalog } from './resources.mjs';
import { Board, RequestError } from './workflow.mjs';

const appDir = dirname(fileURLToPath(import.meta.url));
const cliDir = process.env.AGENT_BOARD_CLI_DIR || appDir;
const dataDir = resolve(process.env.AGENT_BOARD_DATA_DIR || join(appDir, '.agent-board'));
const staticDir = join(appDir, 'public');
const statePath = join(dataDir, 'board.json');
mkdirSync(dataDir, { recursive: true });

function save(state) {
  const pending = `${statePath}.tmp`;
  writeFileSync(pending, JSON.stringify(state, null, 2), 'utf8');
  renameSync(pending, statePath);
}

const initialState = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { runs: [] };
const skills = new SkillsCatalog(dataDir);
skills.refresh();
const board = new Board(initialState, dataDir, save, skills);
const checkouts = new Map();
let runtime;
let codexCatalog;

function getCodexCatalog(refresh = false) {
  if (!codexCatalog || refresh) {
    codexCatalog = listCodexModels(cliDir).catch(() => []);
  }
  return codexCatalog;
}

async function getRuntime(refresh = false) {
  if (!runtime || refresh) {
    runtime = Promise.allSettled([
      inspectCLI('codex', cliDir),
      inspectCLI('opencode', cliDir),
      listModels(cliDir),
      getCodexCatalog(refresh),
    ]).then(([codex, opencode, models, codexModels]) => ({
      codex: codex.status === 'fulfilled' ? codex.value : null,
      opencode: opencode.status === 'fulfilled' ? opencode.value : null,
      models: models.status === 'fulfilled' ? models.value : [],
      codexModels: codexModels.status === 'fulfilled' ? codexModels.value : [],
      modelError: models.status === 'rejected' ? models.reason.message : null,
    }));
  }
  return runtime;
}

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/ui.js': ['ui.js', 'text/javascript; charset=utf-8'],
  '/preferences.js': ['../preferences.mjs', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/assets/manrope-latin.woff2': ['assets/manrope-latin.woff2', 'font/woff2'],
  '/assets/manrope-cyrillic.woff2': ['assets/manrope-cyrillic.woff2', 'font/woff2'],
  '/assets/onest-latin.woff2': ['assets/onest-latin.woff2', 'font/woff2'],
  '/assets/onest-cyrillic.woff2': ['assets/onest-cyrillic.woff2', 'font/woff2'],
  '/assets/board-mark.png': ['assets/board-mark.png', 'image/png'],
};

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function readJson(request, maxBytes) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) {
    throw new RequestError('Ожидается тело запроса в формате JSON.', 415);
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new RequestError('Слишком большой запрос.', 413);
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new RequestError('Некорректный JSON.');
  }
}

async function projectPath(value) {
  const path = typeof value === 'string' ? value.trim() : '';
  if (!isAbsolute(path) || path.startsWith('\\\\')) {
    throw new RequestError('Укажи абсолютный путь к локальной папке проекта.');
  }
  try {
    const directory = await realpath(path);
    if (!(await stat(directory)).isDirectory()) throw new Error();
    return directory;
  } catch {
    throw new RequestError('Папка проекта недоступна. Проверь путь.');
  }
}

export const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy',
    "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const { port } = server.address();
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(request.headers.host) || request.headers['sec-fetch-site'] === 'cross-site' ||
      (request.headers.origin && !hosts.some((host) => request.headers.origin === `http://${host}`))) {
    return json(response, 403, { error: 'Доска доступна с этого компьютера.' });
  }
  const url = new URL(request.url, 'http://localhost');
  try {
    if (request.method === 'GET') {
      if (url.pathname === '/api/board') {
        if (url.searchParams.get('revision') === board.revision) return json(response, 200, null);
        return json(response, 200, board.snapshot());
      }
      if (url.pathname === '/api/runtime') return json(response, 200, await getRuntime());
      if (url.pathname === '/api/github') return json(response, 200, await listRepositories(dataDir));
      if (url.pathname === '/api/skills') return json(response, 200, { skills: skills.refresh() });
      if (url.pathname === '/api/skill') {
        const skill = skills.read(url.searchParams.get('id'));
        if (!skill) throw new RequestError('Навык не найден.', 404);
        return json(response, 200, skill);
      }
      if (url.pathname === '/api/chat') {
        return json(response, 200, board.chat(url.searchParams.get('id'), url.searchParams.get('before')));
      }
      if (Object.hasOwn(files, url.pathname)) {
        const [file, type] = files[url.pathname];
        const content = await readFile(join(staticDir, file));
        response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
        return response.end(content);
      }
    }

    if (request.method === 'POST') {
      const body = await readJson(request, url.pathname === '/api/dot' ? 6_000_000 : 500_000);
      switch (url.pathname) {
        case '/api/library': {
          const catalog = body.effort ? await getCodexCatalog() : [];
          return json(response, 200, board.updateLibrary(body, catalog));
        }
        case '/api/settings': {
          const catalog = body.codexEfforts ? await getCodexCatalog() : [];
          return json(response, 200, board.savePreferences(body, catalog));
        }
        case '/api/skills/suggest':
          return json(response, 200, { skills: board.suggestSkills(body.goal, body.manual, body.ignored) });
        case '/api/runtime':
          return json(response, 200, await getRuntime(true));
        case '/api/runs': {
          const project = await projectPath(body.project);
          const usesSavedEffort = Object.values(initialState.preferences.codexEfforts).some(Boolean);
          const catalog = body.codexEffort || usesSavedEffort || body.profiles?.length ? await getCodexCatalog() : [];
          const run = board.start(randomUUID(), project, body, catalog);
          return json(response, 201, { id: run.id });
        }
        case '/api/chat':
          return json(response, 200, board.sendChat(body.id, body));
        case '/api/github/checkout': {
          const slug = repositorySlug(body.repository);
          if (!slug) throw new RequestError('Укажи GitHub-репозиторий в формате owner/repository.');
          const key = slug.toLowerCase();
          if (!checkouts.has(key)) {
            checkouts.set(key, checkoutRepository(slug, dataDir).finally(() => checkouts.delete(key)));
          }
          try {
            return json(response, 200, { project: await checkouts.get(key) });
          } catch {
            throw new RequestError('Не удалось открыть репозиторий через Git. Проверь имя и доступ текущей учётной записи GitHub.', 422);
          }
        }
        case '/api/stop':
          return json(response, 200, board.cancel(body.id));
        case '/api/retry':
          return json(response, 200, board.retry(body.id, body.task));
        case '/api/skip':
          return json(response, 200, board.skip(body.id, body.task));
        case '/api/dot':
          return json(response, 200, board.importDot(body.id, body.report));
      }
    }
    return json(response, 404, { error: 'Страница не найдена.' });
  } catch (error) {
    if (!(error instanceof RequestError)) console.error(error);
    return json(response, error instanceof RequestError ? error.status : 500,
      { error: error instanceof RequestError ? error.message : 'Внутренняя ошибка доски.' });
  }
});

const port = Number(process.env.AGENT_BOARD_PORT || 4177);
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`Agent Board · ${url}`);
  if (process.platform === 'win32' && process.argv.includes('--open')) {
    const browser = spawn('explorer.exe', [url], { stdio: 'ignore', detached: true, windowsHide: true });
    browser.on('error', () => {});
    browser.unref();
  }
});
server.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});

const dotPoll = setInterval(() => board.checkDotFile(), 1500);
dotPoll.unref();
export function stopServer() {
  clearInterval(dotPoll);
  board.shutdown();
  server.close();
}
for (const name of ['SIGINT', 'SIGTERM']) process.on(name, stopServer);
