# TLS sertifikası ve yenileme provası

Üç ayrı durumu doğrulayın. Sertifika diskte geçerli mi? İstemciye doğru sertifika mı sunuluyor? Otomatik yenileme gerçekten çalışabilecek mi?

## 1. Gerçek kurulum öncesi

Alan adının `A` ve varsa `AAAA` kayıtlarının doğru giriş noktasını gösterdiğini doğrulayın. [HTTP-01](https://letsencrypt.org/docs/challenge-types/) doğrulaması dışarıdan 80 portuna ulaşır. Wildcard sertifika için DNS-01 gerekir. DNS değişikliği yetkisini yalnız gerekli kayıtlarla sınırlandırın.

Bu rehber APT ile kurulu Certbot içindir. Snap veya başka bir ACME istemcisi varsa ikinci bir kurulum eklemeyin. Dağıtımınıza uygun [Certbot kılavuzunu](https://certbot.eff.org/instructions) izleyin. Önce Nginx dosyalarını yedekleyin ve `server_name` değerini kontrol edin.

```bash
sudo nginx -t
```

Gerçek sunucuda APT yöntemini seçtiyseniz `sudo apt update` ve `sudo apt install certbot python3-certbot-nginx` ile kurun. İzinli alan adlarını ve DNS'i doğruladıktan sonra `sudo certbot --nginx --redirect -d example.com -d www.example.com` komutunu kendi adlarınızla çalıştırın. Yalnız yönettiğiniz adları ekleyin. Eklenti Nginx'i değiştirebilir. Yeni dosyaları karşılaştırın, sözdizimini ve yönlendirmeyi tekrar sınayın.

## 2. Yenileme önkoşullarını doğrulayın

**Dene** içinde APT paketi, `docs.example.com` sertifikası, DNS araçları ve HTTP-01 deneme dosyası hazırdır. Certbot zamanlayıcısı kapalı başlar. Alan adı, seri numarası, zaman ve DNS kayıtları örnektir.

```bash
sudo certbot certificates
systemctl status certbot.timer
systemctl list-timers certbot.timer
sudo certbot renew --cert-name docs.example.com --dry-run
```

Sanal oturum, önce CAA ve HTTP erişimini denetlemenizi ister. Bu sıralama alıştırmanın güvenlik kontrolüdür. Gerçek Certbot önceki terminal komutlarınızı denetlemez.

### CAA kayıtları { #caa-dns }

```bash
dig +short CAA docs.example.com
curl -fsS http://docs.example.com/.well-known/acme-challenge/probe
```

[CAA](https://letsencrypt.org/docs/caa/) kaydındaki `issue` yetkili sertifika otoritelerini belirtir. Wildcard için `issuewild` varsa o geçerlidir, yoksa `issue` değerlendirilir. Tek bir ad için boş yanıt, üst alanlarda kısıtlama olmadığını kanıtlamaz. CDN veya başka bir otorite kullanıyorsanız gerekli izinleri önceden doğrulayın.

Deneme dosyası gerçek sunucuda kendiliğinden oluşmaz. Kontrol ettiğiniz zararsız bir içerik hazırlayıp dış istemciden doğru yanıtı doğrulayın ve ardından kaldırın. Tüm giriş noktalarını sınayın.

## 3. Prova yapın ve zamanlayıcıyı açın

```bash
sudo certbot renew --cert-name docs.example.com --dry-run
sudo systemctl enable --now certbot.timer
systemctl status certbot.timer
systemctl list-timers certbot.timer
sudo certbot certificates
```

[`--dry-run`](https://manpages.debian.org/bookworm/certbot/certbot.1.en.html) test ortamında yenilemeyi dener, yeni üretim sertifikasını diske kaydetmez. Örnekte seri numarası aynı kalmalı ve zamanlayıcı `active (waiting)` olmalı. Üretimde deneme sırasında eklentiler geçici değişiklikler yapabilir. Dene CA'ya bağlanmaz ve gerçek sertifika üretmez.

İlk kurulumunuzu ve zamanlayıcının yönetildiği yeri belirlemeden zamanlama değiştirmeyin. Bir sonraki çalışmadan sonra `sudo journalctl -u certbot.service -n 50 --no-pager` ve `sudo tail -n 50 /var/log/letsencrypt/letsencrypt.log` ile sonucu inceleyin. Zamanlayıcının açık olması yenilemenin başarıyla tamamlandığını kanıtlamaz.

## 4. Diskteki ve sunulan sertifikayı karşılaştırın

Yalnız gerçek ortamda çalıştırın. `certbot certificates` içindeki gerçek yolu kullanın. `fullchain.pem` yaprak sertifikayı ve ara sertifikaları içerir. `privkey.pem` özel anahtardır, içeriğini yazdırmayın.

```bash title="Gerçek ortam · TLS zinciri ve alan adı" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
host=docs.example.com
sudo openssl x509 -in /etc/letsencrypt/live/docs.example.com/fullchain.pem -noout -issuer -serial -dates
openssl s_client -connect "$host:443" -servername "$host" -verify_hostname "$host" -verify_return_error </dev/null |
  openssl x509 -noout -issuer -serial -dates
curl -fsSI "https://$host/"
```

[OpenSSL doğrulama hatalarını](https://docs.openssl.org/3.0/man1/openssl-s_client/) göz ardı etmeyin. Doğrudan bu Nginx TLS sonlandırıyorsa veren kuruluş ve seri numarasını karşılaştırın. CDN veya yük dengeleyici TLS sonlandırıyorsa uç sertifikası farklı olabilir. Her katmanı kendi beklenen sertifikasıyla doğrulayın.

### Protokol denetimi { #testssl }

Yetkili test ortamında onaylı `testssl.sh` sürümünüzün desteklediği seçenekleri `testssl.sh --help` ile kontrol edin. Örneğin `testssl.sh --protocols https://docs.example.com` çıktısını TLS politikanızla karşılaştırın. Protokol, sertifika zinciri, HSTS ve tarayıcı uyumu ayrı kontrollerdir. [Nginx reçetesini](../recipes/nginx.md) inceleyin.

## 5. Hata ve geri dönüş

- DNS, CAA, 80 portu, yanlış sanal sunucu veya erişilemeyen challenge dosyası varsa önce nedeni giderin. Tekrarlanan üretim istekleriyle hız sınırını tüketmeyin.
- Hatalı Nginx değişikliğinde önceki geçerli sertifika ve yapılandırma yollarını geri yükleyin. `sudo nginx -t && sudo systemctl reload nginx` sonrasında dışarıdan tekrar doğrulayın.
- Yalnız **Dene** içinde zamanlayıcının başlangıç durumuna dönüşünü sınamak için `sudo systemctl disable --now certbot.timer` ve `systemctl is-active certbot.timer` kullanın. Üretimde çalışan yenileme yolunu kapatmayın.

[Yenileme hatası](../runbooks/tls-renewal.md) ve [süresi dolmuş sertifika](../runbooks/cert-expired.md) için ilgili müdahale adımlarına geçin.
