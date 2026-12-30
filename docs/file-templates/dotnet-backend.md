# .NET 10 için Dockerfile

[SDK](https://github.com/dotnet/dotnet-docker/blob/main/README.sdk.md) derleme katmanında kalır. Son katman [ASP.NET Core Chiseled Extra](https://github.com/dotnet/dotnet-docker/blob/main/README.aspnet.md) ile ICU ve saat dilimi verilerini içerir. İki örnek de [`Program.cs` sağlık denetimi](../recipes/dotnet.md) gerektirir. Yama yükseltirken SDK, hedef çerçeve ve çalışma zamanı uyumunu birlikte sınayın.

## Tek proje

`MyApp.csproj`, `Dockerfile` ve kaynaklar aynı dizindeyse bu dosyayı seçin.

```dockerfile
FROM mcr.microsoft.com/dotnet/sdk:10.0.405-noble AS build
WORKDIR /src
COPY MyApp.csproj ./
RUN dotnet restore MyApp.csproj
COPY . .
RUN dotnet publish MyApp.csproj -c Release --no-restore -o /out /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0.16-noble-chiseled-extra AS runtime
WORKDIR /app
COPY --from=build /out/ ./
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
HEALTHCHECK CMD ["dotnet", "MyApp.dll", "--healthcheck"]
ENTRYPOINT ["dotnet", "MyApp.dll"]
```

## Katmanlı proje

Derleme bağlamını deponun kökünde tutun. Proje başvurularının yollarını koruyun. `Directory.Build.props`, `Directory.Packages.props`, kilit dosyaları veya `global.json` kullanıyorsanız restore işleminden önce doğru dizinlere kopyalayın. Özel paket kimlik bilgilerini [BuildKit secret](https://docs.docker.com/build/building/secrets/) ile sağlayın.

```dockerfile
FROM mcr.microsoft.com/dotnet/sdk:10.0.405-noble AS build
WORKDIR /src
COPY src/MyProject.Api/MyProject.Api.csproj src/MyProject.Api/
COPY src/MyProject.Core/MyProject.Core.csproj src/MyProject.Core/
COPY src/MyProject.Infrastructure/MyProject.Infrastructure.csproj src/MyProject.Infrastructure/
RUN dotnet restore src/MyProject.Api/MyProject.Api.csproj
COPY . .
RUN dotnet publish src/MyProject.Api/MyProject.Api.csproj -c Release --no-restore -o /out /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0.16-noble-chiseled-extra AS runtime
WORKDIR /app
COPY --from=build /out/ ./
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
HEALTHCHECK CMD ["dotnet", "MyProject.Api.dll", "--healthcheck"]
ENTRYPOINT ["dotnet", "MyProject.Api.dll"]
```

[Compose dosyasındaki](docker-compose.md) sağlık komutunda da aynı DLL adını kullanın. MVC için `wwwroot` içeriğinin publish çıktısında bulunduğunu ve oturum anahtarlarının yeniden başlatmayı atlattığını sınayın.

## Derleme bağlamını sınırlayın

`.dockerignore` için başlangıç listesi aşağıdadır. Veritabanı dosyalarını ve yedekleri de derleme bağlamından uzak tutun.

```text
.git
**/bin
**/obj
**/.env*
**/secrets
**/*.pfx
**/*.key
**/NuGet.Config
**/data
**/redis-data
**/backups
```

## Çalışma zamanı ayarlarını kontrol edin

Dene'de çalışan API için aşağıdaki iki ayarı içeren `compose.override.yaml` dosyasını değiştirin. [Tanılama araçlarını](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables) kapatmak olay incelemesini kısıtlar. [Sunucu GC](https://learn.microsoft.com/en-us/dotnet/core/runtime-config/garbage-collector) seçimini bellek ve CPU sınırları altında ölçün. Bu alıştırma yalnız istenen ayarları okur, çalışan GC kipini ölçmez.

```bash
cp -n compose.override.yaml runtime.before
nano compose.override.yaml
```

```yaml
services:
  api:
    environment:
      DOTNET_EnableDiagnostics: "0"
      DOTNET_gcServer: "1"
```

```bash
docker compose config --quiet
docker compose config --format json | jq -er '.services.api.environment | .DOTNET_EnableDiagnostics, .DOTNET_gcServer'
docker compose up -d --no-deps --wait api
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' lab-api-1 | grep -E '^DOTNET_(EnableDiagnostics|gcServer)=' | LC_ALL=C sort
docker compose exec -T api dotnet MyApp.dll --healthcheck
```

İlk sorgu Compose modelini, `inspect` ise oluşturulan konteynere verilen değerleri gösterir. Filtreyi koruyun, tüm ortamı yazdırmayın. Geri dönerken ayarları eski dosyadan yükleyin. Kabuksuz imajda `printenv` veya `curl` bulunduğunu varsaymayın.

```bash
cp runtime.before compose.override.yaml
docker compose config --quiet
docker compose up -d --no-deps --wait api
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' lab-api-1 | grep -E '^DOTNET_(EnableDiagnostics|gcServer)=' | LC_ALL=C sort
```

Gerçek projede `docker build --check .` çalıştırın. Sonra [.NET reçetesindeki derleme ve sağlık kontrollerini](../recipes/dotnet.md) tamamlayın. Yalnız yapılandırma denetiminden geçen bir sürümü yayına almayın.
