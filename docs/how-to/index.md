# Temel sistem ve kurulum rehberleri

Ubuntu veya Debian sunucusunu hazırlarken önce erişimi, ardından ağ ve disk ayarlarını doğrulayın. Her makinede tüm adımları uygulamak gerekmez.

---

## 🎯 Bu Bölümde Neler Var?

### 🖥️ Temel Sistem

- **[Temel OS](base-os.md)** - İlk kurulum sonrası yapılması gerekenler
- **[Cloud-Init](cloud-init.md)** - İlk açılışı `user-data` ile otomatikleştirme
- **[Netplan & DNS](network-baseline.md)** - Statik IP adresi, ağ geçidi ve DNS ayarları
- **[Disk & LVM](storage-lvm.md)** - Disk bölümü, dosya sistemi, `fstab` ve birim büyütme
- **[Kullanıcı Yönetimi](user-management.md)** - Hesap açma, `sudo` yetkisi ve SSH anahtarı
- **[Shell Konfigürasyonu](shell-config.md)** - `.bashrc`, alias, PATH yönetimi
- **[Dosya İzinleri](file-permissions.md)** - chmod, chown, umask, ACL
- **[Paket Yönetimi](package-management.md)** - APT ile güncelleme, sürüm sabitleme ve servis denetimi
- **[Swap Bellek](swap.md)** - Swap alanı oluşturma ve optimizasyon

### 🏗️ Altyapı Servisleri

- **[Docker & Storage](docker.md)** - Docker kurulumu ve disk yönetimi
- **[Nginx](nginx.md)** - Web sunucusu kurulumu
- **[Reverse Proxy](reverse-proxy.md)** - Nginx ile reverse proxy yapılandırması
- **[TLS](tls.md)** - SSL/TLS sertifika yönetimi (Let's Encrypt)

### ⚙️ Otomasyon

- **[Systemd Servis](systemd-service.md)** - Systemd ile servis tanımlama
- **[Zamanlanmış Görevler (Cron)](cron.md)** - Cron, systemd timers, anacron, at

### 🔧 Bakım & İzleme

- **[Monitoring](monitoring.md)** - Sistem izleme araçları
- **[Monitoring Stack](monitoring-stack.md)** - Prometheus + Grafana kurulumu
- **[Merkezi Loglama](centralized-logging.md)** - Loki ve Grafana Alloy ile log toplama
- **[Logrotate](logrotate.md)** - Log dosyası rotasyonu
- **[Yedekleme (Backup)](backups.md)** - Yedekleme stratejileri
- **[DR Drill](disaster-recovery-drill.md)** - RPO/RTO, restore testi, tatbikat akışı
- **[Sistem Snapshot (Timeshift)](snapshots.md)** - Sistem anlık görüntüleri
- **[Sistem Klonlama (Tar)](system-clone.md)** - Sunucu klonlama

### 🌐 Ağ

- **[Ağ/Port Kontrolleri](port-checks.md)** - Dinleyici, güvenlik duvarı ve uygulama yanıtını ayırt etme

---

## 🚀 Hızlı Başlangıç

İlk açılıştan önce otomasyon kullanacaksanız [cloud-init](cloud-init.md) ayarlarını hazırlayın. Sunucu açıldıktan sonra **Dene** ile şu üç bilgiyi karşılaştırın.

```bash
hostnamectl
ip -br a
df -hT
```

Makine adını envanterle, ağ adresini sağlayıcı paneliyle, kök dosya sistemini ayrılan diskle karşılaştırın. Hedef farklıysa değişiklik yapmadan durun.

1. [Temel sistem](base-os.md) ile güncellemeleri ve saati kontrol edin.
2. [SSH](../security/ssh.md) ve [güvenlik duvarı](../security/firewall.md) kurallarını ikinci bir bağlantıyla doğrulayın.
3. [Kullanıcı yönetimi](user-management.md) ile kişisel yönetici hesabını sınayın.
4. Gerekliyse [ağ ayarlarını](network-baseline.md) değiştirin ve [veri diskini](storage-lvm.md) hazırlayın.
5. [Docker](docker.md), [Nginx](nginx.md) ve [TLS](tls.md) adımlarını seçtiğiniz mimariye göre uygulayın.
6. [Günlükleri](centralized-logging.md) izleyin, [yedek alın](backups.md) ve [geri yüklemeyi sınayın](disaster-recovery-drill.md).

Kurulum boyunca [güvenlik kontrollerini](../security/index.md) ilgili adımla birlikte uygulayın.

---

## 🔗 İlgili Bölümler

- **[Güvenlik](../security/index.md)** - Sunucunuzu koruma altına alın
- **[Şablonlar](../file-templates/postgres.md)** - Hazır konfigürasyon dosyaları
- **[Scriptler](../scripts/index.md)** - Otomasyon scriptleri
- **[Kontrol Listeleri](../checklists/server-first-setup.md)** - İlk kurulumun doğrulanması
