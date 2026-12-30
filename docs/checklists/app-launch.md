# Docker ile uygulama yayını (Day 1)

**Dene** örneğinde `shop` projesi zaten çalışıyor. Önce [Compose yapılandırmasını](https://docs.docker.com/reference/cli/docker/compose/config/) doğrulayın. Sonra çalışan servisleri ve dışarıdan gelen bir isteğin sonucunu karşılaştırın.

```bash
docker compose config --quiet
echo $?
docker compose ps
curl -fsS https://shop.example.com/readyz
```

Sessiz denetimde çıkış kodu `0` olmalı. Bu kod çalışan uygulamanın hazır olduğunu göstermez. Örnekte yanıtın `ready` ve `database` alanlarını da kontrol edin. Kontrollerden biri başarısızsa trafiği açmayın. Önceki sürümün şema ile uyumunu doğrulayın, önceki imajı ve ona ait Compose dosyasını birlikte geri yükleyip aynı isteği tekrarlayın.

## 1. Konteyner sağlığı

Uygulamanın [yeniden başlatma politikasını](https://docs.docker.com/engine/containers/start-containers-automatically/) kontrol edin. `unless-stopped` ile elle durdurulan servis makine yeniden açılınca da durur. Sağlık denetiminin başarısız olması tek başına çalışan süreci yeniden başlatmaz.

Aşağıdaki kesitler tek bir Compose servisinin ayarlarını gösterir. Bu örnek, imajda `curl` bulunduğunu ve uygulamanın konteyner içinde 8080 portunda dinlediğini varsayar. Uygulamanın kendi sağlık yolunu kullanın.

```yaml
healthcheck:
  test: ["CMD", "curl", "-fsS", "http://127.0.0.1:8080/healthz"]
  interval: 30s
  timeout: 5s
  retries: 3
```

## 2. Kaynak sınırları

CPU, bellek ve süreç sayısı sınırlarını yük testiyle belirleyin. Örnek değerlerin uygulamanız için yeterli olduğunu varsaymayın. Bellek sınırı aşıldığında sürecin nasıl sonlandığını ve servisin toparlanıp toparlanmadığını test ortamında inceleyin.

```yaml
cpus: "1.0"
mem_limit: 512M
pids_limit: 100
```

## 3. Günlüklerin boyutu

`json-file` kullanıyorsanız hem dosya boyutunu hem de saklanacak dosya sayısını sınırlayın. Yeni ayarların çalışan konteynere yansıdığını aşağıdaki tabloyla doğrulayın.

```yaml
logging:
  driver: "json-file"
  options:
    max-size: "10m"
    max-file: "3"
```

## 4. Ağ erişimi

Dışarıya yalnızca giriş proxy'sinin 80 ve 443 portlarını açın. SSH yönetim erişimini ayrıca sınırlandırın. Uygulamayı, veritabanını, önbelleği ve yönetim arayüzlerini özel ağda tutun. Sunucudan erişim gerekiyorsa [loopback kurallarını](../security/docker-gateway.md) izleyin. `network_mode: host` kullanmayın.

**Dene** içinde proxy'den API'ye ve API'den PostgreSQL'e ad çözümlemesini sınayın. Host üzerindeki port eşlemelerini de kontrol edin.

```bash
docker compose exec proxy getent hosts api
docker compose exec api getent hosts postgres
docker inspect -f '{{json .HostConfig.PortBindings}}' shop-api-1
sudo ss -ltnp
```

Örnekte API için `{}` görülür. Ad çözümlemesi yalnızca ağ adını doğrular. Gerçek ortamda [Docker ağlarını](https://docs.docker.com/compose/how-tos/networking/) ve IPv4 ile IPv6 erişimini ayrıca sınayın. Veritabanına dış erişim varsa yayını durdurun.

## 5. Çalışma zamanı güvenliği

Sürümü sabitlenmiş imajı root olmayan bir kullanıcıyla çalıştırın. `security_opt: ["no-new-privileges:true"]` ve `cap_drop: [ALL]` uygulayın. Uygun servislerde `read_only: true` kullanıp yazılabilir geçici dizinleri sınırlandırın.

## 6. Kalıcı veri

Veritabanının gerçek veri dizinini kalıcı birime bağlayın. Son yedeği ayrı ve boş bir test ortamına geri yükleyin. Bilinen bir kaydı uygulamadan okuyun ve kayıt sayılarını yedek alındığı andaki değerlerle karşılaştırın.

## 7. Ortam ayarları

Node.js için `NODE_ENV=production`, ASP.NET Core için `ASPNETCORE_ENVIRONMENT=Production` beklenir. Gizli değerleri koda, imaja veya Git'e eklemeyin. `/run/secrets/` altındaki dosyaların sahibi ve izinleri yalnız ilgili servisin okuyabileceği şekilde ayarlanmalı. Ortam değişkenlerinin tamamını yazdırmayın.

## 8. Yayın testi ve geri dönüş

Şema değişikliğinden sonra temel bir okuma işlemini ve proxy üzerinden uygulamanın hazır olduğunu doğrulayın. Önceki sürüme dönüşü aynı şema üzerinde test ortamında sınayın. Uyumluluk belirsizse yayını durdurun.

Yalnız **Dene** içinde API kesintisini ve toparlanmayı deneyin. Gerçek kullanıcı trafiğinde servis durdurmayın.

```bash
docker compose stop api
curl -sS -o /dev/null -w '%{http_code}\n' https://shop.example.com/readyz
echo $?
```

Örnekte proxy `502` verir. `-f` kullanılmadığı için [curl](https://curl.se/docs/manpage.html) yanıtı okuyup `0` ile çıkabilir. HTTP kodunu ve gövdeyi ayrı değerlendirin.

```bash
docker compose start api
docker compose ps
curl -sS -o /dev/null -w '%{http_code}\n' https://shop.example.com/readyz
curl -fsS https://shop.example.com/readyz
```

Bu örnekte `200`, `ready: true` ve `database: "ok"` beklenir. Aynı sürümün toparlanması, önceki imajın çalıştığını kanıtlamaz. [Geri dönüş provasını](../runbooks/deploy-rollback.md) ve [canlıya geçiş kararını](prod-ready.md) ayrıca kaydedin.

## Gerçek ortamda doğrulama

`<container_id>` için `docker compose ps` çıktısındaki ilgili konteyner adını, `<app-url>` için alan adını, `<previous-image>` için önceki yayında kaydettiğiniz imaj referansını kullanın. Yalnızca uygulamanıza uygun ortam değişkenini sorgulayın.

| Kontrol | Doğrulama komutu | Beklenen Sonuç |
| :------ | :------------ | :------------- |
| **Compose Syntax** | `docker compose config --quiet` | Çıkış kodu `0` olmalı. |
| **Restart Policy** | `docker inspect --format '{{.HostConfig.RestartPolicy.Name}}' <container_id>` | `always` veya `unless-stopped` dönmeli. |
| **Healthcheck** | `docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}' <container_id>` | Çıktı `healthy` olmalı. |
| **CPU / RAM Limits** | `docker inspect --format 'NanoCpus={{.HostConfig.NanoCpus}} Memory={{.HostConfig.Memory}}' <container_id>` | Her iki değer de `0` dışında olmalı. |
| **PIDs Limit** | `docker inspect --format '{{.HostConfig.PidsLimit}}' <container_id>` | Pozitif bir limit görünmeli. |
| **Log Ayarı** | `docker inspect --format '{{.HostConfig.LogConfig.Type}} {{json .HostConfig.LogConfig.Config}}' <container_id>` | `json-file` veya merkezi log driver ve `max-size` / `max-file` ayarı görünmeli. |
| **Port Binding** | `docker inspect --format '{{json .HostConfig.PortBindings}}' <container_id>` | Dış erişim yalnızca giriş proxy’sinde olmalı. |
| **Network Mode** | `docker inspect --format '{{.HostConfig.NetworkMode}} {{json .NetworkSettings.Networks}}' <container_id>` | Beklenen özel ağ görünmeli. `host` kullanılmamalı. |
| **Non-Root** | `docker inspect --format '{{.Config.User}}' <container_id>` | Boş olmamalı ve `root` veya UID `0` olmamalı. |
| **Read-Only FS** | `docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' <container_id>` | Uygunsa `true` görünmeli. |
| **No New Privileges** | `docker inspect --format '{{json .HostConfig.SecurityOpt}}' <container_id>` | `no-new-privileges:true` görünmeli. |
| **Capabilities** | `docker inspect --format '{{json .HostConfig.CapDrop}} {{json .HostConfig.CapAdd}}' <container_id>` | `ALL` düşürülmeli. Eklenen her yetki için gerekçe bulunmalı. |
| **Persistence** | `docker inspect --format '{{range .Mounts}}{{println .Type "->" .Destination}}{{end}}' <container_id>` | DB veya kalıcı veri dizinleri mount edilmiş görünmeli. |
| **NODE_ENV** | `docker exec <container_id> printenv NODE_ENV` | `production` dönmeli. |
| **ASPNETCORE_ENVIRONMENT** | `docker exec <container_id> printenv ASPNETCORE_ENVIRONMENT` | `Production` dönmeli. |
| **Image Tag** | `docker inspect --format '{{.Config.Image}}' <container_id>` | `latest` yerine belirli tag veya digest görünmeli. |
| **Smoke Request** | `curl -sS -w "\n%{http_code}\n" https://<app-url>/healthz` | Beklenen 200 yanıtı ve gövde dönmeli. Yönlendirmeyi başarı saymayın. |
| **Önceki imaj** | `docker image inspect --format '{{.Id}}' <previous-image>` | Yerel imaj kimliği yayın kaydıyla eşleşmeli. İmaj yerelde yoksa kayıtlı digest ile test ortamına çekilebildiğini doğrulayın. |
| **Gizli bilgi denetimi** | `gitleaks git --redact` | Geçmiş taramasındaki bulguları inceleyin. Gerçek değerleri ekrana yazdırmayın. |
