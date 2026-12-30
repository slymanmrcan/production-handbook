# Arıza teşhisi için ilk beş dakika

Önce etkiyi tanımlayın. Hangi işlem, hangi bölgede, hangi sürümde ve ne zamandan beri aksıyor? Olay sorumlusunu belirleyin, ilgili dağıtımları duraklatın ve ilk bulguları değişiklik yapmadan kaydedin.

```bash
date -u
hostname
uptime
systemctl --failed
journalctl -u app -b -n 20 --no-pager
```

**Dene** içinde `app` sanal birimdir. Gerçek olayda etkilenen birimi seçin. Açılıştan önceki bir olay için `-b` filtresini ve günlük saklama süresini kontrol edin. Olay kaydına UTC aralığını, sürümü ve etkilenen istek sayısını yazın. Kimlik bilgilerini ve kişisel verileri ayıklayın.

## RED ile kullanıcı etkisini ölçün

Aynı işlem ve zaman aralığı için üç sinyali karşılaştırın.

| Sinyal | İlk soru |
| --- | --- |
| İstek hızı (Rate) | Saniyede kaç istek geldi? İstemciden çıkan ve servise ulaşan istekler arasında fark var mı? |
| Hata (Errors) | 5xx, zaman aşımı veya başarısız iş oranı arttı mı? Yanıt alamayan istemcileri ayrıca ölçün. |
| Süre (Duration) | Başarılı ve başarısız isteklerin p95 ve p99 süreleri nasıl değişti? |

p95, gözlemlerin yaklaşık %95'inin altında veya eşit kaldığı süredir. Sunucuların p95 değerlerini ortalamayın. Aynı kapsamda birleştirilmiş dağılımı kullanın. [Google SRE izleme rehberi](https://sre.google/sre-book/monitoring-distributed-systems/) doygunluğun da izlenmesini önerir.

### 5xx yüzdesini hesaplayın

Sanal `red.tsv` dosyasındaki her satır bir dakikanın istek ve 5xx sayılarını içerir. Sayaçlar o dakikaya aittir. Sürekli artan sayaçlarda önce aralık farkını çıkarın ve sıfırlanmaları hesaba katın.

```bash
cat red.tsv
awk 'NR>1 {n+=$2; e+=$3} END {if (!n) exit 2; printf "%.2f\n", 100*e/n}' red.tsv
echo $?
```

Örnekte 200 isteğin 10'u 5xx döndü. Oran %5. Aynı hesabı farklı trafik hacimleriyle sınamak için ikinci bir dosya oluşturun. İlk kaydı koruyun.

```bash
nano after.tsv
```

```text
time requests 5xx
12:12 100 0
12:13 300 3
```

```bash
cat after.tsv
awk 'NR>1 {n+=$2; e+=$3} END {if (!n) exit 2; printf "%.2f\n", 100*e/n}' after.tsv
echo $?
```

Toplam 400 isteğin 3'ü başarısız. Sonuç %0,75. Dakika yüzdelerinin basit ortalaması %0,5 verirdi. Her iki satırdaki sayıları sıfırlayıp tekrarlarsanız komut yüzde yazmadan 2 ile çıkar. Trafiğin ve telemetrinin neden kesildiğini araştırın. Gerçek girdide başlığı, eksik satırları ve sayıların geçerliliğini ayrıca denetleyin.

## USE ile darboğazı arayın

[USE yönteminde](https://www.brendangregg.com/usemethod.html) her kaynak için kullanım, bekleyen iş ve hata kanıtı arayın.

```bash
free -h
vmstat 1 3
df -h
df -i
sudo ss -lntup
ip route
```

| Bulgu | Sonraki adım |
| --- | --- |
| Tek işlem yavaş, sunucu sakin | [Performans analizinde](performance.md) bağlantı havuzu ve bağımlılık beklemelerini karşılaştırın. |
| Birden çok serviste gecikme | Aynı dakikadaki CPU kuyruğunu, swap trafiğini ve [disk beklemesini](../runbooks/disk-io.md) inceleyin. |
| Sadece belli istemciler etkileniyor | [Ağ analizinde](network.md) adres, rota ve TLS yolunu karşılaştırın. |
| 5xx veya hazır olmayan servis | [Hızlı teşhis](cheat-sheet.md) ve [yaygın sorunlar](common-issues.md) ile katmanı bulun. |
| Hata dağıtımla başladı | Sürüm ve şema uyumluluğunu [geri dönüş planıyla](../runbooks/deploy-rollback.md) denetleyin. |

## Müdahaleyi doğrulayın

Tek seferde bir değişiklik yapın. Önceki ayarı, geri dönüş koşulunu ve izleme süresini kaydedin. Aynı kullanıcı yolunda benzer yükle istek hızını, 5xx oranını, p95'i ve kuyruk yaşını yeniden ölçün. Eğitimdeki iki veri kümesi yalnız hesap alıştırmasıdır.

Ödeme beklemede kaldıysa yeniden göndermeden önce sağlayıcının işlem kaydıyla uzlaştırın. Etki büyürse son güvenli ayara dönün. Birden fazla sunucu etkileniyorsa, donanım hatası varsa veya geri dönüş işe yaramadıysa kanıtları ve denenen adımları nöbetçi ekibe aktarın.
