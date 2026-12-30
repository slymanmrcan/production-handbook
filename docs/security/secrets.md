# Secret Yönetimi (Şifre Saklama) 🔑

Uygulamalarınızın içinde veritabanı şifresi, API anahtarı veya Secret Key gibi hassas verileri **ASLA** kodun içine (Hardcoded) yazmamalısınız. Kodunuzu GitHub'a attığınız an o şifreler ifşa olur.

İşte bu şifreleri güvenli bir şekilde yönetmenin yolları.

## 1. Yöntem: `.env` Dosyası (En Pratik) ✅

Çoğu proje (Node.js, Python, PHP, Docker) için standart yöntem budur. Şifreler proje klasöründe `.env` adında gizli bir dosyada tutulur.

### Nasıl Yapılır?

:::caution[Dene için yalnızca örnek değerler kullanın]
Tarayıcıya gerçek parola, anahtar veya token girmeyin. Sanal `.env` dosyasında yalnızca örnek dosya yolu bulunur. Gerçek Git deposuna, ortam değişkenlerinize ve parolalarınıza erişilmez.
:::

1.  Proje dizininde `.env` dosyasını oluşturun:

    ```bash
    nano .env
    ```

2.  Uygulama dosya tabanlı secret destekliyorsa yalnızca yolları belirtin:

    ```properties
    DB_HOST=localhost
    DB_USER=app
    DB_PASSWORD_FILE=/run/secrets/db_password
    JWT_SECRET_FILE=/run/secrets/jwt_secret
    API_KEY_FILE=/run/secrets/api_key
    ```

### Güvenli Hale Getirme (Çok Önemli!) 🛡️

Bu dosyanın sadece sizin tarafınızdan okunabilmesi lazım. Diğer kullanıcılar okuyamasın.

```bash
# Sadece sahibi okuyup yazabilsin (600)
chmod 600 .env

# Sahipliğini garantiye al
sudo chown $USER:$USER .env
stat -c '%a %U:%G %n' .env
```

### Git'ten Uzak Tutma 🚫

Bu dosyanın yanlışlıkla GitHub'a gitmemesi için `.gitignore` dosyasına ekleyin:

```bash
echo ".env" >> .gitignore
```

---

## 2. Yöntem: Docker Secrets (Konteynerler İçin) 🐳

Eğer Docker Compose kullanıyorsanız, şifreleri çevre değişkeni (Environment Variable) yerine dosya olarak mount etmek daha güvenlidir.

**docker-compose.yml örneği:**

```yaml
services:
  app:
    image: my-app
    secrets:
      - db_password
      - api_token

secrets:
  db_password:
    file: ./secrets/db_password.txt
  api_token:
    file: ./secrets/api_token.txt
```

Bu yöntemde şifreler konteynerin içine `/run/secrets/db_password` dosyası olarak salt okunur (read-only) bağlanır. Uygulamanız şifreyi bu dosyadan okur.

---

## 3. Güçlü Şifre Üretme Araçları 🎲

"Ali123" gibi şifreler kullanmayın. Terminalden kriptografik olarak güvenli rastgele şifreler üretin.

### OpenSSL ile (Önerilen)

**Dene** yalnızca örnek sayısını ve çıktı uzunluğunu gösterir. Gerçek parola üretmez.

```bash
# 32 rastgele baytı Base64 olarak kodla
openssl rand -base64 32
```

### Çoklu Üretim

```bash
# 5 tane üret
for i in {1..5}; do openssl rand -base64 24; done
```

---

## 4. Neden HashiCorp Vault Değil? 🤔

**HashiCorp Vault** veya **AWS Secrets Manager** gibi araçlar çok güçlüdür ancak kurulumu ve bakımı zordur ("Overkill").

| Yöntem              | Karmaşıklık | Güvenlik     | Uygun Senaryo                  |
| :------------------ | :---------- | :----------- | :----------------------------- |
| **Hardcoded**       | Çok Düşük   | ❌ Yok       | Asla kullanma                  |
| **.env Dosyası**    | Düşük       | ✅ İyi       | Tek sunucu, küçük/orta proje   |
| **Docker Secrets**  | Orta        | ✅✅ Çok İyi | Docker Swarm / Kubernetes      |
| **HashiCorp Vault** | Çok Yüksek  | 🏆 Mükemmel  | Bankalar, Dev Kurumsal Yapılar |

**Özet:** Tek bir sunucu veya startup projesi için `.env` + `chmod 600` fazlasıyla yeterlidir.

---

## 5. Ekip Çalışması ve Ortamlar 🤝

Projede yalnız değilseniz veya farklı sunucular (Test, Prod) yönetiyorsanız:

### 📝 .env.example Oluşturun

Gerçek şifrelerin olmadığı bir şablon dosyası oluşturun ve Git'e gönderin. Yeni gelen geliştirici neye ihtiyacı olduğunu anlasın.

**Dene** içinde `cat .env.example` ile hazır şablonu okuyabilirsiniz. Aşağıdaki satırları terminale tek tek girerseniz yalnızca oturum değişkenleri atanır. `echo $DB_USER` ile `app` değerini doğrulayın.

```bash
# .env.example (Git'e eklenir - İÇİ BOŞ OLSUN!)
DB_HOST=localhost
DB_USER=app
DB_PASSWORD=
JWT_SECRET=
API_KEY=
```

Kullanım:

```bash
umask 077
cp -n .env.example .env
nano .env
```

### 🌍 Ortamları Ayırın

- `.env.development` (Lokal - Git'e girmez)
- `.env.production` (Canlı Sunucu - Git'e girmez, Çok güvenli!)
- `.gitignore` ayarı:
  ```bash
  echo -e ".env\n.env.*\n!.env.example" >> .gitignore
  ```

---

## 6. Kritik Hata: Şifreyi Yanlışlıkla Git'e Attım! 🚨

Sadece dosyayı silip yeni commit atmak **YETMEZ!** Git geçmişinde o şifre sonsuza kadar saklanır.

**Adım 1: Şifreyi hemen değiştirin** (En garanti çözüm budur).

**Adım 2: Git Geçmişini Temizleyin (Opsiyonel ama önerilir)**

:::caution[Geçmişi yeniden yazma]
Aşağıdaki sırayı **Dene** içinde sanal kopyada deneyin. `git log --oneline -- .env` çıktısını BFG öncesi ve sonrasında karşılaştırın. Çalışma dizinindeki `.env` korunur. Sanal gönderim hiçbir uzak depoya bağlanmaz.

Gerçek depoda önce sızan değeri iptal edin. Geçmişi yeniden yazmak diğer kişilerin çalışmalarını etkileyebilir. Yedek, ekip onayı ve güncel dal kontrolü olmadan zorla gönderim yapmayın.
:::

```bash
# .env dosyasını tarihten sil
bfg --delete-files .env

# Git referanslarını temizle ve zorla gönder
git reflog expire --expire=now --all
git gc --prune=now --aggressive
git push --force
```

---

## 7. İleri Seviye Güvenlik Riskleri 🕵️‍♂️

### 📋 Loglara Şifre Yazma Hatası

Kod yazarken dikkatli olun. Şifreyi loglamayın!

```python
# ❌ YANLIŞ: Şifre log dosyasına açık metin yazılır
logger.info(f"Bağlanılıyor: {DB_USER}:{DB_PASSWORD}")

# ✅ DOĞRU: Maskeleme yapın
logger.info(f"Bağlanılıyor: {DB_USER}:****")
```

### 🔍 Systemd Servislerinde Şifre

Servis dosyasının içine (`Environment=ŞİFRE`) yazmayın. `ps aux` komutunda görünebilir. Bunun yerine dosya kullanın:

```ini
# /etc/systemd/system/myapp.service
[Service]
EnvironmentFile=/etc/myapp/env
User=appuser
```

Ve dosya izinlerini kısıtlayın:

```bash
sudo chown root:root /etc/myapp/env
sudo chmod 600 /etc/myapp/env
```

---

## 8. Ekstra İpuçları (Opsiyonel) 💡

### 🔄 Şifre Rotasyonu

Kritik şifreleri sonsuza kadar kullanmayın. Belirli aralıklarla değiştirin:

- **API Key:** 90 Günde bir.
- **Veritabanı Şifresi:** 6 Ayda bir.
- **JWT Secret:** Yılda bir (Dikkat: Değişince kullanıcıların oturumu düşer).

### 🔍 Process Environment Riski (İleri Seviye)

Aynı kullanıcı adıyla çalışan işlemler, birbirlerinin çevre değişkenlerini (env) okuyabilir.

**Dene** içinde `<PID>` sanal `app` sürecinin numarası olan `3342` ile değiştirilir. `ops` hesabı bu dosyayı okuyamaz. Örnekte gerçek ortam verisi bulunmaz.

```bash
# Bir process'in env değerlerini okuma:
cat /proc/<PID>/environ | tr '\0' '\n'
```

**Çözüm:** Uygulamayı her zaman kendine ait bir kullanıcı (örn: `appuser`) ile çalıştırın.

---

## 9. Piyasadaki Diğer Alternatifler (Gelişmiş Senaryolar) 🌍

Eğer projeniz büyürse veya `env` dosyasıyla uğraşmak istemezseniz, şu araçlara bakabilirsiniz:

| Araç                     | Tür              | Özellik                                                     | Kullanım Önerisi                                                    |
| :----------------------- | :--------------- | :---------------------------------------------------------- | :------------------------------------------------------------------ |
| **HashiCorp Vault**      | 🏢 Enterprise    | Endüstri standardı. Çok karmaşık ama her şeyi yapar.        | Büyük bankalar, Dev şirketler.                                      |
| **Infisical**            | 🚀 Startup Dostu | Açık kaynaklı, Vault'un **çok daha kolay** hali.            | Modern Yazılım Ekipleri (Şiddetle Önerilir).                        |
| **Bitwarden Secrets**    | 🔓 Açık Kaynak   | Parola yöneticisi Bitwarden'ın DevOps versiyonu. Güvenilir. | Kişisel / Küçük Ekipler.                                            |
| **AWS / Google Secrets** | ☁️ Cloud Native  | Bulut sağlayıcınızın kendi servisi. Pahalı olabilir.        | Full AWS/GCP üzerindeki projeler.                                   |
| **Yandex Lockbox**       | 🇷🇺 Rusya Menşeli | Yandex Cloud'un servisi. HashiCorp alternatifi.             | Yandex Cloud kullananlar. _(Not: Veri gizliliği endişesi olabilir)_ |

:::tip[Araç Seçimi]
`.env` yetmiyor ama Vault ağır geliyorsa **Infisical** veya **Bitwarden Secrets** pratik ve güvenli ara çözümlerdir.
:::

---

## 10. Gitleaks ile Secret Sızıntısı Önleme { #gitleaks }

`gitleaks`, Git commit geçmişinde, staged değişikliklerde ve dizinlerde unutulmuş API anahtarlarını, private key'leri ve parolaları yakalayan açık kaynak bir secret tarayıcısıdır. Secret'ı `.gitignore` ile korumak tek başına yetmez; yanlışlıkla eklenen bir anahtarı **push edilmeden önce** (pre-commit) ve **merge edilmeden önce** (CI) durdurmak için Gitleaks kullanılır.

### Ne Zaman Kullanılır

- Her geliştirici makinesinde `git commit` öncesi (pre-commit hook)
- Her Pull Request ve `main` push'unda CI kapısı olarak
- Mevcut bir repoyu ilk kez public yapmadan veya ekip genişlemeden önce geçmiş commit'leri denetlerken

### Ne İşe Yarar

- Staged dosyalardaki hardcoded token, AWS/GCP anahtarı, SSH/PGP private key ve JWT secret'larını commit anında engeller
- Tüm Git geçmişini (`gitleaks git`) tarayarak eski commit'lerde unutulmuş sızıntıları çıkarır
- `--redact` bayrağıyla raporlarda gerçek secret değerini maskeleyerek log sızıntısını önler

### Ne İşe Yaramaz

- Sızmış bir anahtarı otomatik iptal (revoke/rotate) etmez; bulgu çıktığında anahtarı derhal değiştirmeniz gerekir
- Container imajı içi OS/paket CVE taraması yapmaz; bunun için [Trivy](trivy.md) kullanın
- Runtime'da çalışan uygulamanın belleğindeki veya loglarındaki secret sızıntısını yakalamaz

### Kurulum (Pinlenmiş Sürüm)

`curl | sh` ve `:latest` kullanmayın. Resmi GitHub release'lerinden belirli bir sürümü çekip SHA256 doğrulaması yapın veya pinlenmiş container imajı kullanın:

```bash
#!/usr/bin/env bash
set -Eeuo pipefail

VERSION="8.24.2"
ARCHIVE="gitleaks_${VERSION}_linux_x64.tar.gz"
BASE_URL="https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

curl -fsSL -o "${TMP_DIR}/${ARCHIVE}" "${BASE_URL}/${ARCHIVE}"
curl -fsSL -o "${TMP_DIR}/checksums.txt" "${BASE_URL}/gitleaks_${VERSION}_checksums.txt"

(cd "$TMP_DIR" && grep " ${ARCHIVE}\$" checksums.txt | sha256sum -c -)

tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "$TMP_DIR" gitleaks
sudo install -m 755 "${TMP_DIR}/gitleaks" /usr/local/bin/gitleaks
```

Kurulumsuz (pinlenmiş Docker imajıyla, read-only mount):

```bash
docker run --rm -v "$(pwd):/repo:ro" zricethezav/gitleaks:v8.24.2 git /repo --redact
```

### Kullanım ve Yapılandırma

#### 1. Pre-Commit Hook (Commit Öncesi Engel)

Repo içinde `.git/hooks/pre-commit` oluşturun (veya `pre-commit` framework kullanıyorsanız `.pre-commit-config.yaml` içine pinlenmiş rev ile ekleyin):

```bash
cat <<'EOF' > .git/hooks/pre-commit
#!/usr/bin/env bash
set -Eeuo pipefail

if ! command -v gitleaks >/dev/null 2>&1; then
  echo "HATA: gitleaks kurulu değil. Commit engellendi." >&2
  exit 1
fi

gitleaks git --staged --redact --verbose
EOF

chmod 755 .git/hooks/pre-commit
```

#### 2. CI Adımı (GitHub Actions — Tam Commit SHA ile Pinli)

:::caution[Supply Chain Kuralı]
GitHub Actions workflow'larında `uses:` satırlarını **asla tag ile (`@v2`) değil, resmi release sayfasından doğrulanmış tam 40 karakterlik commit SHA ile** pinleyin.
:::

```yaml
# .github/workflows/secret-scan.yml
name: Secret Scan (Gitleaks)

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  gitleaks:
    runs-on: ubuntu-24.04
    steps:
      - name: Checkout repository
        uses: actions/checkout@<TAM_COMMIT_SHA> # v4.x
        with:
          fetch-depth: 0

      - name: Run Gitleaks
        uses: gitleaks/gitleaks-action@<TAM_COMMIT_SHA> # v2.3.x
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

#### 3. Geçmiş Commit'leri Tarama (`gitleaks git`)

**Dene** terminalinde geçmiş temizdir. [`--staged`](https://github.com/gitleaks/gitleaks/blob/v8.24.2/cmd/git.go) denetimi ise sanal `settings.example` dosyasındaki eğitim işaretçisini bulur. Gerçek tarayıcı çalışmaz. `nano` içinde yalnız `API_KEY=` kalacak şekilde düzenleyin. İlk iki kontrol aynı uyarıyı vermeli. `git add` sonrasında son denetim temiz dönmeli.

```bash
gitleaks git --staged --redact
nano settings.example
gitleaks git --staged --redact
git add settings.example
gitleaks git --staged --redact
```

Repo tarihçesindeki tüm commit'leri taramak için:

```bash
# Tüm Git geçmişini tara (gerçek değerleri maskele)
gitleaks git --redact --verbose

# Raporu JSON olarak kaydet (izin 600)
umask 077
gitleaks git --redact --report-format json --report-path /tmp/gitleaks-report.json
stat -c '%a %U:%G %n' /tmp/gitleaks-report.json
```

### Sonuç Nasıl Okunur

- **`no leaks found` (exit code `0`):** Taranan kapsamda kural eşleşmesi yok.
- **`leaks found` (exit code `1`):** Çıktıdaki `RuleID`, `File`, `Commit` ve `StartLine` alanlarını inceleyin.
  - **Gerçek secret ise:** Önce ilgili anahtarı/parolayı hemen **rotate/revoke** edin; ardından gerekirse yukarıdaki Bölüm 6'daki gibi geçmişi temizleyin.
  - **Test/sahte veri (false positive) ise:** Yalnızca o bulgunun fingerprint değerini gerekçesiyle `.gitleaksignore` dosyasına ekleyin; tüm kuralı kapatmayın.

### Verification

```bash
# 1. Sürüm doğrulaması
gitleaks version

# 2. Pre-commit hook çalıştırılabilir mi?
test -x .git/hooks/pre-commit && echo "OK: pre-commit hook executable"

# 3. Staged alan ve tüm geçmiş taraması
gitleaks git --staged --redact
gitleaks git --redact
```

Beklenen sonuç:

- `gitleaks version` pinlenen sürümü (`8.24.2`) döner
- `.git/hooks/pre-commit` çalıştırılabilir olmalı.
- Temiz repoda iki denetim de `no leaks found` ile `0` döner. Simülasyonda eğitim işaretçisi varsa staged denetimi `1` döner.

### Handbook İlişkisi

- [Uygulama-Sunucu Kontratı](../ai-dev/app-contracts.md): Secret sızıntısı önleme ve Gitleaks CI/pre-commit zorunluluğu.
- [Hazır Context Şablonları](../ai-dev/context-templates.md): Yeni repolarda AI asistanına verilen Gitleaks ve SHA-pin kuralları.
- [Trivy (Image Taraması)](trivy.md): İmaj ve bağımlılık taraması; Gitleaks ise Git geçmişi ve commit kapısında uzmanlaşır.
- [Prod-Ready Checklist](../checklists/prod-ready.md): Canlıya çıkış öncesi secret hijyeni doğrulaması.
