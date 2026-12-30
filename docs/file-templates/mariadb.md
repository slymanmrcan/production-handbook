# MariaDB için özel ağ, karakter kümesi ve yedekleme

Yeni bir MariaDB 11.4 kurulumu için `/opt/mariadb` altında çalışın. MySQL veri dizinini bu imaja taşımayın. [Motor ve sorgu kontrollerini](../recipes/mysql.md) ayrıca uygulayın.

## 🏗️ Klasör Yapısı

```text
mariadb/
├── compose.yaml
├── secrets/
│   ├── db_root_password.txt
│   ├── db_app_password.txt
│   └── dump.cnf
├── configs/
│   └── my.cnf
└── data/                    # Veritabanı dosyaları
```

---

## 🐳 Docker Compose Dosyası

`compose.yaml`:

```yaml
services:
  mariadb:
    image: mariadb:11.4.14
    user: mysql
    restart: unless-stopped

    # Güvenlik - Docker Secrets kullanımı
    secrets:
      - db_root_password
      - db_app_password
      - dump_config

    environment:
      MARIADB_ROOT_PASSWORD_FILE: /run/secrets/db_root_password
      MARIADB_DATABASE: app_db
      MARIADB_USER: app_user
      MARIADB_ROOT_HOST: localhost
      MARIADB_PASSWORD_FILE: /run/secrets/db_app_password
      TZ: Europe/Istanbul

    expose: ["3306"]

    volumes:
      - ./data:/var/lib/mysql
      - ./configs/my.cnf:/etc/mysql/conf.d/custom.cnf:ro

    # --- GÜVENLİK (HARDENING) ---
    cap_drop:
      - ALL
    pids_limit: 384
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }

    security_opt:
      - no-new-privileges:true

    # --- KAYNAK LİMİTLERİ ---
    mem_limit: 2g
    mem_reservation: 512m
    cpus: 2.0

    # --- SAĞLIK KONTROLÜ ---
    healthcheck:
      test: ["CMD", "healthcheck.sh", "--connect", "--innodb_initialized"]
      interval: 10s
      timeout: 5s
      retries: 3
      start_period: 30s

    networks:
      - backend

secrets:
  db_root_password:
    file: ./secrets/db_root_password.txt
  db_app_password:
    file: ./secrets/db_app_password.txt
  dump_config:
    file: ./secrets/dump.cnf

networks:
  backend:
    driver: bridge
    internal: true
```

---

## 🔐 İlk kurulum için dosyalar

Boş bir dizinde, standart Docker kullanıcı eşlemesiyle çalışın. Üretimde önceden yönetilen parolaları güvenli kasadan teslim edin. Aşağıdaki Bash örneği yeni bir kurulumda iki bağımsız parola üretir. Dosyaları ve yedekleri Git dışında tutun. Mevcut veriye veya kullanıcı eşlemesi farklı bir sisteme bu hazırlığı uygulamayın.

```bash title="İlk kurulum · gerçek ortam" frame="code"
set -Eeuo pipefail
umask 077
install -d -m 755 configs
install -d -m 700 secrets
docker pull mariadb:11.4.14
db_uid=$(docker run --rm --network none --user mysql --entrypoint id mariadb:11.4.14 -u mysql)
db_gid=$(docker run --rm --network none --user mysql --entrypoint id mariadb:11.4.14 -g mysql)
test ! -e data
sudo install -d -m 700 -o "$db_uid" -g "$db_gid" data
(
  set -C
  openssl rand -hex 32 > secrets/db_root_password.txt
  openssl rand -hex 32 > secrets/db_app_password.txt
  { printf '[client]\nuser=app_user\npassword='; cat secrets/db_app_password.txt; } > secrets/dump.cnf
)
sudo chown "$db_uid:$db_gid" secrets/{db_root_password.txt,db_app_password.txt,dump.cnf}
sudo stat -c '%u:%g %a %n' secrets/{db_root_password.txt,db_app_password.txt,dump.cnf}
```

Üç dosya da `600` ve `mysql` hesabının sayısal UID/GID değerleriyle görünmeli. İstemci dosyası, parolanın süreç argümanlarında yer almasını önler. Parola değişiminde bu dosyayı da yenileyin. [MariaDB imajının başlangıç ayarları](https://mariadb.com/docs/server/server-management/automated-mariadb-deployment-and-administration/docker-and-mariadb/mariadb-server-docker-official-image-environment-variables) yalnızca boş veri dizininde kullanıcı oluşturur.

## ⚙️ Performans Ayarları (`my.cnf`)

`configs/my.cnf`:

```ini
[mysqld]
# --- BAĞLANTI AYARLARI ---
max_connections = 200
connect_timeout = 10
wait_timeout = 600
max_allowed_packet = 64M

# --- BELLEK YÖNETİMİ ---
# 2 GiB konteynerde yük testi için başlangıç değeri
innodb_buffer_pool_size = 1G
innodb_log_file_size = 256M
innodb_log_buffer_size = 16M

# --- PERFORMANS ---
innodb_flush_log_at_trx_commit = 1
innodb_file_per_table = 1

# --- KARAKTER SETİ ---
character-set-server = utf8mb4
collation-server = utf8mb4_unicode_ci

# --- LOGLAMA ---
# Hata günlüğü stderr üzerinden Docker log sürücüsüne gider.
slow_query_log = 0
slow_query_log_file = /var/lib/mysql/slow.log
long_query_time = 2

# --- GÜVENLİK ---
# Bu adres konteynerin kendi ağ ad alanındadır.
bind-address = 0.0.0.0
skip-name-resolve = 1

# --- ARIA STORAGE ENGINE (MariaDB'ye özgü) ---
aria_pagecache_buffer_size = 128M
```

---

## Gerçek bağlantıyı doğrulayın

`MARIADB_USER` ilk açılışta `app_db` üzerinde geniş yetkiler alır. Uygulama devreye girmeden önce `SHOW GRANTS` ile inceleyin, gereksiz DDL haklarını kaldırın. Migration için ayrı hesap kullanın. Dosya bağlarında `configs/my.cnf` servis için okunabilir, parola dosyaları yalnız servis UID'si için okunabilir olmalı.

```bash title="Proje dizininde gerçek bağlantı" frame="code"
set -Eeuo pipefail
chmod 644 configs/my.cnf
docker compose config --quiet
docker compose up -d --wait mariadb
docker compose exec -T mariadb healthcheck.sh --connect --innodb_initialized
docker compose exec -T mariadb mariadb --defaults-extra-file=/run/secrets/dump_config -D app_db -NBe 'SELECT CURRENT_USER(), DATABASE(), 1;'
```

[Sağlık betiği](https://mariadb.com/docs/server/server-management/automated-mariadb-deployment-and-administration/docker-and-mariadb/using-healthcheck-sh) ve istemci sorgusu farklı kontrollerdir. Uygulama ağından da aynı hesabı sınayın. Yavaş sorgu kaydını açarsanız hassas içerik ve dosya dönüşümü için ayrıca önlem alın.

## Dene ile karakter kümesini kontrol edin

Bu alıştırmada paketle kurulmuş MariaDB ve yetkili yerel socket oturumu var. Başlangıç ayarı `utf8mb3`. Mevcut tabloları dönüştürmeden yeni veritabanlarının varsayılanını değiştirin.

```bash
sudo mariadb -NBe 'SELECT @@character_set_server, @@collation_server;'
sudo cp -n /etc/mysql/mariadb.conf.d/90-charset.cnf /etc/mysql/charset.before
sudo nano /etc/mysql/mariadb.conf.d/90-charset.cnf
```

```ini
[mysqld]
character-set-server=utf8mb4
collation-server=utf8mb4_unicode_ci
```

`my_print_defaults` yalnız belirtilen dosyadan okunan seçenekleri gösterir. Bu kontrol motorun açılacağını garanti etmez. Gerçek sunucuda yeniden başlatma için bakım penceresi ayırın.

```bash
sudo my_print_defaults --defaults-file=/etc/mysql/mariadb.conf.d/90-charset.cnf mysqld
sudo systemctl restart mariadb
sudo mariadb -NBe 'SELECT @@character_set_server, @@collation_server;'
```

Dene'de ayarı geri alın. Daha önce oluşturulmuş veritabanlarının ve sütunların karakter kümeleri bu adımla değişmez.

```bash
sudo cp /etc/mysql/charset.before /etc/mysql/mariadb.conf.d/90-charset.cnf
sudo my_print_defaults --defaults-file=/etc/mysql/mariadb.conf.d/90-charset.cnf mysqld
sudo systemctl restart mariadb
sudo mariadb -NBe 'SELECT @@character_set_server, @@collation_server;'
```

## 💾 Yedekleme

Bu örnek InnoDB tabloları için mantıksal bir `app_db` yedeğidir. Kullanıcı hesaplarını, diğer veritabanlarını ve saklı yordamları kapsamaz. Yedek sırasında şema değişikliği yapmayın.

```bash title="InnoDB yedeği · gerçek ortam" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd /opt/mariadb
mkdir -p backups
tmp=$(mktemp backups/app_db.XXXXXXXX)
trap 'rm -f -- "$tmp"' EXIT
docker compose exec -T mariadb mariadb-dump \
  --defaults-extra-file=/run/secrets/dump_config \
  --single-transaction --quick --skip-lock-tables app_db | gzip > "$tmp"
gzip -t "$tmp"
mv "$tmp" "$tmp.sql.gz"
```

Zamanlayıcıyı kurmadan önce çalışma dizinini ve yetkileri kontrol edin. `gzip -t` yalnızca arşiv bütünlüğünü sınar. Yedeği sunucu dışına aktarın, saklama politikasını belirleyin ve [izole geri yükleme provası](../how-to/disaster-recovery-drill.md) yapın.

## 🔧 Bakım Komutları

### Veritabanı Boyutu

```sql
SELECT
    table_schema AS 'Database',
    ROUND(SUM(data_length + index_length) / 1024 / 1024, 2) AS 'Size (MB)'
FROM information_schema.tables
GROUP BY table_schema;
```
