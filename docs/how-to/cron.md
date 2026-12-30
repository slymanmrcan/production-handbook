# Cron ve zamanlanmış görevler

Bir görev satırı üç ayrı soruyu gündeme getirir. Doğru kullanıcıyla mı çalışacak? Zamanı gelince tetiklendi mi? Beklenen işi tamamladı mı? Bu örnekte her gece 03.00 UTC’de çalışan bir yedekleme göreviyle üçünü ayrı sınayacaksınız.

## 1. Zaman ve kullanıcıyı belirleyin

**Dene** içinde UTC kullanan sanal saat 02.59’da başlar. Yalnız bu örnekte yedekleme betiğinin root erişimine ihtiyacı vardır. Gerçek bir iş için gereken en düşük yetkiyi kullanın. Zamanlayıcıyı aynı iş için iki yerde etkinleştirmeyin.

```bash
date -u
systemctl is-active cron
crontab -l
sudo cat /etc/cron.d/app-backup
sudo stat -c '%U:%G %a' /root/scripts/backup-db.sh
```

`crontab -l` açık kullanıcının tablosunu okur. Örnekte `ops` için tablo bulunmaması normaldir. `/etc/cron.d` ayrı okunur. Gerçek sunucuda `date -u` yalnız UTC saatini gösterir. `timedatectl` ile sistemin planlama saat dilimini de doğrulayın.

## 2. Beş alanı okuyun

| Sıra | Alan | Aralık |
| --- | --- | --- |
| 1 | Dakika | 0–59 |
| 2 | Saat | 0–23 |
| 3 | Ayın günü | 1–31 |
| 4 | Ay | 1–12 |
| 5 | Haftanın günü | 0–7, pazar 0 veya 7 |

`*` tüm değerleri, `1-5` bir aralığı, `1,3,5` listeyi, `*/15` ilgili alan içinde 15’lik adımları seçer. [Debian cron](https://manpages.debian.org/bookworm/cron/crontab.5.en.html) için ayın günü ve haftanın günü birlikte kısıtlandığında herhangi birinin eşleşmesi yeterli olabilir. `0 3 1 * 1` ayın ilk pazartesisinden daha sık çalışır.

`crontab -e` ile düzenlenen kişisel tabloda zaman alanlarından sonra doğrudan komut gelir. `/etc/crontab` ve [`/etc/cron.d`](https://manpages.debian.org/bookworm/cron/cron.8.en.html) dosyalarında araya kullanıcı adı girer. Aşağıdaki satırlar aynı kişisel işin farklı zamanlama örnekleridir.

```text
30 3 * * * /home/ops/bin/report
*/15 9-17 * * 1-5 /home/ops/bin/report
0 4 1 * * /home/ops/bin/report
```

## 3. Sistem görevini ekleyin

```bash
sudo cp -n /etc/cron.d/app-backup /root/app-backup.before
sudo cat /root/app-backup.before
sudo nano /etc/cron.d/app-backup
```

Yedeğin güncel olduğunu doğrulayın. Editörde aşağıdaki tek görev satırını ekleyin. En sonda Enter’a basın. Dene yalnızca bu iş tanımını ve zamanını destekler.

```text
0 3 * * * root /bin/bash /root/scripts/backup-db.sh >> /var/log/backup.log 2>&1
```

```bash
sudo stat -c '%U:%G %a' /etc/cron.d/app-backup
sudo cat /etc/cron.d/app-backup
sleep 120
date -u
sudo journalctl -u cron -n 1 --no-pager
sudo tail -n 2 /var/log/backup.log
```

Dosya root’a ait olmalı, grup ve diğer kullanıcılar yazamamalıdır. Dene içinde `sleep 120` iki dakika bekletmeden bir sonraki 03.00 geçişini canlandırır. Gerçek terminalde bu komut yalnız bekler. Örnekte görev sahibi veya son satır hatalıysa simülatör denemeyi durdurur. Gerçekte hatayı cron günlüklerinde araştırın.

### Tetikleme ile başarıyı ayırın

Günlükteki `CMD` satırı görevin başlatıldığını gösterir. Betiğin kendi kaydında başlangıç ve bitişi karşılaştırın. Dene gerçek yedek oluşturmaz. Gerçekte son dosyanın zamanını, bütünlüğünü ve [geri yükleme provasını](disaster-recovery-drill.md) doğrulayın. Dağıtıma göre cron kayıtları sistem günlüğünde de bulunabilir.

## 4. Sık görülen hatalar ve geri dönüş

- Mutlak yollar kullanın. Etkileşimli kabuk alias’larına ve kullanıcı `PATH` değerine güvenmeyin. Varsayılan yorumlayıcı `/bin/sh` olabilir.
- Komut alanında kaçışsız `%` özel anlam taşır. Tarih biçimlendirmesini betiğe alın. `>>` ekler, `>` önceki içeriği keser. `2>&1` sırasına dikkat edin. Günlük için [boyut ve saklama sınırı](logrotate.md) tanımlayın.
- Aynı iş üst üste binebiliyorsa kilit kullanın. Örneğin `flock -n` kilidi alamazsa işi atlar. Bu sonucu izleyin ve gerekiyorsa yeniden planlayın.
- Dosya adı için harf, rakam, alt çizgi ve kısa çizgi kullanın. Yedeği `/etc/cron.d` dışında saklayın. Kullanıcının tüm tablosunu silmeyin.

Yalnız bu görevin önceki dosyasına dönün. Dene içinde yeni tetikleme denemesi görev bulamamalı. Önceki günlüğün varlığı yeni çalıştırma kanıtı sayılmaz.

```bash
sudo cp /root/app-backup.before /etc/cron.d/app-backup
sudo cat /etc/cron.d/app-backup
sleep 120
sudo journalctl -u cron -n 1 --no-pager
```

## 5. Alternatif zamanlayıcılar

| Gereksinim | Araç | Gerçek ortamda doğrulama |
| --- | --- | --- |
| Düzenli ve basit işler | cron | Kullanıcı tablosu veya `/etc/cron.d` ve iş günlüğü |
| Servis bağımlılığı ve kaçırılan takvim çalışması | systemd timer | `systemctl list-timers --all` ve ilgili servis günlüğü |
| Her zaman açık olmayan makinede günlük veya haftalık işler | anacron | `cat /etc/anacrontab` ile gün aralığı, gecikme ve komut |
| Tek seferlik görev | at | `atq` ile sırayı, `at -c NUMARA` ile içeriği özel oturumda inceleyin. İptal için yalnız doğruladığınız numarayı `atrm NUMARA` ile kaldırın. |

### systemd timer örneği

Cron görevini devreden çıkardıktan sonra aynı amaçla bir [tek seferlik servis](systemd-service.md) ve zamanlayıcı kullanabilirsiniz. Aşağıdaki iki dosya ayrı kaydedilir.

```ini title="/etc/systemd/system/app-backup.service"
[Unit]
Description=Uygulama yedeği

[Service]
Type=oneshot
ExecStart=/bin/bash /root/scripts/backup-db.sh
NoNewPrivileges=true
```

```ini title="/etc/systemd/system/app-backup.timer"
[Unit]
Description=Günlük yedek zamanı

[Timer]
OnCalendar=*-*-* 03:00:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
```

[`Persistent=true`](https://manpages.debian.org/bookworm/systemd/systemd.timer.5.en.html) takvimde kaçırılmış bir veya daha fazla zaman varsa etkinleştirmede bir telafi çalışması başlatabilir. Gerçekte önce `systemd-analyze calendar '*-*-* 03:00:00 UTC'` ve `sudo systemd-analyze verify /etc/systemd/system/app-backup.{service,timer}` ile doğrulayın. Bash’te ikinci komut iki dosya adına genişler.

`sudo systemctl daemon-reload` sonrasında `sudo systemctl enable --now app-backup.timer` ile etkinleştirin. `systemctl list-timers app-backup.timer` ve `journalctl -u app-backup.service --no-pager` ile zamanı ve sonucu inceleyin. Geri dönerken `sudo systemctl disable --now app-backup.timer` sonrasında çalışan işi kontrol edin. Önceki takvimi ancak çakışma olmadığı zaman geri yükleyin.
