import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sections } from '../src/navigation.mjs';
import { labs, featuredLabs, createLab } from '../src/playground/lab.ts';
import { workshops } from '../src/playground/workshops.ts';

test('each guide has one hands-on terminal', () => {
  const slugs = items => items.flatMap(item => item.items ? slugs(item.items) : item.slug);
  const guides = slugs(sections).filter(slug => slug !== 'index' && !/^android(\/|$)/.test(slug));
  assert.deepEqual([...Object.keys(featuredLabs), ...Object.keys(workshops)].sort(), guides.sort());
  assert.equal(Object.keys(labs).length, guides.length);
  assert.equal(new Set(Object.values(workshops).map(t => t.title)).size, Object.keys(workshops).length);
});

for (const [slug, task] of Object.entries(workshops)) {
  test(slug + ' requires a checked edit, an actual change and a new verification', () => {
    const lab = createLab(slug);
    const run = command => {
      const result = lab.run(command);
      assert.ok(!result.error, command + ' · ' + result.text);
      return result;
    };
    const failed = command => assert.equal(lab.run(command).error, true, command);
    const done = () => lab.goals().every(g => g.done);
    const edit = lab.commands.find(cmd => /^(sudo )?nano /.test(cmd));
    const fileHint = lab.goals().find(goal => goal.label === 'Dosya').hint;
    assert.deepEqual(lab.hintParts(fileHint), [edit, '\n' + task.target]);
    const path = run(edit).edit;
    assert.ok(path && !path.includes('bulgu.txt'));
    if (!path.startsWith('/home/ops/')) failed('nano ' + path);
    assert.ok(task.apply.length && task.verify.length);
    assert.ok(task.verify.some(([, before, after]) => before !== after));
    for (const cmd of lab.commands) {
      assert.ok(cmd.length <= 512 && !cmd.includes('\n'), cmd);
      assert.doesNotMatch(cmd, /:latest\b|curl\b[^|]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/);
    }
    const first = task.apply[0];
    failed(first);
    if (task.packages) {
      failed('sudo apt-get install ' + task.packages);
      run('sudo apt update && sudo apt install -y ' + task.packages);
    }
    for (const [cmd] of task.prepare ?? []) run(cmd);
    failed(task.check);
    lab.files.set(path, task.target + '\nunknown setting');
    failed(task.check + ' && ' + first);
    lab.files.set(path, task.target + '\n');
    assert.equal(run('cat ' + path).text.trim(), task.target.trim());
    failed(first);
    run(task.check);
    lab.files.set(path, '');
    failed(first);
    lab.files.set(path, task.target);
    run(task.check);
    if (task.apply.length > 1) failed(task.apply.at(-1));
    for (const [cmd, before] of task.verify) {
      if (before === null) failed(cmd);
      else assert.equal(run(cmd).text, before);
    }
    run(task.apply.join(' && '));
    assert.equal(done(), false);
    for (const [cmd, , after] of task.verify) assert.equal(run(cmd).text, after);
    assert.ok(done());
    lab.files.set(path, 'bad');
    assert.equal(done(), false);
    failed(task.check);
    failed(first);
    assert.equal(run(task.verify[0][0]).text, task.verify[0][2]);
    const fresh = createLab(slug);
    assert.equal(fresh.files.get(path), task.initial ?? '');
    assert.equal(fresh.goals().some(g => g.done), false);
  });
}

test('cloud-init checks package installation and the required user-data header', () => {
  const lab = createLab('how-to/cloud-init');
  const { target, check } = workshops['how-to/cloud-init'];
  const path = lab.run('nano user-data.yaml').edit;
  const status = 'dpkg -s cloud-image-utils';
  assert.ok(lab.run(status).error);
  lab.run('sudo apt-get update && sudo apt-get install cloud-image-utils');
  assert.match(lab.run(status).text, /install ok installed/);
  lab.files.set(path, target.slice(target.indexOf('\n') + 1));
  assert.ok(lab.run(check).error);
  lab.files.set(path, target);
  assert.ok(!lab.run(check).error);
});

test('Compose accepts reordered YAML but rejects duplicate keys and incorrect scalar types', () => {
  const lab = createLab('file-templates/docker-compose');
  const path = lab.run('nano compose.override.yaml').edit;
  const check = 'docker compose config -q';
  const text = "services:\n  api:\n    logging:\n      options: {max-file: '3', max-size: 10m}\n      driver: json-file";
  lab.files.set(path, text.replace("'3'", '3'));
  assert.ok(lab.run(check).error);
  lab.files.set(path, text + '\n      driver: json-file');
  assert.ok(lab.run(check).error);
  lab.files.set(path, text);
  assert.ok(!lab.run(check).error);
});

test('systemd accepts equivalent settings and unit names and keeps the last applied state', () => {
  const lab = createLab('runbooks/cpu-spike');
  lab.run('ps aux --sort=-%cpu | head -n 3');
  lab.run('sudo install -d -m 0755 /etc/systemd/system/export-worker.service.d');
  const path = lab.run('sudo nano /etc/systemd/system/export-worker.service.d/50-local.conf').edit;
  lab.files.set(path, '[Service]\nEnvironment=WORKERS=2\nCPUQuota = 200%');
  const probe = 'systemctl show export-worker.service -p CPUQuotaPerSecUSec';
  assert.equal(lab.run(probe).text, 'CPUQuotaPerSecUSec=infinity');
  lab.run('sudo systemd-analyze verify export-worker.service');
  assert.ok(lab.run('sudo systemctl daemon-reload.service').error);
  lab.run('sudo systemctl daemon-reload && sudo systemctl restart export-worker');
  assert.equal(lab.run(probe).text, 'CPUQuotaPerSecUSec=2s');
  lab.files.set(path, '[Service]\nCPUQuota=400%');
  assert.ok(lab.run('sudo systemctl restart export-worker').error);
  assert.equal(lab.run(probe).text, 'CPUQuotaPerSecUSec=2s');
});

test('cron rejects a missing final newline', () => {
  const lab = createLab('scripts/library/maintenance');
  const { file, target, check } = workshops['scripts/library/maintenance'];
  lab.run('sudo bash -n /usr/local/bin/maintenance.sh');
  lab.files.set(file, target.trimEnd());
  assert.ok(lab.run(check).error);
  lab.files.set(file, target);
  assert.ok(!lab.run(check).error);
});
