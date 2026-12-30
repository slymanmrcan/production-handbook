import type { Workshop } from './workshop.ts';
import { compose, script, service } from './profiles.ts';

export const automation = {
  'scripts/library/bootstrap': script('bootstrap-check', "test -s ~/.ssh/authorized_keys\nsudo sshd -t\nid -nG | grep -qw sudo\necho READY > handover.txt", {
    title: 'İlk kurulum teslimini kontrollere bağla',
    intro: 'ops oturumunda dolu anahtar dosyası, geçerli SSH ayarı ve sudo üyeliği olmadan READY yazmayan bir teslim betiği hazırla. Sonucu handover.txt dosyasına kaydet.',
    verify: [['grep -x READY handover.txt', null, 'READY']],
  }),
  'reference/commands/system': service('batch', 'Nice=10', {
    title: 'Arka plan işinin önceliğini düşür',
    intro: 'batch işinin Nice değerini 10 yap. Birimi yeniden yükle ve çalışan servis için zamanlama önceliğini kontrol et.',
    verify: [['systemctl show batch -p Nice', 'Nice=0', 'Nice=10'], ['systemctl is-active batch', 'active', 'active']],
  }),
  'reference/commands/network': {
    title: 'Tanılama için yerel isim çözümlemesi kur',
    intro: 'Test uygulaması loopback üzerinde çalışıyor. /etc/hosts içindeki kayıtları koru, probe.lab.internal adını 127.0.0.1 adresine ekle. systemd-resolved önbelleğini temizle, adresi ve uygulamayı doğrula.',
    file: '/etc/hosts', initial: '127.0.0.1 localhost\n127.0.1.1 web-01\n',
    target: '127.0.0.1 localhost\n127.0.1.1 web-01\n127.0.0.1 probe.lab.internal',
    check: "grep -Fx '127.0.0.1 probe.lab.internal' /etc/hosts", apply: ['sudo resolvectl flush-caches'],
    verify: [['getent hosts probe.lab.internal', null, '127.0.0.1 probe.lab.internal'], ['curl -fsS http://probe.lab.internal:4200/readyz', null, 'ready']],
  },
  'reference/commands/disk': {
    title: 'Veri diski için mount birimi kur',
    intro: 'Hazır ext4 diski /srv/media altına bağla. Blok aygıtı /dev/vdb1, seçenekler nodev ve nosuid olsun. Disk biçimlendirme.',
    prepare: [['lsblk -f /dev/vdb1', 'vdb1 ext4 1.0 media'], ['sudo install -d /srv/media', '']],
    file: '/etc/systemd/system/srv-media.mount',
    target: '[Mount]\nWhat=/dev/vdb1\nWhere=/srv/media\nType=ext4\nOptions=nodev,nosuid\n\n[Install]\nWantedBy=local-fs.target',
    check: 'sudo systemd-analyze verify /etc/systemd/system/srv-media.mount',
    apply: ['sudo systemctl daemon-reload', 'sudo systemctl enable --now srv-media.mount'],
    verify: [['findmnt -n -o SOURCE,FSTYPE -M /srv/media', null, '/dev/vdb1 ext4']],
  },
  'reference/commands/docker': compose('worker', 'volumes:\n  - reports:/data/reports', {
    title: 'Rapor hacmini işçiye bağla',
    intro: 'Compose projesinde üst düzey reports hacmi ve kullanıcı izinleri hazır. worker için /data/reports altına bağla ve hedefi kontrol et.',
    verify: [["docker inspect -f '{{range .Mounts}}{{println .Name .Destination}}{{end}}' lab-worker-1", '', 'lab_reports /data/reports']],
  }),
  'reference/commands/file': script('errors', 'umask 077\ngrep -n ERROR logs/batch.log > errors.txt', {
    title: 'Hatalı günlük satırlarını ayrı dosyaya çıkar',
    intro: 'logs/batch.log içindeki ERROR satırlarını satır numaralarıyla errors.txt dosyasına yazan bir betik oluştur. 077 maskesi kullan.',
    verify: [['wc -l errors.txt', null, '2 errors.txt'], ['head -1 errors.txt', null, '37:ERROR input line 846']],
  }),
  scripts: script('report', 'hostname > report.txt\ndf -h / >> report.txt', {
    title: 'İlk sistem raporu betiğini kur',
    intro: 'Önce makine adını report.txt dosyasına yaz. Kök diskin okunabilir kullanımını aynı dosyanın sonuna ekle. Çalıştırma iznini yalnız kendine ver.',
    verify: [['head -1 report.txt', null, 'web-01'], ['wc -l report.txt', null, '3 report.txt']],
  }),
  'scripts/bash-guide': script('count', 'input="daily report.txt"\nwc -l < "$input" > count.txt', {
    title: 'Boşluk içeren dosya yolunu Bash ile işle',
    intro: 'daily report.txt yolunu input değişkenine ata. Dosya adını yazdırmadan satır sayısını count.txt içine al. Değişkeni tırnak içinde kullan.',
    verify: [['head -1 count.txt', null, '3'], ['wc -l count.txt', null, '1 count.txt']],
  }),
  'scripts/conventions': script('workspace', 'umask 077\nmkdir -p reports\nprintf "%s\\n" ready > reports/status', {
    title: 'Tekrar çalıştırılabilir betik hazırla',
    intro: '077 izin maskesi kullan. reports dizinini varsa koru ve status dosyasına her çalışmada tek bir ready satırı yaz.',
    verify: [["stat -c '%a' reports/status", null, '600'], ['wc -l reports/status', null, '1 reports/status']],
  }),
  'scripts/library/maintenance': {
    title: 'Bakım zamanlayıcısını prova kipinde kur',
    intro: 'İncelenmiş bakım betiği kurulu. Pazar 04.00 için yalnız prova çalıştır. DRY_RUN=1 ve ALLOW_VOLUME_PRUNE=0 kullan. Gerçek temizlik yapma.',
    prepare: [['sudo bash -n /usr/local/bin/maintenance.sh', '']],
    file: '/etc/cron.d/maintenance-lab', target: '0 4 * * 0 root DRY_RUN=1 ALLOW_VOLUME_PRUNE=0 /usr/local/bin/maintenance.sh\n',
    check: 'sudo grep DRY_RUN /etc/cron.d/maintenance-lab', apply: ['sudo chmod 0644 /etc/cron.d/maintenance-lab', 'sudo DRY_RUN=1 ALLOW_VOLUME_PRUNE=0 /usr/local/bin/maintenance.sh > maintenance.log'],
    verify: [["grep 'volume prune skipped' maintenance.log", null, '[maintenance.sh] docker volume prune skipped']],
  },
  'scripts/safety': script('verify-archive', 'sha256sum -c SHA256SUMS\ngzip -t portal.tar.gz\ntar -tzf portal.tar.gz > members.txt', {
    title: 'Arşivi açmadan önce doğrulama betiği kur',
    intro: 'Güvenilir SHA256SUMS listesiyle özeti, ardından gzip bütünlüğünü denetle. Dosya çıkarmadan üye adlarını members.txt içine yaz.',
    verify: [['grep -Fx portal/VERSION members.txt', null, 'portal/VERSION']],
  }),
  'scripts/execution': {
    title: 'Betiği tek seferlik systemd servisine dönüştür',
    intro: 'Kurulu rapor betiğini reports kullanıcısı altında oneshot olarak çalıştır. StateDirectory=reports ile /var/lib/reports çalışma dizinini ve 0077 maskesini ayarla. Yeni ayrıcalıkları engelle ve raporu kontrol et.',
    file: '/etc/systemd/system/report-run.service',
    target: '[Service]\nType=oneshot\nUser=reports\nStateDirectory=reports\nWorkingDirectory=/var/lib/reports\nUMask=0077\nExecStart=/usr/local/bin/report.sh\nNoNewPrivileges=true',
    check: 'sudo systemd-analyze verify /etc/systemd/system/report-run.service',
    apply: ['sudo systemctl daemon-reload', 'sudo systemctl start report-run.service'],
    verify: [['sudo head -1 /var/lib/reports/report.txt', null, 'web-01']],
  },
  'scripts/library/audit': script('socket-audit', "stat -c '%a %U %G' /var/run/docker.sock > socket.txt\ngrep -qx '660 root docker' socket.txt", {
    title: 'Docker soketi için izin denetimi yaz',
    intro: 'Docker soketinin modunu, sahibini ve grubunu socket.txt içine kaydet. Yalnız 660 root docker sonucunda başarılı ol. Soket izinlerini değiştirme.',
    verify: [['head -1 socket.txt', null, '660 root docker']],
  }),
  'scripts/library/backup': script('backup', 'umask 077\npg_dump -d orders_lab | gzip > orders.sql.gz\ngzip -t orders.sql.gz', {
    title: 'PostgreSQL deneme yedeği oluştur',
    intro: 'Boş laboratuvar dizininde yetkili yerel oturum hazır. orders_lab dökümünü 077 maskesiyle sıkıştır ve arşivi doğrula.',
    prepare: [['pg_isready -d orders_lab', '/var/run/postgresql:5432 - accepting connections']],
    verify: [["stat -c '%a' orders.sql.gz", null, '600'], ['gzip -t orders.sql.gz', null, '']],
  }),
  'scripts/library/restore': script('restore', 'gzip -t orders.sql.gz\ngzip -dc orders.sql.gz | psql -X -q -v ON_ERROR_STOP=1 -1 -f - -d restore_test', {
    title: 'Boş hedefe geri yükleme betiği kur',
    intro: 'Yalnız restore_test veritabanına erişen kullanıcıyla çalış. Güvenilir orders.sql.gz arşivini denetle ve ilk SQL hatasında dur. Üretim bağlantısı yok.',
    prepare: [["psql -XAt -d restore_test -c 'SELECT current_database(), current_user;'", 'restore_test|dr_loader'],
      ['psql -XAt -d restore_test -c "SELECT count(*) FROM pg_tables WHERE schemaname = \'public\';"', '0']],
    verify: [["psql -XAt -d restore_test -c 'SELECT count(*) FROM public.orders;'", null, '2']],
  }),
  'scripts/library/health-check': script('health', 'curl -fsS http://127.0.0.1:4200/readyz > ready.json\njq -e \'.ready == true\' ready.json', {
    title: 'Hazırlık kontrolü kur',
    intro: 'jq kur. Yerel API yanıtını ready.json dosyasına al. HTTP hatasında veya ready alanı true değilse betik başarısız olsun.',
    packages: 'jq', verify: [["jq -r '.ready' ready.json", null, 'true']],
  }),
  'ai-dev': script('pre-review', 'git diff --check\ndocker compose config --quiet\necho PASS > review.txt', {
    title: 'Üretilen değişikliklere yerel kontrol ekle',
    intro: 'Git farkını ve Compose modelini denetle. İkisi de başarılıysa review.txt dosyasına PASS yaz. Dış servise veri gönderme.',
    verify: [['grep -x PASS review.txt', null, 'PASS']],
  }),
  'ai-dev/infra-context': compose('api', 'networks: [edge, backend]', {
    title: 'Altyapı kuralını Compose ağına uygula',
    intro: 'Bağlam dosyasında tanımlı edge ve backend ağlarını yalnız api servisine bağla. Doğrudan host portu yayımlama.',
    prepare: [['grep backend AGENTS.md', 'api: edge + backend; db: backend']],
    verify: [["docker inspect -f '{{json .NetworkSettings.Networks}}' lab-api-1 | jq -r 'keys[]'", 'lab_edge', 'lab_backend\nlab_edge']],
  }),
  'ai-dev/context-templates': {
    title: 'Projeye doğrulanabilir bir AGENTS.md kuralı ekle',
    intro: 'Deneme deposunda port ve Compose denetimi için iki kural yaz. Git indeksine yalnız bu dosyayı ekleyip doğrula.',
    file: 'AGENTS.md', target: '# Sunucu kuralları\n- API yalnız 127.0.0.1 üzerinde yayımlanır.\n- Yayın öncesi docker compose config --quiet çalıştır.',
    check: 'git diff --check', apply: ['git add -- AGENTS.md'],
    verify: [['git diff --cached --name-only', '', 'AGENTS.md'], ['git show :AGENTS.md | grep 127.0.0.1', null, '- API yalnız 127.0.0.1 üzerinde yayımlanır.']],
  },
  'ai-dev/app-contracts': compose('api', 'healthcheck:\n  test: ["CMD", "curl", "-fsS", "http://127.0.0.1:8080/readyz"]\n  interval: 30s\n  timeout: 3s\n  retries: 3', {
    title: 'Hazırlık sözleşmesini konteynere uygula',
    intro: 'curl bulunan API imajında /readyz yolunu 8080 üzerinden denetle. Aralık 30s, zaman aşımı 3s, tekrar sayısı 3.',
    verify: [["docker inspect -f '{{.State.Health.Status}}' lab-api-1", 'unhealthy', 'healthy']],
  }),
  'ai-dev/prompt-and-review-playbook': script('redact', "umask 077\njq -c '{status,duration_ms}' events.jsonl > evidence.jsonl", {
    title: 'İnceleme için alanları sınırlandıran betik yaz',
    intro: 'jq kur. Olay dosyasından yalnız status ve duration_ms alanlarını al. Özel yerel dosyayı 077 maskesiyle oluştur. Harici paylaşım yapma.',
    packages: 'jq', verify: [["head -1 evidence.jsonl | jq -r 'keys[]'", null, 'duration_ms\nstatus']],
  }),
  'ai-dev/ai-audit-gates': script('gate', 'gitleaks git --redact --no-banner\ndocker compose config --quiet\necho PASS > gate.txt', {
    title: 'Yayın öncesine gizli değer kontrolü ekle',
    intro: 'Kurulu Gitleaks ile temiz örnek depoyu maskeli çıktı kullanarak denetle. Compose kontrolü de başarılıysa gate.txt içine PASS yaz.',
    prepare: [['git rev-parse --is-shallow-repository', 'false']], verify: [['grep -x PASS gate.txt', null, 'PASS']],
  }),
} satisfies Record<string, Workshop>;
