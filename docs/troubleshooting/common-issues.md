# Yaygın sorunlar ve ilk kontroller

Belirtiyi gören istemciyi, zaman aralığını ve son değişikliği kaydedin. **Dene** içinde Nginx'in arkasındaki web uygulaması `4000`, kuyruk işçisinin sağlık uçları `4200` portundadır. İkisi de yalnız yerel adreste dinler.

## SSH bağlantısı kurulamıyor

Açık oturumu koruyun. Erişim tamamen kesildiyse sağlayıcı konsolundan [SSH erişimini kurtarma](../runbooks/ssh-lockout.md) akışını kullanın.

```bash
ip -br a
ip route
sudo ufw status verbose
sudo ss -lntp | grep sshd
journalctl -u ssh -b -n 20 --no-pager
sudo sshd -t
```

Kaynak IP'nin izinli olduğunu, gerçek SSH portunu ve sağlayıcı kurallarını karşılaştırın. Soket etkinleştirmede dinleyici `systemd` olabilir. `grep sshd` boşsa tam listeyi inceleyin. Sözdizimi testi başarılı olsa bile ikinci bir yetkili bağlantıyı sınamadan ilk oturumu kapatmayın.

## 502 veya yanıt vermeyen uygulama

```bash
systemctl --failed
systemctl status nginx --no-pager -l
sudo ss -lntup
curl -fsS http://127.0.0.1:4000/healthz
journalctl -u nginx -b -n 20 --no-pager
journalctl -u app -b -n 20 --no-pager
```

Yerel istek de başarısızsa uygulamanın adres ve portunu kontrol edin. Yerel yanıt sağlıklıysa Nginx'in upstream adresini, şemasını ve hata günlüğünü inceleyin. Bir konteynerin loopback adresi kendi ağ alanına aittir. [Servis kesintisi](../runbooks/service-down.md) akışında dışarıdan aynı kullanıcı yolunu sınayın.

## Servis çalışıyor ama iş almıyor

```bash
systemctl is-active worker
sudo ss -lntp | grep 4200
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4200/livez
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4200/readyz
journalctl -u worker -b -n 20 --no-pager
systemctl cat worker
```

Bu işçi canlılık için 200, hazırlık için 503 döndürür. Günlükte `old.internal` çözümlenemiyor. Örnek kuyruğun onaylı adresi `queue.internal`. Gerçekte hedefi servis envanterinden doğrulayın. Birim dosyalarında hassas değerleri paylaşmayın.

### Kuyruk hedefini düzeltin

Yalnız sanal oturumda mevcut ek ayar dosyasını yedekleyip değiştirin. Gerçek bir işçide devam eden işleri güvenle bitirmeden yeniden başlatmayın. Her adımın sonucunu denetleyin.

```bash
sudo cp -n /etc/systemd/system/worker.service.d/50-local.conf /etc/systemd/system/worker.before
sudo nano /etc/systemd/system/worker.service.d/50-local.conf
```

```ini
[Service]
Environment=QUEUE_HOST=queue.internal
```

```bash
sudo systemd-analyze verify worker.service
sudo systemctl daemon-reload
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4200/readyz
```

Dene yalnız iki örnek ayarı tanır. [systemd birim ayarını](../reference/commands/system.md) yeniden okuduğunda eski süreç hâlâ eski ortam değişkenini kullanır. Bu yüzden 503 sürer.

```bash
sudo systemctl restart worker
systemctl is-active worker
journalctl -u worker -b -n 20 --no-pager
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4200/livez
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4200/readyz
```

İki yanıt da 200 olmalı. Önceki hata kaydı günlükte kalır. Yeni başlangıçtan sonra tekrarlanıp tekrarlanmadığına bakın. Gerçek sistemde zararsız bir deneme işinin tamamlandığını ve kuyruk yaşının azaldığını doğrulayın.

### Geri dönüşü sınayın

Bu adım **yalnız Dene içinde** ilk arızayı tekrar üretir. Üretimde son çalıştığı bilinen ayarı kullanın.

```bash
sudo cp /etc/systemd/system/worker.before /etc/systemd/system/worker.service.d/50-local.conf
sudo systemd-analyze verify worker.service
sudo systemctl daemon-reload
sudo systemctl restart worker
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4200/readyz
journalctl -u worker -b -n 2 --no-pager
```

503 ve isim çözümleme hatası yeniden görülmeli. Sanal servisi hazır bırakmak için düzeltmeyi tekrar uygulayın.

## Diğer belirtiler

```bash
df -h
df -i
free -h
vmstat 1 3
resolvectl status
```

| Belirti | Ayırt edici kontrol | Müdahale |
| --- | --- | --- |
| Dosya oluşturulamıyor | İlgili bağlama noktasında alan ve inode kullanımı | [Disk](../runbooks/disk-full.md) ve [inode](../runbooks/inode-full.md) |
| Süreç kayboluyor | Olay dakikasındaki çekirdek kaydı ve bellek sınırı | [OOM](../runbooks/oom-kill.md) |
| İstekler geç başlıyor | Sistem çözümlemesi, DNS yanıtı, bağlantı ve ilk bayt süresi | [DNS](../runbooks/dns-issues.md) ve [ağ gecikmesi](../runbooks/network-latency.md) |
| Sertifika reddediliyor | Sunulan ad, zincir, UTC saati ve yenileme kaydı | [Yenileme](../runbooks/tls-renewal.md) ve [süresi dolan sertifika](../runbooks/cert-expired.md) |
| Veritabanına erişilemiyor | Uygulamanın ağından doğru servis adı, bağlantı bütçesi ve yetkili okuma sorgusu | [Veritabanı kesintisi](../runbooks/db-down.md) |

Müdahaleden sonra aynı istemciden tekrar ölçün. Etki sürüyorsa ilk hatayı, yapılan değişikliği ve son doğrulama sonucunu [olay kaydına](index.md) ekleyin.
