# Docker ve Compose komutları

**Dene** içinde [Compose rehberinin](../../how-to/docker-compose.md) `orders` projesi çalışıyor. `web` yerel `127.0.0.1:4000` üzerinden erişilir. `db` yalnız proje ağında kalır. İmajlar, kimlikler ve ölçümler eğitim örneğidir. Gerçek Docker erişimini yalnız yetkili operatöre verin.

## Projeyi ve çalışan servisleri bulun

```bash
docker compose version
docker compose config --quiet
docker compose config --services
docker compose ps -a
docker ps -a
```

`docker ps` tüm motoru, `docker compose ps` seçili projeyi gösterir. `-a` durmuş konteynerleri de listeler. `config --quiet` modelin okunabildiğini sınar. Tüm modeli veya tüm `inspect` çıktısını paylaşmayın. Ortam değişkenleri gizli değer içerebilir.

## Günlük, port ve sağlık

```bash
docker compose logs --tail 20 web
docker logs --tail 20 orders-db-1
docker inspect -f '{{.Config.Image}} {{.State.Status}}' orders-web-1
docker compose port web 8080
docker port orders-db-1
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/readyz
```

`docker port orders-db-1` bu örnekte boş döner. `5432/tcp` ibaresi tek başına host yayını göstermez. Eğitim imajındaki `getent` ve `nc` ile bağımlılığı içeriden kontrol edin. Kabuksuz imajlara teşhis aracı kurmayın.

```bash
docker compose exec web getent hosts db
docker compose exec web nc -zv db 5432
docker stats --no-stream
```

TCP bağlantısı kimlik doğrulama veya sorgu başarısını kanıtlamaz. `stats` anlık örnektir. Sürekli baskıyı izleme verileriyle karşılaştırın.

## Çalışan süreç ile hazır olmayı ayırın

**Yalnız Dene içinde** bağımlılığı durdurun. Örnekte konteynerin sağlık denetimi web sürecinin canlılığını ölçer. `web` hâlâ `healthy` görünebilir. Veritabanını da sınayan `/readyz` yolu ise 503 döndürür. `curl -f` bu HTTP yanıtını çıkış kodu 22 ile bildirir.

```bash
docker compose stop db
docker compose ps -a
docker inspect -f '{{.State.Running}}' orders-web-1
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/readyz
echo $?
```

```bash
docker compose start db
docker compose ps
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/readyz
```

HTTP kodu yeniden 200 olmalı. Gerçekte servis başladıktan sonra hazır olması zaman alabilir. Süre sınırı içinde düzelmezse [veritabanı müdahalesine](../../runbooks/db-down.md) geçin.

## Ayarı değiştirin ve geri alın

İlk kimliği ve PID sınırını kaydedin. Sanal dosyada yalnız `services.web.pids_limit` değerini `100` yerine `160` yapın. `db` ayarlarını koruyun. Bunlar eğitim değerleridir.

```bash
docker compose ps -q web
docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1
cp -n compose.yaml compose.before
nano compose.yaml
```

[restart](https://docs.docker.com/reference/cli/docker/compose/restart/) mevcut konteyneri yeniden başlatır. Bu farkı görmek için yalnız provada çalıştırın.

```bash
docker compose config --quiet
docker compose restart web
docker compose ps -q web
docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1
```

Kimlik ve sınır değişmemeli. [up](https://docs.docker.com/reference/cli/docker/compose/up/) değişen servisi yeniden oluşturur. `--no-deps` bağımlılıkları başlatmaz. `--wait` tanımlı sağlık denetimini bekler.

```bash
docker compose up -d --no-deps --wait web
docker compose ps -q web
docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/readyz
```

Yeni kimliği ve `160` değerini doğrulayın. Ardından ilk dosyayı geri yükleyip sınırın `100` olduğunu sınayın.

```bash
cp compose.before compose.yaml
docker compose config --quiet && docker compose up -d --no-deps --wait web
docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/readyz
```

## Alan, imaj ve kalıcı veri

```bash
docker image ls
docker volume ls
docker system df
docker network ls
```

Gerçek sunucuda `docker system df -v` ile boyutları, `docker volume inspect` ile ilgili hacmin kaynağını inceleyin. [system prune](https://docs.docker.com/reference/cli/docker/system/prune/) durmuş konteynerleri ve kullanılmayan kaynakları silebilir. `--volumes` anonim hacimleri de kapsar. [compose down -v](https://docs.docker.com/reference/cli/docker/compose/down/) projedeki tanımlı adlandırılmış hacimleri ve bağlı anonim hacimleri de kaldırır. Yedek, sahiplik ve geri yükleme kontrolü olmadan temizlik yapmayın.

### İmajın kaynağını ve sürümünü doğrulayın

Yerel imaj kimliği ile kayıt deposundaki manifest özetini ayrı kontrol edin. `docker compose pull` çalışan konteyneri değiştirmez. Aşağıdaki denetim gerçek sürüm kaydını gerektirir. `APPROVED_REF` için onaylı tam `depo@sha256:…` değerini kullanın.

```bash title="Gerçek sürüm ve yerel imajla" frame="code"
set -Eeuo pipefail
: "${APPROVED_REF:?Onaylı depo ve digest gerekli}"
image=registry.example.com/stock:3.2.1
docker image inspect -f '{{json .RepoDigests}}' "$image" | jq -e --arg ref "$APPROVED_REF" 'index($ref) != null'
test "$(docker image inspect -f '{{.Id}}' "$image")" = "$(docker inspect -f '{{.Image}}' stock-api)"
```

Eşleşme yoksa dağıtımı durdurun. Aynı platformdaki önceki onaylı imajı ve yapılandırmayı birlikte geri alın. [Geri dönüş](../../runbooks/deploy-rollback.md) sonrası bir kullanıcı isteğini de sınayın.

### Eksik dosya bağını inceleyin

Örneğin PDF işçisinde `docker inspect -f '{{range .Mounts}}{{println .Destination}}{{end}}' pdf-worker` ile beklenen hedefi arayın. Kaynağın varlığını ve servis kullanıcısının okuma iznini doğrulayın. Aşağıdaki kesit mevcut `volumes` listesine eklenir.

```yaml
- type: bind
  source: ./config/render.toml
  target: /etc/pdf/render.toml
  read_only: true
  bind:
    create_host_path: false
```

Onaylı bakımda `docker compose config --quiet && docker compose up -d --no-deps --wait worker` çalıştırın. Aynı yeni konteynerde `docker inspect -f '{{.RestartCount}}' pdf-worker` değerini iki kez karşılaştırın. Bir deneme işinin çıktısını kontrol edin.
