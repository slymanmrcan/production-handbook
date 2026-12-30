# PostgreSQL için kalıcı veri ve ayrı uygulama rolü

Bu `postgres.yaml` yeni bir PostgreSQL 17 kümesi içindir. [Resmî imajın](https://hub.docker.com/_/postgres) `POSTGRES_USER` hesabı yönetici olur. Uygulama için ayrı bir rol oluşturun. Mevcut kümeyi başka ana sürümle doğrudan açmayın. Özellikle 18 ve sonraki sürümlerde veri dizini düzenini kontrol edin.

## Dosyaları hazırlayın

Yeni Linux sunucusunda standart UID eşlemesi ve boş, yalnız operatörün yazabildiği proje dizini varsayılır. `data` ve `secrets` dizinlerini hem Git hem derleme bağlamından uzak tutun. Host üzerinde sayısal UID'nin başka bir hesaba erişim vermediğini kontrol edin.

```bash title="Boş dizinde ilk kurulum · gerçek ortam" frame="code"
set -Eeuo pipefail
umask 077
set -C
test ! -e data
docker pull postgres:17.12-alpine
docker run --rm --network none --user postgres --entrypoint id postgres:17.12-alpine
```

Bu etikette `postgres` kullanıcısı için `70:70` doğrulandı. Farklıysa aşağıdaki sahipliği uyarlayın. Parola dosyasını kasaya güvenle alın. Mevcut dosyaları ezmeyin.

```bash title="Yalnız UID ve GID doğrulandıktan sonra" frame="code"
set -Eeuo pipefail
umask 077
set -C
test ! -e data
install -d -m 700 secrets
sudo install -d -m 700 -o 70 -g 70 data
openssl rand -hex 32 > secrets/pg_admin
sudo chown 70:70 secrets/pg_admin
sudo stat -c '%u:%g %a %n' data secrets/pg_admin
```

## postgres.yaml

```yaml
services:
  db:
    image: postgres:17.12-alpine
    user: postgres
    restart: unless-stopped
    environment:
      POSTGRES_USER: bootstrap
      POSTGRES_DB: app_production
      POSTGRES_PASSWORD_FILE: /run/secrets/pg_admin
    secrets: [pg_admin]
    expose: ["5432"]
    networks: [backend]
    volumes:
      - ./data:/var/lib/postgresql/data
    command: ["postgres", "-c", "log_lock_waits=on", "-c", "work_mem=4MB"]
    shm_size: 256m
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    cpus: 2
    mem_limit: 2g
    pids_limit: 256
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    healthcheck:
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "bootstrap", "-d", "app_production"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 30s
networks:
  backend:
    internal: true
secrets:
  pg_admin:
    file: ./secrets/pg_admin
```

```bash title="Gerçek PostgreSQL projesinde" frame="code"
set -Eeuo pipefail
docker compose -f postgres.yaml config --quiet
docker compose -f postgres.yaml up -d --wait db
docker compose -f postgres.yaml exec -T db test -r /run/secrets/pg_admin
docker compose -f postgres.yaml exec db psql -X -U bootstrap -d app_production
```

## İlk kurulum ve izinler

Boş kümede etkileşimli `psql` oturumunda çalışın. `app_owner` şema sahibi, `app_user` çalışma zamanı rolüdür. Migration işlemlerini yetkili ayrı oturumda `SET ROLE app_owner` ile yürütün. Aşağıdaki [varsayılan haklar](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html) yalnız bu sahibin bundan sonra oluşturduğu nesneleri etkiler. Uygulamanın kullanmadığı hakları kaldırın.

```sql
CREATE ROLE app_owner NOLOGIN;
CREATE ROLE app_user LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE CONNECT ON DATABASE app_production FROM PUBLIC;
GRANT CONNECT ON DATABASE app_production TO app_user, app_owner;
CREATE SCHEMA app AUTHORIZATION app_owner;
GRANT USAGE ON SCHEMA app TO app_user;
ALTER ROLE app_user IN DATABASE app_production SET search_path = app;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app
  GRANT USAGE ON SEQUENCES TO app_user;
```

`\password app_user` ile kasadaki ayrı uygulama parolasını girin. [API'ye](docker-compose.md) yalnız bu parolanın servis UID'sine ait `0600` kopyasını bağlayın. `/docker-entrypoint-initdb.d` altındaki başlangıç betikleri yalnız ilk boş kümede çalışır. Mevcut veriyi düzeltmek için veri dizinini silmeyin.

`pg_isready` erişim yetkisini sınamaz. Uygulama ağındaki gerçek istemciden `psql -h db -U app_user -d app_production -W -XAtc "SELECT current_user, current_database(), current_setting('is_superuser'), 1;"` çalıştırın. Hesap `app_user`, veritabanı `app_production`, yönetici bayrağı `off` olmalı. Beklenen tablo erişimini ayrıca sınayın.

## Dene ile kayıt eşiğini değiştirin

Bu bağımsız PostgreSQL 16 alıştırmasında dosya host üzerinde ve `conf.d` etkin. Gerçek günlüklerde hassas sorgu içeriği bulunabilir. Erişim ve saklama süresini önceden sınırlayın.

```bash
sudo -u postgres psql -XAtc 'SHOW log_min_duration_statement;'
sudo cp -n /etc/postgresql/16/main/conf.d/90-duration.conf /etc/postgresql/16/main/duration.before
sudo nano /etc/postgresql/16/main/conf.d/90-duration.conf
```

```ini
log_min_duration_statement = 750
```

Hata sorgusu satır döndürürse yüklemeyin. Yeni bağlantıda `750ms` bekleyin.

```bash
sudo -u postgres psql -XAtc 'SELECT error FROM pg_file_settings WHERE error IS NOT NULL;'
sudo -u postgres psql -XAtc 'SELECT pg_reload_conf();'
sudo -u postgres psql -XAtc 'SHOW log_min_duration_statement;'
```

```bash
sudo cp /etc/postgresql/16/main/duration.before /etc/postgresql/16/main/conf.d/90-duration.conf
sudo -u postgres psql -XAtc 'SELECT error FROM pg_file_settings WHERE error IS NOT NULL;'
sudo -u postgres psql -XAtc 'SELECT pg_reload_conf();'
sudo -u postgres psql -XAtc 'SHOW log_min_duration_statement;'
```

İlk değer `-1` geri gelmeli. Konteynerde komut satırından verilen ayarlar için önceki Compose dosyasını yükleyip servisi yeniden oluşturun. [Bellek ve kilit denetimlerini](../recipes/postgres.md) ve [geri yükleme provasını](../how-to/disaster-recovery-drill.md) tamamlayın.
