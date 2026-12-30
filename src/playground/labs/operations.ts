import { fail, guard, goal, type Lab } from './common.ts';

export function fail2banLab(): Lab {
  const path = '/etc/fail2ban/jail.d/sshd.local';
  const initial = `[sshd]
enabled = true
backend = systemd
port = 22
maxretry = 8
findtime = 10m
bantime = 1h
mode = aggressive
`;
  const files = new Map([[path, initial]]);
  const whitelist = '/etc/fail2ban/jail.d/whitelist.local';
  const config = () => JSON.stringify([files.get(path), files.get(whitelist)]);
  const original = config();
  let tested = '', loaded = original;
  let ignored: string[] = [];
  let status = false, threshold = false, firewall = false;
  function checkJail() {
    const list = files.get(whitelist)?.split('\n').map(s => s.trim()).filter(s => s && !/^[#;]/.test(s)) ?? [];
    if (list.length) {
      const ips = list[1]?.match(/^ignoreip\s*=\s*(.+)$/)?.[1].split(/\s+/);
      if (list.length !== 2 || list[0] !== '[DEFAULT]' || !ips || !ips.every(ip =>
        /^(?:\d{1,3}\.){3}\d{1,3}(?:\/(?:[1-9]|[12]\d|3[0-2]))?$/.test(ip) &&
        ip.split('/')[0].split('.').every(octet => Number(octet) <= 255)))
        return 'whitelist.local için [DEFAULT] ve geçerli IPv4 adresleri olan bir ignoreip satırı kullan.';
    }
    const lines = (files.get(path) ?? '').split('\n').map(line => line.trim()).filter(line => line && !/^[#;]/.test(line));
    if (lines.shift() !== '[sshd]') return 'İlk bölüm başlığını [sshd] olarak yaz.';
    const settings = new Map<string, string>();
    for (const line of lines) {
      const setting = line.match(/^(enabled|backend|port|maxretry|findtime|bantime|mode)\s*=\s*(\S+)$/);
      if (!setting || settings.has(setting[1])) return 'Geçersiz veya yinelenen satır: ' + line;
      settings.set(setting[1], setting[2]);
    }
    if (settings.get('enabled') !== 'true' || settings.get('backend') !== 'systemd' || settings.get('mode') !== 'aggressive')
      return 'enabled, backend ve mode ayarlarını başlangıçtaki gibi koru.';
    if (!['10m', '600'].includes(settings.get('findtime') ?? '') || !['1h', '3600'].includes(settings.get('bantime') ?? ''))
      return 'Bu derste findtime 10 dakika, bantime 1 saat olmalı.';
    if (settings.get('port') !== '2222' || settings.get('maxretry') !== '5')
      return 'Bu sunucuda SSH portu 2222 ve onaylı maxretry değeri 5.';
    return '';
  }
  return {
    title: 'Fail2Ban kuralını yeni SSH portuna taşı',
    intro: 'SSH 2222’ye taşındı. sshd için 10 dakikada 5 hataya 1 saat engel uygula. Mevcut engeli iptables üzerinden doğrula. Yeni giriş denemesi gerekmiyor.',
    files,
    help: `sudo ss -lntp | grep sshd
sudo fail2ban-client -t
sudo fail2ban-client reload
sudo fail2ban-client status sshd
sudo fail2ban-client get sshd maxretry
sudo fail2ban-client get sshd findtime
sudo fail2ban-client get sshd bantime
sudo iptables -S | grep f2b-sshd`,
    goals: () => [
      goal('SSH kuralı', !checkJail(), `sudo nano ${path}\nport = 2222\nmaxretry = 5\nDiğer satırları koru.`),
      goal('Denetle', !!tested && tested === config(), 'sudo fail2ban-client -t ile son kaydı denetle.'),
      goal('Yükle', loaded !== original && loaded === config(), 'sudo fail2ban-client reload ile doğrulanmış ayarları uygula.'),
      goal('Jail', status, 'sudo fail2ban-client status sshd ile etkin engeli kontrol et.'),
      goal('Eşik', threshold, 'sudo fail2ban-client get sshd maxretry ile çalışan değeri oku.'),
      goal('Port', firewall, 'sudo iptables -S | grep f2b-sshd ile --dports değerini kontrol et.'),
    ],
    run(command) {
      const updated = loaded !== original;
      if (command === 'sudo systemctl start fail2ban' && config() === original) {
        loaded = original;
        ignored = [];
        return '';
      }
      if (command === 'sudo ss -lntp | grep sshd') return 'LISTEN 0 128 0.0.0.0:2222 0.0.0.0:* users:(("sshd",pid=824,fd=3))';
      if (/^sudo fail2ban-client (-t|--test)$/.test(command)) {
        const error = checkJail();
        if (error) return guard(error);
        tested = config();
        return 'OK: configuration test is successful';
      }
      if (/^sudo (fail2ban-client reload|systemctl (?:start|restart) fail2ban(\.service)?)$/.test(command)) {
        if (!tested || tested !== config()) return guard('Önce son kaydı sudo fail2ban-client -t ile denetle.');
        loaded = tested;
        ignored = files.get(whitelist)?.match(/^\s*ignoreip\s*=\s*(.+)$/m)?.[1].trim().split(/\s+/) ?? [];
        status = threshold = firewall = false;
        return command.endsWith('reload') ? 'OK' : '';
      }
      if (command === 'sudo fail2ban-client get sshd ignoreip') return ignored.length ?
        'These IP addresses/networks are ignored:\n' + ignored.join('\n') : 'No IP address/network is ignored';
      if (command === 'sudo fail2ban-client status') return 'Status\n|- Number of jail: 1\n\x60- Jail list: sshd';
      if (command === 'sudo fail2ban-client status sshd') {
        status = updated;
        return 'Status for the jail: sshd\nCurrently banned: 1\nBanned IP list: 198.51.100.23';
      }
      if (command === 'sudo fail2ban-client get sshd maxretry') {
        threshold = updated;
        return updated ? '5' : '8';
      }
      if (command === 'sudo fail2ban-client get sshd findtime') return '600';
      if (command === 'sudo fail2ban-client get sshd bantime') return '3600';
      if (/^sudo iptables -S \| grep (-F )?f2b(?:-sshd)?$/.test(command)) {
        firewall = updated;
        return `-A INPUT -p tcp -m multiport --dports ${updated ? 2222 : 22} -j f2b-sshd\n-A f2b-sshd -s 198.51.100.23/32 -j REJECT`;
      }
    },
  };
}

export function cronLab(): Lab {
  const path = '/etc/cron.d/app-backup';
  const task = '/bin/bash /root/scripts/backup-db.sh >> /var/log/backup.log 2>&1';
  const files = new Map([[path, '# dakika saat gün ay hafta_günü kullanıcı komut\n']]);
  let completed = '', triggered = false, inspected = false;
  const config = () => files.get(path)!;
  function checkSchedule() {
    if (!config().endsWith('\n')) return 'Son satırın sonunda Enter tuşuna basıp dosyayı tekrar kaydet.';
    const lines = config().split('\n').map(line => line.trim().replace(/\s+/g, ' ')).filter(line => line && !line.startsWith('#'));
    if (lines.length !== 1) return 'Yalnız bir etkin görev tanımla.';
    const [minute, hour, day, month, weekday, user, ...cmd] = lines[0].split(' ');
    if (!/^0{1,2}$/.test(minute) || !/^0?3$/.test(hour) || [day, month, weekday].some(field => field !== '*'))
      return 'Her gece 03.00 için ilk beş alanı kontrol et.';
    if (user !== 'root') return '/etc/cron.d dosyasında beş zaman alanından sonra kullanıcı adı gerekir. Bu betik root hesabına aittir.';
    if (cmd.join(' ') !== task) return 'Betiğin tam yolunu ve iki çıktı akışını kontrol et.\n' + task;
    return '';
  }
  return {
    title: 'Gece yedeğini zamanla',
    intro: 'Sunucu UTC kullanıyor. Her gece 03.00’te hazır yedekleme betiğini root olarak çalıştır. Çıktıyı backup.log dosyasına ekle. sleep 120 sanal saati 02.59’dan 03.01’e ilerletir.',
    files,
    help: `date -u
systemctl is-active cron
sudo stat -c '%U:%G %a' /root/scripts/backup-db.sh
sleep 120
sudo journalctl -u cron -n 1 --no-pager
sudo tail -n 2 /var/log/backup.log`,
    goals: () => [
      goal('Zamanlama', !checkSchedule(), `sudo nano ${path}\n0 3 * * * root ${task}\nSatırın sonunda Enter tuşuna bas.`),
      goal('Gece yedeği', !!completed && completed === config(), 'sleep 120 ile bir sonraki 03.00 çalışmasını simüle et.'),
      goal('Tetikleme', triggered, 'sudo journalctl -u cron -n 1 --no-pager ile görevin başladığını doğrula.'),
      goal('Sonuç', inspected, 'sudo tail -n 2 /var/log/backup.log ile betiğin sonucunu oku.'),
    ],
    run(command) {
      if (command === 'date -u') return completed ? 'Tue May 12 03:01:00 UTC 2026' : 'Tue May 12 02:59:00 UTC 2026';
      if (/^(sudo )?systemctl is-active cron(\.service)?$/.test(command)) return 'active';
      if (command === "sudo stat -c '%U:%G %a' /root/scripts/backup-db.sh") return 'root:root 700';
      if (command === 'sleep 120') {
        const error = checkSchedule();
        if (error) return guard(error);
        completed = config();
        triggered = inspected = false;
        return 'Simülasyon · 03:01 UTC';
      }
      if (/^sudo journalctl -u cron(\.service)? -n 1( --no-pager)?$/.test(command)) {
        triggered = !!completed && completed === config();
        return completed ? `May 12 03:00:01 web-01 CRON[3210]: (root) CMD (${task})` : '-- No entries --';
      }
      if (command === 'sudo tail -n 2 /var/log/backup.log') {
        inspected = !!completed && completed === config();
        return completed ? '03:00:01 backup started\n03:00:18 backup complete file=/var/backups/db/orders.dump' : '';
      }
      if (command === 'crontab -l') return fail('no crontab for ops\nSistem görevi için cat ' + path + ' kullan.');
    },
  };
}

export function backupLab(): Lab {
  const target = '/srv/restore-test';
  const file = '/var/backups/db/orders.dump';
  const restore = `restic restore 8ab3c214 --target ${target}`;
  const compare = `cmp ${file} ${target}${file}`;
  let backedUp = false, listed = false, checked = false, restored = false, identical = false;
  return {
    title: 'Yedeği ayrı bir dizine geri yükle',
    intro: 'Gece alınan orders.dump hazır. Restic deposu ve yetkili oturum tanımlı. Yeni bir snapshot oluştur. Yedeği boş test dizinine geri yükleyip kaynak dosyayla karşılaştır.',
    files: new Map(),
    help: `restic backup /var/backups/db --tag prod-daily
restic snapshots --latest 5
restic check --read-data
${restore}
ls -lh ${target}${file}
${compare} && echo OK`,
    goals: () => [
      goal('Snapshot', backedUp, 'restic backup /var/backups/db --tag prod-daily'),
      goal('Kimlik', listed, 'restic snapshots --latest 5 ile yeni snapshot kimliğini bul.'),
      goal('Bütünlük', checked, 'restic check --read-data ile bu küçük deponun verisini denetle.'),
      goal('Geri yükle', restored, restore),
      goal('Karşılaştır', identical, compare + ' && echo OK'),
    ],
    run(command) {
      if (command === 'restic backup /var/backups/db --tag prod-daily') {
        if (backedUp) return guard('Bu denemede snapshot zaten var. restic snapshots --latest 5 ile kimliğini kontrol et.');
        backedUp = true;
        return 'Files: 1 new\nsnapshot 8ab3c214 saved';
      }
      if (/^restic snapshots( --latest 5)?$/.test(command)) {
        listed = backedUp;
        return backedUp ? 'ID        Time                 Host    Tags        Paths\n8ab3c214  2026-05-12 03:05:00  web-01  prod-daily  /var/backups/db' : '0 snapshots';
      }
      if (command === 'restic check' || command === 'restic check --read-data') {
        if (backedUp && command.endsWith('--read-data')) checked = true;
        return (command.endsWith('--read-data') ? 'read all data\n' : 'check snapshots, trees and blobs\n') + 'no errors were found';
      }
      if (command.startsWith('restic restore ')) {
        if (command !== restore || restored) return guard('Yalnız seçilen snapshot kimliğiyle boş /srv/restore-test dizinine geri yükle. Mevcut dosyaların üzerine yazma.');
        if (!listed || !checked) return guard('Önce snapshot kimliğini ve depo verisini denetle.');
        restored = true;
        return 'restoring snapshot 8ab3c214 to ' + target;
      }
      if (command === 'ls -lh ' + target + file || command === compare) {
        if (!restored) return fail(target + file + ': No such file or directory');
        if (command === compare) { identical = true; return ''; }
        return '-rw------- 1 ops ops 18M May 12 03:00 ' + target + file;
      }
      if (command === 'echo OK') return 'OK';
      if (/^restic (forget|prune|repair)/.test(command)) return guard('Kaynak sunucuda depo silme veya onarma yetkisi yok.');
    },
  };
}
