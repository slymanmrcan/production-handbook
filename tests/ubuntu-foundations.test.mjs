import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sections } from '../src/navigation.mjs';
import { guideCommands, ubuntu } from '../src/playground/ubuntu.ts';
import { runnableLines } from '../src/playground/inline-lines.ts';

const source = guide => readFileSync(new URL('../docs/' + guide + (guide.includes('/') ? '' : '/index') + '.md',import.meta.url),'utf8');

function session(guide) {
  const body = source(guide);
  const {commands} = guideCommands(guide,body,[]);
  const machine = ubuntu(guide,{},commands);
  function run(cmd, error = false) {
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
  return {body,run,edit,fails:cmd => run(cmd,true)};
}

test('introductory, base system and AI guides expose commands without relying on scenario answers', () => {
  function visit(item) {
    if (item.items) return item.items.forEach(visit);
    if (item.slug === 'index') return;
    const body = source(item.slug);
    const available = new Set(guideCommands(item.slug,body,[]).commands);
    const blocks = [...body.matchAll(/^```(?:bash|shell|sh)\n([\s\S]*?)^```/gm)];
    assert.ok(blocks.length,item.slug);
    for (const [,block] of blocks) {
      const {lines,actions} = runnableLines(block.split('\n'),available);
      assert.ok(lines.length && lines.every(row => row.text.length <= 512),item.slug);
      assert.deepEqual(actions,lines,item.slug + ' · ' + block);
    }
  }
  for (const label of ['Başlangıç','Temel sistem','AI ile geliştirme']) {
    const section = [...sections,...sections.flatMap(s => s.items)].find(s => s.label === label);
    assert.ok(section,label);
    visit(section);
  }
  visit({slug:'security/updates'});
});

test('needrestart is an optional package and list mode does not start stopped services', () => {
  const {run,fails} = session('how-to/package-management');
  const list = 'sudo needrestart -r l';
  fails('dpkg -s needrestart');
  assert.match(fails(list),/command not found/);
  run('sudo apt install needrestart');
  assert.match(run('dpkg -s needrestart'),/install ok installed/);
  run('sudo systemctl stop nginx');
  assert.match(run(list),/No services/);
  assert.equal(fails('systemctl is-active nginx'),'inactive');
  run('sudo apt remove needrestart');
  fails(list);
});

test('upgrade exclusions distinguish a prefix from an exact name and can be removed', () => {
  const {run,fails,edit,body} = session('security/updates');
  const cmd = 'sudo nano /etc/apt/apt.conf.d/50unattended-upgrades';
  const check = 'sudo unattended-upgrade --dry-run --debug';
  const dump = 'apt-config dump | grep Package-Blacklist';
  const block = body.match(/Unattended-Upgrade::Package-Blacklist \{[^}]+\};/)[0];
  run('sudo apt install unattended-upgrades');
  fails(check);
  edit(cmd,s => s.replace('// ','') + '\n' + block);
  assert.match(run(dump),/ornek-uygulama\$/);
  assert.match(run(check),/hariç tutulan paket: ornek-uygulama\nChecking: ornek-uygulama-cli/);
  edit(cmd,s => s.replace('ornek-uygulama$','ornek-uygulama'));
  assert.match(run(check),/hariç tutulan paket: ornek-uygulama-cli/);
  edit(cmd,s => s.replace('ornek-uygulama','ornek.*'));
  fails(check);
  edit(cmd,s => s.split('Unattended-Upgrade::Package-Blacklist')[0]);
  fails(dump);
  assert.match(run(check),/Checking: ornek-uygulama\nChecking: ornek-uygulama-cli/);
});

test('the Day 0 firewall protects the management connection before and after activation', () => {
  const {run,fails} = session('checklists/server-first-setup');
  assert.doesNotMatch(run('id ops'),/docker/);
  fails('ufw enable');
  run('sudo ufw default deny incoming');
  fails('sudo ufw enable');
  run('sudo ufw allow from 203.0.113.10 to any port 22 proto tcp');
  run('sudo ufw enable');
  fails('sudo ufw delete 1');
  assert.match(run('sudo ufw status numbered'),/22\/tcp.*203\.0\.113\.10/);
});

test('port checks distinguish firewall drop, missing listener and unavailable upstream', () => {
  const {run,fails} = session('how-to/port-checks');
  const local = 'nc -zv 127.0.0.1 443', remote = 'nc -zv 192.0.2.20 443';
  const health = 'curl -fsS https://app.example.com/healthz';
  const port = "sudo ss -lntp '( sport = :443 )'";
  const owner = 'sudo lsof -iTCP:443 -sTCP:LISTEN -nP';
  fails(local);
  fails(owner);
  run('sudo apt install lsof netcat-openbsd');
  run('sudo ufw allow from 203.0.113.10 to any port 22 proto tcp');
  run('sudo ufw default deny incoming && sudo ufw enable');
  run(local);
  assert.match(fails(remote),/timed out/);
  assert.match(fails(health),/timed out/);
  assert.equal(run('echo $?'),'28');
  run('sudo ufw allow 443/tcp');
  run(remote);
  assert.match(run(port),/nginx.*1138/);
  assert.doesNotMatch(run(port),/sshd/);
  assert.match(run(owner),/1138/);
  run('sudo systemctl stop app');
  run(remote);
  assert.match(fails(health),/502/);
  assert.equal(run('echo $?'),'22');
  run('sudo systemctl stop nginx');
  assert.doesNotMatch(run(port),/443/);
  fails(owner);
  fails('ps -fp 1138');
  assert.match(fails(remote),/refused/);
  fails(health);
  assert.equal(run('echo $?'),'7');
  run('sudo systemctl start app nginx');
  assert.match(run(health),/healthy/);
  run('sudo ufw delete 2');
  fails(remote);
  run(local);
});

test('Netplan validates the latest YAML, rolls back an unconfirmed try and restores DHCP', () => {
  const {run,fails,body,edit} = session('how-to/network-baseline');
  const file = '/etc/netplan/90-dns.yaml';
  const yaml = body.match(/```yaml\n([\s\S]*?)```/)[1];
  const address = 'ip -br addr show ens18', dns = 'resolvectl dns ens18';
  const query = 'getent hosts app.lab.internal';
  const apply = 'sudo netplan apply';
  const generate = 'sudo netplan generate';
  const initial = run(address);
  run('sudo cp -n ' + file + ' /root/90-dns.yaml.bak');
  fails('cat ' + file);
  fails('netplan apply');
  fails(query);
  assert.equal(run('echo $?'),'2');
  edit('sudo nano ' + file,() => yaml);
  run(generate);
  assert.equal(run(address),initial);
  assert.match(fails('sudo netplan try --timeout 120'),/onay verilmedi/);
  assert.equal(run(address),initial);
  assert.match(run('sudo cat ' + file),/192\.0\.2\.20/);
  run(apply);
  assert.match(run(address),/192\.0\.2\.20/);
  assert.match(run('ip route get 1.1.1.1'),/src 192\.0\.2\.20/);
  assert.match(run(dns),/192\.0\.2\.53/);
  run(query);
  for (const invalid of ['network: [',yaml.replace('ens18:', 'ens18: !unknown'),yaml.replace('ens18','ens99'),yaml.replace('version: 2','version: 3')]) {
    edit('sudo nano ' + file,() => invalid);
    fails(generate);
    fails(apply);
    run(query);
  }
  run('sudo cp /root/90-dns.yaml.bak ' + file + ' && ' + generate + ' && ' + apply);
  assert.equal(run(address),initial);
  assert.match(run(dns),/192\.0\.2\.1$/);
  fails(query);
});

test('LVM separates block devices, filesystem, fstab, active mount and remaining capacity', () => {
  const {run,fails,edit,body} = session('how-to/storage-lvm');
  const mkfs = 'sudo mkfs.ext4 /dev/vg_data/lv_app';
  const label = 'sudo parted /dev/sdb --script mklabel gpt';
  const part = 'sudo parted /dev/sdb --script mkpart primary 1MiB 100%';
  const extend = 'sudo lvextend -L +20G -r /dev/vg_data/lv_app';
  const verify = 'sudo findmnt --verify --quiet && sudo systemctl daemon-reload';
  const entry = body.match(/^UUID=.*$/m)[0];
  const mount = 'sudo mount /srv/app', df = 'df -hT /srv/app';
  fails(label);
  fails('sudo lvs');
  run('sudo apt install parted lvm2');
  fails('pvs');
  fails(part);
  fails('sudo pvcreate /dev/sdb1');
  run(label);
  run(part);
  fails(label);
  run('sudo pvcreate /dev/sdb1');
  fails('sudo pvcreate /dev/sdb1');
  run('sudo vgcreate vg_data /dev/sdb1');
  fails(mkfs);
  run('sudo lvcreate -n lv_app -L 50G vg_data');
  fails('sudo blkid /dev/vg_data/lv_app');
  run(mkfs);
  fails(mkfs);
  assert.ok(run('sudo blkid /dev/vg_data/lv_app').includes(entry.slice(5,41)));
  run('sudo mkdir -p /srv/app');
  assert.match(run(df),/vda2/);
  fails('findmnt /srv/app');
  fails(extend);
  run('sudo cp -n /etc/fstab /root/fstab.before-app');
  const original = run('cat /etc/fstab').trimEnd() + '\n';
  for (const bad of [entry,original + entry.replace('1816','ffff'),original + entry + '\n' + entry]) {
    edit('sudo nano /etc/fstab',() => bad);
    fails(verify);
    fails(mount);
  }
  edit('sudo nano /etc/fstab',() => original + entry);
  run(verify);
  run(mount);
  assert.match(run(df),/49G.*\/srv\/app/);
  run(extend);
  fails(extend);
  assert.match(run('sudo vgs'),/<10\.00g/);
  assert.match(run('sudo lvs'),/70\.00g/);
  assert.match(run(df),/69G/);
  run('sudo umount /srv/app && sudo cp /root/fstab.before-app /etc/fstab');
  run(verify);
  fails('findmnt /srv/app');
  assert.match(run(df),/vda2/);
  assert.match(run('sudo lvs'),/70\.00g/);
  assert.equal(session('how-to/storage-lvm').run('lsblk /dev/sdb').includes('sdb1'),false);
});

test('cloud-init console distinguishes completed tasks from a running daemon and private output', () => {
  const {run,fails} = session('how-to/cloud-init');
  assert.doesNotMatch(run('id ops'),/docker/);
  assert.match(run('cloud-init status --long'),/recoverable_errors: \{\}/);
  assert.equal(run('echo $?'),'0');
  assert.match(run('systemctl status cloud-final --no-pager'),/active \(exited\)/);
  fails('tail -n 100 /var/log/cloud-init-output.log');
  assert.match(run('sudo tail -n 100 /var/log/cloud-init-output.log'),/finished/);
  run('sudo systemctl stop cloud-final');
  fails('systemctl status cloud-final --no-pager');
  assert.equal(run('echo $?'),'3');
  assert.match(run('cloud-init status --long'),/status: done/);
});

test('a saved SSH allowlist affects new logins only after a checked reload', () => {
  const {run,edit,fails} = session('how-to/user-management');
  const path = '/etc/ssh/sshd_config';
  const login = 'ssh ops@SUNUCU_IP';
  const reload = 'sudo systemctl reload ssh';
  run('sudo cp -n ' + path + ' /root/sshd_config.before');
  edit('sudo nano ' + path,s => s + '\nAllowUsers aliops\n');
  run('sudo sshd -t');
  run(login);
  assert.equal(run('whoami'),'ops');
  run('exit');
  edit('sudo nano ' + path,s => s + 'InvalidKey yes\n');
  fails(reload);
  fails('sudo sshd -t && ' + reload);
  run(login);
  run('exit');
  edit('sudo nano ' + path,s => s.replace('InvalidKey yes',''));
  run('sudo sshd -t && ' + reload);
  fails(login);
  assert.match(run('sudo lastb'),/ops/);
  run('sudo cp /root/sshd_config.before ' + path + ' && sudo sshd -t && ' + reload);
  run(login);
});

test('the host name and hosts file can drift and be rolled back independently', () => {
  const {run,edit,fails} = session('how-to/base-os');
  const lookup = 'getent hosts "$(hostname)"';
  const before = run(lookup);
  run('sudo hostnamectl set-hostname prod-api-01');
  fails(lookup);
  assert.equal(run('echo $?'),'2');
  edit('sudo nano /etc/hosts',s => s + '# 127.0.1.1 prod-api-01\n');
  fails(lookup);
  edit('sudo nano /etc/hosts',s => s.replace('web-01','prod-api-01'));
  assert.match(run(lookup),/127\.0\.1\.1 prod-api-01/);
  run('sudo hostnamectl set-hostname web-01');
  fails(lookup);
  edit('sudo nano /etc/hosts',s => s.split('#')[0].replace('prod-api-01','web-01'));
  assert.equal(run(lookup),before);
});

test('Chrony queries require installation and reflect the loaded source, not pending edits', () => {
  const {run,fails,edit} = session('how-to/base-os');
  const query = 'chronyc authdata', config = 'sudo nano /etc/chrony/conf.d/nts.conf';
  fails(query);
  run('sudo apt install chrony');
  fails('systemctl is-active systemd-timesyncd');
  edit(config,() => 'server time.cloudflare.com iburst nts');
  assert.doesNotMatch(run(query),/NTS/);
  run('sudo systemctl restart chrony');
  assert.match(run(query),/time.cloudflare.com\s+NTS/);
  run('sudo systemctl stop chrony');
  fails(query);
  edit(config,() => 'bad source');
  fails('sudo systemctl start chrony');
  edit(config,() => '');
  run('sudo systemctl start chrony');
  assert.doesNotMatch(run(query),/NTS/);
});

test('restoring .bashrc does not unset a loaded alias and a missing file fails validation', () => {
  const {run,edit,fails} = session('how-to/shell-config');
  run('cp -n ~/.bashrc ~/.bashrc.before');
  edit('nano ~/.bashrc',s => s + "\nalias diskinfo='df -h'");
  run('bash -n ~/.bashrc && source ~/.bashrc');
  run('cp ~/.bashrc.before ~/.bashrc');
  assert.match(run('diskinfo'),/Filesystem/);
  run('unalias diskinfo');
  fails('type diskinfo');
  run('rm ~/.bashrc');
  fails('bash -n ~/.bashrc');
});

test('the swap walkthrough verifies both setting changes and removal of the boot entry', () => {
  const {run,fails,edit} = session('how-to/swap');
  run('sudo sysctl vm.swappiness=200');
  fails('sudo sysctl vm.swappiness=201');
  assert.equal(run('cat /proc/sys/vm/swappiness'),'200');
  run('sudo sysctl vm.swappiness=60');
  assert.equal(run('sysctl vm.swappiness'),'vm.swappiness = 60');
  run('sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile');
  run("echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab");
  run('sudo swapoff /swapfile');
  edit('sudo nano /etc/fstab',s => s.replace('/swapfile none swap sw 0 0',''));
  run('sudo findmnt --verify --quiet && sudo systemctl daemon-reload');
  run('sudo rm /swapfile');
  assert.equal(run('swapon --show'),'');
});

test('the two publication checklists reflect the same dependency failures in separate sessions', () => {
  for (const guide of ['checklists/app-launch','checklists/prod-ready']) {
    const {run,fails} = session(guide);
    const url = 'curl -fsS https://shop.example.com/readyz';
    run('docker compose config --quiet');
    assert.equal(run('echo $?'),'0');
    assert.equal(JSON.parse(run(url)).ready,true);
    run('docker compose stop postgres');
    assert.match(fails(url),/503/);
    assert.equal(run('echo $?'),'22');
    run('docker compose stop api');
    assert.match(fails(url),/502/);
    run('docker compose stop proxy');
    assert.match(fails(url),/Failed to connect/);
    assert.equal(run('echo $?'),'7');
    run('docker compose start');
    assert.equal(JSON.parse(run(url)).database,'ok');
  }
});

test('the AI network checks see only the shared network and host port bindings', () => {
  const {run,fails} = session('ai-dev');
  run('docker compose exec proxy getent hosts api');
  fails('docker compose exec proxy getent hosts postgres');
  run('docker compose exec api getent hosts postgres');
  const context = session('ai-dev/context-templates');
  const inspect = "docker inspect -f '{{json .HostConfig.PortBindings}}' shop-api-1";
  assert.deepEqual(JSON.parse(context.run(inspect)),{});
  context.run('docker compose down');
  context.fails(inspect);
});

test('AI contract checks keep staged findings until the corrected example is staged again', () => {
  for (const guide of ['ai-dev/app-contracts','ai-dev/ai-audit-gates']) {
    const {run,fails,edit} = session(guide);
    const check = 'gitleaks git --staged --redact && docker compose config --quiet';
    assert.match(fails(check),/REDACTED/);
    assert.equal(run('echo $?'),'1');
    assert.match(run('gitleaks git --redact'),/no leaks/);
    edit('nano settings.example',() => 'API_KEY=\n');
    fails(check);
    run('git add settings.example');
    assert.match(run(check),/no leaks/);
    assert.equal(run('echo $?'),'0');
    if (guide === 'ai-dev/app-contracts') {
      const inspect = "docker inspect -f '{{.Config.User}} {{.HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.PidsLimit}}' report-worker";
      assert.equal(run(inspect),'1001:1001 500000000 536870912 100');
      edit('nano compose.yaml',s => s.replace('pids_limit: 100','pids_limit: 150'));
      run('docker compose restart worker');
      assert.match(run(inspect),/ 100$/);
      run('docker compose up -d worker');
      assert.match(run(inspect),/ 150$/);
    }
  }
});

test('the Nginx example preserves the running service while the edited file fails validation', () => {
  const {run,edit,fails} = session('ai-dev/prompt-and-review-playbook');
  const check = 'sudo nginx -t && sudo systemctl reload nginx';
  fails('sudo cp /root/nginx.conf.before /etc/nginx/nginx.conf && ' + check);
  run('sudo cp -n /etc/nginx/nginx.conf /root/nginx.conf.before');
  edit('sudo nano /etc/nginx/nginx.conf',s => s.replace('events','broken'));
  fails(check);
  assert.equal(run('systemctl is-active nginx'),'active');
  run('sudo cp -n /etc/nginx/nginx.conf /root/nginx.conf.before');
  assert.match(run('sudo cp /root/nginx.conf.before /etc/nginx/nginx.conf && ' + check),/syntax is ok/);
  assert.equal(run('curl -fsS http://127.0.0.1/healthz'),'ok');
});

test('a blank key file does not grant a new administrator access and the restricted account stays restricted', () => {
  const {run,fails,edit,body} = session('how-to/user-management');
  const add = body.match(/```bash\n([\s\S]*?)sudo nano/)[1];
  for (const line of add.trim().split('\n')) run(line);
  const ssh = 'ssh aliops@SUNUCU_IP';
  fails(ssh);
  edit('sudo nano /home/aliops/.ssh/authorized_keys',() => body.match(/^ssh-ed25519 .+$/m)[0]);
  run(ssh);
  assert.equal(run('whoami'),'aliops');
  assert.equal(run('sudo whoami'),'root');
  run('exit');
  run('sudo adduser mehmet');
  run('sudo su - mehmet');
  fails('sudo apt update');
  run('exit');
  assert.match(run('sudo journalctl _COMM=sudo --since today'),/mehmet.*NOT in sudoers/);
});

test('a temporary ACL grants access to the named service and revoking it takes effect immediately', () => {
  const {run,fails} = session('how-to/file-permissions');
  const check = 'sudo -u app test -r /shared/rapor.txt';
  run('sudo touch /shared/rapor.txt && sudo chmod 600 /shared/rapor.txt');
  fails(check);
  fails('sudo setfacl -m u:app:r /shared/rapor.txt');
  run('sudo apt install acl');
  run('sudo setfacl -m u:app:r /shared/rapor.txt');
  run(check);
  assert.equal(run('echo $?'),'0');
  run('sudo setfacl -x u:app /shared/rapor.txt');
  fails(check);
  assert.equal(run('echo $?'),'1');
});
