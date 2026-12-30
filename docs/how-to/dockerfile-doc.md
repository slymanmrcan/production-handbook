# Dockerfile ile uygulama imajı hazırlama

Dockerfile, kaynak dosyalarından bir imaj üretmek için gereken adımları tanımlar. Compose bu imajı hangi kullanıcıyla, ağda ve kaynak sınırlarıyla çalıştıracağınızı belirler. Bu rehberde önce imajın çalışma ayarlarını inceleyecek, ardından gerçek derlemenin kanıtlarını toplayacaksınız.

## 1. Derleme ve çalışma aşamalarını ayırın

**Dene** içinde `catalog` projesinin derleme kesiti hazır. Örnekte `npm run build` kendi başına çalışan bir `dist` dizini üretiyor. Dizinde `server.js` ve `healthcheck.js` bulunuyor. Uygulamanız haricî modül kullanıyorsa aşağıdaki ayrı bağımlılık aşamasını inceleyin.

```bash
cat Dockerfile
cp -n Dockerfile Dockerfile.before
docker image inspect -f '{{.Config.User}} {{json .Config.Cmd}}' catalog:2.1.0
```

İmaj henüz oluşmadığı için son sorgu başarısız olmalı. Dosyanın sonundaki `COPY` satırından sonra çalıştırma kullanıcısı, port, sağlık denetimi ve komut eksik.

```bash
nano Dockerfile
```

Aşağıdaki satırları dosyanın sonuna ekleyin. Dene yalnızca bu eğitim dosyasını tanır. Başlangıç dosyasındaki sabit sürüm geçmiş bir örnektir. Üretimde desteklenen, güncel yama içeren imajı ve [doğrulanmış digest değerini](https://docs.docker.com/build/building/best-practices/) seçin.

```dockerfile
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD ["node", "healthcheck.js"]
CMD ["node", "server.js"]
```

```bash
docker build --check .
docker build -t catalog:2.1.0 .
docker image inspect -f '{{.Config.User}} {{json .Config.Cmd}}' catalog:2.1.0
docker image inspect -f '{{json .Config.Healthcheck.Test}}' catalog:2.1.0
```

Dene, kaydedilen dosyayı örnekle karşılaştırır ve yalnız eşleşirse sanal imaj bilgilerini günceller. BuildKit çalıştırmaz ve kaynakların derlenebildiğini kanıtlamaz. Gerçekte [BuildKit denetimleri](https://docs.docker.com/build/checks/) için uyumlu Buildx ve Dockerfile ön yüzü gerekir. `--check` çıktısı uygulama testlerinin veya kuruluşunuzun güvenlik politikasının yerini tutmaz.

Kullanıcı `node` olmalı. Başlangıç komutuyla sağlık denetimi iki ayrı program çalıştırmalı. `EXPOSE` sunucuda port açmaz. Gerçek imajda süreç bir isteğe yanıt verene kadar hazır olduğunu varsaymayın.

### Başarısız değişiklik ve geri dönüş

**Dene** içinde `CMD` komutunun adını geçersiz `CMDD` olarak değiştirin. Aynı etiketle derlemeyi deneyin. Başarısız deneme sonrasında imaj sorgusu önceki komutu göstermeli.

```bash
nano Dockerfile
docker build -t catalog:2.1.0 .
docker image inspect -f '{{.Config.User}} {{json .Config.Cmd}}' catalog:2.1.0
```

Satırı düzeltip denetimi tekrarlayın. Alıştırmanın başlangıcına dönmek için `cp Dockerfile.before Dockerfile` kullanabilirsiniz. Dosyayı geri almak oluşturulmuş imajı değiştirmez. Gerçek dağıtımda [önceki doğrulanmış imajı](../runbooks/deploy-rollback.md) kullanın.

## 2. Komutların etkisini okuyun

| Yönerge | Ne zaman ve nasıl kullanılır? |
| --- | --- |
| `FROM … AS build` | Yeni bir aşama açar. SDK, derleyici ve kaynakların son aşamaya taşınmasını önler. |
| `WORKDIR` | Sonraki göreli yolların çalışma dizinini belirler. Mutlak yol kullanın. |
| `COPY` ve `ADD` | Yerel dosyalar için `COPY` kullanın. `ADD` arşiv açma ve uzak kaynak alma gibi ek davranışlara sahiptir. |
| `RUN` | Derleme sırasında çalışır. APT paket listesi güncellemesi ve kurulumu aynı adımda yapın. |
| `ARG` ve `ENV` | İlki derleme girdisidir. İkincisi imajın ortam ayarına geçebilir. İkisine de gizli değer koymayın. |
| `USER` | Sonraki işlemler için varsayılan kullanıcıyı belirler. Yazma gereken dizinlerin sahipliğini ayrı doğrulayın. |
| `ENTRYPOINT` ve `CMD` | Çalıştırılacak program ve varsayılan argümanları belirler. JSON dizi biçimiyle araya kabuk girmesini önleyin. |
| `SHELL` ve `STOPSIGNAL` | Kabuk biçimindeki komutların yorumlayıcısını ve durdurma sinyalini belirler. Sürecin kapanma davranışını test edin. |
| `LABEL` ve `VOLUME` | İmaj üst verisi ve birim bağlama noktası tanımlar. Kalıcı verinin kaynağını ve yaşam süresini Compose dosyasında ayrıca yönetin. |
| `HEALTHCHECK` | Komutu konteyner içinde çalıştırır. Gereken araç ve adresi çalışma imajında sınayın. |

## 3. Derleme bağlamı ve önbellek

[Derleme bağlamını](https://docs.docker.com/build/concepts/context/) uygulama köküyle sınırlayın. `.dockerignore` örneğini kendi proje yollarınıza uyarlayın. Hassas dosyaları mümkünse bağlamın dışında tutun.

```text
.git
**/node_modules
**/dist
**/.env
**/.env.*
**/.npmrc
**/*.pem
**/*.key
**/secrets
coverage
Dockerfile.before
```

Kilit dosyasını ve paket tanımını önce kopyalayın. Kaynak kodu değiştiğinde kurulum katmanı yeniden kullanılabilir. Önbellek bağlaması yalnız indirmeyi hızlandırır. Kilit dosyasının ve temiz derleme testinin yerini tutmaz.

## 4. Gizli değerlerin yaşam süresi

[BuildKit secret](https://docs.docker.com/build/building/secrets/) ile kısa ömürlü, salt okunur kimlik bilgisini yalnız gereken adıma bağlayın. Bu kesit özel npm deposu kullanan, kurulum betiklerine ihtiyaç duymayan bir proje içindir.

```dockerfile
RUN --mount=type=secret,id=npm_token,target=/root/.npmrc,required=true \
    npm ci --omit=dev --ignore-scripts
```

Gerçekte güvenilir derleme ortamında `NPMRC_FILE` değişkenini bağlam dışındaki korumalı dosya yoluna ayarlayın. `docker build --secret id=npm_token,src="$NPMRC_FILE" -t payments:3.1.1 .` ile tam Dockerfile dosyasını derleyin. İlgili adıma erişen kodun dosyayı kopyalamadığını veya yazdırmadığını doğrulayın. Ham geçmişi veya tüm ortamı günlüğe dökmeyin. Sızıntı şüphesinde belirteci iptal edin ve imajı yayından çekin.

Çalışma zamanı kimlik bilgileri için [dosya tabanlı secret](../security/secrets.md) kullanın. [Compose şablonunda](../file-templates/docker-compose.md) kaynak ve günlük sınırlarını, `no-new-privileges` ve `cap_drop` ayarlarını tamamlayın.

## 5. Uygulama türüne göre örnekler

Aşağıdaki dosyalar kendi kaynak ağacınızı gerektirir. İmaj sürümlerini ve uyumlu çalışma zamanı kütüphanelerini test edin. [Çok aşamalı derlemede](https://docs.docker.com/build/building/multi-stage/) yalnız gereken dosyaları son aşamaya taşıyın.

### Node.js ve ayrı üretim bağımlılıkları

```dockerfile
# syntax=docker/dockerfile:1

# Üretim bağımlılıkları
FROM node:24-alpine AS deps

WORKDIR /app

COPY package.json package-lock.json ./

# npm indirmelerini derlemeler arasında önbelleğe al
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev

# Derleme
FROM node:24-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./

RUN --mount=type=cache,target=/root/.npm \
    npm ci

COPY . .

RUN npm run build

# Çalışma imajı
FROM node:24-alpine AS production

WORKDIR /app

RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 -G nodejs

COPY --from=deps --chown=nodejs:nodejs /app/node_modules ./node_modules

COPY --from=builder --chown=nodejs:nodejs /app/dist ./dist
COPY --chown=nodejs:nodejs package.json ./

USER nodejs

# Sağlık denetimi Node.js ile çalışır
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:3000/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1))"

STOPSIGNAL SIGTERM

EXPOSE 3000

CMD ["node", "dist/index.js"]
```

### Python ve FastAPI

```dockerfile
# syntax=docker/dockerfile:1

# Derleme
FROM python:3.12-slim AS builder

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends gcc && \
    rm -rf /var/lib/apt/lists/*

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -r requirements.txt

# Çalışma imajı
FROM python:3.12-slim AS production

WORKDIR /app

COPY --from=builder /opt/venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY . .

RUN useradd -m -u 1001 appuser
USER appuser

# Sağlık denetimi Python standart kütüphanesini kullanır
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request; import sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health').getcode() == 200 else 1)"

EXPOSE 8000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
```

Sağlık denetimi için imajda bulunan Python standart kütüphanesi yeterlidir. Uygulama ve `uvicorn` bağımlılıklarını kilitleyin. Derleme sırasında kurulan yerel kütüphaneler için gereken çalışma zamanı paketlerini ayrıca doğrulayın.

### Go ve kabuksuz çalışma imajı

```dockerfile
# syntax=docker/dockerfile:1

# Derleme
FROM golang:1.26-alpine AS builder

WORKDIR /app

RUN apk add --no-cache git ca-certificates

# Son imaj için ayrı bir kullanıcı kaydı hazırla
RUN echo "nobody:x:65534:65534:Nobody:/:" > /etc/passwd.nobody

COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

COPY . .
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux go build -a -installsuffix cgo -ldflags="-w -s" -o main .

# Çalışma imajı
FROM scratch

# HTTPS için CA sertifikaları
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/

# Kullanıcı kaydını çalışma imajına ekle
COPY --from=builder /etc/passwd.nobody /etc/passwd

COPY --from=builder /app/main /main

USER 65534:65534
HEALTHCHECK --interval=30s --timeout=3s CMD ["/main", "healthcheck"]

EXPOSE 8080

ENTRYPOINT ["/main"]
```

Bu örnekte Go programının `healthcheck` alt komutunu desteklemesi gerekir. `scratch` içinde kabuk veya `curl` bulunmaz. Uygulamanız bu komutu sağlamıyorsa uygun bir sağlık denetimi ekleyip imajı yeniden derleyin.

### ASP.NET Core

SDK ile `dotnet publish` çalıştırın. Yayın dizinini uyumlu ASP.NET çalışma imajına kopyalayın. [Uygulama reçetesindeki](../recipes/dotnet.md) kullanıcı, sağlık yolu ve Kestrel portunu birlikte doğrulayın. `EXPOSE` değeri Kestrel’in dinleme adresini değiştirmez.

## 6. Gerçek derlemeyi sınayın

- Hata ayıklamada yalnız var olan aşamayı `docker build --target builder -t myapp:debug .` ile derleyin. Kabuk gerektiren incelemeyi izole ortamda yapın. Hata ayıklama imajını üretime göndermeyin.
- Etiket ve mimariyi `docker image inspect -f '{{.Os}}/{{.Architecture}} {{.Config.User}}' myapp:debug` ile kontrol edin. Son çalışma imajını da ayrı inceleyin.
- Çoklu platform için önce `docker buildx inspect` ile desteklenen mimarileri görün. `docker buildx build --platform linux/amd64 --load -t myapp:amd64 .` gibi tek hedefle başlayın. Her hedefte yerel bağımlılıkları ve sağlık denetimini sınayın.
- Disk tüketimi için `docker buildx du` kullanın. Paylaşılan önbelleği izinsiz silmeyin. [Trivy](../security/trivy.md) ile yayın adayının tam digest değerini tarayın ve bulguları kaydedin. Sağlık, sinyal, kullanıcı veya tarama kontrolü başarısızsa sürümü yayımlamayın.
