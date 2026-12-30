import { fail, goal, guard, type Lab } from './common.ts';

export function siteLab(): Lab {
  const file = '/etc/nginx/sites-available/status.conf';
  const approved = `server {
    listen 80;
    server_name status.example.com;
    return 308 https://status.example.com$request_uri;
}
server {
    listen 443 ssl;
    server_name status.example.com;
    ssl_certificate /etc/letsencrypt/live/status.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/status.example.com/privkey.pem;
    location = /healthz { return 200 "ok"; }
}
`;
  const files = new Map([[file,approved]]);
  const valid = () => files.get(file) === approved;
  const directoryLink = 'sudo ln -s ' + file + ' /etc/nginx/sites-enabled/';
  const link = directoryLink + 'status.conf';
  const http = 'curl -I http://status.example.com/healthz';
  const https = 'curl -fsS https://status.example.com/healthz';
  let inspected = false, linked = false, live = false, redirect = false, ready = false;
  let tested: boolean | undefined;
  return {
    title: 'Hazır Nginx sitesini yayına al',
    intro: 'DNS ve sertifika hazır. status.example.com için onaylı site dosyasını denetle, etkinleştir ve kesintisiz yükle. HTTP yönlendirmesini ve HTTPS yanıtını ayrı ayrı doğrula.',
    files,
    help: `grep server_name ${file}
${link}
sudo nginx -t
sudo systemctl reload nginx
${http}
${https}`,
    goals: () => [
      goal('Alan adı', inspected, 'grep server_name ' + file),
      goal('Bağlantı', linked, link),
      goal('Denetle', tested === true, 'Bağlantıyı oluşturduktan sonra sudo nginx -t çalıştır.'),
      goal('Yükle', live, 'sudo systemctl reload nginx'),
      goal('Yönlendirme', redirect, http),
      goal('HTTPS', ready, https),
    ],
    run(cmd) {
      if (cmd === 'grep server_name ' + file || cmd === 'sudo grep server_name ' + file) {
        const config = files.get(file);
        inspected = valid();
        if (config === undefined) return fail('grep: ' + file + ': No such file or directory',2);
        return config.split('\n').filter(line => line.includes('server_name')).join('\n') || fail('grep · Eşleşme yok (çıkış kodu 1).');
      }
      if (cmd === link || cmd === directoryLink) {
        if (!inspected || !valid()) return guard('Etkinleştirmeden önce iki server_name satırını da kontrol et.');
        if (linked) return fail('ln: failed to create symbolic link: File exists');
        linked = true;
        tested = undefined;
        return '';
      }
      if (cmd === 'sudo rm /etc/nginx/sites-enabled/status.conf') {
        if (!linked) return fail('rm: status.conf: No such file or directory');
        linked = false;
        tested = undefined;
        return '';
      }
      if (cmd === 'sudo nginx -t') {
        if (linked && !valid()) return guard('Yalnız onaylı status.conf dosyası destekleniyor. Dosyayı geri yükle.');
        tested = linked;
        return 'nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful';
      }
      if (/^sudo systemctl reload nginx(\.service)?$/.test(cmd)) {
        if (tested !== linked || (linked && !valid())) return guard('Önce son değişikliği sudo nginx -t ile sınayın.');
        live = linked;
        redirect = ready = false;
        return '';
      }
      if (cmd === http || cmd === http.replace('-I', '-sI')) {
        redirect = live;
        return live ? 'HTTP/1.1 308 Permanent Redirect\nLocation: https://status.example.com/healthz' : 'HTTP/1.1 404 Not Found';
      }
      if (cmd === https) {
        ready = live;
        return live ? 'ok' : fail('curl: (60) SSL: no alternative certificate subject name matches target host name',60);
      }
    },
  };
}

export function renewalLab(): Lab {
  const caa = 'dig +short CAA docs.example.com';
  const challenge = 'curl -fsS http://docs.example.com/.well-known/acme-challenge/probe';
  const dryRun = 'sudo certbot renew --cert-name docs.example.com --dry-run';
  let active = false, allowed = false, reachable = false, rehearsed = false, scheduled = false;
  return {
    title: 'Certbot yenileme zamanlayıcısını düzelt',
    intro: 'Bu test sunucusunda APT ile kurulu Certbot yalnız docs.example.com sertifikasını yönetiyor. Zamanlayıcı kapalı. HTTP-01 dosyası hazır. Üretim sertifikasına dokunmadan prova yap.',
    files: new Map(),
    help: `systemctl status certbot.timer
sudo certbot certificates
${caa}
${challenge}
${dryRun}
sudo systemctl enable --now certbot.timer
systemctl list-timers certbot.timer`,
    goals: () => [
      goal('İzin', allowed, caa),
      goal('HTTP-01', reachable, challenge),
      goal('Prova', rehearsed, dryRun),
      goal('Zamanlayıcı', active, 'sudo systemctl enable --now certbot.timer'),
      goal('Sonraki tetikleme', scheduled, 'systemctl list-timers certbot.timer'),
    ],
    run(cmd) {
      if (cmd === 'systemctl status certbot.timer' || cmd === 'systemctl is-active certbot.timer') {
        const short = cmd.includes('is-active');
        if (!active) return fail(short ? 'inactive' : 'Loaded: loaded (disabled)\nActive: inactive (dead)',3);
        return short ? 'active' : 'Loaded: loaded (enabled)\nActive: active (waiting)';
      }
      if (cmd === 'sudo certbot certificates')
        return 'Certificate Name: docs.example.com\nSerial Number: 17af30\nDomains: docs.example.com\nCertificate Path: /etc/letsencrypt/live/docs.example.com/fullchain.pem';
      if (cmd === caa || cmd === 'dig docs.example.com CAA +short') {
        allowed = true;
        return '0 issue "letsencrypt.org"';
      }
      if (cmd === challenge) { reachable = true; return 'web-01-probe'; }
      if (cmd === dryRun || cmd === 'sudo certbot renew --dry-run') {
        if (!allowed || !reachable) return guard('Önce CAA kaydını ve HTTP-01 deneme dosyasını doğrula.');
        rehearsed = true;
        return 'Congratulations, all simulated renewals succeeded.';
      }
      if (cmd.startsWith('sudo certbot renew')) return guard('Bu oturumda yalnız --dry-run ile prova yap.');
      if (cmd === 'sudo systemctl disable --now certbot.timer') {
        active = scheduled = false;
        return '';
      }
      if (cmd === 'sudo systemctl enable --now certbot.timer') {
        if (!rehearsed) return guard('Önce yenilemeyi --dry-run ile prova et.');
        active = true;
        return '';
      }
      if (cmd === 'systemctl list-timers certbot.timer' || cmd === 'systemctl list-timers | grep certbot') {
        scheduled = active;
        return active ? 'NEXT                        LEFT    LAST PASSED UNIT          ACTIVATES\nTue 2026-05-12 16:00:00 UTC 5h left n/a  n/a    certbot.timer certbot.service' : '0 timers listed.';
      }
    },
  };
}

export function rollbackLab(): Lab {
  const inspect = "docker inspect -f '{{.Config.Image}} {{.State.Health.Status}}' payments-api";
  const info = 'cat .last-good-release schema.txt';
  const tag = 'IMAGE_TAG=v2.8.0 docker compose ';
  const apply = tag + 'up -d --no-deps --wait api';
  const health = 'curl -fsS http://127.0.0.1:4300/readyz';
  let diagnosed = false, compatible = false, checked = false, rolled = false, verified = false, ready = false;
  return {
    title: 'Yalnız API sürümünü geri al',
    intro: 'Ödeme API’si yeni sürümde sağlıksız. Trafik ve dağıtım durduruldu. Önceki imaj yerelde doğrulandı. Şema uyumunu kontrol et ve yalnız api servisini geri al.',
    files: new Map(),
    help: `${inspect}\n${info}\n${tag}config --images\n${apply}\n${health}`,
    goals: () => [
      goal('Teşhis', diagnosed, inspect),
      goal('Uyum', compatible, info),
      goal('İmaj', checked, tag + 'config --images'),
      goal('Geri al', rolled, apply),
      goal('Sürüm', verified, inspect),
      goal('Hazırlık', ready, health),
    ],
    run(cmd) {
      if (cmd === inspect) {
        diagnosed = true;
        verified = rolled;
        return 'ghcr.io/example/payments:' + (rolled ? 'v2.8.0 healthy' : 'v2.8.1 unhealthy');
      }
      if (cmd === info) { compatible = true; return 'v2.8.0\nrelease=v2.8.1 migrations=none compatible_with=v2.8.0'; }
      if (cmd === tag + 'config --images') {
        checked = true;
        return 'ghcr.io/example/payments:v2.8.0\nredis:7.4.2-alpine';
      }
      if (cmd === apply || cmd === apply.replace(' -d', '')) {
        if (!diagnosed || !compatible || !checked) return guard('Önce mevcut sağlığı, şema uyumunu ve seçilen imajı doğrula.');
        rolled = true;
        return 'Container payments-api Healthy';
      }
      if (cmd === health) {
        ready = rolled;
        return rolled ? '{"version":"v2.8.0","ready":true}' : fail('curl: (22) The requested URL returned error: 503',22);
      }
      if (cmd.includes('docker compose up') || cmd.includes('docker compose down'))
        return guard('Yalnız onaylı sürümle api servisini hedefle. Bağımlılıkları --no-deps ile koru.');
    },
  };
}

export function lockoutLab(): Lab {
  const logs = 'sudo journalctl -u ssh.service -n 3 --no-pager';
  const list = 'ls -ld ~/.ssh ~/.ssh/authorized_keys';
  const mode = "stat -c '%a' ~/.ssh/authorized_keys";
  const login = 'ssh -p 2222 ops@web-01';
  let diagnosed = false, inspected = false, fixed = false, checked = false, connected = false, confirmed = false;
  return {
    title: 'SSH anahtar dosyasının izinlerini kurtar',
    intro: 'Onaylı dosya aktarımından sonra anahtarla giriş durdu. Sağlayıcı konsolunda ops olarak çalışıyorsun. Konsolu açık tut. ssh komutu ayrı yönetim bilgisayarını simüle eder.',
    files: new Map(),
    help: `${logs}\n${list}\nchmod 600 ~/.ssh/authorized_keys\n${mode}\n${login}`,
    goals: () => [
      goal('Günlük', diagnosed, logs),
      goal('Sahiplik', inspected, list),
      goal('Düzelt', fixed, 'chmod 600 ~/.ssh/authorized_keys'),
      goal('İzin', checked, mode),
      goal('İkinci oturum', connected, login),
      goal('Giriş kaydı', confirmed, logs),
    ],
    run(cmd) {
      if (cmd === logs || cmd === logs.replace('ssh.service', 'ssh')) {
        diagnosed = true;
        confirmed = connected;
        return 'sshd[2541]: Authentication refused: bad ownership or modes for file /home/ops/.ssh/authorized_keys' +
          (connected ? '\nsshd[2627]: Accepted publickey for ops from 203.0.113.10 port 53300 ssh2: ED25519' : '');
      }
      if (cmd === list) {
        inspected = true;
        return 'drwx------ 2 ops ops 4096 May 12 09:28 /home/ops/.ssh\n' +
          (fixed ? '-rw-------' : '-rw-rw-r--') + ' 1 ops ops 184 May 12 09:28 /home/ops/.ssh/authorized_keys';
      }
      if (cmd === 'chmod 600 ~/.ssh/authorized_keys' || cmd === 'chmod 0600 ~/.ssh/authorized_keys') {
        if (!diagnosed || !inspected) return guard('Önce hatayı ve dosyanın sahibini doğrula.');
        fixed = true;
        return '';
      }
      if (cmd === mode) { checked = fixed; return fixed ? '600' : '664'; }
      if (cmd === login) {
        if (!fixed) return fail('ops@web-01: Permission denied (publickey).',255);
        connected = true;
        return 'Simülasyon · Ayrı yönetim bilgisayarında ops@web-01 oturumu açıldı.';
      }
      if (/^sudo systemctl (restart|stop|reload) ssh/.test(cmd)) return guard('SSH servisini değiştirmeden anahtar dosyasını kontrol et.');
    },
  };
}
