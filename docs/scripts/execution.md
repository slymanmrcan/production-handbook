# Betiği systemd ile çalıştırın ve zamanlayın

İlk denemeyi ön planda yapın. Tek seferlik işi `Type=oneshot` servisine, tekrarını zamanlayıcıya bağlayın. Sürekli çalışan süreç için [ayrı bir servis](../how-to/systemd-service.md) tanımlayın. systemd bulunmuyorsa [cron](../how-to/cron.md) ile çalışma dizinini, günlükleri, zaman aşımını ve çakışma kilidini ayrıca planlayın.

## 1. Birimi yüklemeden önce sınayın

**Dene** içinde `reports` hesabı ve kurulu bir rapor betiği varsayılır. Örnek, birim dosyasını ve denetim sırasını izler. Gerçek systemd işlemi veya gerçek rapor üretmez. Editörde aşağıdaki tam dosyayı kaydedin.

```bash
sudo nano /etc/systemd/system/report-run.service
```

```ini title="/etc/systemd/system/report-run.service"
[Service]
Type=oneshot
User=reports
StateDirectory=reports
WorkingDirectory=/var/lib/reports
UMask=0077
ExecStart=/usr/local/bin/report.sh
NoNewPrivileges=true
```

```bash
sudo systemd-analyze verify /etc/systemd/system/report-run.service
sudo systemctl daemon-reload
sudo systemctl start report-run.service
echo $?
```

Sanal doğrulama yalnız bu örneği tanır. Dosyayı değiştirdiğinizde adımları baştan uygulayın. Gerçek sistemde `daemon-reload` birim tanımlarını yeniden okur. İşin kendisini `start` tetikler. [StateDirectory](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) ile rapor hesabına ayrılmış dizini kullanın. [Rapor betiğinin](index.md) göreli çıktısı bu örnekte `/var/lib/reports/report.txt` olur.

```bash
systemctl is-active report-run.service
echo $?
systemctl --failed
```

[Oneshot servis](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) `RemainAfterExit` olmadan başarılı çalıştıktan sonra `inactive` durumuna döner. Örnekte `is-active` için `3` görülür. Önceki `start` komutunun durumunu ayrı okuyun. Gerçekte `systemctl show report-run.service -p Result -p ExecMainStatus` ile son sonucu, günlük ve rapor zamanıyla karşılaştırın.

## 2. Yedek işini hazırlayın

Gerçek örnek [PostgreSQL yedekleme betiğini](library/backup.md) ve onun root sahipliğindeki dizinini kullanır. Rapor örneğinden bağımsızdır. Docker soketi ve arşiv dizinine erişim gerektiğinden bu işe yönetici yetkisi verilmiştir. `ExecStart` yoluna ve üst dizinlere yalnız root yazabilmelidir.

```ini title="/etc/systemd/system/backup.service"
[Unit]
Description=PostgreSQL database backup
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
User=root
Group=root
ExecStart=/usr/local/bin/backup-db.sh
TimeoutStartSec=30min
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
```

```ini title="/etc/systemd/system/backup.timer"
[Unit]
Description=Daily PostgreSQL backup

[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true
RandomizedDelaySec=300
AccuracySec=1m

[Install]
WantedBy=timers.target
```

Takvim makinenin yerel saatini kullanır. [Persistent](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html) kapalıyken kaçırılmış en az bir zaman varsa yeniden etkinleştirmede işi tetikleyebilir. Her kaçırılan çalışmayı tek tek tekrarlamaz. Rastgele gecikmeyi ve zaman aşımını yedek boyutuna göre ayarlayın.

## 3. Önce elle çalıştırın

İki dosyayı başlıklarındaki konuma kurduktan sonra test sunucusunda çalışın. Başlatma başarısızsa hata günlüğünü ayrıca okuyun.

```bash title="Gerçek systemd sunucusunda ön kontrol" frame="code"
set -Eeuo pipefail
sudo systemd-analyze verify /etc/systemd/system/backup.service /etc/systemd/system/backup.timer
sudo systemctl daemon-reload
sudo systemctl start backup.service
systemctl show backup.service -p Result -p ExecMainStatus
sudo journalctl -u backup.service -n 50 --no-pager
```

Yeni arşivin zamanını, özetini ve ayrı kümede geri yüklenebildiğini sınayın. Bu servis yalnız yerel kopya üretir. [Uzak yedekleme](../how-to/backups.md) için aynı işi iki kez zamanlamayın.

## 4. Zamanlayıcı ve geri dönüş

Yalnız elle çalışma geçerse `sudo systemctl enable --now backup.timer` ile zamanlayıcıyı açın. `systemctl list-timers --all backup.timer` ile önceki ve sonraki tetiklemeleri okuyun. Yeni çalışmadan sonra servis sonucunu ve yedek yaşını tekrar denetleyin.

Başarısızlıkta `sudo systemctl disable --now backup.timer` yeni tetiklemeleri keser. Çalışmakta olan servisin durumunu ayrıca inceleyin. Kilit çakışmasını veya zaman aşımını çözmeden yeniden denemeyin. Önceki birim ve betiği geri alın, doğrulama ve elle çalıştırmayı tekrarlayın. Günlük saklama süresini ve başarısız iş alarmını test edin.
