import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { test } from 'node:test';
import { sections } from '../src/navigation.mjs';
import { runnableLines } from '../src/playground/inline-lines.ts';
import { guideCommands, ubuntu } from '../src/playground/ubuntu.ts';
import { workshops } from '../src/playground/workshops.ts';

const pages = sections.flatMap(group => group.items)
  .filter(group => ['Komut referansı','Arıza teşhisi'].includes(group.label)).flatMap(group => group.items);
const source = slug => readFileSync(new URL('../docs/' + (slug.includes('/') ? slug : slug + '/index') + '.md',import.meta.url),'utf8');
const blocks = slug => [...source(slug).matchAll(/^```([^\n]*)\n([\s\S]*?)^```/gm)];
const expected = {
  'troubleshooting/cheat-sheet': ['curl -fsS https://shop.example.com/readyz'],
  'troubleshooting/performance': ["ps -eo stat,comm | grep '^D'"],
  'troubleshooting/network': Array(2).fill("curl --noproxy '*' -fsS -o /dev/null https://orders.example.com/healthz"),
  'reference/commands/system': ['systemctl is-active batch'],
  'reference/commands/network': ['getent hosts probe.lab.internal',"curl --noproxy '*' -fsS http://probe.lab.internal:4000/healthz",'getent hosts probe.lab.internal'],
  'reference/commands/docker': ["curl -fsS -o /dev/null -w '%{http_code}\\n' http://127.0.0.1:4000/readyz"],
  'reference/commands/disk': ["sudo lsof +L1 | grep -F '/var/log/'"],
  'reference/commands/file': ['grep -n PANIC logs/batch.log','grep -n ERROR logs/missing.log','sudo -u app test -r /home/ops/errors.txt',
    'grep -n ERROR logs/batch.log > errors.txt','tar -xzf logs.tar.gz -C restore --keep-old-files'],
};

for (const {slug} of pages) test(slug + ' supports the documented sequence without scenario answers', () => {
  const body = source(slug);
  const {commands,examples} = guideCommands(slug,body,[{relatedGuide:slug,steps:[{
    acceptedCommands:body.split('\n'),expectedOutput:'canned',
  }]}]);
  assert.deepEqual(examples,{});
  const machine = ubuntu(slug,examples,commands);
  const errors = [];
  const parts = blocks(slug);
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
      count++;
      assert.ok(machine.supports(text) && text.length <= 512,text);
      const result = machine.run(text);
      if (result.error) errors.push(text);
      if (!result.edit) continue;
      let data;
      if (text === 'nano compose.yaml') data = machine.files.get(result.edit).replace('pids_limit: 100','pids_limit: 160');
      else {
        assert.match(parts[i+1][1],/^(ini|text)$/);
        data = parts[i+1][2];
      }
      assert.equal(machine.save(result.edit,data,text),undefined);
    }
  }
  assert.ok(count > 0);
  assert.deepEqual(errors,expected[slug] ?? []);
});

function session(slug) {
  const machine = ubuntu(slug);
  const commands = blocks(slug).filter(([,meta]) => meta === 'bash').flatMap(([,,code]) => code.split('\n'));
  function line(prefix) {
    const cmd = commands.find(c => c.startsWith(prefix));
    assert.ok(cmd,prefix);
    return cmd;
  }
  function run(cmd, code = 0) {
    assert.ok(machine.supports(cmd),cmd);
    const out = machine.run(cmd);
    assert.equal(!!out.error,code !== 0,cmd + ' · ' + out.text);
    assert.equal(machine.run('echo $?').text,String(code),cmd);
    return out.text;
  }
  function edit(content = workshops[slug].target) {
    const cmd = commands.find(c => /^(sudo )?nano /.test(c));
    const {edit} = machine.run(cmd);
    assert.ok(edit,cmd);
    assert.equal(machine.save(edit,content,cmd),undefined);
  }
  return {run,line,edit,machine};
}

test('grep distinguishes matches, empty results, unreadable input and private redirection', () => {
  const {run,machine} = session('reference/commands/file');
  const grep = 'grep -n ERROR logs/batch.log';
  assert.equal(run(grep),'2:ERROR input line 846\n4:ERROR task expired');
  run('grep -n PANIC logs/batch.log',1);
  run('grep -n ERROR logs/missing.log',2);
  run('umask 077');
  run(grep + ' > errors.txt');
  assert.equal(run("stat -c '%a %n' errors.txt"),'600 errors.txt');
  run('sudo -u app test -r /home/ops/errors.txt',1);
  assert.equal(run('cat errors.txt'),run(grep));
  run('grep -n PANIC logs/batch.log > errors.txt',1);
  assert.equal(run('cat errors.txt'),'');
  run('chmod 000 logs/batch.log');
  assert.match(run(grep,2),/Permission denied/);
  assert.match(run('sudo ' + grep),/4:ERROR/);
  assert.equal(machine.supports('grep -n ERROR logs/batch.log ; uname -a'),false);
});

test('only the validated tar member is restored and changed data cannot reuse the checksum', () => {
  const {run,machine} = session('reference/commands/file');
  const create = 'tar -czf logs.tar.gz logs/batch.log';
  const restore = 'tar -xzf logs.tar.gz -C restore --keep-old-files';
  const source = machine.files.get('/home/ops/logs/batch.log');
  run(create);
  const data = gunzipSync(Buffer.from(machine.files.get('/home/ops/logs.tar.gz'),'latin1'));
  assert.equal(data.subarray(0,100).toString().split('\0')[0],'logs/batch.log');
  assert.equal(parseInt(data.subarray(100,108).toString(),8),0o600);
  assert.equal(data.subarray(512,512 + source.length).toString(),source);
  const digest = createHash('sha256').update(source).digest('hex');
  assert.equal(run('sha256sum logs/batch.log'),digest + '  logs/batch.log');
  run(restore,2);
  run('install -d -m 700 restore');
  assert.equal(machine.save('/home/ops/logs/batch.log','changed\n','nano logs/batch.log'),undefined);
  run(create,1);
  run('sha256sum logs/batch.log',1);
  run(restore);
  assert.equal(run('sha256sum restore/logs/batch.log'),digest + '  restore/logs/batch.log');
  assert.equal(machine.save('/home/ops/restore/logs/batch.log','keep\n','nano restore/logs/batch.log'),undefined);
  run(restore,2);
  assert.equal(run('cat restore/logs/batch.log'),'keep');
  assert.equal(machine.save('/home/ops/logs.tar.gz','invalid','nano logs.tar.gz'),undefined);
  run('tar -tzf logs.tar.gz',1);
  run(restore,1);
});

test('disk usage follows the open descriptor, with evidence required before reload', () => {
  const {run} = session('reference/commands/disk');
  const reload = 'sudo systemctl reload shipper.service';
  const fd = 'sudo readlink /proc/2431/fd/7';
  run(reload,1);
  assert.match(run('df -h'),/97% \/var\/log/);
  assert.match(run('df -i /var/log'),/6%/);
  assert.match(run('sudo du -xsh /var/log'),/6.0G/);
  run(reload,1);
  assert.match(run('sudo lsof +L1'),/2431 logs 7w .*25769803776/);
  assert.match(run(fd),/deleted/);
  run(reload);
  assert.equal(run(fd),'/var/log/shipper/events.log');
  assert.match(run('df -hT'),/20% \/var\/log/);
  run("sudo lsof +L1 | grep -F '/var/log/'",1);
  assert.match(run('sudo tail -n 1 /var/log/shipper/events.log'),/written/);
  assert.match(session('reference/commands/disk').run(fd),/deleted/);
});

test('systemd distinguishes the file, verified settings, loaded unit and live process', () => {
  const {run,edit,line} = session('reference/commands/system');
  const check = line('sudo systemd-analyze');
  const reload = 'sudo systemctl daemon-reload';
  const restart = 'sudo systemctl restart batch';
  const show = 'systemctl show batch -p Nice';
  const ps = 'ps -C batch -o ni=';
  run(line('sudo cp -n'));
  edit();
  run(reload,1);
  run(check);
  edit('[Service]\nNice=invalid');
  run(check,1);
  run(reload,1);
  run(restart,1);
  assert.equal(run(show),'Nice=0');
  edit();
  run(check);
  run('sudo -u app systemctl daemon-reload',1);
  run(reload);
  assert.equal(run(show),'Nice=10');
  assert.equal(run(ps).trim(),'0');
  run(restart);
  assert.equal(run(ps).trim(),'10');
  run('sudo systemctl stop batch');
  run(ps,1);
  run('systemctl is-active batch',3);
  run(line('sudo cp /'));
  run(check);
  run(reload);
  run('sudo systemctl start batch');
  assert.equal(run(ps).trim(),'0');
});

test('orders recreates web for changed PID limits, retains private DB and distinguishes readiness from transport', () => {
  const {run,edit,line} = session('reference/commands/docker');
  const ready = line('curl ');
  const inspect = line("docker inspect -f '{{.HostConfig");
  const id = 'docker compose ps -q web';
  const first = run(id);
  assert.equal(run(line("docker inspect -f '{{.Config.Image")),'orders-web:1.4 running');
  assert.equal(run('docker port orders-db-1'),'');
  run('docker compose stop db');
  assert.match(run(ready,22),/503/);
  assert.equal(run(line("docker inspect -f '{{.State.Running")),'true');
  run('docker compose exec web nc -zv db 5432',1);
  run('docker compose start db');
  run('docker compose stop web');
  run(ready,7);
  run('docker compose start web');
  assert.equal(run(ready),'200');
  const yaml = run('cat compose.yaml');
  edit('services: [');
  run('docker compose config --quiet',1);
  run(line('docker compose up'),1);
  run(id,1);
  assert.equal(run(inspect),'100');
  edit(yaml.replace('pids_limit: 100','pids_limit: 160'));
  assert.equal(run(id),first);
  run('docker compose restart web');
  assert.equal(run(id),first);
  assert.equal(run(inspect),'100');
  run(line('docker compose up'));
  assert.notEqual(run(id),first);
  assert.equal(run(inspect),'160');
  edit(yaml);
  run(line('docker compose up'));
  assert.equal(run(inspect),'100');
});

test('local host records do not imply a listening application or proxy', () => {
  const {run,line,edit} = session('reference/commands/network');
  const getent = line('getent');
  const curl = line('curl --noproxy');
  run(getent,2);
  run(curl,6);
  run('ufw status verbose',1);
  edit();
  assert.match(run(getent),/^127.0.0.1\s+probe.lab.internal$/);
  run(curl);
  run('sudo systemctl stop app');
  run(getent);
  run(curl,7);
  run('sudo ss -lntp | grep 4000',1);
  run('sudo systemctl stop nginx');
  run(line('nc '),1);
  run(line('sudo lsof'),1);
  run('sudo apt-get remove netcat-openbsd');
  run(line('nc '),127);
});

test('RED weights requests, rejects empty traffic and isolates malformed inputs', () => {
  const {run,line,edit} = session('troubleshooting');
  const first = line('awk ');
  const after = first.replace('red.tsv','after.tsv');
  assert.equal(run(first),'5.00');
  run(after,2);
  edit('time requests 5xx\n12:12 100 0\n12:13 300 3\n');
  assert.equal(run(after),'0.75');
  edit('time requests 5xx\n12:14 32 1\n');
  assert.equal(run(after),'3.12');
  edit('time requests 5xx\n12:15 0 0\n');
  run(after,2);
  edit('time requests 5xx\n12:15 1 3\n');
  assert.match(run(after,1),/Simülasyon/);
  assert.equal(run(first),'5.00');
});

test('shop distinguishes HTTP status, curl -f and an unreachable proxy', () => {
  const {run,line} = session('troubleshooting/cheat-sheet');
  const code = line('curl -sS');
  const probe = line('curl -fsS');
  assert.equal(run(code),'200');
  run('docker compose stop postgres');
  assert.equal(run(code),'503');
  assert.match(run(probe,22),/503/);
  run('docker compose stop api');
  assert.equal(run(code),'502');
  assert.match(run(probe,22),/502/);
  run('docker compose stop proxy');
  assert.match(run(code,7),/\n000$/);
  run(probe,7);
  run('docker compose start postgres');
  run('docker compose start api');
  run('docker compose start proxy');
  assert.equal(run(code),'200');
});

test('a direct resolver query and curl override bypass a stale hosts entry independently', () => {
  const {run,line,edit,machine} = session('troubleshooting/network');
  const lookup = line('getent ');
  const dig = line('dig ');
  const probe = line('curl --noproxy');
  const direct = line("curl --noproxy '*' -fsS -o /dev/null --resolve");
  const good = '127.0.0.1 localhost\n127.0.1.1 web-01\n';
  const stale = '192.0.2.15 orders.example.com\n';
  run(dig,127);
  run(line('sudo apt-get'));
  assert.equal(run(dig),'192.0.2.45');
  assert.match(run(lookup),/^192\.0\.2\.15 /);
  run(probe,7);
  assert.equal(run(direct),'');
  assert.ok(machine.save('/etc/hosts',good,'nano /etc/hosts')?.error);
  edit(good + stale + stale);
  assert.match(run(lookup,1),/Simülasyon/);
  edit(good);
  assert.match(run(lookup),/^192\.0\.2\.45 /);
  run(probe);
  run('sudo systemctl stop systemd-resolved');
  run('resolvectl status',1);
  run(lookup,2);
  run(probe,6);
  run(direct);
  run(dig);
  edit(good + stale);
  run(lookup);
  run(probe,7);
  assert.equal(machine.supports(direct.replace('192.0.2.45','192.0.2.99')),false);
});

test('worker readiness changes on restart, keeps error history and reverts on rollback', () => {
  const {run,edit,line} = session('troubleshooting/common-issues');
  const prefix = "curl -sS -o /dev/null -w '%{http_code}\\n' http://127.0.0.1:4200/";
  const ready = prefix + 'readyz';
  const live = prefix + 'livez';
  const journal = line('journalctl -u worker');
  const restart = 'sudo systemctl restart worker';
  const reload = 'sudo systemctl daemon-reload';
  const verify = line('sudo systemd-analyze');
  assert.equal(run(live),'200');
  assert.equal(run(ready),'503');
  assert.match(run(journal),/old.internal/);
  run(line('sudo cp -n'));
  edit();
  run(verify);
  run(reload);
  assert.equal(run(ready),'503');
  run(restart);
  assert.equal(run(ready),'200');
  assert.match(run(journal),/old.internal/);
  assert.doesNotMatch(run('journalctl -u worker -n 1 --no-pager'),/old.internal/);
  run('sudo systemctl stop worker');
  run('sudo ss -lntp | grep 4200',1);
  run(live,7);
  run(ready,7);
  run(line('sudo cp /'));
  run(verify);
  run(reload);
  run(restart);
  assert.equal(run(live),'200');
  assert.equal(run(ready),'503');
  assert.match(run('journalctl -u worker -n 1 --no-pager'),/old.internal/);
});

test('reports adds one sample per actual start and keeps previous measurements', () => {
  const {run,edit,line} = session('troubleshooting/performance');
  const check = line('sudo systemd-analyze');
  const reload = 'sudo systemctl daemon-reload';
  const restart = 'sudo systemctl restart reports';
  const history = 'cat metrics.tsv';
  const first = run(history);
  assert.equal(first,'p95=1900ms db_waiting=19');
  run(line('sudo cp -n'));
  edit('[Service]\nEnvironment=DB_POOL_SIZE=-1');
  run(check,1);
  run(restart,1);
  edit();
  run(check);
  run(reload);
  run('sudo systemctl start reports');
  assert.equal(run(history),first);
  run(restart);
  assert.equal(run(history),first + '\np95=240ms db_waiting=1');
  run(line('sudo cp /'));
  run(check);
  run(reload);
  run(restart);
  assert.equal(run(line('tail ')),first);
  assert.equal(run(history).split('\n').length,3);
  assert.equal(session('troubleshooting/performance').run(history),first);
});
