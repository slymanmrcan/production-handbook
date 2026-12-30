# Docker Güvenliği (Container Hardening) 🐳

Senin yaşadığın senaryo tam olarak buydu:
`RCE Açığı → Root Container → Tam Sistem Erişimi → Cryptominer/DDoS → 💀`

İşte bu zinciri kırmak için **kapsamlı** Docker güvenlik rehberi.

## Hardening Sırası

Container güvenliğini dağınık uygulamayın. En yüksek etki sırası genelde şöyledir:

1. Non-root kullanıcı
2. Read-only filesystem + dar `tmpfs`
3. Capability düşürme + `no-new-privileges`
4. Port ve network izolasyonu
5. Resource limitleri
6. Secret'ların env yerine file/secrets ile taşınması
7. Runtime doğrulama (`docker inspect`, `ss`, `docker exec whoami`)

Bu sırayı bozarsanız örneğin `read_only` açıp container'ı root bırakabilir veya portları localhost'a alıp `docker.sock` mount ederek bütün kazancı geri verebilirsiniz.

## 1. ASLA Root Olarak Çalıştırma (En Kritik!)

Varsayılan olarak Docker konteynerleri `root` yetkisiyle çalışır. Konteynerden kaçan biri host makinede de `root` olur!

### Çözüm 1: Dockerfile'da USER Tanımla (En İyisi)

```dockerfile
# ✅ DOĞRU Dockerfile
FROM node:18-alpine

# Sistem kullanıcısı oluştur (UID: 1001)
RUN addgroup -g 1001 appgroup && \
    adduser -u 1001 -G appgroup -D appuser

WORKDIR /app
COPY --chown=appuser:appgroup . .

# Root'tan çık
USER appuser

EXPOSE 3000
CMD ["node", "server.js"]
```

### Çözüm 2: Docker Compose'da Zorla

```yaml
services:
  app:
    image: my-app
    user: "1001:1001" # UID:GID
```

---

## 2. Read-Only Filesystem (Dosya Yazmayı Kapat) 📁

Saldırgan içeri girse bile dosya yazamasın, malware indiremesin.

```yaml
services:
  app:
    image: my-app
    read_only: true
    tmpfs:
      - /tmp:size=100M,mode=1777
      - /var/run:size=50M
    volumes:
      - ./data:/app/data:rw # Sadece gerekli yere yazma izni
```

---

## 3. Resource Limitleri (Miner Koruması) ⚡

CPU %100'e dayamasın, RAM tüketmesin.

```yaml
services:
  app:
    image: my-app
    deploy:
      resources:
        limits:
          cpus: "0.5" # Max yarım işlemci
          memory: 512M # Max 512MB RAM
        reservations:
          cpus: "0.25"
          memory: 256M
    pids_limit: 100 # Fork bomb koruması
    mem_swappiness: 0 # Swap yasak
```

---

## 4. Network İzolasyonu 🌐

Konteynerler dışarıya kafasına göre çıkamasın.

```yaml
services:
  backend:
    image: my-api
    networks:
      - internal-net # Sadece bu ağdaki veritabanına erişebilir

networks:
  internal-net:
    driver: bridge
    internal: true # Dış dünyaya (İnternete) erişim YOK!
```

> **Not:** `network_mode: host` kullanmak yasaktır!

---

## 5. Capabilities & Privileges 🔐

Docker'ın "ben her şeyi yaparım" yetkilerini tırpanlayın.

```yaml
services:
  app:
    cap_drop:
      - ALL # Önce her şeyi kapat
    cap_add:
      - NET_BIND_SERVICE # Sadece port açabilsin
    security_opt:
      - no-new-privileges:true # Privilege escalation (yetki yükseltme) engelle
```

### Tehlikeli Alanlar ⛔

- `--privileged`: **ASLA kullanma!** Host makinenin tüm cihazlarına erişim verir.
- `/var/run/docker.sock`: **Mount etme!** Konteynerin diğer konteynerleri silmesine/yaratmasına izin verir.

---

## 6. Secrets Yönetimi (Şifre Saklama) 🔑

Environment değişkenleri (`-e PASSWORD=123`) `docker inspect` ile görülebilir. Docker Secrets kullanın.

```yaml
services:
  db:
    image: postgres
    environment:
      POSTGRES_PASSWORD_FILE: /run/secrets/db_password
    secrets:
      - db_password

secrets:
  db_password:
    file: ./secrets/db_password.txt
```

---

## 7. Komple Güvenli `docker-compose.yml` Örneği 🏆

Bunu kopyala ve projelerinde şablon olarak kullan:

```yaml
services:
  app:
    image: my-app:stable

    # 1. Non-root user
    user: "1001:1001"

    # 2. Read-only filesystem
    read_only: true
    tmpfs:
      - /tmp:size=100M,mode=1777

    # 3. Resource limits
    deploy:
      resources:
        limits:
          cpus: "0.5"
          memory: 512M
    pids_limit: 100

    # 4. Capabilities
    cap_drop:
      - ALL
    cap_add:
      - NET_BIND_SERVICE
    security_opt:
      - no-new-privileges:true

    # 5. Network isolation
    networks:
      - frontend

    # 6. Secrets
    secrets:
      - api_key

    # 7. Logging limiti (Diski doldurmasın)
    logging:
      driver: "json-file"
      options:
        max-size: "10m"
        max-file: "3"

    # 8. Health check (uygulamanın yanıt verdiğini ölçer)
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:3000/health"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 40s

networks:
  frontend:
    driver: bridge

secrets:
  api_key:
    file: ./secrets/api_key.txt
```

### Compose Hardening Checklist

Docker Compose healthcheck başarısız olduğunda container `unhealthy` olur. Restart policy container ana süreci çıktığında devreye girer. [Docker restart policy belgeleri](https://docs.docker.com/engine/containers/start-containers-automatically/)

Bu örneği prod'a taşımadan önce en az şunları doğrula:

- `docker inspect <container> --format '{{.Config.User}}'` boş olmamalı
- `docker inspect <container> --format '{{.HostConfig.ReadonlyRootfs}}'` `true` dönmeli
- `docker inspect <container> --format '{{json .HostConfig.CapDrop}}'` içinde `ALL` görünmeli
- `docker inspect <container> --format '{{json .HostConfig.SecurityOpt}}'` içinde `no-new-privileges` görünmeli
- public açılması gerekmeyen servisler için `ports:` yerine `expose:` veya internal network kullanılmalı
- image etiketi immutable olmalı; kör `latest` kullanma

---

## 8. Güvenlik Kontrol Scripti

Mevcut konteynerlerin ne kadar güvenli? Bu script ile tara:

**Dosya:** `docker_security_check.sh`

```bash
#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
PATH='/usr/sbin:/usr/bin:/sbin:/bin'

log() {
  printf '[docker-audit] %s\n' "$*"
}

warn() {
  printf '[docker-audit] WARN: %s\n' "$*" >&2
}

mapfile -t containers < <(docker ps -q)

if [ "${#containers[@]}" -eq 0 ]; then
  log "Çalışan container yok."
  exit 0
fi

log "Root olarak çalışan container'lar"
for c in "${containers[@]}"; do
  name="$(docker inspect --format '{{.Name}}' "$c" | sed 's#^/##')"
  user="$(docker inspect --format '{{if .Config.User}}{{.Config.User}}{{else}}root{{end}}' "$c")"
  if [ "$user" = "root" ] || [ "$user" = "0" ] || [ "$user" = "0:0" ]; then
    warn "${name}: root user"
  else
    log "${name}: user=${user}"
  fi
done

log "Privileged container kontrolü"
for c in "${containers[@]}"; do
  name="$(docker inspect --format '{{.Name}}' "$c" | sed 's#^/##')"
  privileged="$(docker inspect --format '{{.HostConfig.Privileged}}' "$c")"
  [ "$privileged" = "true" ] && warn "${name}: privileged=true"
done

log "Docker socket mount kontrolü"
for c in "${containers[@]}"; do
  name="$(docker inspect --format '{{.Name}}' "$c" | sed 's#^/##')"
  mounts="$(docker inspect --format '{{range .Mounts}}{{println .Source "->" .Destination}}{{end}}' "$c")"
  printf '%s\n' "$mounts" | grep -q '/var/run/docker.sock' && warn "${name}: docker.sock mounted"
done

log "Limit ve host network kontrolü"
for c in "${containers[@]}"; do
  name="$(docker inspect --format '{{.Name}}' "$c" | sed 's#^/##')"
  memory="$(docker inspect --format '{{.HostConfig.Memory}}' "$c")"
  pids="$(docker inspect --format '{{.HostConfig.PidsLimit}}' "$c")"
  network_mode="$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$c")"

  [ "$memory" = "0" ] && warn "${name}: memory limit yok"
  [ "$pids" = "0" ] && warn "${name}: pids limit yok"
  [ "$network_mode" = "host" ] && warn "${name}: host network kullanıyor"
done

log "Kontrol tamamlandı"
```

### Scripti Çalıştırma

**Dene** içinde yukarıdaki betiği sanal editöre yapıştırıp kaydedin. Çalıştırma izni verdikten sonra `report-worker: user=1001:1001` satırını arayın. Terminal yalnız bu örneğin kontrollerini simüle eder. Bash kodu çalıştırmaz.

```bash
# Scripti kaydet ve çalıştırılabilir yap
sudo nano /usr/local/bin/docker_security_check.sh
# (Yukarıdaki içeriği yapıştır)

sudo chmod +x /usr/local/bin/docker_security_check.sh

# Çalıştır
docker_security_check.sh
```

## Verification Matrix

### Tarayıcıda çalışan konteyneri denetle

**Dene** ile açılan sanal sunucuda `worker` servisi `report-worker` adında çalışıyor. Bu alıştırmada PID sınırını 200’den 100’e düşürecek ve 9105 portunu yalnızca host üzerindeki bir izleme aracı için açacağız. Komutları sırayla yazın. Bu sayfadaki tüm bloklar aynı oturumu kullanır.

Önce konteyner kimliğini ve etkin ayarları kaydedin. `BEFORE_FMT` ve `AFTER_FMT` birer çıktı şablonudur. Her `inspect` çağrısı o andaki değerleri okur.

```bash
BEFORE_FMT='{{.HostConfig.Privileged}} {{.HostConfig.NetworkMode}} {{json .HostConfig.SecurityOpt}} {{.HostConfig.PidsLimit}}'
AFTER_FMT='{{.HostConfig.Privileged}} {{json .HostConfig.CapDrop}} {{.HostConfig.PidsLimit}} {{json .HostConfig.PortBindings}}'
docker compose ps -q worker
docker inspect -f "$BEFORE_FMT" report-worker
docker port report-worker 9105
```

İlk `inspect` sorgusunda `false worker_default ["no-new-privileges:true"] 200` görünmeli. Bu aşamada `docker port` komutunun `No public port` hatası vermesi beklenir. `expose` tek başına host üzerinde port yayımlamaz.

```bash
nano compose.yaml
```

Dosyadaki `pids_limit: 200` ve `expose: ["9105"]` satırlarını aşağıdaki iki satırla değiştirin. Girintiyi ve diğer ayarları koruyup **Kaydet ve çık** düğmesine basın.

```yaml
    pids_limit: 100
    ports: ["127.0.0.1:9105:9105"]
```

```bash
docker compose config -q
docker inspect -f "$AFTER_FMT" report-worker
```

Denetim başarılıysa çıktı vermez. Çalışan konteyner hâlâ `false ["ALL"] 200 {}` döndürür. [`docker compose restart`](https://docs.docker.com/reference/cli/docker/compose/restart/) da eski ayarları korur. Değişen servisi [`docker compose up`](https://docs.docker.com/reference/cli/docker/compose/up/) ile yeniden oluşturun.

```bash
docker compose config -q && docker compose up -d worker
docker compose ps -q worker
docker inspect -f "$AFTER_FMT" report-worker
docker port report-worker 9105
```

Konteyner kimliği değişmeli, PID sınırı `100` olmalı ve son komut yalnızca `127.0.0.1:9105` döndürmeli. Aynı dosyayla `up -d` komutunu tekrarladığınızda kimlik korunur. Simülasyonda yalnızca PID sınırı ve 9105 portunun eşlemesi düzenlenebilir. Gerçek bir dağıtımda [port erişimini](https://docs.docker.com/engine/network/port-publishing/) ayrı bir makineden de doğrulayın.

### Süreç ve kaynak sınırlarını doğrula

```bash
docker inspect -f '{{.Config.User}} {{.HostConfig.NetworkMode}} {{.HostConfig.Privileged}} {{json .HostConfig.CapDrop}} {{json .HostConfig.SecurityOpt}}' report-worker
docker inspect -f '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.PidsLimit}} {{json .HostConfig.LogConfig}}' report-worker
docker exec report-worker grep -E '^(Uid|NoNewPrivs|Seccomp):' /proc/1/status
```

Örnekte kullanıcı `1001:1001`, ağ `worker_default`, `Privileged` değeri `false` ve `CapDrop` listesi `["ALL"]` olmalı. [PID 1 durumunda](https://man7.org/linux/man-pages/man5/proc_pid_status.5.html) UID değerleri `1001`, `NoNewPrivs` değeri `1` ve `Seccomp` değeri `2` (filtre modu) olmalı. [Varsayılan profili](https://docs.docker.com/engine/security/seccomp/) ve daemon ayarını ayrıca kontrol edin. `seccomp=unconfined` görünmemeli. Günlük sınırları `10m` × `3` olmalı.

Ham `docker inspect` çıktısında ortam değişkenleri bulunabilir. Sadece üç sınırı göstermek için `nano limits.jq` ile şu filtreyi kaydedin.

```text
.[0].HostConfig | [.NanoCpus, .Memory, .PidsLimit] | @tsv
```

```bash
nano limits.jq
docker inspect report-worker | jq -r -f limits.jq
```

0,5 CPU, 512 MiB ve 100 PID için sırasıyla `500000000`, `536870912` ve `100` bekleyin. Uyuşmazlıkta yayını bekletin. Konteyner kimliğini ve Compose ayarlarını tekrar kontrol edin.

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| Non-root gerçekten uygulanmış mı | `docker inspect <container> --format '{{.Config.User}}'` | Boş veya `root` olmamalı |
| Read-only rootfs aktif mi | `docker inspect <container> --format '{{.HostConfig.ReadonlyRootfs}}'` | `true` dönmeli |
| Capability set dar mı | `docker inspect <container> --format '{{json .HostConfig.CapDrop}}'` | `ALL` görünmeli |
| Docker socket mount edilmiş mi | `docker inspect <container> --format '{{range .Mounts}}{{println .Source "->" .Destination}}{{end}}'` | `docker.sock` görünmemeli |
| Limitler uygulanmış mı | `docker inspect <container> --format '{{.HostConfig.Memory}} {{.HostConfig.PidsLimit}}'` | Sıfır olmayan limitler görünmeli |
| Host network kaçak mı | `docker inspect <container> --format '{{.HostConfig.NetworkMode}}'` | `host` olmamalı |

---

## 9. Image Güvenliği 🖼️

Container'ların temeli olan image'lar güvenli değilse, üstüne ne yaparsanız yapın boştur.

### Güvenilir Image Kullan

```bash
# Dene bu iki örneği reddeder. Yayıncıyı doğrulayın ve sürümü sabitleyin.
docker pull randomuser/nginx-super
docker pull bitnami/nginx

# Resmî imajın sabit bir sürümü (eğitim örneği)
docker pull nginx:1.28.0-alpine
```

Gerçek kurulumda etiketsiz [pull](https://docs.docker.com/reference/cli/docker/image/pull/) komutları varsayılan etiketi kullanır. Üretimde onaylı güncel sürümü ve digest’i doğrulayın.

### Minimal Base Image (Alpine Tercih Et)

```dockerfile
# ❌ Büyük image = Daha fazla güvenlik açığı, daha yavaş
FROM node:18          # ~900MB, yüzlerce gereksiz paket

# ✅ Minimal image = Küçük attack surface, hızlı
FROM node:18-alpine   # ~100MB, sadece gerekli paketler
```

### Image Tarama (Trivy)

Image'ı production'a almadan önce mutlaka tarayın. Kurulum (resmi APT deposu), CI entegrasyonu ve periyodik tarama için: [Trivy rehberi](trivy.md).

**Dene** içinde Trivy hazırdır. Bulgular eğitim verisidir. Son taramadan hemen sonra `echo $?` ile iki örnek bulgunun CI adımını `1` koduyla durdurduğunu doğrulayın.

```bash
# Image tara
trivy image nginx:1.27-alpine
trivy image my-app:1.4.2

# CI/CD'de: HIGH/CRITICAL varsa build'i durdur
trivy image --exit-code 1 --severity HIGH,CRITICAL --ignore-unfixed my-app:1.4.2
```

---

## 10. Docker Daemon Hardening 🔧

Docker servisini (Daemon) güvenli hale getirmek için `/etc/docker/daemon.json` dosyasını yapılandırın.

**Dosya:** `/etc/docker/daemon.json`

```json
{
  "icc": false,
  "userns-remap": "default",
  "no-new-privileges": true,
  "live-restore": true,
  "userland-proxy": false,
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  }
}
```

**Dene** içinde yukarıdaki JSON'u sanal dosyaya kaydedin. Önce [daemon ayarlarını doğrulayın](https://docs.docker.com/reference/cli/dockerd/). Yeniden başlatma öncesinde aşağıdaki kullanıcı eşleme uyarısını okuyun.

```bash
sudo nano /etc/docker/daemon.json
sudo dockerd --validate --config-file=/etc/docker/daemon.json
```

| Ayar                | Açıklama                                                                    |
| :------------------ | :-------------------------------------------------------------------------- |
| `icc: false`        | Container'lar arası varsayılan iletişimi kapat (Herkes herkesle konuşamaz). |
| `userns-remap`      | Container root ≠ Host root (İzolasyon).                                     |
| `no-new-privileges` | Privilege escalation engelle.                                               |
| `live-restore`      | Docker restart olunca container'lar ölmesin.                                |
| `log-driver`        | Logların diski doldurmasını engelle (Log Rotation).                         |

---

## 11. İleri İzolasyon: Rootless Docker, User Namespaces ve Seccomp { #rootless-userns-seccomp }

Container içindeki non-root `USER`, `read_only` ve `cap_drop: [ALL]` kurallarına ek olarak çekirdek (kernel) ve daemon katmanında üç savunma hattı daha bulunur.

| Katman | Ne Sağlar? | Ne Zaman Seçilir? |
| :----- | :--------- | :---------------- |
| **`userns-remap`** | Container içi UID `0` host'ta yetkisiz yüksek UID'ye (`100000+`) eşlenir | Mevcut sistem Docker daemon'ı korunarak breakout etkisini azaltmak için ([Docker Bench](docker-bench.md) `2.8`) |
| **Rootless Docker** | `dockerd` daemon'ının kendisi de root olmadan normal kullanıcıyla çalışır | Çok kiracılı veya daemon seviyesinde root yetkisi istenmeyen host'larda |
| **Seccomp** | Container'ın çağırabileceği Linux syscall listesini daraltır | Her container'da varsayılan olarak açık kalmalı ([Docker Bench](docker-bench.md) `5.21`) |

### User Namespace Remapping (`userns-remap`)

`/etc/docker/daemon.json` içine `"userns-remap": "default"` eklendiğinde Docker `dockremap` kullanıcısını oluşturur ve container UID'lerini `/etc/subuid` ile `/etc/subgid` aralıklarına haritalar.

:::caution[Mevcut volume ve imajlar]
[Kullanıcı eşlemesi](https://docs.docker.com/engine/security/userns-remap/) etkinleşince Docker ayrı bir alt dizin kullanır. Önceki imajlar ve konteynerler otomatik taşınmaz. Bu ayarı ilk kurulumda etkinleştirin ve bind mount izinlerini eşlenen UID'ye göre düzenleyin.
:::

```bash
# 1. daemon.json sözdizimini kontrol et (restart öncesi zorunlu)
sudo jq . /etc/docker/daemon.json > /dev/null

# 2. Yalnız doğrulama başarılıysa yeniden başlat
sudo dockerd --validate --config-file=/etc/docker/daemon.json && sudo systemctl restart docker

# 3. Haritalanan UID/GID aralıklarını doğrula
grep dockremap /etc/subuid /etc/subgid
```

**Dene** içinde `docker compose up -d worker` ile servisi yeni dizinde oluşturun. Doğrulama bölümünde `<container>` ve `<process_name>` için `report-worker` kullanılır. Konteynerdeki `1001` UID'si, `100000` ile başlayan örnek aralıkta host üzerinde `101001` olarak görünür.

### Rootless Docker (`curl | sh` Olmadan)

`dockerd` servisini tamamen root yetkisi olmadan çalıştırmak için gerekli paketleri resmi APT deposundan kurun (`curl | sh` kullanmayın):

```bash
sudo apt-get update
sudo apt-get install -y uidmap dbus-user-session slirp4netns docker-ce-rootless-extras
```

:::tip[Tarayıcıda rootless Docker]
Yalnızca **Dene** içinde `sudo systemctl stop docker` yazarak sistem servisini durdurun. Örnek `ops` hesabının alt UID ve GID aralıkları hazırdır. Gerçek sunucuda [rootless kurulum önkoşullarını](https://docs.docker.com/engine/security/rootless/) ve çalışan servislerin geçiş planını inceleyin.
:::

Ardından rootless kurulumu **normal (non-root) kullanıcıyla** çalıştırın ve oturum kapansa bile servisin ayakta kalması için `linger` açın:

```bash
# Normal kullanıcı (örn. deployer) ile çalıştırın
dockerd-rootless-setuptool.sh install
systemctl --user enable --now docker
sudo loginctl enable-linger "$USER"
```

İstemcinin rootless socket'i kullanması için `~/.bashrc` içine ekleyin:

```bash
export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"
```

**Dene** içinde `echo $DOCKER_HOST` ile `unix:///run/user/1000/docker.sock` yolunu, `loginctl show-user "$USER" -p Linger` ile `Linger=yes` değerini doğrulayın. `docker ps -a` ilk başta boş olmalı. Kullanıcı servisi kendi depolama alanını kullanır. `docker compose up -d worker` ile örnek servisi oluşturup aşağıdaki güvenlik seçeneklerinde `name=rootless` arayın.

:::note[Rootless Kısıtları]
Rootless modda `<1024` portları (`80/443`) doğrudan bağlanamaz; edge proxy için `net.ipv4.ip_unprivileged_port_start=80` sysctl ayarı veya `CAP_NET_BIND_SERVICE` gerekir. Ayrıca cgroup v2 (`systemd`) aktif olmalıdır.
:::

### Seccomp Profili (Syscall Kısıtlama)

Docker'ın varsayılan seccomp profili ~44 tehlikeli sistem çağrısını (`reboot`, `mount`, `kexec_load`, `ptrace`, `bpf` vb.) otomatik engeller.

- `security_opt: ["seccomp=unconfined"]` **asla kullanmayın** (profili tamamen devre dışı bırakır).
- Yüksek riskli servislerde yalnızca gereken syscall'lara izin veren özel bir profil bağlayabilirsiniz:

```yaml
services:
  app:
    image: my-app:1.4.2
    security_opt:
      - no-new-privileges:true
      - seccomp=/etc/docker/seccomp/app-profile.json
```

### Doğrulama (Verification)

```bash
# 1. Daemon güvenlik seçeneklerinde seccomp ve userns/rootless görünüyor mu?
docker info --format '{{.SecurityOptions}}'

# 2. Çalışan container'da seccomp=unconfined kapatılmamış mı?
docker inspect <container> --format '{{json .HostConfig.SecurityOpt}}'

# 3. Host bakış açısından container süreci root (UID 0) olarak çalışmıyor mu?
ps -eo user,uid,pid,comm | grep -E '<process_name>|dockerd'
```

Beklenen sonuç:

- `docker info --format '{{.SecurityOptions}}'` çıktısında `name=seccomp,profile=builtin` (ve aktifse `name=userns` veya `name=rootless`) görünür
- Hiçbir container'da `seccomp=unconfined` yoktur
- `ps` çıktısında uygulama süreci host UID `0` yerine non-root veya remapped UID (`100000+`) altında görünür

### İlgili Rehberler

- [Docker Bench Security](docker-bench.md): `2.8` (`userns-remap`) ve `5.21` (`seccomp`) CIS kontrolleri.
- [Falco (Container Runtime)](falco.md): Seccomp'tan geçen şüpheli syscall davranışlarının gerçek zamanlı tespiti.
- [Docker Gateway Mimarisi](docker-gateway.md): Ağ ve port izolasyon kuralları.

---

## Özet: Saldırı vs Önlem 🛡️

| Saldırı Tipi           | Önlem                                      |
| :--------------------- | :----------------------------------------- |
| **Container Breakout** | Non-root User, Read-only FS, No-Privileges |
| **Crypto Mining**      | Resource Limits (CPU/RAM)                  |
| **DDoS / Scanning**    | Internal Network (İzolasyon)               |
| **Data Theft**         | Docker Secrets                             |
