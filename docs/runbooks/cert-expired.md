# Süresi dolan sertifika veya eksik TLS zinciri

İstemci sertifikayı reddediyorsa önce UTC saatini, hedef adı, SNI değerini ve TLS sonlandırma noktasını belirleyin. Doğrulanmış sağlıklı uç varsa trafiği kontrollü olarak oraya alın. Sertifika doğrulamasını kapatmayın. Özel anahtarı hiçbir olay kaydına eklemeyin.

## Tarihi zincirden ayırın

**Dene** içinde tarih 12 Mayıs 2026'dır. `shop.example.com` için yenileme yapılmış. Amaç geçerli tarihlere sahip bir sertifikanın neden reddedildiğini bulmak. OpenSSL ve HTTP çıktıları eğitim için kısaltılmıştır.

```bash
date -u
curl -I https://shop.example.com
echo $?
openssl s_client -connect shop.example.com:443 -servername shop.example.com </dev/null 2>/dev/null | openssl x509 -noout -dates
```

`curl` 60 döner. Tarihler bu sanal saati kapsıyor. Gerçekte `notAfter` geçmişse [yenileme akışına](tls-renewal.md) geçin. Henüz geçerli değilse saat kaymasını ve yüklenen sürümü inceleyin. Alan adı uyuşmazlığında SAN listesini ve sanal sunucu seçimini kontrol edin.

```bash
openssl s_client -connect shop.example.com:443 -servername shop.example.com </dev/null 2>/dev/null | grep -E 's:|i:|Verify return code'
sudo grep -c 'BEGIN CERTIFICATE' /etc/letsencrypt/live/shop.example.com/cert.pem /etc/letsencrypt/live/shop.example.com/fullchain.pem
```

Örnekte ilk sorgu tek sertifika ve doğrulama kodu 21 gösteriyor. İki dosyadaki blok sayısı farklı. Sayı tek başına zinciri doğrulamaz. Boru hattı son komutun durumunu verir. Bu filtreler hata akışını gizler. Gerçek teşhiste tam hatayı güvenli biçimde saklayın.

## Doğru zinciri sunun

[Nginx sertifika zincirinde](https://nginx.org/en/docs/http/configuring_https_servers.html) önce sunucu sertifikası, sonra gerekli ara sertifikalar gelir. Örnekte anahtar doğru ve `fullchain.pem` hazır. Certbot bağlantılarını elle değiştirmeyin.

```bash
cat /etc/nginx/snippets/shop-tls.conf
sudo cp -n /etc/nginx/snippets/shop-tls.conf /etc/nginx/shop-tls.before
sudo nano /etc/nginx/snippets/shop-tls.conf
```

```nginx
ssl_certificate /etc/letsencrypt/live/shop.example.com/fullchain.pem;
ssl_certificate_key /etc/letsencrypt/live/shop.example.com/privkey.pem;
```

```bash
sudo nginx -t
curl -I https://shop.example.com
echo $?
```

Sözdizimi geçse de çalışan süreç henüz eski zinciri sunar. Hata devam eder. Yapılandırma testi başarısızsa durun.

```bash
sudo nginx -t && sudo systemctl reload nginx
openssl s_client -connect shop.example.com:443 -servername shop.example.com </dev/null 2>/dev/null | grep -E 's:|i:|Verify return code'
curl -I https://shop.example.com
```

Örnekte zincir doğrulama kodu 0, HTTPS yanıtı 200 olmalı. Gerçek hedefte güven zinciriyle birlikte adı da [OpenSSL ile doğrulayın](https://docs.openssl.org/3.0/man1/openssl-s_client/). `HOST` yetkili DNS adı olmalıdır.

```bash title="Gerçek istemcinin güven deposu ve hedefiyle" frame="code"
: "${HOST:?DNS adı gerekli}"
openssl s_client -connect "$HOST:443" -servername "$HOST" -verify_hostname "$HOST" -verify_return_error </dev/null
```

## Geri dönüş kararı

Diskteki sertifika ile her uçta sunulan sertifikanın SHA-256 parmak izini, SNI adını ve bitiş tarihini karşılaştırın. CDN ve origin farklı sertifikalar kullanabilir. Değişiklik başarısızsa yalnız süresi geçmemiş, adı ve anahtarı doğrulanmış önceki zincire dönün. Eğitimde ilk kesit eksik zincire işaret eder. Sağlıklı uç yoksa sağlayıcıyı ve [olay sorumlusunu](incident-response.md) çağırın. Yenileme kancasını ve dış izleme alarmını düzeltin.
