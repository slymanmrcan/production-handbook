# Netdata ile kaynak anomalilerini inceleme

Netdata Agent bir sunucunun metriklerini toplar. Makine öğrenmesi (ML) her zaman serisinin geçmişinden olağan davranışı öğrenir. Örneğin her gece aynı saatte çalışan yedekleme yüksek CPU tüketebilir. Aynı yükün öğle saatinde görülmesi inceleme gerektirebilir.

## Paneli yalnızca sunucuda dinletin

Ubuntu veya Debian için [kararlı DEB paketinin kurulumunu](https://learn.netdata.cloud/docs/netdata-agent/installation/linux/native-linux-distribution-packages) izleyin. Önce sağlayıcı güvenlik duvarında `19999/tcp` için dış erişimin kapalı olduğunu kontrol edin. Kurulum sırasında otomatik başlatmayı önleyin. Servisi başlatmadan loopback ayarını uygulayın. Resmî paket deposu tanımlıysa kaynağı `apt-cache policy netdata` ile doğrulayın.

```bash
sudo apt-get update
sudo apt-get install -y netdata jq
sudo cp -n /etc/netdata/netdata.conf /root/netdata.before
sudo nano /etc/netdata/netdata.conf
```

**Dene** içinde loopback ayarı hazır ve ML kapalıdır. Gerçek makinede önceki kopya varsa yeni ve benzersiz bir yedek adı kullanın. Mevcut bölümlerdeki anahtarları düzenleyin. [Web sunucusunu](https://learn.netdata.cloud/docs/netdata-agent/configuration/securing-agents/web-server-reference) IPv4 loopback adresiyle sınırlayın. [ML ayarını](https://learn.netdata.cloud/docs/netdata-ai/anomaly-detection/ml-configuration) bu makinede etkinleştirin.

```ini
[web]
    bind to = 127.0.0.1:19999

[ml]
    enabled = yes
```

```bash
sudo systemctl restart netdata
systemctl is-active netdata
ss -H -lnt 'sport = :19999'
```

Durum `active` olmalı. Yerel adres sütununda yalnız `127.0.0.1:19999` bekleyin. `0.0.0.0`, `*` veya `[::]` varsa hizmeti durdurup etkin yapılandırmayı düzeltin. Paneli incelemek için iş istasyonundan mevcut SSH bağlantı adınızı kullanın.

```bash title="İş istasyonunda gerçek SSH tüneli" frame="code"
ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:19999:127.0.0.1:19999 ops@web-01
```

Tünel açıkken tarayıcıda `http://127.0.0.1:19999` adresini açın. İşiniz bitince tüneli `Ctrl+C` ile kapatın.

Ayrı tünel alıştırmasında hedef `web-03` ve iş istasyonunda 19999 dolu. Bu durumda `~/.ssh/config` içine ayrı bir [SSH profili](https://man.openbsd.org/ssh_config) tanımlayın. Sunucunun dinleme adresini değiştirmeyin.

```text
Host netdata-web
    HostName web-03
    User ops
    ExitOnForwardFailure yes
    LocalForward 127.0.0.1:29999 127.0.0.1:19999
```

Sunucu anahtarını doğrulayın. İlk terminalde `ssh -N netdata-web`, ikincide `curl -fsS -o /dev/null -w '%{http_code}' http://127.0.0.1:29999/` çalıştırın. İletme başarılı olsa bile panel yanıtını ve düğüm adını doğrulayın. Ctrl+C ile tüneli kapattıktan sonra ikinci terminalde HTTP isteğinin artık bağlanamadığını ve yerel dinleyicinin kapandığını kontrol edin.

```bash title="Linux iş istasyonunda tünel kapandıktan sonra" frame="code"
sockets=$(ss -H -lnt 'sport = :29999') && test -z "$sockets" && echo CLOSED
```

## Gecikmeyi kaynak ölçümleriyle açıklayın

Panelde aynı düğümü ve UTC penceresini seçin. İstek hızı benzer iki aralığı karşılaştırın. Playground’daki TSV ve JSON özetleri ekibin test verisidir. Kendi düğümünüzde grafik adlarını, aygıtı ve birimleri kontrol edin.

| Gözlem | Kontrol | Karşılaştırma |
| --- | --- | --- |
| [CPU](https://learn.netdata.cloud/docs/collecting-metrics/collectors/operating-systems/system-statistics) | `system.cpu` içindeki user, system, iowait ve steal | `ps -eo comm,pcpu --sort=-pcpu` ile yoğun süreçleri bulun. Süreç yüzdesi birden fazla çekirdeği kapsayabilir. |
| [Bellek](https://learn.netdata.cloud/docs/collecting-metrics/collectors/operating-systems/system.ram) | `system.ram` ve `mem.available` | `free -m` ve `vmstat 1 5` ile kullanılabilir RAM ve swap hareketini kontrol edin. |
| Disk | Aynı aygıtta bekleme süresi, kuyruk ve kullanım | `iostat -xz 1 5` ile sonraki örneklerin await ve kuyruk değerlerini karşılaştırın. |
| Ağ | Aynı arayüzde gönderim, alım ve düşen paketler | `ip -s link show dev eth0` sayaçlarının farkını ve hat kapasitesini kontrol edin. |

Linux [ağ toplayıcısının](https://github.com/netdata/netdata/blob/master/src/collectors/proc.plugin/proc_net_dev.c) örnekteki `sent` değerinde eksi işareti yönü gösterir. −92.000 kbit/s için gönderim hızı 92 Mbit/s olur. Sıkıştırma öncesi disk okumasıyla karşılaştırırken birimi ve sıkıştırma oranını dikkate alın.

Lokalde `iostat` için `sysstat` paketi gerekir. Süreç ve sayaç anlık görüntülerini geçmiş Netdata grafikleriyle birebir aynı ölçüm saymayın. Bir seferde tek değişkeni sınayın. Örneğin işçi sayısını onaylı eski değerine alın veya yedekleme okumasını sınırlayın. p95, hata oranı, kuyruk yaşı ve yedek bitişini tekrar ölçün. İyileşme yoksa önceki ayara dönün.

## I/O bekleme alarmı

Bu [health kuralını](https://learn.netdata.cloud/docs/alerts-%26-notifications/alert-configuration-reference) staging’de `/etc/netdata/health.d/orders.conf` içinde sınayın. Yüzdeler örnek hizmete ait. Kendi geçmiş ölçümlerinize ve kullanıcı etkisine göre belirleyin.

Dene içinde boş bir kural dosyası ve iki dakikalık I/O bekleme ortalaması %27 olan bir test penceresi hazırdır. Gerçekte dosya yoksa kopya adımını atlayın. Geri dönüşte yalnız oluşturduğunuz dosyayı kural dizininin dışına taşıyın. Aşağıdaki komutla dosyayı açın, kuralın tamamını kaydedin.

```bash
sudo cp -n /etc/netdata/health.d/orders.conf /root/orders.before
sudo nano /etc/netdata/health.d/orders.conf
```

```text
alarm: orders_io_wait
   on: system.cpu
lookup: average -2m of iowait
 every: 10s
 units: %
 warn: $this > 15
 crit: $this > 25
   to: sysadmin
```

```bash
sudo netdatacli reload-health
sudo journalctl -u netdata -n 30 --no-pager
curl -fsS 'http://127.0.0.1:19999/api/v1/alarms?all' | jq -er '.alarms["system.cpu.orders_io_wait"].status'
```

[Yerel API’de](https://learn.netdata.cloud/docs/alerts-%26-notifications/health-api-calls) iki dakikalık ortalama %27 ise `CRITICAL`, tam pencere boyunca %2 ise `CLEAR` bekleyin. Eksik kayıt için grafik verisini ve yapılandırma hatalarını inceleyin. `sysadmin` rolünün doğru alıcıya yönlendirildiğini kontrol edin. Bildirim kaydında hem alarm hem düzelme için düğüm, kural ve UTC zamanını eşleştirin. Gerekirse eski dosyayı geri yükleyip `sudo netdatacli reload-health` ile tekrarlayın.

## Doğrulama

Sunucuda [anomali oranı grafiğinin](https://github.com/netdata/netdata/blob/master/src/ml/README.md) son beş dakikalık ortalamasını [yerel API](https://learn.netdata.cloud/docs/developer-and-contributor-corner/rest-api/formatters/json-formatter) üzerinden okuyun.

```bash
curl -fsS 'http://127.0.0.1:19999/api/v1/data?chart=anomaly_detection.anomaly_rate&after=-300&points=1&group=average&format=json' | jq -e '.data[0][1] | numbers'
```

`8.5` örnek sonucu, izlenen metrik boyutlarının ortalama %8,5’inin olağandışı işaretlendiğini ifade eder. CPU kullanımını ayrı grafikten okuyun. Sayısal sonuç gelmezse `sudo journalctl -u netdata -n 30 --no-pager` ile hataları, panelden veri toplama ve model eğitim durumunu kontrol edin. Yeni kurulumda veri eksikliğini sıfır kabul etmeyin.

1. [Anomali görünümünde](https://learn.netdata.cloud/docs/dashboards-and-charts/tabs/anomalies) aynı zaman aralığında en çok sapan CPU, disk veya ağ metriklerini bulun.
2. [Uygulama gecikmesi ve hata oranını](monitoring.md) dağıtım ve bakım kayıtlarıyla karşılaştırın.
3. Kullanıcı etkisi varsa bulguya göre [CPU artışı](../runbooks/cpu-spike.md) veya [disk I/O](../runbooks/disk-io.md) adımlarını uygulayın. Anomali puanı tek başına saldırı kanıtı sayılmaz.

## Değişikliği geri alın

Sanal oturumda önceki kural dosyası boştur. Geri yüklemeden sonra sorgu `null` döndürür ve `jq -e` başarısız olur. Kuralın kaldırılmasıyla `CLEAR` durumunu ayırın.

```bash
sudo cp /root/orders.before /etc/netdata/health.d/orders.conf
sudo netdatacli reload-health
curl -fsS 'http://127.0.0.1:19999/api/v1/alarms?all' | jq -er '.alarms["system.cpu.orders_io_wait"].status'
echo $?
```

Ana dosyaya dönmek için önce yedeğin güvenli dinleme adresini doğrulayın. `reload-health` ana dosyayı yüklemez. Dene, ML açıkken eğitimini tamamlamış örnek bir ölçüm penceresi sunar. Gerçek eğitim süresi ve değerler değişir.

```bash
sudo cat /root/netdata.before
sudo cp /root/netdata.before /etc/netdata/netdata.conf
sudo systemctl restart netdata
ss -H -lnt 'sport = :19999'
```
