# Docker kurulumu ve veri dizinleri

Bu akış temiz bir Ubuntu sunucusu içindir. **Dene** oturumu Ubuntu 24.04, Docker Engine 28 ve Compose v2 örneğini kullanır. Sürüm numaraları sanal makineye aittir. Gerçek sistemde [Ubuntu](https://docs.docker.com/engine/install/ubuntu/) veya [Debian](https://docs.docker.com/engine/install/debian/) için dağıtımınıza uygun depoyu ve desteklenen sürümü seçin.

## 1. Kurulum

:::caution[Port yayınını UFW ile sınırlamaya güvenmeyin]
Docker’ın yönlendirdiği trafik [UFW kurallarından önce işlenebilir](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw). İç servisleri özel Docker ağında tutun. Host erişimi gerekiyorsa Docker Engine 28.0.0 veya üstünde yalnızca `127.0.0.1` adresine bağlayın. [Docker Gateway rehberi](../security/docker-gateway.md)
:::

### Çakışmaları araştırın

Mevcut Docker veya containerd kurulumunda doğrudan kaldırma yapmayın. `dpkg-query -W docker.io docker-compose-v2 podman-docker containerd runc` ile paketleri kontrol edin. Kurulu olmayanlar için sorgu hata verebilir. Başka iş yükleri, çalışan bir Kubernetes düğümü veya saklanacak veri varsa geçiş planını ve geri yüklemeyi doğrulamadan ilerlemeyin. Yalnız doğruladığınız çakışmaları dağıtımın kurulum belgesine göre giderin.

### Ubuntu deposunu ekleyin

Sertifika araçlarıyla birlikte, ileride JSON denetiminde kullanacağınız `jq` paketini kurun.

```bash
sudo apt update
sudo apt install -y ca-certificates curl jq
```

Docker’ın resmî GPG anahtarını indirip anahtar dizinine kaydedin.

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
```

Dene, tek satırlık `.list` biçimini kullanır. Gerçekte resmî kılavuzun `.sources` dosyasını kullanıyorsanız aynı depoyu tekrar eklemeyin. Anahtarın kaynağını doğrulayın.

```bash
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
```

Paket listesini güncelleyin.

```bash
sudo apt update
```

### Docker Engine ve Compose eklentisi

İmza veya depo hatası varsa kuruluma geçmeyin. Bu komut depodaki aday sürümü kurar. Mevcut sunucuda değişiklik planını önce test ortamında sınayın.

```bash
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

### Kurulumu doğrulayın

```bash
sudo docker version
sudo docker compose version
sudo docker info --format '{{.DockerRootDir}}'
```

Hem istemci hem sunucu sürümü görünmeli. Aşağıdaki örnekleri Docker erişimine yetkili yönetici hesabından çalıştırın.

### Docker erişimi

[Docker grubuna üyelik](https://docs.docker.com/engine/install/linux-postinstall/#manage-docker-as-a-non-root-user) standart kurulumda root düzeyinde yetki verir. Uygulama ve CI hesaplarına bu üyeliği vermeyin. Mevcut üyeleri `getent group docker` ile denetleyin.

## 2. Docker verileri nerede?

[Docker veri dizini belgesine](https://docs.docker.com/engine/daemon/) göre yeni Engine 29 ve üzeri kurulumlarda varsayılan containerd imaj deposu imajları ve konteyner anlık görüntülerini `/var/lib/containerd` altında tutar. `data-root` bu verileri taşımaz. Klasik depolama sürücülerinde yerleşim farklıdır. Bind mount kaynaklarını, named volume verilerini ve varsa haricî sürücüleri envantere ekleyin.

- Sunucuda `docker info` ile depolama sürücüsünü, `findmnt -T /var/lib/docker` ve varsa `findmnt -T /var/lib/containerd` ile gerçek dosya sistemlerini doğrulayın.
- Haricî disk kullanıyorsanız [bağlama noktasını](storage-lvm.md) doğrulayın. Dizin bulunması diskin bağlandığını göstermez. Makine açıldığında servislerin doğru diski beklediğini sınayın.
- `data-root` değiştirmek eski dizini kopyalamaz. Mevcut sistemde yazma trafiğini durdurma, tutarlı yedek, tüm veri depolarının taşınması ve geri dönüş için bakım planı gerekir. Eski veriyi silmeyin. Dene dosya taşımaz.

## 3. Günlük sınırlarını güvenle uygulayın

Dene içinde örnek `orders` projesini başlatın. Aşağıdaki ilk sorguda mevcut konteynerin günlük ayarlarını kaydedin. Gerçekte yetkili yönetici hesabı ve projenin kendi servis adını kullanın.

```bash
docker compose config --quiet
docker compose up -d
docker inspect -f '{{json .HostConfig.LogConfig}}' orders-api-1
systemctl cat docker
sudo nano /etc/docker/daemon.json
```

Gerçekte mevcut dosyayı önce yedekleyin ve diğer anahtarları koruyun. Dene örneğinde yalnız şu nesneyi kaydedin. Sayısal seçeneklerin de tırnak içinde olduğuna dikkat edin.

```json
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
```

```bash
sudo jq -se 'length == 1 and (.[0] | type == "object")' /etc/docker/daemon.json > /dev/null &&
  sudo dockerd --validate --config-file=/etc/docker/daemon.json
```

[Doğrulama](https://docs.docker.com/reference/cli/dockerd/#validate) başarısızsa çalışan servise dokunmayın. Başlangıç bayraklarıyla çakışmayı ayrıca inceleyin. Yalnız planlı bakımda devam edin. `systemctl daemon-reload` systemd birim dosyaları içindir. `daemon.json` değişikliğini tek başına uygulamaz.

```bash
sudo systemctl restart docker
systemctl is-active docker
docker info | grep -E 'Logging Driver|Live Restore Enabled'
docker inspect -f '{{json .HostConfig.LogConfig}}' orders-api-1
docker compose up -d --force-recreate
docker inspect -f '{{json .HostConfig.LogConfig}}' orders-api-1
docker compose ps
docker compose logs --tail=100
docker system df -v
```

`docker system df -v` için Dene yalnız sanal nesne sayılarını ve konteyner durumlarını özetler. Gerçek disk boyutunu ve geri kazanılabilir alanı sunucuda ölçün.

[Varsayılan günlük ayarları](https://docs.docker.com/engine/logging/configure/) yalnız yeni oluşturulan konteynerlere geçer. İkinci sorguda `max-size` ve `max-file` görünmeli. Servise özgü değerler varsayılanı geçersiz kılabilir. Yeniden oluşturma kesintiye neden olabilir. Önce bağlı verileri ve geri dönüş imajlarını doğrulayın.

**Geri dönüş** için eski JSON dosyasını geri yükleyin. Dosya ilk kez bu alıştırmada oluşturulduysa örnekteki önceki ayar boş JSON nesnesidir (`{}`). Aynı denetimlerden sonra bakım sırasında Docker’ı ve etkilenen konteynerleri yenileyin. Etkin seçenekleri, birimleri ve sağlık yanıtını tekrar kontrol edin.

## 4. Docker Compose ile devam edin

Compose dosyası imaj, ağ, depolama ve sağlık denetimini tekrar kullanılabilir biçimde tanımlar. Değişiklikten önce `docker compose config --quiet` çalıştırın.

### Dockerfile ve Compose

Dockerfile imajın nasıl üretildiğini tanımlar. Compose hazır imajı `image` ile seçebilir veya `build` ile projenin Dockerfile dosyasını kullanabilir. Aşağıda yalnızca bu seçim ve ağ üyelikleri gösteriliyor. Tam çalışma ayarlarını [Compose şablonunda](../file-templates/docker-compose.md) inceleyin.

```yaml
services:
  web:
    image: nginxinc/nginx-unprivileged:1.28-alpine
    expose: ["8080"]
    networks: [frontend]
  api:
    build:
      context: ./api
      dockerfile: Dockerfile
    expose: ["5000"]
    networks: [frontend]
networks:
  frontend: {}
```

İki servise de aynı ağdaki proxy servis adıyla ulaşabilir. `expose` portu belgeler. Erişim sınırını ağ üyeliği belirler. `docker compose ps` çıktısında web ve API için host port yönlendirmesi bulunmamalı.
