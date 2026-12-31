import { fail, guard, goal, noMatch, type Lab, type Output } from './labs/common.ts';
import { workshops } from './workshops.ts';
import { workshop } from './labs/workshop.ts';
import { composeLab } from './labs/compose.ts';
import { fail2banLab, cronLab, backupLab } from './labs/operations.ts';
import { postgresLab, redisLab } from './labs/databases.ts';
import { dnsLab, tlsLab } from './labs/connectivity.ts';
import { clockLab, shellLab, packagesLab, userLab, volumeLab, rotationLab } from './labs/system.ts';
import { siteLab, renewalLab, rollbackLab, lockoutLab } from './labs/release.ts';

const fstab = '/etc/fstab';
const root = 'LABEL=cloudimg-rootfs / ext4 defaults 0 1';
const swapEntry = '/swapfile none swap sw 0 0';

function swapLab(): Lab {
  const files = new Map([[fstab, '# <file system> <mount point> <type> <options> <dump> <pass>\n' + root + '\n']]);
  let created = false, privateFile = false, formatted = false, active = false, inspected = false;
  let swappiness = 60;
  let verified = '';
  const config = () => files.get(fstab)!;
  const entries = () => config().split('\n').map(line => line.split('#')[0].trim().replace(/\s+/g, ' ')).filter(Boolean);
  const missing = fail('/swapfile: No such file or directory');
  return {
    title: '2 GiB swap alanı oluştur',
    intro: '/swapfile dosyasını hazırla, etkinleştir ve bir sonraki açılış için /etc/fstab’a ekle.',
    files,
    help: `free -h
swapon --show
ls -lh /swapfile
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
grep swap /etc/fstab
sudo findmnt --verify
sudo systemctl daemon-reload`,
    goals: () => [
      goal('Dosya', created, 'Önce free -h ile durumu gör. Ardından sudo fallocate -l 2G /swapfile yaz.'),
      goal('İzinler', privateFile, 'sudo chmod 600 /swapfile ile erişimi dosya sahibiyle sınırla.'),
      goal('Biçim', formatted, 'sudo mkswap /swapfile ile swap imzası oluştur.'),
      goal('Etkinleştir', active, 'sudo swapon /swapfile ile alanı kullanıma aç.'),
      goal('Kapasite', inspected, 'free -h veya swapon --show ile etkin alanı kontrol et.'),
      goal('Kalıcı ayar', verified === config() && !!verified && entries().includes(swapEntry),
        entries().includes(swapEntry) ? 'sudo findmnt --verify ile dosyayı denetle. Aynı kayıt iki kez geçiyorsa birini sil.' :
          `sudo nano /etc/fstab ile dosyayı aç. Mevcut kök kaydını koruyup yeni satıra şunu yaz\n${swapEntry}`),
    ],
    run(command) {
      const cmd = command.replace(/^sudo /, '');
      if (cmd === 'free -h' || cmd === 'free --human') {
        inspected = active;
        return '               total       used       free     shared  buff/cache  available\n' +
          'Mem:           1.9Gi      1.2Gi      210Mi       12Mi       610Mi      710Mi\n' +
          (active ? 'Swap:          2.0Gi         0B      2.0Gi' : 'Swap:             0B         0B         0B');
      }
      if (/^swapon --show(=NAME,TYPE,SIZE(,USED)?)?$/.test(cmd)) {
        inspected = active;
        if (!active) return '';
        if (cmd.endsWith('SIZE')) return 'NAME      TYPE SIZE\n/swapfile file   2G';
        return cmd.endsWith('USED') ? 'NAME      TYPE SIZE USED\n/swapfile file   2G   0B' :
          'NAME      TYPE SIZE USED PRIO\n/swapfile file   2G   0B   -2';
      }
      if (/^ls -l[h]? \/swapfile$/.test(cmd)) {
        if (!created) return missing;
        return `-rw-${privateFile ? '------' : 'r--r--'} 1 root root ${cmd.includes('-lh') ? '2.0G' : '2147483648'} Jan 12 09:00 /swapfile`;
      }
      if (cmd === "grep '^/swapfile ' /etc/fstab" || cmd === 'grep swap /etc/fstab') {
        return config().split('\n').filter(row => cmd.includes('^') ? row.startsWith('/swapfile ') : row.includes('swap')).join('\n') || noMatch;
      }
      if (command === 'sudo fallocate -l 2G /swapfile' || command === 'sudo dd if=/dev/zero of=/swapfile bs=1M count=2048') {
        if (created) return guard('Dosya zaten var. ls -lh /swapfile ile izinleri kontrol et.');
        created = true;
        return cmd.startsWith('dd ') ? '2048+0 records in\n2048+0 records out' : '';
      }
      if (command === 'sudo chmod 600 /swapfile') {
        if (!created) return missing;
        privateFile = true;
        return '';
      }
      if (command === 'sudo mkswap /swapfile') {
        if (!created) return missing;
        if (active) return guard('Etkin swap dosyası yeniden biçimlendirilemez.');
        if (!privateFile) return guard('Dosyayı yalnızca root okuyabilmeli. Önce izinleri düzelt.');
        formatted = true;
        return 'Setting up swapspace version 1, size = 2 GiB (2147479552 bytes)';
      }
      if (command === 'sudo swapon /swapfile') {
        if (!created) return missing;
        if (!formatted) return fail('swapon: /swapfile: read swap header failed');
        if (active) return fail('swapon: /swapfile: Device or resource busy');
        active = true;
        return '';
      }
      if (command === 'sudo swapoff /swapfile') {
        if (!active) return fail('swapoff: /swapfile: swapoff failed: Invalid argument');
        active = inspected = false;
        return '';
      }
      if (command === 'sudo rm /swapfile') {
        if (!created) return missing;
        if (active) return fail("rm: cannot remove '/swapfile': Operation not permitted");
        created = privateFile = formatted = false;
        verified = '';
        return '';
      }
      const change = command.match(/^sudo sysctl vm\.swappiness=(\d{1,3})$/);
      if (change) {
        if (+change[1] > 200) return fail('sysctl: setting key "vm.swappiness": Invalid argument');
        swappiness = +change[1];
        files.set('/proc/sys/vm/swappiness',swappiness + '\n');
      }
      if (cmd === 'sysctl vm.swappiness' || change) return 'vm.swappiness = ' + swappiness;
      if (command === "echo 'vm.swappiness=10' | sudo tee -a /etc/sysctl.conf") {
        const file = '/etc/sysctl.conf';
        files.set(file, (files.get(file) ?? '') + 'vm.swappiness=10\n');
        return 'vm.swappiness=10';
      }
      if (cmd === "stat -c '%U %G %a' /swapfile") return created ? 'root root ' + (privateFile ? '600' : '644') : missing;
      if (/^echo (['"])\/swapfile none swap sw 0 0\1 \| sudo tee -a \/etc\/fstab$/.test(command)) {
        files.set(fstab, config() + swapEntry + '\n');
        return swapEntry;
      }
      if (/^findmnt --verify( --quiet)?$/.test(cmd)) {
        const rows = entries();
        if (!rows.includes(root)) return guard('Bu örnekte kök dosya sistemi kaydını koru.\n' + root);
        if (rows.some(row => row !== root && row !== swapEntry) || new Set(rows).size !== rows.length)
          return fail('/etc/fstab: Hatalı veya yinelenen kayıt. Altı alanı ve dosya yolunu kontrol et.');
        if (rows.includes(swapEntry) && !formatted) return fail('/swapfile: Geçerli bir swap alanı bulunamadı.');
        verified = config();
        return cmd.endsWith('--quiet') ? '' : 'Success, no errors or warnings detected';
      }
      if (command === 'sudo systemctl daemon-reload') {
        return verified && verified === config() ? '' : guard('Önce swap kaydını findmnt --verify ile denetle.');
      }
    },
  };
}

const periodic = '/etc/apt/apt.conf.d/20auto-upgrades';
const policy = '/etc/apt/apt.conf.d/50unattended-upgrades';
const security = '"${distro_id}:${distro_codename}-security";';
const daily = 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\nAPT::Periodic::AutocleanInterval "7";';

function validSetting(path: string, key: string, value: string) {
  if (path === periodic) {
    return /^APT::Periodic::(Update-Package-Lists|Unattended-Upgrade|AutocleanInterval)$/.test(key) && /^\d+$/.test(value);
  }
  if (key === 'Unattended-Upgrade::Automatic-Reboot-Time') return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  return /^Unattended-Upgrade::(Automatic-Reboot|Remove-Unused-Kernel-Packages|Remove-Unused-Dependencies)$/.test(key)
    && /^(true|false)$/.test(value);
}

function updatesLab(): Lab {
  const files = new Map([
    [periodic, 'APT::Periodic::Update-Package-Lists "0";\nAPT::Periodic::Unattended-Upgrade "0";\n'],
    [policy, `Unattended-Upgrade::Allowed-Origins {
    // ${security}
};
// Unattended-Upgrade::Automatic-Reboot "false";
`],
  ]);
  let tested = '', timer = false;
  const config = () => files.get(periodic) + '\n' + files.get(policy);
  function settings() {
    const values = new Map<string, string>();
    let error = '';
    for (const path of [periodic, policy]) {
      const body = files.get(path) ?? '';
      let group = '';
      for (const [index, raw] of body.split('\n').entries()) {
        const line = raw.split('//')[0].trim();
        if (!line) continue;
        const section = line.match(/^Unattended-Upgrade::(Allowed-Origins|Package-Blacklist) \{$/);
        if (path === policy && !group && section) {
          group = section[1];
          continue;
        }
        if (group && line === '};') { group = ''; continue; }
        if (group === 'Package-Blacklist') {
          // Only literal package prefixes and exact names. Never run user-supplied regular expressions.
          const pattern = line.match(/^"([a-z0-9][a-z0-9-]+\$?)";$/);
          if (!pattern) return { values, error: path + ' · Simülasyonda yalnızca basit paket adları ve sonda $ desteklenir.' };
          values.set('exclude:' + pattern[1], pattern[1]);
          continue;
        }
        if (group === 'Allowed-Origins' && line === security && !values.has('security')) { values.set('security', line); continue; }
        const match = line.match(/^([\w:-]+)\s+"([^"]+)"\s*;$/);
        if (!match || group || values.has(match[1]) || !validSetting(path, match[1], match[2])) {
          error = `${path} · Satır ${index + 1} bu alıştırmada geçersiz veya yinelenmiş. Anahtarı, çift tırnakları ve noktalı virgülü kontrol et.`;
          return { values, error };
        }
        values.set(match[1], match[2]);
      }
      if (group) error = path + ' · ' + group + ' bloğunu }; ile kapat.';
    }
    return { values, error };
  }
  return {
    title: 'Güvenlik güncellemelerini otomatikleştir',
    intro: 'Paket kurulu. Günlük liste yenileme ve kurulumu aç, önbelleği 7 günde bir temizle. Güvenlik kaynağını etkinleştir.',
    files,
    help: `apt-config dump
apt-config dump | grep Periodic
sudo unattended-upgrade --dry-run --debug
systemctl status apt-daily-upgrade.timer`,
    goals() {
      const { values, error } = settings();
      return [
        goal('Günlük kurulum', !error && values.get('APT::Periodic::Update-Package-Lists') === '1' &&
          values.get('APT::Periodic::Unattended-Upgrade') === '1' && values.get('APT::Periodic::AutocleanInterval') === '7',
          error || `sudo nano ${periodic}\n${daily}`),
        goal('Güvenlik kaynağı', !error && values.has('security'),
          `sudo nano ${policy} ile dosyayı aç. Allowed-Origins içindeki güvenlik satırının başından // işaretini sil.`),
        goal('Kuru deneme', tested === config(), 'sudo unattended-upgrade --dry-run --debug ile kurulumu değişiklik yapmadan dene.'),
        goal('Zamanlayıcı', timer, 'systemctl status apt-daily-upgrade.timer ile zamanlayıcının durumuna bak.'),
      ];
    },
    run(command) {
      const cmd = command.replace(/^sudo /, '');
      if (/^systemctl (is-active|status) apt-daily-upgrade\.timer$/.test(cmd)) {
        timer = true;
        return cmd.includes('is-active') ? 'active' : '● apt-daily-upgrade.timer\n   Active: active (waiting)\n Triggers: apt-daily-upgrade.service';
      }
      const { values, error } = settings();
      if (error && /^(apt |apt-config |unattended-upgrade)/.test(cmd)) return fail(error);
      if (command === 'sudo apt update') return 'Reading package lists... Done';
      if (/^sudo apt install (?:-y )?unattended-upgrades(?: apt-listchanges)?$/.test(command)) return 'unattended-upgrades is already the newest version.';
      const dump = cmd.match(/^apt-config dump(?: \| grep (['"]?)([\w:-]+)\1)?$/);
      if (dump) {
        const lines = [...values].map(([key, value]) => key === 'security' ?
          'Unattended-Upgrade::Allowed-Origins:: ' + value : key.startsWith('exclude:') ?
          `Unattended-Upgrade::Package-Blacklist:: "${value}";` : `${key} "${value}";`);
        return dump[2] ? lines.filter(line => line.includes(dump[2])).join('\n') || noMatch : lines.join('\n');
      }
      if (/^sudo unattended-upgrades? --dry-run(?: --debug)?$/.test(command)) {
        if (!values.has('security')) return fail('No allowed origins found. 50unattended-upgrades içindeki güvenlik kaynağını kontrol et.');
        tested = config();
        const excluded = [...values].filter(([key]) => key.startsWith('exclude:')).map(([,pattern]) => pattern);
        const checks = ['openssl','ornek-uygulama','ornek-uygulama-cli'].map(name => {
          const skip = excluded.some(p => p.endsWith('$') ? name === p.slice(0,-1) : name.startsWith(p));
          return (skip ? 'Simülasyon · hariç tutulan paket: ' : 'Checking: ') + name;
        });
        return ['Allowed origins are: o=Ubuntu,a=noble-security', 'Initial blacklist: ' + excluded.join(', '),
          ...checks, 'Dry run complete. No packages installed.'].join('\n');
      }
    },
  };
}

const sshConfig = '/etc/ssh/sshd_config';
const management = '203.0.113.10';
const allow = (port: number) => [80, 443].includes(port) ? `allow ${port}/tcp` :
  `allow from ${management} to any port ${port} proto tcp`;

function networkLab(ssh: boolean): Lab {
  const files = new Map<string, string>();
  if (ssh) files.set(sshConfig, '# SSH service\nPort 22\nPermitRootLogin no\nPasswordAuthentication no\n');
  const rules = new Set(ssh ? [22] : []);
  const comments = new Map<number,string>();
  let enabled = ssh, deny = ssh, inspected = false, connected = false;
  let port = 22, tested = '';
  const config = () => files.get(sshConfig) ?? '';
  function checkSSH() {
    const options = new Map<string, string>();
    for (const [index, line] of config().split('\n').entries()) {
      const text = line.split('#')[0].trim().toLowerCase();
      if (!text) continue;
      const [key, value, ...rest] = text.split(/\s+/);
      if (options.has(key) || rest.length || !value ||
          !(key === 'port' ? ['22', '2222'].includes(value) :
            ['clientaliveinterval','clientalivecountmax','maxauthtries','maxsessions'].includes(key) ?
              /^\d{1,5}$/.test(value) :
              ['permitrootlogin','passwordauthentication','allowtcpforwarding','allowagentforwarding','x11forwarding'].includes(key) &&
              ['no', 'yes'].includes(value))) {
        return guard(`${sshConfig} · Satır ${index + 1} geçersiz veya yinelenmiş. Port (22 veya 2222) ve rehberdeki SSH ayarlarını kontrol et.`);
      }
      options.set(key, value);
    }
    if (options.get('permitrootlogin') !== 'no' || options.get('passwordauthentication') !== 'no')
      return guard('PermitRootLogin no ve PasswordAuthentication no satırlarını koru.');
    if (Number(options.get('maxsessions')) === 0 || Number(options.get('maxauthtries')) === 0)
      return guard('Yönetim hesabı için oturum açmaya izin veren pozitif sınırlar kullan.');
    return Number(options.get('port') ?? 22);
  }
  const sshHint = `sudo ufw ${allow(22)}`;
  return {
    title: ssh ? 'SSH portunu 2222’ye taşı' : 'UFW ile web sunucusunu koru',
    intro: ssh ? `SSH servis modunda. Yönetim IP’n ${management}. İlk oturumu koru, yeni bağlantıyı doğruladıktan sonra 22 kuralını kaldır.` :
      `SSH erişimini ${management} ile sınırla. Web trafiğine 80 ve 443 üzerinden izin ver, diğer gelen bağlantıları reddet.`,
    files,
    help: `sudo ss -lntp
sudo ufw status verbose
sudo ufw status numbered
sudo ufw show added
sudo ufw delete NUMARA
${sshHint}
${ssh ? `sudo ufw ${allow(2222)}
systemctl is-active ssh.socket
sudo sshd -t
sudo sshd -t && sudo systemctl reload ssh.service
sudo ss -lntp | grep 2222
ssh -v -p 2222 localhost
ssh -p 2222 ops@web-01` :
      'sudo ufw allow 80/tcp\nsudo ufw allow 443/tcp\nsudo ufw default deny incoming\nsudo ufw enable'}`,
    goals: () => ssh ? [
      goal('UFW', rules.has(2222), `sudo ufw ${allow(2222)}`),
      goal('Yapılandırma', checkSSH() === 2222, `sudo nano ${sshConfig} ile Port satırını 2222 yap. Diğer ayarları koru.`),
      goal('Sözdizimi', tested === config() && !!tested, 'sudo sshd -t ile kaydettiğin dosyayı denetle. Başarıda çıktı gelmez.'),
      goal('Dinleyici', port === 2222 && inspected, port === 2222 ? 'sudo ss -lntp | grep 2222 ile dinleyiciyi doğrula.' :
        'sudo sshd -t && sudo systemctl reload ssh.service ile ayarı denetle ve yükle.'),
      goal('Yeni oturum', connected, 'ssh -p 2222 ops@web-01 ile yönetim bilgisayarından ikinci bir bağlantı dene.'),
      goal('Eski kural', !rules.has(22), 'sudo ufw status numbered ile 22/tcp satırını bul. sudo ufw delete NUMARA ile kaldır.'),
    ] : [
      goal('Yönetim', rules.has(22), sshHint),
      goal('HTTP', rules.has(80), 'sudo ufw allow 80/tcp'),
      goal('HTTPS', rules.has(443), 'sudo ufw allow 443/tcp'),
      goal('Politika', deny, 'sudo ufw default deny incoming'),
      goal('Etkinleştir', enabled, 'sudo ufw show added ile kuralları incele, ardından sudo ufw enable yaz.'),
      goal('Doğrula', inspected, 'sudo ufw status verbose ile etkin kuralları ve varsayılan politikayı oku.'),
    ],
    run(command) {
      const cmd = command.replace(/^sudo /, '');
      if (/^ss -l(?:nt|tn)(?:u)?p(?: ?\| ?grep (?:sshd|22|2222))?$/.test(cmd)) {
        const filter = cmd.split('grep ')[1];
        const line = `LISTEN 0 128 0.0.0.0:${port} 0.0.0.0:* users:(("sshd",pid=824,fd=3))`;
        if (filter && !line.includes(filter)) return noMatch;
        if (ssh) inspected = port === 2222;
        return filter ? line : 'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n' + line;
      }
      if (command === 'sudo apt update') return 'Reading package lists... Done';
      if (command === 'sudo apt install ufw') return 'ufw is already the newest version.';
      if (command === 'sudo ufw show added') return 'Added user rules:\n' + [...rules].map(p =>
        'ufw ' + allow(p) + (comments.has(p) ? " comment '" + comments.get(p) + "'" : '')).join('\n');
      if (/^sudo ufw status( verbose| numbered)?$/.test(command)) {
        if (!enabled) return 'Status: inactive';
        if (!ssh && cmd.endsWith('verbose')) inspected = true;
        const verbose = cmd.endsWith('verbose');
        const rows = [...rules].map((p, i) => {
          const n = cmd.endsWith('numbered') ? `[ ${i + 1}] ` : '';
          return n + (p + '/tcp').padEnd(12) + (verbose ? 'ALLOW IN    ' : 'ALLOW       ') + (p === 80 || p === 443 ? 'Anywhere' : management) +
            (comments.has(p) ? ' # ' + comments.get(p) : '');
        });
        return ['Status: active', ...(verbose ? ['Default: deny (incoming), allow (outgoing)'] : []),
          'To          Action      From', ...rows].join('\n');
      }
      if (command === 'sudo ufw default deny incoming') {
        deny = true;
        if (!ssh) inspected = false;
        return "Default incoming policy changed to 'deny'";
      }
      if (command === 'sudo ufw enable') {
        if (enabled) return 'Firewall is already active';
        if (!rules.has(22) || !deny) return guard('Önce yönetim IP’sinden SSH erişimini ve gelen trafik için ret politikasını ayarla.');
        enabled = true;
        return 'Firewall is active and enabled on system startup';
      }
      if (command.startsWith('sudo ufw allow ') || command.startsWith('sudo ufw delete ')) {
        const action = cmd.slice(4).replace(/ comment ('[^']*'|"[^"]*")$/, '');
        const remove = action.startsWith('delete ');
        const rule = action.replace(/^delete /, '');
        const number = remove && /^\d+$/.test(rule);
        if (number && !enabled) return fail('UFW kapalı. Eklenen kuralları sudo ufw show added ile incele.');
        const target = number ? [...rules][Number(rule) - 1] :
          (ssh ? [22, 2222] : [22, 80, 443]).find(p => allow(p) === rule);
        if (!target) return guard('Kuralı kontrol et. SSH iznini yalnızca yönetim IP’sine ver. Desteklenen kurallar için help yaz.');
        if (remove) {
          if (!rules.has(target)) return fail('Could not delete non-existent rule');
          if (!ssh && target === 22) return guard('Yönetim IP’sinin SSH iznini koru.');
          if (target === port || (target === 22 && !connected))
            return guard('Yönetim bağlantısını koru. Yeni porttan ikinci SSH oturumunu doğrulamadan eski kuralı silme.');
          if (ssh && target === 22 && (tested !== config() || checkSSH() !== port))
            return guard('Kayıtlı SSH ayarlarını ve çalışan portu doğrulamadan 22 kuralını silme.');
          rules.delete(target);
          comments.delete(target);
        } else {
          const comment = cmd.match(/ comment ['"]([^'"]+)['"]$/)?.[1];
          if (comment && comments.get(target) !== comment) {
            comments.set(target,comment);
            if (rules.has(target)) return 'Rule updated';
          }
          if (rules.has(target)) return 'Skipping adding existing rule';
          rules.add(target);
        }
        if (!ssh) inspected = false;
        return remove ? 'Rule deleted' : enabled ? 'Rule added' : 'Rules updated';
      }
      if (!ssh) return;
      if (cmd === 'systemctl is-active ssh.socket') return fail('inactive');
      if (command === 'sudo sshd -t') {
        const candidate = checkSSH();
        if (typeof candidate !== 'number') return candidate;
        tested = config();
        return '';
      }
      if (/^sudo systemctl reload ssh(\.service)?$/.test(command)) {
        if (!tested || tested !== config()) return guard('Son kayıttan sonra sudo sshd -t ile ayarları doğrula.');
        const candidate = checkSSH();
        if (typeof candidate !== 'number') return candidate;
        if (!rules.has(candidate)) return guard('Önce yeni port için yönetim IP’sine UFW izni ver.');
        port = candidate;
        inspected = connected = false;
        return '';
      }
      if (/^ssh (?:-v )?-p 2222 (?:ops@web-01|kullanici@sunucu-ip|localhost)$/.test(cmd)) {
        const local = cmd.endsWith('localhost');
        if (!local && !rules.has(2222)) return fail('ssh: connect to host web-01 port 2222: Connection timed out');
        if (port !== 2222) return fail('ssh: port 2222: Connection refused');
        if (local) return fail('Connection established.\nPermission denied (publickey).');
        connected = true;
        return `[Yönetim bilgisayarı · ${management}]\nAuthenticated to web-01 using "publickey".\nWelcome to Ubuntu 24.04 LTS`;
      }
    },
  };
}

function proxyLab(): Lab {
  const path = '/etc/nginx/snippets/portal.conf';
  const files = new Map([[path, '# location /healthz içinde yüklenir\nproxy_pass http://127.0.0.1:3000;\n']]);
  const config = () => files.get(path)!;
  const target = () => (config() ?? '').replace(/#.*/g, '').trim()
    .match(/^proxy_pass\s+http:\/\/127\.0\.0\.1:(300[01])(?:\/healthz)?\s*;$/)?.[1];
  let tested = '', loaded = '', port = '3000';
  let local = false, external = false, failures = 1;
  return {
    title: 'Nginx 502 hatasını gider',
    intro: 'Dağıtımdan sonra portal.example.com yanıt vermiyor. Onaylı uygulama portu 3001. Yerel /healthz yanıtını kontrol et, Nginx hedefini düzelt ve HTTPS üzerinden tekrar dene.',
    files,
    help: `curl -I https://portal.example.com/healthz
sudo tail -n 50 /var/log/nginx/error.log
sudo ss -lntp | grep portal
curl -I http://127.0.0.1:3001/healthz
sudo nginx -t
sudo systemctl reload nginx`,
    goals: () => [
      goal('Yerel yanıt', local, 'sudo ss -lntp | grep portal ile dinleyiciyi bul. curl -I http://127.0.0.1:3001/healthz ile yanıtı kontrol et.'),
      goal('Hedef', target() === '3001', `sudo nano ${path} ile proxy_pass satırını düzelt.\nproxy_pass http://127.0.0.1:3001;`),
      goal('Sözdizimi', !!tested && tested === config(), 'sudo nginx -t ile kaydettiğin dosyayı denetle.'),
      goal('Yeniden yükle', port === '3001' && loaded === config(), 'sudo systemctl reload nginx ile doğruladığın ayarı yükle.'),
      goal('HTTPS', external, 'curl -I https://portal.example.com/healthz ile 200 yanıtını doğrula.'),
    ],
    run(command) {
      const cmd = command.replace(/^sudo /, '');
      if (/^ss -lntp( \| grep portal)?$/.test(cmd))
        return 'LISTEN 0 128 127.0.0.1:3001 0.0.0.0:* users:(("portal",pid=1084,fd=5))';
      if (/^tail -n 50 \/var\/log\/nginx\/error\.log$/.test(cmd))
        return `[error] *${failures} connect() failed (111: Connection refused) while connecting to upstream, upstream: "http://127.0.0.1:3000/healthz"`;
      const request = cmd.match(/^curl -(I|sI|Is|fsSI) (https:\/\/portal\.example\.com|http:\/\/127\.0\.0\.1:300[01])\/healthz$/);
      if (request) {
        if (request[2].startsWith('http:')) {
          if (request[2].endsWith(':3000')) return fail('curl: (7) Failed to connect to 127.0.0.1 port 3000: Connection refused',7);
          local = true;
          return 'HTTP/1.1 200 OK\nContent-Type: text/plain';
        }
        if (port === '3000') {
          failures++;
          return request[1].includes('f') ? fail('HTTP/2 502\ncurl: (22) The requested URL returned error: 502',22) : 'HTTP/2 502\nserver: nginx';
        }
        external = true;
        return 'HTTP/2 200\nserver: nginx\ncontent-type: text/plain';
      }
      if (command === 'sudo nginx -t') {
        if (!target()) return guard(`${path} · Bu dosyada tek bir proxy_pass satırı kullan. Yerel HTTP adresini, 3000 veya 3001 portunu ve noktalı virgülü kontrol et.`);
        tested = config();
        return 'nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful';
      }
      if (/^sudo systemctl reload nginx(\.service)?$/.test(command)) {
        if (!tested || tested !== config()) return guard('Önce son kaydı sudo nginx -t ile denetle.');
        port = target()!;
        loaded = tested;
        external = false;
        return '';
      }
    },
  };
}

function serviceLab(): Lab {
  const path = '/etc/systemd/system/app.service';
  const files = new Map([[path, `[Unit]
Description=App Service

[Service]
User=deployer
Group=deployer
ExecStart=/opt/app/start.sh
Restart=no

[Install]
WantedBy=multi-user.target
`]]);
  const config = () => files.get(path)!;
  let tested = '', loaded = '';
  let enabled = false, active = false, inspected = false, logs = false;
  const journal: string[] = [];

  // This exercise accepts the supplied unit and a small set of [Service] edits.
  function readUnit() {
    const lines = config().split('\n').map(line => line.trim().replace(/\s*=\s*/, '='))
      .filter(line => line && !/^[#;]/.test(line));
    if (lines.slice(0, 3).join('\n') !== '[Unit]\nDescription=App Service\n[Service]' ||
        lines.slice(-2).join('\n') !== '[Install]\nWantedBy=multi-user.target')
      return { error: 'Örnek [Unit] ve [Install] bölümlerini koru. Ayarları [Service] altında düzenle.' };
    const settings = new Map<string, string>();
    for (const line of lines.slice(3, -2)) {
      const match = line.match(/^(User|Group|ExecStart|Restart|RestartSec|NoNewPrivileges)=(.+)$/);
      if (!match || settings.has(match[1])) return { error: `Desteklenmeyen veya yinelenen satır: ${line}` };
      settings.set(match[1], match[2]);
    }
    if (settings.get('User') !== 'deployer' || settings.get('Group') !== 'deployer' || settings.get('ExecStart') !== '/opt/app/start.sh')
      return { error: 'User=deployer, Group=deployer ve ExecStart=/opt/app/start.sh satırlarını koru.' };
    const restart = settings.get('Restart') ?? 'no';
    const delay = settings.get('RestartSec') ?? '0';
    const privileges = settings.get('NoNewPrivileges') ?? 'no';
    if (!/^(no|on-failure|always)$/.test(restart) || !/^\d+s?$/.test(delay))
      return { error: 'Restart ve RestartSec değerlerini kontrol et. Süreyi saniye olarak yaz.' };
    if (!/^(yes|true|on|1|no|false|off|0)$/.test(privileges))
      return { error: 'NoNewPrivileges için true veya false kullan.' };
    return { policy: restart === 'on-failure' && /^5s?$/.test(delay), protected: /^(yes|true|on|1)$/.test(privileges) };
  }
  return {
    title: 'Bir systemd servisini devreye al',
    intro: 'app.service yalnızca hata sonrası 5 saniye bekleyip yeniden başlasın. Yeni ayrıcalık edinmesini engelle, açılışta çalıştır ve günlükleri kontrol et.',
    files,
    help: `systemd-analyze verify ${path}
sudo systemctl daemon-reload
sudo systemctl enable --now app
systemctl is-enabled app
systemctl status app --no-pager
systemctl show -p MainPID -p Restart -p NRestarts app
journalctl -u app -n 20 --no-pager
sudo systemctl disable --now app`,
    goals() {
      const unit = readUnit();
      return [
        goal('Hata sonrası', !!unit.policy, unit.error ?? `sudo nano ${path} ile [Service] bölümündeki Restart satırını değiştir ve bekleme süresini ekle.\nRestart=on-failure\nRestartSec=5`),
        goal('Ayrıcalıklar', !!unit.protected, `sudo nano ${path} ile [Service] altına NoNewPrivileges=true ekle.`),
        goal('Denetle', !!tested && tested === config(), `systemd-analyze verify ${path} ile birim dosyasını kontrol et.`),
        goal('Yükle', !!loaded && loaded === config(), 'sudo systemctl daemon-reload ile dosyayı systemd’ye okut.'),
        goal('Başlat', enabled && active, 'sudo systemctl enable --now app ile açılışta etkinleştir ve hemen başlat.'),
        goal('Durum', inspected, 'systemctl status app --no-pager ile servisin çalıştığını doğrula.'),
        goal('Günlükler', logs, 'journalctl -u app -n 20 --no-pager ile son kayıtları incele.'),
      ];
    },
    run(command) {
      const cmd = command.replace(/^sudo /, '');
      if (cmd === 'systemd-analyze verify ' + path) {
        const { error } = readUnit();
        if (error) return guard(path + ' · ' + error);
        tested = config();
        return '';
      }
      if (command === 'sudo systemctl daemon-reload') {
        if (!tested || tested !== config()) return guard('Önce son kaydı systemd-analyze verify ile denetle.');
        const unit = readUnit();
        if (!unit.policy || !unit.protected) return guard('Dosya okunabiliyor. Yüklemeden önce yeniden başlatma ve ayrıcalık ayarlarını tamamla.');
        loaded = tested;
        return '';
      }
      if (/^sudo systemctl (enable( --now)?|disable --now|start) app(\.service)?$/.test(command)) {
        if (!loaded || loaded !== config()) return guard('Önce doğruladığın dosyayı sudo systemctl daemon-reload ile yükle.');
        if (cmd.includes('disable')) {
          if (active) journal.push('web-01 systemd[1]: Stopped App Service.');
          active = enabled = inspected = logs = false;
          return '';
        }
        if (cmd.includes('enable')) enabled = true;
        if (!active && (cmd.includes('--now') || cmd.includes('start'))) {
          active = true;
          journal.push('web-01 systemd[1]: Started App Service.', 'web-01 start.sh[2048]: Ready on 127.0.0.1:8080');
          if (journal.length > 50) journal.splice(0, journal.length - 50);
        }
        return '';
      }
      if (/^systemctl is-enabled app(\.service)?$/.test(cmd)) return enabled ? 'enabled' : fail('disabled');
      if (/^systemctl is-active app(\.service)?$/.test(cmd)) return active ? 'active' : fail('inactive');
      if (/^systemctl status app(\.service)?( --no-pager)?$/.test(cmd)) {
        const status = `● app.service - App Service\n   Loaded: loaded (${path}; ${enabled ? 'enabled' : 'disabled'})\n   Active: `;
        if (!active) return fail(status + 'inactive (dead)');
        inspected = enabled;
        return status + 'active (running)\n Main PID: 2048 (start.sh)';
      }
      if (/^systemctl show -p MainPID -p Restart -p NRestarts app(\.service)?$/.test(cmd))
        return `MainPID=${active ? 2048 : 0}\nRestart=${loaded ? 'on-failure' : 'no'}\nNRestarts=0`;
      const tail = cmd.match(/^journalctl -u app(?:\.service)? -n (20|50) --no-pager$/);
      if (tail) {
        logs = active;
        return journal.slice(-Number(tail[1])).join('\n') || '-- No entries --';
      }
    },
  };
}

function permissionsLab(): Lab {
  const path = '/opt/app/start.sh';
  let group = 'root', mode = '640';
  let inspected = false, active = false, ready = false;
  const approved = () => group === 'app' && mode === '750';
  const permissions = () => '-' + [...mode].map(digit =>
    ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx'][Number(digit)]).join('');
  return {
    title: 'Başlangıç betiğinin izinlerini düzelt',
    intro: 'app.service dağıtımdan sonra başlamıyor. Onaylı betik root:app sahipliğinde olmalı. Sahibi tüm izinlere, app grubu yalnızca okuma ve çalıştırma iznine sahip olsun. Diğerlerine erişim verme.',
    files: new Map(),
    help: `systemctl status app --no-pager
journalctl -u app -n 20 --no-pager
systemctl show app -p User -p Group -p ExecStart
namei -l ${path}
ls -l ${path}
sudo chown root:app ${path}
sudo chmod 750 ${path}
stat -c '%U:%G %a' ${path}
sudo systemctl start app
systemctl is-active app
curl -fsS http://127.0.0.1:4000/readyz`,
    goals: () => [
      goal('Hata kaydı', inspected, 'journalctl -u app -n 20 --no-pager ile çalıştırılamayan dosyayı bul.'),
      goal('Grup', group === 'app', `namei -l ${path} ile yolu incele. sudo chown root:app ${path} ile grubu düzelt.`),
      goal('İzinler', mode === '750', `sudo chmod 750 ${path} ile izinleri rwxr-x--- yap.`),
      goal('Servis', active, 'sudo systemctl start app ile servisi başlat.'),
      goal('Hazır olma', ready, 'curl -fsS http://127.0.0.1:4000/readyz ile uygulamanın hazır olduğunu doğrula.'),
    ],
    run(command) {
      const cmd = command.replace(/^sudo /, '');
      if (/^systemctl status app(\.service)?( --no-pager)?$/.test(cmd))
        return active ? '● app.service\n   Active: active (running)' : fail('× app.service\n   Active: failed\n   ExecStart=' + path + ' (status=203/EXEC)');
      if (/^journalctl -u app(\.service)? -n 20( --no-pager)?$/.test(cmd)) {
        inspected = true;
        return `web-01 systemd[1]: app.service: Failed to execute ${path}: Permission denied` +
          (active ? '\nweb-01 systemd[1]: Started App Service.' : '');
      }
      if (cmd === 'systemctl show app -p User -p Group -p ExecStart')
        return 'User=app\nGroup=app\nExecStart={ path=' + path + ' ; argv[]=' + path + ' ; ... }';
      if (cmd === 'namei -l ' + path)
        return `f: ${path}\ndrwxr-xr-x root root /\ndrwxr-xr-x root root opt\ndrwxr-xr-x root root app\n${permissions()} root ${group} start.sh`;
      if (/^ls -l[ahd]? \/opt\/app\/start\.sh$/.test(cmd))
        return `${permissions()} 1 root ${group} 328 May 12 09:12 ${path}`;
      if (cmd === `stat -c '%U:%G %a' ${path}` || cmd === `stat -c "%U:%G %a" ${path}`) return `root:${group} ${mode}`;
      if (/^sudo (chown (root)?:app|chgrp app) \/opt\/app\/start\.sh$/.test(command)) {
        group = 'app';
        return '';
      }
      const change = command.match(/^sudo chmod (0?[0-7]{3}|(?:u|g|ug)\+x) \/opt\/app\/start\.sh$/);
      if (change) {
        const arg = change[1];
        const next = arg.includes('+') ?
          (arg.includes('u') ? '7' : mode[0]) + (arg.includes('g') ? '5' : mode[1]) + '0' : arg.slice(-3);
        if (!/^[67][45]0$/.test(next)) return guard('Sahibin okuma ve yazma, grubun okuma iznini koru. Gruba yazma veya diğerlerine erişim verme.');
        mode = next;
        return '';
      }
      if (/^sudo systemctl start app(\.service)?$/.test(command)) {
        if (!approved()) return guard('Başlatmadan önce sahipliği ve çalıştırma bitlerini stat ile incele. Onaylı değer root:app 750.');
        active = true;
        return '';
      }
      if (/^systemctl is-active app(\.service)?$/.test(cmd)) return active ? 'active' : fail('failed');
      if (cmd === 'curl -fsS http://127.0.0.1:4000/readyz') {
        ready = active;
        return ready ? '{"ready":true}' : fail('curl: (7) Connection refused');
      }
    },
  };
}

function dockerLab(): Lab {
  const path = '/etc/docker/daemon.json';
  const defaults = { 'log-driver': 'json-file', 'live-restore': true, 'no-new-privileges': true, icc: false };
  const files = new Map([[path, JSON.stringify({ ...defaults, 'log-opts': {} }, null, 2) + '\n']]);
  const config = () => files.get(path)!;
  const validate = 'sudo dockerd --validate --config-file=' + path;
  const jq = `jq -se 'length == 1 and (.[0] | type == "object")' ${path} > /dev/null`;
  const inspect = "docker inspect -f '{{json .HostConfig.LogConfig}}' orders-api-1";
  const recreate = 'docker compose up -d --no-deps --force-recreate api';
  let tested = '', loaded = '', container = '';
  let composeChecked = false, inspected = false, healthy = false, restarted = false;

  function readObject() {
    try {
      const value = JSON.parse(config());
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch { return; }
  }

  function readConfig() {
    const data = readObject();
    if (!data) return { error: 'Dosyada tek bir geçerli JSON nesnesi olmalı. Çift tırnakları ve virgülleri kontrol et.' };
    if (Object.entries(defaults).some(([key, value]) => data[key] !== value) ||
        Object.keys(data).some(key => !Object.hasOwn(defaults, key) && key !== 'log-opts'))
      return { error: 'Bu alıştırmada mevcut daemon ayarlarını koru. Yalnız log-opts alanını düzenle.' };
    const options = data['log-opts'];
    if (!options || typeof options !== 'object' || Array.isArray(options) ||
        Object.entries(options).some(([key, value]) => !['max-size', 'max-file'].includes(key) || typeof value !== 'string'))
      return { error: 'log-opts bir nesne olmalı. max-size ve max-file değerlerini çift tırnak içinde yaz.' };
    if (('max-size' in options && !/^[1-9]\d*m$/.test(options['max-size'])) ||
        ('max-file' in options && !/^[1-9]\d*$/.test(options['max-file'])))
      return { error: 'Bu örnekte boyutu m birimiyle, dosya sayısını pozitif tam sayı olarak belirt.' };
    return { correct: options['max-size'] === '10m' && options['max-file'] === '3' };
  }
  return {
    title: 'Docker günlüklerinin büyümesini sınırla',
    intro: 'Bakım penceresi açık, yedek hazır. json-file için 10m boyut sınırı ve en fazla 3 dosya ayarla. orders projesinde yalnız api servisini yeniden oluşturup günlük ayarlarını ve sağlığını doğrula.',
    files,
    help: `${inspect}
systemctl cat docker
sudo ${jq}
${validate}
sudo systemctl restart docker
systemctl is-active docker
docker info | grep -E 'Logging Driver|Live Restore Enabled'
docker compose config --quiet
${recreate}
docker compose ps api`,
    goals() {
      const state = readConfig();
      return [
        goal('Rotasyon', !!state.correct, state.error ?? `sudo nano ${path} ile boş log-opts nesnesini doldur.\n"log-opts": { "max-size": "10m", "max-file": "3" }`),
        goal('Denetle', !!tested && tested === config(), `Başlatma seçeneklerini systemctl cat docker ile incele. Ardından dosyayı denetle.\n${validate}`),
        goal('Daemon', !!loaded && loaded === config(), 'Planlı bakımda sudo systemctl restart docker ile yeni varsayılanları yükle.'),
        goal('API', !!container && container === loaded, `Mevcut konteyner eski ayarlarını korur.\ndocker compose config --quiet\n${recreate}`),
        goal('Sınırlar', inspected, `Yeni konteynerde günlük ayarlarını doğrula.\n${inspect}`),
        goal('Sağlık', healthy, 'docker compose ps api ile healthy durumunu kontrol et.'),
      ];
    },
    run(command) {
      const cmd = command.replace(/^sudo /, '');
      if (cmd === 'systemctl cat docker') return '# /lib/systemd/system/docker.service\n[Service]\nExecStart=/usr/bin/dockerd -H fd:// --containerd=/run/containerd/containerd.sock';
      if (cmd === jq || cmd === jq.replace('-se ', '-es '))
        return readObject() ? '' : fail('jq · Tek ve geçerli bir JSON nesnesi bekleniyor.');
      if (command === validate || command === validate.replace('=', ' ')) {
        const { error } = readConfig();
        if (error) return guard(error);
        tested = config();
        return 'configuration OK';
      }
      if (cmd === 'echo OK') return 'OK';
      // Reloading systemd units alone leaves the running Docker daemon unchanged.
      if (command === 'sudo systemctl daemon-reload') return '';
      if (/^sudo systemctl restart docker(\.service)?$/.test(command)) {
        if (!tested || tested !== config()) return guard('Önce son kaydı dockerd --validate ile kontrol et.');
        if (!readConfig().correct) return guard('Bakım öncesinde 10m ve 3 dosya sınırını tamamla.');
        loaded = tested;
        return '';
      }
      if (/^systemctl is-active docker(\.service)?$/.test(cmd)) return 'active';
      if (cmd === "docker info | grep -E 'Logging Driver|Live Restore Enabled'") return ' Logging Driver: json-file\n Live Restore Enabled: true';
      if (cmd === 'docker compose config --quiet' || cmd === 'docker compose config -q') {
        composeChecked = true;
        return '';
      }
      if (cmd === 'docker compose restart api') {
        restarted = true;
        healthy = false;
        return 'Container orders-api-1 Started';
      }
      if (cmd === recreate || cmd === 'docker compose up -d --force-recreate --no-deps api') {
        if (!loaded || loaded !== config()) return guard('Önce doğrulanmış daemon ayarını bakımda yükle.');
        if (!composeChecked) return guard('Önce docker compose config --quiet ile Compose dosyasını denetle.');
        container = loaded;
        inspected = healthy = false;
        return 'Container orders-api-1 Recreated\nContainer orders-api-1 Started';
      }
      if (cmd === inspect || cmd === inspect.replace(' -f ', ' --format ')) {
        inspected = !!container;
        return JSON.stringify({ Type: 'json-file', Config: container ? JSON.parse(container)['log-opts'] : {} });
      }
      if (cmd === 'docker compose ps api' || cmd === 'docker compose ps') {
        healthy = !!container;
        return 'NAME           SERVICE   STATUS\norders-api-1   api       Up ' + (container || restarted ? '10 seconds' : '2 days') + ' (healthy)';
      }
    },
  };
}

function diskLab(): Lab {
  let measured = false, compared = false, found = false, reopened = false;
  let released = false, writing = false;
  const log = '/var/log/shipper/events.log';
  return {
    title: 'Dolu günlük bölümünde yer aç',
    intro: '/var/log ayrı bir bölüm. Rotasyondan sonra doluluk alarmı sürüyor. Kanıtlar arşivlendi. Bu sunucuda shipper günlüklerini reload ile yeniden açabiliyor. Dosya silmeden alanı geri kazan.',
    files: new Map(),
    help: `df -h /var/log
df -i /var/log
sudo du -xsh /var/log
sudo lsof +L1
sudo readlink /proc/2431/fd/7
systemctl show shipper.service -p CanReload --value
sudo systemctl reload shipper.service
sudo tail -n 1 ${log}`,
    goals: () => [
      goal('Doluluk', measured, 'df -h /var/log ile bölüm kullanımını ölç. df -i /var/log ile inode kullanımına bak.'),
      goal('Dizin boyutu', compared, 'sudo du -xsh /var/log ile dosya toplamını bul. df çıktısındaki Used ile karşılaştır.'),
      goal('Açık dosya', found, 'sudo lsof +L1 ile silinmiş dosyayı açık tutan süreci bul.'),
      goal('Günlüğü aç', reopened, 'Bu örnekte shipper için onaylı yöntemi uygula.\nsudo systemctl reload shipper.service'),
      goal('Boş alan', released, 'df -h /var/log ile bölüm kullanımını yeniden ölç.'),
      goal('Yeni kayıt', writing, `sudo tail -n 1 ${log} ile güncel dosyaya yeni kayıt geldiğini doğrula.`),
    ],
    run(command) {
      const cmd = command.replace(/^sudo /, '');
      if (/^df (-h|-hT|-Th|--human-readable)( \/var\/log)?$/.test(cmd)) {
        measured = true;
        released = reopened;
        const type = cmd.includes('T');
        const usage = reopened ? ' 6.0G   25G  20%' : '  30G  1.0G  97%';
        return 'Filesystem     ' + (type ? 'Type ' : '') + ' Size  Used Avail Use% Mounted on\n' +
          '/dev/vdb1      ' + (type ? 'ext4 ' : '') + '  32G ' + usage + ' /var/log';
      }
      if (cmd === 'df -i /var/log') return 'Filesystem     Inodes  IUsed   IFree IUse% Mounted on\n/dev/vdb1     2097152 120000 1977152    6% /var/log';
      if (/^sudo du -(xsh|sxh|shx|sh) \/var\/log$/.test(command)) {
        compared = true;
        return '6.0G\t/var/log';
      }
      if (/^sudo lsof \+L1( \| grep (?:-F )?(?:\/var\/log\/|'\/var\/log\/'))?$/.test(command)) {
        if (reopened) return cmd.includes('grep') ? noMatch : fail('lsof · Açık kalan silinmiş dosya yok.');
        found = true;
        const row = `shipper 2431 logs 7w REG 252,17 25769803776 0 8614 ${log}.1 (deleted)`;
        return cmd.includes('grep') ? row : 'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NLINK NODE NAME\n' + row;
      }
      if (/^sudo readlink (?:-- )?\/proc\/2431\/fd\/7$/.test(command)) return reopened ? log : log + '.1 (deleted)';
      if (/^systemctl show shipper(\.service)? -p CanReload --value$/.test(cmd)) return 'yes';
      if (/^sudo systemctl reload shipper(\.service)?$/.test(command)) {
        if (!measured || !compared || !found) return guard('Önce df, du ve lsof ile doluluğun kaynağını doğrula.');
        reopened = true;
        released = writing = false;
        return '';
      }
      if (command === 'sudo tail -n 1 ' + log) {
        writing = reopened;
        return writing ? 'shipper[2431]: log reopened, batch=1842 written' : '';
      }
      if (/^(rm |truncate |docker system prune|systemctl restart )/.test(cmd))
        return guard('Bu olayda silme veya yeniden başlatma gerekmiyor. Açık dosya tanıtıcısını kontrol et.');
    },
  };
}

export const featuredLabs = {
  'how-to/base-os': { group: 'İlk kurulum', label: 'Saat ve NTP', create: clockLab },
  'how-to/user-management': { group: 'İlk kurulum', label: 'Servis hesabı', create: userLab },
  'how-to/shell-config': { group: 'İlk kurulum', label: 'Bash', create: shellLab },
  'how-to/package-management': { group: 'İlk kurulum', label: 'Paket yönetimi', create: packagesLab },
  'how-to/file-permissions': { group: 'Sistem', label: 'Dosya izinleri', create: permissionsLab },
  'how-to/swap': { group: 'Sistem', label: 'Swap', create: swapLab },
  'how-to/systemd-service': { group: 'Sistem', label: 'systemd', create: serviceLab },
  'how-to/cron': { group: 'Sistem', label: 'Cron', create: cronLab },
  'how-to/storage-lvm': { group: 'Sistem', label: 'LVM', create: volumeLab },
  'how-to/logrotate': { group: 'Sistem', label: 'Logrotate', create: rotationLab },
  'security/firewall': { group: 'Güvenlik', label: 'UFW', create: () => networkLab(false) },
  'security/updates': { group: 'Güvenlik', label: 'Otomatik güncellemeler', create: updatesLab },
  'security/ssh': { group: 'Güvenlik', label: 'SSH', create: () => networkLab(true) },
  'security/fail2ban': { group: 'Güvenlik', label: 'Fail2Ban', create: fail2banLab },
  'how-to/docker': { group: 'Yayınlama', label: 'Docker', create: dockerLab },
  'how-to/docker-compose': { group: 'Yayınlama', label: 'Docker Compose', create: composeLab },
  'how-to/nginx': { group: 'Yayınlama', label: 'Nginx', create: siteLab },
  'how-to/reverse-proxy': { group: 'Yayınlama', label: 'Reverse proxy', create: proxyLab },
  'how-to/tls': { group: 'Yayınlama', label: 'Certbot', create: renewalLab },
  'recipes/postgres': { group: 'Veri', label: 'PostgreSQL', create: postgresLab },
  'recipes/redis': { group: 'Veri', label: 'Redis', create: redisLab },
  'how-to/backups': { group: 'Veri', label: 'Yedekleme', create: backupLab },
  'runbooks/disk-full': { group: 'Arıza', label: 'Disk dolu', create: diskLab },
  'runbooks/dns-issues': { group: 'Arıza', label: 'DNS', create: dnsLab },
  'runbooks/cert-expired': { group: 'Arıza', label: 'SSL/TLS', create: tlsLab },
  'runbooks/deploy-rollback': { group: 'Arıza', label: 'Sürüm geri alma', create: rollbackLab },
  'runbooks/ssh-lockout': { group: 'Arıza', label: 'SSH kurtarma', create: lockoutLab },
};

export const labs: Record<string, { create: () => Lab }> = {
  ...featuredLabs,
  ...Object.fromEntries(Object.entries(workshops).map(([slug, task]) => [slug, { create: () => workshop(task) }])),
};

export function createLab(guide: keyof typeof labs) {
  return prepareLab(labs[guide].create(), workshops[guide]?.check);
}

export function prepareLab(lab: Lab, check?: string) {
  const home = '/home/ops/';
  const commands = lab.help.split('\n');
  const edit = [...lab.files.keys()].flatMap(path =>
    [`cat ${path}`, path.startsWith(home) ? `nano ${path.slice(home.length)}` : `sudo nano ${path}`]);
  commands.splice(check ? commands.indexOf(check) : commands.length, 0, ...edit);
  commands.push('clear');
  function hintParts(text: string) {
    // A workshop's example file can itself contain commands. Only offer the editor command.
    if (lab.fileHint && text.endsWith('\n' + lab.fileHint)) {
      return [text.slice(0, -lab.fileHint.length - 1), '\n' + lab.fileHint];
    }
    // A pipeline or checked reload takes precedence over its shorter prefix.
    const options = commands.filter(command => text.includes(command))
      .sort((a, b) => b.length - a.length)
      .map(command => command.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'));
    if (!options.length) return [text];
    return text.split(new RegExp('(?<!\\S)(' + options.join('|') + ')(?!\\S)', 'g'));
  }

  function run(input: string): Output {
    const command = input.trim().replace(/[ \t]+/g, ' ');
    if (command === 'clear') return { text: '', clear: true };
    if (command === 'help') return { text: commands.join('\n') };
    const parts = command.split(/ *&& */);
    if (parts.some(part => !part)) return fail('&& işaretinin iki tarafına da bir komut yaz.');
    if (parts.length > 1 && parts.some(part => /^(sudo )?nano /.test(part)))
      return guard('Düzenleyiciyi ayrı bir komutla aç.');
    const output = [];
    for (const part of parts) {
      const file = part.match(/^(sudo )?(cat|nano) (\S+)$/);
      if (file) {
        const [, sudo, tool, name] = file;
        const path = name.startsWith('/') ? name : home + name.replace(/^[~.]\//, '');
        if (!lab.files.has(path)) return fail([...output, `${path}: Bu alıştırmada böyle bir dosya yok. Liste için help yaz.`].join('\n'));
        if (tool === 'cat') {
          output.push(lab.files.get(path)!);
          continue;
        }
        if (!sudo && !path.startsWith(home)) return fail('Permission denied. Dosyayı düzenlemek için sudo nano kullan.');
        return { text: '', edit: path };
      }
      const result = lab.run(part);
      if (typeof result !== 'string') {
        const error = result?.text ?? (/^(?:ufw |sshd |nginx |systemctl (?:reload |daemon-reload|enable |disable |start )|chmod |fallocate |mkswap |swapon \/)/.test(part)
          ? 'Yönetici yetkisi gerekli. Komutun başına sudo ekle.' :
          'Bu komut simülasyonda tanımlı değil. Kullanabileceğin komutlar için help yaz.');
        return fail([...output, error].join('\n'),result?.exitCode);
      }
      if (result) output.push(result);
    }
    const text = output.join('\n');
    return { text, table: /^( +total |NAME +(TYPE|SERVICE) |State +Recv-Q|Status: active|Filesystem |COMMAND PID |ID +Time )/.test(text) };
  }
  return { ...lab, commands, hintParts, run };
}
