# Mimari genel bakış

Bir istek nereden geçiyor ve hangi bileşenlere hiç ulaşamamalı? Tek sunucudaki örnek mağazada yalnız giriş proxy’si web trafiğini kabul eder. Operatörler yönetim ağı veya izinli kaynaktan sertleştirilmiş SSH ile bağlanır.

## İstek yolu

```mermaid
flowchart LR
    Client[İstemci] -->|HTTPS 443| Proxy
    subgraph Host[Linux sunucusu]
        Proxy[Giriş proxy’si] -->|frontend| API[Uygulama]
        API -->|backend| DB[(PostgreSQL)]
        API -->|backend| Cache[(Önbellek)]
        Monitor[İzleme]
        Backup[Yedekleme]
    end
    Monitor -.-> Alert[Alarm kanalı]
    Backup -.-> Store[Haricî yedek deposu]
```

İstemci DNS üzerinden adresi bulur. Proxy TLS bağlantısını sonlandırır, istek sınırlarını uygular ve uygulamaya iletir. Uygulama kalıcı veriyi veritabanında tutar. Önbellek isteğe bağlıdır. İzleme ve yedekleme istek yolundan bağımsız çalışır.

## Ağ sınırlarını sınayın

**Dene** içinde `shop` projesinin üç servisi çalışıyor. [Compose ağlarında](https://docs.docker.com/compose/how-tos/networking/) servis adları ortak ağdaki diğer servislere çözümlenir. Önce ağ üyeliğini inceleyin. Adresler sanaldır.

```bash
docker compose ps
NET_FMT='{{.Name}} internal={{.Internal}}{{range .Containers}} {{.Name}}{{end}}'
docker network inspect -f "$NET_FMT" shop_frontend shop_backend
docker compose exec proxy getent hosts api
docker compose exec api getent hosts postgres
```

Proxy ve API `frontend` ağını, API ve PostgreSQL `backend` ağını paylaşmalı. API iki ağa da bağlıdır. Şimdi proxy’den doğrudan veritabanı adını sorgulayın.

```bash
docker compose exec proxy getent hosts postgres
echo $?
docker compose port postgres 5432
curl -fsS https://shop.example.com/readyz
```

İlk sorgunun eşleşme bulmaması ve PostgreSQL için host portu bulunmaması beklenir. API yine de veritabanına erişebilmelidir. Ad çözümleme hatası tek başına yalıtım kanıtı sayılmaz. Gerçek sunucuda ağ üyeliklerini, IPv4 ve IPv6 eşlemelerini ve [dış erişimi](../security/docker-gateway.md) birlikte inceleyin.

## Bağımlılık kesintisi

Yalnız **Dene** içinde uygulamayı durdurun. Proxy’nin ve veritabanının durumunu karşılaştırın.

```bash
docker compose stop api
docker compose ps -a
curl -fsS https://shop.example.com/readyz
docker compose start api
curl -fsS https://shop.example.com/readyz
```

Bu örnekte proxy, uygulamaya ulaşamadığında `502` döndürür. Son istekte `ready` ve `database` alanlarını doğrulayın. Gerçek yayında bağımlılıkların hazır olması zaman alabilir. Beklenmeyen bir port veya ağ varsa trafiği açmayın. Önceki Compose tanımını geri yükleyip [yeniden oluşturma adımlarını](../how-to/docker-compose.md) uygulayın.

## İşletim sorumlulukları

- Uygulama konteynerini yenilerken verinin hangi kalıcı birimde tutulduğunu doğrulayın.
- [İzleme](../how-to/monitoring.md) ile uçtan uca erişimi ve servis sağlığını ayrı izleyin. Alarmın sorumlu kişiye ulaştığını sınayın.
- Sunucu kaybı için haricî kopyayı [boş bir hedefe geri yükleyin](../how-to/disaster-recovery-drill.md). Kurtarma süresini ve en son okunabilen kaydı ölçün.
