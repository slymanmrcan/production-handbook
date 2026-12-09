# Nginx Recipe

Bu recipe, uygulamalarin onune konan edge proxy veya reverse proxy icin kullanilir. Hedef; TLS sonlandirma, header hardening, route kontrolu ve traffic shaping'i tek yerde toplamak.

## Ne Zaman Secilir

- React veya .NET gibi uygulamalarin onunde reverse proxy gerekiyorsa
- TLS termination Nginx'te yapilacaksa
- Path bazli routing, static asset serving veya rate limit gerekiyorsa

## Varsayimlar

- Uygulama upstream'i loopback veya private network ustunden erisilebilir
- Public servis portu sadece proxy tarafinda acilir
- Sertifikalar dis kaynakli veya otomatik yenilenen bir akisla saglanir

## Hardening Kararlari

- `server_tokens off`
- TLS sadece `TLSv1.2` ve `TLSv1.3`
- Request size ve timeout limitleri sinirli
- Security header'lar varsayilan
- Upstream'e dogrudan public erisim verilmez

## Baseline Konfigürasyon

```nginx
user nginx;
worker_processes auto;

error_log /var/log/nginx/error.log notice;
pid /var/run/nginx.pid;

events {
    worker_connections 1024;
}

http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    server_tokens off;

    client_max_body_size 8m;
    client_header_timeout 12;
    client_body_timeout 12;
    keepalive_timeout 15;
    send_timeout 10;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Content-Security-Policy "default-src 'self' https: data: blob: 'unsafe-inline'" always;

    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;

    limit_req_zone $binary_remote_addr zone=api_limit:10m rate=10r/s;

    include /etc/nginx/conf.d/*.conf;
}
```

## App Proxy Server

```nginx
server {
    listen 8443 ssl http2;
    server_name example.com;

    ssl_certificate /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;

    location / {
        limit_req zone=api_limit burst=20 nodelay;
        proxy_pass http://app:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

## Compose Baseline

```yaml
services:
  proxy:
    image: nginxinc/nginx-unprivileged:1.27-alpine
    read_only: true
    tmpfs:
      - /var/cache/nginx
      - /var/run
    volumes:
      - ./nginx.conf:/etc/nginx/nginx.conf:ro
      - ./conf.d:/etc/nginx/conf.d:ro
      - ./certs:/etc/nginx/certs:ro
    ports:
      - "80:8080"
      - "443:8443"
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:8080/ >/dev/null"]
      interval: 30s
      timeout: 5s
      retries: 3
```

## Katmanlı Rate Limit ve Bağlantı Sınırlama { #rate-limit }

Tek bir global `limit_req_zone` hem normal kullanıcıyı hem de brute-force saldırganını aynı kovaya koyar. Bunun yerine endpoint riskine göre ayrı zone'lar tanımlayın ve HTTP `503` yerine standart `429 Too Many Requests` dönün:

```nginx
# http {} bloğu içinde
limit_req_status 429;
limit_conn_status 429;

# Genel API / sayfa trafiği
limit_req_zone $binary_remote_addr zone=api_limit:10m rate=10r/s;

# Login / parola sıfırlama gibi hassas uçlar (sıkı limit)
limit_req_zone $binary_remote_addr zone=auth_limit:10m rate=5r/m;

# Tek IP'nin açabileceği eşzamanlı bağlantı sayısı (Slowloris koruması)
limit_conn_zone $binary_remote_addr zone=addr_conn:10m;
```

`server {}` bloğunda uygulama:

```nginx
location / {
    limit_req zone=api_limit burst=20 nodelay;
    limit_conn addr_conn 20;
    proxy_pass http://app:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Real-IP $remote_addr;
}

location ~ ^/(login|api/auth/) {
    limit_req zone=auth_limit burst=5 nodelay;
    limit_conn addr_conn 5;
    proxy_pass http://app:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Real-IP $remote_addr;
}
```

:::caution[CDN veya Üst Load Balancer Arkasındaysanız]
Önünüzde Cloudflare veya bir Load Balancer varsa `$binary_remote_addr` istemcinin değil proxy'nin IP'sini görür ve tüm kullanıcılar aynı limite takılır. Güvenilen proxy CIDR blokları için `set_real_ip_from <PROXY_CIDR>;` ve `real_ip_header X-Forwarded-For;` (Cloudflare için `CF-Connecting-IP`) tanımlayın.
:::

## WAF Katmanı (ModSecurity v3 / Coraza + OWASP CRS) { #waf }

Rate limit hacim tabanlı saldırıları yavaşlatır; ancak tek bir istekte gelen SQL injection, XSS, path traversal veya bilinen CVE payload'larını durdurmaz. Bunun için Nginx önüne veya içine **OWASP Core Rule Set (CRS)** çalıştıran bir WAF katmanı eklenir.

### Ne Zaman Kullanılır / Ne İşe Yaramaz

- **Kullanılır:** İnternete açık web uygulamaları, API gateway'ler ve CMS/panel önlerinde OWASP Top 10 imzalarını engellemek için.
- **Ne İşe Yaramaz:** Zayıf yetkilendirme (IDOR), hatalı iş mantığı veya sızmış kimlik bilgilerini engellemez; ayrıca yanlış yapılandırılırsa meşru JSON/form isteklerinde false-positive üretir.

### ModSecurity v3 vs Coraza Seçimi

| Motor | Mimari | Ne Zaman Seçilir |
| :---- | :----- | :--------------- |
| **OWASP ModSecurity v3 + CRS** | C++ `libmodsecurity` + Nginx modülü | Mevcut Nginx edge proxy stack'ine hazır Docker imajıyla en hızlı kurulum gerektiğinde |
| **OWASP Coraza WAF** | Go tabanlı, SecLang & OWASP CRS uyumlu | C/C++ bellek güvenliği riskinden kaçınmak veya Caddy / Traefik / Envoy gibi modern proxy'lerde WAF çalıştırmak istediğinizde |

### Güvenli Devreye Alma Akışı (`DetectionOnly` → `On`)

WAF'ı doğrudan engelleme (`On`) modunda açmayın; önce gerçek trafikte false-positive temizliği yapın:

1. **`MODSEC_RULE_ENGINE=DetectionOnly`** ve **`PARANOIA=1`** ile başlatın.
2. En az 3–7 gün WAF audit loglarını inceleyip meşru uygulama isteklerini (ör. zengin metin HTML veya özel header'lar) dar istisnalarla (`SecRuleUpdateTargetById` veya belirli path için `ctl:ruleRemoveById`) temizleyin.
3. Gürültü temizlendikten sonra **`MODSEC_RULE_ENGINE=On`** moduna geçin.

### Pinlenmiş ModSecurity + OWASP CRS Compose Örneği

Resmi OWASP imajını **pinlenmiş sürüm** (asla `:latest` değil), non-root kullanıcı, `cap_drop: [ALL]`, kaynak ve log limitleriyle kullanın:

```yaml
services:
  waf-proxy:
    image: owasp/modsecurity-crs:4.11.0-nginx-alpine
    restart: unless-stopped
    ports:
      - "80:8080"
      - "443:8443"
    environment:
      BACKEND: "http://app:8080"
      MODSEC_RULE_ENGINE: "DetectionOnly" # Doğrulama sonrası "On" yapın
      PARANOIA: "1"
      BLOCKING_PARANOIA: "1"
      ANOMALY_INBOUND: "5"
      ANOMALY_OUTBOUND: "4"
      MODSEC_AUDIT_LOG_FORMAT: "JSON"
      MODSEC_AUDIT_LOG: "/dev/stdout"
    volumes:
      - ./certs:/etc/nginx/certs:ro
      - ./waf/REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf:/etc/modsecurity.d/owasp-crs/rules/REQUEST-900-EXCLUSION-RULES-BEFORE-CRS.conf:ro
    networks:
      - edge
      - app_internal
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    deploy:
      resources:
        limits:
          cpus: "1.0"
          memory: 512M
    pids_limit: 128
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1"]
      interval: 30s
      timeout: 5s
      retries: 3

networks:
  edge:
    driver: bridge
  app_internal:
    driver: bridge
    internal: true
```

:::note[Coraza ile Aynı Kural Seti]
Coraza WAF, OWASP CRS v4 ile doğrudan uyumludur. Nginx yerine Caddy veya Traefik kullanıyorsanız [Traefik Proxy](traefik.md) önünde `coraza-waf` middleware/eklentisiyle aynı `DetectionOnly` → `On` akışını uygulayabilirsiniz.
:::

## Verification

Nginx veya WAF konfigürasyonunda değişiklik yaptıktan sonra servisi yeniden yüklemeden önce **mutlaka** `nginx -t` çalıştırın:

```bash
# 1. Konfigürasyon ve Compose doğrulaması (reload öncesi zorunlu)
docker compose exec proxy nginx -t
docker compose config --quiet

# 2. TLS ve güvenlik başlıkları kontrolü
curl -Ik https://example.com

# 3. Rate limit doğrulaması (hızlı ardışık istekte HTTP 429 görünmeli)
for i in $(seq 1 35); do
  curl -s -o /dev/null -w "%{http_code} " https://example.com/api/auth/login
done
echo

# 4. WAF testi (zararsız XSS imza testi)
# DetectionOnly modunda 200/404 döner + audit log düşer; On modunda 403 döner
curl -s -o /dev/null -w "WAF HTTP=%{http_code}\n" "https://example.com/?test=<script>alert(1)</script>"
docker compose logs --tail 20 waf-proxy | grep -i -E '941100|ModSecurity|anomaly'
```

Beklenen sonuç:

- `nginx -t` ve `docker compose config --quiet` sıfır hata ile geçer
- Security header'lar (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`) ve TLS 1.2/1.3 yanıtı görünür
- `/api/auth/login` burst testinde limit aşıldığında `429` yanıtları gelir
- WAF testinde `DetectionOnly` modunda audit log kaydı oluşur; `On` modunda istek `403` ile engellenir

## Handbook İlişkisi

- [DDoS / Rate Limit Runbook](../runbooks/ddos-rate-limit.md): Canlı trafik altında rate limit ve kötüye kullanım müdahalesi.
- [Docker Gateway Mimarisi](../security/docker-gateway.md): Yalnızca edge proxy'nin `80/443` dinlemesi ve upstream'lerin internal ağda kalması.
- [Docker Güvenliği (Hardening)](../security/docker.md): Proxy/WAF container'ının non-root, `cap_drop: [ALL]` ve kaynak limitleriyle sertleştirilmesi.
- [CrowdSec](../security/crowdsec.md): Tekrarlayan saldırgan IP'leri Nginx loglarından otomatik engelleme katmanı.
- [Prod-Ready Checklist](../checklists/prod-ready.md): Canlıya geçiş öncesi Rate Limit / Abuse Guard kontrolü.
