import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';
import { sections } from '../src/navigation.mjs';
import { runnableLines } from '../src/playground/inline-lines.ts';
import { guideCommands, ubuntu } from '../src/playground/ubuntu.ts';
import { workshops } from '../src/playground/workshops.ts';

const groups = sections.flatMap(s => s.items).filter(s => ['Bash scriptleri','Kontrol listeleri'].includes(s.label));
const pages = groups.flatMap(g => g.items.flatMap(s => s.items ?? [s]));
const source = slug => readFileSync(new URL('../docs/' + (slug === 'scripts' ? 'scripts/index' : slug) + '.md',import.meta.url),'utf8');
const failures = {
  'scripts/bash-guide':[126,1],
  'scripts/conventions':[1],
  'scripts/execution':[3],
  'scripts/automation':[22],
  'scripts/safety':[1,1],
  'scripts/library/health-check':[7],
  'checklists/prod-ready':[22],
};

function syntax(code) {
  // Parse only. These examples include privileged operations on the target Linux host.
  const result = spawnSync('bash',['-n'],{input:code,encoding:'utf8',env:{PATH:'/usr/bin:/bin'}});
  assert.equal(result.status,0,result.stderr);
}

for (const {slug} of pages) test(slug + ' supports the complete walkthrough, including expected failures', () => {
  const body = source(slug);
  const {commands,examples} = guideCommands(slug,body,[{relatedGuide:slug,steps:[{
    acceptedCommands:body.split('\n'),expectedOutput:'canned answer',
  }]}]);
  assert.deepEqual(examples,{});
  const machine = ubuntu(slug,examples,commands);
  const parts = [...body.matchAll(/^```([^\n]*)\n([\s\S]*?)^```/gm)];
  const errors = [];
  let blocks = 0;
  for (const [i,[,meta,code]] of parts.entries()) {
    if (meta === 'yaml' && slug === 'scripts/automation') syntax(parse(code).jobs.deploy.steps[0].run);
    if (!/^(bash|shell|sh)\b/.test(meta)) continue;
    syntax(code);
    if (meta.includes('frame="code"')) {
      assert.match(meta,/title="/);
      if (code.startsWith('#!')) assert.match(code,/^#!\/usr\/bin\/env bash\nset -Eeuo pipefail\n/);
      continue;
    }
    blocks++;
    const {lines,actions} = runnableLines(code.split('\n'),new Set(commands));
    assert.ok(lines.length);
    assert.deepEqual(actions,lines,code);
    for (const {text} of actions) {
      assert.ok(text.length <= 512 && machine.supports(text),text);
      const result = machine.run(text);
      if (result.edit) {
        const next = parts[i+1];
        assert.match(next[1],/^(ini|bash) title=/);
        assert.equal(next[2].trimEnd(),workshops[slug].target);
        assert.equal(machine.save(result.edit,next[2],text),undefined);
      }
      if (result.error) errors.push([text,result.exitCode ?? 1,result.text]);
    }
  }
  assert.ok(blocks >= 2);
  assert.deepEqual(errors.map(([,code]) => code),failures[slug] ?? [],JSON.stringify(errors));
});

function session(slug) {
  const m = ubuntu(slug);
  const run = (cmd,code = 0) => {
    assert.ok(m.supports(cmd),cmd);
    const result = m.run(cmd);
    assert.equal(result.exitCode ?? (result.error ? 1 : 0),code,cmd + ' · ' + result.text);
    return result.text;
  };
  return {m,run};
}

test('only executable reviewed training files can update reports, with live permissions and input', () => {
  const {m,run} = session('scripts');
  const path = '/home/ops/report.sh';
  const script = workshops.scripts.target;
  run('chmod 0700 report.sh');
  m.save(path,script + '\necho surprise','nano report.sh');
  run('bash -n report.sh',1);
  run('./report.sh',1);
  assert.equal(m.files.has('/home/ops/report.txt'),false);
  m.save(path,script,'nano report.sh');
  run('umask 077');
  run('./report.sh');
  run('./report.sh');
  assert.equal(run('cat report.txt'),run('hostname') + '\n' + run('df -h /'));
  assert.equal(run("stat -c '%a' report.txt"),'600');
  run('chmod 0600 report.sh');
  run('./report.sh',126);
  run('cd /tmp');
  run('./report.sh',1);
  assert.equal(m.files.has('/tmp/report.txt'),false);
  const count = session('scripts/bash-guide');
  count.m.save('/home/ops/count.sh',workshops['scripts/bash-guide'].target,'nano count.sh');
  count.run('chmod 0700 count.sh');
  count.m.files.set('/home/ops/daily report.txt','one\ntwo');
  count.run('./count.sh');
  assert.equal(count.run('cat count.txt'),'1');
  assert.equal(count.run("grep -n '^ERROR ' batch.log"),'2:ERROR timeout\n4:ERROR unavailable');
});

test('a child umask leaves the parent and existing objects alone, even on failure', () => {
  const slug = 'scripts/conventions';
  const {m,run} = session(slug);
  m.save('/home/ops/workspace.sh',workshops[slug].target,'nano workspace.sh');
  run('chmod 0700 workspace.sh');
  run('umask 027');
  run('./workspace.sh');
  assert.equal(run("stat -c '%a' reports reports/status"),'700\n600');
  run('chmod 0400 reports/status');
  run('./workspace.sh',1);
  assert.equal(run('umask'),'0027');
  assert.equal(run('cat reports/status'),'ready');
  run('chmod 0640 reports/status');
  run('./workspace.sh');
  assert.equal(run("stat -c '%a' reports/status"),'640');
  assert.equal(run('wc -l reports/status'),'1 reports/status');
});

test('the report unit must still match its reviewed contents on reload and start', () => {
  const slug = 'scripts/execution';
  const {m,run} = session(slug);
  const {file,target,check,apply:[reload,start]} = workshops[slug];
  m.save(file,target,'sudo nano ' + file);
  run(reload,1);
  run(check);
  run(start,1);
  run(reload);
  m.save(file,target.replace('User=reports','User=root'),'sudo nano ' + file);
  run(start,1);
  run(check,1);
});

test('only known fixture bytes and trusted manifests pass integrity checks', () => {
  const safety = session('scripts/safety');
  const sha = (data,encoding) => createHash('sha256').update(data,encoding).digest('hex');
  const digest = sha(safety.m.files.get('/home/ops/release.txt'),'utf8');
  assert.equal(safety.run('cat SHA256SUMS'),digest + '  release.txt');
  safety.run('echo changed > release.txt');
  safety.run('sha256sum -c SHA256SUMS',1);
  safety.m.files.set('/home/ops/SHA256SUMS','');
  safety.run('sha256sum -c SHA256SUMS',1);
  const {m,run} = session('scripts/library/backup');
  const path = '/var/backups/db/db-2026-01-12_094800.sql.gz';
  assert.equal(run('sudo sha256sum ' + path),sha(m.files.get(path),'latin1') + '  ' + path);
  run('sha256sum ' + path,1);
  m.files.set(path,'broken');
  run('sudo sha256sum -c /root/db.sha256',1);
  run('sudo gzip -t ' + path,1);
  run('sudo sha256sum ' + path,1);
});

test('the restore needs an isolated target, readable sample, manifest and connection', () => {
  const {m,run} = session('scripts/library/restore');
  const path = '/var/backups/db/db-2026-01-12_094800.sql.gz';
  const load = 'sudo gzip -dc ' + path + ' | docker exec -i staging-db psql -X -q -v ON_ERROR_STOP=1 -1 -f - -U drill -d drill_db';
  const query = "docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT count(*) FROM orders;'";
  assert.ok(!m.supports(load.replace('staging-db','production')));
  run(query,1);
  run('sudo gzip -t ' + path);
  run('sudo sha256sum -c /root/db.sha256');
  run('docker exec staging-db pg_isready -q -U drill -d drill_db');
  run(load,1);
  assert.equal(run("docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT current_database(), current_user, count(*) FROM pg_tables WHERE schemaname = $$public$$;'"),'drill_db|drill|0');
  run(load);
  run(load,3);
  assert.equal(run(query),'2');
});

test('maintenance models a dry run only and preserves Docker volumes', () => {
  const {m,run} = session('scripts/library/maintenance');
  const plan = 'sudo ALLOW_VOLUME_PRUNE=0 DRY_RUN=1 /usr/local/bin/maintenance.sh';
  assert.ok(!m.supports(plan.replace('DRY_RUN=1','DRY_RUN=0')));
  assert.ok(!m.supports(plan.replace('PRUNE=0','PRUNE=1')));
  const volumes = run('docker volume ls -q');
  assert.ok(volumes);
  assert.match(run(plan),/builder prune --filter until=168h/);
  assert.equal(run('docker volume ls -q'),volumes);
  run('sudo systemctl stop docker');
  run(plan,1);
  run('sudo systemctl start docker');
  m.save('/usr/local/bin/maintenance.sh','updated','sudo nano /usr/local/bin/maintenance.sh');
  run(plan,1);
});

test('handover separates group membership, SSH validation and individual daemon status', () => {
  for (const slug of ['scripts/library/bootstrap','scripts/library/audit','checklists/server-first-setup']) {
    const {run} = session(slug);
    assert.doesNotMatch(run('id -nG'),/\bdocker\b/);
    run('sshd -t',1);
    run('sudo sshd -t');
    run('ufw status verbose',1);
    if (slug === 'checklists/server-first-setup') continue;
    run('sudo systemctl stop fail2ban');
    run('systemctl is-active fail2ban',3);
    assert.equal(run('systemctl is-active docker'),'active');
  }
});

test('a completed HTTP exchange can still block the deployment', () => {
  const code = "curl -sS -o /dev/null -w '%{http_code}\\n' https://shop.example.com/readyz";
  for (const slug of ['scripts/automation','checklists/app-launch','checklists/prod-ready']) {
    const {run} = session(slug);
    for (const [unit,status] of [['api','502'],['postgres','503']]) {
      run('docker compose stop ' + unit);
      run('docker compose config --quiet');
      assert.equal(run(code),status);
      assert.equal(run('echo $?'),'0');
      run('curl -fsS https://shop.example.com/readyz',22);
      run('docker compose start ' + unit);
      assert.equal(run(code),'200');
    }
  }
});
