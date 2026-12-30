# Güvenli CI/CD Deploy Hattı (GitHub Actions → VPS)

Bu rehber, **GitHub Actions** üzerinden derlenen container imajlarını sertleştirilmiş bir Ubuntu/Debian VPS sunucusuna güvenli, tekrarlanabilir ve otomatik geri alınabilir (rollback) şekilde dağıtmak için üretim standardını tanımlar.

Amaç, CI/CD hattına sunucuda `root` veya sınırsız `docker` yetkisi vermeden; **tam commit SHA ile pinlenmiş Action'lar**, **kısıtlı bir `deployer` SSH anahtarı**, **immutable image tag/digest** ve **healthcheck + otomatik rollback** ile sıfır-güven (least-privilege) deploy kurmaktır.

## Ne Zaman Kullanılır

- Tek veya az sayıda VPS üzerinde Docker Compose ile çalışan production servislerini otomatik dağıtırken
- Sunucuda manuel `git pull && docker compose up --build` pratiğinden çıkıp artifact tabanlı deploy'a geçerken
- CI runner'ının sunucu üzerindeki etki alanını (blast radius) tek bir deploy script'i ile sınırlamak isterken

## Mimari Akış

```mermaid
flowchart LR
    A["Git Push / Tag (main)"] --> B["GitHub Actions (ubuntu-24.04)\nGitleaks + Build + Trivy"]
    B --> C["Container Registry (GHCR)\nImmutable Tag: sha-<commit>"]
    C --> D["Restricted SSH (ed25519)\nForced Command + known_hosts"]
    D --> E["VPS: /usr/local/sbin/deploy-app.sh\nTag Validate + Pull + Compose Up"]
    E --> F{"Healthcheck\n(127.0.0.1)"}
    F -- "200 OK" --> G["Release Kaydet\n(.last-good-release)"]
    F -- "Hata / Timeout" --> H["Otomatik Rollback\nÖnceki Sağlam Tag"]
```

:::caution[Temel Güvenlik Kuralı]
CI/CD hattına **asla** `root` SSH erişimi, sınırsız `NOPASSWD: ALL` sudo yetkisi veya serbest komut çalıştırabilen `docker` grubu üyeliği vermeyin. `deployer` kullanıcısı yalnızca root sahipliğindeki tek bir deploy script'ini çalıştırabilmelidir.
:::

---

## 1. VPS Tarafı: Kısıtlı `deployer` Kullanıcısı ve SSH Anahtarı

### 1.1. Ayrı Deploy Anahtarı Üretme (Lokal Makine)

Kişisel admin SSH anahtarınızı CI'da kullanmayın. Yalnızca bu repo'nun deploy hattı için parolasız (otomasyon amaçlı) ayrı bir `ed25519` anahtar çifti üretin:

```bash
ssh-keygen -t ed25519 -a 64 -N "" -C "gha-deploy-myapp" -f ~/.ssh/id_ed25519_gha_myapp
```

- **Private key (`id_ed25519_gha_myapp`):** GitHub repository → **Settings → Secrets and variables → Actions** altına `DEPLOY_SSH_KEY` olarak eklenir, ardından lokalden silinir (`shred -u ~/.ssh/id_ed25519_gha_myapp`).
- **Public key (`id_ed25519_gha_myapp.pub`):** Sunucudaki `deployer` kullanıcısının `authorized_keys` dosyasına **forced command** kısıtlamasıyla yazılır.

### 1.2. `deployer` Kullanıcısını Oluşturma (VPS)

İnsan yönetici hesabını (örneğin `ops`) koruyun. Daha önce `deployer` adıyla bir yönetici oluşturulduysa o hesaba CI anahtarı eklemeyin. Ayrı bir servis hesabı seçip aşağıdaki tüm örneklerde aynı adı kullanın. `AllowUsers` tanımlıysa mevcut yönetici erişimini koruyarak yalnız onaylı servis hesabını ekleyin.

```bash
sudo useradd --system --create-home --home-dir /home/deployer --shell /bin/bash deployer
sudo install -d -m 700 -o deployer -g deployer /home/deployer/.ssh
```

### 1.3. `authorized_keys` Forced Command Kısıtlaması

`deployer` anahtarı sunucuya bağlandığında yalnızca `/usr/local/sbin/deploy-app.sh` tetiklenebilir; interaktif shell, port forwarding ve agent forwarding tamamen kapatılır:

```bash
cat <<'EOF' | sudo tee /home/deployer/.ssh/authorized_keys > /dev/null
command="sudo /usr/local/sbin/deploy-app.sh",restrict ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI... gha-deploy-myapp
EOF

sudo chown deployer:deployer /home/deployer/.ssh/authorized_keys
sudo chmod 600 /home/deployer/.ssh/authorized_keys
```

:::note[`SSH_ORIGINAL_COMMAND` Kullanımı]
`command="sudo /usr/local/sbin/deploy-app.sh"` tanımlandığında, istemcinin gönderdiği argüman (örneğin `sha-a1b2c3d`) doğrudan çalıştırılmaz; OpenSSH bunu `SSH_ORIGINAL_COMMAND` ortam değişkenine yazar. Script bu değişkeni sıkı regex ile doğrular ve güvenli değilse reddeder.
:::

### 1.4. SSHD ve Sudoers Kısıtlamaları

SSH daemon tarafında `deployer` için ek kural dosyası oluşturun ve yeniden yüklemeden önce mutlaka `sshd -t` ile test edin:

```bash
cat <<'EOF' | sudo tee /etc/ssh/sshd_config.d/99-deployer.conf > /dev/null
Match User deployer
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    AllowTcpForwarding no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTTY no
    PermitTunnel no
Match all
EOF

sudo sshd -t && sudo systemctl reload ssh
```

`deployer` kullanıcısının yalnızca root'a ait deploy script'ini çalıştırabilmesi için dar bir `sudoers` kuralı tanımlayın (`SSH_ORIGINAL_COMMAND` değişkenini koruyarak):

```bash
cat <<'EOF' | sudo tee /etc/sudoers.d/deployer > /dev/null
Defaults:deployer env_keep += "SSH_ORIGINAL_COMMAND"
deployer ALL=(root) NOPASSWD: /usr/local/sbin/deploy-app.sh ""
EOF

sudo chmod 440 /etc/sudoers.d/deployer
sudo visudo -cf /etc/sudoers.d/deployer
sudo visudo -c
id -nG deployer
sudo -l -U deployer
sudo sed -n 's/ ssh-ed25519 .*//p' /home/deployer/.ssh/authorized_keys
```

[Sudoers kuralının](https://man7.org/linux/man-pages/man5/sudoers.5.html) sonundaki `""` betiğe ek argüman verilmesini engeller. Yalnız bu yetki görünmeli. `sudo` veya `docker` üyeliği varsa yayını durdurun. Onaylı düzeltme sonrasında eski oturumları sonlandırıp yeni oturumun gruplarını doğrulayın. Betiği, üst dizinlerini, Compose tanımını ve sürüm kaydını deployer yazamamalı.

Yukarıdaki filtre bu tek ED25519 satırında boşluk içeren komutu korur. [`restrict`](https://man.openbsd.org/sshd.8) kullanıcı rc dosyasını, PTY ve yönlendirmeleri kapatır. Gerçek runner değerleriyle `sudo sshd -T -C user=deployer,host=ci.internal,addr=10.0.0.8` çıktısını kontrol edin. Kendi test anahtarı ve zararsız betik kopyasıyla geçerli etiket, geçersiz etiket ve ilave argüman durumlarını ayrı sınayın.

:::tip[Ağ Kısıtlaması (Opsiyonel Ek Katman)]
Sunucunuzda [WireGuard VPN](../security/wireguard.md) veya sabit IP'li self-hosted runner kullanıyorsanız, `authorized_keys` başına `from="<runner_ip_or_cidr>"` ekleyerek bu anahtarın yalnızca izinli kaynaktan kullanılmasını zorunlu kılabilirsiniz.
:::

---

## 2. VPS Tarafı: Immutable Tag, Healthcheck ve Otomatik Rollback Script'i

Uygulama dizini (`/opt/myapp`) içinde `compose.yaml` dosyanızın imajı değişken olarak aldığından emin olun (asla `:latest` değil):

```yaml
# /opt/myapp/compose.yaml
services:
  app:
    image: ghcr.io/org/myapp:${IMAGE_TAG:?IMAGE_TAG zorunludur}
    restart: unless-stopped
    user: "1001:1001"
    read_only: true
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    ports:
      - "127.0.0.1:8080:8080"
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:8080/healthz || exit 1"]
      interval: 10s
      timeout: 3s
      retries: 3
      start_period: 15s
    deploy:
      resources:
        limits:
          cpus: "1.0"
          memory: 512M
    pids_limit: 100
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
```

Şimdi `root:root` sahipliğinde, `0750` izinli, idempotent ve otomatik rollback destekli deploy script'ini oluşturun:

> **Güncelleme** — Geçersiz istemci girdisi günlüğe yazılmaz. Betik yalnız argümansız çağrıyı kabul eder.

```bash
cat <<'EOF' | sudo tee /usr/local/sbin/deploy-app.sh > /dev/null
#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="/opt/myapp"
SERVICE_NAME="app"
STATE_FILE="${APP_DIR}/.last-good-release"
HEALTH_URL="http://127.0.0.1:8080/healthz"
MAX_RETRIES=18
RETRY_INTERVAL=5

RAW_TAG="${SSH_ORIGINAL_COMMAND:-}"

# 1. Immutable tag doğrulama (yalnızca sha-<7..40 hex> veya vX.Y.Z kabul et, latest yasak)
if (( $# != 0 )) || [[ ! "$RAW_TAG" =~ ^(sha-[0-9a-f]{7,40}|v[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
  echo "HATA: Geçersiz veya yasaklı imaj etiketi" >&2
  exit 1
fi

NEW_TAG="$RAW_TAG"
PREV_TAG=""
if [[ -f "$STATE_FILE" ]]; then
  PREV_TAG="$(tr -d '[:space:]' < "$STATE_FILE")"
fi

cd "$APP_DIR"
export IMAGE_TAG="$NEW_TAG"
docker compose config --quiet

wait_healthy() {
  local i status
  for ((i = 1; i <= MAX_RETRIES; i++)); do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
      "$(docker compose ps -q "$SERVICE_NAME")" 2>/dev/null || echo "starting")"

    if [[ "$status" == "healthy" ]] && curl -fsS --max-time 3 "$HEALTH_URL" > /dev/null; then
      return 0
    fi
    sleep "$RETRY_INTERVAL"
  done
  return 1
}

echo "[DEPLOY] Hedef sürüm: ${NEW_TAG} (Önceki sağlam: ${PREV_TAG:-yok})"

# 2. Yeni imajı çek ve servisi güncelle
IMAGE_TAG="$NEW_TAG" docker compose pull "$SERVICE_NAME"
IMAGE_TAG="$NEW_TAG" docker compose up -d --no-deps "$SERVICE_NAME"

# 3. Sağlık kontrolü
if wait_healthy; then
  printf '%s\n' "$NEW_TAG" > "$STATE_FILE"
  chmod 600 "$STATE_FILE"
  echo "[OK] Deploy başarılı ve servis sağlıklı: ${NEW_TAG}"
  exit 0
fi

# 4. Otomatik Rollback
echo "[WARN] Healthcheck başarısız oldu (${NEW_TAG}). Son loglar:" >&2
docker compose logs --tail=40 "$SERVICE_NAME" >&2 || true

if [[ -n "$PREV_TAG" && "$PREV_TAG" != "$NEW_TAG" ]]; then
  echo "[ROLLBACK] Önceki sağlam sürüme dönülüyor: ${PREV_TAG}" >&2
  export IMAGE_TAG="$PREV_TAG"
  docker compose config --quiet
  docker compose up -d --no-deps "$SERVICE_NAME"
  if wait_healthy; then
    echo "[ROLLBACK OK] Servis ${PREV_TAG} sürümüyle tekrar sağlıklı." >&2
  else
    echo "[CRITICAL] Rollback sonrası da servis sağlıklı değil! Acil müdahale gerekli." >&2
  fi
else
  echo "[CRITICAL] Geri dönülecek önceki sağlam sürüm kaydı bulunamadı." >&2
fi

exit 1
EOF

sudo chown root:root /usr/local/sbin/deploy-app.sh
sudo chmod 750 /usr/local/sbin/deploy-app.sh
```

Özel (private) GHCR deposu kullanıyorsanız, sunucuda root için yalnızca `read:packages` yetkili bir Personal Access Token ile bir kez `docker login ghcr.io` yapın (`/root/.docker/config.json` izinleri `600` olmalıdır).

---

## 3. GitHub Actions Workflow (Tam Commit SHA Pinli)

:::caution[Supply Chain Kuralı]
Workflow dosyalarında `uses:` satırlarını **asla sürüm etiketiyle (`@v4`) değil, resmi release'ten doğrulanmış tam 40 karakterlik commit SHA ile** pinleyin. Runner olarak `ubuntu-latest` yerine sürümü sabit `ubuntu-24.04` kullanın.
:::

Resmi bir Action etiketinin tam commit SHA değerini şu komutla doğrulayabilirsiniz:

```bash
git ls-remote --tags https://github.com/actions/checkout.git v4.2.2
```

GitHub Actions değişkeni `GITLEAKS_LINUX_X64_SHA256` için [onaylı Gitleaks sürümünün](../security/secrets.md#gitleaks) Linux x64 arşiv özetini bağımsız doğrulayıp kaydedin. Sürüm ve özeti birlikte güncelleyin. [Checkout](https://github.com/actions/checkout) varsayılan olarak tek commit getirir. Tüm erişilebilir geçmiş için `fetch-depth: 0` kullanın. `git rev-parse --is-shallow-repository` çıktısı `false` olmalı. Sığ kopya, eksik araç veya tarama hatasında iş durmalı. Test PR’ında dağıtımın atlandığını doğrulayın.

### 3.1. Gerekli GitHub Secrets

Repository (veya `production` Environment) altında yalnızca şu secret'ları tanımlayın:

| Secret Adı | İçerik |
| :--- | :--- |
| `DEPLOY_HOST` | Sunucu IP veya DNS adı |
| `DEPLOY_PORT` | Hardened SSH portu (örn. `2222`) |
| `DEPLOY_SSH_KEY` | `deployer` için üretilen `ed25519` private key |
| `DEPLOY_HOST_KEY` | Sunucunun `ssh-keyscan -p <PORT> -t ed25519 <HOST>` çıktısı (MITM önleme) |

### 3.2. `.github/workflows/deploy.yml`

```yaml
name: Build, Scan and Deploy

on:
  push:
    branches: [main]

permissions:
  contents: read
  packages: write

concurrency:
  group: prod-deploy
  cancel-in-progress: false

jobs:
  build-and-push:
    runs-on: ubuntu-24.04
    outputs:
      image_tag: ${{ steps.vars.outputs.image_tag }}
    steps:
      - name: Checkout repository
        uses: actions/checkout@<TAM_COMMIT_SHA> # v4.x
        with:
          persist-credentials: false
          fetch-depth: 0

      - name: Scan repository history
        shell: bash
        env:
          GITLEAKS_SHA256: ${{ vars.GITLEAKS_LINUX_X64_SHA256 }}
        run: |
          set -Eeuo pipefail
          test "$(git rev-parse --is-shallow-repository)" = false
          [[ "$GITLEAKS_SHA256" =~ ^[0-9a-f]{64}$ ]]
          tools=$(mktemp -d "$RUNNER_TEMP/gitleaks.XXXXXXXX")
          curl -fsSL https://github.com/gitleaks/gitleaks/releases/download/v8.24.2/gitleaks_8.24.2_linux_x64.tar.gz -o "$tools/cli.tar.gz"
          printf '%s  %s\n' "$GITLEAKS_SHA256" "$tools/cli.tar.gz" | sha256sum -c -
          tar -xzf "$tools/cli.tar.gz" -C "$tools" gitleaks
          "$tools/gitleaks" git --redact --log-opts="--all"

      - name: Set immutable image tag
        id: vars
        run: echo "image_tag=sha-${GITHUB_SHA::12}" >> "$GITHUB_OUTPUT"

      - name: Log in to GHCR
        uses: docker/login-action@<TAM_COMMIT_SHA> # v3.x
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - name: Build and push immutable image
        uses: docker/build-push-action@<TAM_COMMIT_SHA> # v6.x
        with:
          context: .
          push: true
          tags: ghcr.io/${{ github.repository }}:${{ steps.vars.outputs.image_tag }}

      - name: Scan image with Trivy (CRITICAL/HIGH gate)
        uses: aquasecurity/trivy-action@<TAM_COMMIT_SHA> # 0.x
        with:
          image-ref: ghcr.io/${{ github.repository }}:${{ steps.vars.outputs.image_tag }}
          format: table
          exit-code: "1"
          ignore-unfixed: true
          severity: CRITICAL,HIGH

  deploy:
    needs: build-and-push
    runs-on: ubuntu-24.04
    environment: production
    permissions:
      contents: read
    steps:
      - name: Deploy immutable tag over restricted SSH
        env:
          DEPLOY_HOST: ${{ secrets.DEPLOY_HOST }}
          DEPLOY_PORT: ${{ secrets.DEPLOY_PORT }}
          DEPLOY_SSH_KEY: ${{ secrets.DEPLOY_SSH_KEY }}
          DEPLOY_HOST_KEY: ${{ secrets.DEPLOY_HOST_KEY }}
          IMAGE_TAG: ${{ needs.build-and-push.outputs.image_tag }}
        run: |
          set -Eeuo pipefail
          install -d -m 700 ~/.ssh
          printf '%s\n' "$DEPLOY_SSH_KEY" > ~/.ssh/deploy_key
          chmod 600 ~/.ssh/deploy_key
          printf '%s\n' "$DEPLOY_HOST_KEY" > ~/.ssh/known_hosts
          chmod 600 ~/.ssh/known_hosts

          ssh \
            -i ~/.ssh/deploy_key \
            -p "$DEPLOY_PORT" \
            -o StrictHostKeyChecking=yes \
            -o UserKnownHostsFile=~/.ssh/known_hosts \
            -o IdentitiesOnly=yes \
            -o BatchMode=yes \
            -o ConnectTimeout=15 \
            "deployer@${DEPLOY_HOST}" \
            "$IMAGE_TAG"
```

:::tip[Neden `cancel-in-progress: false`?]
Deploy aşamasında yarıda kesilen bir `docker compose up` veya rollback akışı yarım kalmış durum (partial state) yaratabilir. Deploy job'larında `concurrency.cancel-in-progress` mutlaka `false` tutulmalıdır.
:::

---

## Verification

[GitHub Actions eşzamanlılık grubu](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) aynı production hedefini kullanan bütün ref’ler için ortak olmalı. `cancel-in-progress: false` ile çalışan yayını koruyun. Varsayılan kuyrukta yeni bir iş önceki bekleyen işi değiştirebilir. Her sürümün çalıştığını varsaymayın. İki pilot yayınla sıra ve sağlık kontrolünü doğrulayın.

Kurulumu canlıya almadan önce her güvenlik ve kurtarma sınırını tek tek doğrulayın:

```bash
# 1. VPS üzerinde SSHD ve sudoers sözdizimi hatasız mı?
sudo sshd -t && echo "OK: sshd config valid"
sudo visudo -cf /etc/sudoers.d/deployer

# 2. Script sahipliği ve izinleri doğru mu? (root:root ve 750)
stat -c '%U:%G %a %n' /usr/local/sbin/deploy-app.sh /home/deployer/.ssh/authorized_keys

# 3 ve 4 yalnızca izole staging ortamında, test anahtarıyla çalıştırılır.
# 3. Yasaklı komut / latest tag reddediliyor mu? (Başarısız olmalı: exit != 0)
ssh -i ~/.ssh/id_ed25519_gha_myapp -p 2222 \
  -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes \
  deployer@staging.example.com "latest"

ssh -i ~/.ssh/id_ed25519_gha_myapp -p 2222 \
  -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes \
  deployer@staging.example.com "id"

# 4. Geçerli immutable tag ile deploy ve healthcheck kontrolü
ssh -i ~/.ssh/id_ed25519_gha_myapp -p 2222 \
  -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes \
  deployer@staging.example.com "sha-a1b2c3d4e5f6"

# 5. Sunucuda servis durumu, dinlenen adres (127.0.0.1) ve kayıtlı sağlam sürüm
cd /opt/myapp
IMAGE_TAG="$(sudo cat .last-good-release)" docker compose ps
ss -tulpn | grep 8080
sudo cat /opt/myapp/.last-good-release
curl -fsS http://127.0.0.1:8080/healthz
```

Beklenen sonuç:

- `sshd -t` ve `visudo -cf` hatasız geçer.
- `latest` veya keyfi shell komutu gönderildiğinde `deploy-app.sh` isteği `HATA: Geçersiz veya yasaklı imaj etiketi` diyerek reddeder ve `exit 1` döner.
- Geçerli `sha-...` etiketi ile servis güncellenir, `/healthz` `200 OK` verir ve `.last-good-release` güncellenir.
- Sağlık kontrolünü bozan bir test imajı gönderildiğinde script otomatik olarak `.last-good-release` içindeki önceki sürüme döner ve pipeline'ı başarısız (`exit 1`) işaretler.

---

## Handbook İlişkisi

- [SSH Hardening](../security/ssh.md): Sunucu genelindeki OpenSSH sertleştirme tabanı.
- [Docker Gateway Mimarisi](../security/docker-gateway.md): Uygulamanın neden yalnızca `127.0.0.1` üzerinde dinlediği ve UFW bypass koruması.
- [Secret Yönetimi ve Gitleaks](../security/secrets.md): Commit öncesi secret taraması ve CI secret hijyeni.
- [Trivy (Image Taraması)](../security/trivy.md): Deploy öncesi CVE kapısı.
- [SonarQube ile kod analizi](sonarqube.md) yayın adayının Quality Gate sonucunu doğrular.
- [Renovate ile bağımlılık güncellemeleri](renovate.md) sürüm değişikliklerini inceleme ve CI sürecine taşır.
- [Deploy Geri Alma Runbook](../runbooks/deploy-rollback.md): Otomatik rollback yetmediğinde veya DB migration kaynaklı sorunlarda manuel müdahale prosedürü.
- [Docker Compose Rehberi](docker-compose.md): Compose v2 yaşam döngüsü ve üretim komutları.
