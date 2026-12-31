import { goal, guard, fail, type Lab } from './common.ts';

const probe = 'curl -fsS https://app.example.com/healthz';
const dns = 'dig +short app.example.com';
const test = 'sudo nginx -t';
const reload = 'sudo systemctl reload nginx';
const address = '203.0.113.20';
const ok = '{"status":"ok"}';
const valid = 'nginx: configuration file /etc/nginx/nginx.conf test is successful';
const proxy = '/etc/nginx/conf.d/app.conf';
const endpoint = 'proxy_pass http://127.0.0.1:4000;';
const site = `server {
    listen 80;
    server_name app.example.com;
    location / {
        ${endpoint}
    }
}
`;
const packages = 'sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin nginx certbot python3-certbot-nginx';
const admin = 'sudo ufw allow from 203.0.113.10 to any port 22 proto tcp';
const compose = 'sudo docker compose -f /opt/orders/compose.yaml';
const local = 'curl -fsS http://127.0.0.1:4000/healthz';
const certificate = 'sudo certbot --nginx -d app.example.com --redirect';

export function launchExam(): Lab {
  const files = new Map([[proxy,site.replace(':4000;',':4001;')]]);
  let accessPolicy = false, ssh = false, access = false, denied = false, firewall = false, web = false, secure = false;
  let updated = false, installed = false, checked = false, up = false, healthy = false, resolved = false;
  let validated = '', applied = '', tls = false, verified = false;
  const content = () => files.get(proxy) ?? '';
  const current = () => applied !== '' && applied === content() && validated === content();
  const edge = () => firewall && web && secure;
  const inspect = 'sudo sshd -T | grep -E "^(permitrootlogin|passwordauthentication|pubkeyauthentication) "';
  return {
    title:'İlk oturumdan HTTPS yayınına',
    intro:'Yeni Ubuntu makinesinde ops erişimi, anahtar, Docker deposu ve DNS hazır. Yönetim IP’si 203.0.113.10. Erişimi koru, yalnız web trafiğini aç, /opt/orders/compose.yaml içindeki onaylı uygulamayı çalıştır. Hazır Nginx taslağındaki portu düzelt ve HTTPS yanıtını kanıtla.',
    files,
    fileHint:'Yalnız upstream portunu değiştir. Hedef satır\n' + endpoint,
    help:[inspect,'sudo sshd -t','sudo ufw default deny incoming',admin,'sudo ufw allow 80/tcp','sudo ufw allow 443/tcp',
      'sudo ufw enable','sudo ufw status verbose','sudo apt update',packages,compose + ' config --quiet',compose + ' up -d --wait',
      compose + ' ps',local,dns,test,reload,certificate,probe].join('\n'),
    goals:() => [
      goal('SSH',ssh,'Etkin politikayı oku. ' + inspect + ' ardından sudo sshd -t ile denetle.'),
      goal('Yönetim erişimi',access && denied,'sudo ufw default deny incoming ve ' + admin + ' ile yönetim erişimini sınırla.'),
      goal('Firewall',edge(),'sudo ufw allow 80/tcp ve sudo ufw allow 443/tcp sonrasında sudo ufw enable kullan.'),
      goal('Paketler',installed,updated ? packages : 'sudo apt update ile başla.'),
      goal('Compose',checked,compose + ' config --quiet'),
      goal('Uygulama',up,compose + ' up -d --wait'),
      goal('Yerel sağlık',healthy,local),
      goal('DNS',resolved,dns),
      goal('Proxy ayarı',!!validated && validated === content(), 'sudo nano ' + proxy + ' ile hedef portu düzelt. Ardından sudo nginx -t çalıştır.'),
      goal('Yükleme',current(),reload),
      goal('Sertifika',tls && current(),certificate),
      goal('HTTPS',verified && tls && current(),probe),
    ],
    run(cmd) {
      if (cmd === inspect) { accessPolicy = true; return 'permitrootlogin no\npubkeyauthentication yes\npasswordauthentication no'; }
      if (cmd === 'sudo sshd -t') { ssh = accessPolicy; return ''; }
      if (cmd === admin) { access = true; return 'Rules updated'; }
      if (cmd === 'sudo ufw default deny incoming') { denied = true; return 'Default incoming policy changed to deny'; }
      if (cmd === 'sudo ufw allow 80/tcp') { web = true; return 'Rules updated'; }
      if (cmd === 'sudo ufw allow 443/tcp') { secure = true; return 'Rules updated'; }
      if (cmd === 'sudo ufw enable') {
        if (!ssh || !access || !denied) return guard('SSH politikasını, sözdizimini ve yönetim kuralını doğrula.');
        firewall = true; return 'Firewall is active';
      }
      if (cmd === 'sudo ufw status verbose') return firewall ?
        'Status: active\n22/tcp  ALLOW 203.0.113.10' + (web ? '\n80/tcp  ALLOW Anywhere' : '') + (secure ? '\n443/tcp ALLOW Anywhere' : '') : 'Status: inactive';
      if (cmd === 'sudo apt update') { updated = true; return 'Reading package lists... Done'; }
      if (cmd === packages) {
        if (!updated || !edge()) return guard('Önce firewall sınırlarını kur ve paket dizinini güncelle.');
        installed = true; return 'Docker Engine, Compose, Nginx ve Certbot hazır.';
      }
      if (cmd.startsWith(compose + ' ') && !installed) return fail('docker: command not found',127);
      if (cmd === compose + ' config --quiet') { checked = true; return ''; }
      if (cmd === compose + ' up -d --wait') {
        if (!checked) return guard('Önce Compose dosyasını denetle.');
        up = true; return 'orders-api-1  Healthy';
      }
      if (cmd === compose + ' ps') return up ? 'orders-api-1  healthy  127.0.0.1:4000->8080/tcp' : 'NAME  STATUS  PORTS';
      if (cmd === local) { healthy = up; return up ? ok : fail('curl: (7) Connection refused',7); }
      if (cmd === dns) { resolved = true; return address; }
      if (cmd === test) {
        if (!installed) return fail('nginx: command not found',127);
        validated = '';
        if (content().replace(/\s+/g,' ').trim() !== site.replace(/\s+/g,' ').trim())
          return guard('Bu sınavda yalnız proxy_pass hedefini 127.0.0.1:4000 olarak düzelt. Diğer satırları koru.');
        validated = content(); return valid;
      }
      if (cmd === reload) {
        if (!validated || validated !== content()) return guard('Güncel dosyayı sudo nginx -t ile denetle.');
        if (!healthy) return guard('Uygulamanın yerel sağlık yanıtını doğrula.');
        applied = validated; verified = false; return '';
      }
      if (cmd === certificate) {
        if (!resolved || !current() || !edge()) return guard('DNS, web portları ve etkin proxy ayarını doğrula.');
        tls = true; return 'Successfully deployed certificate for app.example.com';
      }
      if (cmd === probe) {
        if (!tls) return fail('curl: (7) Connection refused',7);
        verified = current(); return ok;
      }
    },
  };
}

const faults = [
  ['DNS','getent hosts app.example.com','192.0.2.99 app.example.com','203.0.113.20 app.example.com','sudo resolvectl flush-caches'],
  ['TLS','sudo certbot certificates','app.example.com · INVALID: EXPIRED','app.example.com · VALID: 89 days','sudo certbot renew --cert-name app.example.com'],
  ['Docker','sudo docker compose ps -a','orders-api-1  Exited (0)','orders-api-1  Up (healthy)','sudo docker compose start api'],
  ['Disk','df -h /var/log','/dev/vdb1  10G  10G  0  100%  /var/log','/dev/vdb1  10G  6G  4G  60%  /var/log','sudo journalctl --vacuum-time=7d'],
  ['Nginx','systemctl is-active nginx','inactive','active','sudo systemctl start nginx'],
];
export function incidentExam(index = Math.floor(Math.random() * faults.length)): Lab {
  const [cause,diagnose,,,repair] = faults[index];
  const upstream = 'dig @1.1.1.1 +short app.example.com';
  const checks = new Set<string>();
  let reproduced = false, fixed = false, rechecked = false, recovered = false, loaded = false;
  const extra = [upstream,'sudo certbot renew --cert-name app.example.com --dry-run',local,'sudo journalctl --disk-usage',test][index];
  const evidence = () => reproduced && checks.has(diagnose) && checks.has(extra);
  const healthy = () => fixed && (index !== 1 || loaded);
  return {
    title:'Rastgele arıza · Site açılmıyor',
    intro:'app.example.com yanıt vermiyor. Beklenen IP 203.0.113.20. Önce hatayı yeniden üret, iki bulguyla nedeni doğrula ve yalnız ilgili servise müdahale et. Yedi günden eski günlükler arşivlendi. Sonunda hem nedeni hem HTTPS yanıtını tekrar kontrol et.',
    files:new Map(),
    help:[probe,upstream,local,test,'sudo journalctl --disk-usage','sudo certbot renew --cert-name app.example.com --dry-run',
      ...faults.map(f => f[1]),...faults.map(f => f[4]),reload].join('\n'),
    goals:() => [
      goal('Belirti',reproduced,probe),
      goal('Tanı',checks.has(diagnose),'Çözümleme, sertifika, uygulama, kapasite ve servis durumunu karşılaştır.'),
      goal('İkinci kanıt',checks.has(extra),extra),
      goal('Müdahale',healthy(),fixed ? test + ' ardından ' + reload : repair),
      goal('Tekrar ölçüm',rechecked,diagnose),
      goal('HTTPS',recovered,probe),
    ],
    run(cmd) {
      if (cmd === probe) {
        if (!healthy()) {
          reproduced = true;
          return fail(['curl: (7) Connection timed out','curl: (60) SSL certificate has expired','curl: (22) HTTP 502',
            'curl: (22) HTTP 503','curl: (7) Connection refused'][index]);
        }
        if (rechecked) recovered = true;
        return ok + (recovered ? '\nDoğrulandı · ' + cause + ' arızası giderildi.' : '');
      }
      const match = faults.find(f => f[1] === cmd);
      if (match) {
        if (reproduced) checks.add(cmd);
        if (cmd === diagnose && healthy()) rechecked = true;
        const result = match[index === faults.indexOf(match) && !fixed ? 2 : 3];
        return result === 'inactive' ? fail(result,3) : result;
      }
      if ([test,upstream,local,'sudo journalctl --disk-usage','sudo certbot renew --cert-name app.example.com --dry-run'].includes(cmd)) {
        if (reproduced) checks.add(cmd);
        if (cmd === upstream) return address;
        if (cmd === local) return index === 2 && !fixed ? fail('curl: (7) Connection refused',7) : ok;
        if (cmd === test) return valid;
        if (cmd === 'sudo journalctl --disk-usage') return index === 3 && !fixed ? 'Archived journals: 4G' : 'Archived journals: 120M';
        return 'Simulated renewal succeeded.';
      }
      if (cmd === reload) {
        if (!fixed || index !== 1 || !checks.has(test)) return guard('Yenileme sonrası güncel Nginx testini doğrula.');
        loaded = true; return '';
      }
      if (faults.some(f => f[4] === cmd)) {
        if (!evidence() || cmd !== repair || fixed) return guard('Kanıtlar bu müdahaleyi desteklemiyor.');
        fixed = true;
        if (index === 1) checks.delete(test);
        return index === 1 ? 'Sertifika yenilendi. Nginx ayarını denetle ve yeniden yükle.' : 'İşlem tamamlandı. Yeniden ölç.';
      }
    },
  };
}
