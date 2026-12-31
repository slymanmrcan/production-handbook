import { auditHeader, commandLines, sysctlHeader } from './inline-lines.ts';
import { linuxFiles } from './ubuntu-files.ts';
import { dockerPackages, dockerSession, rootlessPackages } from './ubuntu-docker.ts';
import { appArmorSession, auditSession, twoFactorSession } from './ubuntu-security.ts';
import { sysctlSession } from './ubuntu-sysctl.ts';
import { wgUnit, wireguardSession } from './ubuntu-wireguard.ts';
import { trivyImage, trivySession, trivyVersion } from './ubuntu-trivy.ts';
import { bouncer, crowdsecSession, falcoSession, falcoUnit } from './ubuntu-monitoring.ts';
import { auditTools, scapPackages } from './ubuntu-audits.ts';
import { chronySession, firstBoot, compilerTools, limitsSession, tempMount } from './ubuntu-host.ts';
import { bastionSession, sshguardSession } from './ubuntu-access.ts';
import { benchSession, secretsSession } from './ubuntu-reports.ts';
import { cowrieSession, wazuhSession } from './ubuntu-events.ts';
import { createLab } from './lab.ts';
import { fail, guard, type Output } from './labs/common.ts';
import { netplanSession, portChecks } from './ubuntu-network.ts';
import { recipeSession } from './ubuntu-recipes.ts';
import { runbookSession } from './ubuntu-runbooks.ts';
import { diagnosticSession } from './ubuntu-diagnostics.ts';
import { recoverySession } from './ubuntu-recovery.ts';
import { scriptSession } from './ubuntu-scripts.ts';
import { observabilitySession } from './ubuntu-observability.ts';
import { deliverySession } from './ubuntu-delivery.ts';
import { storageSession } from './ubuntu-storage.ts';
import { cloudSession } from './ubuntu-cloud.ts';
import { readings } from './ubuntu-outputs.ts';
import { workshops } from './workshops.ts';

const nginxTest = 'nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful';
const installable = new Set([
  'nginx', 'ufw', 'curl', 'wget', 'git', 'ca-certificates', 'gnupg', 'chrony', 'needrestart', 'tree', 'jq', 'sysstat',
  'fail2ban', 'unattended-upgrades', 'apt-listchanges', 'lynis', 'aide', 'libpam-google-authenticator', 'apt-transport-https',
  ...dockerPackages, ...rootlessPackages, ...scapPackages, 'certbot', 'trivy', 'crowdsec', bouncer + '-nftables', 'falco',
  'docker.io','docker-compose','docker-compose-v2','docker-doc','podman-docker','containerd','runc',
  'snapd','btop','dialog','vim','nano','unzip','zip','ncdu','tmux','screen','at','cpulimit','rkhunter','restic',
  'prometheus-node-exporter','sshguard','clamav','clamav-freshclam','update-notifier-common','testssl.sh',
  'apparmor','apparmor-utils','apparmor-profiles','auditd','audispd-plugins','wireguard-tools','netdata',
  'python3-certbot-nginx', 'python3-venv', 'acl', 'lvm2', 'parted', 'netcat-openbsd', 'htop', 'lsof', 'dnsutils', 'logrotate', 'timeshift', 'wireguard', 'rsync', 'ripgrep', 'net-tools',
]);
const servicePackages = new Map([
  ['crowdsec','crowdsec'], [bouncer + '-nftables',bouncer], ['falco',falcoUnit],
  ['docker-ce','docker'], ['nginx','nginx'], ['fail2ban','fail2ban'], ['chrony','chrony'], ['at','atd'],
  ['prometheus-node-exporter','prometheus-node-exporter'], ['auditd','auditd'], ['sshguard','sshguard'],
  ['netdata','netdata'], ['clamav-freshclam','clamav-freshclam'], ['apparmor','apparmor'], ['snapd','snapd'],
]);
const versions = new Map([['tree','2.1.1-2ubuntu3'],['nginx','1.24.0-2ubuntu7'],['docker-ce','5:28.1.1-1~ubuntu.24.04~noble'],
  ['trivy',trivyVersion],['falco','0.0.0+lab'],['crowdsec','0.0.0+lab'],[bouncer + '-nftables','0.0.0+lab']]);
const executables = new Set(['tree','nginx','curl','docker','wget','git','ufw','jq','needrestart','nano','vim','htop','restic','tmux','rsync','zip','unzip','timeshift','trivy','wg','wg-quick']);
type Action = () => string | Output;

export function ubuntu(guide: string, examples: Record<string, string> = {}, commands: Iterable<string> = [], auditScript?: string) {
  const lab = createLab(guide);
  const firewall = guide === 'checklists/server-first-setup' || guide === 'how-to/port-checks' ?
    createLab('security/firewall') : guide === 'security/firewall' || guide === 'security/ssh' ? lab : undefined;
  const workshop = workshops[guide];
  let host = guide === 'how-to/disaster-recovery-drill' ? 'dr-lab' : 'web-01';
  let nginxChecked = '', sshChecked = '', sshPort = 22;
  const nginxPath = '/etc/nginx/nginx.conf';
  const nginxDefault = 'events {}\nhttp { include /etc/nginx/sites-enabled/*; }\n';
  const fs = linuxFiles(guide, lab.files);
  if (guide === 'how-to/disaster-recovery-drill') lab.files.set('/etc/hosts','127.0.0.1 localhost\n127.0.1.1 dr-lab\n');
  fs.fixture(nginxPath,nginxDefault);
  if (guide === 'how-to/cron') fs.fixture('/root/scripts/backup-db.sh','# Sanal yedekleme betiği\n',0o700);
  if (guide === 'security/fail2ban' || guide === 'security/wireguard' || guide === 'runbooks/ssh-lockout') {
    sshPort = 2222;
    lab.files.set('/etc/ssh/sshd_config', 'Port 2222\nPermitRootLogin no\nPasswordAuthentication no\n');
  }
  const setup = ['how-to/docker','how-to/package-management','how-to/base-os','how-to/cloud-init'].includes(guide);
  const packages = new Set(['ca-certificates','curl','ufw','gnupg','git','wget','snapd','nginx','nano','jq']);
  const running = new Set(['nginx','ssh','cron','systemd-timesyncd','systemd-resolved','systemd-journald','app','snapd']);
  if (!setup) {
    packages.add('needrestart');
    packages.add('restic');
    for (const pkg of dockerPackages) packages.add(pkg);
    running.add('docker');
  }
  if (!setup || guide === 'how-to/docker') {
    fs.groups.set('docker', 999);
    if (!['checklists/server-first-setup','scripts/library/bootstrap','scripts/library/audit'].includes(guide)) fs.users.get('ops')!.groups.add('docker');
  }
  if (guide === 'how-to/file-permissions' || guide === 'how-to/systemd-service') running.delete('app');
  if (guide === 'how-to/tls') {
    packages.add('certbot');
    packages.add('dnsutils');
  }
  const proxy = guide === 'how-to/reverse-proxy';
  const site = guide === 'how-to/nginx';
  const gateway = ['security/docker-gateway','architecture/overview','checklists/app-launch','checklists/prod-ready','scripts/automation','ai-dev','ai-dev/infra-context','ai-dev/context-templates','ai-dev/ai-audit-gates','troubleshooting/cheat-sheet'].includes(guide);
  const cowrie = guide === 'security/cowrie-analysis' || guide === 'security/tarpit';
  if (gateway || cowrie || guide === 'security/bastion') {
    running.delete('app');
    running.delete('nginx');
    packages.delete('nginx');
  }
  if (guide === 'security/bastion') {
    running.delete('docker');
    for (const pkg of dockerPackages) packages.delete(pkg);
  }
  if (guide === 'security/apparmor') {
    packages.add('apparmor');
    packages.add('auditd');
    running.add('auditd');
    running.add('apparmor');
  }
  if (guide === 'security/falco') {
    packages.add('falco');
    running.add(falcoUnit);
  }
  if (guide === 'security/advanced-tools' || guide === 'security/wazuh') running.add('wazuh-agent');
  if (guide === 'security/resource-limits') running.add('myapp');
  if (guide === 'security/docker') packages.add('trivy');
  if (guide === 'security/monitoring') running.add('alertmanager');
  if (guide === 'security/advanced-tools' || guide === 'security/resource-limits') packages.add('lynis');
  if (guide === 'security/compliance' || guide === 'security/tmp-hardening') packages.add('ripgrep');
  if (guide === 'security/services' || guide === 'security/service-glossary') {
    for (const name of ['cups','cups.socket','cups-browsed','bluetooth','ModemManager','udisks2','snapd.socket','rpcbind','rpcbind.socket','postfix'])
      running.add(name);
  }
  if (guide === 'how-to/cloud-init') running.add('cloud-final');
  const recovery = recoverySession(guide,lab.files,fs,packages,running);
  const scripts = scriptSession(guide,lab.files,fs,packages,running,() => host);
  const observation = observabilitySession(guide,lab.files,fs,packages,running);
  const recipe = recipeSession(guide,lab.files,fs,packages,running);
  const incident = runbookSession(guide,lab,fs,packages,running);
  const diagnostics = diagnosticSession(guide,lab.files,fs,packages,running);
  // These guides own the complete inline state, including unavailable services.
  if (recovery || observation || recipe || diagnostics || incident || scripts || guide.startsWith('checklists/')) examples = {};
  const units = new Set([...running, 'app', 'cups', 'bluetooth', 'avahi-daemon']);
  const enabled = new Set(running);
  const masked = new Set<string>(), failed = new Set<string>(), holds = new Set<string>();
  const events = new Map<string,string[]>();
  if (guide === 'runbooks' || guide === 'runbooks/service-down') {
    running.delete('orders');
    failed.add('orders');
    events.set('orders',[
      'Jan 12 09:13:52 ' + host + ' systemd[3841]: orders.service: Failed to locate executable /opt/orders/old/start.sh: No such file or directory',
      'Jan 12 09:13:52 ' + host + ' systemd[1]: orders.service: Main process exited, code=exited, status=203/EXEC',
    ]);
  }
  const sudoLog: string[] = [];
  for (const unit of running) record(unit, 'Started');
  if (guide === 'security/monitoring')
    events.get('ssh')!.push('Jan 12 09:14:06 web-01 sshd[1204]: Accepted publickey for ops from 203.0.113.10 port 50814 ssh2');
  const variables = new Map<string,string>();
  const provider = guide.startsWith('cloud/') ? cloudSession(guide,fs,lab.files,packages,variables) : undefined;
  if (provider) examples = {};
  const docker = dockerSession(gateway ? 'security/docker-gateway' : guide, lab.files, fs, packages, running, variables, auditScript);
  const localeFile = '/etc/default/locale';
  fs.fixture(localeFile,'LANG=C.UTF-8\n');
  fs.fixture('/etc/sysctl.conf','');
  fs.fixture('/proc/sys/vm/swappiness','60\n',0o444);
  const cloud = guide === 'how-to/cloud-init' ? firstBoot(fs,running) : undefined;
  const chrony = guide === 'how-to/base-os' ? chronySession(lab.files,fs,packages,running) : undefined;
  const netplan = guide === 'how-to/network-baseline' ? netplanSession(lab.files,fs,packages,running) : undefined;
  const storage = guide === 'how-to/storage-lvm' ? storageSession(lab.files,fs,packages) : undefined;
  const delivery = ['how-to/dockerfile-doc','how-to/cicd-deploy','how-to/sonarqube','how-to/renovate'].includes(guide) ?
    deliverySession(guide,fs,lab.files,packages,running) : undefined;
  const ports = guide === 'how-to/port-checks' || guide === 'reference/commands/network' ?
    portChecks(fs,packages,running,firewall?.run ?? (() => ({text:readings['ufw status verbose']}))) : undefined;
  const sysctl = guide.startsWith('security/') ? sysctlSession(lab.files,fs,packages) : undefined;
  const totp = guide === 'security/2fa' ? twoFactorSession(lab.files,fs,packages) : undefined;
  const armor = guide === 'security/apparmor' ? appArmorSession(lab.files,fs,packages,running) : undefined;
  const audit = guide === 'security/auditd' ? auditSession(lab.files,fs,packages,running) : undefined;
  const vpn = guide === 'security/wireguard' ? wireguardSession(lab.files,fs,packages,running,enabled) : undefined;
  const trivy = guide === 'security/trivy' ? trivySession(lab.files,fs,packages) : undefined;
  const crowdsec = guide === 'security/crowdsec' ? crowdsecSession(lab.files,fs,packages,running) : undefined;
  const falco = guide === 'security/falco' ? falcoSession(lab.files,fs,packages,running,events.get(falcoUnit)!) : undefined;
  const tools = ['security/fim','security/malware','security/compliance','security/lynis','security/advanced-tools','security/resource-limits']
    .includes(guide) ? auditTools(guide,lab.files,fs,packages) : undefined;
  const temp = guide === 'security/tmp-hardening' ? tempMount(lab.files,fs,packages) : undefined;
  const compiler = guide === 'security/compilers' ? compilerTools(lab.files,fs) : undefined;
  const limits = guide === 'security/resource-limits' ? limitsSession(lab.files,fs,packages,running) : undefined;
  const bastion = guide === 'security/bastion' ? bastionSession(lab.files,fs) : undefined;
  const sshguard = guide === 'security/sshguard' ? sshguardSession(lab.files,fs,packages,running) : undefined;
  const secrets = ['security/secrets','ai-dev/app-contracts','ai-dev/ai-audit-gates'].includes(guide) ? secretsSession(lab.files,fs,packages,running) : undefined;
  const bench = guide === 'security/docker-bench' ? benchSession(lab.files,fs,packages,running) : undefined;
  const honeypot = cowrie ? cowrieSession(lab.files,fs,packages,variables) : undefined;
  const wazuh = guide === 'security/wazuh' ? wazuhSession(lab.files,fs,packages,running) : undefined;
  let lastExit = 0;
  const unitPath = '/etc/systemd/system/app.service';
  const serviceGuide = guide === 'how-to/systemd-service';
  const initialUnit = serviceGuide ? lab.files.get(unitPath)!.replaceAll('=deployer','=app') : '';
  if (serviceGuide) lab.files.set(unitPath,initialUnit);
  let checkedUnit = '', loadedUnit = initialUnit;
  const locales = new Set(['C.UTF-8']);
  const worker = guide === 'runbooks/cpu-spike';
  const outage = guide === 'runbooks/service-down';
  let path = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin';
  const shortcuts = new Map([['ll', 'ls -lah']]);

  function expand(command: string) {
    if (secrets) return command.replace('/proc/<PID>/environ','/proc/3342/environ');
    if (guide === 'security/fim') return command.replace('aide.db.$(date +%F)','aide.db.2026-01-12');
    if (guide === 'security/docker' && /^(?:sudo )?docker inspect <container> /.test(command))
      return command.replace('<container>', 'report-worker');
    if (guide === 'security/docker' && command.startsWith('ps -eo user,uid,pid,comm '))
      return command.replace('<process_name>','report-worker');
    if (sysctl) return command.replaceAll('~/sysctl-backup-$(date +%Y%m%d).conf','~/sysctl-backup-20260112.conf');
    if (guide === 'how-to/docker-compose') return command.replaceAll('<container_id>','orders-web-1')
      .replaceAll('<volume_name>','orders_pgdata').replaceAll('<network_name>','orders_default');
    if (!worker && !outage) return command;
    return command.replaceAll('<service>', worker ? 'export-worker' : 'orders')
      .replaceAll('<port>', worker ? '4000' : '4200').replaceAll('<batch-job>', 'export-worker')
      .replaceAll('<pid>', '2481').replaceAll('<container>', 'orders-web-1');
  }

  // Shell settings are data. Only substitute named simulation variables.
  function variable(name: string) {
    return name === 'PATH' ? path : name === 'HOME' ? fs.home() : name === 'USER' ? fs.user() :
      name === 'PWD' ? fs.cwd() : variables.get(name) ?? '';
  }
  function shellSetting(line: string): Action | undefined {
    const setting = line.match(/^export ([A-Z_][A-Z0-9_]*)=(?:([\w.:/$-]+)|"([\w.:/$-]+)")$/);
    if (setting) return () => {
      const value = (setting[2] ?? setting[3]).replace(/\$(\w+)/g, (_, name) => variable(name)).slice(0,4096);
      if (setting[1] === 'PATH') path = value;
      if (setting[1] !== 'PATH' || provider) variables.set(setting[1],value);
      return '';
    };
    const alias = line.match(/^alias ([\w.]+)=(['"])([^'"]+)\2$/);
    if (alias) return () => { shortcuts.set(alias[1], alias[3]); return ''; };
  }

  function guideAction(raw: string, cmd: string): Action | undefined {
    if (guide === 'how-to/tls' && (lab.commands.includes(raw) || [
      'sudo certbot renew --dry-run','systemctl is-active certbot.timer','sudo systemctl disable --now certbot.timer',
    ].includes(raw)) && /^(certbot |dig |curl |systemctl .*certbot)/.test(cmd)) return () => {
      if (cmd.startsWith('dig ') && !packages.has('dnsutils')) return fail('dig: command not found',127);
      if (cmd.includes('certbot') && !packages.has('certbot')) return fail('Simülasyon · Certbot paketi kurulu değil.');
      if (!running.has('nginx') && (cmd.startsWith('curl ') || cmd.startsWith('certbot renew') || cmd.startsWith('systemctl enable')))
        return cmd.startsWith('curl ') ? fail('curl: (7) Failed to connect to docs.example.com port 80',7) :
          guard('HTTP-01 için Nginx çalışmalı.');
      return lab.run(raw);
    };
    if (guide === 'how-to/cron') {
      if (raw === 'crontab -l' || raw === 'date -u' || raw === 'sudo journalctl -u cron -n 1 --no-pager' ||
          raw === 'sudo tail -n 2 /var/log/backup.log')
        return () => lab.run(raw);
      if (raw === 'sleep 120') return () => {
        if (!running.has('cron')) return guard('Cron servisi çalışmıyor. Sanal saati ilerletmeden önce servisi kontrol et.');
        const entry = fs.entries.get('/etc/cron.d/app-backup');
        if (!entry || entry.owner !== 'root' || (entry.mode & 0o022)) return guard('Görev dosyasının sahibini ve yazma izinlerini kontrol et.');
        const script = fs.entries.get('/root/scripts/backup-db.sh');
        if (!script || script.dir || script.owner !== 'root' || (script.mode & 0o022))
          return guard('Yedekleme betiğinin yolunu, sahibini ve yazma izinlerini kontrol et.');
        return lab.run(raw);
      };
    }
    if (site && (raw === 'sudo rm /etc/nginx/sites-enabled/status.conf' ||
        (lab.commands.includes(raw) && /^(grep |ln |curl )/.test(cmd) && raw.includes('status.')))) return () => {
      if (cmd.startsWith('curl ') && !running.has('nginx')) return fail('curl: (7) Failed to connect to status.example.com port ' + (cmd.includes('https://') ? 443 : 80),7);
      return lab.run(raw);
    };
    if (proxy && (raw === 'sudo tail -n 50 /var/log/nginx/error.log' ||
        /^curl -(?:I|fsSI) (?:https:\/\/portal\.example\.com|http:\/\/127\.0\.0\.1:300[01])\/healthz$/.test(cmd))) return () => {
      const external = cmd.startsWith('curl ') && cmd.includes('https://');
      if (external && !running.has('nginx')) return fail('curl: (7) Failed to connect to portal.example.com port 443',7);
      if (cmd.startsWith('curl ') && !running.has('app')) {
        if (!external) return fail('curl: (7) Failed to connect to 127.0.0.1',7);
        return cmd.includes('-f') ? fail('HTTP/2 502\ncurl: (22) The requested URL returned error: 502',22) : 'HTTP/2 502';
      }
      return lab.run(raw);
    };
    if ((trivy || guide === 'security/docker') && cmd.startsWith('trivy image ')) {
      const image = trivyImage(cmd,packages,() => lab.files.get(fs.cwd() + '/trivy.yaml'));
      if (image) return image;
    }
    if (trivy && /^(?:export )?TRIVY_VERSION=[\w.+:~-]*$/.test(raw)) return () => {
      variables.set('TRIVY_VERSION',raw.split('=')[1]);
      return '';
    };
    if (raw === 'clear') return () => ({ text: '', clear: true });
    if (raw === 'echo $?') return () => String(lastExit);
    if (vpn && cmd === 'echo "OK: sshd config valid"') return () => 'OK: sshd config valid';
    if (guide === 'security/docker' || gateway) {
      const format = raw.match(gateway ? /^(NET_FMT|PORT_FMT)='([^']+)'$/ : /^(BEFORE_FMT|AFTER_FMT)='([^']+)'$/);
      if (format) return () => { variables.set(format[1],format[2]); return ''; };
    }
    if (gateway && cmd === 'ssh -N -L 127.0.0.1:8081:127.0.0.1:81 user@sunucu.example.com') return () => {
      if (!running.has('ssh') || sshPort !== 22) return fail('ssh: connect to host sunucu.example.com port 22: Connection refused');
      if (!fs.keyAllowed('ops')) return fail('ops@sunucu.example.com: Permission denied (publickey).');
      return '[Sanal istemci] 127.0.0.1:8081 → ops@sunucu.example.com:22 → 127.0.0.1:81\nSSH tüneli kapatıldı. Panel erişimi sınanmadı.';
    };
    const codeOnly = cmd === "curl -sS -o /dev/null -w '%{http_code}\\n' https://shop.example.com/readyz";
    if (gateway && (codeOnly || cmd === 'curl -fsS https://shop.example.com/readyz')) return () => {
      if (!docker.serving('proxy')) return fail('curl: (7) Failed to connect to shop.example.com port 443' + (codeOnly ? '\n000' : ''),7);
      const status = !docker.serving('api') ? '502' : !docker.serving('postgres') ? '503' : '200';
      if (codeOnly) return status;
      return status === '200' ? '{"ready":true,"database":"ok"}' : fail('curl: (22) The requested URL returned error: ' + status,22);
    };
    if (guide === 'how-to/base-os' && raw === 'ssh KULLANICI@SUNUCU_IP') return () =>
      'Welcome to Ubuntu 24.04.2 LTS (GNU/Linux 6.8.0-55-generic x86_64)\n\n  System load:  0.12              Processes:             116\n  Usage of /:   32.0% of 60.00GB  Users logged in:       1\n  Memory usage: 26%               IPv4 address for ens3: 10.0.1.20\n\nLast login: Mon Jan 12 09:00:10 2026 from 203.0.113.10';
    const echo = cmd.match(/^echo \$(USER|HOME|PATH|PWD|[A-Z_][A-Z0-9_]*)$/);
    if (echo && !['BASH_VERSION','0'].includes(echo[1])) return () => variable(echo[1]);
    if (cmd === 'env' || cmd === 'printenv' || cmd === 'env | grep JAVA') return () => {
      const rows = ['USER','HOME','PATH','PWD',...variables.keys()].map(n => n + '=' + variable(n));
      return cmd.includes('grep') ? rows.filter(r => r.includes('JAVA')).join('\n') || fail('grep · çıkış kodu 1') : rows.join('\n');
    };
    if (guide === 'how-to/shell-config') {
      const setting = shellSetting(raw);
      if (setting) return setting;
      if (['source ~/.bashrc', '. ~/.bashrc', 'bash -n ~/.bashrc'].includes(raw)) return () => {
        const content = fs.fileAction(raw,'cat ~/.bashrc')!();
        if (typeof content !== 'string') return content;
        const rows = content.split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
        const settings = rows.map(shellSetting);
        if (settings.some(step => !step)) return fail('Bu örnekte yalnızca alias ve basit export satırları destekleniyor.');
        if (!raw.startsWith('bash -n')) for (const step of settings) step!();
        return '';
      };
      if (raw === "echo $PATH | tr ':' '\\n'") return () => path.split(':').join('\n');
      if (raw === 'alias') return () => [...shortcuts].map(([k,v]) => "alias " + k + "='" + v + "'").join('\n');
      if (raw === 'unalias diskinfo') return () => shortcuts.delete('diskinfo') ? '' : fail('bash: unalias: diskinfo: not found');
      const read = raw.match(/^(alias|type) ([\w.]+)$/);
      if (read) return () => {
        const value = shortcuts.get(read[2]);
        if (!value) return fail('bash: ' + raw + ': not found');
        return read[1] === 'type' ? read[2] + " is aliased to '" + value + "'" : raw + "='" + value + "'";
      };
      if (raw === 'diskinfo') return () => shortcuts.get('diskinfo') === 'df -h' ? readings['df -h'] : fail('diskinfo: command not found');
    }
    if (guide === 'security/ssh') {
      if (cmd === 'semanage port -a -t ssh_port_t -p tcp 2222') return () =>
        ({ ...fail('semanage: command not found\nBu Ubuntu örneğinde SELinux adımı uygulanmaz.'), exitCode:127 });
      const override = '/etc/systemd/system/ssh.socket.d/override.conf';
      if (cmd === 'systemctl edit ssh.socket') return () => fs.actor(raw) === 'root' ?
        fs.write(override,'root','',false,true) ?? { text:'', edit:override } : fail('Permission denied');
      if (cmd === 'systemctl cat ssh.socket') return () =>
        '# /usr/lib/systemd/system/ssh.socket\n[Socket]\nListenStream=22' +
        (lab.files.has(override) ? '\n\n# ' + override + '\n' + lab.files.get(override) : '');
      if (/^ssh (?:-v )?-p 2222 (?:ops@web-01|kullanici@sunucu-ip|localhost)$/.test(cmd) ||
          cmd === 'systemctl is-active ssh.socket') return () =>
        cmd.startsWith('ssh ') && !cmd.endsWith('localhost') && !fs.keyAllowed('ops') ? fail('ops@web-01: Permission denied (publickey).') : lab.run(cmd);
      if (cmd === 'sshd -t') return () => fs.actor(raw) === 'root' ? lab.run('sudo sshd -t') : fail('sshd: no hostkeys available -- exiting.');
    }
    if (guide === 'security/fail2ban') {
      const client = cmd.match(/^fail2ban-client (-t|--test|reload|status(?: sshd)?|get sshd (?:maxretry|findtime|bantime|ignoreip))$/);
      const nft = cmd === 'nft list ruleset | grep -i fail2ban';
      const rules = nft || /^iptables -S \| grep (?:-F )?f2b(?:-sshd)?$/.test(cmd);
      if (client || rules) return () => {
        if (client && !packages.has('fail2ban')) return fail('fail2ban-client: command not found');
        if (fs.actor(raw) !== 'root') return fail(cmd.split(' ')[0] + ': Permission denied');
        if (!running.has('fail2ban') && !client?.[1].startsWith('-'))
          return fail(rules ? 'grep · çıkış kodu 1' : 'ERROR Failed to access socket path: /var/run/fail2ban/fail2ban.sock. Is fail2ban running?');
        if (nft) return fail('grep · Eşleşme yok (çıkış kodu 1). Bu örnekte iptables -S çıktısındaki f2b-sshd zincirini kontrol et.');
        const result = lab.run('sudo ' + cmd);
        if (!result.error && client?.[1] === 'reload') record('fail2ban','Reloaded');
        return result;
      };
    }
    if (guide === 'security/updates') {
      if (cmd === '/usr/lib/update-notifier/update-motd-updates-available') return () =>
        packages.has('update-notifier-common') ? '0 updates can be applied immediately.' :
          { ...fail(cmd + ': No such file or directory'), exitCode:127 };
      if (/^apt-config dump(?: \| grep (['"]?)[\w:-]+\1)?$/.test(cmd) ||
          /^systemctl (?:is-active|status) apt-daily-upgrade\.timer$/.test(cmd)) return () => lab.run(cmd);
      if (/^unattended-upgrades? --dry-run(?: --debug)?$/.test(cmd)) return () => {
        if (!packages.has('unattended-upgrades')) return fail(cmd.split(' ')[0] + ': command not found');
        if (fs.actor(raw) !== 'root') return fail('You need to be root to run this application');
        const result = lab.run('sudo ' + cmd);
        if (!result.error) fs.write('/var/log/unattended-upgrades/unattended-upgrades.log','root',result.text + '\n',true);
        return result;
      };
    }
    if (guide === 'how-to/swap' && (lab.commands.includes(raw) || /^sudo sysctl vm\.swappiness=\d{1,3}$/.test(raw) || [
      "echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab", "grep '^/swapfile ' /etc/fstab",
      'sudo findmnt --verify --quiet', 'swapon --show=NAME,TYPE,SIZE', 'swapon --show=NAME,TYPE,SIZE,USED',
      'sudo swapoff /swapfile', 'sudo rm /swapfile',
      "echo 'vm.swappiness=10' | sudo tee -a /etc/sysctl.conf", 'cat /etc/sysctl.conf', "stat -c '%U %G %a' /swapfile",
    ].includes(raw) || ['free -h', 'swapon --show', 'free --human'].includes(cmd))) return () => lab.run(raw);
    if (firewall &&
        /^ufw (?:status(?: verbose| numbered)?|show added|default deny incoming|enable|delete \d+|(?:delete )?allow (?:from 203\.0\.113\.10 to any port (?:22|2222) proto tcp|(?:80|443)\/tcp)(?: comment '[^']+')?)$/.test(cmd))
      return () => fs.actor(raw) === 'root' ? firewall.run('sudo ' + cmd) : fail('ERROR: You need to be root to run this script');
    if (guide === 'security/firewall' && cmd === "journalctl -k --since '15 minutes ago' --no-pager | grep 'UFW '") return () =>
      lab.run('sudo ufw status verbose').text.startsWith('Status: active') ?
        'Jan 12 09:14:01 web-01 kernel: [UFW BLOCK] IN=ens3 OUT= SRC=192.0.2.25 DST=10.0.1.20 LEN=60 PROTO=TCP SPT=41256 DPT=8080 SYN' :
        fail('grep · Eşleşme yok (çıkış kodu 1).');
    if (guide === 'how-to/base-os' && cmd === 'update-locale LANG=C.UTF-8') return () =>
      fs.write(localeFile,fs.actor(raw),'LANG=C.UTF-8\n') ?? '';
    if (cmd === 'locale-gen en_US.UTF-8') return () => {
      if (fs.actor(raw) !== 'root') return fail('locale-gen: Permission denied');
      locales.add('en_US.UTF-8');
      return 'Generating locales (this might take a while)...\n  en_US.UTF-8... done\nGeneration complete.';
    };
    const locale = cmd.match(/^update-locale LANG=(C\.UTF-8|en_US\.UTF-8) LC_ALL=\1$/);
    if (locale) return () => {
      if (!locales.has(locale[1])) return fail('*** update-locale: Error: invalid locale settings');
      return fs.write(localeFile,fs.actor(raw),'LANG=' + locale[1] + '\nLC_ALL=' + locale[1] + '\n') ?? '';
    };
    if (cmd === 'localectl status' || cmd === 'localectl status 2>/dev/null || true') return () =>
      'System Locale: ' + (lab.files.get(localeFile)?.trim().replaceAll('\n','\n               ') || 'n/a');
    if (cmd === 'locale') return () => {
      const lang = variables.get('LANG') ?? 'C.UTF-8';
      const all = variables.get('LC_ALL') ?? '';
      return ['LANG=' + lang, ...['CTYPE','NUMERIC','TIME','COLLATE','MONETARY','MESSAGES','PAPER','NAME','ADDRESS','TELEPHONE','MEASUREMENT','IDENTIFICATION']
        .map(k => 'LC_' + k + '="' + (all || lang) + '"'), 'LC_ALL=' + all].join('\n');
    };
    if (guide === 'security/crowdsec' && cmd === 'test -r /var/log/nginx/access.log && echo OK') return () => {
      const result = fs.fileAction(raw, 'test -r /var/log/nginx/access.log')!();
      return typeof result === 'string' ? 'OK' : result;
    };
    if (cmd === 'sysctl vm.swappiness') return () => 'vm.swappiness = ' + lab.files.get('/proc/sys/vm/swappiness')?.trim();
    if (cmd === 'sysctl -p') return () => {
      if (fs.actor(raw) !== 'root') return fail('sysctl: permission denied');
      const lines = lab.files.get('/etc/sysctl.conf')?.split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
      if (!lines) return fail('sysctl: cannot open "/etc/sysctl.conf": No such file or directory');
      const result = [];
      for (const line of lines) {
        const pair = line.match(/^vm\.swappiness\s*=\s*(\d+)$/);
        if (!pair || Number(pair[1]) > 200) return fail('sysctl: invalid or unsupported setting: ' + line);
        lab.files.set('/proc/sys/vm/swappiness', pair[1] + '\n');
        result.push('vm.swappiness = ' + pair[1]);
      }
      return result.join('\n');
    };
    const login = cmd.match(/^ssh(?: -p (22|2222))? ([\w.-]+)@SUNUCU_IP$/);
    if ((guide === 'how-to/base-os' || guide === 'how-to/user-management') && login) return () => {
      if (Number(login[1] ?? 22) !== sshPort) return fail('ssh: connect to host SUNUCU_IP port ' + (login[1] ?? 22) + ': Connection refused');
      return fs.accounts(raw,'ssh ' + login[2] + '@SUNUCU_IP',host)!();
    };
    if (guide === 'how-to/base-os' && cmd === 'timedatectl set-ntp true') return () => {
      const result = lab.run(raw);
      if (!result.error) lab.run('sleep 30');
      return result;
    };
    if (guide === 'how-to/base-os' && ['timedatectl','timedatectl status','timedatectl show --property=NTPSynchronized --value'].includes(cmd)) return () => {
      if (!packages.has('chrony')) return lab.run(cmd);
      const active = running.has('chrony');
      if (cmd.endsWith('--value')) return active ? 'yes' : 'no';
      return 'Time zone: ' + lab.run('timedatectl show --property=Timezone --value').text +
        '\nSystem clock synchronized: ' + (active ? 'yes' : 'no') + '\nNTP service: ' + (active ? 'active' : 'inactive');
    };
    if (cmd === 'hostname' || cmd === 'hostnamectl --static' || cmd === 'hostname -f') return () => {
      if (guide === 'how-to/base-os') lab.run('hostnamectl --static');
      return host;
    };
    if (cmd === 'hostnamectl') return () => ' Static hostname: ' + host + '\n       Icon name: computer-vm\n         Chassis: vm\n  Virtualization: kvm\nOperating System: Ubuntu 24.04.2 LTS\n          Kernel: Linux 6.8.0-55-generic\n    Architecture: x86-64';
    if (cmd === 'hostnamectl set-hostname prod-api-01' || (guide === 'how-to/base-os' && cmd === 'hostnamectl set-hostname web-01'))
      return () => { host = cmd.split(' ')[2]; return ''; };
    if (cmd === 'getent hosts "$(hostname)"') return () => {
      const line = lab.files.get('/etc/hosts')?.split('\n').map(line => line.split('#')[0].trim())
        .find(line => line.split(/\s+/).slice(1).includes(host));
      return line ?? fail('getent · ' + host + ' bulunamadı (çıkış kodu 2).',2);
    };
  }

  function performanceAction(cmd: string): Action | undefined {
    const cpu = worker && running.has('export-worker') && !incident?.applied();
    const io = guide === 'runbooks/disk-io' && running.has('backup') && !incident?.applied();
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
    const filter = cmd.match(/^systemctl list-units --type=service --state=running \| grep -iE "([\w-]+(?:\|[\w-]+)*)"$/);
    if (filter || cmd === 'systemctl list-units --type=service --state=running' || cmd === 'systemctl list-units --type=service --all')
      return () => {
        const all = cmd.endsWith('--all');
        const names = [...(all ? units : running)].filter(n => !n.endsWith('.socket') && (all || n !== wgUnit));
        const rows = names.map(name => '  ' + (name + '.service').padEnd(27) + 'loaded ' +
          (running.has(name) ? (name === wgUnit ? 'active exited ' : 'active running ') :
            failed.has(name) ? 'failed failed ' : 'inactive dead ') + name);
        if (filter) {
          const terms = filter[1].toLowerCase().split('|');
          return rows.filter(r => terms.some(t => r.toLowerCase().includes(t))).join('\n') || fail('grep · çıkış kodu 1');
        }
        return ['  UNIT                       LOAD   ACTIVE SUB     DESCRIPTION', ...rows,
          '', names.length + ' loaded units listed.'].join('\n');
      };
    if (/^ps -eo pid,ppid,cmd,%cpu,%mem --sort=-%cpu \| head -(10|20)$/.test(cmd)) return () =>
      '    PID    PPID CMD                         %CPU %MEM\n' +
      (cpu ? '   2481       1 /opt/export-worker           352  4.1\n' : '') +
      '   3342       1 /opt/portal                 11.2  3.1\n    863       1 /usr/sbin/sshd -D            0.0  0.1\n      1       0 /sbin/init                   0.0  0.2';
    if (cmd === 'pidstat -u 1 5') return () => 'Linux 6.8.0-55-generic (' + host + ')   01/12/26   _x86_64_   (4 CPU)\n\n09:14:08 UID       PID    %usr %system %guest   %wait    %CPU CPU Command\n' +
      Array.from({length: 5}, (_, i) => '09:14:' + String(9 + i).padStart(2, '0') + (cpu ? ' 1001     2481  ' : ' 1002     3342  ') + (cpu ? 342 + i : 2 + i).toFixed(2).padStart(6) + '    6.00   0.00    0.00  ' + (cpu ? 348 + i : 8 + i).toFixed(2).padStart(6) + (cpu ? '   2 export-worker' : '   1 portal')).join('\n');
  }

  function incidentAction(cmd: string): Action | undefined {
    if (outage) {
      const up = () => running.has('orders');
      const config = () => lab.files.get(workshop.file)?.trim() ?? '';
      if (/^systemctl status orders(?:\.service)?(?: --no-pager)?(?: -l)?$/.test(cmd)) return () => {
        const text = 'orders.service - Orders API\n     Loaded: loaded (/etc/systemd/system/orders.service; enabled)\n     Active: ';
        if (up()) return '● ' + text + 'active (running)\n   Main PID: 3842 (orders)';
        return fail(!failed.has('orders') ? '○ ' + text + 'inactive (dead)' :
          '× ' + text + 'failed (Result: exit-code)\n    Process: 3841 ExecStart=/opt/orders/old/start.sh (code=exited, status=203/EXEC)',3);
      };
      if (cmd === 'systemctl cat orders') return () =>
        '# /etc/systemd/system/orders.service\n[Unit]\nDescription=Orders API\nAfter=network.target\n\n[Service]\nUser=orders\nExecStart=/opt/orders/old/start.sh' +
        (config() ? '\n\n# ' + workshop.file + '\n' + config() : '');
      if (cmd === 'systemctl list-dependencies orders --plain') return () => 'orders.service\n  -.mount\n  system.slice\n  sysinit.target';
      if (cmd === 'journalctl -u orders --since "30 min ago" --no-pager | tail -n 50')
        return () => events.get('orders')!.slice(-50).join('\n');
      if (cmd === "ss -tulpn | rg ':4200\\b'") return () => up() ?
        'tcp  LISTEN 0  511  127.0.0.1:4200  0.0.0.0:*' : fail('rg · Eşleşme yok (çıkış kodu 1).');
      if (/^curl -fsS http:\/\/127\.0\.0\.1:4200\/(healthz|readyz)$/.test(cmd)) return () =>
        up() ? 'ok' : fail('curl: (7) Failed to connect to 127.0.0.1 port 4200: Connection refused',7);
    }
  }

  function diagnosticAction(raw: string, cmd: string): Action | undefined {
    if (cmd === 'ps aux --sort=-%cpu | head' || cmd === 'ps aux --sort=-%mem | head') return () =>
      'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\n' +
      (running.has('app') ? 'app         3342 11.2  3.1 664112 250904 ?       Sl   07:28  11:52 /opt/portal\n' : '') +
      'root           1  0.0  0.2  22732 14384 ?        Ss   Jan09   0:07 /sbin/init';
    if (cmd === "ss -lntp '( sport = :443 )'") return () => {
      const table = diagnosticAction(raw,'ss -lntp')!() as string;
      return table.split('\n').filter((row,i) => i === 0 || row.includes(':443 ')).join('\n');
    };
    const ports = cmd.match(/^(ss -(?:lntup|tulpn|lntp|tlpn|tlnp|lntu|ltunp|ltnp)) \| grep (\d+|sshd|portal)$/);
    if (ports) return () => {
      const table = diagnosticAction(raw, ports[1])!() as string;
      return table.split('\n').filter(line => line.includes(ports[2])).join('\n') || fail('grep · Eşleşme yok (çıkış kodu 1).');
    };
    if (/^ss -(lntup|tulpn|lntp|tlpn|tlnp|lntu|ltunp|ltnp)$/.test(cmd)) return () =>
      'Netid State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n' +
      [...(running.has('systemd-resolved') ? [['127.0.0.53', 53, 'systemd-resolve', 651]] : []),
        ...(running.has('ssh') ? [['0.0.0.0', sshPort, 'sshd', 863]] : []),
        ...(running.has('orders') ? [['127.0.0.1',4200,'orders',3842]] : []),
        ...(incident?.apiOnline() ? [['127.0.0.1',4300,'docker-proxy',1473]] : []),
        ...(running.has('worker') ? [['127.0.0.1',4200,'worker',3343]] : []),
        ...(running.has('prometheus-node-exporter') && guide === 'how-to/monitoring' ? [['127.0.0.1',9100,'prometheus-node',1532]] : []),
        ...(running.has('netdata') && guide === 'how-to/netdata' ? [['127.0.0.1',19999,'netdata',1532]] : []),
        ...(running.has('alloy') ? [['127.0.0.1',12345,'alloy',1532]] : []),
        ...(running.has('nginx') ? guide === 'recipes/react' ? [['127.0.0.1',8080,'nginx',1138]] :
          [['0.0.0.0', 80, 'nginx', 1138], ['0.0.0.0', 443, 'nginx', 1138]] : []),
        ...(gateway && docker.serving('proxy') ? [['0.0.0.0', 80, 'docker-proxy', 1471], ['0.0.0.0', 443, 'docker-proxy', 1472]] : []),
        ...(cowrie && docker.serving('cowrie') ? [['127.0.0.1', 2223, 'docker-proxy', 1473]] : []),
        ...(appOnline() ? [['127.0.0.1', serviceGuide ? 8080 : proxy ? 3001 : ['runbooks/db-down','runbooks/lb-healthcheck'].includes(guide) ? 4200 : 4000, serviceGuide ? 'app' : 'portal', serviceGuide ? 1532 : 3342]] : [])].map(([addr, port, name, pid]) =>
          'tcp   LISTEN 0      511    ' + (addr + ':' + port).padEnd(18) + ' 0.0.0.0:*' +
          (raw.startsWith('sudo ') && cmd.includes('p') ? '       users:(("' + name + '",pid=' + pid + ',fd=6))' : '')).join('\n') +
      (vpn?.active() && cmd.includes('u') ? '\n' + vpn.socket.split('\n').map(row => 'udp   ' + row).join('\n') : '');
  }

  function serviceAction(raw: string, cmd: string): Action | undefined {
    if (guide === 'security/services' || guide === 'security/service-glossary') {
      if (cmd === 'snap list') return () => {
        if (!packages.has('snapd')) return fail('snap: command not found');
        if (!running.has('snapd') && !running.has('snapd.socket')) return fail('error: cannot communicate with server: dial unix /run/snapd.socket: connect: no such file or directory');
        if (!running.has('snapd')) {
          const result = operate('snapd','start',false);
          if (typeof result !== 'string') return result;
        }
        return 'No snaps are installed yet. Try \'snap install hello-world\'.';
      };
      const show = cmd.match(/^systemctl show ([\w-]+(?:\.socket|\.service)?) -p (ActiveState|UnitFileState)$/);
      if (show) return () => {
        const name = show[1].replace(/\.service$/, '');
        if (!units.has(name)) return fail('Unit ' + show[1] + ' could not be found.');
        return show[2] + '=' + (show[2] === 'UnitFileState' ? unitState(name) : running.has(name) ? 'active' : 'inactive');
      };
    }
    if (serviceGuide && cmd === 'systemd-analyze verify ' + unitPath) return () => {
      const file = lab.files.get(unitPath);
      const expected = initialUnit.replace('Restart=no','Restart=on-failure\nRestartSec=5s\nNoNewPrivileges=true');
      if (!file || (file.trim() !== initialUnit.trim() && file.trim() !== expected.trim()))
        return guard('Yalnız rehberdeki iki app.service örneği destekleniyor. Son kaydı kontrol et.');
      checkedUnit = file;
      return '';
    };
    if (serviceGuide && cmd === 'systemctl show -p MainPID -p Restart -p NRestarts app') return () =>
      'MainPID=' + (running.has('app') ? 1532 : 0) + '\nRestart=' + loadedUnit.match(/^Restart=(.+)$/m)?.[1] + '\nNRestarts=0';
    if (cmd === 'nginx -t') return () => {
      if ((proxy || site) && fs.actor(raw) !== 'root') return fail('nginx: Permission denied');
      if (guide === 'ai-dev/prompt-and-review-playbook' && fs.actor(raw) !== 'root') return fail('nginx: Permission denied');
      if (lab.files.get(nginxPath) !== nginxDefault) return fail('nginx: Bu simülasyon yalnız hazır nginx.conf dosyasını doğrulayabilir.');
      if (site || proxy) {
        const result = lab.run('sudo nginx -t');
        if (result.error) return result;
      }
      const error = recipe?.checkNginx(raw) ?? incident?.checkNginx(raw);
      if (error) return error;
      nginxChecked = nginxDefault;
      return nginxTest;
    };
    if (cmd === 'sshd -t') return () => {
      if ((scripts || guide === 'checklists/server-first-setup') && fs.actor(raw) !== 'root')
        return guard('Sunucunun anahtarlarına erişim için sudo sshd -t kullanın.');
      const source = lab.files.get('/etc/ssh/sshd_config');
      if (!source) return fail('/etc/ssh/sshd_config: No such file or directory');
      if (bastion) {
        if (fs.actor(raw) !== 'root') return fail('Permission denied');
        const error = bastion.check();
        if (error) return error;
        sshChecked = source;
        return '';
      }
      if (vpn && source !== 'Port 2222\nPermitRootLogin no\nPasswordAuthentication no\n')
        return fail('Bu VPN örneğinde hazır SSH ayarlarını ve 2222 portunu koru.');
      for (const line of source.split('\n').map(s => s.split('#')[0].trim()).filter(Boolean)) {
        if (!/^(?:Port (?:22|2222)|(?:PermitRootLogin|PasswordAuthentication|PermitEmptyPasswords) (?:yes|no)|AllowUsers [\w.-]+(?: [\w.-]+)*)$/.test(line))
          return fail('/etc/ssh/sshd_config: geçersiz veya simülasyon dışında kalan ayar: ' + line);
      }
      sshChecked = source;
      return '';
    };
    if (cmd === 'systemctl daemon-reload') return () => {
      if (fs.actor(raw) !== 'root' && !fs.member(fs.actor(raw),'sudo')) return fail('Failed to reload daemon: Access denied');
      if (serviceGuide) {
        if (!checkedUnit || checkedUnit !== lab.files.get(unitPath)) return guard('Önce son app.service dosyasını systemd-analyze verify ile denetle.');
        loadedUnit = checkedUnit;
      }
      const error = limits?.reload();
      if (error) return error;
      record('systemd', 'Reloaded unit configuration for');
      return '';
    };
    if (cmd === 'systemctl cat docker') return () => units.has('docker') ?
      '# /usr/lib/systemd/system/docker.service\n[Service]\nExecStart=/usr/bin/dockerd -H fd:// --containerd=/run/containerd/containerd.sock' :
      fail('No files found for docker.service.');
    if (cmd === 'systemctl list-unit-files --state=enabled' || cmd === 'systemctl list-unit-files --type=service --no-pager')
      return () => ['UNIT FILE                      STATE', ...[...units].filter(name => cmd.endsWith('enabled') ? enabled.has(name) : !name.endsWith('.socket'))
        .map(name => unitName(name).padEnd(31) + unitState(name))].join('\n');
    if (cmd === 'systemctl --failed' || cmd === 'systemctl list-units --state=failed') return () =>
      ['  UNIT LOAD ACTIVE SUB DESCRIPTION', ...[...failed].map(name => '× ' + name + '.service loaded failed failed ' + name),
        '', failed.size + ' loaded units listed.'].join('\n');
    const system = cmd.match(/^systemctl (status|is-active|is-enabled|start|stop|restart|reload|reload-or-restart|enable|disable|mask|unmask)( --now| --quiet)? (\w[\w@-]*(?:\.(?:service|socket))?(?: \w[\w@-]*(?:\.(?:service|socket))?)*)(?: --no-pager)?(?: -l)?$/);
    if (system) {
      const [, operation, flag, names] = system;
      if (flag === ' --now' && !['enable','disable','mask'].includes(operation)) return;
      if (flag === ' --quiet' && !operation.startsWith('is-')) return;
      const targets = names.split(' ').map(name => name.replace(/\.service$/, '').replace(/^sshd$/, 'ssh'));
      if (targets.includes('ssh') && ['disable','stop','mask'].includes(operation)) return;
      return () => {
        const results = targets.map(unit => operate(unit,operation,flag === ' --now'));
        const text = flag === ' --quiet' ? '' : results.map(r => typeof r === 'string' ? r : r.text).filter(Boolean).join('\n');
        const errors = results.filter(r => typeof r !== 'string' && r.error);
        if (!errors.length || (operation.startsWith('is-') && errors.length < results.length)) return text;
        const code = operation === 'status' || operation === 'is-active' ?
          (targets.some(unit => !units.has(unit)) ? 4 : 3) : 1;
        return fail(text || 'systemctl · çıkış kodu ' + code,code);
      };
    }
    if (cmd === 'journalctl _COMM=sudo --since today' || cmd === "journalctl --utc -t sudo --since '48 hours ago' --no-pager")
      return () => sudoLog.join('\n') || '-- No entries --';
    const journal = cmd.match(/^journalctl(?: --utc)? (?:-u |-xeu )([\w@-]+)(?:\.service)?(?: -[bef]| --no-pager| -n \d+| --since ["'](?:10|15|30|48|1) (?:min|minutes|hour|hours) ago["']| --since today)*$/);
    if (journal) return () => {
      const rows = events.get(journal[1]) ?? [];
      const count = Number(cmd.match(/ -n (\d+)/)?.[1] ?? Infinity);
      return (count ? rows.slice(-count).join('\n') : '') || '-- No entries --';
    };
    if (/^systemctl show -p (MainPID -p Restart -p NRestarts|NRestarts -p Restart) app$/.test(cmd)) return () =>
      (cmd.includes('MainPID') ? 'MainPID=' + (running.has('app') ? '1532' : '0') + '\n' : '') + 'Restart=on-failure\nNRestarts=0';
  }

  function unitName(unit: string) {
    return unit.endsWith('.socket') ? unit : unit + '.service';
  }
  function record(unit: string, state: string) {
    const lines = events.get(unit) ?? [];
    lines.push('Jan 12 09:14:08 ' + host + ' systemd[1]: ' + state + ' ' + unitName(unit) + '.');
    const error = unit === 'worker' && state === 'Started' && diagnostics?.workerError();
    if (error) lines.push('Jan 12 09:14:08 ' + host + ' worker[3343]: ' + error);
    events.set(unit, lines);
  }
  function unitState(unit: string) {
    return masked.has(unit) ? 'masked' : enabled.has(unit) ? 'enabled' : 'disabled';
  }
  function operate(unit: string, op: string, now: boolean): string | Output {
    const file = unitName(unit);
    if (unit === 'ssh.socket' && guide === 'security/ssh') {
      if (op === 'is-active') return fail('inactive');
      if (op === 'is-enabled') return fail('disabled');
      if (op === 'status') return fail('○ ssh.socket - OpenBSD Secure Shell server socket\n     Active: inactive (dead)');
      return fail('Simülasyon durdurdu · Bu sunucuda SSH servis modunda. ssh.socket yerine ssh.service adımlarını izle.');
    }
    if (!units.has(unit)) return fail('Unit ' + file + ' could not be found.');
    const active = running.has(unit);
    if (op === 'is-enabled') return unitState(unit) === 'enabled' ? 'enabled' : fail(unitState(unit));
    if (op === 'is-active') return active ? 'active' : fail(failed.has(unit) ? 'failed' : 'inactive');
    if (op === 'status') {
      const name = unit === 'nginx' ? 'A high performance web server and a reverse proxy server' : unit;
      const pid = unit === 'nginx' ? 1138 : unit === 'ssh' ? 863 : unit === 'worker' ? 3343 : unit === 'shipper' ? 2431 : unit === 'export-worker' ? 2481 : 1532;
      const text = (active ? '● ' : failed.has(unit) ? '× ' : '○ ') + file + ' - ' + name +
        '\n     Loaded: loaded (' + (unit === 'app' ? '/etc' : '/usr/lib') + '/systemd/system/' + file + '; ' +
        unitState(unit) + '; preset: enabled)\n     Active: ' +
        (active ? unit === wgUnit || unit === 'cloud-final' ? 'active (exited)' : unit.endsWith('.socket') ? 'active (listening)' : 'active (running)\n   Main PID: ' + pid + ' (' + unit + ')' :
          failed.has(unit) ? 'failed (Result: exit-code)' : 'inactive (dead)');
      return active ? text : fail(text);
    }
    if (unit === 'shipper' && diagnostics) return guard('Bu provada yalnız doğrulanmış shipper reload işlemi destekleniyor.');
    if (guide === 'runbooks' && unit === 'orders') return guard('Onarım için Servis Kesintisi rehberini açın.');
    if (op === 'unmask') { masked.delete(unit); return ''; }
    if (masked.has(unit) && !['stop','disable','mask'].includes(op)) return fail('Unit ' + file + ' is masked.');
    if (unit === wgUnit && vpn) {
      if (op === 'reload' && !active) return fail(file + ' is not active, cannot reload.');
      const error = vpn.control(op,now);
      if (error) return error;
    }
    if (op === 'mask') masked.add(unit);
    if (op === 'enable') enabled.add(unit);
    if (op === 'disable') enabled.delete(unit);
    if (['enable','disable','mask'].includes(op)) {
      if (!now) return '';
      op = op === 'enable' ? 'start' : 'stop';
    }
    if (op === 'stop') {
      if (unit === 'docker') docker.stop();
      if (running.delete(unit)) record(unit,'Stopped');
      failed.delete(unit);
      return '';
    }
    if (op === 'start' && active) return '';
    if (serviceGuide && unit === 'app' && op === 'reload') return fail('Job type reload is not applicable for unit app.service.');
    if (unit.endsWith('.socket') && op === 'reload') return fail('Job type reload is not applicable for unit ' + file + '.');
    if (op === 'reload' && !active) return fail(unit + '.service is not active, cannot reload.');
    if (op.includes('reload') || op === 'restart') {
      if (unit === 'nginx' && (!nginxChecked || nginxChecked !== lab.files.get(nginxPath))) return fail('Önce sudo nginx -t ile yapılandırmayı denetle.');
      if (unit === 'nginx' && (site || proxy)) {
        const result = lab.run('sudo systemctl reload nginx');
        if (result.error) return result;
      }
      if (unit === 'ssh' && totp) {
        const error = totp.apply();
        if (error) return error;
        sshChecked = lab.files.get('/etc/ssh/sshd_config')!;
      }
      if (unit === 'ssh' && guide === 'security/ssh') {
        const result = lab.run('sudo systemctl reload ssh.service');
        if (result.error) return result;
        sshChecked = lab.files.get('/etc/ssh/sshd_config')!;
      }
      if (unit === 'ssh' && (!sshChecked || sshChecked !== lab.files.get('/etc/ssh/sshd_config')))
        return fail('Önce sudo sshd -t ile yapılandırmayı denetle.');
    }
    if (unit === 'ssh' && sshChecked) {
      sshPort = Number(sshChecked.match(/^\s*Port\s+(\d+)/im)?.[1] ?? 22);
      fs.loadSsh(sshChecked);
    }
    const problem = observation?.apply(unit,op) ?? recipe?.apply(unit,op) ?? diagnostics?.apply(unit,op) ?? incident?.apply(unit,op);
    if (problem) return problem;
    if (unit === 'myapp' && limits) {
      const error = limits.apply();
      if (error) return error;
    }
    if (unit === 'chrony' && chrony) {
      if (op === 'reload') return fail('Job type reload is not applicable for unit chrony.service.');
      const error = chrony.apply();
      if (error) return error;
    }
    if (unit === 'sshguard' && sshguard) {
      const error = sshguard.check();
      if (error) return error;
    }
    if (unit === 'wazuh-agent' && wazuh) {
      const error = wazuh.apply();
      if (error) return error;
    }
    if (unit === 'crowdsec' && crowdsec) {
      const error = crowdsec.apply();
      if (error) return error;
    }
    if (unit === bouncer && !running.has('crowdsec')) return fail('Simülasyon · Önce CrowdSec servisini başlat.');
    if (unit === falcoUnit && falco) {
      if (op === 'reload') return fail('Bu örnekte ayarlar yeniden başlatmada yüklenir.');
      const error = falco.apply();
      if (error) return error;
    }
    if (unit === 'fail2ban' && guide === 'security/fail2ban') {
      const result = lab.run(op === 'reload' ? 'sudo fail2ban-client reload' :
        'sudo systemctl ' + (op === 'start' ? 'start' : 'restart') + ' fail2ban');
      if (result.error) return result;
    }
    if (unit === 'docker' && op === 'reload') return fail('Bu simülasyonda daemon yapılandırması yeniden başlatmada yüklenir.');
    const script = fs.entries.get('/opt/app/start.sh');
    if ((unit === 'docker' && !docker.load()) || (unit === 'app' && guide === 'how-to/file-permissions' &&
        (!script || script.group !== 'app' || !(script.mode & 0o010)))) {
      running.delete(unit);
      failed.add(unit);
      record(unit,'Failed to start');
      return fail('Job for ' + unit + '.service failed.\nSee "systemctl status ' + unit + '.service" and "journalctl -xeu ' + unit + '.service" for details.');
    }
    running.add(unit);
    failed.delete(unit);
    record(unit,op === 'reload' ? 'Reloaded' : 'Started');
    return '';
  }

  function packageAction(raw: string, cmd: string): Action | undefined {
    const available = (name: string) => name === 'trivy' ? trivy?.available() :
      rootlessPackages.includes(name) ? guide === 'security/docker' :
      scapPackages.includes(name) ? guide === 'security/compliance' :
      name === 'falco' ? !!falco : name === 'crowdsec' || name === bouncer + '-nftables' ? crowdsec?.available() :
      dockerPackages.includes(name) ? docker.available() : installable.has(name);
    if (cmd === 'for pkg in docker.io docker-doc docker-compose podman-docker containerd runc; do sudo apt-get remove $pkg; done')
      return packageAction('sudo apt-get remove', 'apt-get remove docker.io docker-doc docker-compose podman-docker containerd runc');
    const root = () => fs.actor(raw) === 'root';
    const denied = () => fail('E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)\nE: Unable to acquire the dpkg frontend lock, are you root?');
    if (trivy && cmd === 'apt-get install -y "trivy=${TRIVY_VERSION:?Onaylanmış tam paket sürümünü tanımlayın}"') return () => {
      const version = variables.get('TRIVY_VERSION');
      if (!version) return fail('bash: TRIVY_VERSION: Onaylanmış tam paket sürümünü tanımlayın');
      if (version !== trivyVersion) return fail('E: Version ' + version + ' for trivy was not found');
      return packageAction(raw,'apt-get install -y trivy')!();
    };
    if (/^apt(-get)? update$/.test(cmd)) return () => {
      if (!root()) return fail('E: Could not open lock file /var/lib/apt/lists/lock - open (13: Permission denied)');
      const extra = docker.updateIndex();
      if (typeof extra !== 'string') return extra;
      const scanRepo = trivy?.updateIndex() ?? crowdsec?.updateIndex() ?? '';
      if (typeof scanRepo !== 'string') return scanRepo;
      return 'Hit:1 http://archive.ubuntu.com/ubuntu noble InRelease\nHit:2 http://archive.ubuntu.com/ubuntu noble-updates InRelease\nHit:3 http://security.ubuntu.com/ubuntu noble-security InRelease' + extra +
        scanRepo + '\nReading package lists... Done' + (cmd === 'apt update' ? '\nBuilding dependency tree... Done\nReading state information... Done\nAll packages are up to date.' : '');
    };
    if (/^apt(-get)? (full-upgrade|upgrade|autoremove|clean|autoclean)( -y| --purge)?$/.test(cmd)) return () => {
      if (!root()) return denied();
      if (cmd.endsWith('clean')) return '';
      return 'Reading package lists... Done\nBuilding dependency tree... Done\nReading state information... Done\n0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.';
    };
    if (cmd === 'apt-mark showhold') return () => [...holds].sort().join('\n');
    const hold = cmd.match(/^apt-mark (hold|unhold) ([\w.+-]+)$/);
    if (hold) return () => {
      const [,op,pkg] = hold;
      if (!root()) return denied();
      if (!packages.has(pkg)) return fail('E: Unable to locate package ' + pkg);
      if (op === 'hold') { holds.add(pkg); return pkg + ' set on hold.'; }
      return holds.delete(pkg) ? 'Canceled hold on ' + pkg + '.' : pkg + ' was already not on hold.';
    };
    const query = cmd.match(/^(command -v|which|dpkg(?:-query)? -s|apt(?:-cache)? policy|apt list --installed) ([\w.+-]+)$/);
    if (query) return () => {
      const [,op,name] = query;
      const pkg = ['which','command -v'].includes(op) ?
        (name === 'docker' ? 'docker-ce-cli' : ['wg','wg-quick'].includes(name) ? 'wireguard-tools' : name) : name;
      const installed = packages.has(pkg);
      if (op === 'command -v' || op === 'which') {
        if (!installed || !executables.has(name)) return fail(name + ' · çıkış kodu 1');
        return (['nginx','ufw','needrestart'].includes(name) ? '/usr/sbin/' : '/usr/bin/') + name;
      }
      const version = versions.get(pkg);
      if (op.endsWith('policy')) {
        if (!installed && !available(pkg)) return fail('N: Unable to locate package ' + pkg);
        if (!version) return fail('Simülasyonda ' + pkg + ' için sürüm bilgisi yok. Kurulu durumu için dpkg -s ' + pkg + ' kullan.');
        return pkg + ':\n  Installed: ' + (installed ? version : '(none)') + '\n  Candidate: ' + version;
      }
      if (op === 'apt list --installed') return 'Listing... Done' + (installed ? '\n' + pkg + '/now ' + (version ?? '') + ' amd64 [installed]' : '');
      if (!installed) return fail("dpkg-query: package '" + pkg + "' is not installed and no information is available");
      return 'Package: ' + pkg + '\nStatus: ' + (holds.has(pkg) ? 'hold' : 'install') + ' ok installed\nArchitecture: amd64' + (version ? '\nVersion: ' + version : '');
    };
    const change = cmd.match(/^apt(?:-get)? (?:(-s|--simulate|-y) )?(install|remove|purge) (?:-y )?([a-z0-9][\w.+-]*(?: [a-z0-9][\w.+-]*)*)(?: -y)?$/);
    if (!change) return;
    return () => {
      const [,flag,op,items] = change;
      const dry = flag === '-s' || flag === '--simulate', install = op === 'install';
      if (!dry && !root()) return denied();
      const names = new Set(items.split(' '));
      if (crowdsec && install && names.has(bouncer + '-nftables') && !running.has('crowdsec'))
        return fail('Simülasyon · Önce CrowdSec servisini başlat.');
      if (vpn && install && names.has('wireguard')) names.add('wireguard-tools');
      if (vpn && !install && names.has('wireguard-tools')) {
        if (packages.has('wireguard')) names.add('wireguard');
        if (!dry) {
          const error = vpn.control('remove',false);
          if (error) return error;
        }
      }
      if (install && names.has('docker-ce')) for (const dep of ['containerd.io','docker-ce-cli']) names.add(dep);
      if (!install && (names.has('containerd.io') || names.has('docker-ce-cli')) && packages.has('docker-ce')) names.add('docker-ce');
      for (const name of names) {
        if (install && ['docker.io','docker-compose','docker-compose-v2','docker-doc','podman-docker','containerd','runc'].includes(name)) return fail('Bu örnekte yalnız Docker CE deposundan kurulum destekleniyor.');
        if (!installable.has(name) || (install && !packages.has(name) && !available(name)))
          return fail('E: Unable to locate package ' + name);
        if (!install && holds.has(name)) return fail('E: Held packages were changed. Önce apt-mark unhold ' + name + ' ile sabitlemeyi kaldır.');
      }
      const changed = [...names].filter(pkg => install !== packages.has(pkg));
      const lines = ['Reading package lists... Done', 'Building dependency tree... Done', 'Reading state information... Done'];
      for (const name of names) if (!changed.includes(name)) lines.push(install ? name + ' is already the newest version.' : "Package '" + name + "' is not installed, so not removed");
      if (changed.length) lines.push(install ? 'The following NEW packages will be installed:' : 'The following packages will be REMOVED:', '  ' + changed.join(' '));
      lines.push('0 upgraded, ' + (install ? changed.length : 0) + ' newly installed, ' + (install ? 0 : changed.length) + ' to remove and 0 not upgraded.');
      for (const name of changed) {
        if (dry) { lines.push((install ? 'Inst ' : 'Remv ') + name + (versions.has(name) ? ' (' + versions.get(name) + ')' : '')); continue; }
        const unit = servicePackages.get(name);
        if (install) {
          packages.add(name);
          tools?.installed(name);
          observation?.install(name);
          if (name === 'chrony' && chrony) {
            chrony.install();
            enabled.delete('systemd-timesyncd');
          }
          if (name === 'sshguard') sshguard?.install();
          if (name === 'auditd') fs.fixture('/etc/audit/auditd.conf',
            'max_log_file = 20\nnum_logs = 5\nmax_log_file_action = ROTATE\nspace_left = 100\nspace_left_action = SYSLOG\n' +
            'admin_space_left = 50\nadmin_space_left_action = SUSPEND\ndisk_full_action = SUSPEND\n',0o640);
          lines.push('Selecting previously unselected package ' + name + '.', 'Unpacking ' + name + ' ...', 'Setting up ' + name + ' ...');
          if (name === 'unattended-upgrades') {
            fs.fixture('/etc/apt/apt.conf.d/50unattended-upgrades', '// Unattended upgrades\n');
            fs.fixture('/var/log/unattended-upgrades/unattended-upgrades.log','');
          }
          if (name === 'snapd' && guide === 'security/services') {
            units.add('snapd.socket');
            enabled.add('snapd.socket');
            operate('snapd.socket','start',false);
          }
          if (name === 'docker-ce') fs.groups.set('docker', 999);
          if (vpn && name === 'wireguard-tools') units.add(wgUnit);
          if (unit) {
            units.add(unit);
            enabled.add(unit);
            const result = operate(unit,'start',false);
            if (typeof result !== 'string') return result;
            if (unit === 'clamav-freshclam' && guide === 'security/malware')
              events.get(unit)!.push('Jan 12 09:14:09 web-01 freshclam: daily.cvd database is up-to-date (lab)');
          }
        } else {
          packages.delete(name);
          lines.push('Removing ' + name + ' ...');
          if (vpn && name === 'wireguard-tools') {
            operate(wgUnit,'stop',false);
            units.delete(wgUnit);
            enabled.delete(wgUnit);
            masked.delete(wgUnit);
          }
          if (name === 'snapd' && guide === 'security/services') {
            operate('snapd.socket','stop',false);
            units.delete('snapd.socket');
            enabled.delete('snapd.socket');
            masked.delete('snapd.socket');
          }
          if (unit) {
            operate(unit,'stop',false);
            units.delete(unit);
            enabled.delete(unit);
            masked.delete(unit);
          }
        }
      }
      return lines.join('\n');
    };
  }

  function appOnline() {
    return ['architecture/port-strategy','how-to/docker-compose','how-to/docker','security/falco','reference/commands/docker'].includes(guide) ? docker.online() : running.has('app');
  }

  function action(raw: string): Action | undefined {
    const cmd = raw.replace(/^sudo (?:-u [\w.-]+ )?/, '');
    if (raw.startsWith('sudo ') && /^(cd|umask|exit|export)( |$)/.test(cmd)) return;
    const step = select(raw,cmd);
    if (!step) return;
    return () => {
      const user = fs.user();
      if (raw.startsWith('sudo ') || raw.includes('| sudo ') || raw.includes('do sudo ')) {
        const allowed = user === 'root' || fs.member(user,'sudo');
        sudoLog.push('Jan 12 09:14:08 ' + host + ' sudo: ' + user + (allowed ? ' : COMMAND=' : ' : user NOT in sudoers : COMMAND=') + cmd.split(' ')[0]);
        if (sudoLog.length > 100) sudoLog.shift();
        if (!allowed) return fail(user + ' is not in the sudoers file.');
      }
      const actor = fs.actor(raw);
      if (!fs.users.has(actor)) return fail('sudo: unknown user ' + actor);
      if (actor !== 'root' && /^(?:systemctl (?:start|stop|restart|reload|enable|disable|mask|unmask)|hostnamectl set-hostname)/.test(cmd) &&
          !fs.member(actor,'sudo')) return fail('Failed to manage units: Interactive authentication required.');
      const tool = cmd.split(' ')[0];
      if ((/^(tree|nginx|needrestart|restic|jq|curl|ufw|nano)$/.test(tool) && !packages.has(tool)) ||
          ((tool === 'getfacl' || tool === 'setfacl') && !packages.has('acl')))
        return fail(tool + ': command not found',raw.startsWith('sudo ') ? 1 : 127);
      const result = step();
      if (falco && cmd === 'docker exec web-maint-1 dpkg --version' && typeof result === 'string') falco.event();
      if (audit && (typeof result === 'string' || !result.error)) {
        const change = cmd.match(/^(touch|chmod \d{3,4}) (\/[\w./-]+)$/);
        if (change) audit.changed(change[2], actor, change[1].split(' ')[0]);
      }
      return result;
    };
  }

  function select(raw: string, cmd: string): Action | undefined {
    if (raw.includes('\n')) {
      const [header,...rows] = raw.split('\n');
      if (raw.length > 4096 || rows.pop() !== 'EOF' || !rows.length) return;
      const body = rows.join('\n') + '\n';
      if (audit && header === auditHeader && rows.every(row => /^(?:#.*|-D|-b 8192|-f 1|-w \/[\w./-]+ -p (?:wa|rwxa|x) -k [\w-]+)?$/.test(row)))
        return () => fs.write('/etc/audit/rules.d/hardening.rules','root',body) ?? '';
      if (guide === 'security/sysctl' && header === sysctlHeader && rows.every(row => /^(?:#.*|[\w.]+ *= *\d+)?$/.test(row)))
        return () => fs.write('/etc/sysctl.d/99-hardening.conf','root',body) ?? body;
      return;
    }
    if (guide === 'runbooks') {
      const redirect = cmd.match(/^(date -u|hostname|systemctl --failed) (>>?) incident\.txt$/);
      if (redirect) return () => {
        const result = select(redirect[1],redirect[1])!();
        if (typeof result !== 'string') return result;
        return fs.write(fs.cwd() + '/incident.txt',fs.user(),result + '\n',redirect[2] === '>>') ?? '';
      };
    }
    if (provider && /^export (AWS_PROFILE|OCI_CLI_PROFILE|PATH)=/.test(raw)) return shellSetting(raw);
    const local = provider?.(raw) ?? scripts?.(raw,cmd) ?? incident?.action(raw,cmd) ?? diagnostics?.action(raw,cmd) ?? recipe?.action(raw,cmd) ?? observation?.action(raw,cmd) ?? recovery?.(raw,cmd);
    if (local) return local;
    if (provider && /^(aws|oci|gcloud) /.test(cmd)) return;
    if (guide === 'reference/commands/docker' && cmd === "curl -fsS -o /dev/null -w '%{http_code}\\n' http://127.0.0.1:4000/readyz") return () =>
      !docker.online() ? fail('curl: (7) Failed to connect to 127.0.0.1 port 4000\n000',7) :
      docker.serving('db') ? '200' : fail('curl: (22) The requested URL returned error: 503\n503',22);
    if (recipe && /^(docker |curl |psql |mysql |mariadb |redis-cli |my_print_defaults |mysqld )/.test(cmd) &&
        !['docker --version','docker version','docker compose version'].includes(cmd)) return;
    if (incident && /^docker /.test(cmd) && ['runbooks/config-deploy-fail','runbooks/deploy-rollback'].includes(guide)) return;
    if (recovery && /^(?:gzip |restic (?!version$)|update-grub$|docker )/.test(cmd)) return;
    if ((guide === 'how-to/monitoring-stack' || guide === 'how-to/centralized-logging') &&
        cmd.startsWith('docker ') && !['docker --version','docker compose version'].includes(cmd)) return;
    if (/^curl -(?:I|fsS) http:\/\/127\.0\.0\.1(?::(?:4000|8080))?\/(?:healthz|readyz)$/.test(cmd) &&
        (Object.hasOwn(readings,cmd) || guide === 'how-to/file-permissions')) return () => {
      const active = cmd.includes(':4000') ? appOnline() : running.has(cmd.includes(':8080') ? 'app' : 'nginx');
      return active ? readings[cmd] ?? '{"ready":true}' : fail('curl: (7) Failed to connect to 127.0.0.1: Connection refused',7);
    };
    const match = delivery?.(raw,cmd) ?? cloud?.(raw,cmd) ?? chrony?.action(raw,cmd) ?? netplan?.(raw,cmd) ?? storage?.(raw,cmd) ?? ports?.(raw,cmd) ??
      honeypot?.(raw,cmd) ?? wazuh?.action(raw,cmd) ?? secrets?.(raw,cmd) ?? bench?.(raw,cmd) ??
      bastion?.action(raw,cmd) ?? sshguard?.action(raw,cmd) ??
      temp?.(raw,cmd) ?? compiler?.(raw,cmd) ?? limits?.action(raw,cmd) ?? tools?.action(raw,cmd) ??
      vpn?.action(raw,cmd) ?? trivy?.action(raw,cmd) ?? crowdsec?.action(raw,cmd) ?? falco?.action(raw,cmd) ??
      sysctl?.(raw,cmd) ?? totp?.action(raw,cmd) ?? armor?.(raw,cmd) ?? audit?.action(raw,cmd) ??
      guideAction(raw,cmd) ??
      performanceAction(cmd) ??
      incidentAction(cmd) ??
      diagnosticAction(raw,cmd) ??
      serviceAction(raw,cmd) ??
      packageAction(raw,cmd) ??
      fs.accounts(raw,cmd,host) ??
      docker.action(raw,cmd) ??
      fs.fileAction(raw,cmd);
    if (match) return match;
    if ((crowdsec && /^(cscli|crowdsec|nft) /.test(cmd)) || (falco && cmd.startsWith('falco '))) return;
    if (cmd.startsWith('docker ') || (trivy && /^(trivy |jq )/.test(cmd)) || (vpn && /^(ip .*wg0|wg |wg-quick )/.test(cmd))) return;
    if (/^(apt(?:-get)? |systemctl |journalctl )/.test(cmd) &&
        !lab.commands.includes(raw) && !Object.hasOwn(readings,cmd)) return;
    // Workshop setup, grading and completion rules belong to the separate exercise.
    if (!scripts && !guide.startsWith('checklists/') && !incident && !diagnostics && !recipe && !recovery && !observation && !storage && !netplan && !delivery && !serviceGuide && !proxy && !site && lab.commands.includes(raw) && (!workshop || workshop.verify.some(([name]) => name === raw) ||
        /^(sudo )?(cat|nano) /.test(raw))) return () => lab.run(raw);
    if (Object.hasOwn(examples, raw)) return () => examples[raw];
    if (Object.hasOwn(readings, raw)) return () => readings[raw];
    if (Object.hasOwn(readings, cmd)) return () => readings[cmd];
  }

  function resolve(command: string) {
    command = expand(command);
    // Security checks and the following reload must share the inline service state.
    const check = guide === 'security/ssh' || guide === 'security/fail2ban' || guide === 'security/2fa' ||
      (crowdsec && command.startsWith('sudo crowdsec ')) || bastion || (wazuh && command.startsWith('sudo /var/ossec/'));
    const single = check && command.includes(' && ') ? undefined : action(command);
    if (single) return [single];
    if (command.includes('\n')) return [];
    const parts = command.split(/\s+&&\s+/);
    if (parts.length < 2 || parts.some(part => /^(sudo (?:-u [\w.-]+ )?)?(nano|systemctl edit) /.test(part))) return [];
    const actions = parts.map(action);
    return actions.every((step): step is Action => !!step) ? actions : [];
  }

  return {
    files: lab.files,
    examples,
    expand,
    host: () => host,
    prompt: () => fs.prompt(host),
    save(path: string, content: string, raw: string) {
      const actor = fs.actor(raw);
      const error = fs.write(path, actor, content);
      if (!error) audit?.changed(path, actor, 'nano');
      return error;
    },
    supports: (command: string) => !!resolve(command).length,
    run(raw: string): Output {
      const command = raw.trim();
      if (command === 'help') {
        lastExit = 0;
        const options = new Set([...commands, ...Object.keys(examples), ...lab.commands, 'whoami', 'id', 'hostname', 'pwd',
          'ls -la', 'cd ~', 'umask', 'uname -r', 'uptime', 'free -h', 'df -h', 'apt-mark showhold', 'docker ps -a']);
        return { text: [...options].filter(option => resolve(option).length).join('\n') };
      }
      const actions = resolve(command);
      if (!actions.length) {
        lastExit = 127;
        trivy?.abort();
        return fail('Bu komut henüz simülasyonda yok. Örnekler için help yaz.');
      }
      const lines = [];
      for (const step of actions) {
        const result = step();
        lastExit = typeof result === 'string' ? 0 : result.exitCode ?? (result.error ? 1 : 0);
        if (lastExit) trivy?.abort();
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
  const lines = new Set(commandLines(body.split('\n')).map(row => row.text));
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
  const auditScript = guide === 'security/docker' ?
    body.match(/```bash\n(#!\/usr\/bin\/env bash\n[\s\S]*?)\n```/)?.[1] : undefined;
  const shell = ubuntu(guide, examples, [], auditScript);
  return { commands: [...lines].filter(line => shell.supports(line)), examples:shell.examples, ...(auditScript && { auditScript }) };
}
