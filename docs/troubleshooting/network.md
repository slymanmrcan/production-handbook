# Ağ analizi

Tek bir sunucuda sipariş servisine bağlantı kurulamıyor. Diğer istemciler aynı adı kullanarak erişebiliyor. **Dene** içindeki `orders.example.com` ve `192.0.2.0/24` adresleri eğitim içindir. Simülasyon ağ isteği göndermez. Gerçek olayda yalnız yetkili olduğunuz hedefi ve kurumunuzun DNS sunucusunu kullanın.

## Arayüz, rota ve filtreler

```bash
ip -br a
ip route
sudo ss -lntup
sudo ufw status verbose
resolvectl status
```

Hangi arayüz ve ağ geçidi kullanılıyor? Yerel dinleyiciler arasındaki `443` gelen trafiğe aittir. Giden isteği ayrıca sınayın. UFW, sağlayıcı kuralları, [Docker port eşlemeleri](../security/docker-gateway.md) ve dönüş yolu ayrı kontroller gerektirir.

```bash
getent hosts orders.example.com
curl --noproxy '*' -fsS -o /dev/null https://orders.example.com/healthz
echo $?
```

Örnekte sistem `192.0.2.15` adresini buluyor, fakat o adresteki eski servis kapalı. `curl` bağlantı kuramadığında 7 döner. `--noproxy '*'` doğrudan bağlantı içindir. Zorunlu kurumsal proxy bulunan ortamlarda onaylı istemci yolunu koruyun.

## Sistem çözümlemesini DNS sunucusuyla karşılaştırın

`getent` sistemin isim çözümleme sırasını izler. [systemd-resolved](https://www.freedesktop.org/software/systemd/man/latest/systemd-resolved.service.html) da `/etc/hosts` dosyasını okuyabilir. Bu nedenle aynı yerel çözümleyiciye sorulan iki sorgu aynı eski adresi verebilir.

Sanal makinede `dig` için `dnsutils` kurun. Gerçekte araç hazırsa kurulumu atlayın. Üretim makinesinde paket değiştirmeden önce onaylı teşhis ortamını tercih edin.

```bash
sudo apt-get install dnsutils
dig @10.0.1.1 +short orders.example.com A
cat /etc/hosts
```

Örnekte ağın DNS sunucusu `192.0.2.45` yanıtını veriyor. `/etc/hosts` içinde eski adres var. Birden fazla geçerli adres, IPv6, bölgeye göre değişen DNS ve farklı ağ görünümleri de sonuçları değiştirebilir. Adresi servis envanterinden doğrulayın.

[dig](https://bind9.readthedocs.io/en/latest/manpages.html) kısa çıktı vermiyorsa `+short` olmadan durum alanını inceleyin. `NXDOMAIN`, `SERVFAIL` ve boş yanıtın nedenleri farklıdır. `+trace` kökten başlayarak yetki zincirini izler. Doğrudan DNS çıkışı kısıtlıysa yerel çözümleyici çalışırken bu izleme başarısız olabilir.

## Aynı adla doğrulanmış IP'yi sınayın

```bash
curl --noproxy '*' -fsS -o /dev/null --resolve orders.example.com:443:192.0.2.45 https://orders.example.com/healthz
echo $?
```

[curl --resolve](https://curl.se/docs/manpage.html#--resolve) yalnız bu çağrıdaki ad ve port için adres seçer. URL'deki ad TLS sunucu adı ve sertifika denetimi için korunur. Bu provada komut sessizce 0 döner. Gerçekte `-f` yönlendirmeleri de başarılı sayabilir. Beklenen durum kodunu ve gövdeyi ayrıca kontrol edin. Sertifika denetimini kapatmayın.

## Yerel kaydı düzeltin

Yalnız sanal oturumda aşağıdaki yedeği alın. Hedef yedek zaten varsa `cp -n` onu yenilemez. İçeriğini kontrol edin.

```bash
sudo cp -n /etc/hosts /etc/hosts.before
cat /etc/hosts.before
sudo nano /etc/hosts
```

Sanal dosyadan yalnız eski `orders.example.com` satırını çıkarın. Gerçek sunucuda diğer kayıtları koruyun. Dosyayı dağıtım aracı yönetiyorsa kaynağı da düzeltin.

```text
127.0.0.1 localhost
127.0.1.1 web-01
```

```bash
getent hosts orders.example.com
dig @10.0.1.1 +short orders.example.com A
curl --noproxy '*' -fsS -o /dev/null https://orders.example.com/healthz
echo $?
```

İki sorguda da `192.0.2.45` beklenir. Bu kez adres zorlamadan bağlantı kurulmalı. Uygulamanın kendi DNS önbelleğini ve gerçek istemciden erişimi ayrıca denetleyin.

### Geri dönüşü sınayın

**Yalnız Dene içinde** ilk arızayı geri getirin. Gerçekte arada başka değişiklik yapıldıysa dosyanın tamamını geri yüklemeyin.

```bash
sudo cp /etc/hosts.before /etc/hosts
getent hosts orders.example.com
curl --noproxy '*' -fsS -o /dev/null https://orders.example.com/healthz
echo $?
```

Eski adres ve 7 kodu geri gelmeli. Düzeltmeyi tekrar uygulayarak provayı bitirebilirsiniz. Yönetim erişimi riskteyse [SSH kurtarma planını](../runbooks/ssh-lockout.md) izleyin. Ağ arayüzünü kapatmayın ve güvenlik duvarını sıfırlamayın.

## Gerçek istemcide gecikme ve TLS

Bu ölçümler gerçek saat, ağ yolu ve sertifika gerektirir. `HOST` değerini izinli DNS adı olarak tanımlayın. URL yolunun ilgili serviste geçerli olduğunu kontrol edin.

```bash title="Yetkili istemcide tek HTTPS isteği" frame="code"
: "${HOST:?İzinli DNS adını belirtin}"
curl -sS --connect-timeout 3 --max-time 10 -o /dev/null \
  -w 'http=%{http_code} dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} first=%{time_starttransfer} total=%{time_total}\n' \
  "https://$HOST/healthz"
```

[curl zamanları](https://curl.se/docs/manpage.html#--write-out) çağrının başından itibaren saniye cinsindendir. Doğrudan yeni bir HTTPS bağlantısında TCP için `time_connect − time_namelookup`, TLS için `time_appconnect − time_connect` farkını inceleyin. İlk bayta kadar geçen süreye sunucunun isteği işlemesi de dahildir. Proxy, bağlantı paylaşımı veya başarısız aşamalar yorumu değiştirir.

| Bulgu | Doğrulama |
| --- | --- |
| Sertifika hatası | [OpenSSL](https://docs.openssl.org/3.0/man1/openssl-s_client/) ile doğrudan izinli hedefte `openssl s_client -connect "$HOST:443" -servername "$HOST" -verify_hostname "$HOST" -verify_return_error </dev/null` çalıştırın. [TLS yenilemeyi](../runbooks/tls-renewal.md) inceleyin. |
| Rota veya kayıp şüphesi | Gerçek hedef IP'siyle `ip route get` kullanın. İzin varsa `mtr -rw -c 10 "$HOST"` sonucunu uçtan uca gecikmeyle karşılaştırın. Yalnız ara düğümdeki yanıtsızlık, son hedefe paket kaybını kanıtlamaz. |
| Bağlantı sıfırlanıyor | Yetkili incelemede doğru arayüzü ve IP'yi seçin. [tcpdump](https://man7.org/linux/man-pages/man8/tcpdump.8.html) için örnek sınır `sudo timeout 10 tcpdump -i ens3 -nn -c 20 'host 192.0.2.45 and tcp port 443'`. Hassas trafik verisini paylaşmayın. |

Bulgulara göre [DNS](../runbooks/dns-issues.md), [ağ gecikmesi](../runbooks/network-latency.md) veya [yük dengeleyici sağlık kontrolü](../runbooks/lb-healthcheck.md) akışına geçin.
