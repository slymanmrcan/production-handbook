import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { parseDocument } from 'yaml';
import { sections } from '../src/navigation.mjs';
import { runnableLines } from '../src/playground/inline-lines.ts';
import { guideCommands, ubuntu } from '../src/playground/ubuntu.ts';

const source = slug => readFileSync(new URL('../docs/' + slug + '.md',import.meta.url),'utf8');

function session(name) {
  const slug = 'how-to/' + name;
  const body = source(slug);
  const machine = ubuntu(slug);
  const line = prefix => {
    const command = body.split('\n').find(row => row.startsWith(prefix));
    assert.ok(command, prefix);
    return command;
  };
  function run(cmd,error = false) {
    assert.ok(machine.supports(cmd),cmd);
    const result = machine.run(cmd);
    assert.equal(!!result.error,error,cmd + ' · ' + result.text);
    return result.text;
  }
  function edit(cmd,change) {
    const {edit} = machine.run(cmd);
    assert.ok(edit,cmd);
    assert.equal(machine.save(edit,change(machine.files.get(edit) ?? ''),cmd),undefined);
  }
  return {body,line,machine,run,edit,fails:cmd => run(cmd,true)};
}

test('each monitoring and recovery terminal works without scenario output or executable script bodies', () => {
  const group = sections[1].items.find(s => s.label === 'İzleme ve yedekleme');
  for (const {slug} of group.items) {
    const body = source(slug);
    const {commands,examples} = guideCommands(slug,body,[{relatedGuide:slug,steps:[{
      acceptedCommands:body.split('\n'),expectedOutput:'canned',
    }]}]);
    assert.deepEqual(examples,{},slug);
    const machine = ubuntu(slug,{},commands);
    const blocks = [...body.matchAll(/^```(?:bash|sh|shell)(.*)\n([\s\S]*?)^```/gm)];
    assert.ok(blocks.some(([,options]) => !options),slug);
    for (const [,options,block] of blocks) {
      const check = spawnSync('bash',['-n'],{input:block,encoding:'utf8',env:{PATH:'/usr/bin:/bin'}});
      assert.equal(check.status,0,slug + ' · ' + check.stderr);
      if (options.includes('frame="code"')) continue;
      const {lines,actions} = runnableLines(block.split('\n'),new Set(commands));
      assert.ok(lines.length,slug);
      assert.deepEqual(lines,actions,slug + ' · ' + block);
      for (const {text} of lines) {
        assert.ok(text.length <= 512 && machine.supports(text),text);
        assert.equal(typeof machine.run(text).text,'string',text);
      }
    }
    for (const [,block] of body.matchAll(/^```yaml\n([\s\S]*?)^```/gm)) {
      const doc = parseDocument(block);
      assert.deepEqual(doc.errors,[],slug);
      for (const service of Object.values(doc.toJS().services ?? {})) {
        assert.match(service.image,/:v?\d+\.\d+\.\d+$/);
        for (const port of service.ports ?? []) assert.match(port,/^127\.0\.0\.1:/);
        assert.ok(service.healthcheck && service.user && service.pids_limit && service.mem_limit && service.cpus);
        assert.deepEqual(service.cap_drop,['ALL']);
        assert.ok(service.security_opt.includes('no-new-privileges:true'));
        assert.ok(service.logging.options['max-size'] && service.logging.options['max-file']);
      }
    }
  }
});

test('edge health does not mask application failure or a stopped exporter', () => {
  const {run,line,edit,fails} = session('monitoring');
  const app = line('curl -fsS http://127.0.0.1:4000');
  const metric = line('curl -fsS http://127.0.0.1:9100');
  const listen = line('ss -H');
  run('sudo systemctl stop app');
  assert.equal(run('curl -fsS http://127.0.0.1/healthz'),'ok');
  fails(app);
  assert.equal(run('echo $?'),'7');
  run('sudo systemctl start app');
  assert.equal(JSON.parse(run(app)).status,'healthy');
  fails(metric);
  assert.equal(run('echo $?'),'1');
  run(line('sudo apt-get install'));
  assert.match(run(listen),/127\.0\.0\.1:9100/);
  assert.match(run(metric),/^node_memory_MemTotal_bytes /);
  run('sudo systemctl stop prometheus-node-exporter');
  assert.equal(run(listen),'');
  fails(metric);
  edit(line('sudo nano'),s => s.replace('127.0.0.1','0.0.0.0'));
  fails(line('sudo systemctl restart'));
  assert.equal(run(listen),'');
  edit(line('sudo nano'),s => s.replace('0.0.0.0','127.0.0.1'));
  run(line('sudo systemctl restart'));
  run(metric);
});

test('Netdata loads ML settings on restart and alert rules on reload, independently', () => {
  const {body,run,line,edit,fails,machine} = session('netdata');
  const alert = line("curl -fsS 'http://127.0.0.1:19999/api/v1/alarms");
  const rate = line("curl -fsS 'http://127.0.0.1:19999/api/v1/data");
  const rule = line('sudo nano /etc/netdata/health');
  const load = 'sudo netdatacli reload-health';
  fails(load);
  run(line('sudo apt-get install'));
  run(line('sudo cp -n /etc/netdata/netdata'));
  run(line('sudo cp -n /etc/netdata/health'));
  edit(line('sudo nano'),() => body.match(/```ini\n([\s\S]*?)```/)[1]);
  assert.equal(fails(alert),'null');
  edit(rule,() => body.match(/```text\n(alarm:[\s\S]*?)```/)[1]);
  fails('netdatacli reload-health');
  assert.equal(fails(alert),'null');
  run(load);
  assert.equal(run(alert),'CRITICAL');
  fails(rate);
  assert.equal(run('echo $?'),'4');
  run('sudo systemctl restart netdata');
  assert.equal(run(rate),'8.5');
  edit(rule,s => s.replace('crit:','oops:'));
  fails(load);
  assert.equal(run(alert),'CRITICAL');
  run(line('sudo cp /root/orders'));
  run(load);
  fails(alert);
  assert.equal(run('echo $?'),'1');
  run(line('sudo cp /root/netdata'));
  run('sudo systemctl restart netdata');
  fails(rate);
  run('sudo systemctl stop netdata');
  assert.equal(run(line('ss -H')),'');
  assert.match(fails(alert),/curl: \(7\)/);
  assert.equal(machine.supports(line('ssh -o')),false);
});

test('Prometheus separates saved YAML, the checked revision and the last completed scrape', () => {
  const {body,run,line,edit,fails} = session('monitoring-stack');
  const query = line('curl -fsS http://127.0.0.1:9090/api');
  const check = line('docker compose exec');
  const reload = line('docker compose kill');
  const nano = line('nano ');
  run(line('cp -n'));
  fails(query);
  assert.equal(run('echo $?'),'4');
  edit(nano,() => body.match(/```yaml\n([\s\S]*?)```/)[1]);
  fails(reload);
  run(check);
  fails(query);
  run(reload);
  assert.match(run(query),/unknown$/);
  run('sleep 16');
  assert.match(run(query),/up$/);
  edit(nano,s => s + 'global: {}\n');
  fails(check);
  fails(reload);
  run('docker compose stop node-exporter');
  assert.match(run(query),/up$/);
  run('sleep 16');
  assert.match(run(query),/down$/);
  run(line('curl -fsS -o'));
  run('docker compose start node-exporter');
  run('sleep 16');
  assert.match(run(query),/up$/);
  run(line('cp prometheus.before'));
  run(check);
  run(reload);
  fails(query);
  run('sudo systemctl stop docker');
  fails(check);
  fails(line('curl -fsS -o'));
  assert.equal(run('echo $?'),'7');
});

test('journal markers only reach Loki through an active validated source and survive rollback', () => {
  const {body,run,line,edit,fails} = session('centralized-logging');
  const load = 'sudo systemctl restart alloy';
  const validate = line('sudo -u alloy');
  const query = line('curl -fsSG');
  const journal = line('journalctl -t');
  run(line('sudo cp -n'));
  run(line('logger'));
  assert.equal(run(journal),'prova-052');
  run('sleep 5');
  fails(query);
  edit(line('sudo nano'),s => s + body.match(/```alloy\n([\s\S]*?)```/)[1]);
  fails(load);
  run('sudo chmod 600 /etc/alloy/config.alloy');
  fails(validate);
  run('sudo chmod 644 /etc/alloy/config.alloy');
  run(validate);
  run(load);
  run('logger -t handbook-log-test prova-053');
  run('sudo systemctl stop docker');
  run('sleep 5');
  fails(query);
  run('sudo systemctl start docker');
  run('sleep 5');
  assert.equal(run(query),'prova-053\nprova-052');
  run('sleep 5');
  run(line('sudo cp /root'));
  fails(load);
  run(validate);
  run(load);
  run('logger -t handbook-log-test prova-054');
  run('sleep 5');
  assert.match(run(journal),/054$/);
  assert.equal(run(query),'prova-053\nprova-052');
  run('sudo systemctl stop alloy');
  fails('curl -fsS -o /dev/null http://127.0.0.1:12345/-/ready');
});

test('logrotate debug does not rotate, and a new request only grows the active file', () => {
  const {body,run,line,edit,fails,machine} = session('logrotate');
  const debug = line('sudo logrotate -d'), force = line('sudo logrotate -f');
  const file = '/var/log/app/app.log';
  const original = machine.files.get(file);
  run(line('sudo cp -n'));
  run(line('systemctl show'));
  edit(line('sudo nano'),() => body.match(/```conf\n([\s\S]*?)```/)[1]);
  fails(force);
  run(debug);
  assert.equal(machine.files.has(file+'.1'),false);
  edit(line('sudo nano'),s => s + '\n');
  fails(force);
  run('sudo chmod 666 /etc/logrotate.d/app');
  fails(debug);
  run('sudo chmod 644 /etc/logrotate.d/app');
  run(debug);
  run('sudo systemctl stop app');
  fails(force);
  run('sudo systemctl start app');
  run(force);
  assert.match(run(line('sudo stat')),/^app adm 640 0 /);
  run(line('curl'));
  assert.match(run(line('sudo tail')),/healthz/);
  assert.equal(machine.files.get(file+'.1'),original);
  run(line('sudo cp /root'));
  run(debug);
  fails(force);
  assert.equal(machine.files.get(file+'.1'),original);
});

const dump = '/var/backups/db/db-2026-01-12_094800.sql.gz';

test('the compressed SQL bytes, independent manifest and drill row count agree', () => {
  const {machine,run} = session('disaster-recovery-drill');
  const data = Buffer.from(machine.files.get(dump),'latin1');
  assert.equal(gunzipSync(data).toString(),'CREATE TABLE orders(id int);\nINSERT INTO orders VALUES (1), (2);\n');
  assert.equal(run('sudo cat /root/db.sha256'),createHash('sha256').update(data).digest('hex') + '  ' + dump);
});

test('Restic needs a verified dump and private credentials and restores immutable data to an empty directory', () => {
  const {run,line,edit,fails,machine} = session('backups');
  const restic = 'sudo restic --repository-file /etc/restic/repository --password-file /etc/restic/password ';
  const backup = line(restic + 'backup'), list = line(restic + 'snapshots');
  const check = line(restic + 'check'), restore = line(restic + 'restore');
  const compare = line('sudo cmp');
  fails('restic version');
  run(line('sudo apt-get install'));
  assert.equal(fails(list),'null');
  fails(check);
  fails(backup);
  run(line('sudo gzip'));
  run('sudo chmod 644 /etc/restic/password');
  fails(backup);
  run('sudo chmod 600 /etc/restic/password');
  run(backup);
  assert.equal(run(list),'8ab3c214');
  run(check);
  fails(restore);
  run('sudo mkdir /srv/dr-lab');
  fails(restore);
  run('sudo chmod 700 /srv/dr-lab');
  run('sudo touch /srv/dr-lab/existing');
  fails(restore);
  run('sudo rm /srv/dr-lab/existing');
  fails(compare);
  assert.equal(run('echo $?'),'2');
  run(restore);
  run(compare);
  assert.equal(run('echo $?'),'0');
  const original = machine.files.get(dump);
  edit('sudo nano ' + dump,() => 'changed');
  fails(line('sudo gzip'));
  fails(compare);
  assert.equal(run('echo $?'),'1');
  assert.equal(machine.files.get('/srv/dr-lab' + dump),original);
  fails(restore);
  assert.equal(machine.supports('sudo restic forget --prune'),false);
  assert.equal(session('backups').machine.files.has('/srv/dr-lab' + dump),false);
});

test('PostgreSQL requires a verified artifact and isolated target, preserves rows after duplicate import', () => {
  const {run,line,fails,machine} = session('disaster-recovery-drill');
  const restore = line('sudo gzip -dc'), query = line('docker exec staging-db psql');
  assert.equal(run('hostname'),'dr-lab');
  fails(restore);
  fails(query);
  run(line('sudo gzip -t'));
  run(line('sudo sha256sum'));
  fails(restore);
  run(line('docker exec staging-db pg_isready'));
  run('sudo systemctl stop docker');
  fails(restore);
  run('sudo systemctl start docker');
  assert.equal(run(restore),'');
  assert.equal(run(query),'2');
  assert.match(fails(restore),/already exists/);
  assert.equal(run('echo $?'),'3');
  assert.equal(run(query),'2');
  assert.equal(machine.supports(restore.replace('staging-db','production-db')),false);
  assert.equal(machine.supports('sudo /usr/local/bin/restore-db.sh ' + dump + ' --force'),false);
  session('disaster-recovery-drill').fails(query);
});

test('a changed dump or manifest cannot reuse prior recovery checks', () => {
  for (const file of [dump,'/root/db.sha256']) {
    const {run,line,fails,edit} = session('disaster-recovery-drill');
    run(line('sudo gzip -t'));
    run(line('sudo sha256sum'));
    run(line('docker exec staging-db pg_isready'));
    edit('sudo nano ' + file,() => 'damaged');
    fails(line('sudo sha256sum'));
    fails(line('sudo gzip -dc'));
    fails(line('docker exec staging-db psql'));
  }
});

test('Timeshift distinguishes package, target, capacity and an empty list without offering a live restore', () => {
  const {run,line,fails,machine} = session('snapshots');
  const create = line('sudo timeshift --create'), list = line('sudo timeshift --list');
  fails(create);
  run(line('sudo apt-get install'));
  assert.match(fails(list),/No snapshots/);
  fails(create);
  run('lsblk -f');
  fails(create);
  run('df -Th /mnt/snap');
  fails(create.slice(5));
  run(create);
  assert.match(run(list),/ O +pre-change/);
  fails(create);
  assert.equal(machine.supports('sudo timeshift --restore'),false);
  assert.equal(machine.supports('sudo timeshift --setup'),false);
  assert.equal(machine.supports(create.replace('vdb1','vda2')),false);
});

test('clone uses a reviewed archive, rejects overwrite and differentiates a valid UUID from the target UUID', () => {
  const {run,line,fails,edit,machine} = session('system-clone');
  const extract = line('sudo tar -x'), verify = line('sudo findmnt'), compare = line('grep -Fx');
  const read = line('sudo cat /mnt/yeni-disk');
  fails(extract);
  run(line('sudo tar -c'));
  fails(line('sudo tar -c'));
  assert.equal(run(line('sudo tar -t')),'etc/fstab');
  fails(extract);
  run(line('findmnt -n'));
  const uuid = run(line('sudo blkid'));
  run(extract);
  fails(extract);
  assert.equal(run('echo $?'),'2');
  const original = run(read);
  run(verify);
  fails(compare);
  run(line('sudo cp -n'));
  edit(line('sudo nano'),() => 'UUID=wrong / ext4 defaults 0 1');
  fails(verify);
  edit(line('sudo nano'),() => original.replace(/^UUID=\S+/,'UUID=' + uuid));
  run(verify);
  assert.equal(run(compare),run(read));
  run(line('sudo cp /root'));
  assert.equal(run(read),original);
  fails(compare);
  assert.equal(machine.supports('sudo update-grub'),false);
  assert.equal(machine.supports(extract.replace('/mnt/yeni-disk','/')),false);
});

test('a missing clone mount cannot be recreated implicitly during extraction', () => {
  const {run,line,fails} = session('system-clone');
  run(line('sudo tar -c'));
  run(line('sudo tar -t'));
  run(line('findmnt -n'));
  run(line('sudo blkid'));
  run('sudo rmdir /mnt/yeni-disk');
  run('sudo mkdir /mnt/yeni-disk');
  fails(line('findmnt -n'));
  fails(line('sudo tar -x'));
  fails(line('sudo cat /mnt/yeni-disk'));
});

test('the scheduled backup stops at a failed preflight, dump, partial upload or integrity check', () => {
  const body = source('how-to/backups');
  const script = body.match(/^```bash title=.*frame="code"\n([\s\S]*?)^```/m)[1];
  const calls = ['snapshots','dump','backup','check'];
  // No database, files or remote repository are touched.
  const stub = `record() { echo "$1"; if [[ "$1" == "$FAIL" ]]; then return 3; fi; }
restic() {
  [[ "$1" == --repository-file && "$2" == /etc/restic/repository ]]
  [[ "$3" == --password-file && "$4" == /etc/restic/password ]]
  record "$5"
}
dump() { record dump; }
`;
  for (const [i,failure] of [...calls,'none'].entries()) {
    const result = spawnSync('bash',['--noprofile','--norc','-s'],{
      input:stub + script.replace('/usr/local/bin/backup-db.sh','dump'),
      env:{FAIL:failure,PATH:'/usr/bin:/bin'},encoding:'utf8',timeout:4000,
    });
    assert.equal(result.status,failure === 'none' ? 0 : 3,result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n'),calls.slice(0,i+1));
  }
});
