import { readFileSync } from 'node:fs';
import { runnableLines } from '../src/playground/inline-lines.ts';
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

// Exercise the actual multiline repository declaration instead of seeding a working Docker.
function dockerSetup() {
  const shell = session('how-to/docker');
  const body = readFileSync(new URL('../docs/how-to/docker.md', import.meta.url), 'utf8');
  const commands = guideCommands('how-to/docker', body, []).commands;
  const install = commands.find(c => c.startsWith('sudo apt install -y docker-ce '));
  const source = commands.find(c => c.startsWith('echo "deb '));
  assert.ok(install && source);
  const configure = () => {
    for (const command of commands) {
      if (command === install) break;
      shell.run(command);
    }
  };
  return { ...shell, install, source, configure };
}

function installedDocker() {
  const docker = dockerSetup();
  docker.configure();
  docker.run('sudo apt update');
  docker.run(docker.install);
  return docker;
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
  const docker = installedDocker();
  const path = '/etc/docker/daemon.json';
  assert.match(docker.run('docker info | grep "Docker Root Dir"'), /var\/lib/);
  docker.machine.files.set(path, '{');
  docker.fails('sudo systemctl restart docker');
  docker.machine.files.set(path, '{"data-root":"/mnt/blockvolume/docker-data","log-driver":"json-file"}');
  docker.fails('docker info | grep "Docker Root Dir"');
  assert.match(docker.run('systemctl --failed'), /docker.service/);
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
  assert.equal(installedDocker().run(commands[0]), 'configuration OK');
});

test('directories, umask, metadata, editor and reads share one in-memory filesystem', () => {
  const { run, fails, machine } = session('how-to/file-permissions');
  assert.equal(run('umask -S'), 'u=rwx,g=rx,o=rx');
  run('umask 077 && mkdir -p project/logs && cd project');
  assert.equal(machine.prompt(), 'ops@web-01:~/project$');
  assert.equal(run('pwd'), '/home/ops/project');
  run('echo "ilk" > logs/file.txt && echo "ikinci" >> logs/file.txt');
  assert.equal(run('cat ./logs/file.txt'), 'ilk\nikinci');
  assert.equal(run("stat -c '%U:%G %a %n' logs logs/file.txt"), 'ops:ops 700 logs\nops:ops 600 logs/file.txt');
  run('chmod u=rwx,g=rx,o=r logs/file.txt');
  assert.match(run('ls -l logs/file.txt'), /^-rwxr-xr--/);
  run('cp logs/file.txt tmp && mv tmp copy && rm logs/file.txt');
  fails('cat logs/file.txt');
  assert.equal(run('wc -l copy'), '2 copy');
  fails('touch missing/path');
  fails('mkdir logs');
  const edit = machine.run('nano new.txt').edit;
  assert.equal(edit, '/home/ops/project/new.txt');
  fails('cat new.txt');
  assert.equal(machine.save(edit,'<b>veri</b>','nano new.txt'), undefined);
  assert.equal(run('cat new.txt'), '<b>veri</b>');
  run('cd ..');
  assert.equal(run('ls -d project'), 'project');
  assert.equal(session('how-to/file-permissions').machine.files.has(edit), false);
});

test('access checks honor traversal, file ownership, setgid and sticky directories', () => {
  const { run, fails } = session('how-to/file-permissions');
  fails('mkdir /etc/secret');
  fails('sudo echo "x" > /etc/secret');
  run('sudo mkdir /shared/project && sudo chown :developers /shared/project && sudo chmod 2775 /shared/project');
  fails('touch /shared/project/test');
  run('sudo usermod -aG developers ops');
  run('touch /shared/project/test');
  assert.equal(run('stat -c "%U %G" /shared/project/test'), 'ops developers');
  assert.match(run('ls -ld /shared/project'), /^drwxrwsr-x/);
  run('sudo chown -R www-data:www-data /shared/project');
  fails('chmod 600 /shared/project/test');
  run('sudo chmod 700 /shared/project');
  fails('cat /shared/project/test');
  run('sudo -u www-data cat /shared/project/test');
  run('sudo touch /tmp/root-file');
  fails('rm /tmp/root-file');
  run('sudo rm /tmp/root-file');
  fails('sudo chown absent:absent dosya.txt');
  fails('sudo systemctl start app');
  run('sudo chown root:app /opt/app/start.sh && sudo chmod 750 /opt/app/start.sh');
  run('sudo systemctl start app');
  assert.match(run('curl -fsS http://127.0.0.1:4000/readyz'), /true/);
});

test('accounts, login sessions, grants and service shells affect later commands', () => {
  const { run, fails, machine } = session('how-to/user-management');
  fails('usermod -aG sudo ada');
  run('adduser ada');
  fails('adduser ada');
  fails('usermod -aG sudo,missing ada');
  assert.doesNotMatch(run('id ada'), /sudo/);
  run('su - ada');
  assert.equal(machine.prompt(), 'ada@web-01:~$');
  assert.equal(run('echo $HOME'), '/home/ada');
  run('mkdir .ssh && touch .ssh/authorized_keys');
  fails('sudo whoami');
  fails('sudo apt update');
  fails('cat /root/.ssh/authorized_keys');
  run('exit && usermod -aG sudo ada && usermod -aG docker ada');
  assert.match(run('getent group docker'), /ops,ada/);
  assert.equal(run('id -nG ada'), 'ada sudo docker');
  run('su - ada');
  assert.equal(run('sudo whoami'), 'root');
  run('exit && passwd -l ada');
  assert.match(run('passwd -S ada'), /^ada L/);
  run('passwd -u ada && usermod -s /usr/sbin/nologin ada');
  fails('su - ada');
  assert.match(run('getent passwd ada'), /nologin/);
  run('deluser --remove-home ada');
  fails('getent passwd ada');
  fails('ls -ld /home/ada');
  assert.doesNotMatch(run('getent group sudo'), /ada/);
});

test('package transactions validate all targets before changing packages and units', () => {
  const { run, fails } = session('how-to/package-management');
  fails('command -v tree');
  assert.match(run('apt-get -s install tree'), /Inst tree/);
  fails('dpkg -s tree');
  fails('apt install tree unknown-pkg');
  fails('command -v tree');
  fails('tree');
  run('apt install tree');
  run('mkdir lab && touch lab/sample');
  assert.match(run('tree lab'), /sample/);
  assert.match(run('apt-cache policy tree'), /Installed: 2.1.1-2ubuntu3/);
  run('apt-mark hold tree');
  assert.equal(run('apt-mark showhold'), 'tree');
  fails('apt remove -y tree');
  run('apt-mark unhold tree && apt purge tree');
  fails('tree lab');
  fails('command -v tree');
  fails('systemctl start fail2ban');
  run('apt install fail2ban');
  run('systemctl disable fail2ban');
  assert.equal(run('systemctl is-active fail2ban'), 'active');
  fails('systemctl is-enabled fail2ban');
  run('systemctl stop fail2ban && systemctl mask fail2ban');
  fails('systemctl start fail2ban');
  assert.match(run('journalctl -u fail2ban -n 1 --no-pager'), /Stopped/);
  run('systemctl unmask fail2ban && systemctl enable --now fail2ban');
  assert.match(run('systemctl status fail2ban --no-pager'), /active \(running\)/);
  run('apt remove fail2ban');
  fails('systemctl is-active fail2ban');
  run('apt remove nginx');
  fails('nginx -t');
  fails('curl -I http://127.0.0.1/healthz');
  assert.doesNotMatch(run('sudo ss -lntp'), /nginx/);
});

test('Docker requires an indexed signed source, CLI, plugin and running daemon', () => {
  const { run, fails, configure, source, install } = dockerSetup();
  fails('sudo docker version');
  fails('sudo systemctl start docker');
  fails(install);
  run(source);
  fails('sudo apt update');
  run('sudo rm /etc/apt/sources.list.d/docker.list');
  configure();
  fails(install);
  run('sudo apt update');
  run(install);
  assert.match(run('sudo docker version'), /Server: Docker Engine/);
  run('sudo systemctl stop docker');
  fails('docker ps');
  run('docker --version');
  run('docker compose version');
  run('sudo systemctl start docker');
  run('docker ps');
  run('sudo apt remove docker-compose-plugin');
  fails('docker compose ps');
  run('docker ps');
  run('sudo apt remove docker-ce');
  fails('docker ps');
  fails('systemctl status docker');
});

test('Compose preserves stopped containers, logs and volumes until removed', () => {
  const { run, fails, machine } = session('how-to/docker-compose');
  const id = run('docker compose ps -q web');
  run('docker compose stop web');
  assert.doesNotMatch(run('docker ps'), /orders-web-1/);
  assert.match(run('docker ps -a'), /Exited/);
  assert.match(run('docker compose logs web'), /Listening/);
  fails('docker compose exec web ping db');
  fails('curl -fsS http://127.0.0.1:4000/healthz');
  run('docker compose start web');
  assert.equal(run('docker compose ps -q web'), id);
  run('docker compose stop db');
  fails('docker compose exec web nc -zv db 5432');
  run('docker compose start db');
  assert.match(run('docker compose exec web nc -zv db 5432'),/open/);
  run('docker compose down');
  fails('docker compose start web');
  fails('docker restart orders-web-1');
  assert.doesNotMatch(run('docker network ls'), /orders_default/);
  assert.match(run('docker volume ls'), /orders_pgdata/);
  run('docker compose up -d --wait');
  assert.notEqual(run('docker compose ps -q web'), id);
  run('docker compose down -v');
  assert.doesNotMatch(run('docker volume ls'), /orders_pgdata/);
  machine.files.set('/home/ops/compose.yaml', 'services: [');
  fails('docker compose config --quiet');
  fails('docker compose up -d');
  assert.doesNotMatch(run('docker ps -a'), /orders-/);
});

test('container log defaults change only at recreation', () => {
  const { run, machine } = installedDocker();
  const inspect = "docker inspect -f '{{json .HostConfig.LogConfig}}' orders-api-1";
  run('docker compose up -d');
  const before = run(inspect);
  machine.files.set('/etc/docker/daemon.json','{"log-opts":{"max-size":"10m","max-file":"3"}}');
  run('sudo systemctl restart docker && docker compose restart api');
  assert.equal(run(inspect),before);
  run('docker compose up -d --no-deps --force-recreate api');
  assert.match(run(inspect), /10m/);
});

test('multiline commands stay atomic and control flow or heredocs never expose the body', () => {
  const rows = ['sudo apt install -y \\','  tree \\','  jq # packages','cat <<EOF','sudo apt remove tree','EOF'];
  const { commands } = guideCommands('how-to/base-os',rows.join('\n'),[]);
  assert.deepEqual(runnableLines(rows,new Set(commands)).actions,[{ index:0,text:'sudo apt install -y tree jq' }]);
  const { machine, fails } = session('how-to/file-permissions');
  for (const input of ['touch nope && $(whoami)','echo "$(hostname)" > nope','touch nope; id','cat x | anything']) {
    assert.equal(machine.supports(input),false);
    fails(input);
  }
  fails('cat nope');
});

test('ACL tools require the package, honor masks and pass defaults to new files', () => {
  const { run, fails } = session('how-to/file-permissions');
  fails('getfacl dosya.txt');
  run('sudo apt install acl');
  run('echo "test" > /tmp/report && chmod 600 /tmp/report');
  fails('sudo -u www-data cat /tmp/report');
  run('setfacl -m u:www-data:r /tmp/report');
  assert.match(run('getfacl /tmp/report'), /user:www-data:r--/);
  assert.equal(run('sudo -u www-data cat /tmp/report'),'test');
  run('chmod 600 /tmp/report');
  fails('sudo -u www-data cat /tmp/report');
  run('setfacl -b /tmp/report');
  assert.doesNotMatch(run('getfacl /tmp/report'), /www-data/);
  run('mkdir /tmp/public && setfacl -d -m g:developers:rwx /tmp/public');
  run('touch /tmp/public/file');
  assert.match(run('getfacl /tmp/public/file'), /group:developers:rwx\nmask::rw-/);
  run('sudo apt remove acl');
  fails('getfacl /tmp/public/file');
});

test('Docker data directories isolate the old and new projects without deleting either', () => {
  const { run, machine } = installedDocker();
  const daemon = '/etc/docker/daemon.json';
  run('docker compose up -d');
  const id = run('docker compose ps -q api');
  const previous = machine.files.get(daemon);
  machine.files.set(daemon, '{"data-root":"/mnt/blockvolume/docker-data"}');
  assert.equal(run('docker compose ps -q api'), id);
  run('sudo systemctl restart docker');
  assert.doesNotMatch(run('docker ps -a'), /orders-/);
  assert.doesNotMatch(run('docker volume ls'), /orders_pgdata/);
  run('docker compose up -d');
  assert.notEqual(run('docker compose ps -q api'), id);
  machine.files.set(daemon, previous);
  run('sudo systemctl restart docker');
  assert.equal(run('docker compose ps -q api'), id);
});

test('SSH, sudo and listening port follow the checked files and the selected account', () => {
  const { run, fails, machine } = session('how-to/base-os');
  run('adduser deployer && mkdir /home/deployer/.ssh');
  fails('ssh deployer@SUNUCU_IP');
  run('cp /root/.ssh/authorized_keys /home/deployer/.ssh/ && chown -R deployer:deployer /home/deployer/.ssh');
  run('ssh deployer@SUNUCU_IP');
  fails('sudo whoami');
  run('exit && usermod -aG sudo deployer');
  assert.match(run('sudo journalctl _COMM=sudo --since today'), /deployer.*NOT in sudoers/);
  run('sudo sshd -t');
  machine.files.set('/etc/ssh/sshd_config', 'Port 2222\nPermitRootLogin no\n');
  fails('sudo systemctl restart sshd');
  fails('sudo ss -tlnp | grep 2222');
  run('sudo sshd -t && sudo systemctl restart sshd');
  assert.match(run('sudo ss -tlnp | grep 2222'), /sshd/);
  fails('ssh deployer@SUNUCU_IP');
  run('ssh -p 2222 deployer@SUNUCU_IP');
  assert.equal(run('sudo whoami'),'root');
});
