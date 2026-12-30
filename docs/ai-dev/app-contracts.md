# Uygulama-Sunucu Kontratı (App Contracts) 📜

Bir uygulamayı yayına hazırlarken imajı, Compose ayarlarını ve çalışan konteyneri birlikte inceleyin. Bu sözleşme uygulama ekibiyle sunucu yöneticisinin aynı koşulları denetlemesini sağlar.

---

## 1. Tüm servisler için konteyner kuralları

Bu kuralları hem `Dockerfile` hem de etkin Compose yapılandırması için kontrol edin.

| Kural | Gereksinim | Kaçınılacak durum |
| :--- | :--- | :--- |
| **Base Image** | Desteklenen sürümü sabitleyin. Yeniden üretilebilir yayın için imaj digest değerini kaydedin. | `:latest` kullanmak. |
| **Build Yapısı** | Multi-stage build (SDK/build araçları final imaja taşınmaz). | Tek stage'de derleyip çalıştırmak. |
| **Kullanıcı** | `USER appuser` (non-root UID/GID). | Default `root` ile çalıştırmak. |
| **Restart Policy** | `restart: unless-stopped`. | Restart policy tanımlamamak. |
| **Healthcheck** | Compose veya Dockerfile içinde tanımlı, `/healthz` kontrolü. | Healthcheck olmadan deploy etmek. |
| **Kaynak Limiti** | Servis altında `cpus`, `mem_limit` ve `pids_limit` veya karşılık gelen `deploy.resources.limits` alanları tanımlı. | Limitsiz container (host'u OOM'a sürükler). |
| **Log Limiti** | `json-file` driver + `max-size: "10m"`, `max-file: "3"`. | Sınırsız Docker logu. |
| **Runtime Hardening** | `security_opt: ["no-new-privileges:true"]`, `cap_drop: ["ALL"]`, uygunsa `read_only: true`. | `privileged: true` veya `network_mode: host`. |

Host erişimi gereken özel servislerde Docker Engine 28.0.0 veya üzerinde loopback bind kullanın. Uygun ortamda servisi özel Docker ağında tutun. [Docker Gateway Mimarisi](../security/docker-gateway.md)

---

## 2. Stack Bazlı Kontratlar

[Prometheus](../how-to/monitoring-stack.md) için varsa metrik yolunu özel ağda tutun. JSON sağlık yanıtını metrik kaynağı olarak kullanmayın. Hedefin son toplama sonucunu ve test alarmının teslimini ayrı doğrulayın. [Günlük aktarımını](../how-to/centralized-logging.md) benzersiz bir test kaydıyla sınayın.

### 🔷 .NET Core Backend
Referans reçete: [.NET Core Hardening](../recipes/dotnet.md) · [Şablon](../file-templates/dotnet-backend.md)

- `ASPNETCORE_ENVIRONMENT=Production` ve `DOTNET_EnableDiagnostics=0` (gerekmiyorsa).
- Reverse proxy arkasında IP ve HTTPS bilgileri için `UseForwardedHeaders()` yapılandırın. [Güvenilir proxy adreslerini](https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/proxy-load-balancer) sınırlandırın.
- `builder.Services.AddHealthChecks()` ile denetimleri kaydedin. [Sağlık yolunu](https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/health-checks) `app.MapHealthChecks("/healthz")` ile tanımlayın. Veritabanı gibi bağımlılıklar için ayrıca hazır olma denetimi ekleyin.
- Veritabanı migration'ları uygulama startup'ında körlemesine çalışmak yerine kontrollü deploy adımı (veya idempotent init job) olarak tasarlanmalı.
- Chiseled imajda kabuk veya `curl` varsaymayın. Uygulamanın `--healthcheck` dalını çalışan ve kapalı sunucuda sınayın.
- Kestrel sadece container içi porta (örn. `8080`) bind etmeli; container non-root kullanıcıda çalıştığı için `80` yerine `8080` kullanılmalı.

### ⚛️ React / SPA Frontend
Referans reçete: [React + Nginx](../recipes/react.md) · [Nginx Şablon](../file-templates/nginx.md)

- Build aşaması Node imajında, runtime aşaması sürümü sabitlenmiş, root olmayan bir Nginx imajında olmalı.
- Eksik `/assets/` dosyalarına 404 döndürün. API isteklerini HTML ile yanıtlamayın.
- SPA routing için `try_files $uri $uri/ /index.html;` tanımlı olmalı.
- Yalnızca içeriği değiştiğinde adı da değişen dosyalarda `Cache-Control: public, max-age=31536000, immutable` kullanın. `index.html` için `no-cache` ile yeniden doğrulama isteyin.
- Build zamanı ortam değişkenleri (`VITE_*`, `NEXT_PUBLIC_*`) içine **asla** gizli API anahtarı konmamalı (tarayıcıya açık gider).

### 🐘 PostgreSQL & 🐬 MySQL / MariaDB
Referans reçete: [PostgreSQL Tuning](../recipes/postgres.md) · [MySQL/MariaDB](../recipes/mysql.md)

- Port kesinlikle public açılmaz; sadece `internal: true` backend ağında `expose` edilir.
- Veri dizini mutlaka named volume veya kontrollü host mount ile kalıcı yapılır.
- Şifreler `POSTGRES_PASSWORD_FILE: /run/secrets/db_pass` gibi dosya tabanlı secret ile verilir.
- Dosya tabanlı Compose secret için çalışan servis UID/GID eşlemesini doğrulayın. `test -r` ile erişimi servis hesabından sınayın. Uygulama rolü veritabanı kurulum rolünden ayrı olmalı.
- CI hesabı insan yönetici hesabından ayrılır. Docker soketine doğrudan erişemez. Yalnız root sahipliğindeki onaylı deploy komutunu ek argüman olmadan çalıştırabilir.
- [Yedekleme betiği](../scripts/library/backup.md) ve [geri yükleme işlemi](../scripts/library/restore.md) ile uyumlu bir çıktı üretin. [Yalıtılmış kurtarma testinde](../how-to/disaster-recovery-drill.md) son tutarlı kaydı, uygulama işlemini ve iki kurtarma hedefinin sonucunu kaydedin.

### 🔴 Redis
Referans reçete: [Redis Cache](../recipes/redis.md) · [Şablon](../file-templates/redis.md)

- Public erişim yasak; sadece internal backend ağı.
- Redis için ayrı uygulama ve sağlık ACL hesapları kullanın. Sağlık hesabına yalnız `PING` izni verin. `maxmemory` sınırını belirleyin. `allkeys-lru` yalnız yeniden üretilebilen önbellek için uygundur. Kuyrukta `noeviction` kullanıyorsanız uygulamanın reddedilen yazma isteklerini nasıl yönettiğini sınayın.
- Uygulama, Redis geçici olarak düştüğünde tamamen çökmek yerine kontrollü hata veya degrade davranışı göstermeli.

---

## 3. Ortam (Environment) ve Deploy Kontratı

| Alan | Kural |
| :--- | :--- |
| **Ortam Ayrımı** | `dev`, `staging`, `prod` ayrı `.env` ve ayrı compose/stack dizinlerinde yaşar; aynı veritabanını paylaşmaz. |
| **Secret Yönetimi** | `.env` dosyaları `.gitignore` içindedir; repoda sadece örnek şema (`.env.example`) bulunur. Pre-commit ve CI'da `gitleaks` ([Secret Yönetimi](../security/secrets.md#gitleaks)) zorunludur; GitHub Actions `uses:` satırları tam commit SHA ile pinlenir. |
| **İmaj Etiketleme** | Production deploy'ları git SHA veya semver tag (`v1.4.2`) ile yapılır; rollback için önceki tag korunur. |
| **Migration Güvenliği** | Geriye dönük uyumsuz (destructive) şema değişiklikleri (`DROP COLUMN`) iki aşamalı (expand-and-contract) yapılır. |

---

## 4. Kontrat Doğrulama Komutları

**Dene** örneği `report-worker` konteynerini ve bir test deposunu kullanır. [Compose doğrulaması](https://docs.docker.com/reference/cli/docker/compose/config/) sessizce başarılı olursa çalışan konteynerin alanlarını ayrıca okuyun.

```bash
docker compose config --quiet
echo $?
docker compose ps
docker inspect -f '{{.Config.User}} {{.HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.PidsLimit}}' report-worker
docker inspect -f '{{json .HostConfig.SecurityOpt}} {{json .HostConfig.CapDrop}}' report-worker
```

Örnekte UID/GID `1001:1001`, CPU sınırı `500000000` NanoCPU (yarım CPU), bellek sınırı `536870912` bayt ve PID sınırı `100` olmalıdır. Ayrıca `no-new-privileges:true` ve `ALL` beklenir. Sağlık durumunu `ps` çıktısında kontrol edin.

### Aşamalı değişiklikleri ve geçmişi ayrı tarayın

```bash
gitleaks version
gitleaks git --staged --redact
gitleaks git --redact
```

[Gitleaks 8.24.2](https://github.com/gitleaks/gitleaks/blob/v8.24.2/cmd/git.go) örneğinde ilk tarama `settings.example` içinde bir eğitim işaretçisi bulur. Geçmişin temiz olması bu bulguyu ortadan kaldırmaz. Dene içinde satırı yalnız `API_KEY=` kalacak şekilde değiştirin. Gerçek bir sızıntıda önce ilgili anahtarı iptal edin ve [olay adımlarını](../security/secrets.md#gitleaks) izleyin.

```bash
nano settings.example
git add settings.example
gitleaks git --staged --redact
```

Yalnız dosyayı kaydetmek Git indeksini değiştirmez. Yeniden eklemeden önce ve sonra taramayı karşılaştırın. Dene yalnız sanal işaretçiyi izler. Gerçek repoda CI'ın tarayacağı geçmişin eksiksiz olduğundan emin olun. Denetimler geçmezse değişikliği yayınlamayın.
