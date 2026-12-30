# Trafik taşması ve istek sınırı

Ani yükü önce kapsamına göre ayırın. Kampanya, istemci tekrarları, yavaş bağımlılık ve kötüye kullanım benzer belirtiler verebilir. Bağlantı kapasitesi veya sağlayıcı hattı doluyorsa gecikmeden CDN, ağ sağlayıcısı ve güvenlik ekibini devreye alın. Sunucudaki HTTP sınırı doymuş bir hattın kapasitesini geri getirmez.

## Etkilenen rotayı belirleyin

```bash
date -u
uptime
vmstat 1 3
sudo ss -lntup
systemctl is-active nginx
tail -n 1 replay.tsv
curl -I https://app.example.com/healthz
```

Dinleyici listesi istek hızı vermez. Dakika başına istekleri, durum kodlarını, p95'i ve upstream kuyruğunu rota bazında karşılaştırın. Yalnız yetkili kişilerin erişebildiği kayıtlarda çalışın. Sorgu dizilerini ve kişisel verileri paylaşmayın.

**Dene** içinde aynı 100 arama isteği için hazırlanmış iki eğitim kaydı var. Canlı trafik üretilmez. İlk örnekte 40 istek aşırı yük nedeniyle sonuçlanamıyor.

## Dar kapsamlı koruma uygulayın

Örnekte `http` bağlamında `search` bölgesi, hız ve güvenilir istemci adresi seçimi önceden doğrulanmış. Kesit yalnız `/search` konumundadır. CDN arkasında keyfi istemci başlıklarına güvenmeyin. Çok sayıda kullanıcı aynı kurumsal IP'yi paylaşabilir. Mevcut genel kuralların miras alınmasını denetleyin.

Gerçekte [Nginx limit_req](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html) için önce ölçüm kipinde etkilenecek meşru istekleri inceleyin. `burst=10` izin verilen ek istek kapasitesidir. `nodelay` bu kapasite içindeki istekleri bekletmeden geçirir. Hız mevcut bölgeden gelir.

```bash
cat /etc/nginx/snippets/search-limit.conf
sudo cp -n /etc/nginx/snippets/search-limit.conf /etc/nginx/search-limit.before
sudo nano /etc/nginx/snippets/search-limit.conf
```

```nginx
limit_req zone=search burst=10 nodelay;
limit_req_status 429;
```

```bash
sudo nginx -t && sudo systemctl reload nginx
systemctl is-active nginx
tail -n 1 replay.tsv
curl -I https://app.example.com/healthz
```


## Geri dönüş provası

Yalnız sanal ortamda ilk davranışı yeniden üretin. Gerçekte önce yedeğin bu değişikliğe ait olduğunu ve geri dönüşün güvenli olduğunu doğrulayın.

```bash
sudo cp /etc/nginx/search-limit.before /etc/nginx/snippets/search-limit.conf
sudo nginx -t && sudo systemctl reload nginx
tail -n 1 replay.tsv
curl -I https://app.example.com/healthz
```

Eğitim pilotunda 90 istek tamamlanır, 10 istek 429 alır. Sağlık yolu 200 kalır. Geri dönüşte başlangıç kaydı görülür. Gerçekte 429 sayısının tek başına düşmesi başarı ölçütü değildir. Meşru kullanıcıların tamamlayabildiği işlem sayısını, 5xx oranını ve gecikmeyi birlikte değerlendirin.

Yanlış engelleme artarsa önceki dar kapsamlı ayara dönün. Ağ korumasını topluca kapatmayın. Doygunluk veya kimlik bilgisi ihlali şüphesi sürüyorsa zaman aralığı, etkilenen rotalar ve kimliksizleştirilmiş ölçümlerle [olay ekibine](incident-response.md) devredin.
