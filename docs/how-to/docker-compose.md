# Docker Compose ile servisleri yönetme

Compose, bir uygulamanın servislerini, ağlarını ve kalıcı verilerini aynı proje altında yönetir. Bu rehberde [Compose v2 eklentisini](docker.md) kullanıyoruz. Önce çalışan örneği okuyun, sonra tek bir ayarı değiştirip hangi işlemle uygulandığını gözlemleyin.

## 1. Projeyi tanıyın

**Dene** içindeki `orders` projesinde `web` ve `db` baştan çalışıyor. Yerel eğitim imajları sağlık denetimi içerir. Web imajında `getent` ve `nc` araçları da hazırdır. Örnekteki imaj adlarını gerçek bir kayıt deposundan çekmeye çalışmayın.

```bash
docker compose version
cat compose.yaml
docker compose config --quiet
echo $?
docker compose config --services
docker compose ps
docker compose port web 8080
```

Doğrulamanın sessizce `0` döndürmesi, Compose modelinin okunabildiğini gösterir. Çalışan servisleri `ps` ile ayrıca kontrol edin. Uygulama `127.0.0.1:4000` üzerinden erişilebilir. `db` için host portu açılmamalı.

## 2. Dosyayı okuyun

### Bir servisin imajı ve portu

Aşağıdaki eğitim kesitlerinde yalnızca ilgili alanlar gösterilir. Çalışan bir sistem için [Compose şablonunu](../file-templates/docker-compose.md) ve her servisin güvenlik, sağlık, log ve kaynak ayarlarını birlikte kullanın. Compose v2 dosyasına `version` alanı eklemek gerekmez.

```yaml
services:
  web:
    image: nginxinc/nginx-unprivileged:1.28-alpine
    expose: ["8080"]
```

### Proxy, arayüz, API ve veritabanı

Bu kesit ayrı bir mimari örneğidir. Dene içinde açık olan dosyanın üzerine yazmayın. Proxy ve uygulama aynı Docker ağındaysa tarayıcı API’ye aynı alan adındaki `/api` yolundan ulaşır. Yolu proxy, `backend:5000` hedefine iletir. Servis adları yalnızca ortak Docker ağında çözümlenir.

```yaml
x-limits: &limits
  cap_drop: [ALL]
  security_opt: ["no-new-privileges:true"]
  cpus: "0.5"
  mem_limit: 512m
  pids_limit: 100
  logging:
    driver: json-file
    options: {max-size: "10m", max-file: "3"}

services:
  proxy:
    <<: *limits
    image: nginxinc/nginx-unprivileged:1.28-alpine
    user: "101:101"
    ports: ["0.0.0.0:80:8080", "0.0.0.0:443:8443"]
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8080/healthz"]
    networks: [frontend_net]
    volumes:
      - ./default.conf:/etc/nginx/conf.d/default.conf:ro
      - ./certs:/etc/nginx/certs:ro
  frontend:
    <<: *limits
    build: ./frontend
    user: "1001:1001"
    healthcheck:
      test: ["CMD", "/app/healthcheck"]
    expose: ["3000"]
    networks: [frontend_net]
  backend:
    <<: *limits
    build: ./backend
    user: "1001:1001"
    healthcheck:
      test: ["CMD", "/app/healthcheck"]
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
    <<: *limits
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

İki uygulama imajında da çok aşamalı derlemeyi, `1001:1001` kullanıcısını ve `/app/healthcheck` komutunu doğrulayın. Proxy imajındaki UID ve GID’yi, sertifika okuma iznini ve `wget` aracını denetleyin. Yalnız loopback’ten erişilen `/healthz` yolunu HTTP yönlendirmesinden ayrı tutun. PostgreSQL veri dizinini ve secret dosyalarını ilgili servis hesabının izinleriyle hazırlayın. Örnek kaynak sınırlarını yük testine göre ayarlayın.

Proxy yapılandırmasında `8080` ve `8443` dinleyicilerini, TLS dosyalarını ve upstream adreslerini tanımlayın. İlk kurulumda [uygulama rolünü](../recipes/postgres.md) ayrı oluşturun. API, `DB_PASSWORD_FILE` dosyasını okumalı ve `myapp` veritabanını hedeflemeli. `pg_isready` yalnızca sunucunun bağlantı kabul ettiğini sınar. API hesabının yetkilerini ayrıca test edin.

```bash
docker compose config --quiet
docker compose ps
docker inspect -f '{{json .HostConfig.PortBindings}}' "$(docker compose ps -q db)"
```

Son iki komutu dağıtım sonrasında çalıştırın. DB port eşlemesi boş olmalı. Cache gerekiyorsa [Redis şablonundaki](../file-templates/redis.md) kimlik doğrulama ve kalıcılık ayarlarını kullanın.

## 3. Servis ayarlarını seçin

| Ayar | Karar ve doğrulama |
| --- | --- |
| `image` ve `build` | Hazır imajı sabit sürüm veya digest ile seçin. Yerel derlemede `build.context` ve [Dockerfile](dockerfile-doc.md) yolunu kontrol edin. İkisini birlikte kullanıyorsanız çekme politikasını belirleyin. |
| `environment` ve `env_file` | Hassas olmayan çalışma ayarlarını verin. Proje kökündeki `.env` değişken yerleştirmede kullanılabilir. Değerlerin tümü kendiliğinden konteynere aktarılmaz. |
| `secrets` | Yalnız ilgili servise bağlayın. Uygulama `/run/secrets/` altındaki dosyayı okumalı. Kaynak dosyayı Git dışında tutun ve servis hesabının okuma iznini sınayın. |
| `volumes` | Kalıcı veri için adlandırılmış birim, host dosyasını paylaşmak için bind mount kullanın. Salt okunur ayarlara `:ro` ekleyin. `tmpfs` geçici ve bellek tüketen bir alandır. |
| `networks` | Aynı ağdaki servisler birbirini servis adıyla bulur. `localhost` ilgili konteynerin kendisidir. `expose` erişim denetimi yapmaz. |
| `ports` | Host üzerindeki proxy için Engine 28 ve üstünde `127.0.0.1:4000:8080` gibi açık bir adres verin. Proxy de konteynerdeyse özel ağda `web:8080` kullanın. [Port planı](../architecture/port-strategy.md) |
| `restart` | `unless-stopped` elle durdurmayı korur. `on-failure` sıfırdan farklı çıkışta devreye girer. Sağlık denetiminin başarısız olması tek başına süreci sonlandırmaz. |

### Başlatma sırası ve bağlantı

Kısa `depends_on` biçimi bağımlılığın hazır olmasını garanti etmez. [`service_healthy` koşulu](https://docs.docker.com/compose/how-tos/startup-order/) başlangıçta ilgili sağlık denetimini bekler. Daha sonraki kesintileri uygulamanın sınırlı yeniden deneme ve zaman aşımı politikası yönetir.

```bash
docker compose exec web id
docker compose exec web getent hosts db
docker compose exec web nc -zv db 5432
docker compose logs --tail=100
docker compose top
```

DNS yanıtı, TCP bağlantısı ve yetkili SQL sorgusu farklı kontrollerdir. Yalnız **Dene** içinde bağlantıyı kesin.

```bash
docker compose stop db
docker compose ps -a
docker compose exec web nc -zv db 5432
docker compose start db
docker compose exec web nc -zv db 5432
```

İlk bağlantı başarısız olmalı. Gerçekte bir veritabanının kullanıma hazır olması zaman alır. Olay sırasını görmek için test ortamında ayrı terminalde `docker compose events --json` kullanın. Ağ ve parola sorunlarını ayırmak için uygulama rolüyle beklenen sorguyu çalıştırın.

## 4. Kaydedilen ve çalışan ayarları karşılaştırın

```bash
cp -n compose.yaml compose.before.yaml
cat compose.before.yaml
docker compose ps -q web
docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1
nano compose.yaml
```

Yedeğin güncel olduğunu doğrulayın. Yalnız `web` servisinde `pids_limit: 100` değerini `150` yapın. Dene bu alanda 1–1024 arasında tam sayı kabul eder. Bu sınır alıştırmaya özgüdür. Diğer servisleri ve ağları koruyun.

```bash
docker compose config --quiet
docker compose restart web
docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1
docker compose ps -q web
```

[`restart`](https://docs.docker.com/reference/cli/docker/compose/restart/) mevcut konteyneri yeniden başlatır. Kimlik aynı, çalışan sınır hâlâ `100` olmalıdır.

```bash
docker compose config --quiet && docker compose up -d --no-deps --wait web
docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1
docker compose ps -q web
curl -fsS http://127.0.0.1:4000/healthz
```

[`up`](https://docs.docker.com/reference/cli/docker/compose/up/) değişen servisi yeniden oluşturur. Yeni kimliği ve `150` değerini kontrol edin. `--no-deps` bağımlılıkları başlatmaz. `--wait` sağlık denetimi olmayan serviste yalnız çalışma durumunu bekleyebilir. Aynı komutu değişiklik yapmadan tekrarlayın. Kimlik sabit kalmalı.

### Bozuk YAML ve geri dönüş

Yalnız sanal örnekte `web` altına ikinci bir `pids_limit` satırı ekleyin. Denetimin başarısız olmasını ve son çalışan sınırın korunmasını bekleyin. Bozuk dosya Compose komutlarını engelleyebilir. Mevcut konteynere Engine üzerinden bakın.

```bash
nano compose.yaml
docker compose config --quiet
docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1
cp compose.before.yaml compose.yaml
docker compose config --quiet && docker compose up -d --no-deps --wait web
docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1
```

Eski değer `100` olmalı. Gerçek yayında Compose sürümü, imaj digest değeri ve veritabanı şemasının uyumluluğunu birlikte kontrol edin.

## 5. Durdurma, kaldırma ve veri ömrü

Bu deneyi yalnız sanal projede uygulayın. `stop` sonrasında konteyner ve günlükler hâlâ vardır. `start` mevcut konteyneri başlatır.

```bash
docker compose stop web
docker compose ps -a
docker compose logs web
docker compose start web
docker volume ls
docker compose down
docker compose ps -a
docker volume ls
docker compose up -d --wait
docker compose ps
```

[`down`](https://docs.docker.com/reference/cli/docker/compose/down/) proje konteynerlerini ve proje ağlarını kaldırır. `orders_pgdata` adlandırılmış birimi kalmalıdır. Haricî birimleri Compose kaldırmaz. `-v` seçeneği proje birimlerini silebilir. Üretimde temizlik amacıyla kullanmayın. Birim varlığı veri bütünlüğünü kanıtlamaz. [Geri yükleme provası](disaster-recovery-drill.md) yapın.

## 6. Üretim ayarları ve ileri kullanım

### Ortak ayarlar

Aşağıdaki kesit YAML birleştirme ile servisler arasında paylaşılan ayarları gösterir. Değerleri yük testine göre belirleyin.

```yaml
x-runtime: &runtime
  user: "1001:1001"
  restart: unless-stopped
  read_only: true
  tmpfs: [/tmp]
  security_opt: ["no-new-privileges:true"]
  cap_drop: [ALL]
  cpus: "0.5"
  mem_limit: 512m
  pids_limit: 100
  logging:
    driver: json-file
    options:
      max-size: "10m"
      max-file: "3"

services:
  web:
    <<: *runtime
    image: orders-web:1.4
    expose: ["8080"]
    healthcheck:
      test: ["CMD", "/app/healthcheck"]
      interval: 30s
      timeout: 5s
      retries: 3
```

### Birden çok dosya, profil ve hata ayıklama

Gerçek projenin dosyalarına ve imajına bağlı adımları yalıtılmış test ortamında doğrulayın. Dene yalnız yukarıdaki tek dosyalı `orders` projesini işler.

- Birleştirme sırasını `docker compose -f compose.yaml -f compose.prod.yaml config --quiet` ile sınayın. Her işlemde aynı dosya sırasını kullanın. Geliştirme portlarının üretime taşınmadığını ve beklenen imajları doğrulayın.
- İsteğe bağlı bir `profiles: [debug]` servisini `docker compose --profile debug config --services` ile inceleyin. Üretim profiline ayrıcalıklı araç eklemeyin.
- `docker compose exec web sh` çalışan konteynerde kabuk gerektirir. `docker compose run --rm web sh` tek kullanımlık yeni bir konteyner açar. İmajda kabuk yoksa günlükleri ve seçilmiş `inspect` alanlarını kullanın.
- Ölçekleme sırasında aynı host portu birden çok kopyaya verilemez. [Port çakışmasını](../architecture/port-strategy.md) inceleyin. `container_name` ile sabit ad vermek de ölçeklemeyi engeller.
- Yayın öncesinde [kontrol listesini](../checklists/app-launch.md) uygulayın. Sistem genelinde toplu silme yapmadan önce birim sahipliğini ve geri dönüş imajlarını doğrulayın.
