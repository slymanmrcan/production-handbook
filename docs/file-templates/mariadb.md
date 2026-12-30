# MariaDB (Production Ready) 🐬

MariaDB, MySQL'in açık kaynak fork'u olup, Oracle kontrolünden bağımsız, topluluk odaklı bir veritabanıdır. Performans ve güvenlik açısından optimize edilmiştir.

---

## ⚖️ MariaDB vs MySQL vs PostgreSQL

| Özellik            | MariaDB                          | MySQL                 | PostgreSQL                    |
| :----------------- | :------------------------------- | :-------------------- | :---------------------------- |
| **Lisans**         | GPL (Özgür)                      | GPL (Oracle kontrolü) | PostgreSQL License            |
| **Performans**     | Hızlı (özellikle küçük işlemler) | Hızlı                 | Çok güçlü (karmaşık sorgular) |
| **Storage Engine** | Aria, InnoDB, ColumnStore        | InnoDB                | Native (MVCC)                 |
| **Kullanım**       | Web uygulamaları, WordPress      | Genel amaçlı          | Analitik, büyük veri          |

---

## 🏗️ Klasör Yapısı

```text
mariadb/
├── docker-compose.yml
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

`docker-compose.yml`:

```yaml
services:
  mariadb:
    image: mariadb:11.4
    user: mysql
    container_name: production_mariadb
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
      - backend_net

secrets:
  db_root_password:
    file: ./secrets/db_root_password.txt
  db_app_password:
    file: ./secrets/db_app_password.txt
  dump_config:
    file: ./secrets/dump.cnf

networks:
  backend_net:
    driver: bridge
    internal: true
```

---

## 🔐 İlk kurulum için dosyalar

Boş bir dizinde, standart Docker kullanıcı eşlemesiyle çalışın. Üretimde önceden yönetilen parolaları güvenli kasadan teslim edin. Aşağıdaki Bash örneği yeni bir kurulumda iki bağımsız parola üretir. Dosyaları ve yedekleri Git dışında tutun. Mevcut veriye veya kullanıcı eşlemesi farklı bir sisteme bu hazırlığı uygulamayın.

```bash
set -Eeuo pipefail
umask 077
mkdir -p configs
install -d -m 700 secrets
docker pull mariadb:11.4
db_uid=$(docker run --rm --network none --entrypoint id mariadb:11.4 -u mysql)
db_gid=$(docker run --rm --network none --entrypoint id mariadb:11.4 -g mysql)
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
# Toplam RAM'in %50-70'i
innodb_buffer_pool_size = 1G
innodb_log_file_size = 256M
innodb_log_buffer_size = 16M



# --- PERFORMANS ---
innodb_flush_log_at_trx_commit = 1
innodb_flush_method = O_DIRECT
innodb_file_per_table = 1

# --- KARAKTER SETİ ---
character-set-server = utf8mb4
collation-server = utf8mb4_unicode_ci

# --- LOGLAMA ---
# Hata günlüğü stderr üzerinden Docker log sürücüsüne gider.
slow_query_log = 1
slow_query_log_file = /var/lib/mysql/slow.log
long_query_time = 2

# --- GÜVENLİK ---
# Bu adres konteynerin kendi ağ ad alanındadır.
bind-address = 0.0.0.0  # Docker network içinde erişim için
skip-name-resolve = 1   # DNS lookup'ı atla (performans)

# --- ARIA STORAGE ENGINE (MariaDB'ye özgü) ---
aria_pagecache_buffer_size = 128M
```

---

## 🚀 Başlatma ve doğrulama

`configs/my.cnf` dosyasını `mysql` kullanıcısı okuyabilmeli. Bu dosyada parola bulunmaz. Yavaş sorgu günlüğü için ayrıca saklama süresi ve disk alarmı tanımlayın.

```bash
chmod 644 configs/my.cnf
docker compose config --quiet
docker compose up -d --wait
docker port production_mariadb
docker compose exec -T mariadb mariadb --defaults-extra-file=/run/secrets/dump_config app_db -e 'SELECT CURRENT_USER(), DATABASE();'
```

Port listesi boş olmalı. Sorgu `app_user` hesabıyla `app_db` veritabanında çalışmalı. Bu kullanıcı başlangıçta kendi veritabanında geniş yetkilere sahiptir. Uygulama için gereken izinleri daraltın. Ayrı bir yedekleme hesabı kullanıyorsanız istemci dosyasını ve izinlerini bu hesaba göre hazırlayın.

## 💾 Yedekleme

Bu örnek InnoDB tabloları için mantıksal bir `app_db` yedeğidir. Kullanıcı hesaplarını, diğer veritabanlarını ve saklı yordamları kapsamaz. Yedek sırasında şema değişikliği yapmayın.

```bash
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

### Tablo Optimizasyonu

```sql
-- Bakım aralığında seçilen tabloyu optimize et
OPTIMIZE TABLE table_name;

-- Seçilen tabloyu analiz et
ANALYZE TABLE table_name;
```

### Yavaş Sorguları Görüntüleme

```bash
docker exec production_mariadb tail -f /var/lib/mysql/slow.log
```

---

## 🔒 Güvenlik İpuçları

- API yalnızca `backend_net` üzerinden `mariadb:3306` adresine bağlanır. Proxy veri ağına katılmaz.
- Uygulama parolasını API kullanıcısına ayrı bir dosya olarak teslim edin. Root parolasını uygulamaya vermeyin.
- `innodb_buffer_pool_size` için konteynerin bellek sınırından bağlantı, sorgu ve diğer önbellek maliyetlerini çıkarın.

## 🐛 Sorun Giderme

**Container başlamıyor:**

```bash
docker logs production_mariadb --tail 50
```

**Bağlantı hatası:**

```bash
# Port dinliyor mu?
docker exec production_mariadb healthcheck.sh --connect --innodb_initialized

# Kullanıcı var mı?
docker exec -it production_mariadb mariadb -u root -p -e "SELECT User, Host FROM mysql.user;"
```

**Yavaş sorgular:**

```sql
SHOW FULL PROCESSLIST;
SHOW ENGINE INNODB STATUS\G
```
