# Uygulama reçeteleri

Önce trafiğin hangi servise geleceğini, hangi verinin kalıcı olduğunu ve sürüm geri alındığında ne olacağını belirleyin. Her reçetedeki **Dene** bağımsız bir alıştırmadır. Gerçek kurulum dosyaları için [Compose şablonuyla](../file-templates/docker-compose.md) başlayın.

| İhtiyaç | Reçete | Yayın öncesi kontrol |
| --- | --- | --- |
| HTTP API | [.NET](dotnet.md) | Kabuksuz imajda sağlık denetimi ve süreç kullanıcısı |
| Tarayıcı uygulaması | [React](react.md) | Derin bağlantı açılıyor, kayıp JS dosyası 404 veriyor |
| İlişkisel veri | [PostgreSQL](postgres.md) | Bellek bütçesi, kilit bekleyenler ve kısıtlı rol |
| Mevcut MySQL uygulaması | [MySQL / MariaDB](mysql.md) | Motor uyumu ve yavaş sorgu eşiği |
| Geçici önbellek | [Redis](redis.md) | Bellek sınırına ulaşıldığında hangi anahtarlar silinebilir? |
| Tek giriş noktası | [Nginx](nginx.md) veya [Traefik](traefik.md) | TLS, güvenilen proxy ve doğru hedef port |

## Sürümü önce dosyada, sonra çalışan serviste doğrulayın

Dene'de tek servisli `lab` projesinin ana dosyası ve iki yerel imajı hazır. `compose.override.yaml` dosyası başlangıçta `2.4.1` sürümünü seçer. Yedeği bir kez alın.

```bash
docker compose config --images
docker inspect -f '{{.Config.Image}} {{.HostConfig.RestartPolicy.Name}}' lab-web-1
cp -n compose.override.yaml release.before
nano compose.override.yaml
```

Dosyanın tamamını değiştirin. Başka bir proje kullanıyorsanız imaj adresini, servis ve konteyner adlarını kendi dağıtımınıza uyarlayın.

```yaml
services:
  web:
    image: registry.example.com/web:2.4.2
    restart: unless-stopped
```

[Compose modeli](https://docs.docker.com/reference/cli/docker/compose/config/) yeni sürümü gösterirken ilk `inspect` hâlâ önceki sürümü göstermeli. [`up --wait`](https://docs.docker.com/reference/cli/docker/compose/up/) sağlık denetimi olan bu servisin sağlıklı duruma gelmesini bekler. Dene imaj indirmez ve trafik göndermez.

```bash
docker compose config --quiet
docker compose config --images
docker inspect -f '{{.Config.Image}} {{.HostConfig.RestartPolicy.Name}}' lab-web-1
docker compose up -d --no-deps --wait web
docker inspect -f '{{.Config.Image}} {{.HostConfig.RestartPolicy.Name}}' lab-web-1
```

## Geri dönüşü deneyin

```bash
cp release.before compose.override.yaml
docker compose config --quiet
docker compose up -d --no-deps --wait web
docker inspect -f '{{.Config.Image}} {{.HostConfig.RestartPolicy.Name}}' lab-web-1
```

Gerçekte imajın özetini ve önceki yapılandırmayı birlikte saklayın. Eski sürüm yeni veritabanı şemasını okuyamıyorsa dağıtımı durdurun. [Geri dönüş planını](../runbooks/deploy-rollback.md) ve gerçek kullanıcı isteğinin sonucunu doğrulayın. İmajı değiştirmek kalıcı veriyi geri almaz.
