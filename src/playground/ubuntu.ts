import { createLab } from './lab.ts';
import { fail, type Output } from './labs/common.ts';
import { readings } from './ubuntu-outputs.ts';
import { workshops } from './workshops.ts';

const nginxTest = 'nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful';
const installable = new Set([
  'nginx', 'ufw', 'curl', 'wget', 'git', 'ca-certificates', 'gnupg', 'chrony', 'needrestart', 'tree', 'jq', 'sysstat',
  'fail2ban', 'unattended-upgrades', 'apt-listchanges', 'lynis', 'aide', 'libpam-google-authenticator', 'apt-transport-https',
  'docker-ce', 'docker-ce-cli', 'containerd.io', 'docker-buildx-plugin', 'docker-compose-plugin', 'certbot',
  'python3-certbot-nginx', 'acl', 'htop', 'lsof', 'dnsutils', 'logrotate', 'wireguard', 'rsync', 'ripgrep', 'net-tools',
]);
type Action = () => string | Output;

export function ubuntu(guide: string, examples: Record<string, string> = {}, commands: Iterable<string> = []) {
  const lab = createLab(guide);
  const workshop = workshops[guide];
  let host = 'web-01';
  let nginxChecked = false, sshChecked = false;
  const running = new Set(['nginx', 'ssh', 'docker', 'cron', 'systemd-timesyncd', 'app']);
  const enabled = new Set(running);
  const packages = new Set(['ca-certificates', 'curl', 'ufw', 'gnupg', 'git', 'wget']);
  const users = new Map([['ops', true]]);
  const modes = new Map([['dosya.txt', '644'], ['script.sh', '644'], ['config.txt', '644'], ['secret.key', '644'], ['private_dir', '755']]);
  const compose = new Set(['web', 'db']);
  if (guide === 'how-to/cloud-init') users.set('deployer', true);
  const worker = guide === 'runbooks/cpu-spike';
  const outage = guide === 'runbooks/service-down';
  let cpu = worker;
  let orders = 'failed';
  let unitLoaded = false;
  const disk = guide === 'runbooks/disk-full';
  const io = guide === 'runbooks/disk-io';
  const installedScripts = new Set<string>();
  const sshDirs = new Map<string, { owner: string; mode: string; key?: string }>();
  let path = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin';
  const shortcuts = new Map([['ll', 'ls -lah']]);
  let dockerRoot = '/var/lib/docker';
  const daemon = '/etc/docker/daemon.json';

  function expand(command: string) {
    if (!worker && !outage) return command;
    return command.replaceAll('<service>', worker ? 'export-worker' : 'orders')
      .replaceAll('<port>', worker ? '4000' : '4200').replaceAll('<batch-job>', 'export-worker')
      .replaceAll('<pid>', '2481').replaceAll('<container>', 'orders-web-1');
  }

  function dockerConfig() {
    try {
      const value = JSON.parse(lab.files.get(daemon) ?? '');
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      if (Object.keys(value).some(key => !['data-root', 'log-driver', 'log-opts', 'live-restore', 'no-new-privileges', 'icc'].includes(key))) return;
      if (['live-restore', 'no-new-privileges', 'icc'].some(key => key in value && typeof value[key] !== 'boolean')) return;
      if ('data-root' in value && (typeof value['data-root'] !== 'string' || !value['data-root'].startsWith('/'))) return;
      if ('log-driver' in value && value['log-driver'] !== 'json-file') return;
      const opts = value['log-opts'];
      if (opts !== undefined && (!opts || typeof opts !== 'object' || Array.isArray(opts) ||
          Object.entries(opts).some(([key, v]) => typeof v !== 'string' ||
            !(key === 'max-file' ? /^[1-9]\d*$/.test(v) : key === 'max-size' && /^[1-9]\d*[kmg]?$/.test(v))))) return;
      return value;
    } catch { return; }
  }

  // Parse only the two forms shown in the guide. Never source an editor buffer.
  function shellSetting(line: string): Action | undefined {
    const alias = line.match(/^alias ([\w.]+)=(['"])([^'"]+)\2$/);
    if (alias) return () => { shortcuts.set(alias[1], alias[3]); return ''; };
    const change = line.match(/^export PATH=(\$PATH:(?:\$HOME)?\/[\w./-]+|\/[\w./-]+:\$PATH)$/);
    if (change) return () => {
      path = change[1].replace('$PATH', path).replace('$HOME', '/home/ops').slice(0, 4096);
      return '';
    };
  }

  function guideAction(raw: string, cmd: string): Action | undefined {
    const aliases = raw.replace(/ comment '[^']+'$/, '');
    if (raw === 'clear') return () => ({ text: '', clear: true });
    if (guide === 'how-to/base-os' && raw === 'ssh KULLANICI@SUNUCU_IP') return () =>
      'Welcome to Ubuntu 24.04.2 LTS (GNU/Linux 6.8.0-55-generic x86_64)\n\n  System load:  0.12              Processes:             116\n  Usage of /:   32.0% of 60.00GB  Users logged in:       1\n  Memory usage: 26%               IPv4 address for ens3: 10.0.1.20\n\nLast login: Mon Jan 12 09:00:10 2026 from 203.0.113.10';
    if (guide === 'how-to/shell-config') {
      const setting = shellSetting(raw);
      if (setting) return setting;
      if (raw === 'nano ~/.bashrc' || raw === 'cat ~/.bashrc') return () => lab.run(raw);
      if (['source ~/.bashrc', '. ~/.bashrc', 'bash -n ~/.bashrc'].includes(raw)) return () => {
        const rows = lab.files.get('/home/ops/.bashrc')!.split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
        const settings = rows.map(shellSetting);
        if (settings.some(step => !step)) return fail('Bu örnekte yalnızca alias ve export PATH satırları destekleniyor.');
        if (!raw.startsWith('bash -n')) for (const step of settings) step!();
        return '';
      };
      if (raw === 'echo $PATH') return () => path;
      if (raw === "echo $PATH | tr ':' '\\n'") return () => path.split(':').join('\n');
      if (raw === 'alias') return () => [...shortcuts].map(([k,v]) => "alias " + k + "='" + v + "'").join('\n');
      const read = raw.match(/^(alias|type) ([\w.]+)$/);
      if (read) return () => {
        const value = shortcuts.get(read[2]);
        if (!value) return fail('bash: ' + raw + ': not found');
        return read[1] === 'type' ? read[2] + " is aliased to '" + value + "'" : raw + "='" + value + "'";
      };
      if (raw === 'diskinfo') return () => shortcuts.get('diskinfo') === 'df -h' ? readings['df -h'] : fail('diskinfo: command not found');
    }
    if (guide === 'security/ssh' && (/^sudo systemctl reload ssh(\.service)?$/.test(raw) ||
        raw === 'ssh -p 2222 kullanici@sunucu-ip')) return () => lab.run(raw);
    if (guide === 'how-to/swap' && (lab.commands.includes(raw) || [
      "echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab", "grep '^/swapfile ' /etc/fstab",
      'sudo findmnt --verify --quiet', 'swapon --show=NAME,TYPE,SIZE', 'swapon --show=NAME,TYPE,SIZE,USED',
      'sudo swapoff /swapfile', 'sudo rm /swapfile', 'sudo sysctl vm.swappiness=10', 'sysctl vm.swappiness',
      "echo 'vm.swappiness=10' | sudo tee -a /etc/sysctl.conf", 'cat /etc/sysctl.conf', "stat -c '%U %G %a' /swapfile",
    ].includes(raw) || ['free -h', 'swapon --show', 'free --human'].includes(cmd))) return () => lab.run(raw);
    if ((guide === 'security/firewall' || guide === 'security/ssh') &&
        (lab.commands.includes(aliases) || /^(ss -lntup|ss -lntp \| grep sshd|ufw delete allow from 203\.0\.113\.10 to any port 22 proto tcp)$/.test(cmd))) return () => lab.run(raw);
    if (guide === 'security/firewall' && cmd === "journalctl -k --since '15 minutes ago' --no-pager | grep 'UFW '") return () =>
      lab.run('sudo ufw status verbose').text.startsWith('Status: active') ?
        'Jan 12 09:14:01 web-01 kernel: [UFW BLOCK] IN=ens3 OUT= SRC=192.0.2.25 DST=10.0.1.20 LEN=60 PROTO=TCP SPT=41256 DPT=8080 SYN' :
        fail('grep · Eşleşme yok (çıkış kodu 1).');
    if (guide === 'how-to/base-os' && cmd === 'timedatectl') return () => lab.run(cmd);
    if (guide === 'how-to/base-os' && cmd === 'timedatectl set-ntp true') return () => {
      const result = lab.run(raw);
      if (!result.error) lab.run('sleep 30');
      return result;
    };
    if (cmd === 'hostname' || cmd === 'hostnamectl --static' || cmd === 'hostname -f') return () => {
      if (guide === 'how-to/base-os') lab.run('hostnamectl --static');
      return host;
    };
    if (cmd === 'hostnamectl') return () => ' Static hostname: ' + host + '\n       Icon name: computer-vm\n         Chassis: vm\n  Virtualization: kvm\nOperating System: Ubuntu 24.04.2 LTS\n          Kernel: Linux 6.8.0-55-generic\n    Architecture: x86-64';
    if (cmd === 'hostnamectl set-hostname prod-api-01') return () => { host = 'prod-api-01'; return ''; };
    if (cmd === 'getent hosts "$(hostname)"') return () => '127.0.1.1       ' + host;
    if (guide === 'how-to/logrotate' && raw === 'sudo logrotate -d /etc/logrotate.d/app')
      return () => 'warning: logrotate in debug mode does nothing except printing debug messages!\nreading config file /etc/logrotate.d/app\nReading state from file: /var/lib/logrotate/status\nHandling 1 logs\nconsidering log /var/log/app/app.log\n  log does not need rotating (log has already been rotated)';
  }

  function performanceAction(cmd: string): Action | undefined {
    if (cmd === 'uptime') return () => ' 09:14:08 up 3 days,  2:14,  1 user,  load average: ' + (cpu ? '7.62, 6.19, 4.08' : '0.12, 0.09, 0.07');
    if (cmd === 'top' || cmd === 'top -H -o %CPU' || cmd === 'top -b -n 1 | head -n 20') return () =>
      'top - 09:14:08 up 3 days,  2:14,  1 user,  load average: ' + (cpu ? '7.62, 6.19, 4.08' : '0.12, 0.09, 0.07') +
      '\n%Cpu(s): ' + (cpu ? '88.0 us,  3.0 sy,  0.0 ni,  8.0 id,  1.0 wa' : ' 2.0 us,  1.0 sy,  0.0 ni, 96.0 id,  1.0 wa') +
      '\n\n    PID USER      PR  NI    VIRT    RES    SHR S  %CPU  %MEM     TIME+ COMMAND\n' +
      (cpu ? '   2481 export    20   0  612348 331038   8672 R  94.8   4.1   9:13.12 export-worker\n' : '') +
      '   3342 app       20   0  664112 250904  13904 S   6.2   3.1  11:52.01 portal';
    const vm = cmd.match(/^vmstat 1(?: ([1-6]))?$/);
    if (vm) return () =>
      'procs -----------memory---------- ---swap-- -----io---- -system-- ------cpu-----\n' +
      ' r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st\n' +
      Array.from({length: Number(vm[1] ?? 3)}, (_, i) =>
        (io ? ' 1  6' : cpu ? ' 8  0' : ' 1  0') + '      0 ' + (1363140 - 16 * i) + '  88400 4699200  0    0  ' +
        (io ? '1256 35840 3221 3541  7  4 21 68  0' : '  12    32  321  602 ' + (cpu ? '88  3  8  1  0' : ' 2  1 96  1  0'))).join('\n');
    if (cmd === 'systemctl list-units --type=service --state=running' || cmd === 'systemctl list-units --type=service --all')
      return () => ['  UNIT                       LOAD   ACTIVE SUB     DESCRIPTION',
        ...[...running].map(name => '  ' + (name + '.service').padEnd(27) + 'loaded active running ' + name),
        '', running.size + ' loaded units listed.'].join('\n');
    if (/^ps -eo pid,ppid,cmd,%cpu,%mem --sort=-%cpu \| head -(10|20)$/.test(cmd)) return () =>
      '    PID    PPID CMD                         %CPU %MEM\n' +
      (cpu ? '   2481       1 /opt/export-worker           352  4.1\n' : '') +
      '   3342       1 /opt/portal                 11.2  3.1\n    863       1 /usr/sbin/sshd -D            0.0  0.1\n      1       0 /sbin/init                   0.0  0.2';
    if (cmd === 'pidstat -u 1 5') return () => 'Linux 6.8.0-55-generic (' + host + ')   01/12/26   _x86_64_   (4 CPU)\n\n09:14:08 UID       PID    %usr %system %guest   %wait    %CPU CPU Command\n' +
      Array.from({length: 5}, (_, i) => '09:14:' + String(9 + i).padStart(2, '0') + (cpu ? ' 1001     2481  ' : ' 1002     3342  ') + (cpu ? 342 + i : 2 + i).toFixed(2).padStart(6) + '    6.00   0.00    0.00  ' + (cpu ? 348 + i : 8 + i).toFixed(2).padStart(6) + (cpu ? '   2 export-worker' : '   1 portal')).join('\n');
  }

  function incidentAction(cmd: string): Action | undefined {
    if (worker) {
      if (cmd === 'systemctl stop export-worker' || cmd === 'systemctl restart export-worker')
        return () => { cpu = cmd.includes('restart'); return ''; };
      if (cmd === 'systemctl status export-worker --no-pager') return () => cpu ?
        '● export-worker.service - Report export worker\n     Active: active (running)\n   Main PID: 2481 (export-worker)\n      Tasks: 4' :
        fail('○ export-worker.service - Report export worker\n     Active: inactive (dead)');
      if (cmd === 'journalctl -u export-worker --since "30 min ago" --no-pager') return () =>
        'Jan 12 09:12:04 ' + host + ' export-worker[2481]: batch started, workers=4\n' +
        (cpu ? 'Jan 12 09:14:08 ' + host + ' export-worker[2481]: cpu=352% queue_age=4s p95=920ms' :
          'Jan 12 09:14:08 ' + host + ' systemd[1]: Stopped export-worker.service.');
      if (cmd === "dmesg -T | rg -i 'soft lockup|hung task|rcu'") return () =>
        '[Fri Jan  9 07:00:00 2026] rcu: Preemptible hierarchical RCU implementation.';
    }
    if (outage) {
      const up = () => orders === 'active';
      const config = () => lab.files.get(workshop.file)?.trim() ?? '';
      if (cmd === 'systemctl is-enabled orders') return () => 'enabled';
      if (cmd === 'systemctl is-active orders') return () => up() ? orders : fail(orders);
      if (cmd === 'systemctl status orders --no-pager') return () => {
        const text = 'orders.service - Orders API\n     Loaded: loaded (/etc/systemd/system/orders.service; enabled)\n     Active: ';
        if (up()) return '● ' + text + 'active (running)\n   Main PID: 3842 (orders)';
        return fail(orders === 'inactive' ? '○ ' + text + 'inactive (dead)' :
          '× ' + text + 'failed (Result: exit-code)\n    Process: 3841 ExecStart=/opt/orders/old/start.sh (code=exited, status=203/EXEC)');
      };
      if (cmd === 'systemctl cat orders') return () =>
        '# /etc/systemd/system/orders.service\n[Unit]\nDescription=Orders API\nAfter=network.target\n\n[Service]\nUser=orders\nExecStart=/opt/orders/old/start.sh' +
        (config() ? '\n\n# ' + workshop.file + '\n' + config() : '');
      if (cmd === 'systemctl list-dependencies orders --plain') return () => 'orders.service\n  -.mount\n  system.slice\n  sysinit.target';
      if (cmd === 'systemctl stop orders') return () => { orders = 'inactive'; return ''; };
      if (cmd === 'systemctl daemon-reload') return () => {
        unitLoaded = config() === workshop.target;
        return '';
      };
      if (/^systemctl restart orders(\.service)?$/.test(cmd)) return () => {
        orders = unitLoaded ? 'active' : 'failed';
        return up() ? '' : fail('Job for orders.service failed. See "journalctl -xeu orders.service" for details.');
      };
      if (/^journalctl -u orders --since "30 min ago" --no-pager( \| tail -n 50)?$/.test(cmd)) return () =>
        'Jan 12 09:13:52 ' + host + ' systemd[3841]: orders.service: Failed to locate executable /opt/orders/old/start.sh: No such file or directory\n' +
        'Jan 12 09:13:52 ' + host + ' systemd[1]: orders.service: Main process exited, code=exited, status=203/EXEC' +
        (up() ? '\nJan 12 09:14:08 ' + host + ' systemd[1]: Started orders.service - Orders API.' : '');
      if (cmd === "ss -tulpn | rg ':4200\\b'") return () => up() ?
        'tcp  LISTEN 0  511  127.0.0.1:4200  0.0.0.0:*' : fail('rg · Eşleşme yok (çıkış kodu 1).');
      if (/^curl -fsS http:\/\/127\.0\.0\.1:4200\/(healthz|readyz)$/.test(cmd)) return () =>
        up() ? 'ok' : fail('curl: (7) Failed to connect to 127.0.0.1 port 4200: Connection refused');
    }
  }

  function diagnosticAction(raw: string, cmd: string): Action | undefined {
    if (cmd === 'ps aux --sort=-%cpu | head' || cmd === 'ps aux --sort=-%mem | head') return () =>
      'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\n' +
      'app         3342 11.2  3.1 664112 250904 ?       Sl   07:28  11:52 /opt/portal\n' +
      'root           1  0.0  0.2  22732 14384 ?        Ss   Jan09   0:07 /sbin/init';
    if (disk && /^(df -[hi]T?|lsof |du )/.test(cmd)) {
      if (['df -hT','df -h','sudo lsof +L1','sudo du -xsh /var/log'].includes(raw)) return () => lab.run(raw);
      if (cmd === 'df -h /var/log' || cmd === 'df -i /var/log') return () => lab.run(cmd);
      if (cmd === 'df -h /var') return () => 'Filesystem      Size  Used Avail Use% Mounted on\n/dev/vda2        60G   18G   39G  32% /';
      if (cmd === 'du -xhd1 /var/log | sort -h') return () => '12M     /var/log/apt\n152M    /var/log/journal\n5.8G    /var/log/shipper\n6.0G    /var/log';
    }
    if (/^ss -(lntup|tulpn|lntp|tlpn|tlnp|lntu|ltunp|ltnp)$/.test(cmd)) return () =>
      'Netid State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n' +
      [['127.0.0.53', 53, 'systemd-resolve', 651], ['0.0.0.0', 22, 'sshd', 863],
        ...(running.has('nginx') ? [['0.0.0.0', 80, 'nginx', 1138], ['0.0.0.0', 443, 'nginx', 1138]] : []),
        ['127.0.0.1', 4000, 'portal', 3342]].map(([addr, port, name, pid]) =>
          'tcp   LISTEN 0      511    ' + (addr + ':' + port).padEnd(18) + ' 0.0.0.0:*' +
          (raw.startsWith('sudo ') && cmd.includes('p') ? '       users:(("' + name + '",pid=' + pid + ',fd=6))' : '')).join('\n');
  }

  function serviceAction(raw: string, cmd: string): Action | undefined {
    if (cmd === 'nginx -t' && guide !== 'how-to/reverse-proxy')
      return () => { nginxChecked = true; return nginxTest; };
    if (cmd === 'sshd -t') return () => { sshChecked = true; return ''; };
    if (cmd === 'systemctl daemon-reload') return () => '';
    if (guide === 'how-to/docker' && cmd === 'dockerd --validate --config-file=' + daemon)
      return () => dockerConfig() ? 'configuration OK' : fail('unable to configure the Docker daemon with file ' + daemon + ': invalid configuration');
    const system = cmd.match(/^systemctl (status|is-active|is-enabled|start|stop|restart|reload|reload-or-restart|enable --now|disable --now) (nginx|ssh|sshd|docker|cron|systemd-timesyncd|app)(?:\.service)?(?: --no-pager)?(?: -l)?$/);
    if (system && /^(stop|disable)/.test(system[1]) && system[2].startsWith('ssh')) return;
    if (system && !(guide === 'how-to/reverse-proxy' && lab.commands.includes(raw))) return () => {
      const [, operation, name] = system;
      const unit = name === 'sshd' ? 'ssh' : name;
      const active = running.has(unit);
      if (operation === 'is-enabled') return enabled.has(unit) ? 'enabled' : fail('disabled');
      if (operation === 'is-active') return active ? 'active' : fail('inactive');
      if (operation === 'status') {
        const text = (active ? '● ' : '○ ') + unit + '.service - ' + (unit === 'nginx' ? 'A high performance web server and a reverse proxy server' : unit) +
          '\n     Loaded: loaded (' + (unit === 'app' ? '/etc' : '/usr/lib') + '/systemd/system/' + unit + '.service; ' +
          (enabled.has(unit) ? 'enabled' : 'disabled') + '; preset: enabled)\n     Active: ' +
          (active ? 'active (running) since Mon 2026-01-12 09:00:10 UTC; 13min ago\n   Main PID: ' + (unit === 'nginx' ? 1138 : unit === 'ssh' ? 863 : 1532) + ' (' + unit + ')' : 'inactive (dead)');
        return active ? text : fail(text);
      }
      if (operation.includes('reload') || operation === 'restart') {
        if (unit === 'nginx' && !nginxChecked) return fail('Önce sudo nginx -t ile yapılandırmayı denetle.');
        if (unit === 'ssh' && !sshChecked) return fail('Önce sudo sshd -t ile yapılandırmayı denetle.');
        if (operation === 'reload' && !active) return fail(unit + '.service is not active, cannot reload.');
        if (unit === 'docker' && guide === 'how-to/docker') {
          const config = dockerConfig();
          if (!config) return fail('Job for docker.service failed.\nSee "systemctl status docker.service" and "journalctl -xeu docker.service" for details.');
          dockerRoot = config['data-root'] ?? '/var/lib/docker';
        }
      }
      if (operation === 'enable --now') enabled.add(unit);
      if (operation === 'disable --now') enabled.delete(unit);
      if (operation === 'stop' || operation === 'disable --now') running.delete(unit);
      else running.add(unit);
      return '';
    };
    if (/^systemctl show -p (MainPID -p Restart -p NRestarts|NRestarts -p Restart) app$/.test(cmd)) return () =>
      (cmd.includes('MainPID') ? 'MainPID=' + (running.has('app') ? '1532' : '0') + '\n' : '') + 'Restart=on-failure\nNRestarts=0';
    if (/^journalctl -u app (-f|(?:-b|-n (?:50|100)) --no-pager)$/.test(cmd)) return () =>
      'Jan 12 09:00:10 ' + host + ' systemd[1]: Started app.service - App Service.\n' +
      'Jan 12 09:00:11 ' + host + ' app[1532]: Listening on 127.0.0.1:8080' +
      (running.has('app') ? '' : '\nJan 12 09:14:08 ' + host + ' systemd[1]: Stopped app.service - App Service.');
  }

  function packageAction(cmd: string): Action | undefined {
    if (/^apt(-get)? update$/.test(cmd)) return () =>
      'Hit:1 http://archive.ubuntu.com/ubuntu noble InRelease\nHit:2 http://archive.ubuntu.com/ubuntu noble-updates InRelease\nHit:3 http://security.ubuntu.com/ubuntu noble-security InRelease\nReading package lists... Done' +
      (cmd === 'apt update' ? '\nBuilding dependency tree... Done\nReading state information... Done\nAll packages are up to date.' : '');
    if (/^apt(-get)? (full-upgrade|upgrade|autoremove)( -y| --purge)?$/.test(cmd)) return () =>
      'Reading package lists... Done\nBuilding dependency tree... Done\nReading state information... Done\n0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.';
    if (cmd === 'apt clean' || cmd === 'apt autoclean') return () => '';
    if (cmd === 'command -v tree') return () => packages.has('tree') ? '/usr/bin/tree' : fail('Çıkış kodu 1 · tree kurulu değil.');
    if (cmd === 'dpkg -s tree') return () => packages.has('tree') ?
      'Package: tree\nStatus: install ok installed\nArchitecture: amd64\nVersion: 2.1.1-2ubuntu3' :
      fail("dpkg-query: package 'tree' is not installed and no information is available");
    if (cmd === 'apt-cache policy tree') return () => 'tree:\n  Installed: ' + (packages.has('tree') ? '2.1.1-2ubuntu3' : '(none)') + '\n  Candidate: 2.1.1-2ubuntu3';
    if (cmd === 'apt-get -s install tree') return () => packages.has('tree') ? 'tree is already the newest version.' :
      'The following NEW packages will be installed:\n  tree\n0 upgraded, 1 newly installed, 0 to remove and 0 not upgraded.\nInst tree (2.1.1-2ubuntu3 Ubuntu:24.04/noble [amd64])';
    const install = cmd.match(/^apt(?:-get)? install (?:-y )?([a-z0-9][\w.+-]*(?: [a-z0-9][\w.+-]*)*)(?: -y)?$/);
    if (!install) return;
    const names = [...new Set(install[1].split(' '))];
    if (names.every(pkg => installable.has(pkg))) return () => {
      const fresh = names.filter(pkg => !packages.has(pkg));
      const lines = ['Reading package lists... Done', 'Building dependency tree... Done', 'Reading state information... Done'];
      for (const name of names) if (packages.has(name)) lines.push(name + ' is already the newest version.');
      if (fresh.length) lines.push('The following NEW packages will be installed:', '  ' + fresh.join(' '));
      lines.push('0 upgraded, ' + fresh.length + ' newly installed, 0 to remove and 0 not upgraded.');
      for (const name of fresh) {
        packages.add(name);
        lines.push('Selecting previously unselected package ' + name + '.', 'Unpacking ' + name + ' ...', 'Setting up ' + name + ' ...');
      }
      return lines.join('\n');
    };
  }

  function accountAction(cmd: string): Action | undefined {
    const account = cmd.match(/^(adduser|usermod -aG sudo|id|groups) (aliops|deployer|mehmet|yeni_kullanici)$/);
    if (account) return () => {
      const [, op, name] = account;
      if (op === 'adduser') {
        if (users.has(name)) return fail("fatal: The user '" + name + "' already exists.");
        users.set(name, false);
        return "info: Adding user `" + name + "' ...\ninfo: Creating home directory `/home/" + name + "' ...\ninfo: Copying files from `/etc/skel' ...\npasswd: password updated successfully";
      }
      if (!users.has(name)) return fail(op.split(' ')[0] + ': ' + name + ': no such user');
      if (op === 'usermod -aG sudo') { users.set(name, true); return ''; }
      if (op === 'groups') return name + ' : ' + name + (users.get(name) ? ' sudo' : '');
      const id = (1000 + [...users.keys()].indexOf(name)) + '(' + name + ')';
      return 'uid=' + id + ' gid=' + id + ' groups=' + id + (users.get(name) ? ',27(sudo)' : '');
    };
    if (cmd === 'getent group sudo') return () => 'sudo:x:27:' + [...users.keys()].filter(name => users.get(name)).join(',');
    const user = cmd.match(/ \/home\/(aliops|deployer)\/\.ssh/)?.[1];
    if (!user) return;
    const dir = '/home/' + user + '/.ssh';
    const key = dir + '/authorized_keys';
    const chown = 'chown -R ' + user + ':' + user + ' ' + dir;
    if (!['mkdir -p ' + dir, 'touch ' + key, 'cp /root/.ssh/authorized_keys ' + dir + '/', chown,
        'chmod 700 ' + dir, 'chmod 600 ' + key, 'ls -ld ' + dir, 'ls -ld ' + dir + ' ' + key].includes(cmd)) return;
    return () => {
      if (!users.has(user)) return fail('/home/' + user + ': No such file or directory');
      if (cmd.startsWith('mkdir ') && !sshDirs.has(dir)) sshDirs.set(dir, { owner: 'root', mode: '755' });
      const entry = sshDirs.get(dir);
      if (!entry) return fail(dir + ': No such file or directory');
      if (cmd.startsWith('cp ') || cmd.startsWith('touch ')) entry.key ??= '644';
      if (cmd.endsWith(key) && !entry.key) return fail(key + ': No such file or directory');
      if (cmd === chown) entry.owner = user;
      if (cmd.startsWith('chmod 700 ')) entry.mode = '700';
      if (cmd.startsWith('chmod 600 ')) entry.key = '600';
      if (cmd.startsWith('ls ')) {
        const who = entry.owner + ' ' + entry.owner;
        return (entry.mode === '700' ? 'drwx------' : 'drwxr-xr-x') + ' 2 ' + who + ' 4096 Jan 12 09:14 ' + dir +
          (cmd.endsWith(key) ? '\n' + (entry.key === '600' ? '-rw-------' : '-rw-r--r--') + ' 1 ' + who + ' 94 Jan 12 09:14 ' + key : '');
      }
      return '';
    };
  }

  function fileAction(cmd: string): Action | undefined {
    const script = cmd.match(/^install -m 0755 (backup-db|maintenance|audit|my-script)\.sh (\/usr\/local\/bin\/\1\.sh)$/);
    if (script) return () => { installedScripts.add(script[2]); return ''; };
    const check = cmd.match(/^(bash -n|shellcheck) ((?:\/usr\/local\/bin\/)?(?:backup-db|maintenance|audit|my-script)\.sh)$/);
    if (check) return () => check[2].startsWith('/') && !installedScripts.has(check[2]) ?
      fail(check[1].split(' ')[0] + ': ' + check[2] + ': No such file or directory') : '';
    const file = cmd.match(/^(ls -l|stat -c "%a %n"|chmod (?:[0-7]{3}|u?\+x)) (dosya.txt|script.sh|config.txt|secret.key|private_dir)$/);
    if (file) return () => {
      const [, op, name] = file;
      const mode = modes.get(name)!;
      if (op.startsWith('stat')) return mode + ' ' + name;
      if (op.startsWith('chmod')) {
        const change = op.slice(6);
        modes.set(name, change.endsWith('+x') ? (parseInt(mode, 8) | (change === '+x' ? 0o111 : 0o100)).toString(8) : change);
        return '';
      }
      const bits = [...mode].map(n => ['---','--x','-w-','-wx','r--','r-x','rw-','rwx'][+n]).join('');
      return (name === 'private_dir' ? 'd' : '-') + bits + ' 1 ops ops 1234 Jan 12 09:00 ' + name;
    };
  }

  function dockerAction(cmd: string): Action | undefined {
    if (cmd === 'docker compose config --quiet' || cmd === 'docker compose config -q') return () => '';
    if (cmd === 'docker compose ps --services') return () => [...compose].join('\n');
    if (cmd === "docker ps --format 'table {{.Names}}\\t{{.Status}}'") return () =>
      ['NAMES          STATUS', ...[...compose].map(name => ('orders-' + name + '-1').padEnd(15) + 'Up 1 minute (healthy)')].join('\n');
    if (cmd === 'docker logs --tail 100 orders-web-1') return () =>
      compose.has('web') ? 'Listening on http://0.0.0.0:8080\nGET /healthz 200 2ms' : fail('Error: No such container: orders-web-1');
    if (cmd === 'docker restart orders-web-1') return () => { compose.add('web'); return 'orders-web-1'; };
    if (cmd === 'docker ps' || cmd === 'docker ps -a') return () =>
      ['CONTAINER ID   IMAGE            COMMAND       STATUS                  PORTS                        NAMES', ...[...compose].map(s =>
        s === 'db' ? '1be63a974daf   postgres:16      "postgres"    Up 1 minute (healthy)   5432/tcp                     orders-db-1' :
          'ab2a89b163b7   orders-web:1.4   "/app/web"    Up 1 minute (healthy)   127.0.0.1:4000->8080/tcp     orders-web-1')].join('\n');
    if (cmd === 'docker inspect -f \'{{json .HostConfig.PortBindings}}\' "$(docker compose ps -q db)"')
      return () => compose.has('db') ? '{}' : fail('Error: No such object: db');
    if (cmd === 'docker compose ps') return () =>
      ['NAME          IMAGE           SERVICE   STATUS                   PORTS', ...[...compose].map(s =>
        ('orders-' + s + '-1').padEnd(14) + (s === 'db' ? 'postgres:16     db        Up 1 minute (healthy)    5432/tcp' :
          'orders-web:1.4  web       Up 1 minute (healthy)    127.0.0.1:4000->8080/tcp'))].join('\n');
    if (/^docker compose (up -d(?: --wait| --build| web db)?|stop|down|stop web|start web|restart web)$/.test(cmd)) return () => {
      const stop = cmd.includes('stop') || cmd.endsWith('down');
      const services = cmd.endsWith(' web') ? ['web'] : ['db', 'web'];
      return '[+] Running ' + services.length + '/' + services.length + '\n' + services.map(name => {
        if (stop) compose.delete(name);
        else compose.add(name);
        return ' ✔ Container orders-' + name + '-1  ' + (cmd.endsWith('down') ? 'Removed' : stop ? 'Stopped' : cmd.endsWith('--wait') ? 'Healthy' : 'Started');
      }).join('\n');
    };
    if (/^docker compose logs( -f| --tail=100)?( web)?$/.test(cmd)) return () =>
      compose.has('web') ? 'web-1  | Listening on http://0.0.0.0:8080\nweb-1  | GET /healthz 200 2ms' : '';
    if (cmd === 'docker compose exec proxy nginx -t') return () => nginxTest;
    if (cmd === 'docker info --format \'{{.DockerRootDir}}\'') return () => dockerRoot;
    if (cmd === 'docker info | grep "Docker Root Dir"') return () => ' Docker Root Dir: ' + dockerRoot;
    const build = cmd.match(/^(?:DOCKER_BUILDKIT=1 )?docker build -t (my-react-app|myapp) \.$/);
    if (build) return () => '[+] Building 4.1s (12/12) FINISHED\n => [internal] load build definition from Dockerfile\n => exporting to image\n => => naming to docker.io/library/' + build[1];
  }

  function action(raw: string): Action | undefined {
    const cmd = raw.replace(/^sudo /, '');
    const match = guideAction(raw, cmd) ??
      performanceAction(cmd) ??
      incidentAction(cmd) ??
      diagnosticAction(raw, cmd) ??
      serviceAction(raw, cmd) ??
      packageAction(cmd) ??
      accountAction(cmd) ??
      fileAction(cmd) ??
      dockerAction(cmd);
    if (match) return match;
    // Workshop setup, grading and completion rules belong to the separate exercise.
    if (lab.commands.includes(raw) && (!workshop || workshop.verify.some(([name]) => name === raw) ||
        /^(sudo )?(cat|nano) /.test(raw))) return () => lab.run(raw);
    if (Object.hasOwn(examples, raw)) return () => examples[raw];
    if (Object.hasOwn(readings, raw)) return () => readings[raw];
    if (Object.hasOwn(readings, cmd)) return () => readings[cmd];
  }

  function resolve(command: string) {
    command = expand(command);
    const single = action(command);
    if (single) return [single];
    const parts = command.split(/\s+&&\s+/);
    if (parts.length < 2 || parts.some(part => /^(sudo )?nano /.test(part))) return [];
    const actions = parts.map(action);
    return actions.every((step): step is Action => !!step) ? actions : [];
  }

  return {
    files: lab.files,
    expand,
    host: () => host,
    supports: (command: string) => !!resolve(command).length,
    run(raw: string): Output {
      const command = raw.trim();
      if (command === 'help') {
        const options = new Set([...commands, ...Object.keys(examples), ...lab.commands, 'whoami', 'hostname', 'pwd', 'uname -r', 'uptime', 'free -h', 'df -h']);
        return { text: [...options].filter(option => resolve(option).length).join('\n') };
      }
      const actions = resolve(command);
      if (!actions.length) return fail('Bu komut henüz simülasyonda yok. Örnekler için help yaz.');
      const lines = [];
      for (const step of actions) {
        const result = step();
        if (typeof result === 'string') { if (result) lines.push(result); }
        else if (result.error || result.edit || result.clear) return { ...result, text: [...lines, result.text].join('\n') };
        else if (result.text) lines.push(result.text);
      }
      return { text: lines.join('\n') };
    },
  };
}

// Build the index from documented lines, never by evaluating Markdown or running a command.
export function guideCommands(guide: string, body: string, scenarios: import('./scenarios').Scenario[]) {
  const lines = new Set(body.replace(/&&[ \t]*\r?\n[ \t]*/g, '&& ').split('\n')
    .map(line => line.trim().replace(/\s+#.*$/, '')).filter(Boolean));
  const samples = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const scenario of scenarios) {
    if (![scenario.relatedGuide].flat().includes(guide)) continue;
    for (const step of scenario.steps) {
      if (!('acceptedCommands' in step) || step.type === 'answer') continue;
      for (const command of step.acceptedCommands) {
        if (!lines.has(command)) continue;
        const out = step.outputByCommand?.[command] ?? step.expectedOutput;
        if (samples.has(command) && samples.get(command) !== out) ambiguous.add(command);
        samples.set(command, out);
      }
    }
  }
  for (const key of ambiguous) samples.delete(key);
  const examples = Object.fromEntries(samples);
  const shell = ubuntu(guide, examples);
  return { commands: [...lines].filter(line => shell.supports(line)), examples };
}
