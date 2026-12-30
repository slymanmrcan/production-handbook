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
  assert.match(run('sudo ufw status verbose'), /443\/tcp.*# HTTPS/);
  assert.match(run('sudo ufw show added'), /comment 'Yonetim SSH'/);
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
  const guide = 'how-to/nginx';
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
  assert.match(machine.run('uptime').text, /load average/);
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
  fails('sudo systemctl daemon-reload');
  run('sudo systemd-analyze verify orders.service');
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

test('Docker security guide applies its two documented edits only when Compose recreates the worker', () => {
  const body = readFileSync(new URL('../docs/security/docker.md', import.meta.url), 'utf8')
    .split('## Verification Matrix')[1].split('| Kontrol |')[0];
  const { machine, run, fails } = session('security/docker');
  const commands = guideCommands('security/docker',body,[]).commands;
  for (const [,block] of body.matchAll(/```bash\n([\s\S]*?)```/g)) {
    const { lines, actions } = runnableLines(block.split('\n'),new Set(commands));
    assert.deepEqual(actions,lines);
  }
  const before = 'docker inspect -f "$BEFORE_FMT" report-worker';
  const after = 'docker inspect -f "$AFTER_FMT" report-worker';
  const id = 'docker compose ps -q worker';
  const port = 'docker port report-worker 9105';
  fails(before);
  run(commands.find(c => c.startsWith('BEFORE_FMT=')));
  run(commands.find(c => c.startsWith('AFTER_FMT=')));
  const first = run(id);
  assert.ok(first);
  assert.equal(run(before),'false worker_default ["no-new-privileges:true"] 200');
  assert.match(machine.run(port).text,/No public port/);
  assert.equal(run('docker compose config --services'),'worker');
  assert.doesNotMatch(run('docker ps -a'),/orders-/);
  const path = machine.run('nano compose.yaml').edit;
  assert.equal(path,'/home/ops/compose.yaml');
  const initial = run('cat compose.yaml');
  const change = body.match(/```yaml\n([\s\S]*?)\n```/)[1];
  const edited = initial.replace(/    pids_limit: 200\n    expose: .+/,change);
  assert.equal(machine.save(path,edited,'nano compose.yaml'),undefined);
  run('docker compose config -q');
  assert.equal(run(after),'false ["ALL"] 200 {}');
  run('docker compose restart worker');
  assert.equal(run(id),first);
  assert.equal(run(after),'false ["ALL"] 200 {}');
  run('docker compose config -q && docker compose up -d worker');
  const second = run(id);
  assert.notEqual(second,first);
  fails('docker inspect ' + first);
  assert.equal(run(after),'false ["ALL"] 100 {"9105/tcp":[{"HostIp":"127.0.0.1","HostPort":"9105"}]}');
  assert.equal(run(port),'127.0.0.1:9105');
  assert.equal(run('docker port ' + second),'9105/tcp -> 127.0.0.1:9105');
  assert.match(run('docker compose ps'),/127\.0\.0\.1:9105->9105\/tcp/);
  assert.match(run('docker network inspect worker_default'),/report-worker/);
  assert.equal(run(commands.find(c => c.includes('{{.Config.User}}'))),
    '1001:1001 worker_default false ["ALL"] ["no-new-privileges:true"]');
  assert.equal(run(commands.find(c => c.includes('{{.HostConfig.NanoCpus}}'))),
    '500000000 536870912 100 {"Type":"json-file","Config":{"max-size":"10m","max-file":"3"}}');
  run('docker compose up -d');
  assert.equal(run(id),second);
  run('docker compose up -d --force-recreate worker');
  assert.notEqual(run(id),second);
  assert.equal(machine.save(path,initial,'nano compose.yaml'),undefined);
  run('docker compose up -d');
  assert.equal(run(after),'false ["ALL"] 200 {}');
  fails(port);
  fails('docker compose up -d db');
});

test('Docker worker rejects unsupported Compose changes and preserves the last applied configuration', () => {
  const { machine, run, fails } = session('security/docker');
  const original = run('cat compose.yaml');
  const current = run('docker inspect report-worker');
  const up = 'docker compose config -q && docker compose up -d worker';
  for (const bad of ['services: [',original.replace('200','0'), original.replace('200','"100"'),
    original.replace('200','100\n    pids_limit: 100'), original.replace('privileged: false','privileged: true'),
    original.replace('expose: ["9105"]','ports: ["192.0.2.1:9105:9105"]'), original + 'extra: true']) {
    machine.save('/home/ops/compose.yaml',bad,'nano compose.yaml');
    fails(up);
    fails('docker compose up -d worker');
    assert.equal(run('docker inspect report-worker'),current);
  }
  machine.save('/home/ops/compose.yaml',original.replace('200','128'),'nano compose.yaml');
  run('chmod 000 compose.yaml');
  fails(up);
  run('chmod 600 compose.yaml');
  run(up);
  assert.equal(run("docker inspect --format '{{.HostConfig.PidsLimit}}' report-worker"),'128');
  assert.equal(session('security/docker').run('docker inspect report-worker'),current);
});

test('Docker worker runtime checks use the live container, Docker socket and local jq filter', () => {
  const { machine, run, fails } = session('security/docker');
  const proc = "docker exec report-worker grep -E '^(Uid|NoNewPrivs|Seccomp):' /proc/1/status";
  const limits = 'docker inspect report-worker | jq -r -f limits.jq';
  const security = "docker inspect <container> --format '{{json .HostConfig.SecurityOpt}}'";
  const info = "docker info --format '{{.SecurityOptions}}'";
  assert.match(run(info),/name=seccomp,profile=builtin/);
  assert.equal(run(security),'["no-new-privileges:true"]');
  assert.equal(run(proc),'Uid:\t1001\t1001\t1001\t1001\nNoNewPrivs:\t1\nSeccomp:\t2');
  fails('sudo -u app docker inspect report-worker');
  fails(limits);
  const path = machine.run('nano limits.jq').edit;
  machine.save(path,'.[0].Config','nano limits.jq');
  fails(limits);
  machine.save(path,'.[0].HostConfig | [.NanoCpus, .Memory, .PidsLimit] | @tsv\n','nano limits.jq');
  assert.equal(run(limits),'500000000\t536870912\t200');
  run('chmod 000 limits.jq');
  fails(limits);
  run('chmod 600 limits.jq');
  run('sudo apt remove jq');
  fails(limits);
  run("AFTER_FMT='{{.Config.Env}}'");
  fails('docker inspect -f "$AFTER_FMT" report-worker');
  assert.equal(machine.supports("docker inspect -f '{{.Config.Env}}' report-worker"),false);
  run('docker stop report-worker');
  assert.match(machine.run(proc).text,/not running/);
  assert.equal(run(security),'["no-new-privileges:true"]');
  run('docker start report-worker');
  run(proc);
  run('docker compose down');
  fails(proc);
  fails(security);
  assert.doesNotMatch(run('docker network ls'),/worker_default/);
  run('sudo systemctl stop docker');
  fails(info);
  run('docker compose config -q');
  fails('docker compose up -d');
});

const wgPath = '/etc/wireguard/wg0.conf';
const startVpn = 'sudo systemctl enable --now wg-quick@wg0';
const udpRule = "sudo ufw allow 51820/udp comment 'WireGuard admin VPN'";
const vpnRule = "sudo ufw allow in on wg0 to any port 2222 proto tcp comment 'SSH only via WireGuard'";
const vpnLogin = 'ssh -p 2222 deployer@10.66.66.1';
const vpnSudo = 'ssh -t -p 2222 deployer@10.66.66.1 sudo -v';

function vpnSetup() {
  const shell = session('security/wireguard');
  const { machine, run } = shell;
  run('sudo apt-get install -y wireguard wireguard-tools');
  const editor = 'sudo nano ' + wgPath;
  const path = machine.run(editor).edit;
  assert.equal(path,wgPath);
  const body = machine.files.get(path).replace('# AllowedIPs','AllowedIPs');
  assert.equal(machine.save(path,body,editor),undefined);
  return { ...shell, body };
}

test('WireGuard installation, permissions, active profile and listener stay in sync', () => {
  const first = session('security/wireguard');
  first.fails('sudo wg show');
  first.fails(startVpn);
  first.fails('lsmod | grep wireguard');
  first.run('sudo modprobe wireguard');
  assert.match(first.run('lsmod | grep wireguard'),/wireguard/);
  first.run('sudo apt install wireguard');
  assert.equal(first.run('command -v wg'),'/usr/bin/wg');
  first.run('sudo wg-quick strip wg0 > /dev/null');
  assert.match(first.machine.run(startVpn).text,/AllowedIPs/);
  first.fails('systemctl is-enabled wg-quick@wg0');
  const { machine,run,fails,body } = vpnSetup();
  const sock = "sudo ss -ulnp | grep ':51820 '";
  fails(sock);
  fails('cat ' + wgPath);
  run('sudo chmod 644 /etc/wireguard/server.key');
  fails(startVpn);
  run('sudo chmod 600 /etc/wireguard/server.key');
  run('sudo chown ops:ops ' + wgPath);
  fails(startVpn);
  run('sudo chown root:root ' + wgPath);
  run(startVpn);
  assert.equal(run('systemctl is-enabled wg-quick@wg0.service'),'enabled');
  assert.match(run('systemctl status wg-quick@wg0'),/active \(exited\)/);
  assert.match(run('systemctl list-units --type=service --all'),/wg-quick@wg0.service\s+loaded active exited/);
  assert.doesNotMatch(run('systemctl list-units --type=service --state=running'),/wg-quick@wg0/);
  assert.match(run('ip -br -4 addr show dev wg0'),/10.66.66.1\/24/);
  assert.match(run('ip route'),/dev wg0/);
  assert.match(run(sock),/51820/);
  assert.match(run('sudo ss -tulpn'),/51820/);
  fails('wg show wg0');
  assert.doesNotMatch(run('sudo wg show'),/SERVER_PRIVATE_KEY|handshake/);
  machine.save(wgPath,body.replace('10.66.66.2/32','10.66.66.0/24'),'sudo nano ' + wgPath);
  fails('sudo systemctl reload wg-quick@wg0');
  assert.match(run('sudo wg show wg0'),/10.66.66.2\/32/);
  run('sudo systemctl stop wg-quick@wg0');
  fails(sock);
  fails('ip -br -4 addr show dev wg0');
  assert.doesNotMatch(run('ip route'),/wg0/);
  assert.equal(run('sudo wg show'),'');
  run('sudo apt remove wireguard-tools');
  fails('command -v wg');
  fails('systemctl status wg-quick@wg0');
});

test('VPN handshake alone does not authorize removal of the original SSH rule', () => {
  const { machine,run,fails } = vpnSetup();
  const remove = 'sudo ufw delete 1';
  const tunnel = 'ssh -p 2222 -N -L 3000:127.0.0.1:3000 deployer@10.66.66.1';
  const status = 'sudo ufw status numbered';
  run(startVpn);
  fails(remove);
  fails(vpnLogin);
  assert.doesNotMatch(run('sudo wg show'),/handshake/);
  run(udpRule);
  fails(vpnLogin);
  fails(tunnel);
  const first = run('sudo wg show');
  assert.match(first,/latest handshake/);
  fails(remove);
  run(vpnRule);
  assert.match(run(tunnel),/127.0.0.1:3000 .*10.66.66.1:2222/);
  fails(remove);
  assert.match(run(vpnRule),/Skipping/);
  assert.match(run(vpnLogin),/Authenticated/);
  assert.notEqual(run('sudo wg show'),first);
  fails(remove);
  run(vpnSudo);
  run('sudo systemctl restart wg-quick@wg0');
  fails(remove);
  run(vpnSudo);
  run('sudo chmod 666 /home/deployer/.ssh/authorized_keys');
  fails(tunnel);
  fails(remove);
  fails(vpnLogin);
  run('sudo chmod 600 /home/deployer/.ssh/authorized_keys');
  run(vpnSudo);
  fails('sudo ufw delete 2');
  fails('sudo ufw delete 99');
  run(remove);
  assert.doesNotMatch(run(status),/203.0.113.10/);
  assert.match(run(status),/\[ 1\] 80\/tcp/);
  assert.match(run('sudo ufw status verbose'),/2222\/tcp on wg0/);
  for (const cmd of [remove,'sudo systemctl disable --now wg-quick@wg0','sudo systemctl stop wg-quick@wg0',
    'sudo apt remove wireguard-tools']) fails(cmd);
  run(vpnLogin);
  run('sudo ufw allow from 203.0.113.10 to any port 2222 proto tcp');
  run('sudo systemctl stop wg-quick@wg0');
  fails(vpnLogin);
  assert.match(run(status),/203.0.113.10/);
  assert.equal(machine.supports('wg genkey'),false);
  assert.match(session('security/wireguard').run(status),/\[ 1\] 2222\/tcp/);
});

const trivyGuide = readFileSync(new URL('../docs/security/trivy.md',import.meta.url),'utf8');
const trivyInstall = trivyGuide.match(/```bash\n([\s\S]*?)```/)[1].split('\n').filter(s => s && !s.startsWith('#'));
const scan = 'trivy image --config trivy.yaml --input orders.tar --format json --output report.json';
const recheck = scan.replace('orders.tar','orders-fixed.tar').replace('report.json','gate.json');
const count = "jq '[.Results[].Vulnerabilities[]?] | length' report.json";
const policy = trivyGuide.match(/```yaml\n([\s\S]*?)```/)[1];
function trivySetup() {
  const shell = session('security/trivy');
  for (const command of trivyInstall) shell.run(command);
  return shell;
}

test('Trivy requires a readable repository key, current index and installed package', () => {
  const { run,fails,machine } = session('security/trivy');
  const [update,prereqs,key,repo,,install] = trivyInstall;
  fails('trivy --version');
  assert.equal(run('echo $?'),'127');
  fails(install);
  run(prereqs);
  run(repo);
  fails(update);
  run(key);
  fails(install);
  run('sudo chmod 600 /usr/share/keyrings/trivy.gpg');
  fails(update);
  run('sudo chmod 644 /usr/share/keyrings/trivy.gpg');
  run(update);
  assert.match(run('apt-cache policy trivy'),/Installed: \(none\)/);
  run('sudo apt-get -s install trivy');
  fails('trivy --version');
  run(install);
  assert.match(run('trivy --version'),/0.0.0\+lab/);
  assert.match(run('apt-cache policy trivy'),/Installed: 0.0.0\+lab/);
  run('sudo apt remove trivy');
  fails('trivy --version');
  run('sudo rm /etc/apt/sources.list.d/trivy.list');
  fails(install);
  assert.equal(machine.supports('trivy image unmodeled:1.0'),false);
});

test('Trivy holds only a resolved version and rescans the saved project fixtures', () => {
  const {run,fails,machine} = session('security/trivy');
  const pin = guideCommands('security/trivy',trivyGuide,[]).commands.find(cmd => cmd.includes('TRIVY_VERSION'));
  const fs = 'trivy fs --scanners vuln,secret,misconfig .', config = 'trivy config .';
  fails(fs);
  fails(config);
  fails(pin);
  run('TRIVY_VERSION=0.0.0+lab');
  fails(pin);
  for (const cmd of trivyInstall.slice(0,-1)) run(cmd);
  run('TRIVY_VERSION=1.2.3');
  fails(pin);
  assert.equal(run('apt-mark showhold'),'');
  run('TRIVY_VERSION=0.0.0+lab');
  run(pin);
  assert.equal(run('apt-mark showhold'),'trivy');
  fails('sudo apt remove trivy');
  assert.match(run(config),/Dockerfile .*PASS/);
  assert.match(run(fs),/2.4.1 HIGH[\s\S]*REDACTED/);
  assert.equal(run('echo $?'),'0');
  machine.save('/home/ops/Dockerfile','USER root\n','nano Dockerfile');
  assert.match(run(config),/Non-root USER/);
  machine.save('/home/ops/settings.example','API_KEY=\n','nano settings.example');
  run('npm install --package-lock-only --ignore-scripts');
  assert.match(run(fs),/2.4.3 PASS\nsettings.example .*PASS/);
  run('cd ~/ci');
  fails(config);
  const docker = session('security/docker');
  assert.match(docker.run('trivy image nginx:1.27-alpine'),/Total: 0/);
  assert.match(docker.run('trivy image my-app:1.4.2'),/Total: 4/);
  docker.fails('trivy image --exit-code 1 --severity HIGH,CRITICAL --ignore-unfixed my-app:1.4.2');
  assert.equal(docker.run('echo $?'),'1');
});

test('Trivy archive policy distinguishes a blocked build, a clean rebuild and scanner failure', () => {
  const { run,fails,machine } = trivySetup();
  run('cd ~/ci');
  fails(count);
  fails(scan);
  const editor = 'nano trivy.yaml', path = machine.run(editor).edit;
  const save = text => assert.equal(machine.save(path,text,editor),undefined);
  save(policy);
  const blocked = machine.run(scan + ' && touch released');
  assert.equal(blocked.error,true);
  assert.equal(blocked.exitCode,2);
  assert.equal(run('echo $?'),'2');
  fails('test -f released');
  assert.equal(run("jq -r '.ArtifactName' report.json"),'orders.tar');
  assert.equal(run(count),'3');
  run(recheck);
  assert.equal(run('echo $?'),'0');
  assert.equal(run(count.replace('report','gate')),'0');
  assert.equal(run(count),'3');
  const nodeTarget = trivyGuide.split('\n').find(line => line.startsWith("jq -e '.Results"));
  assert.equal(run(nodeTarget),'true');
  run("echo '{\"Results\":[]}' > gate.json");
  fails(nodeTarget);
  save(policy.replace('false','true').replace('exit-code: 2','exit-code: 1'));
  fails(scan);
  assert.equal(run('echo $?'),'1');
  assert.equal(run(count),'2');
  run('rm report.json');
  for (const bad of ['scan: [',policy + 'exit-code: 1',policy.replace('false','"false"')]) {
    save(bad);
    fails(scan);
    fails(count);
  }
  save(policy);
  run('chmod 000 orders.tar');
  fails(scan);
  run('chmod 600 orders.tar');
  run('echo broken > orders.tar');
  fails(scan);
  fails('test -f report.json');
  run('rm orders.tar');
  fails(scan);
  assert.equal(session('security/trivy').machine.files.has('/home/ops/ci/gate.json'),false);
});

test('Trivy reads the documented registry policy and keeps training scans tied to their digest', () => {
  const {run,fails,machine} = trivySetup();
  const [inventory,refresh] = [...trivyGuide.matchAll(/```bash\n(set -Eeuo pipefail[\s\S]*?)\n```/g)].map(m => m[1].split('\n'));
  const [start,read,scan,check,identity,metadata,tsv] = inventory;
  const config = run('cat scan.yaml');
  assert.ok(trivyGuide.includes(config));
  fails(scan);
  run(start);
  run(read);
  machine.save('/home/ops/scan.yaml',config.replace('remote','docker'),'nano scan.yaml');
  fails(scan);
  fails(check);
  machine.save('/home/ops/scan.yaml',config,'nano scan.yaml');
  fails(scan);
  run(start);
  run(read);
  assert.match(run(scan),/4 bulgu\nexit=0/);
  run(check);
  assert.equal(run(identity),'true');
  const ref = run('cat image.ref');
  assert.equal(run(metadata),[ref,ref,'node-pkg'].join('\n'));
  assert.match(run(tsv),/cart-utils\t3.0.0\t\tHIGH/);
  run('cp fixed.ref image.ref');
  run(read);
  fails(identity);
  run(refresh[0]);
  assert.doesNotMatch(run(refresh[2]),/package-lock\.json/);
  run(refresh[1]);
  assert.match(run(refresh[2]),/package-lock\.json[\s\S]*2.4.3/);
});

test('the Trivy release gate rejects failed scans, another image, incomplete targets and malformed reports', () => {
  const {run,fails,machine} = trivySetup();
  const [start,read,validate,scan,gate] = trivyGuide.match(/```bash\n(set -Eeuo pipefail\nref=.*\n\[\[[\s\S]*?)\n```/)[1].split('\n');
  const prepare = () => { run(start); run(read); run(validate); };
  assert.ok(trivyGuide.includes(run('cat gate.jq')));
  prepare();
  fails(scan);
  assert.equal(run('echo $?'),'1');
  fails(gate);
  run('cp fixed.ref image.ref');
  prepare();
  assert.match(run(scan),/exit=0/);
  assert.equal(run(gate),'true');
  const good = JSON.parse(run('cat new.json'));
  for (const broken of ['{',JSON.stringify({...good,ArtifactName:'other'}),JSON.stringify({...good,Results:[{Type:'os'}]}),
    JSON.stringify({...good,Results:[{Type:'node-pkg',Vulnerabilities:[{}]}]}),JSON.stringify(good).repeat(2)]) {
    prepare();
    run(scan);
    machine.save('/home/ops/new.json',broken,'nano new.json');
    fails(gate);
  }
  run('echo orders:4.8.3 > image.ref');
  run(start);
  run(read);
  fails(validate);
  fails(gate);
});

test('Trivy severity, exit status and CycloneDX queries use the virtual files', () => {
  const { machine,run,fails } = trivySetup();
  const tag = 'my-app:1.4.2';
  const flags = '--severity HIGH,CRITICAL --ignore-unfixed ';
  assert.match(run('trivy image ' + tag),/Total: 4/);
  assert.match(run('trivy image ' + flags + tag),/Total: 2/);
  assert.equal(run('echo $?'),'0');
  fails('trivy image --exit-code 1 ' + flags + tag);
  assert.equal(run('echo $?'),'1');
  const make = 'trivy image --format cyclonedx --output sbom.cdx.json ' + tag;
  const check = trivyGuide.split('\n').find(line => line.startsWith("jq -e '.bomFormat"));
  const query = 'jq -er -f component.jq sbom.cdx.json';
  fails(check);
  run(make);
  assert.equal(run(check),'true');
  assert.doesNotMatch(run('cat sbom.cdx.json'),/Vulnerabilities/);
  fails(query);
  const filter = trivyGuide.match(/```text\n(\.components\[\][\s\S]*?)```/)[1];
  machine.save(machine.run('nano component.jq').edit,filter,'nano component.jq');
  assert.equal(run(query),'2.4.1');
  run("echo '{\"components\":[]}' > sbom.cdx.json");
  fails(query);
  assert.equal(run('echo $?'),'4');
  fails(check);
  run('echo broken > sbom.cdx.json');
  fails(check);
  run('chmod 400 sbom.cdx.json');
  fails(make);
  run('sudo apt remove jq');
  assert.match(machine.run(check).text,/command not found/);
});

test('security sysctl uses virtual procfs, shell-owned backups and reloads files in order', () => {
  const { machine, run, fails } = session('security/sysctl');
  const key = 'kernel.dmesg_restrict', read = 'sysctl -n ' + key;
  const local = '/etc/sysctl.d/90-local.conf';
  const backup = '~/sysctl-backup-$(date +%Y%m%d).conf';
  assert.ok(machine.supports('sudo sysctl -w ' + key + '=1'));
  assert.equal(run(read), '0');
  run('sudo sysctl -a > ' + backup);
  run('test -s ' + backup);
  assert.equal(run("stat -c '%U' " + backup), 'ops');
  fails('sysctl -w ' + key + '=1');
  fails('sudo sysctl -w ' + key + '=2');
  fails('sudo sysctl -w net.ipv4.conf.all.forwarding=0');
  fails('sudo sysctl -p /etc/sysctl.d/missing.conf');
  fails('sudo rm /proc/sys/kernel/dmesg_restrict');
  assert.equal(run('sysctl net.ipv4.conf.all.forwarding'), 'net.ipv4.conf.all.forwarding = 1');
  assert.equal(run(read), '0');
  run('sudo sysctl -w ' + key + '=1');
  assert.equal(run('cat /proc/sys/kernel/dmesg_restrict').trim(), '1');
  assert.match(run('cat ' + backup), /dmesg_restrict = 0/);
  assert.equal(machine.save(local, key + ' = 0\n', 'sudo nano ' + local), undefined);
  assert.equal(run(read), '1');
  run('sudo sysctl -p ' + local);
  assert.equal(run(read), '0');
  const body = readFileSync(new URL('../docs/security/sysctl.mdx', import.meta.url), 'utf8');
  const profile = body.split("sudo tee /etc/sysctl.d/99-hardening.conf << 'EOF'")[2].split('\nEOF')[0];
  const path = '/etc/sysctl.d/99-hardening.conf';
  assert.equal(machine.save(path, profile, 'sudo nano ' + path), undefined);
  run('sudo sysctl --system');
  assert.equal(run(read), '1');
  assert.match(run('sudo sysctl -a | grep -E "rp_filter|dmesg_restrict"'), /rp_filter = 1/);
  run('sudo rm ' + path);
  assert.equal(run(read), '1');
  run('sudo sysctl --system');
  assert.equal(run(read), '0');
  assert.equal(run('sysctl -n fs.suid_dumpable'), '0');
  assert.equal(session('security/sysctl').run('sysctl -n fs.suid_dumpable'), '2');
});

test('security SSH checks active listener, second connection and numbered firewall changes together', () => {
  const { machine, run, fails } = session('security/ssh');
  const path = '/etc/ssh/sshd_config';
  const reload = 'sudo sshd -t && sudo systemctl reload ssh.service';
  const value = run('cat ' + path).replace('Port 22','Port 2222') + '\nAllowTcpForwarding no\nMaxAuthTries 3\n';
  machine.save(path, value, 'sudo nano ' + path);
  fails(reload);
  assert.match(run('sudo ss -tulpn | grep sshd'), /:22 /);
  run('sudo ufw allow from 203.0.113.10 to any port 2222 proto tcp');
  run(reload);
  assert.match(run('sudo ss -lntup | grep sshd'), /:2222 /);
  fails('sudo ufw delete 1');
  run('chmod 666 ~/.ssh/authorized_keys');
  fails('ssh -p 2222 ops@web-01');
  fails('sudo ufw delete 1');
  run('chmod 600 ~/.ssh/authorized_keys');
  run('ssh -p 2222 ops@web-01');
  run('sudo ufw delete 1');
  assert.match(run('sudo ufw status numbered'), /\[ 1\] 2222/);
  assert.doesNotMatch(run('sudo ufw status'), /^22\/tcp/m);
  fails('sudo ufw delete 1');
  fails('sudo ufw delete 5');
  run('sudo rm ' + path);
  fails(reload);
});

test('security firewall shows inactive rules and renumbers after deletion', () => {
  const { run, fails } = session('security/firewall');
  assert.equal(run('sudo ufw status'), 'Status: inactive');
  fails('ufw status verbose');
  run('sudo ufw allow from 203.0.113.10 to any port 22 proto tcp');
  run('sudo ufw allow 80/tcp');
  run('sudo ufw allow 443/tcp');
  fails('sudo ufw delete 2');
  run('sudo ufw default deny incoming && sudo ufw enable');
  run('sudo ufw delete 2');
  assert.match(run('sudo ufw status numbered'), /\[ 2\] 443/);
  assert.doesNotMatch(run('sudo ufw show added'), /80\/tcp/);
  fails('sudo ufw delete 1');
});

test('security fail2ban installation, validation, running jail and firewall remain in sync', () => {
  const { machine, run, fails } = session('security/fail2ban');
  const status = 'sudo fail2ban-client status', check = 'sudo fail2ban-client -t';
  const threshold = 'sudo fail2ban-client get sshd maxretry', restart = 'sudo systemctl restart fail2ban';
  const path = '/etc/fail2ban/jail.d/sshd.local', list = '/etc/fail2ban/jail.d/whitelist.local';
  const rules = 'sudo iptables -S | grep f2b';
  assert.match(machine.run(status).text, /command not found/);
  fails(check);
  run('sudo apt -s install fail2ban');
  fails(status);
  run('sudo apt install -y fail2ban');
  assert.match(run('sudo ss -lntp | grep sshd'), /:2222 /);
  assert.match(run(status), /Jail list: sshd/);
  assert.equal(run(threshold), '8');
  const config = run('cat ' + path).replace('port = 22','port = 2222').replace('maxretry = 8','maxretry = 5');
  machine.save(path,config,'sudo nano ' + path);
  fails(restart);
  run(check);
  machine.save(list,'[DEFAULT]\nignoreip = 999.1.1.1','sudo nano ' + list);
  fails(restart);
  fails(check);
  assert.match(run(rules), /--dports 22 /);
  machine.save(list,'[DEFAULT]\nignoreip = 127.0.0.1/8 192.168.1.50/32','sudo nano ' + list);
  run(check + ' && ' + restart);
  assert.match(run('sudo fail2ban-client get sshd ignoreip'), /192\.168\.1\.50/);
  assert.equal(run(threshold), '5');
  assert.match(run(rules), /--dports 2222 /);
  run('sudo systemctl stop fail2ban');
  assert.match(machine.run(status).text, /socket/);
  fails(rules);
  run('sudo systemctl start fail2ban');
  run(check + ' && sudo fail2ban-client reload');
  assert.match(run('journalctl -u fail2ban -n 1'), /Reloaded/);
  run('sudo rm ' + path);
  fails(check);
  run('sudo apt remove fail2ban');
  fails(status);
  fails(check);
});

test('security updates validate only APT files, preserve dry-run logs and use noble', () => {
  const { machine, run, fails } = session('security/updates');
  const dry = 'sudo unattended-upgrade --dry-run --debug';
  const policy = '/etc/apt/apt.conf.d/50unattended-upgrades';
  const daily = '/etc/apt/apt.conf.d/20auto-upgrades';
  fails(dry);
  run('sudo apt install -y unattended-upgrades apt-listchanges');
  fails(dry);
  machine.save(policy,run('cat ' + policy).replace('// ',''),'sudo nano ' + policy);
  machine.save(daily, 'APT::Periodic::Unattended-Upgrade "1"', 'sudo nano ' + daily);
  fails(dry);
  machine.save(daily, 'APT::Periodic::Unattended-Upgrade "1";', 'sudo nano ' + daily);
  assert.match(run('apt-config dump | grep Periodic'), /"1";/);
  assert.match(run(dry), /noble-security/);
  assert.match(run('tail -n 10 /var/log/unattended-upgrades/unattended-upgrades.log'), /No packages installed/);
  run('sudo apt remove unattended-upgrades');
  fails(dry);
});

test('security service state tracks sockets independently and filters only running services', () => {
  const { run, fails } = session('security/services');
  const filter = 'sudo systemctl list-units --type=service --state=running | grep -iE "cups|bluetooth|modem|udisks2"';
  assert.match(run(filter), /cups.service/);
  run('sudo systemctl stop cups cups-browsed bluetooth ModemManager udisks2');
  fails(filter);
  assert.equal(run('systemctl show cups.socket -p UnitFileState'), 'UnitFileState=enabled');
  run('sudo systemctl disable --now cups.socket cups.service');
  assert.equal(run('systemctl show cups.service -p ActiveState'), 'ActiveState=inactive');
  assert.equal(run('systemctl show cups.socket -p UnitFileState'), 'UnitFileState=disabled');
  run('sudo systemctl stop snapd');
  run('snap list');
  assert.equal(run('systemctl is-active snapd'), 'active');
  run('sudo systemctl stop snapd snapd.socket');
  fails('snap list');
});

test('security AppArmor only applies a checked local rule and inspects current containers', () => {
  const { machine, run, fails } = session('security/apparmor');
  const local = '/etc/apparmor.d/local/opt.portal.bin.portal', profile = '/etc/apparmor.d/opt.portal.bin.portal';
  const check = 'sudo apparmor_parser -Q ' + profile, reload = 'sudo apparmor_parser -r ' + profile;
  const curl = 'curl -I https://portal.example.com/theme/main.css';
  const docker = "docker ps -q | xargs -r docker inspect --format '{{.Name}} -> {{.AppArmorProfile}}'";
  assert.match(run(curl), /403/);
  assert.match(run(docker), /orders-db-1 -> docker-default/);
  run('docker stop orders-db-1');
  assert.doesNotMatch(run(docker), /orders-db-1/);
  run(check);
  machine.save(local,'/srv/theme/main.css rw,','sudo nano ' + local);
  fails(check + ' && ' + reload);
  machine.save(local,'/srv/theme/main.css r,','sudo nano ' + local);
  fails(reload);
  assert.match(run(curl), /403/);
  run(check + ' && ' + reload);
  assert.match(run(curl), /200/);
  assert.match(run('sudo aa-status | grep portal'), /portal/);
  machine.save(local,'','sudo nano ' + local);
  run(check + ' && ' + reload);
  assert.match(run(curl), /403/);
});

test('security audit events require a loaded watch, a successful change and a running daemon', () => {
  const { machine, run, fails } = session('security/auditd');
  const path = '/etc/audit/rules.d/50-ssh.rules';
  const touch = 'sudo touch /etc/ssh/sshd_config', query = 'sudo ausearch -k ssh_config -i';
  const check = 'sudo augenrules --check', load = 'sudo augenrules --load';
  fails(load);
  run('sudo apt-get install -y auditd audispd-plugins');
  machine.save(path, '-w /missing -p wa -k bad', 'sudo nano ' + path);
  fails(load);
  machine.save(path, '-w /etc/ssh/sshd_config -p wa -k ssh_config','sudo nano ' + path);
  fails(check);
  run(touch);
  fails(query);
  run(load);
  run(check);
  assert.match(run('sudo auditctl -l | grep ssh_config'), /sshd_config/);
  fails('touch /etc/ssh/sshd_config');
  fails(query);
  run(touch);
  assert.match(run(query), /auid=ops uid=root exe=\/usr\/bin\/touch/);
  assert.match(run("sudo ausearch -a 284 -ts today -i | grep -E 'type=(SYSCALL|PATH)'"), /type=PATH/);
  run('sudo systemctl stop auditd');
  run(touch);
  assert.match(run('sudo aureport -k --summary'), /1  ssh_config/);
  run('sudo systemctl start auditd');
  run('sudo chmod 600 /etc/ssh/sshd_config');
  assert.match(run('sudo aureport -k --summary'), /2  ssh_config/);
});

test('SSH second factor checks the saved drop-in, PAM, permissions, reload and rollback', () => {
  const { machine, run, fails } = session('security/2fa');
  const path = '/etc/ssh/sshd_config.d/50-2fa.conf', pam = '/etc/pam.d/sshd';
  const reload = 'sudo systemctl reload ssh', check = 'sudo sshd -t';
  const login = 'ssh -o BatchMode=yes ops@web-01 whoami';
  const body = readFileSync(new URL('../docs/security/2fa.md', import.meta.url), 'utf8');
  const write = guideCommands('security/2fa',body,[]).commands.find(c => c.startsWith('printf '));
  const query = body.split('\n').find(line => line.startsWith('sudo sshd -t && sudo sshd -T -C'));
  assert.equal(run(login), 'ops');
  assert.match(run(query), /authenticationmethods publickey$/);
  run('sudo cp /etc/pam.d/sshd /etc/pam.d/sshd.bak');
  run(write);
  const directive = run('sudo cat ' + path);
  assert.match(directive,/UsePAM yes\nKbdInteractiveAuthentication yes/);
  machine.save(path, directive.replace('KbdInteractiveAuthentication yes','KbdInteractiveAuthentication no'), 'sudo nano ' + path);
  fails(check);
  machine.save(path,directive,'sudo nano ' + path);
  assert.match(run(query), /authenticationmethods publickey,keyboard-interactive/);
  fails(reload);
  machine.save(pam,run('cat ' + pam).replace('@include common-auth','auth required pam_google_authenticator.so'), 'sudo nano ' + pam);
  fails(reload);
  fails(check + ' && ' + reload);
  run('sudo apt install -y libpam-google-authenticator');
  run('chmod 644 ~/.google_authenticator');
  fails(check + ' && ' + reload);
  assert.equal(run(login), 'ops');
  run('chmod 600 ~/.google_authenticator');
  run(check + ' && ' + reload);
  assert.match(machine.run(login).text, /Permission denied \(keyboard-interactive\)/);
  run('sudo rm -f ' + path);
  fails(check + ' && ' + reload);
  run('sudo mv /etc/pam.d/sshd.bak /etc/pam.d/sshd');
  run(check + ' && ' + reload);
  assert.equal(run(login), 'ops');
  run('chmod 666 ~/.ssh/authorized_keys');
  fails(login);
});

test('Gateway resolves only shared networks and only the edge publishes ports', () => {
  const guide = 'security/docker-gateway';
  const {machine,run,fails} = session(guide);
  const body = readFileSync(new URL('../docs/security/docker-gateway.md',import.meta.url),'utf8');
  const networks = 'docker network inspect -f "$NET_FMT" shop_frontend shop_backend';
  const bindings = 'docker inspect -f "$PORT_FMT" shop-postgres-1';
  fails(networks);
  fails(bindings);
  for (const line of body.match(/^(NET|PORT)_FMT=.+$/gm)) run(line);
  assert.equal(run(networks),'shop_frontend internal=false shop-api-1 shop-proxy-1\nshop_backend internal=true shop-postgres-1 shop-api-1');
  assert.equal(run(bindings),'{}');
  assert.match(machine.run('docker compose port postgres 5432').text,/no public port/);
  assert.equal(run('docker port shop-api-1'),'');
  assert.match(run('docker port shop-proxy-1'),/0\.0\.0\.0:443/);
  assert.doesNotMatch(run('sudo ss -lntup'),/:5432|:4000|:8080/);
  const api = JSON.parse(run('docker inspect shop-api-1'))[0].NetworkSettings.Networks;
  assert.equal(run('docker compose exec proxy getent hosts api').split(' ')[0],api.shop_frontend.IPAddress);
  assert.match(run('docker compose exec api getent hosts postgres'),/172\.19\.0\.2/);
  fails('docker compose exec proxy getent hosts postgres');
  const path = '/home/ops/compose.yaml';
  const original = run('cat compose.yaml');
  machine.save(path,original.replace('internal: true','internal: false'),'nano compose.yaml');
  fails('docker compose config -q');
  fails('docker compose up -d');
  assert.match(run(networks),/backend internal=true/);
  machine.save(path,original,'nano compose.yaml');
  run('docker compose config -q');
});

test('Gateway readiness follows the proxy, API and database independently of an external network', () => {
  const {machine,run,fails} = session('security/docker-gateway');
  const ready = 'curl -fsS https://shop.example.com/readyz';
  run('docker network create gateway-net');
  for (const [service,status] of [['postgres','503'],['api','502'],['proxy','Failed to connect']]) {
    run('docker compose stop ' + service);
    assert.ok(machine.run(ready).text.includes(status));
    assert.doesNotMatch(run('docker network inspect shop_backend'),new RegExp('shop-' + service + '-1'));
    if (service === 'postgres') {
      fails('docker compose exec api getent hosts postgres');
      assert.match(machine.run('docker compose port postgres 5432').text,/not running/);
    }
    if (service === 'proxy') assert.doesNotMatch(run('sudo ss -lntup'),/:443|:80/);
    run('docker compose start ' + service);
    assert.equal(JSON.parse(run(ready)).ready,true);
  }
  run('docker compose down');
  fails('docker network inspect shop_frontend');
  fails('docker network create shop_backend');
  assert.deepEqual(JSON.parse(run('docker network inspect gateway-net'))[0].Containers,{});
  fails(ready);
  run('docker compose up -d');
  run(ready);
  run('sudo systemctl stop docker');
  fails(ready);
});

const installCrowdSec = 'sudo apt-get install -y crowdsec';
const checkCrowdSec = 'sudo crowdsec -c /etc/crowdsec/config.yaml -t';
const reloadCrowdSec = 'sudo systemctl reload crowdsec';
const metrics = 'sudo cscli metrics show acquisition';
test('CrowdSec reads new requests only after loading a checked source, independently of parsing', () => {
  const {machine,run,fails} = session('security/crowdsec');
  const path = '/etc/crowdsec/acquis.d/nginx.yaml';
  const source = 'filenames:\n  - /var/log/nginx/access.log\nlabels:\n  type: nginx\n';
  const request = 'curl -I http://127.0.0.1/';
  const save = value => assert.equal(machine.save(path,value,'sudo nano ' + path),undefined);
  fails(metrics);
  run(installCrowdSec);
  fails('cscli metrics');
  run(request);
  assert.doesNotMatch(run(metrics),/access.log/);
  save(source);
  fails(reloadCrowdSec);
  run(checkCrowdSec);
  save(source + 'labels: {}\n');
  fails(reloadCrowdSec);
  fails(checkCrowdSec + ' && ' + reloadCrowdSec);
  save(source);
  run(checkCrowdSec + ' && ' + reloadCrowdSec);
  run(request);
  assert.match(run(metrics),/access.log  1  0/);
  run('sudo cscli collections install crowdsecurity/nginx');
  run(request);
  assert.match(run(metrics),/access.log  2  0/);
  run(checkCrowdSec + ' && ' + reloadCrowdSec);
  run(request);
  assert.match(run(metrics),/access.log  1  1/);
  save(source.replace('access','error'));
  fails(checkCrowdSec + ' && ' + reloadCrowdSec);
  run(request);
  assert.match(run(metrics),/access.log  2  2/);
  run('sudo systemctl stop nginx');
  fails(request);
  assert.match(run(metrics),/access.log  2  2/);
  run('sudo systemctl stop crowdsec');
  fails(metrics);
});

test('CrowdSec sample parsing does not manufacture journal activity', () => {
  const {machine,run,fails} = session('security/crowdsec');
  run(installCrowdSec);
  const explain = 'sudo cscli explain --file ssh.log --type syslog';
  assert.match(run(explain),/unparsed/);
  run('sudo cscli collections install crowdsecurity/sshd');
  const path = '/etc/crowdsec/acquis.d/ssh.yaml';
  machine.save(path,'source: journalctl\njournalctl_filter: [_SYSTEMD_UNIT=ssh.service]\nlabels: {type: syslog}','sudo nano ' + path);
  run(checkCrowdSec + ' && ' + reloadCrowdSec);
  assert.match(run(explain),/sshd-logs/);
  assert.match(run(metrics),/ssh.service  0  0/);
  run('cd /tmp');
  fails(explain);
  run('sudo rm -f /etc/crowdsec/config.yaml');
  fails(checkCrowdSec + ' && ' + reloadCrowdSec);
  assert.equal(run('systemctl is-active crowdsec'),'active');
});

test('CrowdSec decisions, bouncer rules and historical alerts have separate lifetimes', () => {
  const {run,fails} = session('security/crowdsec');
  const install = 'sudo apt-get install crowdsec-firewall-bouncer-nftables';
  const table = 'sudo nft list table ip crowdsec';
  const list = 'sudo cscli decisions list';
  const alerts = 'sudo cscli alerts list --ip 198.51.100.17';
  fails(install);
  run(installCrowdSec);
  assert.match(run(list),/918.*198.51.100.17/);
  assert.doesNotMatch(run(list + ' --ip 198.51.100.24'),/918/);
  fails(table);
  run(install);
  assert.match(run(table),/hook input/);
  assert.match(run(table),/198.51.100.17/);
  assert.match(run('sudo nft list chain ip crowdsec crowdsec-chain-input'),/@crowdsec-blacklists-cscli.*drop/);
  assert.match(run('sudo nft list counter ip crowdsec crowdsec-blacklists-cscli'),/packets 0/);
  const history = run(alerts);
  fails('cscli decisions delete --id 918');
  run('sudo cscli decisions delete --id 918');
  assert.doesNotMatch(run(table),/198.51.100.17/);
  assert.match(run(table),/198.51.100.24/);
  assert.equal(run(alerts),history);
  run('sudo systemctl stop crowdsec-firewall-bouncer');
  fails(table);
  assert.match(run(list),/919/);
  assert.match(run('sudo cscli bouncers list'),/offline/);
  assert.equal(ubuntu('security/falco').run(installCrowdSec).error,true);
});

const falcoPath = '/etc/falco/config.d/local.yaml';
const validateFalco = 'sudo falco --validate /etc/falco/falco_rules.yaml --validate /etc/falco/falco_rules.local.yaml';
const dryFalco = 'sudo falco -c /etc/falco/falco.yaml --dry-run';
const restartFalco = 'sudo systemctl restart falco-modern-bpf';
const probe = 'docker exec web-maint-1 dpkg --version';
const journal = "sudo journalctl -u falco-modern-bpf --since '2 minutes ago' -o cat --no-pager";
const falcoBody = readFileSync(new URL('../docs/security/falco.md',import.meta.url),'utf8');
const events = guideCommands('security/falco',falcoBody,[]).commands.find(c => c.startsWith(journal + ' | jq '));
test('Falco separates rule validation, startup checks and the loaded output format', () => {
  const {machine,run,fails} = session('security/falco');
  const write = guideCommands('security/falco',falcoBody,[]).commands.find(c => c.startsWith('printf '));
  const save = text => machine.save(falcoPath,text,'sudo nano ' + falcoPath);
  assert.ok(events);
  run(probe);
  run(write);
  const settings = run('sudo cat ' + falcoPath);
  assert.match(settings,/json_output: true\npriority: warning\njson_include_output_property: true\nlog_stderr: true\nlog_syslog: true/);
  run(validateFalco);
  fails(restartFalco);
  run(dryFalco);
  save(settings + '\npriority: warning');
  fails(dryFalco);
  fails(restartFalco);
  assert.match(run(journal),/Warning Handbook/);
  assert.equal(run(events),'');
  save(settings);
  run(dryFalco);
  run(restartFalco);
  assert.equal(run(events),'');
  run(probe);
  assert.match(run(events),/Warning\tweb-maint-1\tdpkg$/);
  const custom = '/etc/falco/falco_rules.local.yaml';
  machine.save(custom,'- rule: unknown','sudo nano ' + custom);
  fails(validateFalco);
  fails(dryFalco);
  fails(restartFalco);
  run(probe);
  assert.equal(run(events).split('\n').length,2);
});

test('Falco only records successful probes while running and filters the last two minutes', t => {
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,0,12)});
  const {machine,run,fails} = session('security/falco');
  machine.save(falcoPath,'priority: warning\njson_output: true','sudo nano ' + falcoPath);
  run(dryFalco);
  run(restartFalco);
  run('docker compose stop web');
  fails(probe);
  run('docker compose start web');
  run('sudo systemctl stop falco-modern-bpf');
  run(probe);
  assert.equal(run(events),'');
  run(restartFalco);
  run(probe);
  run('sudo systemctl stop docker');
  fails(probe);
  assert.equal(run(events).split('\n').length,1);
  assert.match(run(events),/web-maint-1/);
  t.mock.timers.tick(120001);
  assert.equal(run(events),'');
  run('sudo apt-get remove jq');
  fails(events);
});
