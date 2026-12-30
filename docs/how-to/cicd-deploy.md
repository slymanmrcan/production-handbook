# GitHub Actions ile kısıtlı VPS dağıtımı

Bu örnekte CI, yayımlanacak imajı hazırlar. Sunucuda yalnız belirlenmiş uygulamanın sürümü değiştirilebilir. Dağıtım hesabına Docker soketi veya genel yönetici yetkisi verilmez. Örnek tek sunucu ve geriye uyumlu şema içindir. Geri alınamayan veri değişikliklerini ayrı planlayın.

## Dene ile dağıtım sırasını inceleyin

Sanal depoda yalnızca bir hazırlık iş akışı var. Önce mevcut dosyayı yedekleyin.

```bash
cat .github/workflows/staging.yml
cp -n .github/workflows/staging.yml staging.before
git diff --cached --name-only
nano .github/workflows/staging.yml
```

`permissions: {}` ile `jobs:` arasına şu üst düzey bloğu ekleyin.

```yaml
concurrency:
  group: staging-deploy
  cancel-in-progress: false
```

```bash
actionlint .github/workflows/staging.yml
git add -- .github/workflows/staging.yml
git diff --cached --name-only
git show :.github/workflows/staging.yml | grep cancel-in-progress
```

Dene bu tek YAML dosyasını beklenen örnekle karşılaştırır. Gerçek `actionlint` politika seçiminizi doğrulamaz. Git indeksi son eklediğiniz sürümü saklar. Dosyayı geri yükledikten sonra indeksi tekrar okuyun.

```bash
cp staging.before .github/workflows/staging.yml
git show :.github/workflows/staging.yml | grep cancel-in-progress
git add -- .github/workflows/staging.yml
git diff --cached --name-only
```

İlk sorguda satır hâlâ görünür, son listede dosya kalmaz. Dene SSH anahtarı oluşturmaz, canlı sunucuya bağlanmaz ve dağıtım yapmaz. Devamındaki adımlar yalnız yetkili gerçek test ortamı içindir.

## Mimari Akış

```mermaid
flowchart LR
    A["Git push (main)"] --> B["GitHub Actions (ubuntu-24.04)\nGitleaks + Build + Trivy"]
    B --> C["Container Registry (GHCR)\nSürüm etiketi sha-<commit>"]
    C --> D["Restricted SSH (ed25519)\nForced Command + known_hosts"]
    D --> E["VPS: /usr/local/sbin/deploy-app.sh\nTag Validate + Pull + Compose Up"]
    E --> F{"Healthcheck\n(127.0.0.1)"}
    F -- "200 OK" --> G["Release Kaydet\n(.last-good-release)"]
    F -- "Hata / Timeout" --> H["Otomatik Rollback\nÖnceki Sağlam Tag"]
```

:::caution[Temel Güvenlik Kuralı]
Dağıtım hattına **asla** `root` SSH erişimi, sınırsız `NOPASSWD: ALL` sudo yetkisi veya serbest komut çalıştırabilen `docker` grubu üyeliği vermeyin. `deployer` kullanıcısı yalnızca root’a ait tek bir dağıtım betiğini çalıştırabilmelidir.
:::

---

## 1. VPS Tarafı: Kısıtlı `deployer` Kullanıcısı ve SSH Anahtarı

### 1.1. Ayrı dağıtım anahtarı oluşturun

Kişisel admin SSH anahtarınızı CI ortamında kullanmayın. Yalnızca bu deponun otomasyonu için parolasız bir `ed25519` anahtar çifti üretin.

```bash title="Yönetim bilgisayarı · Yeni ve boş bir anahtar yolu kullanın" frame="code"
ssh-keygen -t ed25519 -a 64 -N "" -C "gha-deploy-myapp" -f ~/.ssh/id_ed25519_gha_myapp
```

- Özel anahtarı yalnız korunan `production` ortamında `DEPLOY_SSH_KEY` olarak saklayın. Geçici çalışma kopyasını kurumunuzun anahtar yönetimi yöntemine göre kaldırın. Kişisel anahtar kullanmayın.
- **Public key (`id_ed25519_gha_myapp.pub`):** Sunucudaki `deployer` kullanıcısının `authorized_keys` dosyasına **forced command** kısıtlamasıyla yazılır.

### 1.2. Ayrı bir hizmet hesabı oluşturun

Bu blok Dene içinde de sanal hesap ve grup üyeliğini gösterir. Anahtar ve yetki dosyaları yalnız gerçek ortamda hazırlanır.

İnsan yönetici hesabını (örneğin `ops`) koruyun. Daha önce `deployer` adıyla bir yönetici oluşturulduysa o hesaba CI anahtarı eklemeyin. Ayrı bir servis hesabı seçip aşağıdaki tüm örneklerde aynı adı kullanın. `AllowUsers` tanımlıysa mevcut yönetici erişimini koruyarak yalnız onaylı servis hesabını ekleyin.

```bash
sudo useradd --system --create-home --home-dir /home/deployer --shell /bin/bash deployer
id -nG deployer
sudo install -d -m 700 -o deployer -g deployer /home/deployer/.ssh
```

### 1.3. `authorized_keys` Forced Command Kısıtlaması

`deployer` anahtarı sunucuya bağlandığında yalnızca `/usr/local/sbin/deploy-app.sh` çalışabilmeli. Etkileşimli kabuğu, port ve aracı yönlendirmeyi devre dışı bırakın.

Aşağıdaki satır `/home/deployer/.ssh/authorized_keys` dosyasının içeriğidir. Yer tutucuyu doğruladığınız açık anahtarla değiştirin. Anahtarı ancak kısıtlamalar ve betik denetlendikten sonra etkinleştirin. Mevcut anahtarları yanlışlıkla ezmeyin.

```text
restrict,command="sudo -n /usr/local/sbin/deploy-app.sh" ssh-ed25519 PUBLIC_KEY_PLACEHOLDER gha-deploy-myapp
```

Dosyayı `deployer:deployer` sahipliği ve `600` izniyle kurun. Bu hesapta başka anahtar veya bağımsız kabuk erişimi bırakmayın.

:::note[`SSH_ORIGINAL_COMMAND` Kullanımı]
`command="sudo -n /usr/local/sbin/deploy-app.sh"` tanımlandığında, istemcinin gönderdiği argüman (örneğin `sha-a1b2c3d`) doğrudan çalıştırılmaz. OpenSSH bunu `SSH_ORIGINAL_COMMAND` ortam değişkenine yazar. Betik bu değeri düzenli ifadeyle denetler ve güvenli değilse reddeder.
:::

### 1.4. SSHD ve Sudoers Kısıtlamaları

SSH daemon tarafında `deployer` için ek kural dosyası oluşturun ve yeniden yüklemeden önce mutlaka `sshd -t` ile test edin:

```text title="sshd_config · Genel ayarlardan sonra"
Match User deployer
    AuthenticationMethods publickey
    ForceCommand sudo -n /usr/local/sbin/deploy-app.sh
    DisableForwarding yes
    PermitUserRC no
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    AllowTcpForwarding no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTTY no
    PermitTunnel no
Match all
```

[`Match` ve `ForceCommand`](https://man.openbsd.org/sshd_config.5) kapsamını kontrol edin. Önceki dahil etme sırasının etkisini üretime geçmeden hem yönetici hem CI hesabı için sınayın. Konsolu açık tutun. `sudo sshd -t` ve aşağıdaki etkin ayar kontrolleri başarılı olunca `sudo sshd -t && sudo systemctl reload ssh` çalıştırın. İkinci bir yönetici bağlantısını doğrulayın.

`deployer` kullanıcısının yalnızca root’a ait dağıtım betiğini çalıştırabilmesi için `SSH_ORIGINAL_COMMAND` değişkenini koruyan bir `sudoers` kuralı tanımlayın.

Dosyayı `sudo visudo -f /etc/sudoers.d/deployer` ile düzenleyin. Sahibi `root:root`, izinleri `0440` olmalıdır.

```text title="/etc/sudoers.d/deployer"
Defaults:deployer env_keep += "SSH_ORIGINAL_COMMAND"
deployer ALL=(root) NOPASSWD: /usr/local/sbin/deploy-app.sh ""
```

```bash title="VPS · Etkin politika" frame="code"
sudo sshd -t
sudo sshd -T -C user=deployer,host=ci.internal,addr=10.0.0.8
sudo sshd -T -C user=ops,host=admin.internal,addr=203.0.113.10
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

## 2. Sürüm seçimi, sağlık denetimi ve geri dönüş

`/opt/myapp` ve üst dizinleri, Compose dosyası, ortam dosyaları ve betik root denetiminde olmalıdır. İmaj adını gerçek GHCR paketinizle eşleştirin. Konteyner içinde `wget` bulunduğunu ve uygulamanın `8080` portunu dinlediğini sınayın.

:::caution[Sürüm etiketi değişmezlik sağlamaz]
Etiket biçimi denetimi kimlik ve onay kanıtı değildir. Bu örnek için yalnız yetkili CI'ın yayımlayabildiği ve var olan etiketlerin üzerine yazılamadığı bir kayıt deposu gerekir. Bu güvence yoksa doğrudan etiketle dağıtımı durdurun. Onaylı sürümü [digest ile sabitleyin](https://docs.docker.com/reference/cli/docker/image/pull/). Tarama ve dağıtımda aynı imajı kullandığınızı doğrulayın.
:::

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
    cpus: "1.0"
    mem_limit: 512m
    pids_limit: 100
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
```

Betiği önce geçici bir yönetici dizininde inceleyin. `bash -n deploy-app.sh` ve `shellcheck deploy-app.sh` ile denetleyin. Güvenilir kopyayı `sudo install -o root -g root -m 0750 deploy-app.sh /usr/local/sbin/deploy-app.sh` ile kurun. İlk yayında geri dönüş kaydı yoktur. Bu durumu bakım planına dahil edin.

> **Güncelleme** — Eşzamanlı dağıtımlar kilitle ayrıldı. Başlatma hatası ve başarısız sağlık kontrolü aynı geri dönüş yoluna girer. Önceki sürüm kaydı da doğrulanır. Ham uygulama günlükleri CI çıktısına aktarılmaz.

```bash title="/usr/local/sbin/deploy-app.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

APP_DIR="/opt/myapp"
STATE_FILE="${APP_DIR}/.last-good-release"
SERVICE_NAME="app"
HEALTH_URL="http://127.0.0.1:8080/healthz"
NEW_TAG="${SSH_ORIGINAL_COMMAND:-}"
TAG_PATTERN='^(sha-[0-9a-f]{7,40}|v[0-9]+\.[0-9]+\.[0-9]+)$'

if (( $# != 0 )) || [[ ! "$NEW_TAG" =~ $TAG_PATTERN ]]; then
  echo "HATA: Geçersiz veya yasaklı imaj etiketi" >&2
  exit 1
fi

cd "$APP_DIR"
exec 9>"$APP_DIR/.deploy.lock"
flock -n 9 || { echo "Başka bir dağıtım sürüyor." >&2; exit 1; }

PREV_TAG=""
if [[ -f "$STATE_FILE" ]]; then
  PREV_TAG="$(cat "$STATE_FILE")"
  [[ "$PREV_TAG" =~ $TAG_PATTERN ]] || { echo "Sürüm kaydı geçersiz." >&2; exit 1; }
fi

wait_healthy() {
  local i id status code
  for ((i=0; i<18; i++)); do
    id="$(docker compose ps -q "$SERVICE_NAME")" || return 1
    if [[ -n "$id" ]] &&
       status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id")" &&
       [[ "$status" == healthy ]] &&
       code="$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' "$HEALTH_URL")" &&
       [[ "$code" == 200 ]]; then
      return 0
    fi
    sleep 5
  done
  return 1
}

export IMAGE_TAG="$NEW_TAG"
docker compose config --quiet
docker compose pull "$SERVICE_NAME"
if docker compose up -d --no-deps "$SERVICE_NAME" && wait_healthy; then
  temp="$(mktemp "$APP_DIR/.release.XXXXXXXX")"
  printf '%s\n' "$NEW_TAG" > "$temp"
  mv -f "$temp" "$STATE_FILE"
  echo "Sağlıklı sürüm kaydedildi."
  exit 0
fi

echo "Yeni sürüm doğrulanamadı." >&2
if [[ -n "$PREV_TAG" && "$PREV_TAG" != "$NEW_TAG" ]]; then
  export IMAGE_TAG="$PREV_TAG"
  if docker compose config --quiet &&
     docker compose up -d --no-deps "$SERVICE_NAME" &&
     wait_healthy; then
    echo "Önceki sürüm yeniden sağlıklı." >&2
  else
    echo "KRİTİK: Geri dönüş doğrulanamadı." >&2
  fi
else
  echo "KRİTİK: Farklı bir sağlam sürüm kaydı yok." >&2
fi
exit 1
```

`config` veya `pull` hatasında servis değişmeden iş durur. `up` kısmen uygulandıysa eski imajla yeniden oluşturma denenir. Eski imajı yerelde saklayın. Sağlıklı sürüm kaydı yazılamazsa yayını durdurun ve çalışan sürümü elle karşılaştırın. Betik veritabanını veya değişmiş Compose dosyasını geri almaz.

Özel (private) GHCR deposu kullanıyorsanız, sunucuda root için yalnızca `read:packages` yetkili bir Personal Access Token ile bir kez `docker login ghcr.io` yapın (`/root/.docker/config.json` izinleri `600` olmalıdır).

---

## 3. GitHub Actions Workflow (Tam Commit SHA Pinli)

:::caution[Supply Chain Kuralı]
Workflow dosyalarında `uses:` satırlarını **asla sürüm etiketiyle (`@v4`) değil, resmi release'ten doğrulanmış tam 40 karakterlik commit SHA ile** pinleyin. Runner olarak `ubuntu-latest` yerine sürümü sabit `ubuntu-24.04` kullanın.
:::

Önce [GitHub’ın güvenli kullanım kılavuzunu](https://docs.github.com/en/actions/reference/security/secure-use) inceleyin. Her `<TAM_COMMIT_SHA>` alanını ilgili projenin doğrulanmış sürüm commit’iyle değiştirin. Etiket sorgusunu resmî kaynakla karşılaştırın. Açıklamalı etikette etiket nesnesiyle işaret edilen commit’i ayırt edin.

```bash title="Yönetim bilgisayarı · Etiket doğrulama" frame="code"
git ls-remote --tags https://github.com/actions/checkout.git 'refs/tags/v4.2.2' 'refs/tags/v4.2.2^{}'
```

GitHub Actions değişkeni `GITLEAKS_LINUX_X64_SHA256` için [onaylı Gitleaks sürümünün](../security/secrets.md#gitleaks) Linux x64 arşiv özetini bağımsız doğrulayıp kaydedin. Sürüm ve özeti birlikte güncelleyin. [Checkout](https://github.com/actions/checkout) varsayılan olarak tek commit getirir. Tüm erişilebilir geçmiş için `fetch-depth: 0` kullanın. `git rev-parse --is-shallow-repository` çıktısı `false` olmalı. Sığ kopya, eksik araç veya tarama hatasında iş durmalı. Test PR’ında dağıtımın atlandığını doğrulayın.

### 3.1. Gerekli GitHub Secrets

Dağıtım bilgilerini korumalı `production` ortamına ekleyin. Ortam erişimini onaylı dal ve gerekli incelemelerle sınırlayın.

| Secret Adı | İçerik |
| :--- | :--- |
| `DEPLOY_HOST` | Sunucu IP veya DNS adı |
| `DEPLOY_PORT` | Hardened SSH portu (örn. `2222`) |
| `DEPLOY_SSH_KEY` | `deployer` için üretilen `ed25519` private key |
| `DEPLOY_HOST_KEY` | Sağlayıcı konsolundan bağımsız doğrulanmış, gerçek host ve portla eşleşen `known_hosts` satırı |

[`ssh-keyscan`](https://man.openbsd.org/ssh-keyscan.1) tek başına sunucu kimliğini doğrulamaz. Parmak izini güvenilir konsoldaki `sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` ile karşılaştırın. Varsayılan dışındaki portlar için `[host]:port` biçimini kullanın.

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

      - name: Set commit-based image tag
        id: vars
        run: echo "image_tag=sha-${GITHUB_SHA}" >> "$GITHUB_OUTPUT"

      - name: Log in to GHCR
        uses: docker/login-action@<TAM_COMMIT_SHA> # v3.x
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - name: Build and push versioned image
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
          ignore-unfixed: false
          severity: CRITICAL,HIGH

  deploy:
    needs: build-and-push
    runs-on: ubuntu-24.04
    environment: production
    permissions:
      contents: read
    steps:
      - name: Deploy versioned image over restricted SSH
        env:
          DEPLOY_HOST: ${{ secrets.DEPLOY_HOST }}
          DEPLOY_PORT: ${{ secrets.DEPLOY_PORT }}
          DEPLOY_SSH_KEY: ${{ secrets.DEPLOY_SSH_KEY }}
          DEPLOY_HOST_KEY: ${{ secrets.DEPLOY_HOST_KEY }}
          IMAGE_TAG: ${{ needs.build-and-push.outputs.image_tag }}
        run: |
          set -Eeuo pipefail
          umask 077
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

## Doğrulama

[GitHub Actions eşzamanlılık grubu](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) aynı production hedefini kullanan bütün ref’ler için ortak olmalı. `cancel-in-progress: false` ile çalışan yayını koruyun. Varsayılan kuyrukta yeni bir iş önceki bekleyen işi değiştirebilir. Her sürümün çalıştığını varsaymayın. İki pilot yayınla sıra ve sağlık kontrolünü doğrulayın.

Kurulumu canlıya almadan önce her güvenlik ve kurtarma sınırını tek tek doğrulayın:

1. Yönetim konsolunda `sudo sshd -t`, `sudo visudo -c` ve `sudo stat -c '%U:%G %a %n' /usr/local/sbin/deploy-app.sh /home/deployer/.ssh/authorized_keys` çalıştırın. Dizinin ve üst dizinlerinin erişim izinlerini `namei -l /usr/local/sbin/deploy-app.sh` ile inceleyin.
2. İzole hazırlık sunucusunda gerçek deneme anahtarı ve doğrulanmış host kaydıyla aşağıdaki üç denemeyi **ayrı ayrı** yapın. Son satır yalnız onaylanmış test imajının etiketini içeren `TEST_TAG` ile çalıştırılır. Başarılı çağrı test sunucusunu değiştirir.

```bash title="Yalnız hazırlık ortamı · Yönetim bilgisayarı" frame="code"
target=deployer@staging.example.com
opts=(-i "$HOME/.ssh/id_ed25519_gha_myapp" -p 2222 -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -o BatchMode=yes)
ssh "${opts[@]}" "$target" latest
ssh "${opts[@]}" "$target" id
ssh "${opts[@]}" "$target" "${TEST_TAG:?Onaylı test etiketi gerekli}"
```

3. Sunucuda yönetici hesabından etkin sürümü ve dinleme adresini karşılaştırın. SSH komutuna erişim reddi ile betiğin geçersiz etiketi reddetmesini ayırt edin.

```bash title="Hazırlık sunucusu · Yönetici oturumu" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
cd /opt/myapp
tag="$(sudo cat .last-good-release)"
sudo env IMAGE_TAG="$tag" docker compose ps
sudo ss -lntp | grep 8080
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
```

Beklenen sonuç:

- `sshd -t` ve `visudo -cf` hatasız geçer.
- `latest` veya keyfi shell komutu gönderildiğinde `deploy-app.sh` isteği `HATA: Geçersiz veya yasaklı imaj etiketi` diyerek reddeder ve `exit 1` döner.
- Geçerli `sha-...` etiketi ile servis güncellenir, `/healthz` `200 OK` verir ve `.last-good-release` güncellenir.
- Sağlık kontrolünü bozan bir test imajı gönderildiğinde script otomatik olarak `.last-good-release` içindeki önceki sürüme dönmeyi dener. Önceki sürümün sağlık kontrolünü doğrulayın. CI sonucu geri dönüş başarılı olsa da başarısız (`exit 1`) kalır.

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
