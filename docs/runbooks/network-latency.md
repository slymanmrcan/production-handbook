# Ağ gecikmesi artışı

Aynı rotayı aynı istemci bölgesinden, benzer trafik altında ölçün. DNS, TCP, TLS, ilk bayt ve yanıtın tamamlanması için süreleri ayrı kaydedin. Belirti tek bir bölgeye özgüyse sağlıklı bölgeyle karşılaştırın. Erişimi riske atacak ağ servisi yeniden başlatmalarından kaçının.

## Bekleme nerede başlıyor?

```bash
date -u
ip -br a
ip route
resolvectl status
vmstat 1 3
```

Doygun CPU veya disk varsa [kaynak analizini](../troubleshooting/performance.md) izleyin. Gerçek olayda [istemciden süreleri ölçün](../troubleshooting/network.md). Sadece bir ara yönlendiricinin yanıt vermemesi son hedefte paket kaybını kanıtlamaz.

```bash
systemctl is-active nginx
tail -n 1 upstream.log
tail -n 1 latency.tsv
```

**Dene** içinde `upstream.log` olay öncesindeki bağlantı, başlık ve yanıt sürelerini saniye cinsinden gösteren örnek kesittir. `latency.tsv` iki farklı ayar için hazırlanmış ilk bayt örneklerini içerir. Bu dosyalar gerçek bir ağ ölçümü yapmaz.

| Bulgu | Karar |
| --- | --- |
| DNS süresi yüksek | Aynı ağda [çözümleyici ve yetkili kaydı](dns-issues.md) karşılaştırın. |
| TCP veya TLS uzuyor | Rota, yeni bağlantı sayısı, yeniden iletimler ve [sertifika zincirini](cert-expired.md) inceleyin. |
| Bağlantı hızlı, başlık gecikiyor | Uygulama sırası, sorgular, uzak servisler ve kilitlere bakın. |
| Yalnız büyük yanıtlar yavaş | Yanıt boyutunu, aktarım hızını ve ağ sınırlarını karşılaştırın. |

## Bağlantı kullanımını tek rotada sınayın

Örnekte Nginx 1.28 üzerindeki [upstream keepalive havuzu](https://nginx.org/en/docs/http/ngx_http_upstream_module.html) hazır ve backend HTTP/1.1 destekliyor. Konum kesiti her istekte bağlantıyı kapatıyor. Bu değişikliği WebSocket konumuna taşımayın. Mevcut `Host` ve iletim başlıklarını koruyun.

```bash
cat /etc/nginx/snippets/keepalive.conf
sudo cp -n /etc/nginx/snippets/keepalive.conf /etc/nginx/keepalive.before
sudo nano /etc/nginx/snippets/keepalive.conf
```

```nginx
proxy_http_version 1.1;
proxy_set_header Connection "";
```

```bash
sudo nginx -t && sudo systemctl reload nginx
systemctl is-active nginx
cat latency.tsv
```


## Geri dönüş provası

Yalnız sanal ortamda ilk davranışı yeniden üretin. Gerçekte önce yedeğin bu değişikliğe ait olduğunu ve geri dönüşün güvenli olduğunu doğrulayın.

```bash
sudo cp /etc/nginx/keepalive.before /etc/nginx/snippets/keepalive.conf
sudo nginx -t && sudo systemctl reload nginx
cat latency.tsv
```

Pilot yükünde ilk bayt örneği yaklaşık 420 ms'den 94 ms'ye iner. Geri dönüşte ilk örnek yeniden görünür. Gerçekte yeni bağlantı sayısı, p95, hata oranı, açık bağlantılar ve backend kapasitesini aynı aralıkta inceleyin. Boş bağlantı havuzu toplam bağlantı sınırı koymaz.

Gecikme devam ederse uçtan uca ölçümleri, bölgeyi, kaynak ve hedefi, değişiklik saatini kayıt altına alın. Birden çok serviste aynı yol etkileniyorsa ağ sağlayıcısına devredin.
