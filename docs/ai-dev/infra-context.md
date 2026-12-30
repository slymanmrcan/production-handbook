# Altyapı Bağlamı: AI Kodlama Yaparken Ne Bilsin? 🧠

Bir uygulama geliştirirken (ister yeni proje ister mevcut servis) AI asistanının üreteceği kodun, Dockerfile'ın ve deploy ayarlarının **bu sunucu standardıyla çakışmaması** için bilmesi gereken tüm temel gerçekler aşağıda özetlenmiştir.

---

## 1. Hedef Sunucu Profili

| Bileşen | Standart | Not |
| :--- | :--- | :--- |
| **İşletim Sistemi** | Ubuntu 22.04/24.04 LTS veya Debian 12 | `systemd`, `ufw`, `unattended-upgrades`, UTC ve saat eşitlemesi. |
| **Runtime** | Docker Engine + Compose v2 (`docker compose`) | Eski `docker-compose` (v1) kullanılmaz. |
| **Edge / Reverse Proxy** | Nginx (veya Traefik / NPM) | TLS termination burada yapılır; uygulama HTTP dinler. |
| **Firewall** | UFW (Default Deny Incoming) | Dışarıya sadece `80/tcp`, `443/tcp` ve yönetim kaynaklarıyla sınırlı SSH açıktır. |
| **Erişim** | Root login kapalı, key-only SSH (`ops`), CI için bağımsız, tek komutla sınırlı `deployer` | Admin panelleri (`81`, `9090`, vb.) sadece `127.0.0.1` üzerinden SSH tunnel ile erişilir. |

---

## 2. Trafik ve Güven Sınırları

```mermaid
flowchart LR
    Client["İnternet / Kullanıcı"] -->|"HTTPS 443"| Edge["Edge Proxy (Nginx / Traefik)"]
    Edge -->|"Internal Network / 127.0.0.1"| App["Uygulama Container"]
    App -->|"Internal-Only Network"| Data["PostgreSQL / Redis"]
```

AI kod veya compose üretirken şu 4 sınır kuralını asla ihlal etmemelidir:

1. **Sadece Edge Public Olur:** Uygulama, veritabanı, cache veya admin arayüzleri `0.0.0.0` üzerinden dışarı açılmaz.
2. **Docker ve UFW** için host adresi belirtilmeden yayımlanan portlar UFW giriş kurallarından önce yönlendirilebilir. [Docker belgelerindeki](https://docs.docker.com/engine/network/port-publishing/) özel ağ modelini kullanın. Host erişimi gerekiyorsa Docker Engine 28.0.0 veya üzerinde `127.0.0.1:<host_port>:<container_port>` bağını kullanın. Docker'ın paket filtreleme kurallarını etkin bırakın. [Docker Gateway Mimarisi](../security/docker-gateway.md)
3. **Veri Katmanı İnternetsizdir:** Veritabanı ve Redis konteynerleri `internal: true` tanımlı backend ağında yaşar; edge proxy bu ağa bağlanmaz.
4. TLS bağlantısını uç proxy sonlandırır. `X-Forwarded-Proto` ve `X-Forwarded-For` başlıklarını yalnız tanımlanmış güvenilir proxy adreslerinden kabul edin. İstemcinin doğrudan gönderdiği değerlere güvenmeyin.

---

## 3. Standart Port Aralıkları

AI yeni bir servis eklerken rastgele port seçmek yerine [Port Stratejisi](../architecture/port-strategy.md) aralıklarına uyar:

| Aralık | Kullanım | Bind Kuralı |
| :--- | :--- | :--- |
| `80 / 443` | Edge Proxy (HTTP → HTTPS) | `0.0.0.0` (Tek public giriş) |
| `3000 - 3999` | Frontend / UI / Admin | `127.0.0.1` veya `expose` |
| `4000 - 4999` | Backend API / Worker HTTP | `127.0.0.1` veya `expose` |
| `5000 - 5999` | Veritabanı / Veri Servisleri | Sadece internal ağ (gerekirse `127.0.0.1:54321:5432`) |
| `6000 - 6999` | İç Araçlar / Diagnostics | `127.0.0.1` |
| `8000 - 8999` | Ops / Monitoring / Exporters | `127.0.0.1` |

---

## 4. Uygulamadan Beklenen Operasyonel Standartlar

AI uygulama kodunu yazarken şu 5 özelliği en baştan eklemelidir:

- **Health Endpoint:** Her HTTP servisi `GET /healthz` (liveness) ve gerekirse `GET /readyz` (DB/Redis bağımlılık kontrolü) sunar. `200` yalnız denetim başarılıysa dönmelidir.
- **Structured Logging (stdout/stderr):** Uygulama container içinde diske dosya logu biriktirmez; JSON veya yapılandırılmış düz metin olarak `stdout`/`stderr` yazar. Log rotasyonu Docker driver (`max-size: 10m`, `max-file: 3`) ile yapılır.
- **Graceful Shutdown:** Uygulama `SIGTERM` sinyalini yakalar, yeni istek almayı keser, açık istekleri ve DB bağlantılarını temizce kapatır.
- **Config & Secrets Ayrımı:** Konfigürasyon ortam değişkenleriyle (`.env` / env vars), hassas şifreler ise dosya mount (`/run/secrets/...`) veya sunucu tarafı secret yönetimiyle gelir. Kod içinde default prod şifresi bulunmaz.
- **Proxy Farkındalığı:** Uygulama reverse proxy arkasında çalıştığı için `ForwardedHeaders` (.NET) veya `trust proxy` (Node/Express) yapılandırmasını doğru ayarlar; client IP ve HTTPS şemasını bozmaz.

### Reçeteleri uygularken

- [Kabuksuz .NET imajında](../recipes/dotnet.md) sağlık denetimini uygulamanın `--healthcheck` seçeneğiyle çalıştırın. [React](../recipes/react.md) için istemci rotasını, eksik statik dosyayı ve API isteğini ayrı sınayın. Son ikisine SPA giriş sayfasını döndürmeyin.
- [Veritabanı kurulum hesabını](../file-templates/postgres.md) uygulamaya vermeyin. Çalışma zamanı rolünü sınırlayın. Parola dosyasının `0600` iznini ve servis kullanıcısının okuyabildiğini doğrulayın.
- [Redis](../file-templates/redis.md) için uygulama ve sağlık hesaplarını ayırın. Sağlık hesabına yalnız `PING` izni verin. Bellek sınırını belirleyin ve yalnız yeniden üretilebilen veriler için anahtar silmeye izin verin.

[İzleme](../how-to/monitoring-stack.md) için JSON sağlık yanıtı ile Prometheus metriklerini ayrı tutun. Toplama hedefini, test alarmının teslimini ve merkezi günlükteki işaret kaydını ayrı doğrulayın. [Kurtarma tatbikatında](../how-to/disaster-recovery-drill.md) bağımsız kopyayı boş ve yalıtılmış hedefe yükleyin. Son tutarlı kayıt ve ilk başarılı uygulama işlemiyle RPO ve RTO’yu değerlendirin.

---

## 5. Doğrulama Komutları (Hızlı Kontrol)

Dene içinde `shop` örneğini inceleyin. Gerçek sunucuda hem host dinleyicilerini hem Docker portlarını denetleyin.

```bash
# Public dinleyen portları kontrol et (sadece 80, 443 ve SSH olmalı)
sudo ss -lntup

# Firewall durumunu doğrula
sudo ufw status verbose

# Çalışan konteynerlerin port bind ve sağlık durumunu gör
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
```

Veritabanında yalnız `5432/tcp` görmeniz portun host üzerinde yayımlandığı anlamına gelmez. `->` ile gösterilen eşlemelere bakın.

```bash
docker compose port postgres 5432
curl -fsS https://shop.example.com/readyz
```

İlk sorguda yayımlanmış port bulunmaması, ikincisinde API'nin veritabanına ulaşması beklenir. Beklenmeyen eşlemede yayını durdurun, önceki Compose tanımını geri yükleyip kontrolleri yineleyin.
