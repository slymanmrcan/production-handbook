# PostgreSQL Production-Ready Kurulum 🐘

Bu rehber, sunucunuzda **tek bir merkezi** PostgreSQL sunucusu kurarak, kaynakları verimli kullanan, güvenli ve performansı optimize edilmiş bir yapı oluşturmanızı sağlar.

## 1. Klasör Yapısı

Tüm veritabanı dosyaları tek bir merkezde toplanır.

```text
/mnt/block/postgres/
├── docker-compose.yml
├── secrets/
│   └── db_password.txt
├── config/
│   └── postgresql.conf
└── data/                    (kalıcı veri)
```

## 2. Kurulum Adımları

### Adım 1: Klasörleri Oluştur

Bu adımlar boş bir kurulum ve standart, rootful Docker içindir. Mevcut bir veri dizininde sahiplik, sürüm veya ağ değişikliğinden önce geri yükleme provası yapın. Rootless Docker veya kullanıcı ad alanı eşlemesinde host UID/GID eşlemesini ayrıca doğrulayın.

```bash
set -Eeuo pipefail
sudo install -d -m 0750 -o "$(id -u)" -g "$(id -g)" /mnt/block/postgres
cd /mnt/block/postgres
mkdir -p config
install -d -m 700 secrets
docker pull postgres:16-alpine
pg_uid=$(docker run --rm --network none --entrypoint id postgres:16-alpine -u postgres)
pg_gid=$(docker run --rm --network none --entrypoint id postgres:16-alpine -g postgres)
test ! -e data
sudo install -d -m 0700 -o "$pg_uid" -g "$pg_gid" data
```

### Adım 2: Secret dosyası

Aynı Bash oturumunda yönetici parolasını yalnızca ilk kurulumda üretin. Dosyayı repoya eklemeyin. Compose yerel dosyayı bağladığı için konteynerdeki `postgres` kullanıcısının okuyabilmesi gerekir.

```bash
(umask 077; set -C; openssl rand -hex 32 > secrets/db_password.txt)
sudo chown "$pg_uid:$pg_gid" secrets/db_password.txt
sudo stat -c '%u:%g %a' secrets/db_password.txt
```

Beklenen sonuç seçilen UID/GID ve `600` iznidir. Dosyayı sonradan değiştirmek mevcut veritabanı parolasını döndürmez. [Resmî PostgreSQL imajı](https://hub.docker.com/_/postgres)

### Adım 3: PostgreSQL Config (Tuning)

Varsayılan ayarlar production için zayıftır. Aşağıdaki konfigürasyon **8 GiB konteyner sınırı** için örnek bir başlangıçtır. Bağlantı sayısını ve sorgu başına bellek tüketimini yük testiyle ölçün.

> [!NOTE]
> Bellek hesabında konteyner limitini kullanın. Tek bir sorguda birden fazla işlem ayrı ayrı `work_mem` kullanabilir.

```bash
cat << 'EOF' > config/postgresql.conf
# ===========================================
# PostgreSQL Production Config
# ===========================================

# Bağlantılar
listen_addresses = '*'
max_connections = 100

# Bellek
shared_buffers = 2GB
work_mem = 4MB
maintenance_work_mem = 256MB
effective_cache_size = 5GB

# Write Ahead Log (WAL) - Veri güvenliği
wal_level = replica
max_wal_size = 2GB
min_wal_size = 512MB
checkpoint_completion_target = 0.9

# Loglama (Saldırı ve Hata tespiti için)
log_destination = 'stderr'
logging_collector = off
log_connections = on
log_disconnections = on
log_lock_waits = on
EOF
chmod 644 config/postgresql.conf
```

### Adım 4: Docker Compose

Bu dosya servisi ayağa kaldırır ve güvenlik kısıtlamalarını uygular.

```yaml
# docker-compose.yml
services:
  postgres:
    image: postgres:16-alpine
    container_name: postgres-global
    user: postgres
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    pids_limit: 256
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    restart: unless-stopped

    # Şifre dosyadan okunuyor (security best-practice)
    environment:
      POSTGRES_USER: admin
      POSTGRES_PASSWORD_FILE: /run/secrets/db_password
      POSTGRES_DB: defaultdb
      PGDATA: /var/lib/postgresql/data/pgdata

    secrets:
      - db_password

    volumes:
      - ./data:/var/lib/postgresql/data
      - ./config/postgresql.conf:/etc/postgresql/postgresql.conf:ro

    # Custom config dosyasını kullan
    command: postgres -c config_file=/etc/postgresql/postgresql.conf

    # --- Hardening (Sıkılaştırma) ---
    read_only: true # Dosya sistemi salt-okunur
    tmpfs: # Geçici dosyalar RAM'de
      - /tmp
      - /var/run/postgresql:mode=1777
    shm_size: 512mb # Performans için kritik

    # Resource limits (Komşuları rahatsız etme)
    deploy:
      resources:
        limits:
          cpus: "2.0"
          memory: 8G
        reservations:
          memory: 2G

    expose: ["5432"]
    networks: [shared-network]

    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U admin -d defaultdb"]
      interval: 10s
      timeout: 5s
      retries: 5

secrets:
  db_password:
    file: ./secrets/db_password.txt

networks:
  shared-network:
    external: true
    name: shared-network
```

### Adım 5: Başlat ve Test Et

Ortak ağ bu projeden bağımsızdır. Yalnızca güvenilir uygulamaların katıldığı özel bir ağ kullanın. Aynı adlı bir ağ varsa `Internal` değerini ve üyelerini doğrulamadan devam etmeyin. Mevcut ağı otomatik silmeyin.

```bash
set -Eeuo pipefail
if ! docker network inspect shared-network >/dev/null 2>&1; then
  docker network create --internal shared-network
fi
test "$(docker network inspect -f '{{.Internal}}' shared-network)" = true
docker network inspect -f '{{range .Containers}}{{println .Name}}{{end}}' shared-network
docker compose config --quiet
docker compose up -d --wait
docker compose ps
docker inspect -f '{{json .HostConfig.PortBindings}}' postgres-global
docker exec postgres-global psql -U admin -d defaultdb -c 'SHOW config_file;'
```

Varsayılan kurulumda host port eşlemesi boş olmalı. Yapılandırma yolu `/etc/postgresql/postgresql.conf` olmalı.

## 3. Projeler Nasıl Bağlanır?

### A. Veritabanı ve uygulama rolü

Yönetici rolünü yalnızca kurulumda kullanın. Yeni proje için etkileşimli `psql` açın. Parolayı güvenli kasada üretin ve `\password` istemine girin. Bu oturumda komut satırına parola yazmayın.

```bash
docker exec -it postgres-global psql -U admin -d defaultdb
```

```sql
CREATE ROLE proje1_user LOGIN;
\password proje1_user
CREATE DATABASE proje1_db;
REVOKE CONNECT ON DATABASE proje1_db FROM PUBLIC;
GRANT CONNECT ON DATABASE proje1_db TO proje1_user;
\connect proje1_db
GRANT USAGE ON SCHEMA public TO proje1_user;
```

Tablo ve dizi izinlerini migration sonrasında yalnızca gereken nesnelere verin. Uygulama rolüne yönetici veya şema sahibi yetkisi vermeyin.

### B. Proje Docker Compose Ayarı

Mevcut API servisinin bağlantı bölümünü aşağıdaki gibi ayarlayın. API'nin `DB_PASSWORD_FILE` yolundan okuma desteği olmalı. Kasadaki **uygulama** parolasını API kullanıcısının okuyabildiği `600` izinli ayrı bir dosyaya yerleştirin. Yönetici parolasını paylaşmayın.

```yaml
services:
  api:
    environment:
      DB_HOST: postgres-global
      DB_PORT: "5432"
      DB_NAME: proje1_db
      DB_USER: proje1_user
      DB_PASSWORD_FILE: /run/secrets/project_password
    secrets: [project_password]
    networks: [frontend, shared-network]
secrets:
  project_password:
    file: ./secrets/project_password.txt
networks:
  frontend: {}
  shared-network:
    external: true
```

Proxy yalnızca `frontend` ağına katılır. Ayrı güven sınırları olan projeler için ayrı backend ağları ve veritabanları kullanın.

## 4. Uzaktan Erişim (Geliştirme İçin)

Sunucu üzerinde `docker exec` ile yönetimde host portu gerekmez. Masaüstü istemcisi için sunucunun yerel portuna SSH tüneli açılacaksa Docker Engine 28.0.0 veya üstünde, yalnızca gerektiği süre boyunca aşağıdaki `compose.local.yaml` ek dosyasını kullanın. [Docker port yayınlama kuralları](https://docs.docker.com/engine/network/port-publishing/)

```yaml
services:
  postgres:
    ports: ["127.0.0.1:54321:5432"]
```

Ek dosya değişikliği konteyneri yeniden oluşturabilir. Bakım aralığında ana dosyayla birlikte doğrulayın.

```bash
docker compose -f docker-compose.yml -f compose.local.yaml config --quiet
docker compose -f docker-compose.yml -f compose.local.yaml up -d --wait
docker port postgres-global 5432/tcp
```

Çıktı yalnızca `127.0.0.1:54321` olmalı. SSH politikası bu hedefe yerel yönlendirmeye izin veriyorsa operatör bilgisayarında çalıştırın.

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:5433:127.0.0.1:54321 ops@sunucu.example.com
```

İkinci terminalde `psql -h 127.0.0.1 -p 5433 -U proje1_user -d proje1_db -W -c 'SELECT current_user;'` ile doğrulayın. İş bittiğinde tüneli kapatın. Ana dosyayla `docker compose -f docker-compose.yml up -d --wait` çalıştırıp `docker port postgres-global` çıktısının boş olduğunu doğrulayın. [UFW tek başına Docker port yayınını sınırlandırmaz.](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw)

### Engelleyici işlemi teşhis edin

Kısıtlı bir izleme oturumunda [pg_read_all_stats](https://www.postgresql.org/docs/16/predefined-roles.html) yetkisini doğrulayın. Bu rol diğer oturumların hassas sorgu metinlerini de görebilir. Normal uygulama hesabına vermeyin.

```bash
psql -XAtc "SELECT current_user, pg_has_role(current_user, 'pg_read_all_stats', 'USAGE');"
psql -XAtc "SELECT pid, wait_event_type, wait_event, pg_blocking_pids(pid) FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid)) > 0;"
psql -XAtc "SELECT pid, usename, application_name, state, now()-xact_start FROM pg_stat_activity WHERE pid = 4102;"
```

Son sorguda gözlenen engelleyicinin PID değerini kullanın. Açık migration işlemini sahibine doğrulatın. İşlemi başlatan oturumda onaylı commit veya rollback yapıldıktan sonra bekleme sorgusunu tekrarlayın. İsteklerin başarı oranını ve gecikmesini kontrol edin. Tek bir PID gözlemine dayanarak oturum sonlandırmayın.

## 5. Faydalı Komutlar

Bekleyenleri seçen sorguyu `waiters.sql` olarak kaydedin. Olay sahibinin onaylı yerel incelemesinde `owner.sql` için `SELECT pid, usename, application_name, state, query FROM pg_stat_activity WHERE pid = 4102;` kullanın. Gözlenen PID değerine göre uyarlayın. Dosyaları ayrı ayrı `psql -XAt -f waiters.sql` ve `psql -XAt -f owner.sql` ile çalıştırın. Sorgu metninde hassas veri bulunabileceğinden dışarı aktarmayın.

Engelin kalktığını kontrol ederken ilk ölçümdeki PID değerlerini koruyun. Aşağıdaki örnek `check.sql` dosyasını `psql -XAt -f check.sql` ile işlem sahibinin müdahalesinden önce ve sonra çalıştırın.

```sql
SELECT pid, pg_blocking_pids(pid)
FROM pg_stat_activity
WHERE pid IN (4218, 4225)
ORDER BY pid;
```

[Engelleyici dizisi](https://www.postgresql.org/docs/16/functions-info.html) boşsa ilgili oturum için engel yoktur. Satırın kaybolması oturumun kapandığını da gösterebilir. Aynı zaman penceresinde ödeme p95 ve zaman aşımı sayısını karşılaştırın.

Raporlamada 32 işlemin her biri aynı anda iki adet 64 MiB sıralama alanı kullanırsa yalnız bu alanlar 4 GiB tutar. İşçi sayısını pilotta sınırlayın. Tepe bellek ve `pg_stat_database.temp_bytes` farkını aynı iş yükünde karşılaştırın.

| İşlem                  | Komut                                                                                                  |
| :--------------------- | :----------------------------------------------------------------------------------------------------- |
| **Bağlan (SQL Shell)** | `docker exec -it postgres-global psql -U admin -d defaultdb`                                           |
| **Logları Gör**        | `docker logs -f postgres-global`                                                                       |
| **Aktif Bağlantılar**  | `docker exec postgres-global psql -U admin -d defaultdb -c "SELECT pid, state FROM pg_stat_activity;"`                       |
| **Disk Boyutu**        | `docker exec postgres-global psql -U admin -d defaultdb -c "SELECT pg_size_pretty(pg_database_size('defaultdb'));"` |
| **Yedekleme** | [Yedekleme ve doğrulama](../scripts/library/backup.md) |
