import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandLines, runnableLines } from '../src/playground/inline-lines.ts';
import { guideCommands, ubuntu } from '../src/playground/ubuntu.ts';

function source(page) {
  return readFileSync(new URL('../docs/security/' + page + (page === 'sysctl' ? '.mdx' : '.md'),import.meta.url),'utf8');
}

// Resolve long commands from the handbook, including backslash continuations.
function terminal(page) {
  const body = source(page);
  const commands = commandLines(body.split('\n')).map(row => row.text);
  const id = page === 'index' ? 'security' : 'security/' + page;
  const {auditScript} = guideCommands(id,body,[]);
  const machine = ubuntu(id,{},commands,auditScript);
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
  return {body,machine,run,edit,fails:input => run(input,true)};
}

test('the security walkthroughs expose every command in the completed blocks', () => {
  for (const [page,markers] of Object.entries({
    '2fa':['sudo tee /etc/ssh/sshd_config.d/50-2fa.conf','google-authenticator\n'],
    apparmor:['ausearch -m AVC','aa-enabled &&','aa-logprof'],
    auditd:['aureport -au --failed','max_log_file_action)',"cat <<'EOF'",'chmod 640'],
    bastion:['ufw insert 1 allow from 198.51'],
    crowdsec:['keydir=$(mktemp','gpg --batch'],
    docker:['sudo nano /usr/local/bin/docker_security_check.sh','docker pull randomuser','grep dockremap','<process_name>',
      'trivy image nginx','dockerd-rootless-setuptool.sh','export DOCKER_HOST'],
    'docker-bench':['--net host'],
    'docker-gateway':['ssh -N -L'],
    fail2ban:['nft list ruleset'],
    falco:['sudo tee /etc/falco/config.d/local.yaml'],
    'resource-limits':['dpkg-reconfigure -plow'],
    secrets:['openssl rand -base64 32','for i in {1..5}','DB_HOST=localhost','bfg --delete-files','/proc/<PID>','zricethezav/gitleaks:'],
    ssh:['sudo semanage','systemctl edit ssh.socket'],
    sysctl:['SADE SUNUCU','DOCKER/K8S PROFİLİ'],
    'tmp-hardening':['remount,exec'],
    trivy:['--config scan.yaml','npm install --package-lock-only','-f gate.jq new.json','TRIVY_VERSION','trivy config .','trivy fs --scanners'],
    updates:['/usr/lib/update-notifier/'],
    wireguard:['tee /etc/wireguard/server.key','tee client.key','ufw delete <N>','ssh -p 2222 -N'],
  })) {
    const body = source(page);
    const blocks = [...body.matchAll(/```bash\n([\s\S]*?)```/g)].map(m => m[1]);
    const available = new Set(guideCommands('security/' + page,body,[]).commands);
    for (const marker of markers) {
      const block = blocks.find(b => b.includes(marker));
      assert.ok(block,marker);
      const {actions,lines} = runnableLines(block.split('\n'),available);
      assert.deepEqual(actions,lines,marker);
      assert.ok(actions.length && actions.every(({text}) => text.length <= (text.includes('\n') ? 4096 : 512)),marker);
    }
  }
});

test('TOTP enrollment needs the pilot user and never overwrites changed records', () => {
  const {run,fails,edit} = terminal('2fa');
  const enroll = 'google-authenticator';
  fails(enroll);
  run('sudo apt install libpam-google-authenticator');
  fails('sudo ' + enroll);
  run('rm ~/.google_authenticator');
  assert.match(run(enroll),/TOTP/);
  assert.equal(run("stat -c '%U %a' ~/.google_authenticator"),'ops 600');
  assert.match(run('cat ~/.google_authenticator'),/Gizli veri içermez/);
  edit('nano ~/.google_authenticator',() => 'changed');
  fails(enroll);
  assert.equal(run('cat ~/.google_authenticator'),'changed');
});

test('AppArmor profile modes and suggestions stay separate from the loaded portal rule', () => {
  const {run,fails} = terminal('apparmor');
  const complain = 'aa-complain /etc/apparmor.d/usr.sbin.nginx';
  fails('sudo ' + complain);
  run(/^sudo apt-get install -y apparmor/);
  fails(complain);
  run('sudo ' + complain);
  assert.match(run('sudo aa-status'),/1 profiles are in complain mode.\n +\/usr\/sbin\/nginx/);
  assert.match(run('sudo aa-logprof'),/main.css r,/);
  assert.match(run('curl -I https://portal.example.com/theme/main.css'),/403/);
  run(/^sudo aa-enforce/);
  assert.match(run('sudo aa-status'),/0 profiles are in complain/);
  run('sudo rm /etc/apparmor.d/usr.sbin.nginx');
  fails('sudo ' + complain);
});

test('only complete configuration here-documents enter the simulator as single commands', () => {
  const {machine,run,fails} = terminal('sysctl');
  const [plain,docker] = commandLines(source('sysctl').split('\n')).map(l => l.text).filter(c => c.includes('<<'));
  const path = '/etc/sysctl.d/99-hardening.conf';
  const read = 'sysctl -n net.ipv4.tcp_max_syn_backlog';
  for (const bad of [docker.slice(0,-4),docker + '\nwhoami',docker.replace(path,'/etc/hosts'),
    docker.replace('kernel.sysrq = 176','sudo touch /tmp/unsafe'),docker.replace('kernel.sysrq = 176','id && whoami')])
    assert.equal(machine.supports(bad),false,bad);
  assert.equal(machine.files.has(path),false);
  assert.equal(ubuntu('security/auditd').supports(docker),false);
  const rows = source('sysctl').split('\n');
  const start = rows.lastIndexOf(docker.split('\n')[0]);
  const displayed = rows.slice(start,rows.indexOf('EOF',start)+1).map(s => s || '\n');
  assert.deepEqual(runnableLines(displayed,new Set([docker])).actions,[{index:0,text:docker}]);
  const copied = displayed.filter(s => s.trim() && !s.startsWith('#'));
  assert.equal(copied.join('\n'),docker);
  assert.deepEqual(runnableLines(copied,new Set([docker])).actions,[{index:0,text:docker}]);
  const hidden = [copied[0],'whoami','EOF','id'];
  assert.deepEqual(runnableLines(hidden,new Set(['whoami','id'])).actions,[]);
  run(plain);
  assert.equal(run(read),'1024');
  assert.match(fails('sudo sysctl --system'),/Docker/);
  assert.equal(run('sysctl -n net.ipv4.conf.all.forwarding'),'1');
  run(docker);
  assert.doesNotMatch(run('cat ' + path),/forwarding/);
  assert.match(run('cat ' + path),/tcp_max_syn_backlog = 2048/);
  run('sudo sysctl --system');
  assert.equal(run(read),'2048');
  assert.equal(terminal('sysctl').machine.files.has(path),false);
});

test('audit template loads after review, deduplicates the SSH watch and preserves the last valid rules', () => {
  const {run,fails,edit} = terminal('auditd');
  run('sudo apt install auditd');
  edit('sudo nano /etc/audit/rules.d/50-ssh.rules',() => '-w /etc/ssh/sshd_config -p wa -k ssh_config');
  run(/^cat <<'EOF'/);
  run(/^sudo chmod 640/);
  assert.equal(run('sudo stat -c %a /etc/audit/rules.d/hardening.rules'),'640');
  assert.equal(run('sudo auditctl -l'),'No rules');
  fails('sudo augenrules --check');
  run('sudo augenrules --load');
  run('sudo augenrules --check');
  const rules = run('sudo auditctl -l');
  assert.match(rules,/rwxa -k docker_sock/);
  assert.match(rules,/-p x -k docker_exec/);
  assert.match(rules,/cron.monthly/);
  run('sudo touch /etc/ssh/sshd_config');
  run('sudo touch /usr/bin/dockerd');
  assert.equal(run('sudo aureport -k --summary'),'Key Summary Report\n1  ssh_config');
  edit('sudo nano /etc/audit/rules.d/hardening.rules',s => s.replace('/etc/shadow','/missing'));
  fails('sudo augenrules --load');
  assert.equal(run('sudo auditctl -l'),rules);
});

test('AppArmor checks depend on installed tools, executable permissions and running containers', () => {
  const {run,fails} = terminal('apparmor');
  const bench = /^test -x .*docker-bench/;
  assert.match(run(/^aa-enabled/),/^Yes\nOK/);
  assert.match(run(/^sudo ausearch -m AVC/),/type=AVC .*DENIED/);
  run('sudo apt remove auditd');
  assert.equal(run(/^sudo ausearch -m AVC/),'');
  assert.match(run(bench),/PASS.*docker-default/);
  run('docker compose down');
  assert.match(run(bench),/Çalışan container yok/);
  run('sudo chmod 644 /opt/security-tools/docker-bench-security/docker-bench-security.sh');
  fails(bench);
});

test('audit reports separate authentication from file events and read the saved rotation settings', () => {
  const {run,fails,edit} = terminal('auditd');
  const auth = 'sudo aureport -au --failed', rotation = /^sudo grep -E .*max_log_file/;
  fails(auth);
  fails(rotation);
  run(/^sudo apt-get install -y auditd/);
  fails('aureport -au --failed');
  assert.match(run(auth),/Failed Authentication Report/);
  assert.match(run(rotation),/num_logs = 5/);
  edit('sudo nano /etc/audit/auditd.conf',s => s.replace('num_logs = 5','num_logs = 8'));
  assert.match(run(rotation),/num_logs = 8/);
  assert.doesNotMatch(run(rotation),/space_left/);
});

test('CrowdSec repository setup fails closed on missing tools, changed keys and stale indexes', () => {
  const {run,fails,edit} = terminal('crowdsec');
  const inspect = /^curl -fsSL .*crowdsec/, setup = /^gpg --batch/, policy = 'apt-cache policy crowdsec';
  fails(inspect);
  run('keydir=$(mktemp -d)');
  const path = run('echo "$keydir"');
  assert.equal(run('stat -c %a ' + path),'700');
  fails(setup);
  run('sudo apt remove gnupg');
  fails(inspect);
  run('sudo apt install gnupg');
  assert.match(run(inspect),/CROWDSEC-LAB/);
  edit('nano ' + path + '/crowdsec.asc',()=>'changed');
  fails(setup);
  run(inspect);
  assert.match(run(setup),/Candidate: 0.0.0\+lab/);
  run('sudo chmod 600 /etc/apt/keyrings/crowdsec.gpg');
  fails('sudo apt-get update');
  run('sudo chmod 644 /etc/apt/keyrings/crowdsec.gpg');
  fails(policy);
  fails('sudo apt install crowdsec');
  run('sudo apt-get update');
  run('sudo apt install crowdsec');
});

test('Docker accepts only the executable handbook audit and isolates remapped storage', () => {
  const {run,fails,edit,body} = terminal('docker');
  const script = body.match(/```bash\n(#![\s\S]*?)```/)[1];
  const file = 'sudo nano /usr/local/bin/docker_security_check.sh';
  const audit = 'docker_security_check.sh', processes = /^ps -eo user,uid/;
  edit(file,() => script.replaceAll('\n\n','\n\n\n'));
  fails(audit);
  run(/^sudo chmod \+x .*docker_security/);
  assert.match(run(audit),/report-worker: user=1001:1001/);
  run('docker stop report-worker');
  assert.match(run(audit),/Çalışan container yok/);
  run('docker start report-worker');
  edit(file,s => s + '\necho changed');
  fails(audit);
  fails('docker pull randomuser/nginx-super');
  fails('docker pull bitnami/nginx');
  run(/^docker pull nginx:/);
  assert.doesNotMatch(run('docker images'),/randomuser|bitnami/);
  const config = body.match(/```json\n(\{\n  "icc"[\s\S]*?)```/)[1];
  const daemon = 'sudo nano /etc/docker/daemon.json', apply = /^sudo dockerd --validate .* &&/;
  const syntax = /^sudo jq \. \/etc\/docker/, ranges = /^grep dockremap/;
  edit(daemon,() => '{');
  fails(syntax);
  edit(daemon,() => config.replace('"default"','"other"'));
  run(syntax);
  fails(apply);
  assert.match(run(processes),/1001 .*report-worker/);
  fails(ranges);
  edit(daemon,() => config);
  run(apply);
  assert.match(run(ranges),/subuid:dockremap:100000:65536\n\/etc\/subgid:dockremap:100000:65536/);
  assert.match(run(/^docker info .*SecurityOptions/),/name=userns/);
  assert.doesNotMatch(run(processes),/report-worker/);
  run('docker compose up -d worker');
  assert.match(run(processes),/101001 .*report-worker/);
});

test('rootless Docker requires its packages and keeps user and system stores independent', () => {
  const {run,fails} = terminal('docker');
  const setup = 'dockerd-rootless-setuptool.sh install', enable = 'systemctl --user enable --now docker';
  const id = 'docker compose ps -q worker', options = "docker info --format '{{.SecurityOptions}}'";
  const original = run(id);
  fails(enable);
  fails(setup);
  run(/^sudo apt-get install -y uidmap/);
  fails(setup);
  run('sudo systemctl stop docker');
  fails('sudo ' + setup);
  run(setup);
  run(enable);
  run(/^sudo loginctl enable-linger/);
  assert.equal(run('loginctl show-user "$USER" -p Linger'),'Linger=yes');
  run(/^export DOCKER_HOST/);
  assert.equal(run('echo $DOCKER_HOST'),'unix:///run/user/1000/docker.sock');
  assert.match(run(options),/name=rootless/);
  assert.equal(run(id),'');
  run('docker compose up -d worker');
  assert.notEqual(run(id),original);
  assert.match(run(/^ps -eo user,uid/),/ops +1000 .*dockerd/);
  run('sudo systemctl start docker');
  run('sudo docker start report-worker');
  assert.equal(run('sudo ' + id),original);
  assert.doesNotMatch(run('sudo ' + options),/rootless/);
  run('systemctl --user stop docker');
  fails('docker ps');
  assert.match(run('sudo docker ps'),/report-worker/);
  assert.equal(terminal('docker').run('echo $DOCKER_HOST'),'');
});

test('SSH overrides are editable in service mode without activating the socket or changing the listener', () => {
  const {run,fails,edit} = terminal('ssh');
  assert.match(fails('sudo semanage port -a -t ssh_port_t -p tcp 2222'),/Ubuntu/);
  assert.equal(run('echo $?'),'127');
  fails('systemctl edit ssh.socket');
  edit('sudo systemctl edit ssh.socket',() => '[Socket]\nListenStream=\nListenStream=2222\n');
  assert.match(run('systemctl cat ssh.socket'),/override.conf[\s\S]*ListenStream=2222/);
  fails('sudo systemctl restart ssh.socket');
  assert.match(run('sudo ss -lntp | grep sshd'),/:22 /);
  const gateway = terminal('docker-gateway');
  const tunnel = /^ssh -N -L/;
  assert.match(gateway.run(tunnel),/127.0.0.1:8081 .*127.0.0.1:81/);
  gateway.run('chmod 666 ~/.ssh/authorized_keys');
  gateway.fails(tunnel);
});

test('nft grep distinguishes the iptables fixture from a stopped jail and MOTD needs its package', () => {
  const {run,fails} = terminal('fail2ban');
  const nft = 'nft list ruleset | grep -i fail2ban';
  fails('sudo ' + nft);
  run('sudo apt install fail2ban');
  assert.match(fails(nft),/Permission denied/);
  assert.match(fails('sudo ' + nft),/f2b-sshd/);
  run('sudo systemctl stop fail2ban');
  assert.doesNotMatch(fails('sudo ' + nft),/f2b-sshd/);
  const updates = terminal('updates'), motd = /^\/usr\/lib\/update-notifier/;
  updates.fails(motd);
  updates.run('sudo apt install update-notifier-common');
  assert.match(updates.run(motd),/0 updates/);
  updates.run('sudo apt remove update-notifier-common');
  updates.fails(motd);
});

test('WireGuard only creates private training files and never deletes a rule by placeholder', () => {
  const {run,fails} = terminal('wireguard');
  const server = /^sudo bash -c /, client = /^wg genkey/;
  fails(server);
  run('sudo apt install wireguard-tools');
  fails(client);
  run(server);
  assert.equal(run('umask'),'0022');
  fails('cat /etc/wireguard/server.key');
  assert.equal(run('sudo stat -c %a /etc/wireguard/server.pub'),'600');
  run('umask 077');
  run(client);
  assert.equal(run('stat -c %a client.key'),'600');
  assert.equal(run('cat client.pub'),'<CLIENT_PUBLIC_KEY>');
  fails(server);
  fails(client);
  assert.match(fails('sudo ufw delete <N>'),/güncel numarayı/);
  assert.match(run('sudo ufw status numbered'),/2222\/tcp .*203.0.113.10/);
});

test('automatic updates and egress changes follow package, privilege and rule prerequisites', () => {
  const {run,fails} = terminal('resource-limits');
  const enable = 'dpkg-reconfigure -plow unattended-upgrades', deny = 'sudo ufw default deny outgoing';
  fails('sudo ' + enable);
  run('sudo apt install unattended-upgrades -y');
  fails(enable);
  run('sudo ' + enable);
  assert.match(run('cat /etc/apt/apt.conf.d/20auto-upgrades'),/Unattended-Upgrade "1"/);
  for (const port of ['80/tcp','443/tcp','53']) {
    fails(deny);
    run('sudo ufw allow out ' + port);
  }
  run(deny);
  assert.match(run('sudo ufw status verbose'),/deny \(outgoing\)[\s\S]*53 +ALLOW OUT/);
  assert.match(run('sudo ufw status numbered'),/\[ 6\] 53 +ALLOW OUT/);
});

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
  fails('mount -o remount,exec /tmp');
  run('sudo mount -o remount,exec /tmp');
  assert.doesNotMatch(run('findmnt /tmp'),/noexec/);
  assert.match(run('cat /etc/fstab'),/noexec/);
  run('sudo mount -o remount,noexec,nosuid,nodev /tmp');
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
  run(/^sudo ufw insert 1 allow from 198/);
  assert.match(run('sudo ufw status numbered'),/2222\/tcp .*198.51.100.10/);
  fails('ssh db-lab');
  run(/^sudo ufw insert 1 allow from 192/);
  assert.equal(run('sudo ufw status numbered').match(/\[ 1\]/g).length,2);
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

test('secret examples use only virtual data and require ordered cleanup on the training copy', () => {
  const {machine,run,fails} = terminal('secrets');
  assert.match(run('openssl rand -base64 32'),/SİMÜLASYON/);
  assert.equal(run(/^for i in/).split('\n').length,5);
  assert.equal(machine.supports('for i in {1..5}; do id; done'),false);
  assert.equal(machine.supports('API_KEY=other'),false);
  run('DB_USER=app');
  assert.equal(run('echo $DB_USER'),'app');
  assert.match(fails(/^cat \/proc\/<PID>/),/Permission denied/);
  assert.match(run("sudo -u app cat /proc/3342/environ | tr '\\0' '\\n'"),/DB_PASSWORD_FILE=/);
  const log = 'git log --oneline -- .env', push = 'git push --force', gc = /^git gc/;
  const env = run('cat .env');
  fails(push);
  assert.match(run(log),/\.env/);
  run('bfg --delete-files .env');
  assert.equal(run(log),'');
  fails(gc);
  run(/^git reflog/);
  fails(push);
  run(gc);
  assert.match(run(push),/Simülasyon/);
  assert.equal(run('cat .env'),env);
  assert.match(terminal('secrets').run(log),/\.env/);
});

test('only the pinned read-only container report commands use the virtual Docker daemon', () => {
  for (const [page,pattern] of [['secrets',/no leaks found/],['docker-bench',/Docker Bench/]]) {
    const {machine,body,run,fails} = terminal(page);
    const command = commandLines(body.split('\n')).find(row => row.text.startsWith('docker run ')).text;
    assert.match(run(command),pattern);
    assert.equal(machine.supports(command.replace(':ro',':rw')),false);
    assert.equal(machine.supports(command.replace('--rm','--privileged')),false);
    run('sudo systemctl stop docker');
    fails(command);
  }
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
