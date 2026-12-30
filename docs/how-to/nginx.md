# Nginx kurulumu ve siteyi etkinleştirme

Nginx'in çalışıyor olması doğru sitenin yüklendiğini göstermez. Bu rehberde HTTP yönlendirmesini, HTTPS yanıtını ve değişikliği geri almayı ayrı ayrı sınayacaksınız.

## 1. Kurulum

Önce 80 ve 443 portlarını hangi sürecin kullandığına bakın. Başka bir giriş proxy’si varsa aynı portlar için ikinci bir servis başlatmayın. Gerçek sunucuda paket kurulumunun varsayılan siteyi başlatabileceğini hesaba katın. Erişimi doğrulama bitene kadar ağ katmanında sınırlandırın.

```bash
sudo ss -lntp
sudo apt update
sudo apt install -y nginx
sudo nginx -t && sudo systemctl enable --now nginx
systemctl is-active nginx
```

**Dene** içinde Nginx zaten kurulu. `status.example.com` için DNS, sertifika ve site dosyası hazır. Site henüz etkin değil. Gerçekte [proxy yapılandırmasını](reverse-proxy.md) ve [TLS dosyalarını](tls.md) kendi alan adınıza göre hazırlayın.

## 2. Siteyi devreye alın

Ubuntu ve Debian paketlerinde ana yapılandırmanın `sites-enabled` dizinini yüklediğini kontrol edin. Dene yalnız bu örnek sitenin etkinleştirilmesini modeller.

```bash
cat /etc/nginx/sites-available/status.conf
grep server_name /etc/nginx/sites-available/status.conf
curl -I http://status.example.com/healthz
sudo ln -s /etc/nginx/sites-available/status.conf /etc/nginx/sites-enabled/status.conf
sudo nginx -t
curl -I http://status.example.com/healthz
```

İki sunucu bloğunun da beklenen adı kullandığını doğrulayın. Örnekte iki istek de `404` alır. [`nginx -t`](https://nginx.org/en/docs/switches.html) sözdizimini ve başvurulan dosyaların açılabildiğini denetler. Çalışan işçilere yeni yapılandırmayı yüklemez.

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -I http://status.example.com/healthz
curl -fsS https://status.example.com/healthz
```

Bu sanal sitede HTTP isteği `308` ve doğru `Location` başlığıyla yönlendirilir. HTTPS isteği `ok` döndürür. Gerçekte durum kodunu ve yanıt gövdesini uygulama sözleşmesiyle karşılaştırın.

## 3. Ayarları ölçerek değiştirin

Aşağıdakiler mevcut `nginx.conf` içindeki ilgili bağlamlara ait kesitlerdir. İkinci bir `events` veya `http` bloğu açmayın. İlk değerleri kaydedip her değişiklikte yükü, gecikmeyi ve hata oranını karşılaştırın.

```nginx
worker_processes auto;
events {
    worker_connections 2048;
}
http {
    server_tokens off;
    sendfile on;
    keepalive_timeout 65;
    gzip on;
    gzip_vary on;
    gzip_types text/css application/json application/javascript;
}
```

- `worker_connections` upstream bağlantılarını da kapsar. Açık dosya sınırlarını ve eşzamanlı bağlantıları birlikte ölçün.
- [`server_tokens off`](https://nginx.org/en/docs/http/ngx_http_core_module.html#server_tokens) sürüm bilgisini sınırlar. Ürün adı yanıtta kalabilir.
- [Başlık kalıtımını](https://nginx.org/en/docs/http/ngx_http_headers_module.html) alt bloklarda kontrol edin. Uygulamaya uygun CSP belirleyin. Tüm sitelere geniş izinli tek bir politika vermeyin.
- Gerçek istemciden `curl -sSI -H 'Accept-Encoding: gzip' https://status.example.com/assets/app.css` ile sıkıştırılabilir bir varlığın yanıtını kontrol edin. Hassas yanıtları sıkıştırmadan önce riskleri değerlendirin.

## 4. Geri dönüş

Yalnız bu denemede oluşturduğunuz bağlantıyı kaldırın. Gerçekte dosyanın bir sembolik bağlantı olduğunu ve başka bir site tarafından kullanılmadığını önceden doğrulayın.

```bash
sudo rm /etc/nginx/sites-enabled/status.conf
sudo nginx -t && sudo systemctl reload nginx
curl -I http://status.example.com/healthz
systemctl is-active nginx
```

Örnekte site eski `404` yanıtına döner ve Nginx çalışır. Ana yapılandırma da değiştiyse önce yedeği geri yükleyin. Denetim geçmeden yüklemeyin. [Nginx güvenlik reçetesindeki](../recipes/nginx.md) kontrolleri uygulayın.
