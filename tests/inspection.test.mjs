import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sections } from '../src/navigation.mjs';
import { labs } from '../src/playground/lab.ts';
import { inspections } from '../src/playground/inspections.ts';
import { createInspection } from '../src/playground/labs/inspection.ts';

const dir = new URL('../src/playground/scenarios/', import.meta.url);
const scenarios = readdirSync(dir).filter(file => file.endsWith('.json'))
  .map(file => JSON.parse(readFileSync(new URL(file, dir), 'utf8')));
function session(id) {
  const scenario = scenarios.find(s => s.id === id);
  const { labels } = inspections.find(s => s.id === id);
  const lab = createInspection(scenario, labels);
  const run = i => lab.run(lab.commands[i]);
  return { lab, scenario, run };
}

test('every handbook guide has exactly one terminal drawn from its own subject', () => {
  const slugs = items => items.flatMap(item => item.items ? slugs(item.items) : item.slug);
  const guides = slugs(sections).filter(slug => slug !== 'index' && !/^android(\/|$)/.test(slug));
  const assigned = [...Object.keys(labs), ...inspections.flatMap(entry => entry.guides)];
  assert.deepEqual(assigned.sort(), guides.sort());
  assert.equal(new Set(inspections.map(entry => entry.id)).size, inspections.length);
  for (const { id, guides, labels } of inspections) {
    const { lab, scenario } = session(id);
    for (const slug of guides) assert.ok([scenario.relatedGuide].flat().includes(slug), slug);
    assert.ok(labels.length >= 2, id);
    assert.equal(lab.goals().length, labels.length + 1, id);
    assert.equal(new Set(lab.commands).size, lab.commands.length, id);
    assert.deepEqual(lab.run('help').text.split('\n'), lab.commands);
    for (const command of ['cat /etc/passwd', 'nano /tmp/test', 'nano ~/../bulgu.txt', lab.commands[0] + ' && echo extra']) {
      assert.equal(lab.run(command).error, true, id + ' · ' + command);
    }
    assert.ok(lab.goals().every(task => !task.done && task.hint), id);
  }
});

test('every inspection supports its probes, output variants and an editable, session-local finding', () => {
  for (const { id, labels } of inspections) {
    const { scenario, lab, run } = session(id);
    const probes = scenario.steps.filter(step => step.expectedOutput);
    const answer = scenario.steps.findLast(step => step.type === 'answer');
    assert.equal(lab.question, answer.question);
    assert.equal(lab.explanation, answer.explanation);
    for (let i = 0; i < labels.length; i++) {
      const result = run(i);
      assert.equal(result.text, probes[i].outputByCommand?.[lab.commands[i]] ?? probes[i].expectedOutput, id);
      assert.equal(result.table, probes[i].table);
      assert.ok(lab.goals()[i].done, id);
    }
    const report = lab.run('nano ~/bulgu.txt').edit;
    assert.equal(report, '~/bulgu.txt');
    assert.equal(lab.goals().at(-1).done, false);
    lab.files.set(report, 'ilk satır\n' + answer.acceptedCommands[0]);
    assert.equal(lab.goals().at(-1).done, false);
    for (const value of answer.acceptedCommands) {
      lab.files.set(report, value + '\n');
      assert.ok(lab.goals().every(task => task.done), id);
    }
    lab.files.set(report, 'hatalı');
    assert.equal(lab.run('cat ~/bulgu.txt').text, 'hatalı');
    assert.equal(lab.goals().at(-1).done, false);
    assert.equal(session(id).lab.files.get(report), '');
    assert.equal(lab.run('clear').clear, true);
    assert.ok(lab.goals()[0].done, id);
  }
});

test('independent probes allow reordering and aliases without advancing unrelated goals', () => {
  const { lab } = session('host-inventory');
  assert.match(lab.run('uname -m -r').text, /x86_64/);
  assert.equal(lab.run('hostname').text, 'web-01');
  assert.equal(lab.run('hostnamectl --static').text, 'web-01');
  assert.deepEqual(lab.goals().map(t => t.done), [false, true, false, true, false]);
  lab.files.set('~/bulgu.txt', 'AMD64');
  assert.equal(lab.goals().at(-1).done, true);
  assert.equal(lab.goals().every(task => task.done), false);
});

test('exit status must immediately follow the measured command', () => {
  for (const [id, status] of [['health-check-exit', 1], ['clamav-test-alert', 3]]) {
    const { lab, run } = session(id);
    assert.equal(run(status).error, true);
    run(status - 1);
    lab.run('clear');
    assert.equal(run(status).error, true);
    run(status - 1);
    assert.equal(lab.run('echo "$?"').text, '1');
    assert.equal(run(status).error, true);
  }
});

test('backup, restore and journal checks reflect prior actions', () => {
  const backup = session('db-backup-run');
  assert.equal(backup.run(2).error, true);
  assert.equal(backup.run(3).error, true);
  const restore = session('restore-scratch');
  assert.equal(restore.run(3).error, true);
  assert.equal(restore.run(4).error, true);
  restore.run(0);
  restore.run(1);
  assert.equal(restore.run(2).text, '0');
  assert.match(restore.run(3).text, /COPY 3240/);
  assert.equal(restore.run(2).text, '1');
  assert.equal(restore.run(3).error, true);
  const loki = session('loki-smoke');
  assert.equal(loki.run(2).error, true);
  assert.equal(loki.run(4).error, true);
  loki.run(1);
  assert.match(loki.run(2).text, /prova-052/);
});
