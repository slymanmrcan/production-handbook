import { fail, goal, guard, type Lab } from './common.ts';

export function clockLab(): Lab {
  let identified = false, utc = false, ntp = false, synced = false, zoneChecked = false, syncChecked = false;
  const zone = 'timedatectl show --property=Timezone --value';
  const sync = 'timedatectl show --property=NTPSynchronized --value';
  return {
    title: 'İlk oturumda sunucu saatini düzelt',
    intro: 'İki konsol açık. Önce web-01 üzerinde olduğunu doğrula. Saat dilimini UTC yap ve NTP eşitlemesini aç. sleep sanal saati ilerletir.',
    files: new Map(),
    help: `hostnamectl --static
timedatectl status
sudo timedatectl set-timezone UTC
sudo timedatectl set-ntp true
sleep 30
${zone}
${sync}`,
    goals: () => [
      goal('Makine', identified, 'hostnamectl --static'),
      goal('UTC', utc, 'sudo timedatectl set-timezone UTC'),
      goal('NTP', ntp, 'sudo timedatectl set-ntp true'),
      goal('Saat dilimi', zoneChecked, zone),
      goal('Eşitleme', syncChecked, 'sleep 30 ile ilk eşitlemeyi bekle. Sonra yes sonucunu doğrula.\n' + sync),
    ],
    run(cmd) {
      if (cmd === 'hostnamectl --static' || cmd === 'hostname') { identified = true; return 'web-01'; }
      if (cmd === 'sudo timedatectl set-timezone UTC' || cmd === 'sudo timedatectl set-ntp true') {
        if (!identified) return guard('Önce hedef sunucunun adını doğrula.');
        if (cmd.endsWith('UTC')) utc = true;
        else ntp = true;
        return '';
      }
      if (cmd === 'sleep 30') {
        synced = ntp;
        return 'Simülasyon · 30 saniye geçti.';
      }
      const timezone = utc ? 'UTC' : 'Europe/Istanbul';
      const status = synced ? 'yes' : 'no';
      if (cmd === 'timedatectl' || cmd === 'timedatectl status') {
        zoneChecked = utc;
        syncChecked = synced;
        return `Time zone: ${timezone}\nSystem clock synchronized: ${status}\nNTP service: ${ntp ? 'active' : 'inactive'}`;
      }
      if (cmd === zone || cmd === 'timedatectl show -p Timezone --value') { zoneChecked = utc; return timezone; }
      if (cmd === sync || cmd === 'timedatectl show -p NTPSynchronized --value') { syncChecked = synced; return status; }
    },
  };
}

export function shellLab(): Lab {
  const path = '/home/ops/.bashrc';
  const keep = "alias ll='ls -lah'";
  const files = new Map([[path, keep + '\n']]);
  const source = () => files.get(path)!;
  let checked = '', loaded = '', inspected = false, used = false;
  function valid() {
    const rows = source().split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));
    return rows.length === 2 && rows.includes(keep) && rows.some(line => /^alias\s+diskinfo=(['"])df -h\1$/.test(line));
  }
  return {
    title: 'Bash kısayolunu tanımla ve yükle',
    intro: 'Kendi .bashrc dosyanda ll tanımını koru. Disk kullanımını df -h ile gösteren diskinfo alias’ını ekle. Dosyayı kaydettikten sonra açık oturumda da dene.',
    files,
    help: 'bash -n ~/.bashrc\nsource ~/.bashrc\ntype diskinfo\ndiskinfo',
    goals: () => [
      goal('Tanım', valid(), "nano .bashrc\nYeni satıra alias diskinfo='df -h' ekle."),
      goal('Denetle', !!checked && checked === source(), 'bash -n ~/.bashrc'),
      goal('Yükle', !!loaded && loaded === source(), 'source ~/.bashrc'),
      goal('Tür', inspected, 'type diskinfo'),
      goal('Çalıştır', used, 'diskinfo'),
    ],
    run(command) {
      const cmd = command.replace(/ (?:~\/|\.\/|\/home\/ops\/)\.bashrc$/, ' .bashrc');
      if (cmd === 'bash -n .bashrc') {
        if (!valid()) return guard('Bu örnekte yalnız ll ve diskinfo tanımlarını kullan. df -h ifadesini tırnak içine al.');
        checked = source();
        return '';
      }
      if (cmd === 'source .bashrc' || cmd === '. .bashrc') {
        if (!checked || checked !== source()) return guard('Önce son kaydı bash -n ~/.bashrc ile denetle.');
        loaded = checked;
        inspected = used = false;
        return '';
      }
      if (cmd === 'type diskinfo' || cmd === 'alias diskinfo') {
        if (!loaded) return fail('bash: diskinfo: not found');
        inspected = true;
        return cmd.startsWith('type') ? "diskinfo is aliased to `df -h'" : "alias diskinfo='df -h'";
      }
      if (cmd === 'diskinfo' || cmd === 'df -h') {
        if (cmd === 'diskinfo') {
          if (!loaded) return fail('diskinfo: command not found');
          used = true;
        }
        return 'Filesystem      Size  Used Avail Use% Mounted on\n/dev/vda1        40G   12G   26G  32% /';
      }
    },
  };
}

export function packagesLab(): Lab {
  let fresh = false, candidate = false, planned = false, installed = false, located = false, verified = false;
  return {
    title: 'APT ile tek paket kur',
    intro: 'web-01 üzerinde tree eksik. İmzalı Ubuntu aynasındaki adayı incele. Başka paket kaldırılmayacağını prova et, ardından kurulumu ve çalıştırılabilir dosyayı doğrula.',
    files: new Map(),
    help: 'sudo apt-get update\napt-cache policy tree\nsudo apt-get -s install tree\nsudo apt-get install tree\ncommand -v tree\ndpkg -s tree',
    goals: () => [
      goal('Dizin', fresh, 'sudo apt-get update'),
      goal('Aday', candidate, 'apt-cache policy tree'),
      goal('Prova', planned, 'sudo apt-get -s install tree'),
      goal('Kurulum', installed, 'sudo apt-get install tree'),
      goal('Yol', located, 'command -v tree'),
      goal('Durum', verified, 'dpkg -s tree'),
    ],
    run(cmd) {
      if (/^sudo apt(-get)? update$/.test(cmd)) {
        fresh = true;
        if (!installed) candidate = planned = false;
        return 'Hit:1 https://mirror.example.com/ubuntu jammy InRelease\nReading package lists... Done';
      }
      if (cmd === 'apt-cache policy tree' || cmd === 'apt policy tree') {
        candidate = fresh;
        return `tree:\n  Installed: ${installed ? '2.0.2-1' : '(none)'}\n  Candidate: ${fresh ? '2.0.2-1' : '(none)'}` +
          (fresh ? '\n  Version table:\n     2.0.2-1 500\n        500 https://mirror.example.com/ubuntu jammy/universe amd64 Packages' : '');
      }
      if (/^(sudo )?apt(-get)? (-s |--simulate )?install tree$/.test(cmd)) {
        if (installed) return 'tree is already the newest version (2.0.2-1).';
        if (!candidate) return guard('Önce dizini güncelle ve tree adayını incele.');
        if (/ (-s|--simulate) /.test(cmd)) {
          planned = true;
          return '0 upgraded, 1 newly installed, 0 to remove and 0 not upgraded.\nInst tree (2.0.2-1 Ubuntu:22.04/jammy [amd64])';
        }
        if (!cmd.startsWith('sudo ')) return fail('Permission denied. Kurulum için sudo gerekli.');
        if (!planned) return guard('Önce -s ile kurulum etkisini kontrol et.');
        installed = true;
        return 'Setting up tree (2.0.2-1) ...';
      }
      if (cmd === 'command -v tree' || cmd === 'which tree') {
        located = installed;
        return installed ? '/usr/bin/tree' : fail('tree bulunamadı (çıkış kodu 1).');
      }
      if (cmd === 'dpkg -s tree' || cmd === 'dpkg-query -s tree') {
        verified = installed;
        return installed ? 'Package: tree\nStatus: install ok installed\nVersion: 2.0.2-1' : fail("dpkg-query: package 'tree' is not installed");
      }
    },
  };
}

export function userLab(): Lab {
  const add = 'sudo useradd -r -U -M -s /usr/sbin/nologin publisher';
  const grant = 'sudo usermod -aG releases publisher';
  let group = false, created = false, joined = false, shell = false, groups = false;
  return {
    title: 'Servis hesabına yayın grubu ekle',
    intro: 'publisher bir sistem hesabı olmalı. Ev dizini oluşturma ve etkileşimli kabuk verme. Özel grubunu koruyarak releases grubuna ekle.',
    files: new Map(),
    help: `getent group releases\n${add}\n${grant}\ngetent passwd publisher\nid -nG publisher`,
    goals: () => [
      goal('Grup', group, 'getent group releases'),
      goal('Hesap', created, add),
      goal('Üyelik', joined, grant),
      goal('Kabuk', shell, 'getent passwd publisher ile nologin yolunu doğrula.'),
      goal('Gruplar', groups, 'id -nG publisher'),
    ],
    run(cmd) {
      if (cmd === 'getent group releases') {
        group = true;
        return 'releases:x:1100:ops' + (joined ? ',publisher' : '');
      }
      if (cmd === add || cmd === 'sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin publisher') {
        if (created) return fail("useradd: user 'publisher' already exists");
        created = true;
        return '';
      }
      if (cmd === grant || cmd === 'sudo usermod -a -G releases publisher') {
        if (!created) return fail("usermod: user 'publisher' does not exist");
        if (!group) return guard('Önce releases grubunu denetle.');
        joined = true;
        return '';
      }
      if (cmd === 'getent passwd publisher') {
        shell = created;
        return created ? 'publisher:x:998:998::/home/publisher:/usr/sbin/nologin' : fail('publisher bulunamadı.');
      }
      if (cmd === 'id -nG publisher' || cmd === 'id -Gn publisher' || cmd === 'id publisher') {
        if (!created) return fail("id: 'publisher': no such user");
        groups = joined;
        return cmd === 'id publisher' ? 'uid=998(publisher) gid=998(publisher) groups=998(publisher)' + (joined ? ',1100(releases)' : '') :
          'publisher' + (joined ? ' releases' : '');
      }
      if (/^sudo user(mod|add) /.test(cmd)) return guard('Yalnız bu servis hesabı için verilen komutları kullan. Ek grup üyeliklerini -aG ile koru.');
    },
  };
}

export function volumeLab(): Lab {
  const lv = 'sudo lvs -o lv_name,lv_size vg_data';
  const vg = 'sudo vgs -o vg_size,vg_free vg_data';
  const grow = 'sudo lvextend -L +16G -r /dev/vg_data/lv_app';
  let mounted = false, size = false, space = false, grown = false, checked = false, reserve = false;
  return {
    title: 'LVM birimini rezerv bırakarak büyüt',
    intro: 'Yedeği doğrulanmış deneme makinesinde /srv/app bölümüne 16 GiB ekle. vg_data içinde 8 GiB boş bırak. ext4 dosya sistemini aynı işlemde genişlet.',
    files: new Map(),
    help: `df -hT /srv/app\n${lv}\n${vg}\n${grow}`,
    goals: () => [
      goal('Bağlantı', mounted, 'df -hT /srv/app'),
      goal('Birim', size, lv),
      goal('Boş alan', space, vg),
      goal('Büyüt', grown, grow),
      goal('Dosya sistemi', checked, 'df -hT /srv/app ile yeni kapasiteyi doğrula.'),
      goal('Rezerv', reserve, vg),
    ],
    run(cmd) {
      if (cmd === 'df -hT /srv/app' || cmd === 'df -Th /srv/app') {
        mounted = true;
        checked = grown;
        return 'Filesystem                  Type  Size  Used Avail Use% Mounted on\n/dev/mapper/vg_data-lv_app  ext4   ' +
          (grown ? '65G   45G   17G  73%' : '49G   45G  1.5G  97%') + ' /srv/app';
      }
      if (cmd === lv) {
        size = true;
        return '  LV       LSize\n  lv_app   ' + (grown ? '66' : '50') + '.00g\n  lv_logs  26.00g';
      }
      if (cmd === vg) {
        space = true;
        reserve = grown;
        return '  VSize    VFree\n  100.00g  ' + (grown ? '8' : '24') + '.00g';
      }
      if (cmd === grow || cmd === 'sudo lvextend -r -L +16G /dev/vg_data/lv_app') {
        if (grown) return guard('Alan zaten genişledi. Yeniden eklemek yerine kalan rezervi kontrol et.');
        if (!mounted || !size || !space) return guard('Önce bağlı dosya sistemini, LV adını ve VG boş alanını doğrula.');
        grown = true;
        return 'Size of logical volume vg_data/lv_app changed from 50.00 GiB to 66.00 GiB.\nThe filesystem on /dev/mapper/vg_data-lv_app is now 17301504 (4k) blocks long.';
      }
      if (/^sudo (lv|mkfs|resize2fs )/.test(cmd)) return guard('Yalnız lv_app için +16G ve -r kullan. 8 GiB rezervi koru.');
    },
  };
}

export function rotationLab(): Lab {
  const path = '/etc/logrotate.d/app';
  const policy = `/var/log/app/app.log {
    daily
    rotate 14
    compress
    delaycompress
    create 0640 appuser adm
    postrotate
        systemctl reload app.service
    endscript
}
`;
  const files = new Map([[path, policy.replace('14', '2').replace('0640', '0644')]]);
  const config = () => files.get(path)!;
  const lines = (s: string) => s.split('\n').map(line => line.trim().replace(/[ \t]+/g, ' ')).filter(Boolean).join('\n');
  const check = 'sudo logrotate -d ' + path;
  const rotate = 'sudo logrotate -v -f ' + path;
  const stat = "stat -c '%U %G %a' /var/log/app/app.log";
  let reload = false, tested = '', applied = false, mode = false, reopened = false;
  return {
    title: 'Günlük rotasyonunu prova et',
    intro: 'İzole deneme sunucusunda yalnız app.log için 14 günlük arşiv tut. Yeni dosyanın izinlerini 0640 yap. Rotasyon sonrası uygulamanın yeni dosyaya yazdığını doğrula.',
    files,
    help: `systemctl show app.service -p CanReload --value\n${check}\n${rotate}\n${stat}\nsudo readlink /proc/2410/fd/7`,
    goals: () => [
      goal('Reload', reload, 'systemctl show app.service -p CanReload --value'),
      goal('Kural', lines(config()) === lines(policy), 'sudo nano ' + path + '\nrotate 14 ve create 0640 appuser adm olarak düzelt. Diğer satırları koru.'),
      goal('Prova', !!tested && tested === config(), check),
      goal('Döndür', applied, rotate),
      goal('İzin', mode, stat),
      goal('Açık dosya', reopened, 'sudo readlink /proc/2410/fd/7'),
    ],
    run(cmd) {
      if (cmd === 'systemctl show app.service -p CanReload --value') { reload = true; return 'yes'; }
      if (cmd === check || cmd === 'sudo logrotate --debug ' + path) {
        if (lines(config()) !== lines(policy)) return guard('Bu prova için yalnız arşiv sayısını ve yeni dosyanın izinlerini düzelt.');
        tested = config();
        return 'WARNING: logrotate in debug mode does nothing except printing debug messages!\nconsidering log /var/log/app/app.log';
      }
      if (cmd === rotate || cmd === 'sudo logrotate -f ' + path) {
        if (!reload || !tested || tested !== config()) return guard('Önce CanReload değerini ve son kuralı -d ile denetle.');
        if (applied) return guard('Bu provada tek rotasyon var. Yeni dosyayı denetle.');
        applied = true;
        return 'rotating log /var/log/app/app.log\ncreating new /var/log/app/app.log mode = 0640\nrunning postrotate script';
      }
      if (cmd === stat) { mode = applied; return applied ? 'appuser adm 640' : 'appuser adm 644'; }
      if (cmd === 'sudo readlink /proc/2410/fd/7') { reopened = applied; return '/var/log/app/app.log'; }
    },
  };
}
