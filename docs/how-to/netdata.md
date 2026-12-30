# Netdata ile kaynak anomalilerini inceleme

Netdata Agent bir sunucunun metriklerini toplar. Makine öğrenmesi (ML) her zaman serisinin geçmişinden olağan davranışı öğrenir. Örneğin her gece aynı saatte çalışan yedekleme yüksek CPU tüketebilir. Aynı yükün öğle saatinde görülmesi inceleme gerektirebilir.

## Paneli yalnızca sunucuda dinletin

Ubuntu veya Debian için [kararlı DEB paketinin kurulumunu](https://learn.netdata.cloud/docs/netdata-agent/installation/linux/native-linux-distribution-packages) izleyin. Önce sağlayıcı güvenlik duvarında `19999/tcp` için dış erişimin kapalı olduğunu kontrol edin. Paketin kurulurken hizmeti başlatabileceğini hesaba katın. Resmî paket deposu tanımlıysa kaynağı `apt-cache policy netdata` ile doğrulayın.

```bash
sudo apt-get update
sudo apt-get install -y netdata jq
sudoedit /etc/netdata/netdata.conf
```

Mevcut bölümlerdeki anahtarları düzenleyin. [Web sunucusunu](https://learn.netdata.cloud/docs/netdata-agent/configuration/securing-agents/web-server-reference) IPv4 loopback adresiyle sınırlayın. [ML ayarını](https://learn.netdata.cloud/docs/netdata-ai/anomaly-detection/ml-configuration) bu makinede etkinleştirin.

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

```bash
ssh -N -L 127.0.0.1:19999:127.0.0.1:19999 ops@web-01
```

Tünel açıkken tarayıcıda `http://127.0.0.1:19999` adresini açın. İşiniz bitince tüneli `Ctrl+C` ile kapatın.

## Doğrulama

Sunucuda [anomali oranı grafiğinin](https://github.com/netdata/netdata/blob/master/src/ml/README.md) son beş dakikalık ortalamasını [yerel API](https://learn.netdata.cloud/docs/developer-and-contributor-corner/rest-api/formatters/json-formatter) üzerinden okuyun.

```bash
curl -fsS 'http://127.0.0.1:19999/api/v1/data?chart=anomaly_detection.anomaly_rate&after=-300&points=1&group=average&format=json' |
  jq -e '.data[0][1] | numbers'
```

`8.5` sonucu, izlenen metrik boyutlarının ortalama %8,5’inin olağandışı işaretlendiğini ifade eder. CPU kullanımını ayrı grafikten okuyun. Sayısal sonuç gelmezse `sudo journalctl -u netdata -n 30 --no-pager` ile hataları, panelden veri toplama ve model eğitim durumunu kontrol edin. Yeni kurulumda veri eksikliğini sıfır kabul etmeyin.

1. [Anomali görünümünde](https://learn.netdata.cloud/docs/dashboards-and-charts/tabs/anomalies) aynı zaman aralığında en çok sapan CPU, disk veya ağ metriklerini bulun.
2. [Uygulama gecikmesi ve hata oranını](monitoring.md) dağıtım ve bakım kayıtlarıyla karşılaştırın.
3. Kullanıcı etkisi varsa bulguya göre [CPU artışı](../runbooks/cpu-spike.md) veya [disk I/O](../runbooks/disk-io.md) adımlarını uygulayın. Anomali puanı tek başına saldırı kanıtı sayılmaz.
