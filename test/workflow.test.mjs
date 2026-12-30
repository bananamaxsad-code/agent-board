import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isCodexLimit } from '../agents.mjs';
import { defaultPreferences, readPreferences } from '../preferences.mjs';
import { recommendSkills } from '../skill-matching.mjs';
import { Board } from '../workflow.mjs';

const catalog = [
  { id: 'gpt-6.3-astra', efforts: [{ id: 'medium' }, { id: 'persistent' }] },
  { id: 'gpt-6-luna', efforts: [{ id: 'low' }, { id: 'max' }] },
];

function fixture() {
  const project = mkdtempSync(join(tmpdir(), 'agent-board-test-'));
  const board = new Board({ runs: [] }, project, () => {});
  board.execute = (_run, task) => { task.status = 'running'; };
  return { board, project };
}

test('model-specific defaults are read from saved preferences', () => {
  const { board, project } = fixture();
  board.savePreferences({ codexModel: 'gpt-6.3-astra', codexEfforts: {
    'gpt-6.3-astra': 'medium', 'gpt-6-luna': 'max',
  } }, catalog);
  const run = board.start('demo', project, { goal: 'Review the booking workflow.' }, catalog);
  assert.equal(run.tasks[0].model, 'gpt-6.3-astra');
  assert.equal(run.tasks[0].effort, 'medium');
  assert.deepEqual(readPreferences({}).codexEfforts, defaultPreferences.codexEfforts);
});

test('a level unknown to the model is rejected before creating a run', () => {
  const { board, project } = fixture();
  assert.throws(() => board.start('demo', project, {
    goal: 'Review the booking workflow.', lead: { provider: 'codex', model: 'gpt-6-luna' },
    codexEffort: 'persistent',
  }, catalog), /недоступен/);
  assert.equal(board.snapshot().runs.length, 0);
});

test('the run override is preserved for a Codex follow-up in the shared chat', () => {
  const { board, project } = fixture();
  board.savePreferences({ codexModel: 'gpt-6-luna', codexEfforts: { 'gpt-6-luna': 'max' } }, catalog);
  const run = board.start('demo', project, { goal: 'Review the booking workflow.', codexEffort: 'low' }, catalog);
  const [lead] = run.tasks;
  lead.status = 'done';
  board.sendChat(run.id, { target: lead.id, text: 'Which test should run first?' });
  assert.equal(run.chatTasks[0].provider, 'codex');
  assert.equal(run.chatTasks[0].model, 'gpt-6-luna');
  assert.equal(run.chatTasks[0].effort, 'low');
});

test('a Codex quota error releases the Dot stage and leaves OpenCode ready', () => {
  const { board, project } = fixture();
  const run = board.start('demo', project, {
    goal: 'Review the booking workflow.', lead: { provider: 'opencode', model: 'opencode/example' },
    codexAdvisor: true, codexModel: 'gpt-6.3-astra', codexEffort: 'medium', dotRoles: ['dot-qa'],
  }, catalog);
  const [codex, dot, openCode] = run.tasks;
  const failure = new Error('You have hit your usage limit.');
  assert.equal(isCodexLimit(failure), true);
  board.pauseCodex(run, codex, failure);
  board.pump(run);
  assert.equal(codex.status, 'skipped');
  assert.equal(dot.status, 'waiting');
  const request = JSON.parse(readFileSync(run.dot.requestPath, 'utf8'));
  assert.equal(request.model, 'gpt-6.2-astra');
  assert.equal(request.reasoning_effort, 'ultra');
  board.importDot(run.id, { batch: run.dot.batch, reports: [{ id: dot.id, text: 'Check overlapping bookings.' }] });
  assert.equal(openCode.status, 'running');
});

test('automatic skills honor manual exclusions and require a matching task', () => {
  const skills = ['impeccable', 'improve-animations', 'frontend-design', 'pdf:pdf'].map((id) => ({ id, name: id }));
  assert.deepEqual(recommendSkills(skills, 'Добавь анимации в интерфейс', 2, ['impeccable']).map((item) => item.id),
    ['improve-animations', 'frontend-design']);
  assert.deepEqual(recommendSkills(skills, 'Собери PDF').map((item) => item.id), ['pdf:pdf']);
  assert.deepEqual(recommendSkills(skills, 'Проверь расписание'), []);
});
