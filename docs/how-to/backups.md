# Yedekleme Stratejisi ve Otomasyonu

"Yedek yoksa, veri yoktur."

## 1. 3-2-1 Kuralı

Basit ama hayat kurtarır:

- **3** kopya veriniz olsun (1 canlı, 2 yedek).
- **2** farklı medya kullanın (Sunucu diski + Harici Depolama).
- **1** kopya mutlaka "Off-site" (Sunucu dışında) olsun.

## 2. Otomatik Yedekleme Scripti

Aşağıdaki script, belirlediğiniz klasörleri ve MySQL/Postgres veritabanını sıkıştırıp tarihli olarak `/backups` dizinine atar.

Bu script **[Script Kütüphanesi > Veritabanı Yedekleme](../scripts/library/backup.md)** altında detaylandırılmıştır.

```bash
# Scripti çalıştırma örneği
/root/scripts/backup-db.sh
```

## 3. Zamanlama (Cron)

Scripti her gece 03:00'da çalıştırmak için:

```bash
crontab -e
```

Eklenecek satır:

```cron
0 3 * * * /bin/bash /root/scripts/backup-db.sh >> /var/log/backup.log 2>&1
```

## 4. Off-Site Transfer (Rclone)

Yedekleri sunucuda tutmak yetmez. `rclone` kullanarak S3, Google Drive veya Dropbox'a atın.

Rclone kurulumu ve detaylı kullanımı script dosyasının içinde açıklanmıştır (bkz: [backup-db.sh](../scripts/library/backup.md#kaynak-kod)).

## 5. Restore Testi ve DR Drill

`restic check --read-data-subset=5%` geçtiği halde seçili dump geri okunamıyorsa işlem günlüğünü ve snapshot kimliğini koruyun. Yalnız eklemeye yetkili kaynak sunucudan budama veya onarım yapmayın. Depo yöneticisine iletin. Ayrı ve boş bir hedefte bağımsız kopyayı geri yükleyip uygulama sorgusuyla doğrulayın.

Backup job'inin "success" dönmesi yeterli değildir. Duzenli olarak staging ortamina restore tatbikati yapin.

- RPO/RTO hedeflerini belirleyin
- Son backup dosyasinin bütünlüğünü test edin
- Geri donus süresini ölçün
- Sonucu yazili olarak kaydedin

Devam rehberi:

- [Disaster Recovery Drill (RPO / RTO / Restore Test)](disaster-recovery-drill.md)
- [Database Restore Script](../scripts/library/restore.md)

---

## 6. Ransomware Korumalı Append-Only Yedekleme (`restic`) { #restic-append-only }

Klasik bir yedek script'i uzak depolamaya tam silme/yazma yetkisiyle erişiyorsa, production sunucuyu ele geçiren bir saldırgan aynı kimlik bilgisiyle **tüm uzak yedekleri de silebilir**. Bunu engellemek için istemci tarafında şifreli ve **append-only (yalnızca eklenebilir)** `restic` mimarisi kullanılır.

### Çalışma Modeli

- **Sunucu (Backup Client):** Yalnızca yeni snapshot ekleyebilir (`restic backup`). Eski snapshot'ları silemez (`forget` / `prune` engellenir).
- **Depolama Hedefi:**
  - **Seçenek A (Restic REST Server):** Ayrı yedek sunucusunda `rest-server --append-only` bayrağıyla çalışır.
  - **Seçenek B (S3 + Object Lock):** Bucket üzerinde WORM Object Lock (örn. 14–30 gün retention) açılır; sunucudaki IAM anahtarına `s3:DeleteObject` yetkisi **verilmez** ([IAM Guardrails](../cloud/shared/iam-guardrails.md)).
- **Temizlik (`forget --prune`):** Yalnızca ayrı, yüksek yetkili yönetim ortamından veya S3 lifecycle politikasıyla yürütülür.

### Kurulum ve Secret Dosyaları (İzin 600)

```bash
sudo apt-get update
sudo apt-get install -y restic

sudo install -d -m 700 /etc/restic

# Güçlü repo şifresi üret (dosya izni 600 — güvenli yerde off-host kopyasını saklayın!)
sudo bash -c '
set -Eeuo pipefail
umask 077
openssl rand -base64 32 > /etc/restic/password
chmod 600 /etc/restic/password
'
```

:::caution[Repo Şifresini Kaybetmeyin]
`restic` tüm veriyi istemci tarafında AES-256 ile şifreler. `/etc/restic/password` dosyası kaybolursa uzak yedekler **geri çözülemez**. Şifreyi parola yöneticinizde veya off-host güvenli kasada saklayın; asla Git reposuna koymayın.
:::

### Repo Başlatma ve Yedek Alma

```bash
#!/usr/bin/env bash
# /usr/local/sbin/restic-backup.sh
set -Eeuo pipefail

umask 077
source /etc/restic/env
: "${RESTIC_REPOSITORY:?Yedek deposu tanımlanmalı}"
export RESTIC_REPOSITORY
export RESTIC_PASSWORD_FILE="/etc/restic/password"

# İlk kurulumda bir kez: restic init
restic backup /etc /var/backups/db \
  --exclude-caches \
  --tag prod-daily

# Kısmi bütünlük doğrulaması (tam indirme yapmadan)
check_dir=$(mktemp -d /var/log/restic-check.XXXXXXXX)
restic check --read-data-subset=5% 2>&1 | tee "$check_dir/check.log"
echo OK
```

:::note[Kimlik Bilgisi İzolasyonu]
`/etc/restic/env` yalnız root tarafından okunup yazılan, güvenilir bir dosya olmalı (600). `RESTIC_REPOSITORY` ve `RESTIC_PASSWORD_FILE` değişkenlerini burada dışa aktarın. [Gizli bilgileri](../security/secrets.md) ve logları erişime kapalı tutun. Bash `pipefail` sayesinde `tee` başarılı olsa bile `restic` hatası betiği durdurur. İzole bir test deposunda hata üreterek `OK` yazılmadığını doğrulayın. %5 örnekleme tam kontrolün veya geri yükleme denemesinin yerini tutmaz. Kayıtlara saklama süresi uygulayın.
:::

### Verification

```bash
# 1. Restic sürümü ve şifre dosyası izinleri (600 olmalı)
restic version
sudo stat -c '%U:%G %a %n' /etc/restic/password

# 2. Son snapshot'lar listeleniyor mu?
sudo bash -c 'set -Eeuo pipefail; source /etc/restic/env; restic snapshots --latest 5'

# 3. Repo bütünlüğü sağlam mı?
sudo bash -c 'set -Eeuo pipefail; source /etc/restic/env; restic check'

```

Silme yasağını üretim yedeklerine dokunmadan sınayın. Aynı izin politikasının uygulandığı izole bir deneme deposunda, yalnız bu test için oluşturulmuş bir snapshot üzerinde silme isteğinin reddedildiğini ve snapshot’ın hâlâ listelendiğini doğrulayın.

Beklenen sonuç:

- `/etc/restic/password` izinleri `root:root 600`
- `restic snapshots` güncel snapshot'ları, `restic check` `no errors were found` döner
- Deneme deposunda silme reddedilir. Depolama tarafındaki saklama politikasını ve sürüm geçmişini ayrıca doğrulayın.
