# Docker Kurulumu ve Konfigürasyonu

Sunucularımızda uygulamaları izole etmek ve kolay yönetmek için **Docker** ve **Docker Compose** kullanıyoruz.

## 1. Kurulum (Resmi Yöntem - Production Grade) 🏭

Prodüksiyon ortamları için en güvenli ve güncel yöntem, Docker'ın kendi `apt` deposunu kullanmaktır.

### 1.1. Kritik Güvenlik Uyarısı (Firewall) 🛡️

:::caution[Port yayınını UFW ile sınırlamaya güvenmeyin]
Docker’ın yönlendirdiği trafik [UFW kurallarından önce işlenebilir](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw). İç servisleri özel Docker ağında tutun. Host erişimi gerekiyorsa Docker Engine 28.0.0 veya üstünde yalnızca `127.0.0.1` adresine bağlayın. [Docker Gateway rehberi](../security/docker-gateway.md)
:::

### 1.2. Eski Sürümleri Temizle 🧹

Sistemde kurulu (Ubuntu ile gelen) eski veya çakışan paketler varsa temizleyelim:

```bash
sudo apt remove docker.io docker-compose docker-compose-v2 docker-doc podman-docker containerd runc
# "Package not found" derse sorun yok, devam edin.
```

### 1.3. Docker Deposunu (Repository) Ekleme

1.  Gerekli sertifika araçlarını kurun:

    ```bash
    sudo apt update
    sudo apt install -y ca-certificates curl
    ```

2.  Docker'ın resmi GPG anahtarını indirin ve güvenli klasöre kaydedin:

    ```bash
    sudo install -m 0755 -d /etc/apt/keyrings
    sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    sudo chmod a+r /etc/apt/keyrings/docker.asc
    ```

3.  Depoyu kaynak listenize (`sources.list`) ekleyin:

    ```bash
    echo \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
      $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
      sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
    ```

4.  Paket listesini güncelleyin:
    ```bash
    sudo apt update
    ```

### 1.4. Docker Engine Kurulumu 📦

Artık en güncel sürümü kurabiliriz:

```bash
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

> [!NOTE]
> Eski `docker-compose` (Python tabanlı) yerine artık `docker-compose-plugin` (Go tabanlı, `docker compose` komutu) kullanıyoruz.

### 1.5. Doğrulama (Test) 🧪

Her şeyin doğru kurulduğunu basit bir imaj çalıştırarak görelim:

```bash
sudo docker version
sudo docker compose version
sudo docker info --format '{{.DockerRootDir}}'
```

Hem istemci hem sunucu sürümü görünmeli. Aşağıdaki örnekleri Docker erişimine yetkili yönetici hesabından çalıştırın.

### 1.6. Docker erişimi

[Docker grubuna üyelik](https://docs.docker.com/engine/install/linux-postinstall/#manage-docker-as-a-non-root-user) standart kurulumda root düzeyinde yetki verir. Uygulama ve CI hesaplarına bu üyeliği vermeyin. Mevcut üyeleri `getent group docker` ile denetleyin.

## 2. Docker Storage (Kritik)

Varsayılan olarak Docker, tüm imajları ve volume'leri `/var/lib/docker` altında tutar. Bu klasör "Boot Volume" üzerindedir. Eğer bu disk dolarsa sunucu çöker. Eğer sunucu bozulursa verileriniz gider.

Bu yüzden Docker verilerini harici **Block Volume**'e taşımalıyız.

> [!IMPORTANT]
> Önce [Oracle Block Volume](../cloud/oracle/storage.md) rehberindeki adımları tamamlayıp diski `/mnt/blockvolume` altına mount ettiğinizden emin olun.

### Data Root Değiştirme Adımları

1.  **Klasörü Hazırla:**

    ```bash
    # Harici diskte docker için bir klasör aç
    sudo mkdir -p /mnt/blockvolume/docker-data
    ```

2.  **Konfigürasyon Dosyasını Düzenle:**
    `/etc/docker/daemon.json` dosyasını oluşturun veya düzenleyin:

    ```bash
    sudo nano /etc/docker/daemon.json
    ```

    İçeriği şu şekilde olmalıdır:

    ```json
    {
      "data-root": "/mnt/blockvolume/docker-data",
      "log-driver": "json-file",
      "log-opts": {
        "max-size": "10m",
        "max-file": "3"
      }
    }
    ```

    _(Not: Log ayarlarını da ekledik ki loglar diski doldurmasın)_

3.  **Docker'ı Yeniden Başlat:**

    ```bash
    sudo systemctl daemon-reload
    sudo systemctl restart docker
    ```

4.  **Doğrulama:**
    ```bash
    docker info | grep "Docker Root Dir"
    ```
    Çıktıda `/mnt/blockvolume/docker-data` görüyorsanız işlem başarılıdır! 🎉

### Daemon ayarlarını bakım öncesinde sınayın

Mevcut `daemon.json` dosyasını yedekleyin. `log-opts` değerlerini metin olarak yazın. Başlatma bayraklarıyla çakışma için `systemctl cat docker` çıktısını inceleyin.

```bash
sudo jq -se 'length == 1 and (.[0] | type == "object")' /etc/docker/daemon.json > /dev/null &&
  sudo dockerd --validate --config-file=/etc/docker/daemon.json
```

Boş dosya, ikinci JSON belgesi veya geçersiz Docker ayarı varsa son çalışan dosyaya dönün. [Doğrulama](https://docs.docker.com/reference/cli/dockerd/#validate) geçince planlı bakımda uygulayın. `live-restore` tüm değişikliklerde kesintisiz çalışma garantisi vermez.

```bash
systemctl is-active docker
docker info | grep -E 'Logging Driver|Live Restore Enabled'
docker inspect -f '{{json .HostConfig.LogConfig}}' orders-api-1
```

Varsayılanlar [yeni oluşturulan konteynerler](https://docs.docker.com/engine/logging/configure/) için geçerlidir. Servis özel ayarlarını ve yeni konteynerde `json-file`, `max-size=10m`, `max-file=3` değerlerini doğrulayın.

## 3. Temel Komutlar

```bash
# Arkaplanda çalıştır
docker compose up -d

# Logları izle
docker compose logs -f

# Disk kullanımını incele. Silme kararı öncesinde geri dönüş imajlarını belirle.
docker system df -v
```

## 4. Docker Compose Mantığı (Neden Kullanıyoruz?)

API ve DB servislerinin aynı kullanıcı tanımlı ağa üye olduğunu `docker inspect -f '{{json .NetworkSettings.Networks}}' orders-api | jq -r 'keys[]'` ile denetleyin. Aynı kontrolü `orders-db` için de yapın. API’nin mevcut ağını koruyup özel ağı Compose tanımına ekleyin. Onaylı yenileme sonrasında `docker exec orders-api getent hosts orders-db` ve kısıtlı uygulama sorgusunu doğrulayın. DB için host portu açmayın.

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
