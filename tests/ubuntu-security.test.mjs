import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandLines } from '../src/playground/inline-lines.ts';
import { ubuntu } from '../src/playground/ubuntu.ts';

// Resolve long commands from the handbook, including backslash continuations.
function terminal(page) {
  const body = readFileSync(new URL('../docs/security/' + page + '.md',import.meta.url),'utf8');
  const commands = commandLines(body.split('\n')).map(row => row.text);
  const machine = ubuntu(page === 'index' ? 'security' : 'security/' + page);
  function run(input,error = false) {
    const command = typeof input === 'string' ? input : commands.find(line => input.test(line));
    assert.ok(command,String(input));
    assert.ok(machine.supports(command),command);
    const output = machine.run(command);
    assert.equal(!!output.error,error,command + ' · ' + output.text);
    return output.text;
  }
  function edit(command,change) {
    const {edit} = machine.run(command);
    assert.ok(edit,command);
    assert.equal(machine.save(edit,change(machine.files.get(edit) ?? ''),command),undefined);
  }
  return {body,run,edit,fails:input => run(input,true)};
}

test('security overview, monitoring and firewall show the training host and source', () => {
  const {run} = terminal('index');
  assert.match(run('sudo ss -lntup'),/127.0.0.1:4000/);
  assert.match(run('sudo ufw status verbose'),/203.0.113.10/);
  const monitor = terminal('monitoring');
  const session = monitor.run('sudo ss -Htnp state established');
  const journal = monitor.run(/^sudo journalctl --utc/);
  assert.match(session,/203\.0\.113\.10:50814/);
  assert.match(journal,/Accepted publickey for ops from 203\.0\.113\.10 port 50814/);
  const fw = terminal('firewall');
  fw.fails('sudo ufw enable');
  assert.match(fw.run('sudo ufw status verbose'),/inactive/);
});

test('service glossary models all six units independently of startup policy', () => {
  const {run,fails} = terminal('service-glossary');
  run(/^sudo systemctl stop cups/);
  assert.equal(run('systemctl is-enabled cups'),'enabled');
  run(/^sudo systemctl disable cups/);
  for (const unit of ['cups','cups-browsed','bluetooth','ModemManager','udisks2','rpcbind']) {
    assert.equal(fails('systemctl is-active ' + unit),'inactive');
    assert.equal(fails('systemctl is-enabled ' + unit),'disabled');
  }
  assert.equal(run('systemctl is-active ssh'),'active');
});

test('Lynis writes restricted reports and the advanced tools agent has its own state', () => {
  const {run,fails} = terminal('lynis');
  const audit = 'sudo lynis audit system -Q';
  fails(audit);
  run('sudo apt install -y lynis');
  fails('lynis audit system -Q');
  assert.match(run(audit),/scanner not found/);
  fails('cat /var/log/lynis.log');
  run('sudo apt install clamav');
  run('sudo lynis audit system --log-file=/tmp/lynis.log');
  assert.match(run('sudo cat /tmp/lynis.log'),/suggestions=0/);
  assert.match(run('sudo cat /var/log/lynis.log'),/suggestions=1/);
  run(/^sudo grep -E 'Hardening/);
  const advanced = terminal('advanced-tools');
  advanced.run('sudo systemctl stop wazuh-agent');
  advanced.fails('systemctl is-active wazuh-agent');
  advanced.run(audit);
  advanced.run('sudo test -s /var/log/lynis.log');
});

test('AIDE compares metadata and content against the selected copy of the baseline', () => {
  const {run,edit,fails} = terminal('fim');
  const copy = 'sudo cp /var/lib/aide/aide.db.new /var/lib/aide/aide.db';
  const check = 'sudo aide --check';
  fails('sudo aide --init');
  run('sudo apt install -y aide');
  run('sudo aide --init');
  fails(check);
  run(copy);
  run(/^sudo install -d -m 0750/);
  run(/^sudo cp .*date/);
  run('test -x /etc/cron.daily/aide');
  edit('sudo nano /etc/hosts',text => text + '# bakım\n');
  assert.match(fails(check),/Changed: \/etc\/hosts/);
  assert.equal(run('echo $?'),'4');
  assert.match(fails('sudo aide --update'),/database written/);
  fails(check);
  run(copy);
  assert.match(run('sudo /etc/cron.daily/aide'),/NO differences/);
  run('sudo cp /var/backups/aide/aide.db.2026-01-12 /var/lib/aide/aide.db');
  fails(check);
  run(copy);
  run('sudo chmod 600 /etc/hosts');
  fails(check);
  assert.equal(run('echo $?'),'4');
});

test('OpenSCAP distinguishes an execution error from a completed noncompliant assessment', () => {
  const {run,fails} = terminal('compliance');
  const scan = /^sudo oscap xccdf/;
  fails(scan);
  run(/^sudo apt install -y openscap/);
  assert.match(run(/^oscap info/),/cis_level1_server/);
  fails(scan);
  assert.equal(run('echo $?'),'1');
  run(/^sudo install -d/);
  fails(scan);
  assert.equal(run('echo $?'),'2');
  run('sudo test -s /var/log/openscap/report.html');
  fails('cat /var/log/openscap/results.xml');
  assert.match(run(/^sudo grep -E/),/pass.*fail/);
});

test('ClamAV needs a database and Rkhunter reports changes without refreshing its baseline', () => {
  const {run,fails} = terminal('malware');
  const scan = /^sudo clamscan/;
  fails('clamscan --version');
  run('sudo apt install clamav');
  fails(scan);
  assert.equal(run('echo $?'),'2');
  run('sudo apt install clamav-freshclam');
  assert.match(run(/^sudo journalctl -u clamav/),/daily.cvd/);
  assert.match(run(scan),/Infected files: 0/);
  run('sudo apt install rkhunter');
  fails('sudo rkhunter --check --sk');
  run('sudo rkhunter --propupd');
  run('sudo rkhunter --check --sk');
  run('sudo chmod 700 /opt/app/start.sh');
  fails('sudo rkhunter --check --sk');
  assert.match(run('sudo less /var/log/rkhunter.log'),/start.sh changed/);
});

test('tmpfs verification is invalidated by edits and mount -a leaves an existing mount intact', () => {
  const {run,fails,edit} = terminal('tmp-hardening');
  const check = 'sudo findmnt --verify';
  const remount = 'sudo mount -o remount /tmp';
  run('sudo cp /etc/fstab /etc/fstab.bak');
  run(check);
  edit('sudo nano /etc/fstab',s => s.replace('nodev,','nodev,noexec,'));
  fails(remount);
  run(check);
  run('sudo mount -a');
  assert.doesNotMatch(run('findmnt /tmp'),/noexec/);
  run(remount);
  assert.match(run('findmnt /tmp'),/noexec/);
  edit('sudo nano /etc/fstab',s => s+s);
  fails(check);
  assert.match(run('findmnt -no OPTIONS /tmp'),/noexec/);
});

test('compiler access follows the executable bit, group membership and sudo actor', () => {
  const {run,fails,edit} = terminal('compilers');
  const script = 'sudo ./lock_compilers.sh';
  fails(script);
  run('sudo chmod +x lock_compilers.sh');
  run(script);
  run(script);
  fails('gcc --version');
  run('sudo usermod -aG compiler $USER');
  run('gcc --version');
  fails('sudo -u www-data ld --version');
  run('sudo chmod 640 /usr/bin/gcc');
  fails('gcc --version');
  edit('nano lock_compilers.sh',() => 'echo changed');
  fails(script);
});

test('resource limits verify actual guide files and retain loaded values after invalid edits', () => {
  const {run,body,edit,fails} = terminal('resource-limits');
  const show = /^systemctl show myapp/;
  assert.match(run(show),/MemoryMax=infinity/);
  run(/^sudo install -d/);
  const drop = 'sudo nano /etc/systemd/system/myapp.service.d/50-limits.conf';
  edit(drop,() => body.match(/\[Service\]\n#[\s\S]*?TasksMax=100/)[0]);
  fails('sudo systemctl daemon-reload');
  run('sudo systemd-analyze verify myapp.service');
  run('sudo systemctl daemon-reload');
  run('sudo systemctl restart myapp');
  assert.match(run(show),/MemoryMax=1073741824/);
  edit(drop,s => s.replace('TasksMax=100','TasksMax=0'));
  fails('sudo systemctl daemon-reload');
  fails('sudo systemctl restart myapp');
  assert.match(run(show),/TasksMax=100/);
  edit('sudo nano /etc/security/limits.conf',() => body.match(/^deploy .+$/gm).join('\n'));
  assert.equal(run(/^sudo -u deploy bash/),'50\n4096');
  fails('sudo cpulimit -p 1234 -l 50');
  run('sudo apt install cpulimit');
  run('sudo cpulimit -p 1234 -l 50');
  assert.match(run(/^ps -eo/),/50\.0/);
  assert.equal(run(/^docker inspect report-worker/),'536870912 500000000 100');
});

test('bastion host policy, source restriction and SSH client profiles are separate checks', () => {
  const {run,fails,edit} = terminal('bastion');
  const testConfig = /^sudo sshd -t &&/;
  assert.match(run(testConfig),/permitopen 10.0.0.5:2222/);
  assert.match(run(/^ssh -G db-lab/),/proxyjump jump/);
  fails('ssh db-lab');
  run(/^sudo ufw insert 1 allow from 192/);
  assert.match(run('ssh db-lab'),/10.0.0.5:2222/);
  run('chmod 666 ~/.ssh/config');
  fails('ssh db-lab');
  edit('sudo nano /etc/ssh/sshd_config',s => s.replace('MaxSessions 0','MaxSessions 2'));
  fails(testConfig);
  fails('sudo systemctl reload ssh');
});

test('SSHGuard guards restarts and nft state follows only successful operations', () => {
  const {run,fails,edit} = terminal('sshguard');
  const table = 'sudo nft list tables | grep sshguard';
  fails(table);
  run('sudo apt install -y sshguard');
  run(table);
  edit('sudo nano /etc/sshguard/whitelist',() => '0.0.0.0/0');
  fails('sudo systemctl restart sshguard');
  run(table);
  run('sudo systemctl stop sshguard');
  fails(table);
  edit('sudo nano /etc/sshguard/whitelist',() => '203.0.113.10\n');
  run('sudo systemctl start sshguard');
  run(table);
});

test('Gitleaks checks the staged fixture separately from history and protects its report', () => {
  const {run,fails,edit} = terminal('secrets');
  const scan = 'gitleaks git --staged --redact';
  const report = /^gitleaks git --redact --report-format/;
  assert.match(fails(scan),/REDACTED/);
  edit('nano settings.example',() => 'API_KEY=\n');
  fails(scan);
  run('gitleaks git --redact');
  run('git add settings.example');
  run(scan);
  fails(report);
  run('umask 077');
  run(report);
  assert.match(run(/^stat .*gitleaks/),/^600 ops:ops/);
  run('chmod 600 .git/hooks/pre-commit');
  fails(/^test -x/);
  terminal('secrets').fails(scan);
});

test('Docker Bench checks version, directory, daemon and report permissions', () => {
  const {run,fails} = terminal('docker-bench');
  const tag = /^sudo git -C/;
  const verify = /^sudo \.\/docker-bench.*verify.log/;
  fails(tag);
  run(/^sudo install -d .*security-tools/);
  run(/^sudo git clone/);
  assert.equal(run(tag),'v1.6.1');
  run(/^sudo install -d .*log\/docker-bench/);
  fails(verify);
  run(/^cd \/opt/);
  run(verify);
  assert.match(run(/^sudo grep/),/WARN/);
  run(/^sudo ls -lh/);
  fails('cat /var/log/docker-bench/verify.log');
  run('sudo systemctl stop docker');
  fails(verify);
});

test('Cowrie uses only local port mappings and projected, permission-checked events', () => {
  const trap = terminal('tarpit');
  trap.run('cd /mnt/block/cowrie');
  assert.equal(trap.run('docker compose port cowrie 2222'),'127.0.0.1:2223');
  trap.run('docker compose stop cowrie');
  trap.fails('docker compose port cowrie 2222');
  assert.doesNotMatch(trap.run('sudo ss -lntp'),/2223/);
  const {run,fails} = terminal('cowrie-analysis');
  fails('docker compose ps');
  run(/^cd \/mnt/);
  assert.match(run('docker compose ps'),/127.0.0.1:2223/);
  const count = /^jq -r '.eventid/;
  fails(count);
  run(/^log_file=/);
  assert.equal(run(count).split('\n').length,3);
  assert.equal(run(/^tail -n 100/).split('\n').length,2);
  assert.doesNotMatch(run(/^jq -c --arg/),/username|session":/);
  assert.match(run(/^stat ~\//),/600/);
  run('sudo chmod 600 /mnt/block/cowrie/var/log/cowrie/cowrie.json');
  fails(count);
});

test('Wazuh correlates only new file events while the checked directory is actively monitored', () => {
  const {run,edit,fails} = terminal('wazuh');
  const query = /^jq -r/;
  const probe = /^sudo mktemp/;
  const reload = /^sudo .*wazuh-syscheckd -t/;
  const config = 'sudo nano /var/ossec/etc/ossec.conf';
  const watch = '<directories realtime="yes" report_changes="no">/srv/fim-demo</directories>';
  assert.equal(run(query).split('\n').length,1);
  run(/^sudo install -d/);
  const before = run(probe);
  edit(config,s => s.replace('</syscheck>',watch + '</syscheck>'));
  fails('sudo systemctl restart wazuh-agent');
  run(reload);
  assert.match(run(/^sudo grep -E '6016/),/6012/);
  const after = run(probe);
  assert.notEqual(before,after);
  assert.ok(run(query).includes(after));
  assert.ok(!run(query).includes(before));
  assert.match(run(/^sudo grep -E .*msg_count/),/msg_count='1'/);
  edit(config,s => s.replace('report_changes="no"','report_changes="yes"'));
  fails(reload);
  run('sudo systemctl stop wazuh-agent');
  const offline = run(probe);
  assert.ok(!run(query).includes(offline));
  fails(/^sudo grep '\^status/);
});
