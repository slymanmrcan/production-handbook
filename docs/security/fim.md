# Dosya Bütünlüğü Takibi (AIDE)

AIDE, sistemdeki kritik dosyaların başlangıç durumunu baz alır ve sonradan olan değişiklikleri raporlar. Bu bir prevention aracı değil, drift ve compromise tespit aracıdır.

## Kapsam

- `/etc` altındaki kritik konfigürasyonlar
- `systemd` unit dosyaları ve drop-in'ler
- `sshd_config`, `sudoers`, firewall config
- kabuk scriptleri, admin automation, authorized_keys
- boot ve security ile ilgili dosyalar

## Ne Zaman Kullanılır { #ne-zaman-kullanilir }

- yeni hardening baseline tamamlandığında
- incident sonrası dosya değişikliğini anlamak için
- büyük config rollout veya paket upgrade öncesi/sonrası
- rootkit veya yetkisiz değişim şüphelerinde

## Ne Değildir

- Canlı saldırıyı engellemez
- Davranış analizi yapmaz
- Log toplama aracı değildir

## Önkoşullar

- Sistem "temiz" iken ilk baseline alınmış olmalı
- Saat senkronu çalışmalı
- AIDE veritabanı off-host kopyaya alınmalı
- Değişen dizinler için gürültü politikası tanımlanmalı

## İlk Baseline

**Dene** terminali `/etc/hosts`, `/etc/ssh/sshd_config` ve `/etc/ssh/sshd_config.d/50-policy.conf` yollarında içerik, sahiplik ve izin değişimlerini karşılaştırır. Gerçek bir dosya sistemi taranmaz. İlk referansı kaydedip yedekleyin.

```bash
sudo apt update
sudo apt install -y aide
sudo aide --init
sudo cp /var/lib/aide/aide.db.new /var/lib/aide/aide.db
```

İlk init'ten sonra veritabanını güvenli yerde sakla:

```bash
sudo install -d -m 0750 /var/backups/aide
sudo cp /var/lib/aide/aide.db /var/backups/aide/aide.db.$(date +%F)
```

## Gürültü Kontrolü

Volatil dizinleri izlemek yerine genelde dışarıda bırakmak daha sağlıklıdır:

```text
!/proc/
!/sys/
!/dev/
!/run/
!/tmp/
!/var/cache/apt/archives/
!/var/lib/apt/lists/
```

Log dizinlerini izleyeceksen rotation-aware bir kural kullanıyor ol; aksi halde her rotasyon false positive üretir. Logları izlememek çoğu hostta daha doğru tercihtir.

## İşletim Akışı { #isletim-akisi }

Günlük kullanımda akış şudur:

1. `aide --check` ile drift var mı bak.
2. Değişim beklenen bir maintenance ise raporu incele.
3. Yetkili değişiklikse baseline'ı yenile.
4. Yeni veritabanını eski ile değiştir.

Önce fark olmadığını görün. Ardından **yalnız Dene içinde** `sudo nano /etc/hosts` ile dosyanın sonuna `# bakım denemesi` ekleyip kaydedin. Aşağıdaki kontrolü tekrarlayın. [AIDE çıkış kodu](https://manpages.debian.org/bookworm/aide/aide.1.en.html) bu tek değişiklik için `4` olmalı.

```bash
sudo aide --check
echo $?
```

Yetkili değişiklikten sonra `--update` yeni bir aday üretir ve farkları bildirir. Önce farkları inceleyin. Yalnız onaylı adayı etkinleştirip tekrar denetleyin.

```bash
sudo aide --update
sudo cp /var/lib/aide/aide.db.new /var/lib/aide/aide.db
sudo aide --check
```

## Rollback ve Break-Glass

- Yeni versiyonlar için eski veritabanını sakla.
- Saldırı şüphesi varsa mevcut veritabanına güvenme; off-host baseline ile yeniden kur.
- Beklenen config değişiklikleri için change window aç ve sonra baseline'ı yenile.

Eğer bir upgrade sonrasında çok fazla fark görürsen, önce farkın beklenen olup olmadığını doğrula; körlemesine `--update` çalıştırma.

## Otomasyon

Ubuntu/Debian paketleri çoğu zaman AIDE kontrolünü cron ile çalıştırır. Bunu hostta doğrula:

```bash
test -x /etc/cron.daily/aide
```

Gerekirse elle çalıştır:

```bash
sudo /etc/cron.daily/aide
```

## Verification Matrix

`sudo ausearch -k ssh_config -ts today -f /etc/ssh/sshd_config.d/50-policy.conf -i` çıktısında aynı olayın PATH ve SYSCALL kayıtlarını birlikte okuyun. Bir işlem için birden fazla PATH bulunabilir. İşlem yapan hesap ile zaman uyuşsa bile içerik farkı ve etkin SSH politikası onaylanmadan AIDE referansını güncellemeyin.

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| AIDE kurulu mu | `aide --version` | Sürüm bilgisi dönmeli |
| Baseline mevcut mu | `ls -l /var/lib/aide/aide.db` | DB dosyası görünmeli |
| Drift kontrolü çalışıyor mu | `sudo aide --check` | Beklenmeyen değişimler listelenmeli veya temiz çıkmalı |
| Update akışı çalışıyor mu | `sudo aide --update` | Yeni `aide.db.new` üretilmeli |
| Cron tetiği var mı | `test -x /etc/cron.daily/aide` | Çalıştırılabilir olmalı |

