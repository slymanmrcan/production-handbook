# Hızlı teşhis için komutlar

Önce hatayı gören istemcinin yolunu belirleyin. **Dene** içinde `shop.example.com` isteği sırasıyla `proxy`, `api` ve `postgres` servislerinden geçer. Yalnız giriş katmanı dışarıya port yayımlar. Örnek durum kodları bu uygulamanın hazırlık sözleşmesine aittir.

## İlk görüntüyü alın

```bash
date -u
hostname
systemctl --failed
systemctl is-active docker
journalctl -u docker -b -n 20 --no-pager
docker compose ps -a
docker compose logs --tail 20 api
```

Motorun çalışması bütün konteynerlerin hazır olduğunu göstermez. Günlüğü olay saati ve sürümle eşleştirin. Komut satırlarından ve günlüklerden gizli verileri çıkarın.

```bash
sudo ss -lntup
ip route
resolvectl status
curl -sS -o /dev/null -w '%{http_code}\n' https://shop.example.com/readyz
echo $?
```

`-o /dev/null` gövdeyi atar. `-w` HTTP kodunu yazar. `echo $?` son programın çıkış kodunu verir. İlk ölçümde sırasıyla 200 ve 0 beklenir.

## HTTP hatasıyla bağlantı hatasını ayırın

:::caution[Yalnız Dene içinde]
Aşağıdaki kesinti provası veritabanını ve API'yi sırayla durdurur. Gerçek olayda yalnız okuma komutlarını kullanın.
:::

```bash
docker compose stop postgres
docker compose ps -a
curl -sS -o /dev/null -w '%{http_code}\n' https://shop.example.com/readyz
echo $?
curl -fsS https://shop.example.com/readyz
echo $?
```

İlk sorgu 503 yanıtını alır ve 0 ile çıkar. [curl -f](https://curl.se/docs/manpage.html#--fail) aynı 503 yanıtını hata sayar ve 22 döndürür. Ardından PostgreSQL'i başlatıp API'yi durdurun.

```bash
docker compose start postgres
curl -fsS https://shop.example.com/readyz
docker compose stop api
curl -sS -o /dev/null -w '%{http_code}\n' https://shop.example.com/readyz
docker compose ps -a
```

| Gözlem | Önce neyi sınamalı? |
| --- | --- |
| 503 | Bu örnekte API isteği aldı. [Veritabanı bağlantısını](../runbooks/db-down.md) denetleyin. |
| 502 | Proxy ayakta. [Upstream](../runbooks/service-down.md) adı, portu ve servis durumunu kontrol edin. |
| 000 ve sıfırdan farklı çıkış kodu | HTTP durum kodu alınamadı. `curl` hatasına göre [DNS, TCP veya TLS](network.md) katmanına geçin. |

Gerçek sistemde hata kodunun hangi katmanda üretildiğini erişim günlüğü ve istek kimliğiyle doğrulayın.

## Sanal kesintiyi sonlandırın

```bash
docker compose start api
docker compose ps -a
curl -fsS https://shop.example.com/readyz
curl -sS -o /dev/null -w '%{http_code}\n' https://shop.example.com/readyz
```

Üç servis çalışmalı, hazırlık yanıtı tekrar 200 olmalı. Gerçekte bağımlılığın hazır olması zaman alabilir. Kullanıcı işlemini ve [hata oranını](index.md) da tekrar ölçün.

## Kaynak ve günlük kontrolü

```bash
uptime
vmstat 1 3
free -h
df -h
df -i
docker stats --no-stream
journalctl --disk-usage
```

| Soru | Ayrıntılı inceleme |
| --- | --- |
| CPU veya bellek baskısı var mı? | [Süreçleri ve birkaç ölçüm aralığını](performance.md) karşılaştırın. Bir konteyner kendi sınırına ulaşabilir. |
| Dosya oluşturulamıyor mu? | [Blok, inode ve açık dosyaları](../reference/commands/disk.md) ayırın. |
| Bağlantılar birikiyor mu? | Gerçek sunucuda `ss -tan` ile hedefe göre `SYN-SENT`, `CLOSE-WAIT` ve `TIME-WAIT` sayılarını normal trafikle karşılaştırın. |
| Geçmiş hata var mı? | Gerçek sunucuda `sudo journalctl -p err -b --no-pager` ve ilgili birimin olay aralığındaki kayıtlarını inceleyin. |

`strace` ve paket kaydı hassas veri açığa çıkarabilir. Yetki, dar kapsam ve süre sınırı belirleyin. Teşhis için süreçleri zorla sonlandırmayın, ağ arayüzünü kapatmayın ve güvenlik duvarı kurallarını sıfırlamayın.
