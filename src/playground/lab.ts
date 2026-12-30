// The lab owns only these in-memory fixtures. No command is passed to a shell.
type Goal = { label: string; done: boolean; hint: string };
type Output = { text: string; error?: boolean; edit?: string; clear?: boolean; table?: boolean };
type Lab = {
  title: string;
  intro: string;
  help: string;
  files: Map<string, string>;
  goals: () => Goal[];
  run: (command: string) => string | Output | undefined;
};

const fail = (text: string): Output => ({ text, error: true });
const guard = (text: string) => fail('Simülasyon durdurdu · ' + text);
const noMatch = fail('grep · Eşleşme yok (çıkış kodu 1).');
const goal = (label: string, done: boolean, hint: string) => ({ label, done, hint });

const fstab = '/etc/fstab';
const root = 'LABEL=cloudimg-rootfs / ext4 defaults 0 1';
const swapEntry = '/swapfile none swap sw 0 0';

function swapLab(): Lab {
  const files = new Map([[fstab, '# <file system> <mount point> <type> <options> <dump> <pass>\n' + root + '\n']]);
  let created = false, privateFile = false, formatted = false, active = false, inspected = false;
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
      goal('Kalıcı ayar', verified === config() && !!verified,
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
        verified = rows.includes(swapEntry) ? config() : '';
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
    for (const [path, body] of files) {
      let group = false;
      for (const [index, raw] of body.split('\n').entries()) {
        const line = raw.split('//')[0].trim();
        if (!line) continue;
        if (path === policy && !group && line === 'Unattended-Upgrade::Allowed-Origins {') {
          group = true;
          continue;
        }
        if (group && line === '};') { group = false; continue; }
        if (group && line === security && !values.has('security')) { values.set('security', line); continue; }
        const match = line.match(/^([\w:-]+)\s+"([^"]+)"\s*;$/);
        if (!match || group || values.has(match[1]) || !validSetting(path, match[1], match[2])) {
          error = `${path} · Satır ${index + 1} bu alıştırmada geçersiz veya yinelenmiş. Anahtarı, çift tırnakları ve noktalı virgülü kontrol et.`;
          return { values, error };
        }
        values.set(match[1], match[2]);
      }
      if (group) error = path + ' · Allowed-Origins bloğunu }; ile kapat.';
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
          'Unattended-Upgrade::Allowed-Origins:: ' + value : `${key} "${value}";`);
        return dump[2] ? lines.filter(line => line.includes(dump[2])).join('\n') || noMatch : lines.join('\n');
      }
      if (/^sudo unattended-upgrades? --dry-run(?: --debug)?$/.test(command)) {
        if (!values.has('security')) return fail('No allowed origins found. 50unattended-upgrades içindeki güvenlik kaynağını kontrol et.');
        tested = config();
        return 'Allowed origins are: o=Ubuntu,a=jammy-security\nChecking: openssl\nDry run complete. No packages installed.';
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
  let enabled = ssh, deny = ssh, inspected = false, connected = false;
  let port = 22, tested = '';
  const config = () => files.get(sshConfig)!;
  function checkSSH() {
    const options = new Map<string, string>();
    for (const [index, line] of config().split('\n').entries()) {
      const text = line.split('#')[0].trim().toLowerCase();
      if (!text) continue;
      const [key, value, ...rest] = text.split(/\s+/);
      if (options.has(key) || rest.length || !value ||
          !(key === 'port' ? ['22', '2222'].includes(value) :
            ['permitrootlogin', 'passwordauthentication'].includes(key) && ['no', 'yes'].includes(value))) {
        return guard(`${sshConfig} · Satır ${index + 1} geçersiz veya yinelenmiş. Bu derste tek bir Port (22 veya 2222) ve iki giriş ayarı kullanılabilir.`);
      }
      options.set(key, value);
    }
    if (options.get('permitrootlogin') !== 'no' || options.get('passwordauthentication') !== 'no')
      return guard('PermitRootLogin no ve PasswordAuthentication no satırlarını koru.');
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
        'sudo systemctl reload ssh.service ile doğrulanmış ayarı yükle.'),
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
      if (command === 'sudo ufw show added') return 'Added user rules:\n' + [...rules].map(p => 'ufw ' + allow(p)).join('\n');
      if (/^sudo ufw status( verbose| numbered)?$/.test(command)) {
        if (!enabled) return 'Status: inactive';
        if (!ssh && cmd.endsWith('verbose')) inspected = true;
        const verbose = cmd.endsWith('verbose');
        const rows = [...rules].map((p, i) => {
          const n = cmd.endsWith('numbered') ? `[ ${i + 1}] ` : '';
          return n + (p + '/tcp').padEnd(12) + (verbose ? 'ALLOW IN    ' : 'ALLOW       ') + (p === 80 || p === 443 ? 'Anywhere' : management);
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
        } else {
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
        return `[Yönetim bilgisayarı · ${management}]\nAuthenticated to web-01 using "publickey".\nWelcome to Ubuntu 22.04 LTS`;
      }
    },
  };
}

function proxyLab(): Lab {
  const path = '/etc/nginx/snippets/portal.conf';
  const files = new Map([[path, '# location /healthz içinde yüklenir\nproxy_pass http://127.0.0.1:3000;\n']]);
  const config = () => files.get(path)!;
  const target = () => config().replace(/#.*/g, '').trim()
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
          if (request[2].endsWith(':3000')) return fail('curl: (7) Failed to connect to 127.0.0.1 port 3000: Connection refused');
          local = true;
          return 'HTTP/1.1 200 OK\nContent-Type: text/plain';
        }
        if (port === '3000') {
          failures++;
          return request[1].includes('f') ? fail('HTTP/2 502\ncurl: (22) The requested URL returned error: 502') : 'HTTP/2 502\nserver: nginx';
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
        goal('Ayrıcalıklar', !!unit.protected, '[Service] altına NoNewPrivileges=true ekle.'),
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

export const labs = {
  'how-to/swap': { label: 'Swap', create: swapLab },
  'security/firewall': { label: 'UFW', create: () => networkLab(false) },
  'security/updates': { label: 'Otomatik güncellemeler', create: updatesLab },
  'security/ssh': { label: 'SSH', create: () => networkLab(true) },
  'how-to/reverse-proxy': { label: 'Nginx', create: proxyLab },
  'how-to/systemd-service': { label: 'systemd', create: serviceLab },
};

export function createLab(guide: keyof typeof labs) {
  const lab = labs[guide].create();
  const commands = [
    ...lab.help.split('\n'),
    ...[...lab.files.keys()].flatMap(path => [`cat ${path}`, `sudo nano ${path}`]),
    'clear',
  ];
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
      const file = part.match(/^(sudo )?(cat|nano) (\/\S+)$/);
      if (file) {
        const [, sudo, tool, path] = file;
        if (!lab.files.has(path)) return fail([...output, `${path}: Bu alıştırmada böyle bir dosya yok. Liste için help yaz.`].join('\n'));
        if (tool === 'cat') {
          output.push(lab.files.get(path)!);
          continue;
        }
        if (!sudo) return fail('Permission denied. Dosyayı düzenlemek için sudo nano kullan.');
        return { text: '', edit: path };
      }
      const result = lab.run(part);
      if (typeof result !== 'string') {
        const error = result?.text ?? (/^(?:ufw |sshd |nginx |systemctl (?:reload |daemon-reload|enable |disable |start )|chmod |fallocate |mkswap |swapon \/)/.test(part)
          ? 'Yönetici yetkisi gerekli. Komutun başına sudo ekle.' :
          'Bu komut simülasyonda tanımlı değil. Kullanabileceğin komutlar için help yaz.');
        return fail([...output, error].join('\n'));
      }
      if (result) output.push(result);
    }
    const text = output.join('\n');
    return { text, table: /^( +total |NAME +TYPE |State +Recv-Q|Status: active)/.test(text) };
  }
  return { ...lab, commands, run };
}
