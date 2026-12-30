# .NET API'yi kabuksuz imajda çalıştırın

Örnek [desteklenen .NET 10 LTS](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core) ve `net10.0` Web SDK projesi içindir. [Dockerfile şablonundan](../file-templates/dotnet-backend.md) tek projeli sürümü seçin. API ağ içinde `api:8080` üzerinden erişilebilir. Dışarıdan TLS bağlantısını yalnız proxy kabul eder.

## Kestrel ayarlarını sınayın

Dene'de `lab-api-1` çalışıyor. İmajın varsayılan HTTP portu 8080. Bu uygulama ortam adını `ASPNETCORE_ENVIRONMENT` üzerinden okuyor. Gerçekte `DOTNET_ENVIRONMENT`, açık Kestrel uç noktaları ve `ASPNETCORE_URLS` gibi diğer ayarların etkisini kontrol edin.

```bash
docker inspect -f '{{if .State.Running}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' lab-api-1
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' lab-api-1 | grep '^ASPNETCORE_ENVIRONMENT='
cp -n compose.override.yaml api.before
nano compose.override.yaml
```

Sanal dosyanın tamamını değiştirin.

```yaml
services:
  api:
    environment:
      ASPNETCORE_ENVIRONMENT: Production
      ASPNETCORE_HTTP_PORTS: "8080"
```

```bash
docker compose config --quiet
docker compose config --format json | jq -er '.services.api.environment.ASPNETCORE_ENVIRONMENT'
docker compose up -d --no-deps --wait api
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' lab-api-1 | grep '^ASPNETCORE_ENVIRONMENT='
docker compose exec -T api dotnet MyApp.dll --healthcheck
echo $?
```

Ortam adı `Staging` değerinden `Production` değerine geçmeli. Başarılı sağlık kontrolü sessizdir. Yalnız Dene'de API'yi durdurun. `exited` durumunda Docker denetim sürecini başlatamaz. Çalışan bir konteynerde ise denetim başlayıp HTTP hatası alabilir. Sonra önceki ayarı geri yükleyin.

```bash
docker compose stop api
docker inspect -f '{{if .State.Running}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' lab-api-1
docker compose exec -T api dotnet MyApp.dll --healthcheck
echo $?
```

```bash
cp api.before compose.override.yaml
docker compose config --quiet
docker compose up -d --no-deps --wait api
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' lab-api-1 | grep '^ASPNETCORE_ENVIRONMENT='
docker compose exec -T api dotnet MyApp.dll --healthcheck
```

## Sağlık denetimini uygulamaya ekleyin

[Ubuntu Chiseled imajlarında](https://github.com/dotnet/dotnet-docker/blob/main/documentation/ubuntu-chiseled.md) kabuk bulunmaz. `Program.cs` dosyasında kontrol dalı sunucudan önce çalışır. Ayrı süreç yerel adrese gider. Yönlendirme, zaman aşımı ve bağlantı hatası başarısız sayılır.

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

Örnek örtük ad alanlarını kullanır. `/healthz` bu uygulamada yalnız HTTP sürecini sınar. Bağımlılıkları [ayrı bir hazır olma denetimiyle](https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/health-checks) izleyin. Proxy arkasında yalnız [güvenilen adreslerden](https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/proxy-load-balancer) gelen başlıkları işleyin. HTTPS yönlendirmesini yerel denetimi bozmayacak şekilde kurun.

## Gerçek proje için compose.yaml

```yaml
services:
  api:
    build: .
    user: "1654:1654"
    restart: unless-stopped
    environment:
      ASPNETCORE_ENVIRONMENT: Production
      ASPNETCORE_HTTP_PORTS: "8080"
    expose: ["8080"]
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    cpus: 1.0
    mem_limit: 512m
    pids_limit: 128
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    healthcheck:
      test: ["CMD", "dotnet", "MyApp.dll", "--healthcheck"]
      start_period: 20s
      interval: 30s
      timeout: 5s
      retries: 3
```

`1654` değerini seçtiğiniz imajın `APP_UID` değeriyle karşılaştırın. `/tmp` dışında yazma gerektiren dizinleri açıkça ayırın. Örneğin çerez kullanan bir uygulamada Data Protection anahtarlarının yeniden dağıtımda korunması gerekir.

```bash title="Uygulama deposunda derleme ve çalışma zamanı kontrolü" frame="code"
set -Eeuo pipefail
docker compose config --quiet
docker compose up -d --build --wait api
docker compose exec -T api dotnet MyApp.dll --healthcheck
docker inspect -f '{{.Config.User}} {{.State.Health.Status}} {{json .HostConfig.PortBindings}}' "$(docker compose ps -q api)"
```

Kullanıcı root olmamalı, durum `healthy` olmalı ve host portu bulunmamalı. Proxy'yi aynı ön ağa bağladıktan sonra alan adınız üzerinden de denetleyin. Başarısız sürümde önceki imajı ve ayarları birlikte yükleyin.
