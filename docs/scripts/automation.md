# GitHub Actions ile onaylı bir sürümü dağıtın

**Güncelleme** — Dağıtım adımı eksik bağlantı bilgisini ve aralık dışı SSH portunu reddeder.

Bu akış, CI tarafından derlenip taranmış bir imajı onaydan sonra sunucuya dağıtır. Dağıtım sırasında kaynak ağacı veya anahtar dosyaları sunucuya kopyalanmaz.

## 1. Dağıtım sınırı

[Güvenli CI/CD hattındaki](../how-to/cicd-deploy.md) `build-and-push` işini, kısıtlı `deployer` hesabını ve root sahipliğinde `deploy-app.sh` betiğini hazırlayın. Sunucunun Compose dizinine, betiğe ve sürüm kaydına `deployer` yazamamalı. Registry’de sürüm etiketlerinin üzerine yazılmasını engelleyin.

## 2. Hazırlık

GitHub'da `production` ortamını koruyun. Yalnızca korumalı `main` dalından dağıtıma izin verin ve onaylayıcıları belirleyin. Aşağıdaki değerleri ortam sırlarına ekleyin.

| Ad | İçerik |
| --- | --- |
| `DEPLOY_HOST` | Sunucunun doğrulanmış DNS adı |
| `DEPLOY_PORT` | SSH yönetim portu |
| `DEPLOY_SSH_KEY` | Yalnızca bu dağıtıma ayrılmış özel anahtar |
| `DEPLOY_HOST_KEY` | Güvenilir yönetim kanalından doğrulanmış tam `known_hosts` satırı. Özel portta adres biçimi `[host]:port` olur. |

Kişisel SSH anahtarını kullanmayın. Anahtarı terminale veya iş günlüklerine yazdırmayın. [GitHub’ın önerdiği gibi](https://docs.github.com/en/actions/reference/security/secure-use) tüm `uses:` referanslarını kaynağını doğruladığınız tam commit SHA değerine sabitleyin.

## 3. Dağıtım işi

Aşağıdaki `deploy` işini mevcut workflow'un `jobs` bölümüne ekleyin. `build-and-push` işi `image_tag` çıktısını `sha-` ve commit'in ilk 12 karakteri biçiminde sağlamalı. İmaj taraması başarısız olduğunda bu iş çalışmamalı.

```yaml
jobs:
  deploy:
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    needs: build-and-push
    environment: production
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    permissions: {}
    concurrency:
      group: production-deploy
      cancel-in-progress: false
    steps:
      - name: Onaylı sürümü dağıt
        shell: bash
        env:
          DEPLOY_HOST: ${{ secrets.DEPLOY_HOST }}
          DEPLOY_PORT: ${{ secrets.DEPLOY_PORT }}
          DEPLOY_SSH_KEY: ${{ secrets.DEPLOY_SSH_KEY }}
          DEPLOY_HOST_KEY: ${{ secrets.DEPLOY_HOST_KEY }}
          IMAGE_TAG: ${{ needs.build-and-push.outputs.image_tag }}
        run: |
          set -Eeuo pipefail
          [[ "$IMAGE_TAG" == "sha-${GITHUB_SHA:0:12}" ]]
          [[ "$DEPLOY_PORT" =~ ^[1-9][0-9]{0,4}$ && "$DEPLOY_PORT" -le 65535 ]]
          [[ "$DEPLOY_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]
          [[ -n "$DEPLOY_SSH_KEY" && -n "$DEPLOY_HOST_KEY" ]]
          umask 077
          tmp=$(mktemp -d)
          trap 'rm -f -- "$tmp/key" "$tmp/known_hosts"; rmdir "$tmp"' EXIT
          printf '%s\n' "$DEPLOY_SSH_KEY" > "$tmp/key"
          printf '%s\n' "$DEPLOY_HOST_KEY" > "$tmp/known_hosts"
          unset DEPLOY_SSH_KEY
          ssh -T -i "$tmp/key" -p "$DEPLOY_PORT" \
            -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=15 \
            -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$tmp/known_hosts" \
            -o GlobalKnownHostsFile=/dev/null \
            "deployer@$DEPLOY_HOST" "$IMAGE_TAG"
```

### Sunucuda ön kontrol

Aşağıdaki kontrolleri root sahipliğindeki dağıtım betiğinde etiket doğrulamasından sonra ve imaj çekilmeden önce çalıştırın. Dağıtım anahtarıyla ikinci bir kabuk açmayın.

```bash title="deploy-app.sh içinde imaj çekmeden önce" frame="code"
set -Eeuo pipefail
systemctl is-active --quiet docker
docker_root=$(docker info --format '{{.DockerRootDir}}')
used=$(df -P "$docker_root" | awk 'NR == 2 {gsub(/%/, "", $5); print $5}')
[[ "$used" =~ ^[0-9]+$ && "$used" -lt 90 ]] || exit 1
cd /opt/myapp
IMAGE_TAG="$NEW_TAG" docker compose config --quiet
```

## 4. Deneme ortamında yayın kararını sınayın

**Dene** içinde yönetici rolünde çalışan örnek `shop` projesini inceleyin. Bu oturum GitHub'a bağlanmaz ve imaj yayımlamaz. GitHub Actions anahtarının böyle bir yönetici kabuğu açamaması gerekir.

```bash
systemctl is-active docker
docker compose config --quiet
echo $?
docker compose ps
curl -fsS https://shop.example.com/readyz
```

Yalnız sanal projede API'yi durdurun. Compose tanımı hâlâ geçerli olsa bile dış istek örnekte `502` alır. `curl -f` bu durumda `22` koduyla çıkar.

```bash
docker compose stop api
docker compose config --quiet
echo $?
curl -fsS https://shop.example.com/readyz
echo $?
```

```bash
docker compose start api
docker compose ps
curl -fsS https://shop.example.com/readyz
```

Bu adım aynı sürümü başlatır. Gerçek sürüm geri dönüşü için önceki imaj kimliğini ve yapılandırmayı koruyun. Şema uyumunu sınayın. [Geri dönüş kaydını](../runbooks/deploy-rollback.md) doğrulamadan başarılı kararı vermeyin.

## 5. Gerçek ortamda doğrulayın

Dağıtım anahtarıyla kabuk açmayın. Yönetici oturumunda her denetimi ayrı değerlendirin.

```bash title="Yönetim sunucusunda dosya ve politika denetimi" frame="code"
set -Eeuo pipefail
sudo bash -n /usr/local/sbin/deploy-app.sh
sudo visudo -cf /etc/sudoers.d/deployer
sudo sshd -t
sudo stat -c '%U:%G %a %n' /usr/local/sbin/deploy-app.sh /opt/myapp/compose.yaml
```

`deployer` bu dosyalara ve üst dizinlere yazamamalı. Yalıtılmış denemede tanınmayan makine anahtarı bağlantıyı, hatalı imaj etiketi dağıtımı durdurmalı. Yetkisiz dal veya onaysız ortam üretim sırlarına erişememeli. Zaman aşımında sunucuda işlemin sürüp sürmediğini ve çalışan sürümü doğrulamadan işi tekrar göndermeyin.
