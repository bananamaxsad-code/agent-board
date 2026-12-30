import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export const dotRoles = [
  { id: 'dot-analysis', name: 'Аналитик', brief: 'Уточни требования, критерии готовности и пограничные случаи.' },
  { id: 'dot-architecture', name: 'Архитектор', brief: 'Предложи архитектуру с учётом текущего кода и его ограничений.' },
  { id: 'dot-interface', name: 'Интерфейс', brief: 'Разбери сценарии использования, интерфейсы и обработку ошибок.' },
  { id: 'dot-qa', name: 'Тестировщик', brief: 'Предложи проверки результата, регрессий и пограничных сценариев.' },
  { id: 'dot-review', name: 'Ревьюер', brief: 'Найди потенциальные ошибки, риски и вопросы для проверки.' },
  { id: 'dot-docs', name: 'Документатор', brief: 'Определи, какие инструкции потребуются для запуска, использования и сопровождения.' },
];

const bundledOpenCode = process.env.LOCALAPPDATA &&
  join(process.env.LOCALAPPDATA, 'Programs', 'ai.opencode.desktop', 'opencode-cli.exe');

function desktopCodex() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return null;
  const root = join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
  if (!existsSync(root)) return null;
  try {
    return readdirSync(root)
      .map((folder) => join(root, folder, 'codex.exe'))
      .filter((file) => existsSync(file))
      .map((file) => ({ file, time: statSync(file).mtimeMs }))
      .sort((a, b) => b.time - a.time)[0]?.file;
  } catch {
    return null;
  }
}

export const commands = {
  codex: process.env.AGENT_BOARD_CODEX || desktopCodex() || 'codex',
  opencode: process.env.AGENT_BOARD_OPENCODE ||
    (bundledOpenCode && existsSync(bundledOpenCode) ? bundledOpenCode : 'opencode'),
};

function stop(child) {
  if (!child.pid) return;
  if (process.platform !== 'win32') {
    child.kill('SIGTERM');
    return;
  }
  const taskkill = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], {
    stdio: 'ignore', windowsHide: true,
  });
  taskkill.on('error', () => child.kill());
}

function runCommand(command, args, { cwd, input, onLine, signal, timeout = 20 * 60_000 }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Запуск остановлен'));
      return;
    }
    const child = spawn(command, args, { cwd, windowsHide: true });
    let stderr = '';
    let cancelled = '';
    const cancel = (reason) => {
      cancelled = reason;
      stop(child);
    };
    const abort = () => cancel('Запуск остановлен');
    const timer = setTimeout(() => cancel('Истекло время ожидания агента'), timeout);
    const lines = createInterface({ input: child.stdout });
    lines.on('line', onLine);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-1800); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    signal?.addEventListener('abort', abort, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      lines.close();
    };
    child.on('error', (error) => {
      cleanup();
      reject(new Error(error.code === 'ENOENT' ? `Команда не найдена: ${command}` : error.message));
    });
    child.on('close', (code) => {
      cleanup();
      if (cancelled || code !== 0) {
        reject(new Error(cancelled || stderr.trim() || `Команда завершилась с кодом ${code}`));
      } else {
        resolve();
      }
    });
  });
}

export async function inspectCLI(provider, cwd) {
  const output = [];
  await runCommand(commands[provider], ['--version'], {
    cwd, timeout: 12_000, onLine: (line) => output.push(line),
  });
  return output.join(' ').trim();
}

export async function listModels(cwd) {
  const models = [];
  await runCommand(commands.opencode, ['models'], {
    cwd, timeout: 35_000, onLine: (line) => {
      const model = line.trim();
      if (/^[\w.-]+\/\S+$/.test(model)) models.push(model);
    },
  });
  return [...new Set(models)];
}

export async function listCodexModels(cwd) {
  let output = '';
  await runCommand(commands.codex, ['debug', 'models'], {
    cwd, timeout: 15_000, onLine: (line) => { output += line + '\n'; },
  });
  return JSON.parse(output).models.filter((model) => model.visibility === 'list')
    .map((model) => ({
      id: model.slug,
      name: model.display_name || model.slug,
      defaultEffort: model.default_reasoning_level || '',
      efforts: (model.supported_reasoning_levels || [])
        .filter((level) => typeof level.effort === 'string')
        .map((level) => ({ id: level.effort, description: level.description || '' })),
    }));
}

export function isCodexLimit(error) {
  return error.code === 'CODEX_LIMIT' ||
    /usage[_ -]*limit|insufficient[_ -]*quota|quota.{0,30}(?:reached|exceeded|exhausted)|rate[_ -]*limit[_ -]*exceeded|you.ve hit your.{0,30}limit/i.test(error.message);
}

export async function runAgent(task, cwd, prompt, signal) {
  return task.provider === 'codex'
    ? runCodex(task, cwd, prompt, signal)
    : runOpenCode(task, cwd, prompt, signal);
}

async function runCodex(task, cwd, prompt, signal) {
  const scratch = await mkdtemp(join(tmpdir(), 'agent-board-codex-'));
  const output = join(scratch, 'report.txt');
  const args = ['exec', '--skip-git-repo-check', '--ephemeral', '--json', '--color', 'never',
    '--sandbox', task.mode === 'edit' ? 'workspace-write' : 'read-only',
    '--output-last-message', output];
  if (task.model) args.push('--model', task.model);
  if (task.effort) args.push('--effort', task.effort);
  args.push('-');
  let finalMessage = '';
  let sessionId = '';
  let failure = '';
  let quota = false;
  try {
    try {
      await runCommand(commands.codex, args, {
        cwd, signal, input: prompt, onLine: (line) => {
          const event = parseEvent(line);
          if (event?.type === 'thread.started' && typeof event.thread_id === 'string') sessionId = event.thread_id;
          if (event?.type === 'item.completed' && event.item?.type === 'agent_message') {
            finalMessage = event.item.text || '';
          }
          if (event?.type === 'turn.failed') {
            failure = event.error?.message || failure;
            quota ||= isCodexLimit(new Error(JSON.stringify(event.error)));
          }
          if (event?.type === 'error') failure = event.message || failure;
        },
      });
    } catch (error) {
      const problem = new Error(signal.aborted ? error.message : failure || error.message);
      if (!signal.aborted && quota) problem.code = 'CODEX_LIMIT';
      throw problem;
    }
    return { text: ((await readFile(output, 'utf8').catch(() => '')) || finalMessage).trim(), sessionId };
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

async function runOpenCode(task, cwd, prompt, signal) {
  const args = ['run', '--format', 'json', '--agent', task.mode === 'edit' ? 'build' : 'plan'];
  if (task.model) args.push('--model', task.model);
  args.push('--', prompt);
  let answer = '';
  let failure = '';
  let sessionId = '';
  try {
    await runCommand(commands.opencode, args, {
      cwd, signal, onLine: (line) => {
        const event = parseEvent(line);
        if (typeof event?.sessionID === 'string') sessionId = event.sessionID;
        if (event?.type === 'text' && typeof event.part?.text === 'string') {
          answer = `${answer}\n\n${event.part.text}`.trim().slice(-16_000);
        }
        if (event?.type === 'error') {
          failure = event.error?.data?.message || event.error?.message || 'OpenCode вернул ошибку.';
        }
      },
    });
  } catch (error) {
    throw new Error(signal.aborted ? error.message : failure || error.message);
  }
  if (failure) throw new Error(failure);
  return { text: answer, sessionId };
}

function parseEvent(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
