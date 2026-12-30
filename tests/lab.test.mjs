import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLab, labs } from '../src/playground/lab.ts';

function session(guide) {
  const lab = createLab(guide);
  const run = command => {
    const result = lab.run(command);
    assert.ok(!result.error, command + ' · ' + result.text);
    return result.text;
  };
  const edit = (path, body) => {
    const file = lab.run('sudo nano ' + path).edit;
    assert.equal(file, path);
    lab.files.set(file, body);
  };
  const failed = command => assert.equal(lab.run(command).error, true, command);
  return { run, edit, failed, finished: () => lab.goals().every(g => g.done) };
}

test('sessions restrict commands and files and never mix with each other', () => {
  for (const guide of Object.keys(labs)) {
    const { run, failed, finished } = session(guide);
    const commands = run('help').split('\n');
    assert.deepEqual(commands, createLab(guide).commands);
    assert.ok(commands.includes('clear'));
    assert.equal(new Set(commands).size, commands.length);
    assert.equal(finished(), false);
    failed('cat /etc/passwd');
    failed('sudo nano /tmp/anything');
    failed('echo $(whoami)');
    failed('sudo ufw enable; echo hello');
  }
});

test('failed checks stop && chains before they can change files or rules', () => {
  const ssh = session('security/ssh');
  const add = 'sudo ufw allow from 203.0.113.10 to any port 2222 proto tcp';
  ssh.failed('systemctl is-active ssh.socket && ' + add);
  ssh.failed('sudo ss -lntp | grep 2222 && ' + add);
  ssh.failed(add + ' &&');
  assert.doesNotMatch(ssh.run('sudo ufw status numbered'), /2222/);
  const swap = session('how-to/swap');
  swap.failed('grep swap /etc/fstab && sudo fallocate -l 2G /swapfile');
  swap.failed('sudo fallocate -l 2G /swapfile && sudo nano /etc/fstab');
  swap.failed('ls -lh /swapfile');
  assert.match(swap.run('sudo fallocate -l 2G /swapfile && cat /etc/fstab'), /cloudimg-rootfs/);
});

test('swap state, permissions and boot configuration are independent', () => {
  const { run, failed, edit, finished } = session('how-to/swap');
  assert.match(run('free -h'), /Swap:\s+0B/);
  failed('sudo swapon /swapfile');
  run('sudo fallocate -l 2G /swapfile');
  failed('sudo mkswap /swapfile');
  run('sudo chmod 600 /swapfile');
  failed('sudo swapon /swapfile');
  run('sudo mkswap /swapfile && sudo swapon /swapfile');
  assert.match(run('free -h'), /Swap:\s+2.0Gi/);
  assert.match(run('swapon --show'), /swapfile/);
  assert.equal(finished(), false);
  const file = '/etc/fstab';
  const original = run('cat ' + file);
  const entry = '/swapfile none swap sw 0 0\n';
  edit(file, entry);
  failed('sudo findmnt --verify');
  edit(file, original + entry + entry);
  failed('sudo findmnt --verify');
  edit(file, original + entry);
  assert.match(run("sudo findmnt --verify --quiet && sudo systemctl daemon-reload && grep '^/swapfile ' /etc/fstab"), /swapfile/);
  assert.equal(finished(), true);
  edit(file, original);
  assert.equal(finished(), false);
  assert.match(run('free -h'), /2.0Gi/);
  assert.equal(session('how-to/swap').run('swapon --show'), '');
});

test('APT validates the edited files, dry run and timer separately', () => {
  const { run, failed, edit, finished } = session('security/updates');
  const path = '/etc/apt/apt.conf.d/20auto-upgrades';
  const policy = '/etc/apt/apt.conf.d/50unattended-upgrades';
  const daily = run('cat ' + path).replaceAll('"0"', '"1"') + 'APT::Periodic::AutocleanInterval "7";';
  edit(path, daily.slice(0, -1));
  failed('apt-config dump');
  assert.match(run('cat ' + path), /"7"$/);
  edit(path, daily);
  assert.match(run('apt-config dump | grep Periodic'), /Unattended-Upgrade "1";/);
  failed("apt-config dump | grep 'Missing' && systemctl status apt-daily-upgrade.timer");
  failed('sudo unattended-upgrade --dry-run --debug');
  edit(policy, run('cat ' + policy).replace('// ', ''));
  assert.match(run('sudo unattended-upgrades --dry-run --debug'), /jammy-security/);
  assert.equal(finished(), false);
  assert.match(run('systemctl status apt-daily-upgrade.timer'), /active \(waiting\)/);
  assert.equal(finished(), true);
  edit(path, daily.replace('"7"', '"2"'));
  assert.equal(finished(), false);
});

const management = 'from 203.0.113.10 to any port ';
test('UFW guards management access and reports the current rule set', () => {
  const { run, failed, finished } = session('security/firewall');
  assert.match(run('sudo ufw status'), /inactive/);
  failed('sudo ufw allow 22/tcp');
  run('sudo ufw default deny incoming');
  failed('sudo ufw enable');
  run('sudo ufw allow ' + management + "22 proto tcp comment 'Yonetim SSH'");
  run("sudo ufw allow 443/tcp comment 'HTTPS'");
  run('sudo ufw enable');
  failed('sudo ufw delete 1');
  assert.match(run('sudo ufw status numbered'), /\[ 2\] 443\/tcp/);
  run('sudo ufw allow 80/tcp');
  assert.equal(finished(), false);
  assert.match(run('sudo ufw status verbose'), /deny \(incoming\)/);
  assert.equal(finished(), true);
  run('sudo ufw delete 2');
  assert.equal(finished(), false);
  assert.doesNotMatch(run('sudo ufw status'), /443/);
});

test('SSH validates the saved version, listener and independent connection before cleanup', () => {
  const { run, failed, edit, finished } = session('security/ssh');
  const path = '/etc/ssh/sshd_config';
  const current = run('cat ' + path);
  const next = current.replace('Port 22', 'Port 2222');
  const reload = 'sudo systemctl reload ssh.service';
  const remove = 'sudo ufw delete allow ' + management + '22 proto tcp';
  failed(remove);
  run('sudo sshd -t');
  edit(path, next);
  failed(reload);
  failed('sudo sshd -t && ' + reload);
  run('sudo ufw allow ' + management + '2222 proto tcp');
  edit(path, next.replace('Port', 'Porrt'));
  failed('sudo sshd -t && ' + reload);
  assert.match(run('sudo ss -lntp | grep sshd'), /:22 /);
  edit(path, next);
  run('sudo sshd -t && ' + reload);
  assert.match(run('sudo ss -lntp | grep 2222'), /:2222 /);
  failed('ssh -v -p 2222 localhost');
  failed(remove);
  run('ssh -p 2222 ops@web-01');
  edit(path, current);
  failed(remove);
  edit(path, next);
  run(remove);
  assert.equal(finished(), true);
  assert.doesNotMatch(run('sudo ufw status numbered'), /\] 22\/tcp/);
});

test('Nginx syntax, loaded upstream and HTTP responses are independent', () => {
  const { run, failed, edit, finished } = session('how-to/reverse-proxy');
  const path = '/etc/nginx/snippets/portal.conf';
  const request = 'curl -I https://portal.example.com/healthz';
  const reload = 'sudo systemctl reload nginx';
  const original = run('cat ' + path);
  const corrected = original.replace(':3000', ':3001');
  assert.match(run(request), /502/);
  failed('curl -fsSI https://portal.example.com/healthz');
  assert.match(run('sudo tail -n 50 /var/log/nginx/error.log'), /127\.0\.0\.1:3000/);
  assert.match(run('sudo ss -lntp | grep portal'), /127\.0\.0\.1:3001/);
  failed('curl -I http://127.0.0.1:3000/healthz');
  assert.match(run('curl -fsSI http://127.0.0.1:3001/healthz'), /200/);
  run('sudo nginx -t && ' + reload);
  assert.match(run(request), /502/);
  edit(path, corrected.replace(';', ''));
  failed('sudo nginx -t && ' + reload);
  edit(path, original + corrected);
  failed('sudo nginx -t');
  edit(path, corrected.replace('127.0.0.1', 'example.org'));
  failed('sudo nginx -t');
  edit(path, corrected);
  failed(reload);
  assert.match(run('sudo nginx -t'), /test is successful/);
  assert.match(run(request), /502/);
  run(reload);
  assert.equal(finished(), false);
  assert.match(run(request), /200/);
  assert.equal(finished(), true);
  edit(path, original);
  assert.equal(finished(), false);
  failed(reload);
  assert.match(run(request), /200/);
  run('sudo nginx -t && ' + reload);
  assert.match(run(request), /502/);
});

test('systemd checks the saved unit, loaded policy, enablement, process and logs', () => {
  const { run, failed, edit, finished } = session('how-to/systemd-service');
  const path = '/etc/systemd/system/app.service';
  const verify = 'systemd-analyze verify ' + path;
  const reload = 'sudo systemctl daemon-reload';
  const start = 'sudo systemctl enable --now app';
  const status = 'systemctl status app --no-pager';
  const show = 'systemctl show -p MainPID -p Restart -p NRestarts app';
  const journal = 'journalctl -u app -n 20 --no-pager';
  const next = run('cat ' + path).replace('Restart=no', 'Restart=on-failure\nRestartSec=5s\nNoNewPrivileges=yes');
  failed(status);
  failed('systemctl is-enabled app');
  assert.match(run(journal), /No entries/);
  failed(verify + ' && ' + reload);
  for (const bad of ['User=deployer', 'RestartSec=5s', 'NoNewPrivileges=yes', '[Install]']) {
    edit(path, next.replace(bad, bad + 'x'));
    failed(verify);
  }
  edit(path, next.replace('RestartSec=5s', 'RestartSec=5\nRestartSec=5s'));
  failed(verify);
  edit(path, next);
  failed(reload);
  failed(start);
  run(verify);
  assert.match(run(show), /Restart=no/);
  edit(path, next.replace('5s', '5'));
  failed(reload);
  run('sudo ' + verify + ' && ' + reload);
  assert.match(run(show), /MainPID=0\nRestart=on-failure/);
  run('sudo systemctl enable app');
  assert.equal(run('systemctl is-enabled app'), 'enabled');
  failed('systemctl is-active app');
  run('sudo systemctl start app');
  assert.equal(run('systemctl is-active app.service'), 'active');
  assert.match(run(status), /active \(running\)/);
  assert.equal(finished(), false);
  assert.match(run(journal), /Ready on 127\.0\.0\.1/);
  assert.equal(finished(), true);
  run('sudo systemctl disable --now app');
  assert.equal(finished(), false);
  assert.match(run(journal), /Started App Service[\s\S]+Stopped App Service/);
  run(start);
  assert.equal(finished(), false);
  run(status + ' && ' + journal);
  assert.equal(finished(), true);
});
