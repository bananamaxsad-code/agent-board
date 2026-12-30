import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { dotRoles } from '../agents.mjs';
import { limits } from '../preferences.mjs';
import { Board, promptFor } from '../workflow.mjs';

const models = [{ id: 'demo', efforts: [{ id: 'high' }] }];
const names = Array.from({ length: 130 }, (_, i) => `tool-${i}`);
const skills = {
  list: () => names.map((id) => ({ id, name: id })),
  read: (id) => names.includes(id) ? { id, name: id, path: `C:\\Tools\\${id}\\SKILL.md`, text: id.repeat(100) } : null,
};
function create(t) {
  const dir = mkdtempSync(join(tmpdir(), 'board-teams-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const board = new Board({ runs: [] }, dir, () => {}, skills);
  board.execute = (_, task) => { task.status = 'running'; };
  return board;
}
function profile(board, name, provider = 'dot', extra = {}) {
  return board.updateLibrary({ kind: 'profile', name, provider, brief: `Дай ответ от ${name}`, ...extra }, models);
}

test('six built-in and two custom Dot agents share a real batch file and replies reach the lead and chat', (t) => {
  const board = create(t);
  const a = profile(board, 'Копирайтер', 'dot', { skills: ['tool-129'] });
  const b = profile(board, 'Локализация');
  const run = board.start('eight', board.dataDir, { goal: 'Обзор', dotRoles: dotRoles.map((role) => role.id),
    profiles: [a.id, b.id], skills: names.slice(0, 7) });
  const packet = JSON.parse(readFileSync(run.dot.requestPath));
  assert.equal(packet.model, 'gpt-6.2-astra');
  assert.equal(packet.reasoning_effort, 'ultra');
  assert.equal(new Set(packet.roles.map((role) => role.id)).size, 8);
  assert.match(packet.roles[6].prompt, /tool-129/);
  assert.doesNotMatch(packet.roles[7].prompt, /tool-129/);
  assert.equal(run.tasks.at(-1).status, 'queued');
  board.updateLibrary({ kind: 'profile', id: b.id, remove: true });
  const reports = packet.roles.map(({ id }, index) => ({ id, text: `fixture-${index}` }));
  board.importDot(run.id, { batch: run.dot.batch, reports: reports.slice(0, 2) });
  assert.equal(run.tasks.at(-1).status, 'queued');
  writeFileSync(run.dot.reportPath, JSON.stringify({ batch: run.dot.batch, reports }));
  board.checkDotFile();
  assert.equal(run.tasks.at(-1).status, 'running');
  const prompt = promptFor(run, run.tasks.at(-1), board.projectChat(run), skills, board.dataDir);
  for (const { text } of reports) assert.ok(prompt.includes(text));
  assert.equal(board.chat(run.id).messages.filter((message) => message.kind === 'agent').length, 8);
  assert.throws(() => board.importDot(run.id, { batch: run.dot.batch, reports }));
});

test('roles on the same model stay distinct, preserve their private skills and allow more than four OpenCode analysts', (t) => {
  const board = create(t);
  assert.throws(() => profile(board, 'Ошибка', 'codex', { model: 'demo', effort: 'ultra' }), /недоступен/);
  const left = profile(board, 'A', 'codex', { model: 'demo', effort: 'high', skills: ['tool-7'] });
  const right = profile(board, 'B', 'codex', { model: 'demo', effort: 'high' });
  board.savePreferences({ parallelism: 12, skillLimit: 32, accent: 'mint', size: 15 });
  const run = board.start('roles', board.dataDir, { goal: 'Task', profiles: [left.id, right.id],
    models: names.slice(0, 10).map((id) => 'local/' + id), edit: true }, models);
  assert.equal(run.tasks.length, 13);
  assert.equal(run.tasks.filter((task) => task.status === 'running').length, 12);
  assert.equal(run.tasks.filter((task) => task.mode === 'edit').length, 1);
  const actor = run.tasks.find((item) => item.profileId === left.id);
  board.sendChat(run.id, { target: actor.id, text: 'test' });
  assert.equal(run.chatTasks[0].effort, 'high');
  assert.equal(run.chatTasks[0].skills[0].id, 'tool-7');
  assert.ok(run.chatTasks[0].description.includes(left.brief));
});

test('a whole skill catalog and long reports survive the Windows argument budget', (t) => {
  const board = create(t);
  board.savePreferences({ skillLimit: 32 });
  const goal = names.slice(-32).join(' ');
  const run = board.start('skills', board.dataDir, { goal, skills: names.slice(0, -32), lead: { provider: 'opencode' },
    models: ['demo/first', 'demo/second'] });
  assert.equal(run.skills.length, names.length);
  assert.equal(run.skills.filter((s) => s.source === 'auto').length, 32);
  for (const task of run.tasks.slice(0, -1)) {
    task.status = 'done';
    task.report = 'д'.repeat(11_999);
  }
  const task = run.tasks.at(-1);
  const prompt = promptFor(run, task, [], skills, board.dataDir);
  assert.ok(prompt.length < 15_000);
  const path = join(board.dataDir, 'context', run.id, task.id + '.json');
  assert.ok(prompt.includes(path));
  const manifest = JSON.parse(readFileSync(path));
  assert.equal(manifest.reports[1].report.length, 11_999);
  assert.deepEqual(new Set(manifest.skills.map((skill) => skill.id)), new Set(names));
});

test('saved teams survive restart, validate all references and keep permissions out of the template', (t) => {
  const board = create(t);
  const item = profile(board, 'Demo');
  board.updateLibrary({ kind: 'preset', name: 'Team', profiles: [item.id], skills: ['tool-7'], edit: true });
  const restored = new Board(structuredClone(board.state), board.dataDir, () => {}, skills);
  assert.equal(restored.snapshot().presets[0].edit, undefined);
  assert.equal(restored.snapshot().profiles[0].name, 'Demo');
  restored.updateLibrary({ kind: 'profile', id: item.id, remove: true });
  assert.deepEqual(restored.snapshot().presets[0].profiles, []);
  assert.throws(() => board.start('big', board.dataDir, { goal: 'test',
    models: names.slice(0, limits.team).map((id) => 'demo/' + id) }), /ведущим/);
  assert.throws(() => board.start('unknown', board.dataDir, { goal: 'test', profiles: ['missing'] }), /Состав/);
  assert.throws(() => board.start('unknown', board.dataDir, { goal: 'test', skills: ['missing'] }), /каталоге/);
  assert.throws(() => board.savePreferences({ parallelism: 13 }));
  assert.throws(() => board.savePreferences({ theme: 'missing' }));
});

test('the full 64-person team accepts a large Dot file and rejects duplicate external identities', (t) => {
  const board = create(t);
  const profiles = names.slice(0, 57).map((name) => profile(board, name).id);
  const run = board.start('full', board.dataDir, { goal: 'Review', profiles, dotRoles: dotRoles.map((item) => item.id) });
  const packet = JSON.parse(readFileSync(run.dot.requestPath));
  assert.equal(packet.roles.length, 63);
  const reports = packet.roles.map(({ id }, index) => ({ id, agentId: `agent-${index}`, model: packet.model,
    reasoning_effort: packet.reasoning_effort, text: 'д'.repeat(11_999) }));
  assert.throws(() => board.importDot(run.id, { batch: run.dot.batch,
    reports: [reports[0], { ...reports[1], agentId: 'agent-0' }] }), /отдельный ID/);
  assert.throws(() => board.importDot(run.id, { batch: run.dot.batch,
    reports: [{ ...reports[0], reasoning_effort: 'low' }] }), /другая модель/);
  writeFileSync(run.dot.reportPath, JSON.stringify({ batch: run.dot.batch, reports }));
  board.checkDotFile();
  assert.equal(run.tasks.filter((item) => item.dotAgentId && item.dotParametersReported).length, 63);
  assert.equal(run.tasks.at(-1).status, 'running');
  const latest = board.chat(run.id);
  assert.equal(latest.messages.length, 60);
  assert.equal(board.chat(run.id, latest.messages[0].id).messages.length, 4);
});
