# .NET Recipe

Bu recipe, production'da calisan bir .NET API veya web uygulamasini konteynerde minimal yuzeyle calistirmak icin kullanilir. Tercih edilen model chiseled imaj, non-root runtime ve host'tan bagimsiz state tasarimidir.

## Ne Zaman Secilir

- ASP.NET Core API, worker veya minimal web app varsa
- Runtime shell ihtiyaci yoksa
- Uygulama reverse proxy arkasinda calisiyorsa

## Varsayimlar

- Build CI'da veya ayrik bir build stage'de yapilir
- Runtime container sadece publish cikisini tasir
- Uygulama ic state'e degil dis servis ve volume'lere baglanir
- Public port uygulamada degil proxy katmaninda sonlanabilir

## Hardening Kararlari

- `jammy-chiseled` veya esdeger minimal imaj tercih edilir
- `read_only` root filesystem kullanilir
- Uygulama 8080 portunda çalışır ve ek ağ yeteneği istemez
- `tmpfs` ile gecici dizinler yazilabilir tutulur
- `no-new-privileges:true` varsayilan olur

## Uygulama içinden sağlık kontrolü

[Ubuntu Chiseled imajlarında kabuk bulunmaz](https://github.com/dotnet/dotnet-docker/blob/main/documentation/ubuntu-chiseled.md). Aşağıdaki örnekte `dotnet MyApp.dll --healthcheck` ayrı bir süreçte çalışır. Yeni bir HTTP sunucusu açmadan yerel uç noktayı sınar. Kontrol dalını mevcut `Program.cs` dosyasında `using` satırlarından sonra, uygulamayı oluşturmadan önce ekleyin. Uygulamada zaten bir sağlık uç noktası varsa tekrar kaydetmeyin.

```csharp
if (args is ["--healthcheck"])
{
    try
    {
        using var handler = new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false };
        using var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(2) };
        using var response = await client.GetAsync("http://127.0.0.1:8080/healthz");
        Environment.ExitCode = response.StatusCode == System.Net.HttpStatusCode.OK ? 0 : 1;
    }
    catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException)
    {
        Environment.ExitCode = 1;
    }
    return;
}

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddHealthChecks();
var app = builder.Build();
app.MapHealthChecks("/healthz");
app.Run();
```

Örnek, standart Web SDK örtük ad alanlarını kullanır. Yerel kontrolün HTTPS yönlendirmesine takılmadığını doğrulayın. Dış istemciler TLS üzerinden proxy'ye bağlanır.

## Build Stage

```dockerfile
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY ["MyApp.csproj", "./"]
RUN dotnet restore "MyApp.csproj"

COPY . .
RUN dotnet publish "MyApp.csproj" -c Release -o /app/publish /p:UseAppHost=false
```

## Runtime Stage

```dockerfile
FROM mcr.microsoft.com/dotnet/aspnet:8.0-jammy-chiseled AS runtime
WORKDIR /app

COPY --from=build /app/publish .
USER $APP_UID

EXPOSE 8080
ENV ASPNETCORE_HTTP_PORTS=8080

ENTRYPOINT ["dotnet", "MyApp.dll"]
```

## Compose Baseline

```yaml
services:
  api:
    build: .
    restart: unless-stopped
    expose: ["8080"]
    cpus: 1.0
    mem_limit: 512m
    pids_limit: 128
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    healthcheck:
      test: ["CMD", "dotnet", "MyApp.dll", "--healthcheck"]
      start_period: 20s
      interval: 30s
      timeout: 5s
      retries: 3
```

Eger uygulama 80/443 dinlemek zorundaysa bunu container icinde degil, edge proxy ile cozmeye calis.

## Alpine Alternatifi

Debug icin shell gerekiyorsa Alpine kullanabilirsin. Bu durumda yine non-root user tanimla ve build/runtime ayrimini koru.

```dockerfile
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY ["MyApp.csproj", "./"]
RUN dotnet restore "MyApp.csproj"

COPY . .
RUN dotnet publish "MyApp.csproj" -c Release -o /app/publish /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:8.0-alpine AS runtime
WORKDIR /app
COPY --from=build /app/publish .

USER $APP_UID

EXPOSE 8080
ENV ASPNETCORE_HTTP_PORTS=8080
ENTRYPOINT ["dotnet", "MyApp.dll"]
```

## Doğrulama

```bash
docker compose config --quiet
docker compose up -d --build --wait
docker compose exec -T api dotnet MyApp.dll --healthcheck
docker inspect -f '{{.Config.User}} {{.State.Health.Status}} {{json .HostConfig.PortBindings}}' "$(docker compose ps -q api)"
```

Proxy aynı özel ağda `api:8080` hedefine gider. Proxy tanımlandıktan sonra `curl -fsS https://api.example.com/healthz` ile dış yolu ayrıca sınayın.

Beklenen durum:

- Publish cikisi build stage'den runtime'a tasinmali
- Container non-root calismali
- Health endpoint cevap vermeli
- Root filesystem'e yazma ihtiyaci olmamali
