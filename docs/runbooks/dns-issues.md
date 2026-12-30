# DNS değişikliği sonrası erişim sorunu

Bazı istemciler geçişten sonra eski sunucuya gidiyor. Yeni kayıt yazmadan önce önceki değeri, değişiklik saatini, geçişten önceki TTL'yi ve etkilenen ağları kaydedin. Eski ucu güvenle çalıştırmak mümkünse önbellekler yenilenene kadar erişilebilir tutun. İki tarafta birbirinden bağımsız yazma başlatmayın.

## Yanıtları karşılaştırın

**Dene** içinde `ens18` için özyinelemeli çözümleyici `192.0.2.53`, envanterdeki yetkili sunucu `192.0.2.54`. `dnsutils` kurulu. Adresler eğitim ağına aittir.

```bash
resolvectl dns ens18
getent hosts api.example.com
dig @192.0.2.53 api.example.com A +noall +answer
dig @192.0.2.54 api.example.com A +norecurse +noall +answer
```

İlk yanıt eski `192.0.2.30` adresini 180 saniye daha tutuyor. Yetkili sunucu yeni `192.0.2.45` adresini bildiriyor. [dig](https://bind9.readthedocs.io/en/latest/manpages.html) ile `+norecurse` özyineleme talebini kapatır. Gerçekte başlıkları da inceleyin ve yetkili yanıt bayrağını doğrulayın. A, AAAA, CNAME ve tüm yetkili sunucuları karşılaştırın.

| Bulgular | Sonraki kontrol |
| --- | --- |
| Yanıt kaydı yok | Tam sorguda `NXDOMAIN` ile mevcut adın boş kayıt kümesini ayırın. Negatif önbelleği inceleyin. |
| `SERVFAIL` veya zaman aşımı | Delegasyon, DNSSEC, çözümleyici ve ağ erişimini kontrol edin. |
| Sadece uygulama eski adresi görüyor | [Yerel kayıtları](../troubleshooting/network.md), uygulama önbelleğini, açık bağlantıları ve farklı DNS görünümlerini inceleyin. |

## Yeni ucu kayıt değiştirmeden sınayın

```bash
curl -fsS https://api.example.com/healthz
echo $?
curl -fsS --resolve api.example.com:443:192.0.2.45 https://api.example.com/healthz
```

Eski uç 503 döndürür. [--resolve](https://curl.se/docs/manpage.html#--resolve) doğrudan bağlantıda adı ve sertifika denetimini koruyarak yeni adresi seçer. Yeni uç da başarısızsa önce [servis](service-down.md) ve [TLS](cert-expired.md) kontrollerine dönün.

```bash
sudo resolvectl flush-caches
getent hosts api.example.com
```

Bu deneme yalnız yerel önbelleği etkiler. Üst çözümleyicide eski yanıt sürer. Üretimde önbellekleri gelişigüzel temizlemeyin.

## Yeniden ölçün

```bash
sleep 180
dig @192.0.2.53 api.example.com A +noall +answer
getent hosts api.example.com
curl -fsS https://api.example.com/healthz
```

Dene sanal saati ilerletir. Örnekte adresler birleşir ve `edge-02` yanıt verir. Gerçekte sabit bir bekleme tüm istemcilerin güncellendiğini garanti etmez. Bağımsız ağlardan ve uygulamanın kendi çözümleme yolundan doğrulayın.

Yetkili kayıt hatalıysa sürüm geçmişindeki onaylı değere tek kontrollü değişiklikle dönün. TTL'yi sonradan azaltmak eski önbellekleri hemen geçersiz kılmaz. Yetkili sunucular farklı yanıt veriyor veya kullanıcı etkisi sürüyorsa kayıtları, zamanları ve sorgu ağlarını DNS işletmecisine iletin.
