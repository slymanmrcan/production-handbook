# systemd ile uygulama servisi yönetme

Bir dosyayı kaydetmek, systemd'nin o dosyayı okuması, servisin açılışta etkin olması ve sürecin şu an çalışması farklı durumlardır. Önce her biri için ayrı bir kanıt toplayın.

## 1. Başlangıç durumunu okuyun

**Dene** içinde `app` adlı kısıtlı uygulama hesabı ve çalıştırılabilir `/opt/app/start.sh` hazırdır. Bu hesap dağıtım yetkisine sahip değildir. `app.service` kayıtlıdır ancak açılışta etkin değildir ve çalışmıyordur.

```bash
id app
sudo -u app test -x /opt/app/start.sh
cat /etc/systemd/system/app.service
systemctl is-enabled app
systemctl is-active app
systemctl show -p MainPID -p Restart -p NRestarts app
```

İlk durumda `disabled`, `inactive`, `MainPID=0` ve `Restart=no` beklenir. Gerçekte `systemctl cat app` ile ek ayar dosyalarını da kontrol edin. Dene yalnız aşağıdaki ana birimin başlangıç ve hedef hâlini tanır.

## 2. Birim dosyasını hazırlayın

```bash
sudo cp -n /etc/systemd/system/app.service /root/app.service.before
sudo cat /root/app.service.before
sudo nano /etc/systemd/system/app.service
```

Yedeğin güncel olduğundan emin olun. [Servis ayarları](https://manpages.debian.org/bookworm/systemd/systemd.service.5.en.html) içinde `Restart=no` satırını değiştirip bekleme süresi ile ayrıcalık kısıtını ekleyin.

```ini
[Unit]
Description=App Service

[Service]
User=app
Group=app
ExecStart=/opt/app/start.sh
Restart=on-failure
RestartSec=5s
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

- `ExecStart` çalıştırılacak programı seçer. Betik çalıştırılabilir olmalı ve geçerli bir yorumlayıcı belirtmelidir. Program ön planda çalışmalı.
- `Restart=on-failure` hata sonrası yeniden başlatmayı, `RestartSec` beklemeyi belirler. Yönetici tarafından durdurulan servisi bu kural tekrar başlatmaz. Gerçek serviste başlatma sıklığı sınırlarını da inceleyin.
- `NoNewPrivileges=true` programın çalıştırdığı süreçlerin yeni ayrıcalık kazanmasını engeller. Uygulamanın kendi kullanıcı yetkilerini ayrıca sınırlandırın.
- `WantedBy` etkinleştirme bağlantısının hedefini tanımlar.

## 3. Dosyayı denetleyin ve yükleyin

```bash
systemd-analyze verify /etc/systemd/system/app.service
systemctl show -p MainPID -p Restart -p NRestarts app
sudo systemctl daemon-reload
systemctl show -p MainPID -p Restart -p NRestarts app
```

Denetimden sonra eski politika, [`daemon-reload`](https://manpages.debian.org/bookworm/systemd/systemctl.1.en.html) sonrasında `Restart=on-failure` görünür. Süreç hâlâ başlamamıştır. Dene son kaydı doğrulamadan yüklemeyi durdurur. Gerçek systemd bu alıştırma sırasını zorunlu kılmaz.

## 4. Açılış ve anlık çalışma

```bash
sudo systemctl enable app
systemctl is-enabled app
systemctl is-active app
sudo systemctl start app
systemctl status app --no-pager
systemctl show -p MainPID -p Restart -p NRestarts app
sudo ss -lntp | grep 8080
curl -fsS http://127.0.0.1:8080/healthz
sudo journalctl -u app -n 20 --no-pager
```

`enable` sonrasında servis açılışa eklenir. `start` sonrasında süreç, dinleyici ve sağlık yanıtı görülmelidir. İki işlem için `sudo systemctl enable --now app` kullanılabilir. PID ve günlük zamanı örnektir. `NRestarts` otomatik yeniden başlatma sayacıdır.

### Hangi değişiklik hangi işlemi ister?

| Değişiklik | İşlem |
| --- | --- |
| Birim dosyası veya ek ayar | Dosyayı denetleyip `daemon-reload` yapın. Çalışan sürecin yeni kullanıcı veya ortamla başlaması gerekiyorsa bakımda yeniden başlatın. |
| Uygulamanın kendi ayarı | Uygulama destekliyorsa `reload` kullanın. Örnek birim `ExecReload` veya başka bir yükleme yöntemi tanımlamaz. |
| Uygulama ikili dosyası | Sürüm ve geri dönüşü doğruladıktan sonra `restart` uygulayın. |
| systemd yöneticisi | `daemon-reexec` yöneticiyi yeniden çalıştırır. Olağan birim düzenlemesinde gerekmez. |

```bash
sudo systemctl reload app
systemctl is-active app
sudo systemctl restart app
curl -fsS http://127.0.0.1:8080/healthz
```

Örnekte ilk komut başarısız olmalı. Gerçekte yeniden başlatma kesinti yaratabilir. Trafiği boşaltmadan veya planlı bakım penceresi olmadan denemeyin.

## 5. Gerçek servisi sıkılaştırın

`sudo systemctl edit app` ile oluşturulan ek dosyada yalnız gerekli yolları yazılabilir bırakın. Aşağıdaki kesiti uygulamanızın yazma gereksinimleriyle karşılaştırın. Gerçek ortamda `systemd-analyze verify app.service` ve `systemctl cat app` ile birleşik tanımı inceleyin.

```ini
[Service]
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
StateDirectory=app
EnvironmentFile=/etc/default/app
```

`/etc/default/app` için hassas olmayan örnek değerler aşağıdadır. Dosya zorunlu tanımlandıysa yokluğunda servis başlayamaz. Gizli bilgileri ayrı korumalı dosyalardan okuyun.

```ini
APP_PORT=8080
APP_LOG_LEVEL=info
```

`203/EXEC` veya `Permission denied` hatasında `namei -l /opt/app/start.sh` ile üst dizinleri ve yorumlayıcı yolunu kontrol edin. [Dosya izinlerini](file-permissions.md) servis hesabıyla doğrulayın. Geçerli bir sözdizimi çalışma izinlerini kanıtlamaz.

## 6. Geri dönüş

Aşağıdaki adımlar yalnız başlangıçta devre dışı olan sanal örneği geri alır. Gerçekte servisin önceki etkinlik ve çalışma durumunu kaydedin. Yalnız bu değişiklikte eklediğiniz dosyaları geri alın.

```bash
sudo systemctl disable --now app
sudo cp /root/app.service.before /etc/systemd/system/app.service
systemd-analyze verify /etc/systemd/system/app.service && sudo systemctl daemon-reload
systemctl is-enabled app
systemctl is-active app
systemctl show -p MainPID -p Restart -p NRestarts app
```

Başlangıçtaki `disabled`, `inactive` ve `Restart=no` değerlerini yeniden kontrol edin. Daha kapsamlı birim için [systemd şablonuna](../file-templates/systemd.md) bakın.
