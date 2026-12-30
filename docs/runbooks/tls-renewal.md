# TLS yenilemesi başarısız

Önce istemcinin gördüğü sertifikanın bitiş tarihini ve TLS'in nerede sonlandığını doğrulayın. Kalan süre, bir sonraki deneme ve müdahale süresini karşılamıyorsa sertifika sahibini hemen çağırın. İstemciler doğrulama hatası alıyorsa [sertifika kesintisine](cert-expired.md) geçin.

## Yenileme katmanını bulun

| Kontrol | Karar |
| --- | --- |
| TLS nerede sonlanıyor? | CDN, yük dengeleyici ve origin sertifikalarını ayrı kontrol edin. Yalnız sorumlu katmanda işlem yapın. |
| Hangi istemci ve yöntem? | Certbot envanteri, kullanılan kurulum, webroot ya da DNS eklentisi ve yenileme kancasını belirleyin. |
| Zamanlama çalışmış mı? | Gerçek ortamda `systemctl list-timers --all` ve doğru birimin günlüğüne bakın. Snap, paket ve cron kurulumları farklı olabilir. |
| Adresler doğru mu? | A ve AAAA yanıtlarını, tüm arka uçları, güvenlik gruplarını ve dış erişimi kontrol edin. |

**Dene** içinde Nginx HTTP trafiğini karşılıyor. `docs.example.com` için doğrulama dosyası hazır. [HTTP-01](https://letsencrypt.org/docs/challenge-types/) denetimi 80 numaralı porttan başlar.

```bash
date -u
systemctl is-active nginx
sudo ss -lntp | grep 80
cat /var/www/acme/.well-known/acme-challenge/probe
curl -fsS http://docs.example.com/.well-known/acme-challenge/probe
echo $?
```

Dosya mevcut, ancak yanlış kök dizin nedeniyle HTTP 404 ve çıkış kodu 22 görülür. İçerideki dosya varlığı dış erişimi kanıtlamaz. Gerçekte yetkili bir dış istemciden de sınayın.

## Yalnız doğrulama yolunu düzeltin

Kesit sanal HTTP `server` bloğuna dahil edilir. Diğer rotaları ve HTTPS yönlendirmesini koruyun. Sunucu düzeyindeki koşulsuz yönlendirme konum seçilmeden çalışıyorsa asıl yapılandırmayı inceleyin.

```bash
cat /etc/nginx/snippets/acme.conf
sudo cp -n /etc/nginx/snippets/acme.conf /etc/nginx/acme.before
sudo nano /etc/nginx/snippets/acme.conf
```

```nginx
location ^~ /.well-known/acme-challenge/ {
  root /var/www/acme;
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
systemctl is-active nginx
curl -fsS http://docs.example.com/.well-known/acme-challenge/probe
```

Örnekte `web-01-probe` beklenir. Bu dosya gerçek ACME doğrulaması yerine geçmez. Test başarısızsa yeniden yüklemeyin. Başka yollar bozulursa `acme.before` kopyasını geri yükleyip aynı test ve yükleme adımlarını yineleyin.

## Gerçek yenileme ve doğrulama

Aşağıdaki komutlar gerçek Certbot hesabı, doğru sertifika adı ve CA erişimi gerektirir. [Certbot deneme yenilemesi](https://eff-certbot.readthedocs.io/en/stable/using.html) öncesinde kayıtlı kancaların etkisini inceleyin. Örnekteki adı envanterdeki adla değiştirin.

```bash title="Yalnız yetkili Certbot sunucusunda" frame="code"
sudo certbot certificates
sudo certbot renew --cert-name docs.example.com --dry-run
```

Deneme başarısızsa CA hata türünü ve doğrulama günlüğünü saklayın. DNS-01 için TXT yetkisi, kayıt yayılımı ve kısıtlı API erişimini kontrol edin. Sürekli yeni sertifika istemeyin. Deneme başarılıysa ve yenileme zamanı geldiyse onaylı süreçte `sudo certbot renew --cert-name docs.example.com` kullanın. Başarılı çıkış her zaman yeni sertifika üretildiği anlamına gelmez.

Yeni sürüm oluştuysa Nginx'in doğru dosyaları kullandığını ve dağıtım kancasını denetleyin. Gerekiyorsa `sudo nginx -t && sudo systemctl reload nginx` çalıştırın. Aynı SNI ile [dışarıdan sunulan zinciri](cert-expired.md), parmak izini ve yeni bitiş tarihini kontrol edin. Tüm uçlar doğrulanana kadar alarmı kapatmayın.
