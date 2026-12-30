# Trivy (Image & Zafiyet Taraması)

Trivy, container image'larını, dosya sistemlerini, repo'ları ve IaC dosyalarını (Dockerfile, Compose, Kubernetes, Terraform) bilinen CVE'ler, hatalı konfigürasyonlar ve sızmış secret'lar için tarayan açık kaynak bir tarayıcıdır. Host'u değiştirmez, trafiği bloklamaz; sadece **deploy öncesi** risk sinyali üretir.

## Ne Zaman Kullanılır

- Her image build'inden sonra, registry'ye push etmeden önce (CI gate)
- Production'a yeni bir image tag'i almadan önce ([Prod-Ready](../checklists/prod-ready.md) → Image Scan)
- Haftalık olarak çalışan image'larda yeni yayınlanan CVE'leri yakalamak için
- Dockerfile / Compose dosyası değiştiğinde misconfiguration kontrolü için

## Ne İşe Yarar

- OS paketleri (apt/apk) ve uygulama bağımlılıklarında (npm, NuGet, pip, Go, Maven) CVE tespiti
- Dockerfile ve Compose için misconfiguration kontrolü (root user, eksik `HEALTHCHECK` vb.)
- Image katmanlarında ve repo'da unutulmuş secret tespiti
- SBOM (CycloneDX / SPDX) üretimi

## Ne İşe Yaramaz

- Runtime koruma değildir; çalışan container'daki saldırıyı engellemez
- Zero-day ve henüz veritabanına girmemiş açıkları bilemez
- Host hardening denetimi yapmaz; bunun için [Lynis](lynis.md) kullanın
- Bulguyu düzeltmez; base image güncellemesi veya bağımlılık yükseltmesi sizin işinizdir

:::caution[Supply Chain Uyarısı (CVE-2026-33634)]
Mart 2026'da Trivy dağıtım kanalları ele geçirildi: `trivy` **v0.69.4** binary/image'ı, Docker Hub'daki **v0.69.5–v0.69.6** image'ları ve `aquasecurity/trivy-action` (`0.0.1`–`0.34.2`) ile `setup-trivy` tag'leri credential stealer içeriyordu.

- Bu sürümleri **kullanmayın**; kuruluysa kaldırın ve o makinede/pipeline'da erişilebilen tüm secret'ları **rotate edin**.
- GitHub Actions'ı tag yerine **tam commit SHA** ile pinleyin.
- `aquasec/trivy` image'ını asla `:latest` ile çekmeyin; sürümü ve mümkünse digest'i pinleyin.
:::

## Kurulum (Ubuntu / Debian)

Trivy Ubuntu/Debian varsayılan depolarında **yoktur**; `sudo apt install trivy` tek başına çalışmaz. Resmi APT deposunu `signed-by` keyring ile ekleyin (deprecated `apt-key` kullanmayın):

```bash
sudo apt-get update
sudo apt-get install -y wget gnupg ca-certificates

# İmzalama anahtarı (idempotent: dosyayı her seferinde üzerine yazar)
wget -qO - https://aquasecurity.github.io/trivy-repo/deb/public.key \
  | gpg --dearmor \
  | sudo tee /usr/share/keyrings/trivy.gpg > /dev/null

# Depo tanımı (tee -a yerine tee: tekrar çalıştırınca satır çoğalmaz)
echo "deb [signed-by=/usr/share/keyrings/trivy.gpg] https://aquasecurity.github.io/trivy-repo/deb generic main" \
  | sudo tee /etc/apt/sources.list.d/trivy.list > /dev/null

sudo apt-get update
sudo apt-get install -y trivy
```

Kurulan sürümü kontrol edin ve uyarıdaki kötü amaçlı sürümlerden biri olmadığından emin olun:

```bash
trivy --version
apt-cache policy trivy
```

Belirli bir sürümü sabitlemek isterseniz:

```bash
sudo apt-get install -y "trivy=${TRIVY_VERSION:?Onaylanmış tam paket sürümünü tanımlayın}" &&
  sudo apt-mark hold trivy
```

### CI imajını arşivden inceleme

Derleme işi `docker image save -o orders.tar orders:4.8.3` ile kendi ürettiği imajı erişimi sınırlı bir çalışma alanına aktarabilir. Tarama işi [`--input` seçeneğiyle](https://trivy.dev/docs/latest/guide/references/configuration/cli/trivy_image/) bu arşivi okur. Tarayıcıya Docker soketi veya dağıtım anahtarı vermeyin.

Aşağıdaki `trivy.yaml` örneği, [yapılandırma dosyasında](https://trivy.dev/docs/latest/guide/references/configuration/config-file/) düzeltmesi henüz çıkmamış bulgular dahil tüm HIGH ve CRITICAL paket açıklarını kapsar. Bu örnekte engelleyici bulgunun çıkış kodu `2` olarak seçildi.

```yaml
scan:
  scanners: [vuln]
severity: [HIGH, CRITICAL]
vulnerability:
  ignore-unfixed: false
exit-code: 2
```

Temiz bir CI çalışma dizininde tarama işini şu komutla çalıştırın.

```bash
trivy image --config trivy.yaml --input orders.tar --format json --output report.json
```

Sonraki inceleme adımında raporu okuyun. Hata durumunda da rapor toplayan CI adımı, tarama işinin çıkış durumunu korumalıdır.

```bash
jq -r '.ArtifactName' report.json
jq '[.Results[].Vulnerabilities[]?] | length' report.json
```

Çıkış `2` ise rapordaki bileşenleri inceleyin. Başka bir hata kodu, eksik rapor veya farklı bir imaj görürseniz yayını bekletin. Başarılı sonuç için aynı derlemeye ait geçerli raporu ve `0` çıkışını birlikte arayın. Aşağıdaki `--ignore-unfixed` örnekleri daha dar bir politika kullanır.

## Kullanım

### Image Tarama

```bash
# Tüm bulgular
trivy image my-app:1.4.2

# Sadece düzeltmesi olan HIGH/CRITICAL bulgular (gürültüyü azaltır)
trivy image --severity HIGH,CRITICAL --ignore-unfixed my-app:1.4.2

# CI gate: HIGH/CRITICAL varsa exit code 1 döner, pipeline durur
trivy image --exit-code 1 --severity HIGH,CRITICAL --ignore-unfixed my-app:1.4.2
```

### Dockerfile / Compose Misconfiguration

```bash
# Proje dizinindeki Dockerfile, compose, k8s, terraform dosyaları
trivy config .
```

Bu tarama, handbook'taki [Docker Hardening](docker.md) kurallarının (non-root `USER`, `HEALTHCHECK`, pinli base image) atlanıp atlanmadığını erkenden gösterir.

### Repo / Dosya Sistemi (Bağımlılık + Secret)

```bash
# Lock dosyaları (package-lock.json, packages.lock.json vb.) + secret taraması
trivy fs --scanners vuln,secret,misconfig .
```

### SBOM Üretimi

```bash
trivy image --format cyclonedx --output sbom.cdx.json my-app:1.4.2
```

### Bilinçli Kabul Edilen Bulgular (`.trivyignore`)

Düzeltilemeyen veya etkisiz olduğu doğrulanmış CVE'leri gerekçesiyle kaydedin:

```text
# .trivyignore
# CVE-2024-XXXXX: sadece build stage'de, runtime image'da yok. Sahip: @ekip, Gözden geçirme: 2027-01
CVE-2024-XXXXX
```

`.trivyignore` gerekçesiz bir "sessize alma" listesine dönüşmemelidir; her satırın sahibi ve tarihi olmalı.

## CI/CD Entegrasyonu (GitHub Actions)

`trivy-action`'ı **tag ile değil, commit SHA ile** pinleyin. SHA'yı resmi repo'nun release sayfasından doğrulayın:

```yaml
- name: Trivy image scan
  uses: aquasecurity/trivy-action@<TAM_COMMIT_SHA> # v0.35.0 veya sonrası
  with:
    image-ref: ghcr.io/org/my-app:${{ github.sha }}
    severity: HIGH,CRITICAL
    ignore-unfixed: true
    exit-code: "1"
```

Pipeline'a gereksiz secret vermeyin; tarama adımının cloud/deploy credential'larına erişmesi gerekmez.

## Periyodik Tarama (Çalışan Image'lar)

Dün temiz olan image, bugün yayınlanan bir CVE ile riskli hale gelebilir. Host üzerindeki çalışan image'ları haftalık tarayın:

```bash
#!/usr/bin/env bash
# /usr/local/sbin/trivy-weekly.sh
set -Eeuo pipefail

REPORT_DIR=/var/log/trivy
install -d -m 750 "$REPORT_DIR"

docker ps --format '{{.Image}}' | sort -u | while read -r img; do
  safe_name=$(echo "$img" | tr '/:@' '___')
  trivy image --quiet --severity HIGH,CRITICAL --ignore-unfixed \
    --output "$REPORT_DIR/${safe_name}.txt" "$img"
done
```

```bash
sudo install -m 750 trivy-weekly.sh /usr/local/sbin/trivy-weekly.sh
# Pazartesi 04:00
echo "0 4 * * 1 root /usr/local/sbin/trivy-weekly.sh" | sudo tee /etc/cron.d/trivy-weekly > /dev/null
sudo chmod 644 /etc/cron.d/trivy-weekly
```

Cron detayları için [Cron](../how-to/cron.md) sayfasına bakın.

## Sonuç Nasıl Okunur

- **CRITICAL/HIGH + Fixed Version var:** Base image veya bağımlılığı güncelleyip yeniden build edin.
- **Fixed Version yok:** Etkisini değerlendirin; minimal base image'a (alpine, distroless) geçmek çoğu zaman bulguları azaltır.
- **Bulgu sadece build stage'de:** Multi-stage build ile runtime image'a taşınmadığını doğrulayın.
- **Toplam bulgu sayısı** tek başına pass/fail değildir; trend ve kritik paketler önemlidir.

## Verification

```bash
# 1. Kurulum ve sürüm
trivy --version
apt-cache policy trivy

# 2. Depo imzalı mı?
grep -q 'signed-by=/usr/share/keyrings/trivy.gpg' /etc/apt/sources.list.d/trivy.list && echo "OK: signed-by"

# 3. Örnek tarama çalışıyor mu? (pinlenmiş public image)
trivy image --severity CRITICAL --ignore-unfixed alpine:3.20

# 4. Gate davranışı: bulgu varsa exit code 1 olmalı
trivy image --exit-code 1 --severity HIGH,CRITICAL --ignore-unfixed my-app:1.4.2; echo "exit=$?"

# 5. Periyodik tarama kuruluysa
test -f /etc/cron.d/trivy-weekly && ls -l /var/log/trivy/
```

Beklenen sonuç:

- Sürüm v0.69.4 / v0.69.5 / v0.69.6 **değil**
- Depo `signed-by` ile tanımlı
- Tarama tamamlanıyor ve rapor okunabiliyor
- CI gate HIGH/CRITICAL bulguda pipeline'ı durduruyor

## Handbook İlişkisi

- [Docker Güvenliği](docker.md): Trivy, image hardening kurallarının doğrulama adımıdır.
- [Dockerfile Rehberi](../how-to/dockerfile-doc.md): Multi-stage ve minimal base image ile bulgu sayısını azaltın.
- [Prod-Ready Checklist](../checklists/prod-ready.md): Image Scan maddesi bu sayfaya dayanır.
- [Lynis](lynis.md): Host denetimi; Trivy ise image/bağımlılık denetimi yapar. Birbirinin yerine geçmez.
- [Falco (Container Runtime)](falco.md): Trivy deploy öncesi statik tarama, Falco ise çalışan container'da gerçek zamanlı syscall tespitidir.
