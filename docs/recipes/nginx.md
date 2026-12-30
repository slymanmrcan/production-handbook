# Nginx ile istemci bilgisini ve istek hızını yönetin

Bu örnekte TLS bağlantısı tek bir Nginx sunucusunda sonlanır. Uygulama yalnız bu sunucudan gelen proxy başlıklarına güvenir. Tam `server` blokları için [Nginx şablonunu](../file-templates/nginx.md) kullanın.

## Yönlendirme adresini denetleyin

Dene'de yerel test alan adı ve sertifika hazırdır. Oturum açmamış kullanıcının `/dashboard` isteğini uygulama `/login` yoluna yönlendirir. Test uygulaması `X-Forwarded-Proto` yoksa upstream bağlantısının HTTP şemasını kullanır. `curl` yönlendirmeyi izlemeden hedefi yazar.

```bash
curl -sS -o /dev/null -w '%{redirect_url}\n' https://app.example.com/dashboard
sudo cp -n /etc/nginx/snippets/forwarded.conf /etc/nginx/forwarded.before
sudo nano /etc/nginx/snippets/forwarded.conf
```

Aynı `location` içinde `X-Forwarded-For` zaten `$remote_addr` ile yazılıyor. Diğer üç [proxy başlığını](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) içeren kesiti aşağıdakiyle değiştirin. İnternetten gelen zinciri doğrulamadan uygulamaya aktarmayın.

```nginx
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Real-IP $remote_addr;
```

```bash
sudo nginx -t
sudo systemctl reload nginx
curl -sS -o /dev/null -w '%{redirect_url}\n' https://app.example.com/dashboard
```

Hedef `https://app.example.com/login` olmalı. Dene iki kesiti ve uygulamanın yukarıdaki davranışını modeller. Gerçek DNS ve sertifika zincirini dışarıdan ayrıca doğrulayın. CDN varsa önce güvenilir [Real IP](https://nginx.org/en/docs/http/ngx_http_realip_module.html) kaynaklarını sınırlayın.

Yalnız Dene'de başlangıçtaki hatayı yeniden üretin. Üretimde son güvenli sürümü kullanın.

```bash
sudo cp /etc/nginx/forwarded.before /etc/nginx/snippets/forwarded.conf
sudo nginx -t && sudo systemctl reload nginx
curl -sS -o /dev/null -w '%{redirect_url}\n' https://app.example.com/dashboard
```

## İstek hızına sınır koyun {#rate-limit}

[`limit_req_zone`](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html) yalnız `http` içinde bir kez tanımlanır. Aşağıdaki değerler deneme içindir. NAT arkasındaki kullanıcıların IP paylaşabileceğini hesaba katın.

```nginx
limit_req_zone $binary_remote_addr zone=login_per_ip:10m rate=5r/m;
limit_conn_zone $binary_remote_addr zone=clients:10m;
```

Şablondaki HTTPS sunucusuna ayrı bir konum ekleyin. Kardeş konumlar birbirinin proxy ayarlarını devralmaz. Şablonda ortak ayarlar `server` düzeyindedir.

```nginx
location = /login {
    limit_req zone=login_per_ip burst=3 nodelay;
    limit_req_dry_run on;
    limit_req_status 429;
    limit_conn clients 10;
    limit_conn_dry_run on;
    limit_conn_status 429;
    proxy_pass http://catalog;
}
```

Önce erişim günlüğünde `$limit_req_status` ve `$limit_conn_status` alanlarını izleyin. [Bağlantı sınırı](https://nginx.org/en/docs/http/ngx_http_limit_conn_module.html) ile istek hızını ayrı ölçün. Deneme kipinde ret uygulanmaz. Onaylı test trafiğiyle yanlış pozitifleri giderdikten sonra ilgili `dry_run` ayarını kapatıp sınırın üzerindeki ve altındaki istekleri karşılaştırın. Her değişiklikte `sudo nginx -t && sudo systemctl reload nginx` çalıştırın.

## WAF katmanı {#waf}

ModSecurity veya Coraza ile [OWASP CRS](https://coreruleset.org/docs/2-how-crs-works/2-1-anomaly_scoring/) kullanıyorsanız motor, bağlayıcı ve kural sürümlerini birlikte sınayın. Önce `DetectionOnly` ile izole kabul testleri çalıştırın. İstek kimliği, kural kimliği ve toplam puanı karşılaştırın. Hassas gövdeleri günlüğe almayın.

Yanlış pozitifleri belirli rota ve alanlarla sınırlandırın. Engellemeyi açtıktan sonra meşru işlemlerin hâlâ tamamlandığını ve onaylı test örneğinin hedefe ulaşmadığını doğrulayın. Tek bir HTTP kodundan WAF kararı çıkarmayın. Sorunda son onaylı kural paketini geri alın ve uygulama kontrolünü tekrarlayın. İkinci bir proxy'yi aynı host portlarına bağlamayın.
