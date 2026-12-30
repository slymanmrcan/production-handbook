# Docker Bench Security (CIS Docker Benchmark)

`docker-bench-security`, host üzerindeki Docker daemon yapılandırmasını, imajları ve çalışan container'ları **CIS Docker Benchmark** standartlarına göre denetleyen açık kaynak bir Bash script'idir. [Lynis](lynis.md) host işletim sistemini nasıl denetliyorsa, `docker-bench-security` de **Docker katmanının Lynis karşılığıdır**. Host'u değiştirmez, container'ı durdurmaz; yalnızca mevcut güvenlik duruşunun röntgenini çeker.

## Ne Zaman Kullanılır

- Yeni bir sunucuda Docker kurulumu ve `/etc/docker/daemon.json` sertleştirmesi tamamlandığında
- Production'a yeni bir Compose stack'i veya container alındıktan sonra
- Aylık güvenlik drift ve konfigürasyon denetiminde ([Lynis](lynis.md) ile birlikte)
- Uyumluluk (CIS Benchmark) kanıtı veya ön denetim raporu üretilmesi gerektiğinde

## Ne İşe Yarar

- Host yapılandırması, Docker daemon ayarları (`daemon.json`), dosya izinleri, container imajları ve çalışma zamanı (runtime) parametrelerini CIS maddelerine göre tek komutla tarar
- `PASS`, `WARN`, `INFO` ve `NOTE` seviyelerinde skorlu özet ve JSON/log raporu üretir
- Unutulmuş `root` container'ları, eksik `pids_limit`/`memory` limitlerini, `no-new-privileges` eksiklerini ve gevşek socket izinlerini hızlıca ortaya çıkarır

## Ne İşe Yaramaz

- Container imajlarının içindeki OS/uygulama CVE zafiyetlerini taramaz; bunun için [Trivy](trivy.md) kullanın
- Çalışma zamanında (runtime) aktif saldırı engellemez veya alarm üretmez
- Bulduğu `WARN` maddelerini otomatik düzeltmez; düzeltmeleri [Docker Güvenliği](docker.md) ve `/etc/docker/daemon.json` üzerinden sizin uygulamanız gerekir
- Her `WARN` maddesi her ortamda zorunlu değildir (örneğin ayrı `/var/lib/docker` disk bölümü küçük tek-diskli VPS'lerde opsiyonel olabilir)

## Kurulum

`curl | sh` kullanmayın. Aracı **pinlenmiş sürüm etiketiyle** resmi GitHub deposundan klonlayarak veya pinlenmiş container imajıyla çalıştırabilirsiniz.

### Yöntem 1: Host Üzerinde Pinlenmiş Git Tag ile (Önerilen)

**Dene** terminalinde iki yöntemi de deneyebilirsiniz. İkinci yöntemde rapor yalnızca ekrana yazılır. Örnek `ops` hesabı `adm` grubunda. Araç dizini yalnızca root tarafından yazılabilir. Gerçek depo indirilmez, betik çalıştırılmaz ve Docker soketine bağlanılmaz. Örnek puan ile uyarı yalnız rapor okuma alıştırması içindir.

Resmi depodan belirli bir sürüm etiketini (`v1.6.1`) çekip salt okunur şekilde çalıştırın:

```bash
sudo apt-get update
sudo apt-get install -y git

sudo install -d -o root -g adm -m 0750 /opt/security-tools
sudo git clone --depth 1 --branch v1.6.1 \
  https://github.com/docker/docker-bench-security.git \
  /opt/security-tools/docker-bench-security
```

### Yöntem 2: Pinlenmiş Container İmajı (Read-Only Mount ile)

Host'a araç kurmadan çalıştırmak isterseniz resmi imajı **pinlenmiş sürüm** (`1.6.1`, asla `:latest` değil) ve **read-only (`:ro`)** mount'larla çalıştırın:

```bash
docker run --rm --net host --pid host --userns host \
  --cap-add audit_control \
  -e DOCKER_CONTENT_TRUST="$DOCKER_CONTENT_TRUST" \
  -v /etc:/etc:ro \
  -v /usr/bin/containerd:/usr/bin/containerd:ro \
  -v /usr/bin/runc:/usr/bin/runc:ro \
  -v /usr/lib/systemd:/usr/lib/systemd:ro \
  -v /var/lib:/var/lib:ro \
  -v /var/run/docker.sock:/var/run/docker.sock:ro \
  docker/docker-bench-security:1.6.1
```

:::caution[Docker Socket ve Host Namespace Notu]
Container yöntemi denetim yapabilmek için `--net host`, `--pid host` ve `/var/run/docker.sock:ro` erişimi ister. Bu bayrakları yalnızca bu geçici (`--rm`) denetim koşusunda kullanın; uzun ömürlü servislerde **asla** kullanmayın. Tüm host dizinlerinin `:ro` (read-only) olduğundan emin olun.
:::

## Kullanım ve Yapılandırma

Host kurulumu ile tam tarama çalıştırıp raporu `/var/log/docker-bench` altına kaydedin:

```bash
sudo install -d -m 750 /var/log/docker-bench

cd /opt/security-tools/docker-bench-security
sudo ./docker-bench-security.sh -l /var/log/docker-bench/report.log
```

Yalnızca belirli CIS bölümlerini çalıştırmak için `-c` bayrağını kullanın (örneğin `check_2` daemon ayarları, `check_5` container runtime):

```bash
sudo ./docker-bench-security.sh -c check_2,check_5 -l /var/log/docker-bench/runtime.log
```

Aylık otomatik tarama için idempotent bir sarmalayıcı script:

```bash
#!/usr/bin/env bash
# /usr/local/sbin/docker-bench-monthly.sh
set -Eeuo pipefail

LOG_DIR="/var/log/docker-bench"
install -d -m 750 "$LOG_DIR"

cd /opt/security-tools/docker-bench-security
./docker-bench-security.sh -b -l "${LOG_DIR}/bench-$(date +%F).log" > /dev/null
```

## Sonuç Nasıl Okunur

Çıktıda dört etiket bulunur:

- **`PASS`:** CIS maddesi karşılanıyor.
- **`WARN`:** Eksik sertleştirme veya riskli varsayılan ayar. Öncelikli inceleme listesi budur.
- **`INFO` / `NOTE`:** Bilgilendirme veya ortam bağlamına göre manuel karar gerektiren kontroller.
- **Score:** Çıktının en altındaki skor trend takibi içindir; tek başına pass/fail kriteri değildir. `WARN` sayısını zamanla azaltmak esastır.

## En Sık Çıkan `WARN` Maddeleri ve Handbook Çözümleri

| CIS Kodu | Sık Görülen `WARN` | Repodaki Çözüm |
| :------- | :----------------- | :------------- |
| **1.1.3 – 1.1.18** | Docker dosyaları ve `/var/run/docker.sock` için `auditd` kuralı yok | [auditd](auditd.md) (`/etc/audit/rules.d/hardening.rules` içine `docker.sock` ve `/etc/docker` kuralları) |
| **2.1** | Container'lar arası ağ trafiği (`icc`) kısıtlanmamış | [Docker Güvenliği](docker.md) → `/etc/docker/daemon.json` içinde `"icc": false` |
| **2.8** | User namespace desteği (`userns-remap`) kapalı | [Docker Güvenliği](docker.md) → `daemon.json` içinde `"userns-remap": "default"` |
| **2.12 / 2.14 / 2.15** | Log rotasyonu, `live-restore` veya `userland-proxy: false` eksik | [Docker Güvenliği](docker.md) → `daemon.json` içinde `log-driver`, `"live-restore": true`, `"userland-proxy": false` |
| **2.18** | Container'ların yeni yetki kazanması engellenmemiş | [Docker Güvenliği](docker.md) → `daemon.json` içinde `"no-new-privileges": true` |
| **4.1** | Container için non-root `USER` tanımlı değil | [Docker Güvenliği](docker.md) → Dockerfile'da `USER appuser` veya Compose'da `user: "1001:1001"` |
| **4.6** | İmajda `HEALTHCHECK` yönergesi yok | [Docker Güvenliği](docker.md) → Dockerfile/Compose `healthcheck` tanımı |
| **5.1** | Container için AppArmor profili etkin değil | [AppArmor (MAC)](apparmor.md) → `docker-default` veya özel profil (`apparmor=unconfined` yasak) |
| **5.3** | Linux capabilities daraltılmamış | [Docker Güvenliği](docker.md) → `cap_drop: [ALL]` ve yalnızca gereken `cap_add` |
| **5.10 / 5.11 / 5.28** | Bellek, CPU veya PID (`pids_limit`) sınırı yok | [Docker Güvenliği](docker.md) → `deploy.resources.limits` ve `pids_limit: 100` |
| **5.12** | Container root filesystem yazılabilir (`read_only` kapalı) | [Docker Güvenliği](docker.md) → `read_only: true` + dar `tmpfs` |
| **5.13** | Container portu `0.0.0.0` (tüm arayüzler) üzerine bağlı | [Docker Gateway Mimarisi](docker-gateway.md) → `expose` + internal network veya `127.0.0.1:<host>:<container>` |
| **5.25** | Container `no-new-privileges` olmadan çalışıyor | [Docker Güvenliği](docker.md) → `security_opt: ["no-new-privileges:true"]` |

:::tip[Önceliklendirme]
Önce `Section 5` (çalışan container'lar) ve `Section 2` (`/etc/docker/daemon.json`) altındaki `WARN` maddelerini kapatın. `daemon.json` değişikliğini uygulamadan önce JSON sözdizimini `jq . /etc/docker/daemon.json` ile doğrulayın.
:::

## Verification

```bash
# 1. Araç pinlenmiş tag üzerinde mi?
sudo git -C /opt/security-tools/docker-bench-security describe --tags --exact-match

# 2. daemon.json geçerli JSON mu?
sudo jq . /etc/docker/daemon.json > /dev/null && echo "OK: daemon.json valid"

# 3. Tarama çalıştır ve özet satırlarını gör
cd /opt/security-tools/docker-bench-security
sudo ./docker-bench-security.sh -c check_2,check_5 -l /var/log/docker-bench/verify.log > /dev/null
sudo grep -E '^\[(PASS|WARN)\]|Score:' /var/log/docker-bench/verify.log | tail -n 25

# 4. JSON rapor üretildi mi?
sudo ls -lh /var/log/docker-bench/verify.log.json
```

Beklenen sonuç:

- `describe --tags` çıktısı pinlenmiş sürümü (`v1.6.1`) döner
- `jq` hatasız geçer
- Rapor dosyası (`.log` ve `.log.json`) `/var/log/docker-bench/` altında oluşur
- `Section 2` ve `Section 5` için her `WARN` kaydını inceleyin. **Dene** içinde `verify.log` dosyasında örnek kaynak sınırı uyarısını bulun. Raporun üretilmesi tüm kontrollerin geçtiği anlamına gelmez.

## Handbook İlişkisi

- [Docker Güvenliği (Hardening)](docker.md): `docker-bench-security` tarafından tespit edilen `daemon.json` ve Compose `WARN` maddelerinin çözüm rehberi.
- [AppArmor (MAC)](apparmor.md): **CIS 5.1** AppArmor profili kontrolünün host ve `docker-default` karşılığı.
- [Docker Gateway Mimarisi](docker-gateway.md): `5.13` port bind ve ağ izolasyonu uyarısının mimari karşılığı.
- [Lynis Denetimi](lynis.md): Host işletim sistemi denetimi; `docker-bench-security` bunun Docker katmanındaki tamamlayıcısıdır.
- [Trivy (Image Taraması)](trivy.md): İmaj içi CVE ve paket zafiyet taraması; konfigürasyon denetimi yerine geçmez.
- [auditd ile Değişiklik Takibi](auditd.md): `Section 1.1.x` Docker denetim kayıtları (audit rules) maddelerini kapatır.
