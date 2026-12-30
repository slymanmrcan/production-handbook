# Uygulama günlüklerini logrotate ile döndürme

Bu örnekte `app.service`, `/var/log/app/app.log` dosyasına yazar. Rotasyondan sonra eski kayıtlar `app.log.1` içinde kalmalı, yeni istekler `app.log` dosyasına gitmelidir. [Journal saklama süresini](centralized-logging.md) ve Docker’ın log sürücüsünü ayrı yönetin.

## Önce yazan servisi tanıyın

**Dene** içinde `app` kullanıcısı ve `adm` grubu hazır. Kural şimdilik iki arşiv saklıyor. `CanReload=yes` yalnızca bir yeniden yükleme işlemi tanımlandığını gösterir. Gerçekte bu işlemin dosyayı yeniden açtığını uygulamanın belgelerinden ve yeni kayıtla doğrulayın.

```bash
systemctl is-active app
systemctl show app.service -p CanReload --value
sudo cat /etc/logrotate.d/app
sudo ls -lh /var/log/app/
```

## Kuralı düzenleyin

```bash
sudo cp -n /etc/logrotate.d/app /root/app.rotate.before
sudo nano /etc/logrotate.d/app
```

`rotate 2` satırını `rotate 14` yapın. Aşağıdaki [logrotate kuralı](https://man7.org/linux/man-pages/man8/logrotate.8.html) günlük rotasyonda en fazla 14 arşiv tutar. Bir günde birden fazla zorunlu rotasyon yapılırsa bunlar 14 günden daha kısa bir dönemi kapsayabilir.

```conf
/var/log/app/app.log {
    daily
    rotate 14
    compress
    delaycompress
    create 0640 app adm
    postrotate
        systemctl reload app.service
    endscript
}
```

`create` yeni dosyayı `postrotate` öncesinde oluşturur. `delaycompress` son arşivin sıkıştırılmasını bir sonraki rotasyona erteler. Uygulama dosyayı yeniden açabiliyorsa `copytruncate` kullanmayın. Kopyalama ve kısaltma arasındaki kayıtlar kaybolabilir.

## Önce prova, sonra tek dosyada rotasyon

`-d` dosyaları ve durum kaydını değiştirmez. Dene başlangıç kuralını ve yukarıdaki örneği denetler. Gerçekte `sudo logrotate -d /etc/logrotate.conf` ile genel ayarları ve yinelenen kuralları da inceleyin. `systemctl list-timers logrotate.timer` ile çalıştırma takvimini, timer yoksa cron yapılandırmasını kontrol edin.

```bash
sudo logrotate -d /etc/logrotate.d/app
sudo ls -lh /var/log/app/
```

**Yalnız sanal oturumda veya ayrılmış test sunucusunda** tek kural için `-f` kullanın. Tüm sistem günlüklerini zorla döndürmeyin. Örnekte tek rotasyon yapılır.

```bash
sudo logrotate -f /etc/logrotate.d/app
sudo stat -c '%U %G %a %s %n' /var/log/app/app.log /var/log/app/app.log.1
```

Örnekte sağlık sorgusu uygulama günlüğüne bir satır yazar. İkinci ölçümde `app adm 640` korunmalı, yalnız yeni dosyanın boyutu artmalıdır.

```bash
curl -fsS http://127.0.0.1:4000/healthz
sudo stat -c '%U %G %a %s %n' /var/log/app/app.log /var/log/app/app.log.1
sudo tail -n 1 /var/log/app/app.log
```

Gerçek sunucuda `sudo grep -F '"/var/log/app/app.log"' /var/lib/logrotate/status` ile durum dosyasını kontrol edin. Uygulama yeni dosyaya yazmıyorsa güncel PID ve açık dosyaları inceleyin.

```bash title="Linux üzerinde açık dosya tanıtıcısını bulun" frame="code"
pid=$(systemctl show app.service -p MainPID --value) && test "$pid" -gt 0 &&
  sudo ls -l "/proc/$pid/fd/" | grep 'app.log'
```

## Geri dönüş

`postrotate` başarısız olduğunda dosya çoktan taşınmış olabilir. Arşivi silmeyin, üzerine yazmayın. Yeniden açma yöntemini ve izinleri düzeltin. `CanReload=no` ise uygulamanın desteklediği sinyali veya bakım penceresini kullanın. Nginx için dağıtımın mevcut kuralını inceleyin, ikinci bir kural eklemeyin.

Sanal provada önceki saklama sayısına dönün. Bu işlem mevcut dosyaları birleştirmez. Gerçek makinede eski kuralı yeniden `-d` ile sınayın.

```bash
sudo cp /root/app.rotate.before /etc/logrotate.d/app
sudo logrotate -d /etc/logrotate.d/app
sudo cat /etc/logrotate.d/app
sudo ls -lh /var/log/app/
```
