# Traefik ile özel ağdaki uygulamayı yayınlayın

Traefik'in giriş portu, yönlendiricinin alan adı ve arka uç portu ayrı ayarlardır. Aynı host üzerinde tek edge seçin. Aşağıdaki kurulum [dosya sağlayıcısını](https://doc.traefik.io/traefik/providers/file/) kullanır. Docker soketi ve yönetim paneli açılmaz.

## Hedef portunu Dene'de inceleyin

Bu alıştırma **Docker sağlayıcısı kullanan mevcut projeler** içindir. Sanal `stock` servisi 8080'de dinliyor. Başlangıçta etiket yanlışlıkla 8000'i gösteriyor. [Etiketler](https://doc.traefik.io/traefik/reference/routing-configuration/other-providers/docker/) için yalnız birleştirilmiş Compose modelini okuyun. Dene canlı bir Traefik yönlendiricisi başlatmaz.

```bash
docker compose config --format json | jq -er '.services.stock.labels["traefik.http.services.stock.loadbalancer.server.port"]'
cp -n compose.override.yaml stock.before
nano compose.override.yaml
```

```yaml
services:
  stock:
    labels:
      traefik.enable: "true"
      traefik.http.services.stock.loadbalancer.server.port: "8080"
```

```bash
docker compose config --quiet
docker compose config --format json | jq -er '.services.stock.labels["traefik.http.services.stock.loadbalancer.server.port"]'
docker compose config --format json | jq -e '(.services.stock.ports // []) | length == 0'
```

İlk değer 8080 olmalı. İkinci sorgu host portu yayımlanmadığını sınar. Geri alıp ilk değeri yeniden okuyun.

```bash
cp stock.before compose.override.yaml
docker compose config --quiet
docker compose config --format json | jq -er '.services.stock.labels["traefik.http.services.stock.loadbalancer.server.port"]'
```

## Dosya sağlayıcısıyla gerçek kurulum

`frontend` ağı önceden oluşturulmuş olmalı. Yalnız proxy ve HTTP hedeflerini bağlayın. `stock` bu ağdaki servis adı veya benzersiz takma ad olmalı. Sertifika zinciri ve anahtarı salt okunur sağlayın. Özel anahtar yalnız servis UID'si tarafından okunabilmeli. Dosya sağlayıcısı yukarıdaki Docker etiketlerini okumaz.

```yaml
services:
  traefik:
    image: traefik:v3.8.3
    user: "10001:10001"
    command: ["--configFile=/etc/traefik/traefik.yml"]
    restart: unless-stopped
    ports: ["80:8080", "443:8443"]
    networks: [frontend]
    volumes:
      - ./traefik.yml:/etc/traefik/traefik.yml:ro
      - ./dynamic:/etc/traefik/dynamic:ro
      - ./certs:/certs:ro
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    cpus: 1
    mem_limit: 256m
    pids_limit: 128
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    healthcheck:
      test: ["CMD", "traefik", "healthcheck", "--configFile=/etc/traefik/traefik.yml"]
networks:
  frontend:
    external: true
```

`traefik.yml` giriş noktalarını belirler. HTTPS yönlendirmesinde istemcinin eriştiği dış portu kullanın. [`ping`](https://doc.traefik.io/traefik/reference/install-configuration/observability/healthcheck/) yalnız konteyner içinde erişilir.

```yaml
entryPoints:
  web:
    address: ":8080"
    http:
      redirections:
        entryPoint:
          to: ":443"
          scheme: https
  websecure:
    address: ":8443"
  check:
    address: "127.0.0.1:8082"
ping:
  entryPoint: check
providers:
  file:
    directory: /etc/traefik/dynamic
    watch: true
```

`dynamic/stock.yml` dosyasına hedefi ve [TLS sertifikasını](https://doc.traefik.io/traefik/reference/routing-configuration/http/tls/tls-certificates/) yazın. Alan adını gerçek sertifikayla eşleştirin.

```yaml
http:
  routers:
    stock:
      rule: 'Host(`inventory.example.com`)'
      entryPoints: [websecure]
      service: stock
      tls: {}
  services:
    stock:
      loadBalancer:
        servers:
          - url: http://stock:8080
tls:
  certificates:
    - certFile: /certs/fullchain.pem
      keyFile: /certs/privkey.pem
```

```bash title="Gerçek edge sunucusunda ve kendi alan adınızla" frame="code"
set -Eeuo pipefail
docker compose config --quiet
docker compose up -d --wait traefik
docker compose exec -T traefik traefik healthcheck --configFile=/etc/traefik/traefik.yml
curl -sS -o /dev/null -w '%{redirect_url}\n' http://inventory.example.com/healthz
curl -fsS -o /dev/null -w '%{http_code}\n' https://inventory.example.com/healthz
```

Süreç sağlıklı olsa bile yönlendirme eksik olabilir. HTTP hedefinin standart HTTPS adresi olduğunu, TLS doğrulamasını ve uygulamadan 200 geldiğini kontrol edin. 404'te yönlendirici kuralına, 502'de ağ adı ve hedef porta bakın. Hata varsa önceki dinamik dosyayı geri yükleyin. Statik dosya da değiştiyse önceki sürümle konteyneri yeniden oluşturup dış denetimi tekrarlayın.
