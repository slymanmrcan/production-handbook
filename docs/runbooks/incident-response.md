# Olay yönetimi ve geçici bakım

Sipariş ödeme adımı hata verirken katalog açık. Olay sorumlusu ilgili dağıtımı durdurmuş, yalnız `/checkout` için geçici bakım kararını onaylamış. Bu provada ödeme işlemi başlatılmaz. Gerçek ödeme sonucunu sağlayıcı referansıyla uzlaştırmadan isteği tekrarlamayın.

## Etkiyi doğrulayın

```bash
date -u
hostname
systemctl --failed
systemctl is-active nginx
journalctl -u nginx -b -n 20 --no-pager
tail -n 1 traffic.log
```

`traffic.log` ilk alarmın eğitim kaydıdır. Tekil işlem, bölge, sürüm, başarısız istek sayısı ve toplam istek sayısını birlikte kaydedin. Son değişiklik zamanı ile ilk hata zamanını karşılaştırın.

```bash
curl -I https://shop.example.com/checkout
curl -I https://shop.example.com/healthz
```

Dene yalnız ilgili yanıt başlıklarını gösterir. Ödeme yolunda 500, bağımsız sağlık yolunda 200 görülür. `-I` bir HEAD isteğidir. Gerçekte istemcinin yöntemini ve zararsız bir test işlemini de kontrol edin.

## Etkiyi tek rotayla sınırlayın

Örnekte Nginx dosyası yalnız `location = /checkout` içinde yüklenir. Diğer yollar ile güvenlik başlıklarının etkilenmediğini kontrol edin. [add_header](https://nginx.org/en/docs/http/ngx_http_headers_module.html) için yerel tanımlar üst düzeyden devralınan başlıkları değiştirebilir. Hazır bir bakım yolu varsa onu tercih edin.

```bash
cat /etc/nginx/snippets/maintenance.conf
sudo cp -n /etc/nginx/snippets/maintenance.conf /etc/nginx/maintenance.before
sudo nano /etc/nginx/snippets/maintenance.conf
```

```nginx
add_header Retry-After 120 always;
return 503;
```

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -I https://shop.example.com/checkout
curl -I https://shop.example.com/healthz
```

Bakım yanıtı 503 olmalı. `always` başlığın bu hata yanıtına da eklenmesini sağlar. `Retry-After` 120 saniyelik bir öneridir. İstemcilerin buna uyacağını varsaymayın. Sağlık yolu 200 kalmalı. Diğer rotalar bozulursa bakım değişikliğini geri alın.

## Geri alın ve olayı devredin

Gerçekte önce upstream düzeltmesini trafik dışında doğrulayın. Yedeğin bu olaya ait olduğunu ve arada başka düzenleme yapılmadığını kontrol edin.

```bash
sudo cp /etc/nginx/maintenance.before /etc/nginx/snippets/maintenance.conf
sudo nginx -t && sudo systemctl reload nginx
curl -I https://shop.example.com/checkout
curl -I https://shop.example.com/healthz
```

**Provada asıl arıza sürer.** İlk yol yeniden 500 döner. Bu durumda geçici korumayı yeniden uygulayın ve uygulama sahibini çağırın. Sağlıklı bir bağımlılık, tutarlı ödeme kayıtları ve normale dönen istek ölçümleri görülmeden olayı kapatmayın.

Olay kanalında etkilenen işlemi, UTC aralığını, son değişikliği, mevcut önlemi, sorumluyu ve sonraki güncelleme saatini paylaşın. [Geri alma](deploy-rollback.md) güvenli değilse veri sahibinin kararını bekleyin. Güvenlik şüphesinde [izolasyon akışına](suspected-compromise.md) geçin.
