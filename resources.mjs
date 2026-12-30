import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const slugPattern = /^[a-z\d][a-z\d-]{0,38}\/[\w.-]{1,100}$/i;

export function repositorySlug(input) {
  if (typeof input !== 'string') return '';
  const slug = input.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '').replace(/\.git$/i, '');
  if (!slugPattern.test(slug) || /\/(?:\.|\.\.)$/u.test(slug)) return '';
  return slug;
}

export async function listRepositories(dataDir) {
  const catalog = join(dataDir, 'github-repositories.json');
  try {
    const { stdout } = await exec('gh', ['api', '--paginate', 'user/repos?per_page=100',
      '--jq', '.[] | [.full_name, .visibility] | @tsv'], {
      windowsHide: true, timeout: 20_000, maxBuffer: 2_000_000,
      env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    });
    const repositories = stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => {
      const [slug, visibility] = line.split('\t');
      return { slug, visibility };
    }).filter((entry) => repositorySlug(entry.slug) === entry.slug);
    return { repositories, source: 'cli' };
  } catch {
    const repositories = existsSync(catalog) ? JSON.parse(readFileSync(catalog, 'utf8')) : [];
    return { repositories, source: repositories.length ? 'connector' : 'manual' };
  }
}

export async function checkoutRepository(slug, dataDir) {
  const root = join(dataDir, 'repositories');
  const path = join(root, ...slug.toLowerCase().split('/'));
  const url = `https://github.com/${slug}.git`;
  mkdirSync(dirname(path), { recursive: true });
  const rootPath = realpathSync(root);
  const parentPath = realpathSync(dirname(path));
  if (relative(rootPath, parentPath).startsWith('..' + sep) || dirname(parentPath) !== rootPath) {
    throw new Error('Путь рабочей копии находится вне каталога репозиториев.');
  }
  const options = {
    windowsHide: true, timeout: 180_000, maxBuffer: 1_000_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
  };
  if (existsSync(path)) {
    if (relative(parentPath, realpathSync(path)) !== slug.toLowerCase().split('/')[1]) {
      throw new Error('Путь рабочей копии перенаправлен.');
    }
    const { stdout } = await exec('git', ['-C', path, 'remote', 'get-url', 'origin'], options);
    if (stdout.trim().toLowerCase() !== url.toLowerCase()) {
      throw new Error('В рабочей копии указан другой GitHub origin.');
    }
    return path;
  }
  await exec('git', ['-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
    'clone', '--no-recurse-submodules', '--', url, path], options);
  return path;
}

export class SkillsCatalog {
  constructor(dataDir) {
    this.indexPath = join(dataDir, 'skills-index.json');
    this.entries = new Map();
  }

  refresh() {
    const home = homedir();
    const roots = [
      join(home, '.config', 'opencode', 'skills'),
      join(home, '.opencode', 'skills'),
      join(home, '.claude', 'skills'),
      join(home, '.agents', 'skills'),
      join(process.env.CODEX_HOME || join(home, '.codex'), 'skills'),
      join(process.env.CODEX_HOME || join(home, '.codex'), 'plugins', 'cache'),
    ];
    const entries = new Map();
    const walk = (path, depth, scope) => {
      if (depth < 0 || !existsSync(path)) return;
      const skill = join(path, 'SKILL.md');
      if (existsSync(skill)) {
        try {
          const text = readFileSync(skill, 'utf8');
          const frontMatter = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/u)?.[1] || '';
          const field = (name) => {
            const value = frontMatter.split(/\r?\n/).find((line) => line.startsWith(name + ':'));
            return (value?.slice(name.length + 1).trim() || '').replace(/^['"]|['"]$/g, '');
          };
          const name = field('name') || path.split(sep).at(-1);
          const id = scope === 'plugin' ? path.split(sep).at(-4) + ':' + name : name;
          entries.set(id, { id, name, description: field('description').slice(0, 360), path: realpathSync(skill) });
        } catch {
          // A skill can be updated while the catalog is being built.
        }
        return;
      }
      let children;
      try {
        children = readdirSync(path, { withFileTypes: true });
      } catch {
        return;
      }
      for (const child of children) {
        if (child.isDirectory() && !['node_modules', '.git', '__pycache__'].includes(child.name)) {
          walk(join(path, child.name), depth - 1, scope);
        }
      }
    };
    for (const root of roots) {
      const plugin = root === roots.at(-1);
      walk(root, plugin ? 7 : 3, plugin ? 'plugin' : 'user');
    }
    this.entries = entries;
    const result = [...entries.values()].sort((a, b) => a.id.localeCompare(b.id));
    writeFileSync(this.indexPath, JSON.stringify(result, null, 2), 'utf8');
    return result;
  }

  list() {
    return this.entries.size ? [...this.entries.values()].sort((a, b) => a.id.localeCompare(b.id)) : this.refresh();
  }

  read(id) {
    if (!this.entries.size) this.refresh();
    const skill = this.entries.get(id);
    return skill ? { ...skill, text: readFileSync(skill.path, 'utf8') } : null;
  }
}
