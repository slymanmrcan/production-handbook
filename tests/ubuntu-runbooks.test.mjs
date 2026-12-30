import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sections } from '../src/navigation.mjs';
import { runnableLines } from '../src/playground/inline-lines.ts';
import { guideCommands, ubuntu } from '../src/playground/ubuntu.ts';
import { workshops } from '../src/playground/workshops.ts';

const group = sections.flatMap(s => s.items).find(s => s.label === 'Olay müdahalesi');
const pages = group.items.flatMap(s => s.items ?? [s]);
const source = slug => readFileSync(new URL('../docs/' + (slug === 'runbooks' ? 'runbooks/index' : slug) + '.md',import.meta.url),'utf8');
const expected = {
  'suspected-compromise': [2],
  'service-down': [3,1,7],
  'deploy-rollback': [22],
  'config-deploy-fail': [1,7],
  'ssh-lockout': [255],
  'disk-full': [1],
  'tls-renewal': [22],
  'cert-expired': [60,60],
  'dns-issues': [22],
  'db-down': [22],
  'backup-restore-fail': [1],
};

for (const {slug} of pages) test(slug + ' runs the documented steps in order without scenario answers', () => {
  const body = source(slug);
  const {commands,examples} = guideCommands(slug,body,[{relatedGuide:slug,steps:[{
    acceptedCommands:body.split('\n'),expectedOutput:'canned',
  }]}]);
  assert.deepEqual(examples,{});
  const machine = ubuntu(slug,examples,commands);
  const parts = [...body.matchAll(/^```([^\n]*)\n([\s\S]*?)^```/gm)];
  const errors = [];
  let count = 0;
  for (const [i,[,meta,code]] of parts.entries()) {
    if (!/^(bash|sh|shell)\b/.test(meta)) continue;
    const syntax = spawnSync('bash',['-n'],{input:code,encoding:'utf8',env:{PATH:'/usr/bin:/bin'}});
    assert.equal(syntax.status,0,syntax.stderr);
    if (meta.includes('frame="code"')) {
      assert.match(meta,/title="/);
      continue;
    }
    const {lines,actions} = runnableLines(code.split('\n'),new Set(commands));
    assert.ok(lines.length);
    assert.deepEqual(lines,actions,code);
    for (const {text} of actions) {
      assert.ok(machine.supports(text) && text.length <= 512,text);
      count++;
      const result = machine.run(text);
      if (result.error) errors.push([text,result.exitCode ?? 1]);
      if (result.edit) {
        assert.match(parts[i+1][1],/^(nginx|ini|text)$/);
        assert.equal(machine.save(result.edit,parts[i+1][2],text),undefined);
      }
    }
  }
  assert.ok(count);
  assert.deepEqual(errors.map(([,code]) => code),expected[slug.split('/')[1]] ?? [],JSON.stringify(errors));
});

function session(name) {
  const slug = name ? 'runbooks/' + name : 'runbooks';
  const machine = ubuntu(slug);
  const task = workshops[slug];
  function run(cmd,code = 0) {
    assert.ok(machine.supports(cmd),cmd);
    const result = machine.run(cmd);
    assert.equal(!!result.error,code !== 0,cmd + ' · ' + result.text);
    assert.equal(machine.run('echo $?').text,String(code),cmd);
    return result.text;
  }
  function save(path,content) {
    const cmd = (path.startsWith('/') ? 'sudo ' : '') + 'nano ' + path;
    const {edit} = machine.run(cmd);
    assert.ok(edit,cmd);
    assert.equal(machine.save(edit,content,cmd),undefined);
  }
  const line = prefix => {
    const command = source(slug).split('\n').find(s => s.startsWith(prefix));
    assert.ok(command,prefix);
    return command;
  };
  return {machine,run,line,save,task,edit:(data = task.target) => save(task.file,data)};
}

test('first response records real session state privately and does not repair the incident', () => {
  const {run} = session();
  run('umask 077');
  run('date -u > incident.txt');
  run('hostname >> incident.txt');
  run('systemctl --failed >> incident.txt');
  assert.equal(run("stat -c '%a' incident.txt"),'600');
  assert.equal(run('cat incident.txt'),[run('date -u'),run('hostname'),run('systemctl --failed')].join('\n'));
  assert.match(run('cat incident.txt'),/orders.service loaded failed/);
  run('sudo systemctl restart orders',1);
  run('sudo -u app test -r /home/ops/incident.txt',1);
  session().run('cat incident.txt',1);
});

test('the evidence manifest covers the copied bytes and rejects changed data and forged manifests', () => {
  const {run,save,line,machine} = session('suspected-compromise');
  const command = line('sha256sum evidence');
  const check = line('sha256sum -c');
  run('umask 077');
  run('mkdir evidence');
  run(command,1);
  const names = ['ssh.log','sudo.log'];
  for (const name of names) run('cp ' + name + ' evidence/' + name);
  run(command);
  const text = names.map(name => {
    const content = machine.files.get('/home/ops/evidence/' + name);
    return createHash('sha256').update(content).digest('hex') + '  evidence/' + name;
  }).join('\n');
  assert.equal(run('cat evidence/SHA256SUMS'),text);
  assert.equal(run(check),'evidence/ssh.log: OK\nevidence/sudo.log: OK');
  save('evidence/ssh.log','changed');
  assert.match(run(check,1),/FAILED/);
  assert.match(run(command,1),/Simülasyon/);
  assert.match(run('cat ssh.log'),/Accepted/);
  save('evidence/SHA256SUMS','invalid');
  assert.match(run(check,1),/Simülasyon/);
  run('sudo ls -la /var/spool/cron/crontabs',2);
});

test('failed orders unit, journal, port and HTTP readiness change together', () => {
  const {run,task,edit} = session('service-down');
  const probe = task.verify[1][0], socket = 'sudo ss -lntp | grep 4200';
  assert.match(run('systemctl --failed'),/orders/);
  run(probe,7);
  run(socket,1);
  run(task.apply[1],1);
  edit('[Service]\nExecStart=/opt/orders/current/start.sh');
  run(task.check,1);
  edit();
  run(task.check);
  run(task.apply[0]);
  edit('[Service]\nExecStart=invalid');
  run(task.apply[1],1);
  run(probe,7);
  edit();
  run(task.check);
  run(task.apply[0]);
  run(task.apply[1]);
  assert.equal(run(probe),'ok');
  assert.match(run(socket),/127\.0\.0\.1:4200/);
  assert.doesNotMatch(run('systemctl --failed'),/orders/);
  assert.match(run('journalctl -u orders -b -n 20 --no-pager'),/203\/EXEC[\s\S]+Started orders/);
  run('sudo systemctl stop orders');
  run(probe,7);
  run(socket,1);
  run('systemctl is-active orders',3);
});

test('payments rollback checks version, schema and Compose selection before restoring service', () => {
  const {run,line,machine} = session('deploy-rollback');
  const inspect = line('docker inspect'), ready = line('curl '), apply = line('IMAGE_TAG=v2.8.0 docker compose up');
  run(ready,22);
  assert.match(run(inspect),/v2\.8\.1 unhealthy/);
  run(apply,1);
  run(line('cat .last-good'));
  run(apply,1);
  run(line('IMAGE_TAG=v2.8.0 docker compose config'));
  assert.equal(machine.supports(apply.replace('--no-deps ','')),false);
  run(apply);
  assert.match(run(inspect),/v2\.8\.0 healthy/);
  assert.equal(JSON.parse(run(ready)).version,'v2.8.0');
  run('sudo systemctl stop docker');
  run(ready,7);
  run(inspect,1);
});

test('staging configuration validation enforces the expected keys, permissions and revision', () => {
  const {run,edit,task} = session('config-deploy-fail');
  const apply = task.apply[1], probe = task.verify[0][0];
  run(task.check,1);
  run(probe,7);
  run('sudo ss -lntp | grep 4300',1);
  edit();
  run(apply,1);
  run('chmod 644 .env.staging');
  run(task.check,1);
  run('chmod 600 .env.staging');
  run(task.check);
  edit(task.target + '\nUNEXPECTED=1');
  run(apply,1);
  run(probe,7);
  edit();
  run(task.check);
  run(apply);
  assert.equal(run(probe),'ready');
  assert.match(run('sudo ss -lntp | grep 4300'),/127\.0\.0\.1:4300/);
  edit(task.initial);
  run(task.check,1);
  assert.equal(run(probe),'ready');
});

test('SSH recovery uses the filesystem permissions and requires a second login', () => {
  const {run,line} = session('ssh-lockout');
  const login = line('ssh -p'), journal = line('sudo journalctl'), fix = line('chmod ');
  run(login,255);
  run(fix,1);
  assert.match(run(journal),/bad ownership/);
  assert.match(run(line('ls -ld')),/-rw-rw-r--/);
  run(fix);
  assert.equal(run(line('stat -c')),'600');
  assert.doesNotMatch(run(journal),/Accepted/);
  run(login);
  assert.match(run(journal),/Accepted publickey/);
  run('chmod 664 ~/.ssh/authorized_keys');
  run(login,255);
  run(fix);
  run('chmod 777 ~/.ssh');
  run(login,255);
});

for (const name of ['incident-response','tls-renewal','lb-healthcheck','ddos-rate-limit','network-latency']) {
  test(name + ' checks the saved Nginx snippet again at reload and supports rollback', () => {
    const {run,task,line,edit,machine} = session(name);
    const path = task.file;
    const before = machine.files.get(path);
    const cmd = name === 'network-latency' ? 'tail -n 1 latency.tsv' :
      name === 'ddos-rate-limit' ? 'tail -n 1 replay.tsv' : task.verify[0][0];
    const initial = () => run(cmd,name === 'tls-renewal' ? 22 : 0);
    const first = initial();
    edit();
    run('nginx -t',1);
    run(task.apply[0],1);
    run(task.check);
    edit('bad config');
    run(task.apply[0],1);
    run(line('sudo nginx -t &&'),1);
    assert.equal(initial(),first);
    edit();
    run(line('sudo nginx -t &&'));
    const result = run(cmd);
    assert.notEqual(result,first);
    if (name === 'incident-response') {
      assert.match(result,/503\nretry-after: 120/);
      assert.match(run(task.verify[1][0]),/200/);
    }
    if (name === 'lb-healthcheck') {
      run('sudo systemctl stop app');
      assert.match(run(cmd),/502/);
      run('sudo systemctl start app');
    }
    if (name === 'tls-renewal') {
      assert.equal(result,'web-01-probe');
      assert.equal(machine.supports('sudo certbot renew --cert-name docs.example.com --dry-run'),false);
    }
    edit(before);
    assert.equal(run(cmd),result);
    run(line('sudo nginx -t &&'));
    assert.equal(initial(),first);
  });
}

test('certificate dates use the lab clock and a valid syntax test alone never repairs a missing chain', () => {
  const {run,line,save} = session('cert-expired');
  const file = '/etc/nginx/snippets/shop-tls.conf';
  const probe = line('curl -I'), reload = 'sudo systemctl reload nginx';
  assert.match(run('date -u'),/May 12/);
  run(probe,60);
  run('sudo nginx -t');
  run(reload,1);
  const next = run('cat ' + file).replace('cert.pem','fullchain.pem');
  save(file,next);
  run('sudo nginx -t');
  save(file,next.replace('privkey','wrong'));
  run(reload,1);
  run(probe,60);
  save(file,next);
  run(line('sudo nginx -t &&'));
  assert.match(run(probe),/200/);
  run('sudo systemctl stop nginx');
  run(probe,1);
});

test('cached DNS, local cache, expiry and package availability are independent', () => {
  const {run,line} = session('dns-issues');
  const curl = line('curl -fsS https'), getent = line('getent ');
  assert.match(run('resolvectl status'),/ens18[\s\S]+192\.0\.2\.53/);
  run('sleep 180',1);
  run(curl,22);
  run(line('dig @192.0.2.53'));
  run(line('dig @192.0.2.54'));
  run('sudo resolvectl flush-caches');
  assert.match(run(getent),/192\.0\.2\.30/);
  run('sleep 180',1);
  run(line('curl -fsS --resolve'));
  run('sleep 180');
  assert.match(run(getent),/192\.0\.2\.45/);
  assert.match(run(curl),/edge-02/);
  run('sudo apt-get remove dnsutils');
  run(line('dig @192.0.2.53'),127);
});


test('runbook disk reload needs the same evidence as the command reference', () => {
  const {run,line} = session('disk-full');
  const reload = line('sudo systemctl reload');
  run(reload,1);
  assert.match(run('df -h'),/97% \/var\/log/);
  run('sudo du -xsh /var/log');
  run(reload,1);
  assert.match(run('sudo lsof +L1'),/deleted/);
  run(reload);
  assert.match(run('df -h /var/log'),/20%/);
  assert.match(run(line('sudo tail')),/written/);
  run(line('sudo lsof +L1 |'),1);
});

for (const [name,probe,initial,after] of [
  ['cpu-spike','tail -n 1 worker.tsv',/cpu=352%/,/cpu=182%/],
  ['disk-io','tail -n 1 io.tsv',/88\.0/,/9\.0/],
  ['inode-full','df -i /srv/previews',/ 0 100% /,/ 60000 9% /],
  ['oom-kill',"grep '^oom_kill ' /sys/fs/cgroup/system.slice/render.service/memory.events",/oom_kill 3/,/oom_kill 0/],
  ['db-down',`psql -XAtc "SELECT count(*) FROM pg_stat_activity WHERE application_name='exporter';"`,/^82$/,/^4$/],
]) test(name + ' distinguishes validation, reload, process startup and saved evidence', () => {
  const {run,task,edit,machine} = session(name);
  const [reload,restart] = task.apply;
  const before = machine.files.get(task.file);
  assert.match(run(probe),initial);
  edit();
  run(reload,1);
  run(task.check);
  edit('[Service]\nUnknown=1');
  run(reload,1);
  run(restart,1);
  run(task.check,1);
  edit();
  run(task.check);
  run(reload);
  assert.match(run(probe),initial);
  if (name === 'cpu-spike') assert.equal(run(task.verify[0][0]),'CPUQuotaPerSecUSec=2s');
  if (name === 'db-down') run(task.verify[0][0],22);
  run(restart);
  assert.match(run(probe),after);
  if (name === 'oom-kill') {
    assert.match(run(task.prepare[0][0]),/Killed process/);
    assert.match(run(task.verify[0][0]),/MemoryMax=536870912/);
  }
  if (name === 'db-down') {
    assert.equal(run(task.verify[0][0]),'ready');
    assert.equal(run(task.prepare[0][0]),'exporter|4\norders|15');
  }
  if (name === 'inode-full') {
    assert.match(run(task.prepare[1][0]),/5001 /);
    edit(before);
    run(task.check);
    run(reload);
    run(restart);
    assert.match(run(probe),after);
  }
  if (name === 'cpu-spike' || name === 'disk-io') {
    edit(before);
    run(task.check);
    run(reload);
    run(restart);
    assert.match(run(probe),initial);
  }
  assert.match(session(name).run(probe),initial);
});

test('WAL replay is limited to the confirmed paused training standby and does not promote', () => {
  const {run,line,machine} = session('replication-lag');
  const role = line("psql -XAtc 'SELECT pg_is_in_recovery");
  const pause = line("psql -XAtc 'SELECT pg_get_wal");
  const diff = line("psql -XAtc 'SELECT pg_wal_lsn_diff");
  const resume = line('psql -XAt -v');
  run(resume,1);
  assert.equal(run(role),'t');
  run(resume,1);
  assert.equal(run(pause),'paused');
  assert.equal(run(diff),'4451680');
  assert.equal(run(resume),'');
  assert.equal(run(pause),'not paused');
  assert.equal(run(role),'t');
  assert.equal(run(diff),'0');
  run(resume,1);
  assert.equal(machine.supports(resume.replace('pg_wal_replay_resume','pg_promote')),false);
});

test('restore requires a trusted copy, matching bytes, isolated destination and a single import', () => {
  const {run,line,save,machine} = session('backup-restore-fail');
  const load = line('sudo gzip -dc'), verify = line('sudo sha256sum');
  const target = line('docker exec staging-db psql');
  const count = line('docker exec staging-db psql -X -At -U drill -d drill_db -c \'SELECT count');
  const file = line('sudo gzip -t /var/backups/db/db-').slice('sudo gzip -t '.length);
  const data = machine.files.get(file);
  assert.ok(data);
  assert.ok(machine.files.get('/root/db.sha256').startsWith(createHash('sha256').update(Buffer.from(data,'latin1')).digest('hex')));
  assert.equal(machine.supports(load.replace('staging-db','other-db')),false);
  run(load,1);
  run(verify);
  run('sudo gzip -t ' + file);
  run(line('docker exec staging-db pg_isready'));
  run(load,1);
  assert.equal(run(target),'drill_db|drill|0');
  save(file,'broken');
  run(verify,1);
  run(load,1);
  save(file,data);
  run(verify);
  run('sudo gzip -t ' + file);
  run(load);
  run(load,3);
  assert.equal(run(count),'2');
  assert.equal(run(target),'drill_db|drill|1');
  run(load,1);
  run('sudo systemctl stop docker');
  run(count,1);
});
