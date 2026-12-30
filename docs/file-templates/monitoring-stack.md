# Monitoring Stack (Production Ready) 📊

Modern production ortamlarında **Prometheus + Grafana + Alertmanager + Node Exporter** kombinasyonu standart izleme temelidir. Bu şablon, sabitlenmiş imaj sürümleri, dosya tabanlı sırlar ve konteyner sertleştirmesi ile üretime hazır bir yapı sunar.

## Hardening Kararları

Bu stack host ve konteyner metriklerine erişir; bu nedenle dar yetki ve ağ izolasyonu kritiktir:

- Bütün arayüz ve tanılama portları yalnızca `127.0.0.1` loopback arayüzüne bağlanır; dış erişim gerekiyorsa reverse proxy + kimlik doğrulama veya SSH tüneli kullanılır.
- `:latest` etiketi kullanılmaz; tüm imajlar açık sürüm etiketiyle sabitlenir.
- Grafana yönetici parolası (`GF_SECURITY_ADMIN_PASSWORD__FILE` — **çift alt çizgi**), Alertmanager SMTP/webhook sırları (`smtp_auth_password_file`, `api_url_file`) ve exporter parolaları düz `environment` yerine Docker `secrets` dosyalarından okunur.
- `cAdvisor` host düzeyinde geniş erişim istediği için varsayılan başlatmada kapalıdır (`profiles: ["cadvisor"]`); konteyner metrikleri gerekmiyorsa etkinleştirmeyin.
- Prometheus'a `/var/run/docker.sock` bağlamayın; hedefleri sabit liste veya ayrı izole exporter'lar üzerinden toplayın.

---

## 🏗️ Klasör Yapısı

```text
/opt/monitoring/
├── docker-compose.yml
├── secrets/
│   ├── grafana_admin_password.txt
│   ├── alertmanager_smtp_password.txt
│   └── alertmanager_slack_webhook.txt
├── prometheus/
│   ├── prometheus.yml
│   ├── alerts.yml
│   └── data/
├── grafana/
│   ├── provisioning/
│   │   ├── datasources/
│   │   │   └── prometheus.yml
│   │   └── dashboards/
│   │       └── dashboard.yml
│   └── data/
└── alertmanager/
    ├── config.yml
    └── data/
```

---

## 🔐 Sır ve Dizin Hazırlığı

Yeni bir kurulumda veri dizinlerini ve sır dosyalarını ilgili konteyner kullanıcılarının (`65534:65534` Prometheus/Alertmanager, `472:472` Grafana) okuyabileceği şekilde hazırlayın. Sır dosyalarını Git dışında tutun.

```bash
set -Eeuo pipefail
umask 077

sudo install -d -m 755 /opt/monitoring
cd /opt/monitoring
mkdir -p prometheus/data grafana/data grafana/provisioning/datasources grafana/provisioning/dashboards alertmanager/data
install -d -m 700 secrets

# Grafana yönetici parolası (472:472)
(
  set -C
  openssl rand -hex 24 > secrets/grafana_admin_password.txt
)
sudo chown 472:472 secrets/grafana_admin_password.txt

# Alertmanager sırları (65534:65534) — satır sonu karakteri bırakmadan yazın
# Aşağıdaki değerleri kendi SMTP uygulama parolanız ve webhook URL'nizle doldurun:
(
  set -C
  printf '%s' 'REPLACE_WITH_SMTP_APP_PASSWORD' > secrets/alertmanager_smtp_password.txt
  printf '%s' 'https://hooks.slack.com/services/REPLACE/ME/WEBHOOK' > secrets/alertmanager_slack_webhook.txt
)
sudo chown 65534:65534 secrets/alertmanager_smtp_password.txt secrets/alertmanager_slack_webhook.txt

# Veri dizini sahiplikleri
sudo chown -R 65534:65534 prometheus/data alertmanager/data
sudo chown -R 472:472 grafana/data

sudo stat -c '%u:%g %a %n' secrets/*.txt
```

> [!NOTE]
> Alertmanager `smtp_auth_password_file` ve `api_url_file` okurken sondaki fazladan yeni satır karakteri kimlik doğrulama hatasına yol açabilir; bu nedenle sır dosyalarını `printf '%s'` ile yazın.

---

## 🐳 Docker Compose Dosyası

`/opt/monitoring/docker-compose.yml`:

```yaml
services:
  prometheus:
    image: prom/prometheus:v2.54.1
    user: "65534:65534"
    container_name: prometheus
    restart: unless-stopped
    command:
      - "--config.file=/etc/prometheus/prometheus.yml"
      - "--storage.tsdb.path=/prometheus"
      - "--storage.tsdb.retention.time=30d"
      - "--web.console.libraries=/etc/prometheus/console_libraries"
      - "--web.console.templates=/etc/prometheus/consoles"
      - "--web.enable-lifecycle"
    ports:
      - "127.0.0.1:9090:9090"
    volumes:
      - ./prometheus/prometheus.yml:/etc/prometheus/prometheus.yml:ro
      - ./prometheus/alerts.yml:/etc/prometheus/alerts.yml:ro
      - ./prometheus/data:/prometheus
    networks:
      - monitoring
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

  grafana:
    image: grafana/grafana:11.1.0
    user: "472:472"
    container_name: grafana
    restart: unless-stopped
    environment:
      GF_SECURITY_ADMIN_USER: admin
      GF_SECURITY_ADMIN_PASSWORD__FILE: /run/secrets/grafana_admin_password
      GF_USERS_ALLOW_SIGN_UP: "false"
      GF_SERVER_ROOT_URL: https://monitoring.example.com
    secrets:
      - grafana_admin_password
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - ./grafana/data:/var/lib/grafana
      - ./grafana/provisioning:/etc/grafana/provisioning:ro
    networks:
      - monitoring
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
      test: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:3000/api/health"]
      interval: 15s
      timeout: 5s
      retries: 3
      start_period: 30s

  node-exporter:
    image: prom/node-exporter:v1.8.2
    user: "65534:65534"
    container_name: node-exporter
    restart: unless-stopped
    command:
      - "--path.procfs=/host/proc"
      - "--path.sysfs=/host/sys"
      - "--path.rootfs=/rootfs"
      - "--collector.filesystem.mount-points-exclude=^/(sys|proc|dev|host|etc)($$|/)"
    ports:
      - "127.0.0.1:9100:9100"
    volumes:
      - /proc:/host/proc:ro
      - /sys:/host/sys:ro
      - /:/rootfs:ro,rslave
    networks:
      - monitoring
    pid: host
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

  alertmanager:
    image: prom/alertmanager:v0.28.0
    user: "65534:65534"
    container_name: alertmanager
    restart: unless-stopped
    command:
      - "--config.file=/etc/alertmanager/config.yml"
      - "--storage.path=/alertmanager"
    ports:
      - "127.0.0.1:9093:9093"
    secrets:
      - alertmanager_smtp_password
      - alertmanager_slack_webhook
    volumes:
      - ./alertmanager/config.yml:/etc/alertmanager/config.yml:ro
      - ./alertmanager/data:/alertmanager
    networks:
      - monitoring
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

  # İsteğe bağlı: Yalnızca konteyner içi metrik gerekiyorsa
  # `docker compose --profile cadvisor up -d` ile etkinleştirin.
  cadvisor:
    image: gcr.io/cadvisor/cadvisor:v0.49.1
    container_name: cadvisor
    profiles: ["cadvisor"]
    restart: unless-stopped
    ports:
      - "127.0.0.1:8080:8080"
    volumes:
      - /:/rootfs:ro
      - /var/run:/var/run:ro
      - /sys:/sys:ro
      - /var/lib/docker/:/var/lib/docker:ro
      - /dev/disk/:/dev/disk:ro
    networks:
      - monitoring
    read_only: true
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

secrets:
  grafana_admin_password:
    file: ./secrets/grafana_admin_password.txt
  alertmanager_smtp_password:
    file: ./secrets/alertmanager_smtp_password.txt
  alertmanager_slack_webhook:
    file: ./secrets/alertmanager_slack_webhook.txt

networks:
  monitoring:
    driver: bridge
```

> [!WARNING]
> **cAdvisor güvenlik notu:** `cadvisor` host dosya sistemini salt-okunur da olsa geniş biçimde okur (`/var/run`, `/var/lib/docker`). İhtiyacınız yoksa `--profile cadvisor` bayrağını kullanmayın ve servisi kapalı tutun.

---

## ⚙️ Prometheus Konfigürasyonu

`/opt/monitoring/prometheus/prometheus.yml`:

```yaml
global:
  scrape_interval: 15s
  evaluation_interval: 15s
  external_labels:
    cluster: "production"
    region: "eu-west-1"

alerting:
  alertmanagers:
    - static_configs:
        - targets:
            - alertmanager:9093

rule_files:
  - "alerts.yml"

scrape_configs:
  - job_name: "prometheus"
    static_configs:
      - targets: ["prometheus:9090"]

  - job_name: "node-exporter"
    static_configs:
      - targets: ["node-exporter:9100"]
        labels:
          instance: "production-server"

  # cAdvisor profilini etkinleştirdiyseniz açın:
  # - job_name: "cadvisor"
  #   static_configs:
  #     - targets: ["cadvisor:8080"]

  # Ek exporter kuruluysa ilgili hedefleri açın:
  # - job_name: "postgres"
  #   static_configs:
  #     - targets: ["postgres-exporter:9187"]
  #
  # - job_name: "redis"
  #   static_configs:
  #     - targets: ["redis-exporter:9121"]
  #
  # - job_name: "nginx"
  #   static_configs:
  #     - targets: ["nginx-exporter:9113"]
```

---

## 🚨 Alert Kuralları

`/opt/monitoring/prometheus/alerts.yml`:

```yaml
groups:
  - name: system_alerts
    interval: 30s
    rules:
      - alert: HighCPUUsage
        expr: 100 - (avg by(instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100) > 80
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "High CPU usage on {{ $labels.instance }}"
          description: "CPU usage is above 80% (current: {{ $value }}%)"

      - alert: HighMemoryUsage
        expr: (1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)) * 100 > 85
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "High memory usage on {{ $labels.instance }}"
          description: "Memory usage is above 85% (current: {{ $value }}%)"

      - alert: DiskSpaceLow
        expr: (node_filesystem_avail_bytes{fstype!~"tmpfs|overlay"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay"}) * 100 < 15
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "Low disk space on {{ $labels.instance }}"
          description: "Disk space is below 15% on {{ $labels.mountpoint }}"

      - alert: ServiceDown
        expr: up == 0
        for: 2m
        labels:
          severity: critical
        annotations:
          summary: "Service {{ $labels.job }} is down"
          description: "{{ $labels.instance }} has been down for more than 2 minutes"

      # cAdvisor etkinse konteyner yeniden başlama döngüsünü yakalar
      - alert: ContainerRestarting
        expr: changes(container_start_time_seconds{name!=""}[10m]) > 2
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Container {{ $labels.name }} is restarting frequently"
          description: "Container restarted more than 2 times in 10 minutes"

  - name: application_alerts
    interval: 30s
    rules:
      - alert: HighErrorRate
        expr: rate(http_requests_total{status=~"5.."}[5m]) > 0.05
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "High error rate on {{ $labels.instance }}"
          description: "Error rate is {{ $value }} req/s"

      - alert: SlowResponseTime
        expr: histogram_quantile(0.95, rate(http_request_duration_seconds_bucket[5m])) > 1
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Slow response time on {{ $labels.instance }}"
          description: "95th percentile is {{ $value }}s"
```

---

## 📧 Alertmanager Konfigürasyonu

`/opt/monitoring/alertmanager/config.yml`:

```yaml
global:
  resolve_timeout: 5m
  smtp_smarthost: "smtp.example.com:587"
  smtp_from: "alerts@example.com"
  smtp_auth_username: "alerts@example.com"
  smtp_auth_password_file: "/run/secrets/alertmanager_smtp_password"

route:
  group_by: ["alertname", "cluster", "service"]
  group_wait: 10s
  group_interval: 10s
  repeat_interval: 12h
  receiver: "default"
  routes:
    - matchers:
        - severity="critical"
      receiver: "critical-alerts"
      continue: true

    - matchers:
        - severity="warning"
      receiver: "warning-alerts"
      group_wait: 5m

receivers:
  - name: "default"
    email_configs:
      - to: "team@example.com"
        headers:
          Subject: "[MONITORING] {{ .GroupLabels.alertname }}"

  - name: "critical-alerts"
    email_configs:
      - to: "oncall@example.com"
        headers:
          Subject: "[CRITICAL] {{ .GroupLabels.alertname }}"
    slack_configs:
      - api_url_file: "/run/secrets/alertmanager_slack_webhook"
        channel: "#alerts"
        send_resolved: true
        title: "Critical Alert"
        text: "{{ range .Alerts }}{{ .Annotations.description }}{{ end }}"

  - name: "warning-alerts"
    email_configs:
      - to: "team@example.com"
        headers:
          Subject: "[WARNING] {{ .GroupLabels.alertname }}"

inhibit_rules:
  - source_matchers:
      - severity="critical"
    target_matchers:
      - severity="warning"
    equal: ["alertname", "instance"]
```

---

## 📊 Grafana Datasource Provisioning

`/opt/monitoring/grafana/provisioning/datasources/prometheus.yml`:

```yaml
apiVersion: 1

datasources:
  - name: Prometheus
    type: prometheus
    access: proxy
    url: http://prometheus:9090
    isDefault: true
    editable: false
```

Loki datasource ve Grafana Alloy kurulumu için [Merkezi Loglama](../how-to/centralized-logging.md) rehberini kullanın.

---

## 🚀 Başlatma ve Doğrulama (Deployment Verification)

Grafana ve Prometheus aynı özel ağdaysa [provisioning](https://grafana.com/docs/grafana/latest/administration/provisioning/) kaydında `access: proxy` ve `url: http://prometheus:9090` kullanın. Mevcut UID değerini koruyun. Explore içinde `up{job="node-exporter"}` sorgusunu çalıştırın. Güncel sıfır değeri geliyorsa Grafana sorgusu çalışmıştır. Prometheus Targets ekranında ilgili instance için son toplama hatasını araştırın.

Stack'i başlatmadan önce Compose dosyasını doğrulayın, ardından ayağa kaldırın:

```bash
cd /opt/monitoring
docker compose config --quiet
docker compose up -d --wait
```

Çalışan servisleri, yapılandırma sözdizimini, loopback sınırlarını ve sır izolasyonunu doğrulayın:

```bash
# 1. Tüm çekirdek servisler healthy olmalı
docker compose ps

# 2. Yalnızca 127.0.0.1 üzerinde dinleme yapılmalı
ss -ltnp | rg ':(3000|9090|9093|9100) '

# 3. Hazırlık (readiness) uç noktaları 200 dönmeli
curl -fsS http://127.0.0.1:9090/-/ready
curl -fsS http://127.0.0.1:9093/-/ready
curl -fsS http://127.0.0.1:3000/api/health

# 4. Prometheus ve Alertmanager yapılandırmaları geçerli olmalı
docker compose exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
docker compose exec -T prometheus promtool check rules /etc/prometheus/alerts.yml
docker compose exec -T alertmanager amtool check-config /etc/alertmanager/config.yml

# 5. Grafana ortam değişkenlerinde düz metin parola bulunmamalı
docker inspect grafana --format '{{json .Config.Env}}'
```

Beklenen sonuç:

- `docker compose ps` çıktısında `prometheus`, `grafana`, `node-exporter` ve `alertmanager` servisleri `healthy` görünmeli.
- `ss -ltnp` çıktısında `0.0.0.0` veya `[::]` yerine yalnızca `127.0.0.1` kayıtları yer almalı.
- `promtool` ve `amtool` doğrulamaları `SUCCESS` döndürmeli.
- `docker inspect grafana` çıktısında düz metin parola değil yalnızca `GF_SECURITY_ADMIN_PASSWORD__FILE=/run/secrets/grafana_admin_password` görünmeli.

---

## 🔗 Yerel Erişim URL'leri

| Servis | Yerel Adres | Kimlik Bilgisi |
| :--- | :--- | :--- |
| **Grafana** | `http://127.0.0.1:3000` | `admin` + `secrets/grafana_admin_password.txt` |
| **Prometheus** | `http://127.0.0.1:9090` | Yok (yalnızca loopback) |
| **Alertmanager** | `http://127.0.0.1:9093` | Yok (yalnızca loopback) |
| **Node Exporter** | `http://127.0.0.1:9100/metrics` | Yok (yalnızca loopback) |

---

## 📈 Önerilen Grafana Dashboard ID'leri

Grafana arayüzünde **Dashboards → Import** ekranından aşağıdaki topluluk panolarını içeri aktarabilirsiniz:

- **1860** — Node Exporter Full
- **3662** — Prometheus 2.0 Stats
- **10619** — Docker Container & Host Metrics (yalnızca `cadvisor` etkinse)
- **13639** — Loki Dashboard (merkezi loglama kuruluysa)

---

## 🔧 Ek Exporter Örnekleri (Sabit Sürüm + Dosya Sırları)

Ek exporter'lar yalnızca ilgili veritabanı/servis iç ağına ve `monitoring` ağına bağlanır; host üzerinde public port yayınlamaz (`expose` ile yalnızca Prometheus erişir).

### Postgres Exporter

```yaml
postgres-exporter:
  image: prometheuscommunity/postgres-exporter:v0.16.0
  user: "65534:65534"
  container_name: postgres-exporter
  restart: unless-stopped
  environment:
    DATA_SOURCE_URI: "postgres:5432/postgres?sslmode=disable"
    DATA_SOURCE_USER: "pg_exporter"
    DATA_SOURCE_PASS_FILE: "/run/secrets/postgres_exporter_password"
  secrets:
    - postgres_exporter_password
  expose:
    - "9187"
  networks:
    - monitoring
    - db_net
  cap_drop:
    - ALL
  security_opt:
    - no-new-privileges:true
  pids_limit: 64
  mem_limit: 128m
  cpus: 0.25
  logging:
    driver: json-file
    options:
      max-size: "10m"
      max-file: "3"
```

### Redis Exporter

```yaml
redis-exporter:
  image: oliver006/redis_exporter:v1.66.0
  user: "59000:59000"
  container_name: redis-exporter
  restart: unless-stopped
  environment:
    REDIS_ADDR: "redis://redis:6379"
    REDIS_PASSWORD_FILE: "/run/secrets/redis_exporter_password"
  secrets:
    - redis_exporter_password
  expose:
    - "9121"
  networks:
    - monitoring
    - redis_net
  cap_drop:
    - ALL
  security_opt:
    - no-new-privileges:true
  pids_limit: 64
  mem_limit: 128m
  cpus: 0.25
  logging:
    driver: json-file
    options:
      max-size: "10m"
      max-file: "3"
```

### Nginx Exporter

```yaml
nginx-exporter:
  image: nginx/nginx-prometheus-exporter:1.4.0
  user: "65534:65534"
  container_name: nginx-exporter
  restart: unless-stopped
  command:
    - "--nginx.scrape-uri=http://nginx:8080/stub_status"
  expose:
    - "9113"
  networks:
    - monitoring
    - proxy_net
  cap_drop:
    - ALL
  security_opt:
    - no-new-privileges:true
  pids_limit: 64
  mem_limit: 64m
  cpus: 0.25
  logging:
    driver: json-file
    options:
      max-size: "10m"
      max-file: "3"
```

---

## 📚 Referanslar

- [Prometheus Documentation](https://prometheus.io/docs/)
- [Grafana Documentation](https://grafana.com/docs/)
- [Node Exporter](https://github.com/prometheus/node_exporter)
- [Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/)
