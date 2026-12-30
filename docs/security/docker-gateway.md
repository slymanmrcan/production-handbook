# Docker Gateway Mimarisi

Public web trafiğini reverse proxy'de `80/443` üzerinden karşılayın. Docker, yayımlanmış portları UFW'nin host giriş kurallarından önce yönlendirebilir. Bu nedenle uygulama, veritabanı ve yönetim panellerinde host port eşlemesi varsa hangi adrese bağlandığını Compose dosyasında açıkça belirtin. [Docker paket filtreleme belgeleri](https://docs.docker.com/engine/network/packet-filtering-firewalls/)

## Proxy Container İçindeyse

Proxy ve uygulamayı aynı özel bridge ağına bağlayın. Proxy, uygulamaya servis adı ve container portu ile erişir. Uygulamada `ports:` tanımı kullanmayın. `expose` container portunu belgeler. Erişim sınırını ağ üyeliği belirler.

Veritabanını ayrı bir `internal: true` backend ağına bağlayın. Proxy yalnızca frontend ağına, uygulama frontend ve backend'e, DB yalnızca backend'e katılır.

```mermaid
flowchart LR
    Client[İstemci] -->|80 / 443| Proxy[Reverse proxy]
    Proxy -->|frontend ağı| App[Uygulama]
    App -->|internal backend ağı| DB[Veritabanı]
```

## Proxy Host Üzerindeyse

Uygulamanın mevcut servis tanımında, örneğin `3000` portunu sadece loopback'e yayınlayın. Nginx upstream'i `http://127.0.0.1:3000` olur.

```yaml
ports:
  - "127.0.0.1:3000:3000"
```

Nginx Proxy Manager kullanıyorsanız yönetim panelini de `127.0.0.1:81:81` ile sınırlayın. SSH politikanız bu tünele izin veriyorsa operatör bilgisayarından tünel açıp `http://127.0.0.1:8081` adresini kullanın.

```bash
ssh -N -L 127.0.0.1:8081:127.0.0.1:81 user@sunucu.example.com
```

Loopback yayınları için Docker Engine 28.0.0 veya üzerini kullanın. Önceki sürümlerde aynı ağ segmentindeki makineler loopback'e yayımlanan porta erişebilir. [Docker port yayınlama belgeleri](https://docs.docker.com/engine/network/port-publishing/)

## Docker Firewall Kuralları

Docker'ın `iptables` / `ip6tables` kural yönetimini etkin bırakın. Kural yönetimini kapatmak ağ izolasyonunu, yönlendirmeyi ve container'ların ağ çıkışını etkileyebilir. Daha önce kapatıldıysa daemon ayarını ve mevcut ağları bakım penceresinde gözden geçirin. Değişiklik sonrası proxy, uygulama ve DB bağlantılarını yeniden doğrulayın.

## Ayrı Compose Projeleri

Proxy ve uygulama farklı Compose projelerindeyse, gateway ağı bir kez oluşturulur.

```bash
docker network create gateway-net
```

Her iki Compose dosyasında da ağı `external: true` olarak tanımlayıp ilgili proxy ve uygulama servisini `gateway-net` ağına ekleyin. Uygulamanın mevcut özel backend ağı tanımını koruyun.

```yaml
networks:
  gateway-net:
    external: true
```

Proxy upstream'inde ağdaki benzersiz uygulama servis adını kullanın. DB ve cache yalnızca kendi backend ağına bağlı kalır.

### Tek Compose projesinde ağ ayrımı

`compose.yaml` içinde tek bir üst düzey `services` anahtarı kullanın. Proxy yalnız `frontend`, API hem `frontend` hem `backend`, PostgreSQL yalnız `backend` üyesidir. Üst düzey `networks.backend.internal` değerini `true` yapın. Mevcut imaj, kullanıcı, sağlık kontrolü ve kaynak sınırlarını koruyun.

**Dene** terminalinde `shop` projesi çalışıyor. `docker compose config` ile örnek dosyayı inceleyin. Yukarıdaki `gateway-net` ayrı projeler içindir. Burada [Compose ağlarını](https://docs.docker.com/compose/how-tos/networking/) proje adıyla sorgulayın.

```bash
docker compose config -q
docker compose ps
NET_FMT='{{.Name}} internal={{.Internal}}{{range .Containers}} {{.Name}}{{end}}'
PORT_FMT='{{json .HostConfig.PortBindings}}'
docker network inspect -f "$NET_FMT" shop_frontend shop_backend
docker inspect -f "$PORT_FMT" shop-postgres-1

# Sunucuda DB port yayını beklenmiyor.
docker compose port postgres 5432
```

Backend ağında `internal=true`, API ve PostgreSQL beklenir. Frontend ağında yalnız proxy ve API olmalı. PostgreSQL için `PortBindings` boş olmalı. [`docker compose port`](https://docs.docker.com/reference/cli/docker/compose/port/) yayımlanmış bir port bulamadığında hata verebilir. Önce `ps` ile servisin çalıştığını doğrulayın.

Örnekte `getent` kurulu. İlk iki sorgu adres döndürmeli, proxy üzerinden PostgreSQL adı çözülememeli. DNS sonucu tek başına ağ yalıtımını kanıtlamaz. Ağ üyeliklerini ve portları da inceleyin. Örnekteki HTTPS uç noktası API üzerinden veritabanını da kontrol eder.

```bash
docker compose exec proxy getent hosts api
docker compose exec api getent hosts postgres
docker compose exec proxy getent hosts postgres
curl -fsS https://shop.example.com/readyz
```

**Yalnızca Dene terminalinde** `docker compose stop postgres` yazın. HTTPS kontrolünü tekrarlayın. Port yayını hâlâ yoktur ancak API artık `503` döndürür. `docker compose start postgres` sonrasında aynı istekte `"ready":true` bekleyin.

## Doğrulama

Bir veritabanı yanlışlıkla yayımlandıysa önce erişim kanıtını koruyun ve dış yolu sınırlayın. Yalnız özel ağdan erişilen DB için Compose içindeki host portunu kaldırın. Onaylı yeniden oluşturmadan sonra `docker port billing-db` ve `sudo ss -Hlntp 'sport = :5432'` boş olmalı. Yetkili dış denemede bağlantı reddedilirken API gerçek rolüyle sorgu çalıştırabilmeli.

```bash
docker version --format '{{.Server.Version}}'
docker compose config --quiet
docker ps --format 'table {{.Names}}\t{{.Ports}}'
sudo ss -lntup
docker network inspect gateway-net
```

`gateway-net` örnek ağ adıdır. Kendi Compose ağınızı kontrol edin. Yalnızca edge proxy'nin web portları ve yönetim SSH'ı public olmalıdır. Uygulama, DB, cache ve panel için yayın ya bulunmaz ya da `127.0.0.1` ile sınırlıdır. İstemci tarafında IPv4 ve varsa IPv6 üzerinden yalnızca kendi host'unuzdaki beklenen erişimi doğrulayın. Proxy üstünden uygulamanın HTTPS sağlık yanıtını da kontrol edin.

Dağıtım ayrıntıları için [Docker Güvenliği](docker.md) ve [Port Stratejisi](../architecture/port-strategy.md) sayfalarını kullanın.
