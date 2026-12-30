# Docker Compose Detaylı Rehber

Docker Compose, çoklu container uygulamalarını tanımlamak ve çalıştırmak için kullanılan güçlü bir araçtır. Bu rehber, temel kullanımdan production-grade konfigürasyonlara kadar her şeyi kapsar.

> [!IMPORTANT]
> **Docker Compose V1 vs V2:**
>
> - **V1 (Eski):** `docker-compose` (Python, deprecated) ❌
> - **V2 (Yeni):** `docker compose` (Go, Docker CLI plugin) ✅
>
> Bu rehber **Compose V2** syntax'ını kullanır. V1 artık deprecated, V2 kullanın!

## 1. Docker Compose Nedir? 🤔

**Kısa Cevap:** Docker Compose, birden fazla container'ı tek bir YAML dosyasıyla yönetmenizi sağlar.

**Uzun Cevap:** Modern uygulamalar genellikle tek bir servisten oluşmaz:

- Web uygulaması (Frontend)
- API (Backend)
- Veritabanı (PostgreSQL, MySQL)
- Cache (Redis)
- Reverse Proxy (Nginx)
- Monitoring (Prometheus, Grafana)

Tüm bunları elle (`docker run ...`) yönetmek kabus olur. Compose, tüm bu servisleri **tek bir dosyada** tanımlamanızı ve **tek bir komutla** yönetmenizi sağlar.

---

## 2. Temel Yapı ve Syntax 📝

### 2.1. Minimal Örnek

Aşağıdaki eğitim kesitlerinde yalnızca ilgili alanlar gösterilir. Çalışan bir sistem için [Compose şablonunu](../file-templates/docker-compose.md) ve her servisin güvenlik, sağlık, log ve kaynak ayarlarını birlikte kullanın. Compose v2 dosyasına `version` alanı eklemek gerekmez.

```yaml
services:
  web:
    image: nginxinc/nginx-unprivileged:1.28-alpine
    expose: ["8080"]
```

### 2.2. Gerçek Dünya Örneği (Full-Stack App)

Proxy ve uygulama aynı Docker ağındaysa tarayıcı API’ye aynı alan adındaki `/api` yolundan ulaşır. Yolu proxy, `backend:5000` hedefine iletir. Servis adları yalnızca ortak Docker ağında çözümlenir.

```yaml
services:
  proxy:
    image: nginxinc/nginx-unprivileged:1.28-alpine
    ports: ["80:8080", "443:8443"]
    networks: [frontend_net]
    volumes:
      - ./default.conf:/etc/nginx/conf.d/default.conf:ro
      - ./certs:/etc/nginx/certs:ro
  frontend:
    build: ./frontend
    expose: ["3000"]
    networks: [frontend_net]
  backend:
    build: ./backend
    expose: ["5000"]
    networks: [frontend_net, backend_net]
    environment:
      DB_HOST: db
      DB_USER: app
      DB_PASSWORD_FILE: /run/secrets/app_password
    secrets: [app_password]
    depends_on:
      db:
        condition: service_healthy
  db:
    image: postgres:16-alpine
    user: postgres
    networks: [backend_net]
    environment:
      POSTGRES_DB: myapp
      POSTGRES_PASSWORD_FILE: /run/secrets/db_admin
    secrets: [db_admin]
    volumes: [db_data:/var/lib/postgresql/data]
    healthcheck:
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "myapp"]
      interval: 10s
      timeout: 5s
      retries: 5
volumes:
  db_data:
networks:
  frontend_net: {}
  backend_net:
    internal: true
secrets:
  db_admin:
    file: ./secrets/db_admin
  app_password:
    file: ./secrets/app_password
```

Proxy yapılandırmasında `8080` ve `8443` dinleyicilerini, TLS dosyalarını ve upstream adreslerini tanımlayın. İlk kurulumda [uygulama rolünü](../recipes/postgres.md) ayrı oluşturun. API, `DB_PASSWORD_FILE` dosyasını okumalı ve `myapp` veritabanını hedeflemeli. `pg_isready` yalnızca sunucunun bağlantı kabul ettiğini sınar. API hesabının yetkilerini ayrıca test edin.

```bash
docker compose config --quiet
docker compose ps
docker inspect -f '{{json .HostConfig.PortBindings}}' "$(docker compose ps -q db)"
```

Son iki komutu dağıtım sonrasında çalıştırın. DB port eşlemesi boş olmalı. Cache gerekiyorsa [Redis şablonundaki](../file-templates/redis.md) kimlik doğrulama ve kalıcılık ayarlarını kullanın.

## 3. Servis Tanımlama (Services) 🔧

### 3.1. Image vs Build

**Hazır Image Kullanma:**

```yaml
services:
  db:
    image: postgres:16-alpine # Docker Hub'dan indir
```

**Kendi Image'ınızı Build Etme:**

```yaml
services:
  api:
    build:
      context: ./backend # Dockerfile'ın bulunduğu klasör
      dockerfile: Dockerfile # Dockerfile adı (varsayılan: Dockerfile)
      args: # Build-time değişkenler
        NODE_ENV: production
      target: production # Multi-stage build'de hangi stage
```

**İleri Seviye Build:**

```yaml
services:
  app:
    build:
      context: .
      dockerfile: Dockerfile.prod
      cache_from:
        - myapp:1.4.2
      labels:
        - "com.example.version=1.0"
      shm_size: "2gb"
```

### 3.2. Ports (Port Mapping)

Proxy host üzerindeyse Docker Engine 28.0.0 veya daha güncel bir sürümde uygulamayı yalnızca loopback adresine yayınlayın.

```yaml
services:
  api:
    ports:
      - "127.0.0.1:4000:5000"
```

Host üzerindeki Nginx `http://127.0.0.1:4000` adresine gider. Proxy de konteynerdeyse `ports` satırını kaldırıp ortak ağdaki `http://api:5000` adresini kullanın. `expose` portu belgeler. Ağ üyeliği erişimi belirler.

:::caution
Host IP’si atlandığında Docker portu dış arayüzlere de yayımlayabilir. UFW'nin gelen trafik politikası bu yayını engellemeyebilir. [Port yayınlama](https://docs.docker.com/engine/network/port-publishing/) ve [Docker Gateway](../security/docker-gateway.md) kurallarını inceleyin.
:::

### 3.3. Environment Variables

Bu örnekleri hassas olmayan ayarlar için kullanın. `.env` ve ortama özel dosyaları Git dışında tutun. Parolaları [dosya tabanlı secret](../security/secrets.md) olarak verin.

**Yöntem 1: Doğrudan Tanımlama**

```yaml
services:
  app:
    environment:
      - NODE_ENV=production
      - DB_HOST=db
      - DEBUG=false
```

**Yöntem 2: .env Dosyasından Okuma**

```yaml
services:
  app:
    env_file:
      - .env
      - .env.production
```

**Yöntem 3: Host'tan Değişken Geçirme**

```yaml
services:
  app:
    environment:
      - LOG_LEVEL=${LOG_LEVEL:-info}
```

### 3.4. Volumes (Veri Saklama)

**Named Volumes (Önerilen - Production):**

```yaml
services:
  db:
    volumes:
      - postgres_data:/var/lib/postgresql/data

volumes:
  postgres_data: # Docker tarafından yönetilir
```

**Bind Mounts (Development):**

```yaml
services:
  app:
    volumes:
      - ./src:/app/src # Host'taki ./src -> Container'daki /app/src
      - ./config.yml:/app/config.yml:ro # Read-only
```

**tmpfs (Geçici Veri):**

```yaml
services:
  app:
    tmpfs:
      - /tmp
      - /run
```

### 3.5. Networks (Ağ Yönetimi)

**Varsayılan Davranış:**
Compose otomatik olarak tüm servisleri aynı network'e koyar.

**Özel Network Tanımlama:**

```yaml
services:
  frontend:
    networks:
      - frontend_net

  backend:
    networks:
      - frontend_net
      - backend_net

  db:
    networks:
      - backend_net # Sadece backend erişebilir

networks:
  frontend_net:
  backend_net:
    internal: true
```

**İleri Seviye Network:**

```yaml
networks:
  frontend_net:
    driver: bridge
    ipam:
      config:
        - subnet: 172.28.0.0/16

  backend_net:
    driver: bridge
    internal: true # Dış dünyaya kapalı
```

### 3.6. Depends On (Başlatma Sırası)

**Basit Bağımlılık:**

```yaml
services:
  web:
    depends_on:
      - db
      - cache
```

**Health Check ile Bağımlılık (Önerilen):**

```yaml
services:
  web:
    depends_on:
      db:
        condition: service_healthy
      cache:
        condition: service_started

  db:
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U postgres"]
      interval: 10s
      timeout: 5s
      retries: 5
```

### 3.7. Restart Policies

```yaml
services:
  app:
    restart: unless-stopped # Önerilen (production)
    # Diğer seçenekler:
    # restart: no              # Hiçbir zaman yeniden başlatma
    # restart: always          # Her zaman yeniden başlat
    # restart: on-failure      # Sadece hata durumunda
```

Healthcheck ve bağımlılık ayarlarını mevcut `services.db` ve `services.api` altında birleştirin. İkinci bir `services:` bloğu açmayın. PostgreSQL için `pg_isready -h 127.0.0.1` ile TCP kabulünü sınayın. Bu kontrol uygulama hesabının parolasını veya şema sürümünü doğrulamaz.

Staging ortamında ilk terminalde `docker compose events --json` kaydını başlatın. Diğer terminalde `docker compose config -q && docker compose up -d --wait` çalıştırın. DB için ilk `health_status: healthy` olayının API başlangıcından önce geldiğini kontrol edin. `docker compose ps` yalnız güncel durumu gösterir. API’nin hazır olma uç noktasında kendi rolüyle bağlantıyı ve gerekli şemayı sınayın. [Başlangıç koşulu](https://docs.docker.com/compose/how-tos/startup-order/) sağlandıktan sonraki kopmalar için uygulamaya sınırlı yeniden deneme ekleyin.

### 3.8. Resource Limits (Kaynak Kısıtlama)

```yaml
services:
  app:
    deploy:
      resources:
        limits:
          cpus: "0.5" # Maksimum 0.5 CPU
          memory: 512M # Maksimum 512MB RAM
        reservations:
          cpus: "0.25" # Minimum 0.25 CPU
          memory: 256M # Minimum 256MB RAM
```

### 3.9. Health Checks

```yaml
services:
  api:
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:5000/health"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 40s
```

**Örnekler:**

```yaml
# PostgreSQL
healthcheck:
  test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U postgres"]

# MySQL
healthcheck:
  test: ["CMD", "mysqladmin", "ping", "-h", "localhost"]

# Redis
healthcheck:
  test: ["CMD", "redis-cli", "ping"]

# HTTP Endpoint
healthcheck:
  test: ["CMD", "wget", "--no-verbose", "--tries=1", "--spider", "http://localhost/health"]
```

---

## 4. Production Best Practices 🏭

### 4.1. Güvenlik

**1. Secrets Kullanımı:**

```yaml
services:
  db:
    secrets:
      - db_password
    environment:
      POSTGRES_PASSWORD_FILE: /run/secrets/db_password

secrets:
  db_password:
    file: ./secrets/db_password.txt
```

**2. Read-Only Root Filesystem:**

```yaml
services:
  app:
    read_only: true
    tmpfs:
      - /tmp
      - /var/run
```

**3. Non-Root User:**

```yaml
services:
  app:
    user: "1000:1000" # UID:GID
```

**4. Security Options:**

```yaml
services:
  app:
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    # Uygulama ayrıcalıksız bir portta dinler.
```

### 4.2. Logging

```yaml
services:
  app:
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"
        labels: "production"
```

**Alternatif Drivers:**

```yaml
logging:
  driver: "syslog"
  options:
    syslog-address: "tcp://192.168.0.42:123"
```

### 4.3. Override Pattern (Environment-Specific)

**Base: `docker-compose.yml`**

```yaml
services:
  app:
    build: .
    environment:
      - NODE_ENV=development
```

**Production: `docker-compose.prod.yml`**

```yaml
services:
  app:
    environment:
      - NODE_ENV=production
    restart: unless-stopped
    deploy:
      resources:
        limits:
          memory: 1G
```

**Kullanım:**

```bash
# Development
docker compose up -d

# Production
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

---

## 5. Temel Komutlar 🎮

### 5.1. Başlatma ve Durdurma

```bash
# Tüm servisleri başlat (detached mode)
docker compose up -d

# Belirli servisleri başlat
docker compose up -d web db

# Rebuild ederek başlat
docker compose up -d --build

# Servisleri durdur (container'ları silmeden)
docker compose stop

# Servisleri durdur ve container'ları sil
docker compose down

# Servisleri durdur, container + volume'leri sil
docker compose down -v

# Servisleri durdur, container + image'leri sil
docker compose down --rmi all
```

### 5.2. Log ve Monitoring

```bash
# Tüm servislerin loglarını izle
docker compose logs -f

# Belirli servisin loglarını izle
docker compose logs -f web

# Son 100 satırı göster
docker compose logs --tail=100

# Kaynak kullanımını izle (sadece compose container'ları)
docker stats $(docker compose ps -q)

# Process listesi
docker compose top
```

### 5.3. Servis Yönetimi

```bash
# Çalışan servisleri listele
docker compose ps

# Servis detaylarını göster
docker compose ps --services

# Belirli servisi yeniden başlat
docker compose restart web

# Servisi durdur
docker compose stop web

# Servisi başlat
docker compose start web

# Servisi scale et (çoğalt)
docker compose up -d --scale web=3
```

### 5.4. Exec ve Shell

```bash
# Container içinde komut çalıştır
docker compose exec web sh

# Root olarak gir
docker compose exec -u root web sh

# Tek seferlik komut
docker compose exec db psql -U postgres

# Yeni container başlatıp komut çalıştır
docker compose run --rm web npm install
```

### 5.5. Temizlik

```bash
# Kullanılmayan container'ları temizle
docker compose down --remove-orphans

# Tüm sistemi temizle
docker system prune -a --volumes
```

---

## 6. Gerçek Dünya Örnekleri 🌍

> [!TIP]
> **Detaylı Production-Ready Örnekler:**
> Aşağıdaki senaryolar için tam konfigürasyon dosyaları **[Şablonlar (Templates)](../file-templates/postgres.md)** bölümünde bulunabilir:
>
> - [PostgreSQL (Production)](../file-templates/postgres.md)
> - [MariaDB (Production)](../file-templates/mariadb.md)
> - [Redis (Production)](../file-templates/redis.md)
> - [Monitoring Stack (Prometheus + Grafana)](../file-templates/monitoring-stack.md)
> - [Nginx Proxy Manager](../file-templates/nginx-proxy-manager.md)
> - [.NET Backend](../file-templates/dotnet-backend.md)

### 6.1. Basit Web App (Konsept)

Bölüm 2.2’deki API ve PostgreSQL ikilisini kullanın. API yalnızca DB hazır olduğunda başlar. DB daha sonra yeniden başlarsa API bağlantıyı sınırlı aralıklarla yeniden denemelidir. `docker compose ps` ve uygulamanın hazır olma uç noktasıyla doğrulayın.

### 6.2. Microservices (Konsept)

```yaml
services:
  gateway:
    build: ./gateway
    networks: [frontend]
  service-a:
    build: ./services/a
    expose: ["5001"]
    networks: [frontend, backend]
  db:
    image: postgres:16-alpine
    networks: [backend]

networks:
  frontend:
  backend:
    internal: true # İnternet erişimi yok
```

**Önemli Noktalar:**

- ✅ Network izolasyonu (frontend vs backend)
- ✅ `internal: true` ile güvenlik
- ✅ `expose` vs `ports` farkı
- ✅ Gateway pattern

### 6.3. Development vs Production

**docker-compose.yml (Base):**

```yaml
services:
  app:
    build: .
    volumes:
      - ./src:/app/src
```

**docker-compose.prod.yml (Override):**

```yaml
services:
  app:
    restart: unless-stopped
    deploy:
      resources:
        limits:
          memory: 1G
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
```

**Kullanım:**

```bash
# Development
docker compose up -d

# Production
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

> [!NOTE]
> **Tam Stack Örnekleri İçin:**
>
> - MERN Stack → [Monitoring Stack Template](../file-templates/monitoring-stack.md)
> - Microservices → [Nginx Proxy Manager Template](../file-templates/nginx-proxy-manager.md)
> - .NET + PostgreSQL → [.NET Backend Template](../file-templates/dotnet-backend.md)

---

## 7. Troubleshooting 🔍

API günlüğünde `127.0.0.1:5432` reddediliyorsa `docker compose config --services` ile DB servis adını bulun. Aynı ağdaki API için mevcut `environment` altında `DB_HOST: db` ve `DB_PORT: "5432"` kullanın. [Yeniden oluşturma](https://docs.docker.com/reference/cli/docker/compose/up/) sırasında DB’yi çalışır tutun.

```bash
docker compose config -q && docker compose up -d --no-deps --wait api
curl -fsS http://127.0.0.1:4000/healthz
```

Mevcut DB servisinin hazır olması gerekir. API yanıtında uygulamanın DB bağlantısını da kontrol edin. Hata sürerse önceki ayarı ve onunla uyumlu sürümü geri yükleyin.

### 7.1. Yaygın Sorunlar

**Problem: Container ayağa kalkmıyor**

```bash
# Logları kontrol et
docker compose logs web

# Container durumunu kontrol et
docker compose ps

# Health check durumunu kontrol et
docker inspect <container_id> | grep -A 10 Health
```

**Problem: Network bağlantısı yok**

```bash
# Network'leri listele
docker network ls

# Network detaylarını incele
docker network inspect <network_name>

# Container'ın network'ünü kontrol et
docker inspect <container_id> | grep -A 20 Networks
```

**Problem: Volume verisi kayboldu**

```bash
# Volume'leri listele
docker volume ls

# Volume detaylarını göster
docker volume inspect <volume_name>

# Volume'ü backup al
docker run --rm -v <volume_name>:/data -v "$(pwd):/backup" alpine:3.22 tar czf /backup/backup.tar.gz /data
```

### 7.2. Debug Teknikleri

**1. Container içine gir:**

```bash
docker compose exec web sh
```

**2. Yeni container başlat:**

```bash
docker compose run --rm web sh
```

**3. Network connectivity test:**

```bash
docker compose exec web ping db
docker compose exec web nc -zv db 5432
```

**4. Environment variables kontrol:**

```bash
docker compose exec web env
```

---

## 8. İleri Seviye Konular 🚀

### 8.1. Multi-Stage Builds ile Entegrasyon

**Dockerfile:**

```dockerfile
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine AS production
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
CMD ["node", "dist/index.js"]
```

**docker-compose.yml:**

```yaml
services:
  app:
    build:
      context: .
      target: production
```

### 8.2. Profiles (Conditional Services)

```yaml
services:
  app:
    image: myapp:1.4.2

  db:
    image: postgres:16-alpine

  # Sadece debug modunda çalışsın
  debug-tools:
    image: alpine:3.22
    profiles:
      - debug
    command: sleep infinity
```

**Kullanım:**

```bash
# Normal mod (debug-tools çalışmaz)
docker compose up -d

# Debug mod (debug-tools da çalışır)
docker compose --profile debug up -d
```

### 8.3. Extension Fields (DRY Principle)

```yaml
x-common-variables: &common-env
  NODE_ENV: production
  LOG_LEVEL: info

x-restart-policy: &restart-policy
  restart: unless-stopped

services:
  web:
    <<: *restart-policy
    environment:
      <<: *common-env
      SERVICE_NAME: web

  api:
    <<: *restart-policy
    environment:
      <<: *common-env
      SERVICE_NAME: api
```

---

## 9. Checklist: Production-Ready Compose 📋

- [ ] **Secrets yönetimi** - Parolalar dosya tabanlı secret olarak teslim ediliyor
- [ ] **Health checks** - Tüm kritik servislerde
- [ ] **Resource limits** - CPU/Memory limitleri tanımlı
- [ ] **Restart policy** - `unless-stopped` veya `always`
- [ ] **Logging** - Log rotation konfigüre edilmiş
- [ ] **Named volumes** - Bind mount yerine named volume
- [ ] **Network isolation** - Gereksiz servislere erişim kapalı
- [ ] **Read-only filesystem** - Mümkünse `read_only: true`
- [ ] **Non-root user** - Container'lar root olarak çalışmıyor
- [ ] **Security options** - `no-new-privileges`, cap_drop
- [ ] **Backup stratejisi** - Volume backup planı var
- [ ] **Monitoring** - Health check ve log monitoring aktif

---

## 10. Kaynaklar 📚

- [Docker Compose Resmi Dokümantasyon](https://docs.docker.com/compose/)
- [Compose File Reference](https://docs.docker.com/compose/compose-file/)
- [Best Practices](https://docs.docker.com/develop/dev-best-practices/)

---

> **💡 Pro Tip:** Compose dosyanızı her zaman version control'e (Git) ekleyin, ancak `.env` dosyasını **asla** commit etmeyin!
