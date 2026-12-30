# Servis kesintisi

Önce arızalı düğümü yük dengeleyiciden çıkarın ve kalan kapasiteyi kontrol edin. Yeni sürüm sonrası `orders` servisi başlamıyor. **Dene** içinde birim dosyası eski çalıştırma yolunu kullanıyor. Onaylı sürüm `/opt/orders/current` altında.

## Durumu ve ilk hatayı okuyun

```bash
systemctl --failed
systemctl status orders --no-pager
echo $?
systemctl is-enabled orders
journalctl -u orders --since "30 min ago" --no-pager
systemctl list-dependencies orders --plain
```

Açılışta etkinleştirilmiş birim şu an çalışmayabilir. Bu örnekte durum komutu 3 döner. [203/EXEC](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) sürecin çalıştırılamadığını bildirir. Günlükteki eski yol ile birlikte yorumlayın.

```bash
systemctl cat orders
sudo ss -lntp | grep 4200
curl -fsS http://127.0.0.1:4200/readyz
echo $?
```

Dinleyici bulunmaz. Bağlantı kurulamadığı için `curl` 7 döner. Gerçekte `namei -l /opt/orders/current/start.sh` ile dizin geçişlerini, ardından servis hesabı, yorumlayıcı ve `noexec` bağlama seçeneğini kontrol edin. `root:app` sahipliğindeki `0640` betiği doğrudan çalıştırılamaz. İzin hatasını paketleme aşamasında düzeltin. Geniş izin vermeyin.

## Çalıştırma yolunu düzeltin

Sanal birimde ek dosya hazırdır. Yedeği ek ayar dizininin dışında tutun. Gerçekte mevcut bağımsız yönergeleri koruyun ve hedef dosyanın güvenilir sürüme ait olduğunu doğrulayın.

```bash
sudo cp -n /etc/systemd/system/orders.service.d/50-local.conf /etc/systemd/system/orders.before
sudo nano /etc/systemd/system/orders.service.d/50-local.conf
```

```ini
[Service]
ExecStart=
ExecStart=/opt/orders/current/start.sh
```

İlk `ExecStart=` eski komut listesini temizler. Her adımı kontrol edin. Dene yalnız bu örnek kesiti tanır.

```bash
sudo systemd-analyze verify orders.service
sudo systemctl daemon-reload
systemctl cat orders
sudo systemctl restart orders
```

## Trafiğe geri alma kararı

```bash
systemctl is-active orders
systemctl --failed
sudo ss -lntp | grep 4200
journalctl -u orders --since "30 min ago" --no-pager
curl -fsS http://127.0.0.1:4200/readyz
```

Birim aktif, dinleyici `127.0.0.1:4200` ve hazırlık yanıtı başarılı olmalı. Eski hata günlükte kalır. Yeni başlangıçtan sonra tekrarını arayın. Canlılık geçerken hazırlık 503 veriyorsa [veritabanı](db-down.md), kuyruk ve yetkileri inceleyin.

Tekrar çöküyorsa yeniden başlatma döngüsüne girmeyin. Düğümü dışarıda tutun. Önceki çalışan sürüm ile ona ait birim ayarını birlikte [geri alın](deploy-rollback.md). Sanal yedek hatalı yolu geri getireceği için tek başına kurtarma sağlamaz. Tekil bir deneme işi tamamlanınca trafiği kademeli açın. Zamanı, ilk hatayı ve sürüm kimliğini kaydedin.
