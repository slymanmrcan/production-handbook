# PostgreSQL (Production Ready) 🐘

Bu şablon, veritabanınızı **Docker Secrets** kullanarak ve **Capability Dropping** yaparak en güvenli şekilde ayağa kaldırmanızı sağlar. Ayrıca başlangıç senaryolarını (seed data) destekler.

---

## 🏗️ Klasör Yapısı

Sunucuda `/opt/postgres` veya benzeri bir dizinde şu yapıyı kurmalısınız:

```text
postgres/
├── docker-compose.yml
├── .env                  # Sadece versiyon vb. değişkenler (ŞİFRE YOK!)
├── secrets/              # Şifrelerin tutulduğu klasör
│   └── db_password.txt
├── configs/              # Özel konfigürasyonlar
│   └── postgresql.conf
├── init-scripts/         # [YENİ] Başlangıçta çalışacak SQL'ler
│   └── 01-init.sql
└── README.md              # Veri dizini bu ağacın dışında, /mnt/blockvolume/postgres-data
```

---

## 🔐 1. Secrets (Şifreler)

Şifreleri environment variable yerine dosyadan okutmak, `docker inspect` yapıldığında şifrelerin görünmesini engeller.

Veri diskinin `/mnt/blockvolume` altında bağlı olduğunu doğrulayın. Standart Docker kullanıcı eşlemesinde, yalnızca yeni kurulum için aşağıdaki Bash adımlarını uygulayın. Mevcut veri dizininin üzerine yazmayın. Başka bir ana sürümden geçiyorsanız ayrı bir [yedek ve geri dönüş planı](../how-to/disaster-recovery-drill.md) hazırlayın.

```bash
set -Eeuo pipefail
mkdir -p configs init-scripts
install -d -m 700 secrets
docker pull postgres:15-alpine
pg_uid=$(docker run --rm --network none --entrypoint id postgres:15-alpine -u postgres)
pg_gid=$(docker run --rm --network none --entrypoint id postgres:15-alpine -g postgres)
mountpoint -q /mnt/blockvolume
test ! -e /mnt/blockvolume/postgres-data
sudo install -d -m 700 -o "$pg_uid" -g "$pg_gid" /mnt/blockvolume/postgres-data
(umask 077; set -C; openssl rand -hex 32 > secrets/db_password.txt)
sudo chown "$pg_uid:$pg_gid" secrets/db_password.txt
sudo stat -c '%u:%g %a' secrets/db_password.txt
```

İzin `600`, dosya sahibi imajdaki `postgres` kullanıcısının sayısal UID değeri olmalı. `POSTGRES_USER` ile oluşturulan ilk rol yönetici yetkilidir. Örnekteki `app_user` yalnızca kurulum ve doğrulama içindir. API için [ayrı bir kısıtlı rol](../recipes/postgres.md) oluşturun. Parola dosyasını ve veri dizinini repoya eklemeyin.

Kimlik eşlemesi kullanılan kurulumlarda host UID/GID dönüşümünü de kontrol edin. Çalışan serviste `docker exec -u postgres production_db test -r /run/secrets/db_password && echo OK` ile erişimi sınayın. Hata varsa önce bağlama kaynağını ve sayısal kimlikleri düzeltin. İzinleri genişletmeyin. Mevcut veri dizininde [ilk kurulum değişkenleri](https://github.com/docker-library/docs/blob/master/postgres/README.md) parolayı otomatik yenilemez. Sızıntıda veritabanı rolünü ve tüketicileri koordineli olarak güncelleyin.

## 📜 2. Başlangıç Scriptleri (Init Scripts)

Veritabanı **ilk kez** oluşturulurken (veri klasörü boşken) çalışmasını istediğiniz SQL veya Shell scriptlerini `init-scripts/` klasörüne koyabilirsiniz. İsim sırasına göre çalışırlar (`01-...`, `02-...`).

**Örnek `init-scripts/01-init.sql`:**

```sql
-- Ekstra veritabanı oluştur
CREATE DATABASE analytics;

-- Bir tablo oluştur
\connect analytics;
CREATE TABLE visits (
    id SERIAL PRIMARY KEY,
    ip VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

---

## 🐳 3. Docker Compose Dosyası

`docker-compose.yml` içeriği:

```yaml
services:
  db:
    image: postgres:15-alpine
    container_name: production_db
    restart: unless-stopped
    user: postgres
    init: true
    stop_grace_period: 30s
    # Özel config dosyasını kullanması için komut:
    command: postgres -c "config_file=/etc/postgresql/postgresql.conf"
    expose: ["5432"]

    environment:
      POSTGRES_DB: app_production
      POSTGRES_USER: app_user
      POSTGRES_PASSWORD_FILE: /run/secrets/db_password
    volumes:
      # Veri Kalıcılığı
      - /mnt/blockvolume/postgres-data:/var/lib/postgresql/data
      # Özel Config
      - ./configs/postgresql.conf:/etc/postgresql/postgresql.conf:ro
      # [YENİ] Başlangıç Scriptleri
      - ./init-scripts:/docker-entrypoint-initdb.d:ro
    secrets:
      - db_password

    # --- GÜVENLİK (HARDENING) ---
    # Container'ın gereksiz tüm Linux yetkilerini alıyoruz
    cap_drop:
      - ALL


    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp
    pids_limit: 256

    # --- KAYNAKLAR ---
    mem_limit: 4g
    cpus: 2.0
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"

    healthcheck:
      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U app_user -d app_production"]
      interval: 10s
      timeout: 5s
      retries: 5
    networks:
      - db_net

secrets:
  db_password:
    file: ./secrets/db_password.txt

networks:
  db_net:
    driver: bridge
    internal: true
```

## Hardening Notları

- Veritabanına aynı özel ağa bağlı API erişir. Host portu yayımlanmaz. Mevcut bir kurulumda veri dizini yolunu değiştirmeyin. SQL ve ayar dosyalarını konteyner kullanıcısının okuyabildiğini doğrulayın.

- `security_opt: no-new-privileges:true` privilege escalation riskini daraltır.
- `pids_limit` ve log rotation, runaway query veya kötü niyetli süreçlerde host'u korur.
- `init-scripts/` sadece ilk init sırasında çalışır; mevcut data volume ile tekrar beklemeyin.
- Config ve secret dosyaları repo dışı host dizininde, dar izinlerle tutulmalı.

---

## ⚙️ 4. Konfigürasyon (`postgresql.conf`)

`configs/postgresql.conf` dosyası:

```ini
# --- BAĞLANTI ---
listen_addresses = '*'
max_connections = 100

# --- BELLEK (4GB RAM için Tuning) ---
shared_buffers = 1GB
effective_cache_size = 3GB
maintenance_work_mem = 256MB
checkpoint_completion_target = 0.9
wal_buffers = 16MB
default_statistics_target = 100
random_page_cost = 1.1
effective_io_concurrency = 200
work_mem = 10MB

# --- LOGLAMA ---
log_destination = 'stderr'
logging_collector = off
```

---

## 🚀 5. Başlatma

```bash
docker compose config --quiet
docker compose up -d --wait
```

## Deployment Verification

```bash
docker compose ps
docker inspect production_db --format '{{json .HostConfig.PortBindings}}'
docker inspect production_db --format '{{json .HostConfig.CapDrop}} {{json .HostConfig.SecurityOpt}} {{.HostConfig.PidsLimit}}'
docker exec production_db pg_isready -h 127.0.0.1 -U app_user -d app_production
docker exec production_db psql -U app_user -d app_production -c 'SHOW config_file;'
docker port production_db
```

Beklenen sonuç:

- Container `healthy` görünmeli.
- `docker port production_db` çıktı üretmemeli.
- `CapDrop` içinde `ALL`, `SecurityOpt` içinde `no-new-privileges` görünmeli.
- `pg_isready -h 127.0.0.1` TCP bağlantısı kabul edildiğini göstermeli. Gerçek API ağında mevcut kısıtlı bağlantıyla `psql -XAtc "SELECT current_user, current_database(), current_setting('is_superuser'), 1;"` çalıştırın. Uygulama rolü, hedef veritabanı, `off` ve `1` beklenir.
- `SHOW config_file;` çıktısı bind ettiğiniz özel config dosyasını göstermeli.
