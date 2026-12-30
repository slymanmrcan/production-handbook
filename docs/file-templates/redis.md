# Redis için ACL, bellek ve AOF

Bu dosyalar kalıcı yazıların önemli olduğu **yeni, boş** bir örnek içindir. `noeviction` sınırda yazıları reddedebilir. Verisi yeniden oluşturulabilen [önbellek](../recipes/redis.md) için ayrı örnek kullanın. [AOF](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/) yedek yerine geçmez.

## Kullanıcıları ayırın

[ACL dosyasında](https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/) varsayılan hesabı kapatın. Sağlık hesabı yalnız `PING` çalıştırır. Uygulama yalnız `app:` önekli anahtarlarda belirtilen işlemleri yapabilir. Gerçek istemcinin ihtiyaçlarını test edin. `CONFIG`, `ACL` ve `INFO` yetkilerini bu hesaplara vermeyin.

```bash title="Boş Linux proje dizininde ilk hazırlık" frame="code"
set -Eeuo pipefail
umask 077
set -C
test ! -e redis-data
docker pull redis:8.12.2-alpine
uid=$(docker run --rm --network none --user redis --entrypoint id redis:8.12.2-alpine -u)
gid=$(docker run --rm --network none --user redis --entrypoint id redis:8.12.2-alpine -g)
install -d -m 700 secrets
install -d -m 755 redis
sudo install -d -m 700 -o "$uid" -g "$gid" redis-data
openssl rand -hex 32 > secrets/redis_probe
openssl rand -hex 32 > secrets/redis_app
{
  printf 'user default off\n'
  printf 'user probe on >%s -@all +ping\n' "$(cat secrets/redis_probe)"
  printf 'user app on >%s ~app:* -@all +get +set +del +expire +ping\n' "$(cat secrets/redis_app)"
} > secrets/users.acl
sudo chown "$uid:$gid" secrets/{redis_probe,users.acl}
sudo stat -c '%u:%g %a %n' secrets/{redis_probe,users.acl,redis_app}
```

Yalnız uygulamaya `redis_app` dosyasının kendi UID'sine ait `0600` kopyasını verin. Dosyaları Git ve imaj dışında tutun. Parolayı değiştirirken ACL ve istemci dosyalarını birlikte yenileyin.

## redis/redis.conf

```text
bind 0.0.0.0
protected-mode yes
aclfile /run/secrets/users.acl
dir /data
maxmemory 256mb
maxmemory-policy noeviction
appendonly yes
appendfsync everysec
```

## redis.yaml

Dinleyici konteynerin ağ ad alanındadır. Host portu yoktur. Sağlık komutu [`REDISCLI_AUTH`](https://redis.io/docs/latest/develop/tools/cli/) değerini yalnız istemci sürecine verir. `$$` Compose genişletmesini erteler. Yanıtı da denetleyin.

```yaml
services:
  redis:
    image: redis:8.12.2-alpine
    user: redis
    restart: unless-stopped
    command: ["redis-server", "/etc/redis/redis.conf"]
    expose: ["6379"]
    networks: [backend]
    volumes:
      - ./redis/redis.conf:/etc/redis/redis.conf:ro
      - ./redis-data:/data
    secrets: [users.acl, redis_probe]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    cpus: 1
    mem_limit: 512m
    pids_limit: 128
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    healthcheck:
      test:
        - CMD-SHELL
        - 'REDISCLI_AUTH="$$(cat /run/secrets/redis_probe)" redis-cli --no-auth-warning --user probe --raw PING | grep -qx PONG'
      interval: 15s
      timeout: 4s
      retries: 3
networks:
  backend:
    internal: true
secrets:
  users.acl:
    file: ./secrets/users.acl
  redis_probe:
    file: ./secrets/redis_probe
```

```bash title="Gerçek projede" frame="code"
set -Eeuo pipefail
chmod 644 redis/redis.conf
docker compose -f redis.yaml config --quiet
docker compose -f redis.yaml up -d --wait redis
docker compose -f redis.yaml exec -T redis test -r /run/secrets/users.acl
docker compose -f redis.yaml ps
```

Ağdaki kısıtlı uygulama hesabıyla izinli bir test anahtarını okuyun. Kimlik doğrulamasız erişim ve yetki dışı anahtarlar reddedilmeli. AOF yeniden yazımı sırasında bellek ve disk kullanımını takip edin.

## Dene ile boş örnekte AOF'u açın

Bu prova yetkili bir yerel izleme oturumundadır. Alıştırma dosyası yalnız kalıcılık kesitini içerir. **Mevcut veride bu yöntemi kullanmayın.** RDB'den AOF'a geçişte çalışan örnekte AOF'u etkinleştirip yeniden yazımın tamamlandığını ve veriyi doğrulamadan yeniden başlatmak veri kaybına yol açabilir.

```bash
docker compose exec -T redis redis-cli INFO persistence | grep -E '^aof_(enabled|last_write_status):'
cp -n redis/redis.conf redis.before
nano redis/redis.conf
```

```text
appendonly yes
appendfsync everysec
```

```bash
grep '^append' redis/redis.conf
docker compose up -d --no-deps --force-recreate --wait redis
docker compose exec -T redis redis-cli INFO persistence | grep -E '^aof_(enabled|last_write_status):'
```

`aof_enabled` değeri 1 olmalı. Son yazma durumu tek başına geri yüklenebilirliği göstermez. Sadece boş provada ilk dosyaya dönün.

```bash
cp redis.before redis/redis.conf
grep '^append' redis/redis.conf
docker compose up -d --no-deps --force-recreate --wait redis
docker compose exec -T redis redis-cli INFO persistence | grep -E '^aof_(enabled|last_write_status):'
```
