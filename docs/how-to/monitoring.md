# Sunucuyu ve uygulamayı izleme

Bir kullanıcı “sayfa açılmıyor” dediğinde önce isteğin nerede kesildiğini bulun. Nginx çalışırken uygulama yanıt vermeyebilir. Metrik toplayıcıya erişilemiyorsa uygulama yine de çalışıyor olabilir.

## Önce kullanıcı isteğini izleyin

**Dene** içindeki `web-01` üzerinde Nginx kendi `/healthz` yoluna yanıt verir. Uygulama yalnızca `127.0.0.1:4000` adresinde dinler. Üretimde servis adını ve yolları kendi [sağlık sözleşmenizle](../ai-dev/app-contracts.md) eşleştirin.

```bash
systemctl is-active nginx
systemctl is-active app
curl -fsS http://127.0.0.1/healthz
curl -fsS http://127.0.0.1:4000/healthz
```

Yalnız sanal oturumda uygulamayı durdurun. Nginx aynı yanıtı verirken ikinci bağlantı reddedilir. Son komutun çıkış kodunu hemen okuyun.

```bash
sudo systemctl stop app
curl -fsS http://127.0.0.1/healthz
curl -fsS http://127.0.0.1:4000/healthz
echo $?
```

`curl` için `7` bağlantının kurulamadığını gösterir. Günlüğü inceleyip uygulamayı geri alın. Dışarıdan erişimi ayrıca alan adı, TLS ve gerçek bir kullanıcı işlemi üzerinden sınayın.

```bash
sudo journalctl -u app -b -n 20 --no-pager
sudo systemctl start app
systemctl is-active app
curl -fsS http://127.0.0.1:4000/healthz
```

## Kaynak baskısını kontrol edin

```bash
df -Th /
free -h
vmstat 1 5
sudo ss -lntup
```

Diskte kullanılabilir alanı ve bellekte `available` sütununu kontrol edin. `vmstat` ilk satırda açılıştan beri ortalamaları verir. Sonraki örneklerde `si/so` ile swap hareketine, `wa` ile I/O beklemesine bakın. Aynı zaman aralığını [Netdata](netdata.md) ve [merkezi kayıtlarla](centralized-logging.md) karşılaştırın.

## Node Exporter’ı loopback ile sınırlandırın

Bu örnekte Prometheus ve [Node Exporter](https://prometheus.io/docs/guides/node-exporter/) aynı host ağında çalışır. [Compose kurulumunda](monitoring-stack.md) özel ağdaki servis adını kullanın. İki yöntemi aynı porta kurmayın.

Gerçek makinede kurulumdan **önce** dışarıdan 9100/TCP erişimini engelleyin ve paket kurulurken servisin otomatik başlamasını dağıtım politikanızla önleyin. Dene, loopback ayarı önceden sağlanmış Ubuntu 24.04 örneğidir.

```bash
sudo apt-get update
sudo apt-get install -y prometheus-node-exporter
sudo cat /etc/default/prometheus-node-exporter
sudo nano /etc/default/prometheus-node-exporter
```

Ubuntu paketinde `systemctl cat prometheus-node-exporter` ile kullanılan `EnvironmentFile` ve `ExecStart` satırlarını doğrulayın. Mevcut seçenekleri koruyun. Dene yalnız bu satırı tanır.

```ini
ARGS="--web.listen-address=127.0.0.1:9100"
```

```bash
sudo systemctl restart prometheus-node-exporter
systemctl is-active prometheus-node-exporter
ss -H -lnt 'sport = :9100'
curl -fsS http://127.0.0.1:9100/metrics | grep '^node_memory_MemTotal_bytes '
```

Yerel adres sütununda yalnız `127.0.0.1:9100` ve metrikte bayt cinsinden toplam bellek bekleyin. Eşleşme yoksa önce `curl` hatasını inceleyin. Hat sonunda görülen kod varsayılan Bash ayarında `grep` işlemine aittir. Yanlış dinleyici varsa servisi durdurun, güvenli ayarı geri yükleyin ve kontrolleri yineleyin.

```bash
sudo systemctl enable prometheus-node-exporter
systemctl is-enabled prometheus-node-exporter
```

Aynı host üzerindeki Prometheus için örnek bölüm aşağıdadır. JSON döndüren sağlık yolunu metrik kaynağı olarak eklemeyin.

```yaml
scrape_configs:
  - job_name: node
    static_configs:
      - targets: ["127.0.0.1:9100"]
```

## Alarmı kullanıcı etkisiyle eşleştirin

| Sinyal | İlk kontrol | Karar |
| --- | --- | --- |
| [`up{job="node"} == 0`](https://prometheus.io/docs/concepts/jobs_instances/) | Son toplama hatası, adres ve exporter servisi | Host kesintisi demeden önce ayrı bir kaynaktan erişimi sınayın. |
| [`probe_success == 0`](https://prometheus.io/docs/guides/multi-target-exporter/) | Dış HTTP kontrolünde DNS, TLS ve beklenen yanıt | Kritik kullanıcı işlemi de başarısızsa nöbetçiyi çağırın. |
| p95 gecikmesi veya 5xx oranı yükseliyor | İstek hacmi, son sürüm, bağımlılıklar | SLO ve trafikle uyumlu bir süre boyunca devam ederse müdahale edin. |
| Disk azalıyor | Büyüme hızı ve tahmini dolma zamanı | [Disk müdahalesini](../runbooks/disk-full.md) planlayın. |

Eşikleri normal trafik ve bakım dönemleriyle karşılaştırın. Kontrollü test alarmını ve düzelmesini alıcıda doğrulayın. İzleme aynı host üzerindeyse host kaybını haber verecek bağımsız bir kontrol de kurun.
