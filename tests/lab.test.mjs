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
    failed('nano ../etc/passwd');
    failed('nano /etc/fstab');
    failed('echo $(whoami)');
    failed('sudo ufw enable; echo hello');
  }
});

test('hints preserve prose and match full commands without changing the session', () => {
  for (const guide of Object.keys(labs)) {
    const lab = createLab(guide);
    const goals = lab.goals();
    for (const { hint } of goals) assert.equal(lab.hintParts(hint).join(''), hint, guide);
    for (const command of lab.commands) {
      const text = 'Önce ' + command + ' ile kontrol et.';
      assert.deepEqual(lab.hintParts(text), ['Önce ', command, ' ile kontrol et.'], guide);
    }
    assert.deepEqual(lab.goals(), goals);
  }
});

test('hints distinguish alternatives, literal paths and checked reloads', () => {
  const swap = createLab('how-to/swap');
  const buttons = (lab, text) => lab.hintParts(text).filter(part => lab.commands.includes(part));
  assert.deepEqual(buttons(swap, swap.goals()[0].hint), ['free -h', 'sudo fallocate -l 2G /swapfile']);
  assert.deepEqual(buttons(swap, 'xfree -h / sudo nano /etc/fstab.bak'), []);
  for (const [slug, command] of [
    ['security/ssh', 'sudo sshd -t && sudo systemctl reload ssh.service'],
    ['runbooks/cert-expired', 'sudo nginx -t && sudo systemctl reload nginx'],
  ]) {
    const lab = createLab(slug);
    const goal = lab.goals().find(g => g.hint.includes(command));
    assert.deepEqual(buttons(lab, goal.hint), [command]);
  }
});

test('Compose accepts handwritten YAML and only deploys the checked private network', () => {
  const { run, failed, edit, finished } = session('how-to/docker-compose');
  const path = '/home/ops/compose.override.yaml';
  const check = 'docker compose config --quiet';
  const up = 'docker compose up -d --wait';
  const dns = 'docker compose exec backend getent hosts db';
  const ports = `docker inspect -f '{{json .HostConfig.PortBindings}}' "$(docker compose ps -q db)"`;
  const valid = `services:
  db:
    networks:
      - backend_net
  backend:
    networks: [backend_net, frontend_net]
    depends_on:
      db: {condition: service_healthy}
networks:
  backend_net: {internal: true}
`;
  failed(check);
  failed(dns);
  failed(ports);
  for (const invalid of [
    'services: [', 'null', 'services: &list [*list]', valid + 'services: {}',
    valid.replace('internal: true', 'internal: "false"'),
    valid.replace('- backend_net', '- frontend_net'),
    valid.replace('db:\n', 'db:\n    ports: []\n'),
    valid.replace('service_healthy', 'service_started'),
    valid.replace('frontend_net', 'other'),
  ]) {
    edit(path, invalid);
    failed(check + ' && ' + up);
    failed(up);
  }
  edit(path, valid);
  assert.equal(createLab('how-to/docker-compose').run('nano compose.override.yaml').edit, path);
  assert.equal(run('cat compose.override.yaml'), valid);
  run(check);
  edit(path, valid + '# edited');
  failed(up);
  run(check + ' && ' + up);
  assert.match(run('docker compose ps'), /healthy/);
  assert.match(run(dns), /172\.21\.0\.2/);
  assert.equal(finished(), false);
  assert.equal(run(ports), '{}');
  assert.equal(finished(), true);
  edit(path, '');
  failed(check);
  assert.equal(finished(), false);
  assert.match(run(dns), /172\.21\.0\.2/);
});

test('Fail2Ban uses the active jail until verified SSH settings are loaded', () => {
  const { run, failed, edit, finished } = session('security/fail2ban');
  const path = '/etc/fail2ban/jail.d/sshd.local';
  const testJail = 'sudo fail2ban-client -t';
  const reload = 'sudo fail2ban-client reload';
  const limit = 'sudo fail2ban-client get sshd maxretry';
  const firewall = 'sudo iptables -S | grep f2b-sshd';
  const next = run('cat ' + path).replace('port = 22', 'port = 2222').replace('maxretry = 8', 'maxretry = 5');
  for (const invalid of [next + 'port=2222', next.replace('true', 'false'), next.replace('1h', '10m'), next.replace('[sshd]', '[web]')]) {
    edit(path, invalid);
    failed(testJail + ' && ' + reload);
  }
  edit(path, next);
  run(testJail);
  assert.equal(run(limit), '8');
  assert.match(run(firewall), /--dports 22 /);
  edit(path, next.replace('10m', '600'));
  failed(reload);
  run(testJail + ' && ' + reload);
  assert.match(run('sudo fail2ban-client status sshd'), /198\.51\.100\.23/);
  assert.equal(run(limit), '5');
  assert.equal(finished(), false);
  assert.match(run(firewall), /--dports 2222 /);
  assert.equal(finished(), true);
});

test('cron requires a system user, a newline and both trigger and result checks', () => {
  const { run, failed, edit, finished } = session('how-to/cron');
  const path = '/etc/cron.d/app-backup';
  const entry = '0 3 * * * root /bin/bash /root/scripts/backup-db.sh >> /var/log/backup.log 2>&1\n';
  const wait = 'sleep 120';
  const journal = 'sudo journalctl -u cron -n 1 --no-pager';
  const log = 'sudo tail -n 2 /var/log/backup.log';
  for (const invalid of [entry.trim(), entry + entry, entry.replace('root ', ''), entry.replace('0 3', '3 0'), entry.replace('>>', '>')]) {
    edit(path, invalid);
    failed(wait);
  }
  assert.match(run('date -u'), /02:59/);
  assert.equal(run(log), '');
  edit(path, '# daily\n' + entry);
  run(wait);
  assert.match(run('date -u'), /03:01/);
  assert.match(run(journal), /03:00:01.*root/);
  assert.equal(finished(), false);
  assert.match(run(log), /backup complete/);
  assert.equal(finished(), true);
  edit(path, entry.replace('root ', 'ops '));
  assert.equal(finished(), false);
});

test('Restic requires new snapshot checks, a separate empty target and a file comparison', () => {
  const { run, failed, finished } = session('how-to/backups');
  const restore = 'restic restore 8ab3c214 --target /srv/restore-test';
  const compare = 'cmp /var/backups/db/orders.dump /srv/restore-test/var/backups/db/orders.dump && echo OK';
  failed('restic prune');
  failed(compare);
  run('restic check --read-data');
  assert.match(run('restic backup /var/backups/db --tag prod-daily'), /8ab3c214/);
  assert.match(run('restic snapshots --latest 5'), /8ab3c214/);
  run('restic check');
  failed(restore);
  run('restic check --read-data');
  failed('restic restore 8ab3c214 --target /');
  run(restore);
  failed(restore);
  assert.equal(finished(), false);
  assert.equal(run(compare), 'OK');
  assert.equal(finished(), true);
});

test('PostgreSQL reads checked settings on reload and verifies a new connection', () => {
  const { run, failed, edit, finished } = session('recipes/postgres');
  const path = '/etc/postgresql/16/main/conf.d/90-memory.conf';
  const sql = 'sudo -u postgres psql -XAtc ';
  const check = sql + "'SELECT sourcefile, sourceline, error FROM pg_file_settings WHERE error IS NOT NULL;'";
  const show = sql + "'SHOW work_mem; SHOW log_lock_waits;'";
  const reload = sql + "'SELECT pg_reload_conf();'";
  const next = 'work_mem = 4MB\nlog_lock_waits = on\n';
  run(check);
  edit(path, next + 'work_mem=256MB\n');
  failed(check + ' && ' + reload);
  edit(path, next);
  failed(reload);
  failed(check.replace('sudo -u postgres ', ''));
  run(check);
  assert.equal(run(show), '64MB\noff');
  assert.equal(run(reload), 't');
  assert.equal(run(show), '4MB\non');
  assert.equal(finished(), false);
  assert.equal(run(sql + "'SELECT 1;'"), '1');
  assert.equal(finished(), true);
  edit(path, 'invalid');
  failed(reload);
  assert.equal(run(show), '4MB\non');
  assert.equal(finished(), false);
});

test('Redis keeps cache limits, persistence and final verification separate', () => {
  const { run, failed, finished } = session('recipes/redis');
  const save = 'redis-cli CONFIG REWRITE';
  assert.equal(run('redis-cli PING'), 'PONG');
  assert.match(run('redis-cli INFO memory'), /maxmemory:0/);
  failed('redis-cli FLUSHALL');
  failed('redis-cli CONFIG SET maxmemory 1mb');
  run('redis-cli CONFIG SET maxmemory 256mb');
  failed(save);
  run('redis-cli CONFIG SET maxmemory-policy allkeys-lru');
  run('redis-cli INFO persistence');
  assert.equal(run(save), 'OK');
  assert.match(run('redis-cli CONFIG GET maxmemory maxmemory-policy'), /268435456\nmaxmemory-policy\nallkeys-lru/);
  assert.equal(finished(), false);
  assert.match(run('redis-cli INFO persistence'), /aof_last_write_status:ok/);
  assert.equal(finished(), true);
});

test('DNS distinguishes recursive cache, authoritative answer and a targeted HTTPS probe', () => {
  const { run, failed, finished } = session('runbooks/dns-issues');
  const url = 'https://api.example.com/healthz';
  const local = 'getent hosts api.example.com';
  const dns = 'dig @192.0.2.53 api.example.com A +noall +answer';
  assert.match(run(dns), /180.*192\.0\.2\.30/);
  run('sudo resolvectl flush-caches');
  assert.match(run(local), /192\.0\.2\.30/);
  assert.match(run('dig @192.0.2.54 api.example.com A +norecurse +noall +answer'), /192\.0\.2\.45/);
  failed('sleep 180');
  run('curl -fsS --resolve api.example.com:443:192.0.2.45 ' + url);
  failed('curl -fsS ' + url);
  run('sleep 180');
  assert.match(run(local), /192\.0\.2\.45/);
  assert.equal(finished(), false);
  assert.match(run('curl -fsS ' + url), /edge-02/);
  assert.equal(finished(), true);
});

test('TLS requires the complete served chain and a fresh nginx test before reload', () => {
  const { run, failed, edit, finished } = session('runbooks/cert-expired');
  const path = '/etc/nginx/snippets/shop-tls.conf';
  const next = run('cat ' + path).replace('cert.pem', 'fullchain.pem');
  const ssl = 'openssl s_client -connect shop.example.com:443 -servername shop.example.com </dev/null 2>/dev/null | ';
  const chain = ssl + "grep -E 's:|i:|Verify return code'";
  const curl = 'curl -I https://shop.example.com';
  const reload = 'sudo systemctl reload nginx';
  assert.match(run(ssl + 'openssl x509 -noout -dates'), /notAfter=Aug/);
  assert.match(run(chain), /code: 21/);
  failed(curl);
  failed('curl -kI https://shop.example.com');
  failed('sudo nginx -t && ' + reload);
  edit(path, next.replace('privkey', 'other'));
  failed('sudo nginx -t');
  edit(path, next);
  failed(reload);
  run('sudo nginx -t');
  failed(curl);
  run(reload);
  assert.match(run(chain), /code: 0/);
  assert.equal(finished(), false);
  assert.match(run(curl), /200/);
  assert.equal(finished(), true);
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

test('permissions keep the script root-owned and separate file mode from process state', () => {
  const { run, failed, finished } = session('how-to/file-permissions');
  const file = '/opt/app/start.sh';
  const start = 'sudo systemctl start app';
  const ready = 'curl -fsS http://127.0.0.1:4000/readyz';
  assert.match(run('journalctl -u app -n 20 --no-pager'), /Permission denied/);
  assert.match(run('namei -l ' + file), /-rw-r----- root root start.sh/);
  failed('sudo chmod 777 ' + file);
  failed('sudo chown app:app ' + file);
  failed('chmod 750 ' + file);
  run('sudo chmod u+x ' + file);
  assert.match(run('ls -l ' + file), /^-rwxr-----/);
  failed(start);
  run('sudo chmod g+x ' + file);
  failed(start);
  run('sudo chown root:app ' + file);
  assert.equal(run("stat -c '%U:%G %a' " + file), 'root:app 750');
  failed(ready);
  assert.equal(run(start + ' && systemctl is-active app'), 'active');
  assert.equal(finished(), false);
  assert.equal(JSON.parse(run(ready)).ready, true);
  assert.equal(finished(), true);
  run('sudo chmod 0640 ' + file);
  assert.equal(finished(), false);
  assert.equal(run('systemctl is-active app'), 'active');
  run('sudo chmod 0750 ' + file);
  assert.equal(finished(), true);
});

test('Docker validates JSON, checks the saved settings and applies log limits to replacements only', () => {
  const { run, failed, edit, finished } = session('how-to/docker');
  const path = '/etc/docker/daemon.json';
  const jq = `sudo jq -se 'length == 1 and (.[0] | type == "object")' ${path} > /dev/null`;
  const validate = 'sudo dockerd --validate --config-file=' + path;
  const restart = 'sudo systemctl restart docker';
  const inspect = "docker inspect -f '{{json .HostConfig.LogConfig}}' orders-api-1";
  const recreate = 'docker compose up -d --no-deps --force-recreate api';
  const original = JSON.parse(run('cat ' + path));
  const options = { 'max-size': '10m', 'max-file': '3' };
  const body = JSON.stringify({ ...original, 'log-opts': options });
  for (const invalid of ['', '{', '[]', 'null', '{} {}']) {
    edit(path, invalid);
    failed(jq);
    failed(validate);
  }
  for (const invalid of [body.replace('"3"', '3'), body.replace('10m', '0m'), body.replace('"icc":false', '"icc":true')]) {
    edit(path, invalid);
    run(jq);
    failed(validate);
  }
  edit(path, body.replace('10m', '5m'));
  run(validate);
  failed(restart);
  edit(path, body);
  failed(restart);
  assert.equal(run(jq + ' && ' + validate + ' && echo OK'), 'configuration OK\nOK');
  run('sudo systemctl daemon-reload');
  failed(recreate);
  run(restart);
  assert.equal(run('systemctl is-active docker'), 'active');
  assert.deepEqual(JSON.parse(run(inspect)).Config, {});
  run('docker compose restart api');
  assert.deepEqual(JSON.parse(run(inspect)).Config, {});
  failed(recreate);
  run('docker compose config --quiet');
  failed('docker compose up -d --force-recreate');
  run(recreate);
  assert.deepEqual(JSON.parse(run(inspect)), { Type: 'json-file', Config: options });
  assert.equal(finished(), false);
  assert.match(run('docker compose ps api'), /healthy/);
  assert.equal(finished(), true);
  edit(path, '{');
  failed(validate + ' && ' + restart);
  assert.equal(finished(), false);
  assert.deepEqual(JSON.parse(run(inspect)).Config, options);
  assert.deepEqual(JSON.parse(session('how-to/docker').run(inspect)).Config, {});
});

test('disk recovery frees an unlinked log and requires a new measurement and a fresh write', () => {
  const { run, failed, finished } = session('runbooks/disk-full');
  const df = 'df -h /var/log';
  const du = 'sudo du -xsh /var/log';
  const fd = 'sudo readlink /proc/2431/fd/7';
  const tail = 'sudo tail -n 1 /var/log/shipper/events.log';
  const reload = 'sudo systemctl reload shipper.service';
  assert.match(run(df), /30G.*97%/);
  assert.match(run('df -i /var/log'), /6%/);
  assert.match(run(du), /6\.0G/);
  failed('sudo rm /var/log/shipper/events.log');
  failed('sudo docker system prune');
  failed(reload);
  assert.match(run('sudo lsof +L1'), /shipper 2431.*25769803776.*deleted/);
  assert.match(run(fd), /deleted/);
  assert.equal(run(tail), '');
  assert.equal(run('systemctl show shipper.service -p CanReload --value'), 'yes');
  run(reload);
  failed('sudo lsof +L1 | grep /var/log/');
  assert.equal(run(fd), '/var/log/shipper/events.log');
  assert.match(run(du), /6\.0G/);
  assert.match(run(df), /6\.0G.*20%/);
  assert.equal(finished(), false);
  assert.match(run(tail), /written/);
  assert.equal(finished(), true);
  assert.match(session('runbooks/disk-full').run(df), /97%/);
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

test('clock checks distinguish enabling NTP from a completed sync', () => {
  const { run, failed, finished } = session('how-to/base-os');
  failed('sudo timedatectl set-timezone UTC');
  run('hostnamectl --static');
  run('sudo timedatectl set-timezone UTC && sudo timedatectl set-ntp true');
  assert.match(run('timedatectl status'), /synchronized: no/);
  run('sleep 30');
  assert.equal(finished(), false);
  assert.equal(run('timedatectl show -p NTPSynchronized --value'), 'yes');
  assert.ok(finished());
});

test('shell aliases take effect only after validating and sourcing the saved file', () => {
  const { run, failed, edit, finished } = session('how-to/shell-config');
  const path = '/home/ops/.bashrc';
  const source = 'source ~/.bashrc';
  const check = 'bash -n ~/.bashrc';
  const valid = run('cat .bashrc') + "alias diskinfo='df -h'\n";
  failed('diskinfo');
  edit(path, valid + 'other-command');
  failed(check);
  edit(path, valid);
  run(check);
  edit(path, valid + '\n');
  failed(source);
  run(check + ' && ' + source);
  assert.match(run('type diskinfo'), /df -h/);
  run('df -h');
  assert.equal(finished(), false);
  assert.match(run('diskinfo'), /Filesystem/);
  assert.ok(finished());
  edit(path, '');
  assert.equal(finished(), false);
  assert.match(run('diskinfo'), /Filesystem/);
});

test('only a reviewed APT plan installs tree and the binary and package must both be verified', () => {
  const { run, failed, finished } = session('how-to/package-management');
  const install = 'sudo apt-get install tree';
  failed('command -v tree');
  failed(install);
  run('sudo apt-get update && apt-cache policy tree');
  failed(install);
  run('sudo apt-get -s install tree');
  failed('dpkg -s tree');
  failed('apt-get install tree');
  run(install);
  assert.equal(run('command -v tree'), '/usr/bin/tree');
  assert.equal(finished(), false);
  assert.match(run('dpkg -s tree'), /install ok installed/);
  assert.ok(finished());
});

test('publisher keeps a private group and a non-interactive shell', () => {
  const { run, failed, finished } = session('how-to/user-management');
  const create = 'sudo useradd -r -U -M -s /usr/sbin/nologin publisher';
  const grant = 'sudo usermod -aG releases publisher';
  failed(grant);
  failed(create.replace('nologin', 'bash'));
  run(create);
  failed(create);
  failed(grant);
  run('getent group releases');
  failed('sudo usermod -G releases publisher');
  assert.equal(run('id -nG publisher'), 'publisher');
  run(grant);
  assert.match(run('getent passwd publisher'), /nologin$/);
  assert.equal(finished(), false);
  assert.equal(run('id -nG publisher'), 'publisher releases');
  assert.ok(finished());
});

test('LVM growth preserves the reserve and cannot be applied twice', () => {
  const { run, failed, finished } = session('how-to/storage-lvm');
  const grow = 'sudo lvextend -L +16G -r /dev/vg_data/lv_app';
  const vg = 'sudo vgs -o vg_size,vg_free vg_data';
  failed(grow);
  assert.match(run('df -hT /srv/app'), /49G/);
  run('sudo lvs -o lv_name,lv_size vg_data');
  assert.match(run(vg), /24.00g/);
  failed(grow.replace('16G', '24G'));
  failed(grow.replace('lv_app', 'lv_logs'));
  run(grow);
  failed(grow);
  assert.match(run('df -hT /srv/app'), /65G/);
  assert.equal(finished(), false);
  assert.match(run(vg), / 8\.00g/);
  assert.ok(finished());
});

test('logrotate debug leaves files alone and only a tested rule can rotate the app log', () => {
  const { run, failed, edit, finished } = session('how-to/logrotate');
  const path = '/etc/logrotate.d/app';
  const check = 'sudo logrotate -d ' + path;
  const rotate = 'sudo logrotate -v -f ' + path;
  const stat = "stat -c '%U %G %a' /var/log/app/app.log";
  const valid = run('cat ' + path).replace('rotate 2', 'rotate 14').replace('0644', '0640');
  run('systemctl show app.service -p CanReload --value');
  failed(check);
  edit(path, valid);
  run(check);
  assert.match(run(stat), /644/);
  edit(path, valid.replace('reload', 'stop'));
  failed(rotate);
  failed(check);
  edit(path, valid + '\n');
  run(check + ' && ' + rotate);
  failed(rotate);
  assert.match(run(stat), /640/);
  assert.equal(finished(), false);
  run('sudo readlink /proc/2410/fd/7');
  assert.ok(finished());
});

test('linking a site invalidates an earlier nginx test before reload', () => {
  const { run, failed, finished } = session('how-to/nginx');
  const link = 'sudo ln -s /etc/nginx/sites-available/status.conf /etc/nginx/sites-enabled/status.conf';
  const check = 'sudo nginx -t';
  const reload = 'sudo systemctl reload nginx';
  const https = 'curl -fsS https://status.example.com/healthz';
  run(check);
  failed(link);
  run('grep server_name /etc/nginx/sites-available/status.conf');
  run(link);
  failed(reload);
  failed(https);
  run(check + ' && ' + reload);
  assert.match(run('curl -I http://status.example.com/healthz'), /308/);
  assert.equal(finished(), false);
  assert.equal(run(https), 'ok');
  assert.ok(finished());
});

test('renewal uses staging and confirms a scheduled run without replacing the certificate', () => {
  const { run, failed, finished } = session('how-to/tls');
  const enable = 'sudo systemctl enable --now certbot.timer';
  const dry = 'sudo certbot renew --cert-name docs.example.com --dry-run';
  const before = run('sudo certbot certificates');
  failed('systemctl status certbot.timer');
  failed(enable);
  failed(dry);
  run('dig +short CAA docs.example.com');
  run('curl -fsS http://docs.example.com/.well-known/acme-challenge/probe');
  failed('sudo certbot renew');
  run(dry);
  run(enable);
  assert.equal(run('sudo certbot certificates'), before);
  assert.equal(finished(), false);
  assert.match(run('systemctl list-timers certbot.timer'), /certbot.service/);
  assert.ok(finished());
});

test('rollback requires compatibility checks, exact target and a second inspection', () => {
  const { run, failed, finished } = session('runbooks/deploy-rollback');
  const inspect = "docker inspect -f '{{.Config.Image}} {{.State.Health.Status}}' payments-api";
  const health = 'curl -fsS http://127.0.0.1:4300/readyz';
  const apply = 'IMAGE_TAG=v2.8.0 docker compose up -d --no-deps --wait api';
  failed(health);
  assert.match(run(inspect), /unhealthy/);
  run('IMAGE_TAG=v2.8.0 docker compose config --images');
  failed(apply);
  run('cat .last-good-release schema.txt');
  failed(apply.replace('--no-deps ', ''));
  run(apply);
  assert.match(run(health), /"ready":true/);
  assert.equal(finished(), false);
  assert.match(run(inspect), /v2\.8\.0 healthy/);
  assert.ok(finished());
});

test('SSH recovery confirms a new login from the management workstation', () => {
  const { run, failed, finished } = session('runbooks/ssh-lockout');
  const journal = 'sudo journalctl -u ssh.service -n 3 --no-pager';
  const fix = 'chmod 600 ~/.ssh/authorized_keys';
  const login = 'ssh -p 2222 ops@web-01';
  failed(login);
  failed(fix);
  run(journal);
  run('ls -ld ~/.ssh ~/.ssh/authorized_keys');
  run(fix);
  assert.equal(run("stat -c '%a' ~/.ssh/authorized_keys"), '600');
  assert.doesNotMatch(run(journal), /Accepted/);
  run(login);
  assert.equal(finished(), false);
  assert.match(run(journal), /Accepted publickey/);
  assert.ok(finished());
});
