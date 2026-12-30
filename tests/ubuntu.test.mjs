import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guideCommands, ubuntu } from '../src/playground/ubuntu.ts';

function session(guide) {
  const machine = ubuntu(guide);
  const run = command => {
    assert.ok(machine.supports(command), command);
    const result = machine.run(command);
    assert.ok(!result.error, command + ' · ' + result.text);
    return result.text;
  };
  const fails = command => assert.equal(machine.run(command).error, true, command);
  return { machine, run, fails };
}

test('inline commands share swap and fstab changes only within one page', () => {
  const { run, fails } = session('how-to/swap');
  const add = "echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab";
  const verify = 'sudo findmnt --verify --quiet && sudo systemctl daemon-reload';
  assert.match(run('free -h'), /Swap:\s+0B/);
  fails('sudo swapon /swapfile');
  run('sudo fallocate -l 2G /swapfile');
  fails('sudo mkswap /swapfile');
  run('sudo chmod 600 /swapfile');
  assert.match(run('sudo mkswap /swapfile'), /2 GiB/);
  run('sudo swapon /swapfile');
  assert.match(run('free -h'), /Swap:\s+2.0Gi/);
  assert.match(run('swapon --show'), /swapfile/);
  assert.equal(run(add), '/swapfile none swap sw 0 0');
  assert.equal(run(verify), '');
  assert.equal(run("grep '^/swapfile ' /etc/fstab"), '/swapfile none swap sw 0 0');
  run(add);
  fails(verify);
  run('sudo sysctl vm.swappiness=10');
  assert.equal(run('sysctl vm.swappiness'), 'vm.swappiness = 10');
  assert.match(session('how-to/swap').run('free -h'), /Swap:\s+0B/);
  fails('sudo rm /swapfile');
  run('sudo swapoff /swapfile && sudo rm /swapfile');
  assert.equal(run('swapon --show'), '');
  fails('ls -lh /swapfile');
});

test('inline commands reject unknown chains before changing state and stop at errors', () => {
  const { machine, run, fails } = session('how-to/nginx');
  const bad = 'sudo systemctl stop nginx && unsupported';
  assert.equal(machine.supports(bad), false);
  fails(bad);
  fails('whoami; true');
  fails('$(whoami)');
  fails('constructor');
  fails('sudo systemctl reload nginx && sudo systemctl stop nginx');
  assert.equal(run('systemctl is-active nginx'), 'active');
  assert.match(run('sudo nginx -t && sudo systemctl reload nginx'), /syntax is ok/);
  run('sudo systemctl stop nginx');
  fails('systemctl is-active nginx');
  assert.doesNotMatch(run('sudo ss -lntp'), /nginx/);
  run('sudo systemctl start nginx');
  assert.match(run('sudo ss -lntp'), /nginx/);
  assert.equal(machine.run('clear').clear, true);
});

test('inline SSH uses the edited file and protects the previous port', () => {
  const { machine, run, fails } = session('security/ssh');
  const path = '/etc/ssh/sshd_config';
  const remove = 'sudo ufw delete allow from 203.0.113.10 to any port 22 proto tcp';
  run('sudo ufw allow from 203.0.113.10 to any port 2222 proto tcp');
  assert.equal(machine.run('sudo nano ' + path).edit, path);
  machine.files.set(path, machine.files.get(path).replace('Port 22', 'Port 2222'));
  fails('sudo systemctl reload ssh.service');
  run('sudo sshd -t && sudo systemctl reload ssh.service');
  assert.match(run('sudo ss -lntp | grep 2222'), /:2222/);
  fails(remove);
  assert.match(run('ssh -p 2222 kullanici@sunucu-ip'), /Authenticated/);
  run(remove);
});

test('UFW comments and defaults are reflected in the next block', () => {
  const { run, fails } = session('security/firewall');
  fails('sudo ufw enable');
  run("sudo ufw allow from 203.0.113.10 to any port 22 proto tcp comment 'Yonetim SSH'");
  run("sudo ufw allow 443/tcp comment 'HTTPS'");
  run('sudo ufw default deny incoming');
  run('sudo ufw enable');
  assert.match(run('sudo ufw status verbose'), /443\/tcp/);
});

test('accounts, hostname, time and packages retain state across inline commands', () => {
  const { machine, run, fails } = session('how-to/base-os');
  fails('id deployer');
  run('adduser deployer && usermod -aG sudo deployer');
  assert.match(run('id deployer'), /27\(sudo\)/);
  run('mkdir -p /home/deployer/.ssh');
  run('cp /root/.ssh/authorized_keys /home/deployer/.ssh/');
  run('chown -R deployer:deployer /home/deployer/.ssh');
  run('chmod 700 /home/deployer/.ssh && chmod 600 /home/deployer/.ssh/authorized_keys');
  assert.match(run('sudo ls -ld /home/deployer/.ssh /home/deployer/.ssh/authorized_keys'), /-rw------- 1 deployer/);
  run('sudo hostnamectl set-hostname prod-api-01');
  assert.equal(run('hostnamectl --static'), machine.host());
  run('sudo timedatectl set-timezone UTC && sudo timedatectl set-ntp true');
  assert.equal(run('timedatectl show --property=NTPSynchronized --value'), 'yes');
  assert.match(run('sudo apt install -y tree'), /1 newly installed/);
  assert.match(run('sudo apt install -y tree'), /0 newly installed/);
  assert.equal(run('command -v tree'), '/usr/bin/tree');
});

test('inline file settings are data, not executable shell input', () => {
  const { run, machine, fails } = session('how-to/shell-config');
  const { edit } = machine.run('nano ~/.bashrc');
  assert.equal(edit, '/home/ops/.bashrc');
  machine.files.set(edit, "alias diskinfo='df -h'\nexport PATH=$PATH:/opt/myapp/bin");
  fails('diskinfo');
  run('source ~/.bashrc');
  assert.match(run('diskinfo'), /Filesystem/);
  assert.match(run('echo $PATH'), /:\/opt\/myapp\/bin$/);
  machine.files.set(edit, 'alias diskinfo="whoami"\n$(hostname)');
  fails('source ~/.bashrc');
  assert.match(run('diskinfo'), /Filesystem/);
});

test('container list, Docker data directory and permissions follow actions', () => {
  const { run } = session('how-to/docker-compose');
  run('docker compose down');
  assert.doesNotMatch(run('docker compose ps'), /orders-/);
  run('docker compose up -d');
  assert.match(run('docker compose ps'), /orders-db/);
  assert.equal(run('docker inspect -f \'{{json .HostConfig.PortBindings}}\' "$(docker compose ps -q db)"'), '{}');
  const docker = session('how-to/docker');
  const path = '/etc/docker/daemon.json';
  docker.machine.files.set(path, '{');
  docker.fails('sudo systemctl restart docker');
  docker.machine.files.set(path, '{"data-root":"/mnt/blockvolume/docker-data","log-driver":"json-file"}');
  assert.match(docker.run('docker info | grep "Docker Root Dir"'), /var\/lib/);
  docker.run('sudo dockerd --validate --config-file=/etc/docker/daemon.json && sudo systemctl restart docker');
  assert.match(docker.run('docker info | grep "Docker Root Dir"'), /mnt\/blockvolume/);
  const file = session('how-to/file-permissions');
  file.run('chmod 600 secret.key');
  assert.match(file.run('ls -l secret.key'), /^-rw-------/);
});

test('guide index excludes answers, unrelated samples and conflicting readings', () => {
  const guide = 'runbooks/cpu-spike';
  const examples = [
    { relatedGuide: [guide], steps: [
      { acceptedCommands: ['probe', 'other'], expectedOutput: 'a', outputByCommand: { probe: 'b' } },
      { acceptedCommands: ['other'], expectedOutput: 'c' },
      { type: 'answer', acceptedCommands: ['answer'] },
      { type: 'config' },
    ] },
    { relatedGuide: ['how-to/swap'], steps: [{ acceptedCommands: ['wrong'], expectedOutput: 'x' }] },
  ];
  const index = guideCommands(guide, 'uptime  # load\nprobe\nother\nwrong\nanswer', examples);
  assert.deepEqual(index, { commands: ['uptime', 'probe'], examples: { probe: 'b' } });
  const machine = ubuntu(guide, index.examples, index.commands);
  assert.match(machine.run('uptime').text, /7.62/);
  assert.match(machine.run('help').text, /^probe$/m);
  assert.equal(machine.run('probe').text, 'b');
  assert.equal(machine.run('sudo systemctl daemon-reload').text, '');
});

test('runbook examples substitute host values and retain a failed service until repaired', () => {
  const { machine, run, fails } = session('runbooks/service-down');
  const status = 'systemctl status <service> --no-pager';
  const health = 'curl -fsS http://127.0.0.1:<port>/healthz';
  assert.equal(machine.expand(status), 'systemctl status orders --no-pager');
  assert.match(machine.run(status).text, /203\/EXEC/);
  fails(health);
  const file = '/etc/systemd/system/orders.service.d/50-local.conf';
  assert.equal(machine.run('sudo nano ' + file).edit, file);
  machine.files.set(file, '[Service]\nExecStart=\nExecStart=/opt/orders/current/start.sh\n');
  fails('systemctl restart <service>');
  run('sudo systemctl daemon-reload');
  run('systemctl restart <service>');
  assert.match(run(status), /active \(running\)/);
  assert.equal(run(health), 'ok');
  const cpu = session('runbooks/cpu-spike');
  assert.match(cpu.run('uptime'), /7.62/);
  cpu.run('systemctl stop <batch-job>');
  assert.doesNotMatch(cpu.run('uptime'), /7.62/);
  assert.doesNotMatch(cpu.run('pidstat -u 1 5'), /export-worker/);
});

test('continued validation commands form one entry and never run a partial pipeline', () => {
  const command = `sudo jq -se 'length == 1 and (.[0] | type == "object")' /etc/docker/daemon.json > /dev/null &&\n  sudo dockerd --validate --config-file=/etc/docker/daemon.json`;
  const { commands } = guideCommands('how-to/docker', command, []);
  assert.deepEqual(commands, [command.replace('\n  ', ' ')]);
  assert.equal(session('how-to/docker').run(commands[0]), 'configuration OK');
});
