# systemd servis ve zamanlayıcı şablonları

Konteyner kullanmayan bir API için uzun ömürlü servis, düzenli çalışan bir iş için `oneshot` servis ve zamanlayıcı seçin. Temel kurulum ve başlatma provasını [systemd rehberinde](../how-to/systemd-service.md) yapabilirsiniz.

## Temel yapı {#temel-yapi}

Aşağıdaki dosyayı `/etc/systemd/system/catalog.service` olarak kaydedin. `catalog` kabuksuz bir sistem hesabı olmalı. Program ve üst dizinler root'a ait olmalı. Örnek uygulama `--listen` seçeneğini destekliyor ve veriyi `/var/lib/catalog` altına yazıyor.

```ini
[Unit]
Description=Catalog API
After=network.target
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=exec
User=catalog
Group=catalog
WorkingDirectory=/opt/catalog
ExecStart=/opt/catalog/bin/catalog --listen 127.0.0.1:4200
Restart=on-failure
RestartSec=5s
TimeoutStopSec=30s
UMask=0077
StateDirectory=catalog
StateDirectoryMode=0700
RuntimeDirectory=catalog
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
CapabilityBoundingSet=
RestrictSUIDSGID=yes
MemoryMax=512M
TasksMax=128
CPUQuota=100%
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

### Unit bölümü {#unit-section}

[`After=`](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html) yalnız sıralamayı belirtir. `Wants=` bağımlılığı çağırır. `Requires=` daha sıkı bir ilişki kurar. Bir veritabanının bağlantı kabul ettiğini uygulama ayrıca denetlemeli. Dağıtık bağımlılıklar için sınırlı yeniden deneme ve zaman aşımı kullanın.

### Service bölümü {#service-section}

[`Type=exec`](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) çalıştırılabilir dosyanın başlatılmasını bekler. Hazır olma sinyali gönderen uygulamalarda `Type=notify` seçilebilir. `ExecStart` kabuk komutu değildir. Yönlendirme ve boru hattı gerekiyorsa sürümlenmiş, izinleri sınırlı ayrı betik kullanın.

[`ProtectSystem=strict`](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) altında yazılması gereken yerleri açıkça tanımlayın. `StateDirectory` kalıcı, `RuntimeDirectory` geçicidir. `PrivateTmp` diğer servislerle ortak `/tmp` beklentisini bozar. Sınırları gerçek iş yükünde ölçün. Gizli olmayan ayarlar için `EnvironmentFile` kullanın. Sırları süreç argümanlarına koymayın. Desteklenen sistemlerde `LoadCredential=db_password:/etc/catalog/db_password` ile verin. Kaynak dosya root'a ait ve `0600` olmalı. Uygulama `CREDENTIALS_DIRECTORY` içinden okumalı.

### Install bölümü ve doğrulama {#install-section}

`WantedBy` açılışta hangi hedefin servisi çağıracağını belirler. `enable` sonraki açılışları etkiler. `--now` servisi de başlatır. `daemon-reload` değişen birim dosyalarını okur. Çalışan sürecin başlatma seçeneklerini değiştirmek için yeniden başlatma gerekir.

```bash title="Program ve hizmet hesabı hazır olduğunda" frame="code"
set -Eeuo pipefail
sudo -u catalog test -x /opt/catalog/bin/catalog
sudo systemd-analyze verify /etc/systemd/system/catalog.service
sudo systemctl daemon-reload
sudo systemctl enable --now catalog.service
systemctl is-enabled catalog.service
systemctl is-active catalog.service
systemctl show catalog.service -p User -p Restart -p NRestarts
curl -fsS -o /dev/null http://127.0.0.1:4200/healthz
```

## Uygulama türüne göre uyarlayın {#gelismis-ornekler}

Aşağıdaki satırlardan birini ana şablondaki `ExecStart` yerine yazın. Gerçek yolları, hesapları ve dinleme ayarlarını uygulamanızla eşleştirin. Her alternatifte aynı izin, kaynak ve sağlık kontrollerini tekrarlayın.

| Uygulama | Çalıştırma örneği veya karar |
| --- | --- |
| Node.js | `ExecStart=/usr/bin/node /opt/catalog/server.js`. Uygulamanın `HOST=127.0.0.1` ve `PORT=4200` okuduğunu doğrulayın. |
| Django | `ExecStart=/opt/catalog/venv/bin/gunicorn --bind 127.0.0.1:4200 catalog.wsgi:application` |
| ASP.NET Core | `ExecStart=/usr/bin/dotnet /opt/catalog/Catalog.dll --urls http://127.0.0.1:4200` |
| Spring Boot | `ExecStart=/usr/bin/java -jar /opt/catalog/catalog.jar --server.address=127.0.0.1 --server.port=4200` |
| Go | Ana şablondaki gibi programın desteklediği yerel dinleme bayrağını kullanın. |
| PHP-FPM | Dağıtımın FPM biriminde özel havuz ve Unix socket kullanın. Kuyruk işçisi için ayrı servis tanımlayın. |
| Laravel işçisi | `ExecStart=/usr/bin/php /opt/catalog/artisan queue:work --timeout=60`. Durdurma süresi iş bitimine yeterli olmalı. |
| Celery işçisi | `ExecStart=/opt/catalog/venv/bin/celery -A catalog worker --concurrency=2`. HTTP kontrolü yerine deneme işinin sonucunu izleyin. |
| Statik SPA | [Derleme çıktısını Nginx ile sunun](../recipes/react.md). Başlangıçta paket indirmeyin. |

**Birden çok süreç** için `catalog@.service` içinde `--listen 127.0.0.1:%i` kullanabilirsiniz. Örneğin `catalog@4201.service` için `%i` değeri `4201` olur. Her örneğin yazılabilir dizinlerini ve kaynak bütçesini ayırın.

**Socket activation** yalnız dinleme tanıtıcısını systemd'den alabilen programlara uygundur. Eşleşen `catalog.socket` dosyasında `[Socket]` altında `ListenStream=127.0.0.1:4200` ve `[Install]` altında `WantedBy=sockets.target` kullanın. Uygulama aynı adresi ikinci kez açmamalı.

## Zamanlayıcı kurun

Gerçek sunucuda önce `/etc/systemd/system/inventory.service` oluşturun. `/opt/catalog/bin/inventory` işlemi tek sefer çalışmalı ve yeniden çalıştırıldığında yinelenen kayıt oluşturmamalı.

```ini
[Unit]
Description=Inventory snapshot

[Service]
Type=oneshot
User=catalog
Group=catalog
ExecStart=/opt/catalog/bin/inventory
StateDirectory=inventory
StateDirectoryMode=0700
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
CapabilityBoundingSet=
TimeoutStartSec=10min
```

Dene'de bu servis hazır. `inventory.timer` dosyasına aşağıdaki içeriği yazın.

```bash
sudo nano /etc/systemd/system/inventory.timer
```

```ini
[Timer]
OnCalendar=*-*-* 03:30:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
```

[`Persistent=true`](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html) zamanlayıcı etkisizken kaçırılmış takvim çalışmaları varsa etkinleştiğinde bir telafi çalışması başlatabilir. Dene dosyayı örnekle karşılaştırır ve etkinlik durumunu izler. Gerçek saat ilerletilmez, iş çalıştırılmaz.

```bash
sudo systemd-analyze verify /etc/systemd/system/inventory.timer
sudo systemctl daemon-reload
sudo systemctl enable --now inventory.timer
systemctl is-enabled inventory.timer
systemctl is-active inventory.timer
```

Gerçekte `systemctl list-timers inventory.timer` ile sonraki çalışmayı, `journalctl -u inventory.service -n 30 --no-pager` ile son işi ve uygulamanın ürettiği dosyayı kontrol edin.

```bash
sudo systemctl disable --now inventory.timer
systemctl is-active inventory.timer
echo $?
systemctl is-enabled inventory.timer
echo $?
```

Durdurulmuş zamanlayıcı için `inactive` ve `disabled` sorguları sıfırdan farklı döner. Devam eden bir iş ayrıca değerlendirilmelidir.

## Hata ayıklama ve geri alma {#troubleshooting}

| Belirti | İlk kontrol |
| --- | --- |
| `203/EXEC` | `ExecStart` yolu, çalıştırma izni, yorumlayıcı ve `noexec` bağlamaları |
| `217/USER` | `getent passwd catalog`, grup ve dosya sahipliği |
| `Read-only file system` | Uygulamanın yazma yolu ile `StateDirectory` uyumu |
| Başlatma sınırı | `journalctl -u catalog.service -n 50 --no-pager` içindeki ilk hata ve `NRestarts` |
| Ayar etkisiz | `systemctl cat catalog.service` ile ana dosya ve ek ayar sırası. Hassas çıktıyı paylaşmayın. |

Önceki birimi geri yükleyin. `sudo systemd-analyze verify /etc/systemd/system/catalog.service` başarılıysa `sudo systemctl daemon-reload` çalıştırın. Başlatma sınırına takıldıysanız nedeni giderdikten sonra `sudo systemctl reset-failed catalog.service` kullanın. `sudo systemctl restart catalog.service` ardından kullanıcısını, portu, HTTP durumunu ve yeniden başlama sayısını tekrar kontrol edin.
