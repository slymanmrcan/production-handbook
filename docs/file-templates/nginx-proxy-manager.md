# Nginx Proxy Manager yönetim panelini sınırlayın

Bu sayfa mevcut bir Nginx Proxy Manager (NPM) kurulumu için **port ve erişim denetimi** sunar. `81/tcp` yönetim portudur. Yalnız edge üzerindeki 80 ve 443 web trafiğine açıktır.

:::caution[Önce imajın izinlerini doğrulayın]
[Resmî imaj](https://nginxproxymanager.com/advanced-config/) servisleri varsayılan olarak root ile başlatır. `PUID` ve `PGID` ayarları giriş sürecinin baştan itibaren yetkisiz çalıştığını göstermez. `jc21/nginx-proxy-manager:2.17.1`, root olmayan kullanıcı ve düşürülmüş yeteneklerle yapılan yalıtılmış denemede sağlık kontrolünü geçmedi. Bu nedenle aşağıdaki kesit tam kurulum değildir. Bu şartları sağlayan doğrulanmış bir dağıtımınız yoksa [Nginx](nginx.md) veya [Traefik](../recipes/traefik.md) kullanın. Başlatmak için ayrıcalıkları genişletmeyin.
:::

## Yayını kontrol edin

Dene'de yalnız model okunur. Sanal `npm` servisinin mevcut web yayınları 80 ve 443, yönetim yayını başlangıçta yok. İlk filtre eşleşme bulamadığında `jq -e` kodu 4 olur. Çalışan konteyner veya panel yanıtı üretilmez.

```bash
docker compose config --format json | jq -er '.services.npm.ports[] | select(.target == 81) | .host_ip'
echo $?
cp -n compose.override.yaml npm.before
nano compose.override.yaml
```

```yaml
services:
  npm:
    ports:
      - "127.0.0.1:81:81"
```

[Compose birleştirme kuralları](https://docs.docker.com/reference/compose-file/merge/#unique-resources) nedeniyle mevcut bir genel yayına yerel bir satır eklemek eski yayını kaldırmayabilir. Önce kaynak dosyadaki genel satırı kaldırın. Birleştirilmiş modelde **tek** yönetim yayını bulunmalı.

```bash
docker compose config --quiet
docker compose config --format json | jq -er '.services.npm.ports[] | select(.target == 81) | .host_ip'
docker compose config --format json | jq -e '[.services.npm.ports[] | select(.target == 81) | [.host_ip, (.published | tostring), .protocol]] == [["127.0.0.1", "81", "tcp"]]'
```

Yayını kaldırmak için Dene'deki ilk dosyaya dönün. İlk sorgu tekrar eşleşme bulmamalı.

```bash
cp npm.before compose.override.yaml
docker compose config --quiet
docker compose config --format json | jq -er '.services.npm.ports[] | select(.target == 81) | .host_ip'
```

## Gerçek kurulumda sınırlar

- [Engine 28+](https://docs.docker.com/engine/network/port-publishing/) ve host güvenlik duvarını doğrulayın. [Aynı köprüdeki konteynerler](https://docs.docker.com/engine/network/drivers/bridge/) doğrudan panel portuna ulaşabilir. Uygulama ağlarından 81'e gidişi ayrıca engelleyin. Bu ayrım sağlanamıyorsa yayına geçmeyin.
- NPM kullanıcısının uygulama veritabanına erişimi olmamalı. `/data` ve `/etc/letsencrypt` kalıcı, kısıtlı ve yedekli olmalı. Başlangıç ve güncelleme öncesinde veritabanıyla aynı noktaya geri dönebildiğinizi sınayın.
- Yönetim hesabına benzersiz parola ve desteklenen ikinci faktörü tanımlayın. Tüm ortamı, anahtarları ve erişim günlüklerini destek çıktısına koymayın.

| Veri seçimi | Kurulum veya geçiş öncesi kontrol |
| --- | --- |
| SQLite | `/data` içindeki veritabanını tutarlı biçimde yedekleyin. Yazma sürerken salt dosya kopyasına güvenmeyin. |
| [MariaDB](mariadb.md) | Özel ağdaki NPM veritabanına özel rol verin. NPM tarafında `DB_MYSQL_PASSWORD__FILE`, sunucuda `MARIADB_PASSWORD_FILE` kullanılır. |
| [PostgreSQL](postgres.md) | Ayrı veritabanı ve rol oluşturun. NPM tarafında `DB_POSTGRES_PASSWORD__FILE`, kurulum hesabında `POSTGRES_PASSWORD_FILE` kullanılır. |
| Var olan sunucu | Yalnız NPM'e ayrılmış özel ağ ve hesap kullanın. Başka uygulamaların veri ağını proxy ile paylaşmayın. |

[Dosyadan okuma](https://nginxproxymanager.com/advanced-config/) için NPM çift alt çizgi kullanır. Her okuyucuya kendi UID'sinin erişebildiği `0600` dosyası sağlayın. Bir motorun veri dizinini diğerine bağlamayın.

## Doğrulanmış dağıtımda erişim ve geri alma

```bash title="Gerçek sunucuda mevcut npm servisi" frame="code"
set -Eeuo pipefail
docker compose config --quiet
docker compose port npm 81
docker compose exec -T npm /usr/bin/check-health
docker inspect -f '{{.Config.User}} {{json .HostConfig.PortBindings}}' "$(docker compose ps -q npm)"
```

Yalnız `127.0.0.1:81` eşlemesini kabul edin. Ayrı bir iş istasyonunda `ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8181:127.0.0.1:81 ops@edge.example.com` tüneli kurup `http://127.0.0.1:8181` adresini açın. Yetkisiz ağdan panel erişiminin engellendiğini ayrıca doğrulayın. Tüneli iş bitince kapatın.

Beklenmedik yayın varsa yönetim eşlemesini kaldırın. Modeli kontrol edip onaylı dağıtımı yeniden oluşturun. Çalışan konteynerin portlarını ve web trafiğini tekrar sınayın. Güncellemede şema değişmişse önceki sürüm için uyumlu yedeği kullanın.
