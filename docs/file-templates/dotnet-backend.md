# .NET Backend (Production Ready) 🔷

Bu şablon, .NET projelerinizi (API veya MVC) prodüksiyon ortamına hazırlamak için **optimize edilmiş** Dockerfile örnekleri sunar.

Özellikle **Katmanlı Mimari (N-Layer / Clean Architecture)** kullanan projelerde bağımlılıkların doğru yönetilmesi ve **Docker Cache** mekanizmasının bozulmaması kritiktir.

## Runtime Hardening Checklist

Bu Dockerfile'ları prod'a almadan önce şu kararları netleştirin:

- final image mümkünse chiseled/distroless çizgide olsun
- container non-root kullanıcı ile çalışsın
- sadece gereken port expose edilsin
- config ve secret'lar image içine bake edilmesin
- health endpoint ve graceful shutdown davranışı doğrulanmış olsun
- immutable tag veya digest ile deploy edin; kör `latest` kullanmayın

---

## 🏗️ 1. Basit / Monolith Proje

Eğer projeniz tek bir `.csproj` dosyasından oluşuyorsa (klasik WebAPI), bu standart dosyayı kullanın.

```dockerfile
# --- Build Stage ---
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

# Önce sadece proje dosyasını kopyala ve restore et (Cache'i kullanmak için)
COPY ["MyApp.csproj", "./"]
RUN dotnet restore "MyApp.csproj"

# Şimdi kalan tüm kaynak kodlarını kopyala
COPY . .
RUN dotnet publish "MyApp.csproj" -c Release -o /app/publish /p:UseAppHost=false

# --- Final Stage (Chiseled Ubuntu) ---
# Shell içermeyen, hacklenmesi zor güvenli imaj
FROM mcr.microsoft.com/dotnet/aspnet:8.0-jammy-chiseled AS final
WORKDIR /app
COPY --from=build /app/publish .
USER $APP_UID

# Port Ayarı (Chiseled imajlar 8080 kullanır)
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080

ENTRYPOINT ["dotnet", "MyApp.dll"]
```

---

## 🏰 2. Katmanlı Mimari (Clean Architecture)

Clean Architecture projelerinde `Core`, `Infrastructure`, `Application` gibi birden fazla kütüphane projesi olur. `COPY . .` yapıp restore ederseniz, kodda **tek bir harf değişse bile** Docker tüm restore işlemini (paket indirmeyi) baştan yapar. Bu da build süresini 3-4 dakikaya çıkarır.

Aşağıdaki yöntem ile build süresini **saniyelere** düşürebilirsiniz.

**Senaryo:**

- `src/MyProject.Api` (Başlangıç Projesi)
- `src/MyProject.Core`
- `src/MyProject.Infrastructure`

```dockerfile
# --- Build Stage ---
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

# ADIM 1: Sadece .csproj dosyalarını (klasör yapısını koruyarak) kopyala
# Bu sayede kod değişse bile bu katman cache'den gelir.
COPY ["src/MyProject.Api/MyProject.Api.csproj", "src/MyProject.Api/"]
COPY ["src/MyProject.Core/MyProject.Core.csproj", "src/MyProject.Core/"]
COPY ["src/MyProject.Infrastructure/MyProject.Infrastructure.csproj", "src/MyProject.Infrastructure/"]

# ADIM 2: Restore işlemini başlat (Sadece csproj'lar varken)
RUN dotnet restore "src/MyProject.Api/MyProject.Api.csproj"

# ADIM 3: Artık kodları kopyala
COPY . .

# ADIM 4: Build ve Publish
WORKDIR "/src/src/MyProject.Api"
RUN dotnet publish "MyProject.Api.csproj" -c Release -o /app/publish /p:UseAppHost=false

# --- Final Stage ---
FROM mcr.microsoft.com/dotnet/aspnet:8.0-jammy-chiseled AS final
WORKDIR /app
COPY --from=build /app/publish .
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "MyProject.Api.dll"]
```

---

## 🖼️ 3. MVC vs API Farkı

MVC projesi deploy ediyorsanız süreç API ile **%95 aynıdır**. Tek fark, eğer **Frontend Assets (CSS/JS)** için Node.js kullanıyorsanız (örneğin Webpack, TailwindCSS derlemesi gerekiyorsa) Dockerfile içine bir Node katmanı eklenmelidir.

**MVC için ayrı derleme aşaması**

Aşağıdaki kesitte arayüzün `ClientApp/dist` ürettiği varsayılır. Sonuna yukarıdaki Chiseled çalışma aşamasını ekleyin ve uygulama DLL adını `MyProject.Web.dll` olarak ayarlayın.

```dockerfile
FROM node:22-alpine AS frontend
WORKDIR /ui
COPY ClientApp/package*.json ./
RUN npm ci
COPY ClientApp/ ./
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY . .
COPY --from=frontend /ui/dist/ ./wwwroot/
RUN dotnet publish "MyProject.Web.csproj" -c Release -o /app/publish /p:UseAppHost=false
```

## Deployment Verification

[.NET reçetesindeki](../recipes/dotnet.md) `--healthcheck` dalını uygulamaya ekleyin. Compose denetiminde `["CMD", "dotnet", "MyApp.dll", "--healthcheck"]` kullanın. Katmanlı örnekte DLL adı `MyProject.Api.dll` olur. Chiseled imajda `CMD-SHELL` çalışmaz.

```bash
docker compose config --quiet
docker compose ps
docker inspect -f '{{.Config.Image}} {{.Config.User}} {{.State.Health.Status}}' "$(docker compose ps -q api)"
docker compose exec -T api dotnet MyApp.dll --healthcheck
curl -fsS https://api.example.com/healthz
docker compose logs --tail 100 api

```

Beklenen sonuç:

- Çalışan image chiseled/final stage çıktısı olmalı.
- `User` alanı boş kalmamalı; runtime root olmamalı.
- Uygulama health endpoint'i başarılı dönmeli.
- Loglarda missing env, bind error veya migration loop görünmemeli.
