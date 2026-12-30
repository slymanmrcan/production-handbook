# Merkezi Loglama (Loki + Grafana Alloy)

Grafana Alloy, journal ve seçili dosya loglarını Loki'ye gönderir. Operatör Grafana üzerinden SSH, Nginx ve uygulama olaylarını host adı ve zaman aralığıyla sorgular. Güvenlik incelemesinde kayıtları kaynak sunucudan ayrı, erişimi sınırlı bir hedefte saklayın.

## Yerel kaydı Loki’de bulun

**Dene** içinde Loki ve Alloy çalışıyor. Alloy dosyası başlangıçta yalnızca `loki.write "local"` alıcısını içerir. Sanal journal izni hazırdır. Önce bir kayıt üretin. İki hazır olma kontrolü de sessizce geçse bile ilk [Loki sorgusu](https://grafana.com/docs/loki/latest/reference/loki-http-api/#query-logs-within-a-range-of-time) sonuç üretmez. `jq -e` çıkış kodu 4 olur.

```bash
curl -fsS -o /dev/null http://127.0.0.1:3100/ready
curl -fsS -o /dev/null http://127.0.0.1:12345/-/ready
logger -t handbook-log-test prova-052
journalctl -t handbook-log-test -n 5 -o cat --no-pager
curl -fsSG http://127.0.0.1:3100/loki/api/v1/query_range --data-urlencode 'query={job="systemd-journal"} |= "prova-"' | jq -er '.data.result[].values[][1]'
echo $?
```

```bash
sudo cp -n /etc/alloy/config.alloy /root/alloy.before
sudo nano /etc/alloy/config.alloy
```

Alıcının altına yalnız bu kaynağı ekleyin. Bu kısa örnekte tek makine bulunur. Gerçek kurulumda aşağıdaki `host` etiketli örneği kullanın.

```alloy
loki.source.journal "local" {
  labels = {job = "systemd-journal"}
  forward_to = [loki.write.local.receiver]
}
```

[Alloy doğrulamasını](https://grafana.com/docs/alloy/latest/reference/cli/validate/) servis hesabıyla yapın. Dene yalnız başlangıç dosyasını ve bu eklemeyi tanır. `sleep 5` sanal aktarımı ilerletir. İlk okumada önceki işaret de pencereye dahildir. Gerçek ortamda konum kaydı, geçmiş okuma sınırı ve gönderim gecikmesi değişebilir.

```bash
sudo -u alloy alloy validate /etc/alloy/config.alloy
sudo systemctl restart alloy
logger -t handbook-log-test prova-053
sleep 5
curl -fsSG http://127.0.0.1:3100/loki/api/v1/query_range --data-urlencode 'query={job="systemd-journal"} |= "prova-"' | jq -er '.data.result[].values[][1]'
```

### Geri dönüşü sınayın

Yalnız provada önceki dosyayı geri alın. `prova-054` yerel günlükte görünmeli. Loki’de önceki iki kayıt kalmalı, yenisi görünmemeli.

```bash
sudo cp /root/alloy.before /etc/alloy/config.alloy
sudo -u alloy alloy validate /etc/alloy/config.alloy
sudo systemctl restart alloy
logger -t handbook-log-test prova-054
sleep 5
journalctl -t handbook-log-test -n 5 -o cat --no-pager
curl -fsSG http://127.0.0.1:3100/loki/api/v1/query_range --data-urlencode 'query={job="systemd-journal"} |= "prova-"' | jq -er '.data.result[].values[][1]'
```

## Gerçek sunucuda journal saklama

`/etc/systemd/journald.conf.d/60-retention.conf` dosyasına yazın. Dizin yoksa önce oluşturun.

```ini
[Journal]
Storage=persistent
SystemMaxUse=1G
MaxRetentionSec=7day
Compress=yes
```

```bash title="Journal saklama ayarı · gerçek ortam" frame="code"
sudo systemctl restart systemd-journald
sudo journalctl --flush
sudo journalctl --disk-usage
sudo journalctl --list-boots
```

Yerel saklamayı disk kapasitesine göre ayarlayın. Boyut sınırı dolarsa yedi günlük geçmiş kalmayabilir. Merkezi hedefte ayrı bir saklama süresi belirleyin. Olay kapsamındaki kayıtları bu süreden bağımsız koruyun.

## Loki kurulumu

[Docker Engine 28+](../architecture/port-strategy.md) ve Compose v2 kullanın. Bu tek düğümlü örnekte Loki `/opt/logging` altında çalışır. HTTP portu yalnızca host üzerinden loopback'e yayınlanır. Loki kendi başına kimlik doğrulaması sağlamaz. Aynı Docker ağına katılan servisler de Loki'ye erişebilir. Ağa yalnızca güvendiğiniz servisleri bağlayın. [Loki kimlik doğrulama belgeleri](https://grafana.com/docs/loki/latest/operations/authentication/)

`/opt/logging/docker-compose.yml`:

```yaml
services:
  loki:
    image: grafana/loki:3.7.11
    user: "10001:10001"
    restart: unless-stopped
    ports:
      - "127.0.0.1:3100:3100"
    command: ["-config.file=/etc/loki/config.yml"]
    volumes:
      - ./loki/config.yml:/etc/loki/config.yml:ro
      - loki-data:/loki
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    cpus: 1.0
    mem_limit: 1g
    pids_limit: 128
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    healthcheck:
      test: ["CMD", "/usr/bin/loki", "-health", "-health.url=http://127.0.0.1:3100/ready"]
      start_period: 60s
      interval: 30s
      timeout: 5s
      retries: 3

volumes:
  loki-data:
```

`/opt/logging/loki/config.yml`:

```yaml
auth_enabled: false

server:
  http_listen_port: 3100
  grpc_listen_address: 127.0.0.1

common:
  instance_addr: 127.0.0.1
  path_prefix: /loki
  storage:
    filesystem:
      chunks_directory: /loki/chunks
      rules_directory: /loki/rules
  replication_factor: 1
  ring:
    kvstore:
      store: inmemory

schema_config:
  configs:
    - from: "2024-01-01"
      store: tsdb
      object_store: filesystem
      schema: v13
      index:
        prefix: index_
        period: 24h

limits_config:
  retention_period: 168h

compactor:
  working_directory: /loki/compactor
  retention_enabled: true
  delete_request_store: filesystem
```

```bash title="Loki yapılandırması ve ilk başlatma · gerçek ortam" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
cd /opt/logging
docker compose config --quiet
docker compose run --rm --no-deps loki -config.file=/etc/loki/config.yml -verify-config=true
docker compose up -d --wait loki
docker compose ps loki
curl -fsS http://127.0.0.1:3100/ready
```

Mevcut Loki kurulumunu yükseltiyorsanız önce yapılandırma ve volume yedeğini alın. Tarihsel `schema_config` girişlerini ve mevcut volume eşlemesini koruyun. Mevcut sürümden yükseltme adımlarını test ortamında uygulayıp geçmiş logları sorgulayın. [Loki yükseltme belgeleri](https://grafana.com/docs/loki/latest/setup/upgrade/)

## Grafana Alloy kurulumu

[Grafana'nın imzalı APT deposu üzerinden Alloy'u](https://grafana.com/docs/alloy/latest/set-up/install/linux/) kaynak host'a systemd servisi olarak kurun. `id alloy` ile servis hesabının journal okuma gruplarını doğrulayın. Journal erişimi yoksa `sudo usermod -aG systemd-journal alloy` ile gerekli grubu ekleyin ve servisi yeniden başlatın. Nginx ve uygulama logları için yalnızca ilgili dosya ve dizinlere okuma erişimi verin. [Alloy izin belgeleri](https://grafana.com/docs/grafana-cloud/send-data/alloy/access_permissions/linux/)

Mevcut dosyayı yedekleyin. `/etc/alloy/config.alloy` içine aşağıdaki bileşenleri ekleyin. [Alloy HTTP sunucusunu](https://grafana.com/docs/alloy/latest/reference/http/) yalnız loopback üzerinde tutun. Örnek URL, Loki'nin aynı makinede olduğu kurulum içindir. Sunucu dışına log göndermek için hedefte yetkilendirme yapan HTTPS reverse proxy veya özel ağ üzerinden korumalı bir log ucu kullanın. Gerekli token'ı dosyadan okutun. [Alloy hedef ve kimlik doğrulama ayarları](https://grafana.com/docs/alloy/latest/reference/components/loki/loki.write/)

```alloy
loki.relabel "journal" {
  forward_to = []

  rule {
    source_labels = ["__journal__systemd_unit"]
    target_label  = "unit"
  }
}

loki.source.journal "host" {
  labels        = { job = "systemd-journal", host = constants.hostname }
  max_age       = "24h"
  relabel_rules = loki.relabel.journal.rules
  forward_to    = [loki.write.logs.receiver]
}

loki.source.file "web" {
  targets = [
    { __path__ = "/var/log/nginx/*.log", job = "nginx", host = constants.hostname },
    { __path__ = "/var/log/app/*.log", job = "app", host = constants.hostname },
  ]
  forward_to = [loki.write.logs.receiver]

  file_match {
    enabled = true
  }
}

loki.write "logs" {
  endpoint {
    url = "http://127.0.0.1:3100/loki/api/v1/push"
  }
}
```

Uygulamanız systemd üzerinden journal'a yazıyorsa `loki.source.journal` bu kayıtları zaten toplar. Aynı kayıtları ayrıca dosyadan göndermeyin. Dosya logları yoksa veya kullanılmıyorsa ilgili `targets` satırını çıkarın.

Doğrulama başarısızsa durun. Önceki dosyaya dönüp aynı denetimleri tekrarlayın.

```bash title="Alloy kurulumu · gerçek ortam" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
sudo -u alloy alloy validate /etc/alloy/config.alloy
sudo systemctl enable alloy
sudo systemctl restart alloy
sudo journalctl -u alloy -n 50 --no-pager
curl -fsS http://127.0.0.1:12345/-/ready
```

### Promtail'den geçiş

Promtail 2 Mart 2026'da kullanım ömrünü tamamladı. Mevcut config ve position dosyalarını saklayın. [Grafana'nın geçiş rehberi](https://grafana.com/docs/alloy/latest/set-up/migrate/from-promtail/) ile mevcut config'i dönüştürün. Geçiş saatini kaydedin, aynı kaynağı iki toplayıcının eş zamanlı göndermesini önleyin ve kesim öncesi/sonrası logların geldiğini doğrulayın. Eski loki volume'ünü koruyun.

## Grafana ve uçtan uca doğrulama

İki host aynı mesajı ürettiğinde Grafana Explore zaman aralığını UTC deneme penceresine daraltın. [LogQL satır filtresi](https://grafana.com/docs/loki/latest/query/log_queries/) öncesinde kaynağı seçin.

```text
{job="systemd-journal",host="web-01"} |= "prova-052"
```

Tek akışlı laboratuvar örneğinde `smoke.curl` yalnız aşağıdaki yerel sorguyu içerir. Güvenilir dosyayı inceleyin. Başka bir kaynaktan gelen curl ayarlarını çalıştırmayın.

```text
get
url = "http://127.0.0.1:3100/loki/api/v1/query_range"
data-urlencode = "query={job=\"systemd-journal\"} |= \"prova-052\""
```

`event.jq` için `.data.result[0] | .stream.host, .values[0][1]` kullanıldığında `curl -fsS --config smoke.curl | jq -r -f event.jq` ilk akışın host ve mesajını gösterir.

Aynı aralığın `query_range` yanıtı `filtered.json` olarak saklandıysa `jq -r '.data.result[].stream.host' filtered.json | sort -u` ile tüm akışların host etiketlerini kontrol edin. Yalnız ilk akışı incelemek diğer kaynaklardaki eşleşmeleri gizler. Tekil işareti ve zamanı yerel journal ile karşılaştırın.

Grafana host üzerinde çalışıyorsa Loki datasource URL'si `http://127.0.0.1:3100` olabilir. Grafana bir container ise Loki ile güvenilir bir Docker ağını paylaşmalı veya yetkili HTTPS log hedefine erişmelidir. Aynı ağdaysa `http://loki:3100` kullanılabilir.

```bash title="Host ve hedef doğrulaması · gerçek ortam" frame="code"
logger -t handbook-log-test "loki smoke test from $(hostname) $(date -u +%FT%TZ)"
journalctl -t handbook-log-test -n 5 --no-pager
curl -fsS http://127.0.0.1:3100/ready
curl -fsS http://127.0.0.1:12345/-/ready
sudo ss -lntp '( sport = :3100 or sport = :12345 )'
```

Grafana Explore'da `{job="systemd-journal"} |= "loki smoke test"` sorgusuyla test kaydının doğru host'tan ulaştığını doğrulayın. Ardından `{job="systemd-journal", unit="ssh.service"}` ve varsa `{job="nginx"}` ile gerçek kaynakları doğrulayın. Test kaydı görünmüyorsa Alloy journal'ında izin hatalarına ve Loki gönderim hatalarına bakın.

Loki'nin yalnızca beklenen loopback adresinden yayınlandığını Docker port listesinde de doğrulayın. Üretim için hedefin kaynak host'tan bağımsızlığını, saklama süresini ve erişim yetkilerini ayrıca kontrol edin.
