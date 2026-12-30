# React uygulamasını Nginx ile sunun

Bu örnekte Vite, `dist/` altında bir SPA üretir. Tarayıcının doğrudan açtığı `/orders/42` istemciye ait bir rotadır. Eksik bir JavaScript dosyasına HTML döndürmek ise dağıtım hatasını gizler.

## İki isteği karşılaştırın

Dene'de yerel Nginx `127.0.0.1:8080` üzerinde bir `index.html` sunuyor. İlk durumda istemci rotası da eksik dosya da 404 verir. Durum kodunu yazdırmak için `curl` komutunda `-f` kullanmıyoruz.

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/orders/42
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/assets/missing.js
sudo cp -n /etc/nginx/snippets/spa.conf /etc/nginx/spa.before
sudo nano /etc/nginx/snippets/spa.conf
```

`server` içinde okunan sanal kesitin tamamını değiştirin.

```nginx
location /assets/ {
  try_files $uri =404;
}
location / {
  try_files $uri $uri/ /index.html;
}
```

```bash
sudo nginx -t
sudo systemctl reload nginx
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/orders/42
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/assets/missing.js
```

İlk kod 200 olmalı, ikincisi 404 kalmalı. Dene yalnız bu iki yapılandırmayı karşılaştırır. Gerçek [`try_files`](https://nginx.org/en/docs/http/ngx_http_core_module.html#try_files) davranışı dosya ağacına bağlıdır.

```bash
sudo cp /etc/nginx/spa.before /etc/nginx/snippets/spa.conf
sudo nginx -t && sudo systemctl reload nginx
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/orders/42
```

## Statik sunucu için default.conf

Aşağıdaki dosya ayrı bir konteynerde çalışır. `/api/` isteklerini edge katmanında API'ye yönlendirin. `/assets/` altında yalnız içerik özetiyle adlandırılan dosyalar varsa uzun önbellek süresi kullanın. Sabit adlı dosyaları bu dizinin dışında tutun. [`add_header`](https://nginx.org/en/docs/http/ngx_http_headers_module.html#add_header) alt blokta tanımlandığında üst bloktaki başlıkların devralınmasına güvenmeyin.

```nginx
server {
    listen 8080;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;
    server_tokens off;
    add_header X-Content-Type-Options nosniff always;

    location = /index.html {
        try_files $uri =404;
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options nosniff always;
    }
    location /assets/ {
        try_files $uri =404;
        add_header Cache-Control "public, max-age=31536000, immutable";
        add_header X-Content-Type-Options nosniff always;
    }
    location = /api { return 404; }
    location /api/ { return 404; }
    location / { try_files $uri $uri/ /index.html; }
}
```

## Derleme ve çalıştırma

[Node LTS](https://nodejs.org/en/about/previous-releases) ve [root olmayan Nginx](https://github.com/nginx/docker-nginx-unprivileged) kullanın. Kilit dosyası gerekir. `.dockerignore` ile `node_modules`, `dist`, `.git`, `.env*` ve `secrets` dizinini dışarıda bırakın. [`VITE_*` değerleri](https://vite.dev/guide/env-and-mode.html) tarayıcıya gider.

```dockerfile
FROM node:24.24.0-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && test -s dist/index.html

FROM nginxinc/nginx-unprivileged:1.30.6-alpine AS runtime
COPY default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/ /usr/share/nginx/html/
USER 101:101
EXPOSE 8080
HEALTHCHECK CMD ["wget", "-qO", "/dev/null", "http://127.0.0.1:8080/index.html"]
```

```yaml
services:
  frontend:
    build: .
    user: "101:101"
    restart: unless-stopped
    expose: ["8080"]
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    cpus: 0.5
    mem_limit: 128m
    pids_limit: 64
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    healthcheck:
      test: ["CMD", "wget", "-qO", "/dev/null", "http://127.0.0.1:8080/index.html"]
```

```bash title="Gerçek Vite projesinde" frame="code"
set -Eeuo pipefail
docker compose config --quiet
docker compose build frontend
docker compose run --rm --no-deps frontend nginx -t
docker compose up -d --wait frontend
docker compose exec -T frontend wget -S -O /dev/null http://127.0.0.1:8080/orders/42
```

Proxy aynı ağda `frontend:8080` hedefine gitmeli. Tarayıcıda eski sekme açıkken yeni sürümü deneyin. Önceki derlemenin dosyalarını geçiş süresince erişilebilir tutun. Hata varsa HTML ve ilgili dosyaları aynı sürüme döndürüp iki isteği tekrarlayın.
