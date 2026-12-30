import { fail, guard, goal, type Lab } from './common.ts';

export function dnsLab(): Lab {
  const cached = 'dig @192.0.2.53 api.example.com A +noall +answer';
  const authoritative = 'dig @192.0.2.54 api.example.com A +norecurse +noall +answer';
  const url = 'https://api.example.com/healthz';
  const probe = 'curl -fsS --resolve api.example.com:443:192.0.2.45 ' + url;
  let compared = false, origin = false, probed = false, expired = false, resolved = false, healthy = false;
  return {
    title: 'DNS değişikliğini doğrula',
    intro: 'api.example.com yeni adresi 192.0.2.45’e taşındı. Çözümleyici 192.0.2.53 ile yetkili sunucu 192.0.2.54 yanıtlarını karşılaştır. sleep komutu sanal zamanı ilerletir.',
    files: new Map(),
    help: `resolvectl dns ens18
${cached}
${authoritative}
${probe}
sleep 180
getent hosts api.example.com
curl -fsS ${url}`,
    goals: () => [
      goal('Önbellek', compared, cached),
      goal('Yetkili yanıt', origin, authoritative),
      goal('Yeni sunucu', probed, `DNS’i değiştirmeden yeni adrese HTTPS isteği gönder.\n${probe}`),
      goal('TTL', expired, 'Çözümleyicide kalan 180 saniyeyi sleep 180 ile simüle et.'),
      goal('Yerel çözüm', resolved, 'getent hosts api.example.com'),
      goal('HTTPS', healthy, 'curl -fsS ' + url),
    ],
    run(command) {
      if (command === 'resolvectl dns ens18' || command === 'resolvectl dns 2') return 'Link 2 (ens18): 192.0.2.53';
      if (command === 'sudo resolvectl flush-caches') return '';
      if (command === cached || command === cached.replace(' A ', ' ')) {
        compared = true;
        return expired ? 'api.example.com.  300  IN  A  192.0.2.45' : 'api.example.com.  180  IN  A  192.0.2.30';
      }
      if (command === authoritative || command === authoritative.replace(' +norecurse', '') + ' +norecurse') {
        origin = true;
        return 'api.example.com.  300  IN  A  192.0.2.45';
      }
      if (command === probe || command === 'curl --resolve api.example.com:443:192.0.2.45 -fsS ' + url) {
        probed = true;
        return '{"status":"ok","node":"edge-02"}';
      }
      if (command === 'sleep 180' || command === 'sleep 3m') {
        if (!compared || !origin || !probed) return guard('Önce iki DNS yanıtını karşılaştır ve yeni sunucuyu --resolve ile doğrula.');
        expired = true;
        return 'Simülasyon · 180 saniye geçti.';
      }
      if (command === 'getent hosts api.example.com' || command === 'dig +short api.example.com' || command === 'dig api.example.com +short') {
        resolved = expired;
        return (expired ? '192.0.2.45' : '192.0.2.30') + (command.startsWith('getent') ? '    api.example.com' : '');
      }
      if (command === 'curl -fsS ' + url) {
        healthy = expired;
        return healthy ? '{"status":"ok","node":"edge-02"}' : fail('curl: (22) The requested URL returned error: 503',22);
      }
    },
  };
}

export function tlsLab(): Lab {
  const path = '/etc/nginx/snippets/shop-tls.conf';
  const dir = '/etc/letsencrypt/live/shop.example.com/';
  const initial = `ssl_certificate ${dir}cert.pem;\nssl_certificate_key ${dir}privkey.pem;\n`;
  const files = new Map([[path, initial]]);
  const config = () => files.get(path)!;
  const probe = 'openssl s_client -connect shop.example.com:443 -servername shop.example.com </dev/null 2>/dev/null';
  const dates = probe + ' | openssl x509 -noout -dates';
  const chain = probe + " | grep -E 's:|i:|Verify return code'";
  let tested = '', loaded = initial;
  let validity = false, verified = false, healthy = false;
  function certificate() {
    const lines = config().split('\n').map(line => line.split('#')[0].trim().replace(/\s+/g, ' ')).filter(Boolean);
    if (lines.length !== 2 || !lines.includes(`ssl_certificate_key ${dir}privkey.pem;`)) return;
    return ['cert.pem', 'fullchain.pem'].find(name => lines.includes(`ssl_certificate ${dir}${name};`));
  }
  return {
    title: 'Eksik TLS zincirini düzelt',
    intro: '12 Mayıs 2026, 10.00 UTC. shop.example.com sertifikası yenilendi ama HTTPS istemcileri hata alıyor. Tarihleri ve zinciri incele. Nginx’in kullandığı dosyayı düzelt.',
    files,
    help: `curl -I https://shop.example.com
${dates}
${chain}
sudo grep -c 'BEGIN CERTIFICATE' ${dir}cert.pem ${dir}fullchain.pem
sudo nginx -t
sudo nginx -t && sudo systemctl reload nginx`,
    goals: () => [
      goal('Tarihler', validity, dates),
      goal('Tam zincir', certificate() === 'fullchain.pem', `sudo nano ${path}\nYalnız ssl_certificate satırında cert.pem yerine fullchain.pem kullan. Anahtar yolunu koru.`),
      goal('Denetle', !!tested && tested === config(), 'sudo nginx -t'),
      goal('Yükle', loaded !== initial && loaded === config(), 'sudo nginx -t && sudo systemctl reload nginx'),
      goal('Zincir', verified, `Verify return code: 0 (ok) bekle.\n${chain}`),
      goal('HTTPS', healthy, 'curl -I https://shop.example.com'),
    ],
    run(command) {
      const updated = loaded !== initial;
      if (command === dates) {
        validity = true;
        return 'notBefore=May 12 06:00:00 2026 GMT\nnotAfter=Aug 10 05:59:59 2026 GMT';
      }
      if (command === chain) {
        verified = updated;
        return " 0 s:CN = shop.example.com\n   i:CN = R11\n" + (updated ?
          ' 1 s:CN = R11\n   i:CN = ISRG Root X1\nVerify return code: 0 (ok)' :
          'Verify return code: 21 (unable to verify the first certificate)');
      }
      if (command === `sudo grep -c 'BEGIN CERTIFICATE' ${dir}cert.pem ${dir}fullchain.pem`)
        return `${dir}cert.pem:1\n${dir}fullchain.pem:2`;
      if (command === 'sudo nginx -t') {
        if (!certificate()) return guard('Sertifika ve anahtar yollarını, yönergeleri ve satır sonlarındaki noktalı virgülleri kontrol et.');
        tested = config();
        return 'nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful';
      }
      if (/^sudo systemctl reload nginx(\.service)?$/.test(command)) {
        if (!tested || tested !== config()) return guard('Önce son kaydı sudo nginx -t ile doğrula.');
        if (certificate() !== 'fullchain.pem') return guard('Sözdizimi geçerli ancak ara sertifika eksik. Tam zinciri seç.');
        loaded = tested;
        verified = healthy = false;
        return '';
      }
      if (/^curl -(I|sI|fsSI) https:\/\/shop\.example\.com\/?$/.test(command)) {
        healthy = updated;
        return healthy ? 'HTTP/2 200\nserver: nginx' : fail('curl: (60) SSL certificate problem: unable to get local issuer certificate',60);
      }
      if (/^curl .*-(?:\w*k|\-insecure)/.test(command)) return guard('TLS doğrulamasını açık tut.');
    },
  };
}
