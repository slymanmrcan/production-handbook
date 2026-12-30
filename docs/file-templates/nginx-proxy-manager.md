# Nginx Proxy Manager (Production Ready) 🌐

**Nginx Proxy Manager (NPM)**, Let's Encrypt TLS sertifikalarını ve reverse proxy host kayıtlarını web arayüzü üzerinden yönetmenizi sağlayan bir edge proxy aracıdır.

> [!IMPORTANT]
> **Parola dosyası sözdizimi farkı:**
> Nginx Proxy Manager resmî imajı, bir ortam değişkenini dosyadan okumak için değişken adının sonuna **çift alt çizgi** (`__FILE`) ekler (`DB_MYSQL_PASSWORD__FILE`, `DB_POSTGRES_PASSWORD__FILE`).
> Buna karşılık resmî MariaDB ve PostgreSQL imajları **tek alt çizgi** (`_FILE`) kullanır (`MARIADB_PASSWORD_FILE`, `POSTGRES_PASSWORD_FILE`). İki yazımı birbirine karıştırmayın.

## ⚖️ Hangi Veritabanı Seçeneğini Kullanmalıyım?

| Seçenek | Ne Zaman Kullanılır | Avantaj | Dikkat Edilecek Nokta |
| :--- | :--- | :--- | :--- |
| **🐬 Yeni MariaDB (Önerilen)** | Sıfırdan kurulum, 2 GB+ RAM | İzole, hafif, kolay yedeklenir | Ayrı DB konteyneri gerekir |
| **🐘 Yeni PostgreSQL** | Sunucuda PostgreSQL standardı varsa | Tek veritabanı motoru disiplini | Ayrı DB konteyneri gerekir |
| **🔗 Mevcut PostgreSQL / MariaDB** | Halihazırda çalışan izole DB varsa | RAM tasarrufu | Yalnızca iç ağdan bağlanır; DB portu dışarı açılmaz |
| **🍃 SQLite** | Düşük kaynaklı küçük VPS (`< 1 GB` RAM) | Ek konteyner gerekmez | Yüksek eşzamanlılıkta sınırlıdır |

---

## 🔐 Ön Hazırlık: Dizinler, Ağ ve Secret Dosyaları

NPM yönetim paneli (`81/tcp`) asla `0.0.0.0` üzerinde yayınlanmaz; yalnızca `127.0.0.1:81:81` adresine bağlanır. Public web trafiği (`80/443`) `npm_public` ağı üzerinden uygulamalara iletilirken, veritabanı bağlantısı `internal: true` olarak tanımlı ayrı bir `npm_internal` ağında izole edilir.

:::caution[Ortak köprü üzerinden panel erişimi]
Loopback bağlaması host yayınını sınırlar. [Aynı köprüdeki konteynerler](https://docs.docker.com/engine/network/drivers/bridge/) birbirlerinin dinleyen portlarına erişebilir. Yalnız hosttan yönetim isteniyorsa ağ politikasında uygulama ağlarından NPM’in 81/tcp portuna gidişi engelleyin. NPM’den uygulamanın web portuna gidişi ve yanıt trafiğini koruyun. Kullandığınız ağ sürücüsü bu ayrımı uygulayamıyorsa paneli ayrı bir yönetim sınırında izole etmeden yayına geçmeyin.
:::

Yeni bir kurulumda `/opt/npm` dizinini ve parola dosyalarını hazırlayın (parola dosyalarını Git dışında tutun):

```bash
set -Eeuo pipefail
umask 077

sudo install -d -m 755 /opt/npm
cd /opt/npm
mkdir -p data letsencrypt
install -d -m 700 secrets

(
  set -C
  openssl rand -hex 32 > secrets/npm_db_password.txt
  openssl rand -hex 32 > secrets/npm_db_root_password.txt
)

# Uygulamaların bağlanacağı ortak proxy ağı (yoksa oluşturun)
docker network inspect npm_public >/dev/null 2>&1 || docker network create npm_public
```

> [!NOTE]
> Yeni bir MariaDB veya PostgreSQL konteyneri (`user: mysql` veya `user: postgres`) kullanacaksanız, `secrets/` ve veri dizini sahipliğini ilgili veritabanı imajındaki sayısal UID/GID değerine eşleyin. Ayrıntılı UID/GID hazırlığı için [MariaDB Şablonu](./mariadb.md) ve [PostgreSQL Şablonu](./postgres.md) sayfalarına bakın.

---

## 🐬 Seçenek 1: Yeni MariaDB ile Kurulum (Önerilen)

`/opt/npm` klasör yapısı:

```text
/opt/npm/
├── docker-compose.yml
├── secrets/
│   ├── npm_db_password.txt
│   └── npm_db_root_password.txt
├── data/
├── letsencrypt/
└── mariadb/
```

Veri dizini ve secret dosyası sahipliğini `mariadb:11.4` içindeki `mysql` kullanıcısına ayarlayın:

```bash
set -Eeuo pipefail
cd /opt/npm
docker pull mariadb:11.4
db_uid=$(docker run --rm --network none --entrypoint id mariadb:11.4 -u mysql)
db_gid=$(docker run --rm --network none --entrypoint id mariadb:11.4 -g mysql)
test ! -e mariadb
sudo install -d -m 700 -o "$db_uid" -g "$db_gid" mariadb
sudo chown "$db_uid:$db_gid" secrets/npm_db_password.txt secrets/npm_db_root_password.txt
sudo stat -c '%u:%g %a %n' secrets/npm_db_password.txt secrets/npm_db_root_password.txt
```

`/opt/npm/docker-compose.yml`:

```yaml
services:
  app:
    image: jc21/nginx-proxy-manager:2.17.1
    container_name: npm_app
    restart: unless-stopped
    ports:
      - "80:80"
      - "127.0.0.1:81:81"
      - "443:443"
    environment:
      TZ: Europe/Istanbul
      DISABLE_IPV6: "true"
      DB_MYSQL_HOST: db
      DB_MYSQL_PORT: 3306
      DB_MYSQL_USER: npm
      DB_MYSQL_PASSWORD__FILE: /run/secrets/npm_db_password
      DB_MYSQL_NAME: npm
    secrets:
      - npm_db_password
    volumes:
      - ./data:/data
      - ./letsencrypt:/etc/letsencrypt
    depends_on:
      db:
        condition: service_healthy
    networks:
      - npm_public
      - npm_internal
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - DAC_OVERRIDE
      - FOWNER
      - NET_BIND_SERVICE
      - SETGID
      - SETUID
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
      test: ["CMD", "/usr/bin/check-health"]
      interval: 15s
      timeout: 5s
      retries: 3
      start_period: 30s

  db:
    image: mariadb:11.4
    user: mysql
    container_name: npm_db
    restart: unless-stopped
    expose:
      - "3306"
    environment:
      TZ: Europe/Istanbul
      MARIADB_ROOT_PASSWORD_FILE: /run/secrets/npm_db_root_password
      MARIADB_DATABASE: npm
      MARIADB_USER: npm
      MARIADB_PASSWORD_FILE: /run/secrets/npm_db_password
      MARIADB_ROOT_HOST: localhost
    secrets:
      - npm_db_root_password
      - npm_db_password
    volumes:
      - ./mariadb:/var/lib/mysql
    networks:
      - npm_internal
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
      test: ["CMD", "healthcheck.sh", "--connect", "--innodb_initialized"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 30s

secrets:
  npm_db_password:
    file: ./secrets/npm_db_password.txt
  npm_db_root_password:
    file: ./secrets/npm_db_root_password.txt

networks:
  npm_public:
    external: true
  npm_internal:
    driver: bridge
    internal: true
```

> [!NOTE]
> `npm_app` konteyneri içinde `s6-overlay`, Nginx ve Certbot birlikte çalıştığı için yalnızca gereken en dar Linux yetkileri (`NET_BIND_SERVICE`, `SETUID`, `SETGID`, `CHOWN`, `DAC_OVERRIDE`, `FOWNER`) geri verilmiştir. Tamamen `non-root` ve sıfır yetkili bir reverse proxy gerekiyorsa [Nginx Reçetesi](../recipes/nginx.md) veya [Traefik Reçetesi](../recipes/traefik.md) tercih edin.

---

## 🐘 Seçenek 2: Yeni PostgreSQL ile Kurulum

Mevcut altyapınız PostgreSQL odaklıysa `db` servisi için `postgres:16-alpine` kullanabilirsiniz. Veri dizini ve secret dosyası sahipliğini `postgres` kullanıcısının sayısal UID/GID değerine eşleyin:

```bash
set -Eeuo pipefail
cd /opt/npm
docker pull postgres:16-alpine
pg_uid=$(docker run --rm --network none --entrypoint id postgres:16-alpine -u postgres)
pg_gid=$(docker run --rm --network none --entrypoint id postgres:16-alpine -g postgres)
test ! -e postgres
sudo install -d -m 700 -o "$pg_uid" -g "$pg_gid" postgres
sudo chown "$pg_uid:$pg_gid" secrets/npm_db_password.txt
sudo stat -c '%u:%g %a %n' secrets/npm_db_password.txt
```

`/opt/npm/docker-compose.yml`:

```yaml
services:
  app:
    image: jc21/nginx-proxy-manager:2.17.1
    container_name: npm_app
    restart: unless-stopped
    ports:
      - "80:80"
      - "127.0.0.1:81:81"
      - "443:443"
    environment:
      TZ: Europe/Istanbul
      DISABLE_IPV6: "true"
      DB_POSTGRES_HOST: db
      DB_POSTGRES_PORT: 5432
      DB_POSTGRES_USER: npm
      DB_POSTGRES_PASSWORD__FILE: /run/secrets/npm_db_password
      DB_POSTGRES_NAME: npm
    secrets:
      - npm_db_password
    volumes:
      - ./data:/data
      - ./letsencrypt:/etc/letsencrypt
    depends_on:
      db:
        condition: service_healthy
    networks:
      - npm_public
      - npm_internal
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - DAC_OVERRIDE
      - FOWNER
      - NET_BIND_SERVICE
      - SETGID
      - SETUID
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
      test: ["CMD", "/usr/bin/check-health"]
      interval: 15s
      timeout: 5s
      retries: 3
      start_period: 30s

  db:
    image: postgres:16-alpine
    user: postgres
    container_name: npm_db
    restart: unless-stopped
    init: true
    expose:
      - "5432"
    environment:
      TZ: Europe/Istanbul
      POSTGRES_USER: npm
      POSTGRES_PASSWORD_FILE: /run/secrets/npm_db_password
      POSTGRES_DB: npm
    secrets:
      - npm_db_password
    volumes:
      - ./postgres:/var/lib/postgresql/data
    networks:
      - npm_internal
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp
    pids_limit: 256
    mem_limit: 512m
    cpus: 1.0
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U npm -d npm"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 20s

secrets:
  npm_db_password:
    file: ./secrets/npm_db_password.txt

networks:
  npm_public:
    external: true
  npm_internal:
    driver: bridge
    internal: true
```

---

## 🔗 Seçenek 3: Mevcut PostgreSQL veya MariaDB'ye Bağlanma

Sunucuda zaten izole bir veritabanı konteyneri (ör. `production_db` veya `production_mariadb`) çalışıyorsa NPM için ikinci bir DB konteyneri açmadan aynı sunucudaki mevcut veritabanına bağlanabilirsiniz.

> [!WARNING]
> **Ağ izolasyonu kuralı:** Mevcut DB konteynerini asla `npm_public` ağına eklemeyin. NPM yalnızca kendi DB erişimi için ayrılmış `internal: true` bir ağa (`npm_db_net` gibi) katılmalıdır. Uygulamalarınızın ana veri ağıyla NPM'in ağını mümkünse ayrı tutun.

### A. Mevcut PostgreSQL Hazırlığı

1. Özel ağı oluşturun ve mevcut `production_db` konteynerini bu ağa bağlayın:

```bash
docker network create --internal npm_db_net
docker network connect npm_db_net production_db
```

2. `production_db` içinde NPM için ayrı bir kullanıcı ve veritabanı açın. Parolayı komut geçmişinde bırakmamak için etkileşimli `\password` kullanın ve `secrets/npm_db_password.txt` içine aynı parolayı yazın:

```bash
docker exec -it production_db psql -U postgres
```

```sql
CREATE USER npm_user WITH LOGIN;
\password npm_user
CREATE DATABASE npm_db OWNER npm_user;
\c npm_db
GRANT USAGE, CREATE ON SCHEMA public TO npm_user;
\q
```

3. `/opt/npm/docker-compose.yml` dosyasında `db` servisi olmadan yalnızca `app` servisini tanımlayın:

```yaml
services:
  app:
    image: jc21/nginx-proxy-manager:2.17.1
    container_name: npm_app
    restart: unless-stopped
    ports:
      - "80:80"
      - "127.0.0.1:81:81"
      - "443:443"
    environment:
      TZ: Europe/Istanbul
      DISABLE_IPV6: "true"
      DB_POSTGRES_HOST: production_db
      DB_POSTGRES_PORT: 5432
      DB_POSTGRES_USER: npm_user
      DB_POSTGRES_PASSWORD__FILE: /run/secrets/npm_db_password
      DB_POSTGRES_NAME: npm_db
    secrets:
      - npm_db_password
    volumes:
      - ./data:/data
      - ./letsencrypt:/etc/letsencrypt
    networks:
      - npm_public
      - npm_db_net
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - DAC_OVERRIDE
      - FOWNER
      - NET_BIND_SERVICE
      - SETGID
      - SETUID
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
      test: ["CMD", "/usr/bin/check-health"]
      interval: 15s
      timeout: 5s
      retries: 3
      start_period: 30s

secrets:
  npm_db_password:
    file: ./secrets/npm_db_password.txt

networks:
  npm_public:
    external: true
  npm_db_net:
    external: true
```

### B. Mevcut MariaDB Farkı

Mevcut bir `production_mariadb` konteynerine bağlanıyorsanız aynı `npm_db_net` modelini kullanıp `environment` bloğunu aşağıdaki gibi uyarlayın:

```yaml
environment:
  TZ: Europe/Istanbul
  DISABLE_IPV6: "true"
  DB_MYSQL_HOST: production_mariadb
  DB_MYSQL_PORT: 3306
  DB_MYSQL_USER: npm_user
  DB_MYSQL_PASSWORD__FILE: /run/secrets/npm_db_password
  DB_MYSQL_NAME: npm_db
```

MariaDB tarafında ayrı kullanıcı ve veritabanını yalnızca `npm_db` yetkisiyle tanımlayın (`root` hesabını kullanmayın):

```bash
docker exec -it production_mariadb mariadb -u root -p
```

```sql
CREATE DATABASE npm_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'npm_user'@'%' IDENTIFIED BY '<secret-dosyasindaki-parola>';
GRANT ALL PRIVILEGES ON npm_db.* TO 'npm_user'@'%';
FLUSH PRIVILEGES;
EXIT;
```

---

## 🍃 Seçenek 4: SQLite (Düşük Kaynaklı VPS)

Ekstra veritabanı konteyneri çalıştırmak istemediğiniz düşük RAM'li bir sunucuda `DB_*` değişkenlerini tanımlamadan varsayılan SQLite arka ucunu kullanabilirsiniz:

```yaml
services:
  app:
    image: jc21/nginx-proxy-manager:2.17.1
    container_name: npm_app
    restart: unless-stopped
    ports:
      - "80:80"
      - "127.0.0.1:81:81"
      - "443:443"
    environment:
      TZ: Europe/Istanbul
      DISABLE_IPV6: "true"
    volumes:
      - ./data:/data
      - ./letsencrypt:/etc/letsencrypt
    networks:
      - npm_public
    cap_drop:
      - ALL
    cap_add:
      - CHOWN
      - DAC_OVERRIDE
      - FOWNER
      - NET_BIND_SERVICE
      - SETGID
      - SETUID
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
      test: ["CMD", "/usr/bin/check-health"]
      interval: 15s
      timeout: 5s
      retries: 3
      start_period: 30s

networks:
  npm_public:
    external: true
```

---

## 🔌 Uygulamaları `npm_public` Ağına Bağlama

İki ayrı ağ kullanmamızın nedeni **sorumluluk ayrımıdır**:

1. **`npm_public` (Proxy Ağı):** Yalnızca NPM ve dışarıya sunulacak web uygulamaları bu ağa katılır. Uygulama konteyneri host üzerinde port yayınlamaz (`ports:` yok), yalnızca iç portunu (`expose:`) açar.
2. **`npm_internal` (Özel DB Ağı):** `internal: true` olarak tanımlıdır; yalnızca NPM ve kendi veritabanı buradadır. Web uygulamalarından biri ele geçirilse bile NPM'in veritabanına ağ erişimi olmaz.

Bir uygulamayı NPM arkasına almak için:

```yaml
services:
  shop-web:
    image: nginxinc/nginx-unprivileged:1.27-alpine
    container_name: shop-web
    restart: unless-stopped
    expose:
      - "8080"
    networks:
      - app_internal
      - npm_public

networks:
  app_internal:
    internal: true
  npm_public:
    external: true
```

NPM panelinde yeni **Proxy Host** oluştururken **Forward Hostname / IP** alanına konteyner/servis adını (`shop-web`), **Forward Port** alanına iç portu (`8080`) yazın. Sabit konteyner IP'si kullanmayın; konteyner yeniden oluştuğunda Docker gömülü DNS aynı adı güncel IP'ye çözer.

---

## 🚀 Başlatma ve Doğrulama (Deployment Verification)

Compose dosyasını servisleri başlatmadan önce doğrulayın, ardından ayağa kaldırıp tüm güvenlik sınırlarını kontrol edin:

```bash
cd /opt/npm
docker compose config --quiet
docker compose up -d --wait
docker compose ps
```

Ağ, port ve secret izolasyonunu doğrulayın:

```bash
# 1. Yönetim paneli yalnızca IPv4 loopback'te olmalı (127.0.0.1:81)
docker port npm_app 81/tcp

# 2. Panel yerel loopback'ten yanıt vermeli
curl -sI http://127.0.0.1:81/ | head -n 1

# 3. Düz metin DB parolası container env içinde görünmemeli (yalnızca __FILE yolu olmalı)
docker inspect npm_app --format '{{json .Config.Env}}'

# 4. npm_public ağında yalnızca NPM ve hedef web uygulamaları bulunmalı (DB olmamalı)
docker network inspect -f '{{range .Containers}}{{println .Name}}{{end}}' npm_public | grep . | sort

# 5. DB konteyneri (varsa) host portu yayınlamamalı
docker port npm_db
```

Beklenen sonuç:

- `docker compose ps` çıktısında `npm_app` (ve varsa `npm_db`) `healthy` görünmeli.
- `docker port npm_app 81/tcp` çıktısı yalnızca `127.0.0.1:81` dönmeli; yetkili dış bir test noktasından `http://<sunucu>:81` erişilememeli.
- Her ortak ağda yetkili bir test istemcisinden önce NPM adını doğrulayın. `curl -sS --connect-timeout 3 -o /dev/null -w '%{http_code}' http://npm_app:81/` bir HTTP yanıtı almamalı. 401 veya 403 de ağ erişimi olduğunu gösterir. DNS hatasını engel saymayın. Test penceresinde ilgili engel sayacını ve hosttan panel erişimini birlikte kontrol edin.
- Aynı anda dış test istemcisinden 81/tcp engelini, `curl -fsS https://shop.example.com/healthz` ile mağaza yanıtını doğrulayın. Herhangi bir yön beklenenden farklıysa son onaylı izolasyon politikasına dönün.
- `docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' npm_app | cut -d= -f1` ile yalnız anahtar adlarını inceleyin. Parola için dosya başvurusu kullanılmalı.
- `npm_public` listesinde `npm_db` veya `production_db` yer almamalı.

---

## 🔒 Yönetim Paneli Erişimi ve Yedekleme

İlk kurulumda varsayılan yönetici hesabının e-posta ve parolasını hemen değiştirin. SSH politikanız yerel port yönlendirmeye izin veriyorsa yönetim bilgisayarınızdan tünel açıp `http://127.0.0.1:8081` adresinden panele erişin:

```bash
ssh -N -L 127.0.0.1:8081:127.0.0.1:81 user@sunucu.example.com
```

Yedekleme planına `/opt/npm/data`, `/opt/npm/letsencrypt` ve NPM veritabanını (`npm_db` dump'ı) mutlaka dahil edin; kurtarma provası için [Felaket Kurtarma Provası](../how-to/disaster-recovery-drill.md) rehberini izleyin. Ağ kuralları ve Docker sürüm notu için [Docker Gateway](../security/docker-gateway.md) sayfasına bakın.
