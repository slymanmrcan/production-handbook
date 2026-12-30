# Prometheus, Grafana ve Alertmanager ile izleme

Prometheus hedeflerden metrik toplar ve kuralları değerlendirir. Grafana bu verileri sorgular. Alertmanager alarmları gruplar ve yapılandırılmış alıcılara yollar. İzleme sunucusunun kaybını fark etmek için ayrıca [dışarıdan kontrol](monitoring.md) kurun.

## Hedef eklemeyi prova edin

**Dene** içinde servisler çalışıyor. `~/prometheus` dizini Prometheus'a bağlı. Başlangıç dosyasında yalnız toplama aralığı var. Üretim yapılandırması aşağıdaki ayrı örnektir. Önce [hazır olma](https://prometheus.io/docs/prometheus/latest/management_api/) durumuyla [hedef listesini](https://prometheus.io/docs/prometheus/latest/querying/api/#targets) karşılaştırın. İlk sorguda `node` yoktur. `jq -e` sonuç üretmediği için çıkış kodu 4 olur.

```bash
curl -fsS -o /dev/null http://127.0.0.1:9090/-/ready
curl -fsS -o /dev/null http://127.0.0.1:9093/-/ready
curl -fsS http://127.0.0.1:3001/api/health | jq -er '.database'
curl -fsS http://127.0.0.1:9090/api/v1/targets | jq -er '.data.activeTargets[] | select(.labels.job == "node") | .scrapeUrl, .health'
echo $?
```

```bash
cp -n prometheus/prometheus.yml prometheus.before
nano prometheus/prometheus.yml
```

Sanal dosyanın tamamını aşağıdakiyle değiştirin. Konteynerde `127.0.0.1` o konteyneri gösterir. Diğer servise DNS adıyla ulaşın.

```yaml
global:
  scrape_interval: 15s
scrape_configs:
  - job_name: node
    static_configs:
      - targets: ["node-exporter:9100"]
```

Dene iki örneğin YAML yapısını denetler. Gerçek `promtool` kontrolünü ayrıca çalıştırın. Dosyayı kaydetmek çalışan ayarı değiştirmez. Son kaydı kontrol ettikten sonra `SIGHUP` gönderin.

```bash
docker compose exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
docker compose kill -s SIGHUP prometheus
sleep 16
curl -fsS http://127.0.0.1:9090/api/v1/targets | jq -er '.data.activeTargets[] | select(.labels.job == "node") | .scrapeUrl, .health'
```

### Toplama hatasını ve geri dönüşü sınayın

Yalnız Dene içinde exporter'ı durdurun. `sleep 16` bir toplama turunu ilerletir. İlk toplamadan önce `unknown` görülebilir. Gerçekte `lastScrape` zamanının değişmesini bekleyip `lastError` alanını inceleyin. Prometheus hazır kalabilirken hedef `down` olur. Kısa kesinti, aşağıdaki iki dakikalık alarmı tetiklemek için yeterli değildir.

```bash
docker compose stop node-exporter
sleep 16
curl -fsS -o /dev/null http://127.0.0.1:9090/-/ready
curl -fsS http://127.0.0.1:9090/api/v1/targets | jq -er '.data.activeTargets[] | select(.labels.job == "node") | .scrapeUrl, .health'
```

```bash
docker compose start node-exporter
sleep 16
curl -fsS http://127.0.0.1:9090/api/v1/targets | jq -er '.data.activeTargets[] | select(.labels.job == "node") | .scrapeUrl, .health'
```

Önce `up` sonucunu doğrulayın. Ardından sadece provada başlangıç dosyasına dönün. Hedef listeden çıkar. Hedefin hiç tanımlanmaması `up == 0` alarmı üretmez.

```bash
cp prometheus.before prometheus/prometheus.yml
docker compose exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
docker compose kill -s SIGHUP prometheus
curl -fsS http://127.0.0.1:9090/api/v1/targets | jq -er '.data.activeTargets[] | select(.labels.job == "node") | .scrapeUrl, .health'
```

## Yeni bir test ortamını hazırlayın

Buradan itibaren gerçek Docker Engine 28+ ve Compose v2 kullanın. [Port eşlemelerini](../architecture/port-strategy.md), [Prometheus bileşenlerinin sürümlerini](https://prometheus.io/download/) ve [Grafana imajını](https://grafana.com/grafana/download?edition=oss&platform=docker) dağıtımdan önce doğrulayın. Mevcut verilerle sürüm yükseltmeden önce geçiş notlarını inceleyin ve geri yüklenebilir bir kopya alın.

İlk kurulumda aşağıdaki betiği root olarak çalıştırın. Dosya zaten varsa betik durur. `472` UID değerini ve secret erişimini kullandığınız imajda doğrulayın. Parolayı kasada saklayın. Mevcut Grafana veritabanının yönetici parolası bu dosyayı değiştirmekle yenilenmez.

```bash title="İlk kurulumda dizinler ve Grafana secret dosyası" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
install -d -m 0755 /opt/monitoring/{prometheus,alertmanager,grafana/provisioning/datasources}
install -d -m 0700 /opt/monitoring/secrets
cd /opt/monitoring
umask 077
set -C
openssl rand -hex 24 > secrets/grafana_admin_password.txt
chown 472:472 secrets/grafana_admin_password.txt
stat -c '%u:%g %a %n' secrets/grafana_admin_password.txt
```

## Compose dosyası

`/opt/monitoring/compose.yaml` dosyasını oluşturun. Yapılandırma dizinlerini salt okunur bağlayın. Bu dizinlerin altındaki YAML dosyaları, ilgili servis UID’si tarafından okunabilmelidir. Secret dosyalarını bu dizinlere koymayın.

```yaml
services:
  prometheus:
    image: prom/prometheus:v3.13.7
    user: "65534:65534"
    container_name: prometheus
    restart: unless-stopped
    ports:
      - "127.0.0.1:9090:9090"
    command:
      - --config.file=/etc/prometheus/prometheus.yml
      - --storage.tsdb.path=/prometheus
    volumes:
      - ./prometheus:/etc/prometheus:ro
      - prometheus-data:/prometheus
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    pids_limit: 256
    mem_limit: 1g
    cpus: 1.0
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    healthcheck:
      test: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:9090/-/ready"]
      interval: 15s
      timeout: 5s
      retries: 3
      start_period: 20s

  alertmanager:
    image: prom/alertmanager:v0.35.1
    user: "65534:65534"
    container_name: alertmanager
    restart: unless-stopped
    ports:
      - "127.0.0.1:9093:9093"
    command:
      - --config.file=/etc/alertmanager/alertmanager.yml
      - --storage.path=/alertmanager
    volumes:
      - ./alertmanager:/etc/alertmanager:ro
      - alertmanager-data:/alertmanager
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    pids_limit: 128
    mem_limit: 256m
    cpus: 0.5
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    healthcheck:
      test: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:9093/-/ready"]
      interval: 15s
      timeout: 5s
      retries: 3
      start_period: 15s

  grafana:
    image: grafana/grafana:13.4.1
    user: "472:472"
    container_name: grafana
    restart: unless-stopped
    ports:
      - "127.0.0.1:3001:3000"
    environment:
      GF_SECURITY_ADMIN_USER: admin
      GF_SECURITY_ADMIN_PASSWORD__FILE: /run/secrets/grafana_admin_password
      GF_USERS_ALLOW_SIGN_UP: "false"
    secrets:
      - grafana_admin_password
    volumes:
      - grafana-data:/var/lib/grafana
      - ./grafana/provisioning:/etc/grafana/provisioning:ro
    depends_on:
      prometheus:
        condition: service_healthy
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    pids_limit: 256
    mem_limit: 512m
    cpus: 1.0
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    healthcheck:
      test: ["CMD", "curl", "-fsS", "-o", "/dev/null", "http://127.0.0.1:3000/api/health"]
      interval: 15s
      timeout: 5s
      retries: 3
      start_period: 30s

  node-exporter:
    image: prom/node-exporter:v1.13.1
    user: "65534:65534"
    container_name: node-exporter
    restart: unless-stopped
    command:
      - --path.rootfs=/host
      - --web.listen-address=:9100
    volumes:
      - /:/host:ro,rslave
    expose: ["9100"]
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    pids_limit: 128
    mem_limit: 128m
    cpus: 0.5
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    healthcheck:
      test: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:9100/metrics"]
      interval: 15s
      timeout: 5s
      retries: 3
      start_period: 10s

secrets:
  grafana_admin_password:
    file: ./secrets/grafana_admin_password.txt

volumes:
  prometheus-data:
  alertmanager-data:
  grafana-data:
```

[Node Exporter](https://github.com/prometheus/node_exporter#docker) için `/:/host:ro,rslave` geniş okuma erişimi verir. Yalnız güvendiğiniz imajı kullanın. Bu örnek host PID veya ağ ad alanını paylaşmaz. Ağ ve süreç ölçümlerini host ile karşılaştırmadan host metriği saymayın. Bu erişim uygun değilse [yerel paketle](monitoring.md) kurulum yapın.

## Prometheus hedefleri

`/opt/monitoring/prometheus/prometheus.yml`:

```yaml
global:
  scrape_interval: 15s
  evaluation_interval: 15s

rule_files:
  - /etc/prometheus/rules.yml

alerting:
  alertmanagers:
    - static_configs:
        - targets:
            - alertmanager:9093

scrape_configs:
  - job_name: prometheus
    static_configs:
      - targets: ["prometheus:9090"]

  - job_name: node
    static_configs:
      - targets: ["node-exporter:9100"]
```

## Alarm kuralları

`/opt/monitoring/prometheus/rules.yml`:

```yaml
groups:
  - name: host-alerts
    rules:
      - alert: NodeScrapeFailed
        expr: up{job="node"} == 0
        for: 2m
        labels:
          severity: critical
        annotations:
          summary: "Node scrape failed"
          description: "Node exporter target is unreachable."

      - alert: HighCpuUsage
        expr: 1 - avg by (instance) (rate(node_cpu_seconds_total{job="node",mode="idle"}[5m])) > 0.80
        for: 10m
        labels:
          severity: warning
        annotations:
          summary: "High CPU usage"
          description: "CPU usage is above 80 percent for 10 minutes."

      - alert: LowDiskSpace
        expr: (node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay"}) < 0.15
        for: 10m
        labels:
          severity: warning
        annotations:
          summary: "Low disk space"
          description: "Filesystem free space is below 15 percent."

      - alert: MemoryPressure
        expr: (1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)) > 0.90
        for: 10m
        labels:
          severity: warning
        annotations:
          summary: "Memory pressure"
          description: "Memory usage is above 90 percent."
```

Eşikleri iş yüküne göre ayarlayın. `node` için toplama sorunu ile hedefin tamamen kaybolmasını ayrı izleyin. Tek hedefli bu örnekte `absent(up{job="node"})` ikinci durumu yakalayabilir.

## Alarm yönlendirmesi

`/opt/monitoring/alertmanager/alertmanager.yml`:

```yaml
global:
  resolve_timeout: 5m

route:
  receiver: default
  group_by: ["alertname", "instance"]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h

receivers:
  - name: default
    # Test alıcısı bildirim göndermez.
```

**Bu alıcı bildirim göndermez.** Üretime geçmeden önce [alıcıya](https://prometheus.io/docs/alerting/latest/configuration/) yetkili bir kanal ekleyin. Kimlik bilgilerini dosyadan okutun. Test alarmının doğru ekibe ulaştığını ve `send_resolved` açıksa düzelme kaydının aynı olayla eşleştiğini doğrulayın.

## Grafana veri kaynağı

`/opt/monitoring/grafana/provisioning/datasources/prometheus.yml`:

```yaml
apiVersion: 1

datasources:
  - name: Prometheus
    type: prometheus
    access: proxy
    url: http://prometheus:9090
    isDefault: true
```

## Gerçek kurulumu doğrulayın

Yetkili yönetim oturumunda Compose dosyasını ve iki uygulamanın ayarlarını ayrı ayrı doğrulayın. Bu örnek yalnız `prometheus` ve `node` hedeflerini tanımlar.

```bash title="Test sunucusunda kurulum ve doğrulama" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
cd /opt/monitoring
docker compose config --quiet
docker compose run --rm --no-deps --entrypoint /bin/promtool prometheus check config /etc/prometheus/prometheus.yml
docker compose run --rm --no-deps --entrypoint /bin/amtool alertmanager check-config /etc/alertmanager/alertmanager.yml
docker compose up -d --wait
docker compose ps
curl -fsS http://127.0.0.1:9090/api/v1/targets | jq -e '.data.activeTargets[] | {scrapeUrl,health,lastScrape,lastError}'
curl -fsS http://127.0.0.1:9090/api/v1/rules | jq -e '.data.groups[] | select(.name == "host-alerts") | .name'
```

İki hedefte de `up` durumunu ve ilerleyen `lastScrape` zamanını görmeden tamamlandı saymayın. Grafana Explore üzerinden `up{job="node"}` sorgusunu da çalıştırın. Grafana’nın kendi veritabanı sağlıklı olsa bile Prometheus bağlantısı hatalı olabilir.

Hata halinde `docker compose logs --tail 50 prometheus` ile ilk hatayı bulun. Önceki uyumlu yapılandırmayı ve imaj sürümlerini geri alın. Gerekirse yedekten ayrı volume oluşturun. Doğrulamaları ve bildirim provasını tekrarlayın. Veri volume’lerini silmeyin.
