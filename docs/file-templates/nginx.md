# Nginx için TLS ve ters proxy şablonu

Ubuntu veya Debian'da host üzerindeki Nginx için `/etc/nginx/conf.d/catalog.conf` oluşturun. Bu dosya `http` içinde okunmalı. Örnekte uygulama yalnız `127.0.0.1:4200` üzerinde dinliyor. Konteyner ağı kullanıyorsanız proxy'yi aynı ön ağa bağlayıp hedefi `api:8080` yapın.

## catalog.conf

Alan adını, tam sertifika zincirini ve özel anahtar yolunu değiştirin. Bu örnek tek siteyi varsayar. Aynı `default_server` dinleyicisini iki kez oluşturmayın. TLS ayarlarını diğer sitelerle ortak kullanıyorsanız [protokolleri](https://nginx.org/en/docs/http/ngx_http_ssl_module.html#ssl_protocols) ana `http` bloğunda tek kez tanımlayın.

```nginx
upstream catalog {
    server 127.0.0.1:4200;
    keepalive 16;
}

server {
    listen 80 default_server;
    server_name _;
    return 404;
}

server {
    listen 80;
    server_name reports.example.com;
    return 308 https://reports.example.com$request_uri;
}

server {
    listen 443 ssl default_server;
    server_name _;
    ssl_reject_handshake on;
    return 404;
}

server {
    listen 443 ssl;
    server_name reports.example.com;
    ssl_certificate /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;
    server_tokens off;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options SAMEORIGIN always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;

    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Forwarded "";
    proxy_set_header X-Forwarded-Host "";
    proxy_connect_timeout 3s;
    proxy_read_timeout 15s;

    location = /annual {
        include /etc/nginx/snippets/reports.conf;
        proxy_pass http://catalog;
    }
    location / {
        proxy_pass http://catalog;
    }
}
```

`ssl_reject_handshake` [Nginx 1.19.4 ve sonrasında](https://nginx.org/en/docs/http/ngx_http_ssl_module.html#ssl_reject_handshake) bulunur. Daha eski paketlerde bu şablonu doğrudan yüklemeyin. Önce `nginx -v` ile sürümü ve varsayılan sanal sunucu politikasını kontrol edin. `/healthz` uygulamaya geçer. [İstek sınırları ve WAF](../recipes/nginx.md) için ayrı test yapın.

## Rapor kesitini deneyin

Dene'de `/annual` ilk baytı 20 saniyede veren bir test uygulamasına gider. Sanal süre kullanılır. İlk [okuma sınırı](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout) 10 saniyedir. Bu süre iki okuma arasındaki beklemeyi sınırlar. Bağlantı kurma süresi ayrı ölçülür.

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://reports.example.com/annual
sudo cp -n /etc/nginx/snippets/reports.conf /etc/nginx/reports.before
sudo nano /etc/nginx/snippets/reports.conf
```

Yalnız rapor konumunun okuduğu `/etc/nginx/snippets/reports.conf` dosyasını değiştirin.

```nginx
proxy_connect_timeout 3s;
proxy_read_timeout 45s;
```

```bash
sudo nginx -t
sudo systemctl reload nginx
curl -sS -o /dev/null -w '%{http_code}\n' https://reports.example.com/annual
```

Dene'de ilk isteğin 504, yenisinin 200 olmasının nedeni sabit test gecikmesidir. Gerçekte önce upstream süresini ve dar boğazı araştırın. Yüklemeden sonra TLS zincirini, HTTP yönlendirmesini ve yanıt içeriğini doğrulayın.

```bash
sudo cp /etc/nginx/reports.before /etc/nginx/snippets/reports.conf
sudo nginx -t && sudo systemctl reload nginx
curl -sS -o /dev/null -w '%{http_code}\n' https://reports.example.com/annual
```

Üretimde son çalışan iki dosyayı birlikte geri alın. `nginx -t` sertifikayı ve include dosyalarını okuyabilmeli. API kapalıyken bile bu test geçebilir.
