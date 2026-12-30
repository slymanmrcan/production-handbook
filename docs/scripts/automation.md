# Otomasyon Rehberi: GitHub Actions 🤖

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
          [[ "$DEPLOY_PORT" =~ ^[0-9]{1,5}$ ]]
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

```bash
set -Eeuo pipefail
systemctl is-active --quiet docker
docker_root=$(docker info --format '{{.DockerRootDir}}')
used=$(df -P "$docker_root" | awk 'NR == 2 {gsub(/%/, "", $5); print $5}')
[[ "$used" =~ ^[0-9]+$ && "$used" -lt 90 ]] || exit 1
cd /opt/myapp
IMAGE_TAG="$NEW_TAG" docker compose config --quiet
```

## 4. Kritik: Ne Yapılır, Ne Yapılmaz? (Do's & Don'ts) 🛑

GitHub Actions çok güçlüdür ama yanlış kullanılırsa sunucuyu patlatır.

### ✅ YAPILMASI GEREKENLER (Do's)

- **Idempotent Scriptler Yazın:** Scriptiniz 100 kere de çalışsa hata vermemeli.
  - _Kötü:_ `mkdir /app` (Klasör varsa hata verir, CI durur).
  - _İyi:_ `mkdir -p /app` (Varsa geçer, yoksa kurar).
- **Önce Staging:** Ana sunucuya (`main` branch) yollamadan önce, test sunucusunda (`dev` branch) deneyin.
- **SSH Timeout:** Bağlantı koparsa ne olacağını planlayın (`timeout` komutları kullanın).

### ❌ YAPILMAMASI GEREKENLER (Don'ts)

- **Root Kullanmak:** Asla `root` ile bağlanmayın. Bir hata tüm sunucuyu siler.
- **Hassas Veri:** `.env` dosyasını repoya atmayın. Hassas değerleri yalnızca ilgili servisin okuyabildiği dosyalara teslim edin.
- **Database Migration:** Otomatik yapmayın! Veri kaybı riski vardır. DB işlerini manuel ve yedekli yapın.

---

## 5. Doğrulama

Sunucuda yönetici hesabıyla çalıştırın.

```bash
sudo bash -n /usr/local/sbin/deploy-app.sh
sudo visudo -cf /etc/sudoers.d/deployer
sudo sshd -t
sudo stat -c '%U:%G %a %n' /usr/local/sbin/deploy-app.sh /opt/myapp/compose.yaml
```

İzole staging ortamında bilinmeyen host anahtarının bağlantıyı, hatalı sürüm etiketinin dağıtımı durdurduğunu doğrulayın. Geçerli sürümde sağlık kontrolü geçmeli. Başarısız kontrolde [geri dönüş kaydını](../runbooks/deploy-rollback.md) ve son sağlam sürümün sağlık yanıtını doğrulayın.
