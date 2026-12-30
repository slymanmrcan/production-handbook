# Docker Compose ile özel ağdaki API

Tek proje için aşağıdaki `compose.yaml` dosyasını kullanın. API'ye [ön ağdan](../security/docker-gateway.md) proxy ulaşır. Veritabanı ve Redis yalnız `backend` ağındadır. API'nin host portuna ihtiyacı yoktur. Aynı host üzerinde çalışan bir proxy gerekiyorsa [yerel port stratejisini](../architecture/port-strategy.md) izleyin.

## Günlük döndürmeyi deneyin

Dene'de `lab-api-1` önceden kuruludur. Başlangıçtaki `json-file` sınırı daha yüksektir. Docker seçenekleri metin olmalı. [Günlük ayarları](https://docs.docker.com/engine/logging/drivers/json-file/) mevcut konteynere kendiliğinden uygulanmaz.

```bash
docker inspect -f '{{json .HostConfig.LogConfig}}' lab-api-1
cp -n compose.override.yaml logging.before
nano compose.override.yaml
```

```yaml
services:
  api:
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
```

```bash
docker compose config --quiet
docker inspect -f '{{json .HostConfig.LogConfig}}' lab-api-1
docker compose up -d --no-deps --wait api
docker inspect -f '{{json .HostConfig.LogConfig}}' lab-api-1
```

Yalnız son sorguda yeni değerleri görmelisiniz. Dene bu iki modeli karşılaştırır. Gerçekte kaynak tüketimini disk üzerinde ayrıca ölçün.

```bash
cp logging.before compose.override.yaml
docker compose config --quiet
docker compose up -d --no-deps --wait api
docker inspect -f '{{json .HostConfig.LogConfig}}' lab-api-1
```

## Gerçek proje dosyası

[.NET örneğindeki](../recipes/dotnet.md) `MyApp.dll` sağlık denetimi, [ortam dosyası](env-example.md) ve önceden oluşturulmuş `frontend` ağı gerekir. Uygulama `DB_PASSWORD_FILE` değerindeki dosyayı kendisi okumalı. Bu örnek için ayrı bir uygulama parolası hazırlayın.

```yaml
services:
  api:
    build: .
    user: "1654:1654"
    restart: unless-stopped
    env_file: .env.production
    secrets: [db_password]
    expose: ["8080"]
    networks: [frontend, backend]
    read_only: true
    tmpfs: [/tmp]
    security_opt: ["no-new-privileges:true"]
    cap_drop: [ALL]
    cpus: 1.0
    mem_limit: 512m
    pids_limit: 128
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    healthcheck:
      test: ["CMD", "dotnet", "MyApp.dll", "--healthcheck"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 20s
networks:
  frontend:
    external: true
  backend:
    internal: true
secrets:
  db_password:
    file: ./secrets/app_db_password
```

Aynı proje kökünde `postgres.yaml` olarak [PostgreSQL şablonunu](postgres.md) ekleyin. Gerekirse `redis.yaml` olarak [Redis şablonunu](redis.md) ekleyip her komutta aynı dosya sırasını kullanın. Dosya yolları ilk Compose dosyasına göre çözülür. Aynı proje için tek `backend` ağı kullanın. Farklı projelerin veri ağlarını birleştirmeyin.

## Kontrol ve geri alma

Önce veritabanını başlatın, uygulama rolünü ve şemayı hazırlayın. API'ye kurulum parolasını bağlamayın. Dosya tabanlı [Compose secret](https://docs.docker.com/compose/how-tos/use-secrets/) için host üzerindeki sayısal sahipliği ve `0600` iznini denetleyin.

```bash title="Proje kökünde, gerçek bağımlılıklarla" frame="code"
set -Eeuo pipefail
docker network inspect frontend --format '{{.Name}}'
docker compose -f compose.yaml -f postgres.yaml config --quiet
docker compose -f compose.yaml -f postgres.yaml up -d --build --wait
docker compose -f compose.yaml -f postgres.yaml exec -T api dotnet MyApp.dll --healthcheck
docker compose -f compose.yaml -f postgres.yaml ps
```

API ve veri servislerinde host portu bulunmamalı. Kısıtlı uygulama rolüyle bir istek çalıştırın. Hata varsa önceki imaj ve dosya sürümlerini yükleyip aynı kontrolleri tekrarlayın. Kalıcı dizinleri silmeyin.
