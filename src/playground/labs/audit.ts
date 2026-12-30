import type { Workshop } from './workshop.ts';
import { compose, script } from './profiles.ts';

export const audit = {
  'security/auditd': {
    title: 'SSH ayarları için değişiklik kaydı aç',
    intro: 'auditd kur. sshd_config.d dizininin yazma ve öznitelik değişikliklerini ssh_config anahtarıyla izle. Kilitli audit politikası olmayan test makinesindesin.',
    packages: 'auditd', file: '/etc/audit/rules.d/50-ssh.rules',
    target: '-w /etc/ssh/sshd_config.d/ -p wa -k ssh_config',
    check: "sudo grep -F 'ssh_config' /etc/audit/rules.d/50-ssh.rules", apply: ['sudo augenrules --load'],
    verify: [['sudo auditctl -l | grep ssh_config', '', '-w /etc/ssh/sshd_config.d/ -p wa -k ssh_config']],
  },
  'security/fim': {
    title: 'AIDE ile ilk bütünlük kaydını oluştur',
    intro: 'Temiz test makinesinde yalnız /etc/hosts için SHA-256, izin ve sahiplik kontrolü kur. Boş lab dizininde ayrı bir referans veritabanı oluştur.',
    packages: 'aide', prepare: [['sudo install -d -m 0700 /var/lib/aide/lab', '']],
    file: '/etc/aide/lab.conf',
    target: 'database_in=file:/var/lib/aide/lab/base.db\ndatabase_out=file:/var/lib/aide/lab/new.db\n/etc/hosts$ p+u+g+sha256',
    check: 'sudo aide --config /etc/aide/lab.conf --config-check', apply: ['sudo aide --config /etc/aide/lab.conf --init', 'sudo install -m 0600 /var/lib/aide/lab/new.db /var/lib/aide/lab/base.db'],
    verify: [['sudo aide --config /etc/aide/lab.conf --check', null, 'AIDE found NO differences between database and filesystem.']],
  },
  'security/falco': {
    title: 'Falco uyarılarını JSON olarak üret',
    intro: 'Modern BPF servisi ve config.d dahil etme kuralı hazır. JSON çıktısını aç, önceliği warning yap. Hazır deneme olayını doğrula.',
    prepare: [['sudo install -d -m 0755 /etc/falco/config.d', '']],
    file: '/etc/falco/config.d/local.yaml', target: 'json_output: true\npriority: warning',
    check: 'sudo falco -c /etc/falco/falco.yaml --dry-run', apply: ['sudo systemctl restart falco-modern-bpf'],
    verify: [['systemctl is-active falco-modern-bpf', 'active', 'active'], ["jq -r '.priority' event.json", null, 'Warning']],
  },
  'security/malware': script('scan', 'clamscan -r -i --log=scan.log /srv/av-test', {
    title: 'ClamAV ile yerel tarama kur',
    intro: 'ClamAV kur. İmza veritabanı hazır. Temiz deneme dizinini alt dizinleriyle tara, yalnız eşleşmeleri göster ve sonucu scan.log dosyasına yaz. Dosya silme.',
    packages: 'clamav clamav-freshclam', prepare: [['sudo systemctl enable --now clamav-freshclam', '']],
    verify: [["grep 'Infected files:' scan.log", null, 'Infected files: 0'], ['systemctl is-active clamav-freshclam', null, 'active']],
  }),
  'security/lynis': script('baseline', 'sudo lynis audit system -Q --report-file /var/log/lynis-lab.dat', {
    title: 'Lynis denetimini tekrarlanabilir hale getir',
    intro: 'Lynis kur. Test makinesinde hızlı sistem denetimi yapan ve raporu /var/log/lynis-lab.dat yoluna yazan bir betik hazırla.',
    packages: 'lynis', verify: [["sudo grep '^hardening_index=' /var/log/lynis-lab.dat", null, 'hardening_index=72']],
  }),
  'security/compliance': script('assess', 'umask 077\noscap xccdf eval --profile xccdf_org.ssgproject.content_profile_cis_level1_server --results results.xml /srv/lab/ssg.xml', {
    title: 'OpenSCAP ile izole profil denetimi kur',
    intro: 'oscap ve doğrulanmış /srv/lab/ssg.xml hazır. Erişim yetkili test hesabında CIS seviye 1 sunucu profilini çalıştır. Düzeltme uygulama. Raporu yalnız kendine aç.',
    prepare: [['oscap info /srv/lab/ssg.xml | grep cis_level1_server', 'Id: xccdf_org.ssgproject.content_profile_cis_level1_server']],
    verify: [["stat -c '%a' results.xml", null, '600'], ["grep -c '<result>pass</result>' results.xml", null, '42']],
  }),
  'security/cowrie-analysis': script('events', "umask 077\njq -r '.eventid' cowrie.json | sort | uniq -c > counts.txt", {
    title: 'Cowrie olayları için özel rapor üret',
    intro: 'İzole makinede jq kur. Örnek kayıtlardan yalnız eventid alanını al, sırala, say ve counts.txt dosyasına yaz. Rapor izinlerini 077 maskesiyle sınırla.',
    packages: 'jq', verify: [["stat -c '%a' counts.txt", null, '600'], ['head counts.txt', null, '  4 cowrie.login.failed\n  4 cowrie.session.connect']],
  }),
  'security/tarpit': compose('cowrie', 'ports:\n  - "127.0.0.1:2223:2222"', {
    title: 'Gözlem servisini yalnız laboratuvar makinesine aç',
    intro: 'Üretimden yalıtılmış VM’de hazır Cowrie servisini yalnız loopback üzerindeki 2223 portuna bağla. İç port 2222.',
    verify: [['docker compose port cowrie 2222', null, '127.0.0.1:2223']],
  }),
  'security/wazuh': {
    title: 'Wazuh dosya bütünlüğü takibi ekle',
    intro: 'Kayıtlı ajanda etkin syscheck bölümünün kesitini düzenle. /srv/fim-demo değişikliklerini anlık izle. Dosya içeriklerini iletme. Hazır test olayını merkezde doğrula.',
    prepare: [['sudo install -d -o root -g root -m 0750 /srv/fim-demo', '']],
    file: '/var/ossec/etc/ossec.conf', initial: '<syscheck>\n</syscheck>\n',
    target: '<syscheck>\n  <directories realtime="yes" report_changes="no">/srv/fim-demo</directories>\n</syscheck>',
    check: 'sudo /var/ossec/bin/wazuh-syscheckd -t', apply: ['sudo systemctl restart wazuh-agent'],
    verify: [['systemctl is-active wazuh-agent', 'active', 'active'], ['grep -F probe.ini fim.tsv', '', 'web-01 /srv/fim-demo/probe.ini modified']],
  },
  'security/monitoring': {
    title: 'Kritik uyarıları nöbetçiye yönlendir',
    intro: 'Staging Alertmanager yapılandırması hazır. critical uyarılarını staging-oncall alıcısına yönlendir. Diğer uyarılar ekipte kalsın. Deneme alarmı dışarı gönderilmez.',
    file: '/etc/alertmanager/alertmanager.yml',
    initial: 'route:\n  receiver: team\nreceivers:\n  - name: team\n  - name: staging-oncall\n',
    target: 'route:\n  receiver: team\n  routes:\n    - receiver: staging-oncall\n      matchers: [severity="critical"]\nreceivers:\n  - name: team\n  - name: staging-oncall',
    check: 'amtool check-config /etc/alertmanager/alertmanager.yml', apply: ['sudo systemctl reload alertmanager'],
    verify: [["curl -fsS http://127.0.0.1:9093/api/v2/alerts | jq -r '.[0].receivers[].name'", 'team', 'staging-oncall']],
  },
  'security/docker': compose('thumb', 'read_only: true\ntmpfs: [/tmp]\ncap_drop: [ALL]\nsecurity_opt: [no-new-privileges:true]', {
    title: 'Görsel işçisinin dosya sistemini sınırla',
    intro: 'thumb kökünü salt okunur yap. /tmp için tmpfs bağla. Tüm yetenekleri düşür ve yeni ayrıcalık edinmeyi kapat.',
    verify: [["docker inspect -f '{{.HostConfig.ReadonlyRootfs}} {{json .HostConfig.CapDrop}} {{json .HostConfig.SecurityOpt}}' lab-thumb-1", 'false ["ALL"] ["no-new-privileges:true"]', 'true ["ALL"] ["no-new-privileges:true"]']],
  }),
  'security/docker-bench': compose('invoice', 'mem_limit: 256m\npids_limit: 64', {
    title: 'Denetimdeki bellek bulgusunu gider',
    intro: 'Denetim raporundaki invoice işçisine 256 MiB ve 64 süreç sınırı koy. Yeni konteynerde iki değeri de karşılaştır.',
    prepare: [['grep WARN report.log', '[WARN] 5.10 - Memory usage not limited for invoice']],
    verify: [["docker inspect -f '{{.HostConfig.Memory}} {{.HostConfig.PidsLimit}}' lab-invoice-1", '0 0', '268435456 64']],
  }),
  'security/docker-gateway': compose('backend', 'networks: [proxy, private]', {
    title: 'Proxy ile API arasında özel bağlantı kur',
    intro: 'Hazır proxy ve private ağlarına backend servisini ekle. Gateway dışında host portu yayımlama. DB yalnız private ağında kalacak.',
    verify: [['docker compose exec proxy getent hosts backend', null, '172.22.0.4 backend'],
      ["docker inspect -f '{{json .HostConfig.PortBindings}}' lab-backend-1", '{}', '{}']],
  }),
  'security/trivy': {
    title: 'Trivy için yayın kontrolü kur',
    intro: 'Yerel cart:2.4.3 arşivi ve tarayıcı hazır. HIGH ve CRITICAL bulgularında çıkış kodu 1 olsun. JSON raporunu gate.json dosyasına al. Düzeltilmiş test arşivini doğrula.',
    file: 'trivy.yaml', target: 'severity: [HIGH, CRITICAL]\nexit-code: 1\nformat: json\noutput: gate.json',
    check: "grep -Fx 'exit-code: 1' trivy.yaml", apply: ['trivy image --config trivy.yaml --input cart.tar'],
    verify: [["jq -r '.ArtifactName' gate.json", null, 'cart:2.4.3'], ["jq '[.Results[].Vulnerabilities[]?] | length' gate.json", null, '0']],
  },
} satisfies Record<string, Workshop>;
