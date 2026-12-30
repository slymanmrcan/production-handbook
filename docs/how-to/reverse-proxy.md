# Nginx reverse proxy ve 502 teşhisi

Proxy TLS bağlantısını sonlandırır ve isteği iç servise iletir. **Dene** içinde `portal.example.com` çalışıyor ancak proxy eski `3000` portuna gidiyor. Uygulama aynı makinede yalnız `127.0.0.1:3001` üzerinde dinliyor. Bu örnekte sertifika hazırdır.

## 1. Hatanın yerini bulun

```bash
curl -I https://portal.example.com/healthz
echo $?
sudo tail -n 50 /var/log/nginx/error.log
sudo ss -lntp | grep portal
curl -I http://127.0.0.1:3000/healthz
curl -I http://127.0.0.1:3001/healthz
```

`curl -I` HTTP yanıtını alabildiğinde `502` için de çıkış kodu `0` olabilir. `-f` içeren komutla karşılaştırın. Örnekte günlükteki hedef bağlantıyı reddeder, onaylı uygulama portu ise `200` döndürür. Gerçekte uygulamanın `HEAD` desteğini doğrulayın, gerekirse `GET` kullanın.

## 2. Son çalışan yapılandırmayı koruyun

```bash
sudo cp -n /etc/nginx/snippets/portal.conf /root/portal.conf.before
sudo cat /root/portal.conf.before
sudo nano /etc/nginx/snippets/portal.conf
```

Yedeğin güncel olduğunu doğrulayın. Dene içinde bu dosya yalnız `location = /healthz` bloğunda yüklenir. Hedefi düzeltip kaydedin.

```nginx
proxy_pass http://127.0.0.1:3001;
```

```bash
sudo nginx -t
curl -fsSI https://portal.example.com/healthz
echo $?
```

Sözdizimi doğru olsa bile istek henüz eski hedefe gider. Örnekte `502` ve `curl` çıkış kodu `22` beklenir.

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -fsSI https://portal.example.com/healthz
sudo tail -n 50 /var/log/nginx/error.log
```

Artık `200` beklenir. Eski hata kaydı silinmez. Gerçek günlükte yeni isteğin zamanını veya istek kimliğini karşılaştırın. Sanal oturumda noktalı virgülü kaldırıp aynı yüklemeyi deneyin. Denetim başarısız olmalı ve son çalışan hedef korunmalı. Dosyayı düzeltin.

## 3. Gerçek siteyi hazırlayın

Aşağıdaki örnekte Nginx doğrudan istemciden trafik alır. `map` tanımını `http` bağlamına, `location` bloğunu TLS yapılandırması hazır olan sanal sunucuya ekleyin. [WebSocket](https://nginx.org/en/docs/http/websocket.html) yükseltmesi için başlıkları açıkça aktarın.

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}
```

```nginx
location / {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Request-Id $request_id;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_connect_timeout 5s;
    proxy_read_timeout 30s;
    proxy_send_timeout 30s;
    client_max_body_size 5m;
}
```

İstemcinin gönderdiği yönlendirme başlıklarına güvenmeyin. Önde CDN veya yük dengeleyici varsa yalnız doğrulanmış proxy adreslerine güvenin ve kaynak IP ile HTTPS bilgisini uçtan uca sınayın. [Proxy de konteynerdeyse](../architecture/overview.md) loopback kendi konteynerini gösterir. Ortak ağdaki servis adını kullanın.

[`proxy_pass`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass) hedefine URI eklerseniz yolun eşleşen kısmı değişebilir. Gerçekte hem kök yolu hem de bir alt yolu sınayın. Unix soketi kullanıyorsanız `proxy_pass http://unix:/run/app/app.sock:;` biçimini ve Nginx işçi hesabının dizin geçişi ile soket izinlerini doğrulayın.

## 4. Hata kodlarını ayırın

| Gözlem | Kontrol |
| --- | --- |
| `502` | Süreç, adres, port, protokol ve soket izinlerini inceleyin. |
| `504` | Upstream gecikmesini ölçün. [`proxy_read_timeout`](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_read_timeout) ardışık okumalar arasındaki süredir. Akış ve WebSocket için boşta kalma süresini ayrıca sınayın. |
| `413` | [`client_max_body_size`](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size) tüm istek gövdesini kapsar. Yalnız onaylı yükleme yolunda sınırın hemen altını, sınırı ve bir bayt üstünü sınayın. |
| `403` veya yanlış site | `server_name`, TLS SNI, `Host` ve erişim kurallarını kontrol edin. `nginx -T` çıktısı hassas bilgi içerebilir. |

## 5. Geri dönüş

Gerçekte son sağlıklı hedefi ve yedek içeriğini doğrulayıp gerektiğinde geri yükleyin. **Dene** yedeği başlangıçtaki hatalı `3000` hedefini içerir. Aşağıdaki alıştırma hatayı yeniden üretir.

```bash
sudo cp /root/portal.conf.before /etc/nginx/snippets/portal.conf
sudo nginx -t && sudo systemctl reload nginx
curl -I https://portal.example.com/healthz
```

Sanal oturumu sağlıklı bırakmak için 2. adımdaki `3001` hedefini tekrar uygulayın. Gerçek yayında [site etkinleştirmeyi](nginx.md) ve [TLS doğrulamasını](tls.md) tamamlayın.
