# Yük dengeleyici hedefi sağlıksız

Dengeleyici bir hedefi devreden çıkardı. Kalan sağlıklı kapasiteyi ve etkilenen bölgeyi doğrulayın. Hatalı hedefi zorla döndürmeyin. Son sağlıklı hedefi de çıkaracak dağıtımı duraklatın.

## İsteği yeniden kurun

Konsoldan protokolü, hedef portu, adı, SNI değerini, yöntemi, yolu, beklenen durum kodunu ve zaman aşımını kaydedin. **Dene** örneğinde hedefe HTTP ile gidiliyor. `/healthz` bu uygulamanın trafik almaya hazır olduğunu sınayan mevcut uçtur.

```bash
systemctl is-active nginx
systemctl is-active app
sudo ss -lntp | grep 4200
sudo tail -n 1 /var/log/nginx/access.log
curl -I -H 'Host: api.example.com' http://127.0.0.1/health
```

İlk erişim kaydı, dengeleyicinin GET isteğinin 404 aldığını gösterir. Yerel HEAD denemesi de 404 döner. Gerçekte HEAD ve GET davranışları farklı olabilir. Yük dengeleyicinin kendi yöntemini ve kaynak ağını kullanarak ayrıca sınayın.

| Belirti | Kontrol |
| --- | --- |
| Günlükte hiç istek yok | Ağ yolu, izinli dengeleyici kaynakları, port, TLS ve sanal sunucu seçimi |
| 301, 401 veya 404 | Şema, yönlendirme, kimlik doğrulaması, hedef adı ve tam yol |
| 502, 503 veya zaman aşımı | [Uygulama](service-down.md), bağımlılık sağlığı ve [gecikme](network-latency.md) |

## Tam yolu düzeltin

Örnekte sözleşme `/health` yolunu gerektiriyor. Kesit doğru `server` bloğuna dahil ediliyor. [proxy_pass](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) yalnız bu tam eşleşmeyi mevcut yerel uca iletir. Üretimde erişimi yetkili denetim kaynaklarıyla sınırlayın. Yanıtta sistem ayrıntıları yayımlamayın.

```bash
cat /etc/nginx/snippets/probe.conf
sudo cp -n /etc/nginx/snippets/probe.conf /etc/nginx/probe.before
sudo nano /etc/nginx/snippets/probe.conf
```

```nginx
location = /health {
  proxy_pass http://127.0.0.1:4200/healthz;
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
systemctl is-active nginx
curl -I -H 'Host: api.example.com' http://127.0.0.1/health
```

## Havuzdan doğrulayın

Yerel yanıt 200 olmalı. Sağlık kontrolünü sabit 200 yanıtına çevirmeyin. Gerçek dengeleyici arka arkaya gereken sayıda başarılı ölçüm görmeli. Gecikme ile kullanıcı hata oranını kontrol ederek trafiği artırın. İlk günlük kesiti eski gözlemi göstermeye devam eder.

Yeni kural başka yolları bozarsa hedefi dışarıda tutun. `probe.before` kopyasını geri yükleyip `sudo nginx -t && sudo systemctl reload nginx` adımını tekrarlayın. Sağlıklı kapasite yetersizse veya kontroller tüm bölgelerde başarısızsa [olay sorumlusuna](incident-response.md) bildirin.
