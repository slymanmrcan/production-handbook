# Falco (Container Runtime Güvenlik Tespiti)

Falco, Linux çekirdeğindeki sistem çağrılarını (syscalls) modern eBPF üzerinden gerçek zamanlı izleyen açık kaynak bir çalışma anı (runtime) tespit motorudur. [Trivy](trivy.md) deploy öncesinde imajdaki bilinen açıkları yakalarken, **Falco çalışan container içinde beklenmeyen bir davranış (shell açılması, hassas dosya okunması, yetki yükseltme veya beklenmeyen ağ çıkışı) gerçekleştiği anda alarm üretir.**

## Ne Zaman Kullanılır

- Production'da çalışan container'larda deploy sonrası (runtime) saldırı ve breakout tespiti gerektiğinde
- [Trivy](trivy.md) (build/deploy öncesi) ve [Docker Bench](docker-bench.md) (konfigürasyon denetimi) katmanlarını canlı davranış izlemeyle tamamlamak istediğinizde
- Bir container içinde beklenmeyen `bash`/`sh` oturumu, `/etc/shadow` okunması, kripto madenci ikilisi çalıştırılması veya paket yöneticisi (`apt`/`apk`) çağrısını anında görmek istediğinizde

## Ne İşe Yarar

- Çekirdek seviyesinde (`modern_ebpf`) çalışan container'ların syscall akışını container bağlamıyla (`container.name`, `container.image.repository`, `proc.cmdline`, `user.name`) birlikte analiz eder
- Container içinde shell açılması, hassas host dosyalarına erişim, beklenmeyen binary çalıştırma veya ayrıcalıklı (privileged) işlem başlatma gibi anomali kurallarını gerçek zamanlı tetikler
- Olayları `journald`, `syslog`, JSON dosyası veya webhook/Sidekick üzerinden mevcut alarm hattınıza aktarır

## Ne İşe Yaramaz

- Saldırıyı **aktif olarak bloklamaz** (varsayılan olarak yalnızca tespit ve alarm üretir); önleme için [Docker Güvenliği](docker.md) (`read_only`, `cap_drop: [ALL]`, non-root) kuralları esastır
- İmajlardaki CVE ve bağımlılık açıklarını taramaz; bunun için [Trivy](trivy.md) kullanın
- Host üzerindeki uzun vadeli adli kimlik/yapılandırma kayıtlarının (`auid` bazlı) yerini tamamen almaz; host katmanında [auditd](auditd.md) ile birlikte kullanılır

## Kurulum (Ubuntu / Debian)

Ubuntu 22.04/24.04 LTS ve Debian 12 (kernel 5.15+ / 6.x) üzerinde Falco'nun **modern eBPF** sürücüsü harici kernel modülü derlemeden doğrudan çalışır. `apt-key` ve `curl | sh` kullanmayın; resmi APT deposunu `signed-by` keyring ile idempotent olarak ekleyin:

```bash
#!/usr/bin/env bash
set -Eeuo pipefail

sudo apt-get update
sudo apt-get install -y curl gnupg ca-certificates

# Resmi GPG anahtarı (idempotent)
curl -fsSL https://falco.org/repo/falcosecurity-packages.asc \
  | gpg --dearmor \
  | sudo tee /usr/share/keyrings/falco-archive-keyring.gpg > /dev/null

# Depo tanımı (tee -a yerine tee: tekrar çalıştırınca satır çoğalmaz)
echo "deb [signed-by=/usr/share/keyrings/falco-archive-keyring.gpg] https://download.falco.org/packages/deb stable main" \
  | sudo tee /etc/apt/sources.list.d/falcosecurity.list > /dev/null

sudo apt-get update
# Etkileşimsiz modern eBPF seçimi ile kurulum
sudo FALCO_FRONTEND=noninteractive FALCO_DRIVER_CHOICE=modern_ebpf \
  apt-get install -y falco
```

:::tip[Tarayıcıda dene]
**Dene** terminalinde `0.0.0+lab` sürümü, `falco-modern-bpf` servisi, örnek paket yöneticisi kuralı ve `web-maint-1` konteyneri hazırdır. Otomatik dosya izleme kapalıdır. Terminal yalnızca yerel olayları simüle eder. Gerçek eBPF sürücüsü yüklemez veya merkezi alıcıya veri göndermez.
:::

Kurulan sürümü kontrol edin ve beklenmeyen yükseltmelere karşı sabitlemek isterseniz sürümü pinleyin:

```bash
falco --version
apt-cache policy falco
# Opsiyonel: belirli sürümü kilitlemek için
# sudo apt-get install -y falco=<sürüm>
# sudo apt-mark hold falco
```

:::note[Neden `modern_ebpf`?]
Klasik kernel modülü (`kmod`) her kernel güncellemesinde DKMS derlemesi ve `linux-headers` paketi ister. `modern_ebpf` (CO-RE) ise ek derleyici gerektirmez; [Derleyici Kısıtlama](compilers.md) uygulanan production sunucularda çok daha güvenlidir.
:::

## Yapılandırma ve Özel Kurallar

### 1. Temel Servis Ayarları (`/etc/falco/config.d/local.yaml`)

Ana `/etc/falco/falco.yaml` dosyasının `config_files` listesinde `/etc/falco/config.d` dizinini kontrol edin. [Falco ayarlarında](https://github.com/falcosecurity/falco/blob/master/falco.yaml) `json_output` olayların biçimini, `priority` ise çalıştırılacak kuralların en düşük önem seviyesini belirler. Örnekte `warning` ve daha yüksek önemdeki kurallar etkin kalır.

```bash
sudo install -d -m 755 /etc/falco/config.d

printf '%s\n' 'json_output: true' 'priority: warning' \
  'json_include_output_property: true' 'log_stderr: true' 'log_syslog: true' \
  | sudo tee /etc/falco/config.d/local.yaml > /dev/null

sudo chmod 644 /etc/falco/config.d/local.yaml
```

**Dene** terminalinde `printf` ile başlayan komutu son satırıyla birlikte tek seferde yapıştırın. Editörde aşağıdaki iki satırı kontrol edin. Ardından doğrulama ve yeniden başlatma adımlarını tamamlayın.

```bash
sudo nano /etc/falco/config.d/local.yaml
```

```yaml
json_output: true
priority: warning
```

### 2. Özel Kural ve Gürültü Filtreleme (`/etc/falco/falco_rules.local.yaml`)

`/etc/falco/falco_rules.yaml` paket güncellemelerinde ezilir. Kendi kurallarınızı ve false-positive istisnalarınızı her zaman `/etc/falco/falco_rules.local.yaml` içine yazın:

```yaml
# /etc/falco/falco_rules.local.yaml

# Örnek 1: Production container içinde paket yöneticisi çalıştırılması
- rule: Handbook Package Manager in Container
  desc: Detect apt/apk/yum execution inside a running container
  condition: >
    spawned_process and container and
    proc.name in (apt, apt-get, dpkg, apk, yum, dnf, pip, pip3)
  output: >
    Package manager launched in container (user=%user.name container=%container.name
    image=%container.image.repository process=%proc.name)
  priority: WARNING
  tags: [container, software_mgmt]

# Örnek 2: Bilinen bakım container'ını "Terminal shell in container" kuralından hariç tutma
- list: allowed_debug_containers
  items: []

- rule: Terminal shell in container
  override:
    condition: append
  condition: and not container.name in (allowed_debug_containers)
```

### 3. Özel süreç kuralı ve dar kapsamlı istisna

[Yükleme sırasını](https://falco.org/docs/concepts/rules/default-custom/) `sudo grep -A 3 '^rules_files:' /etc/falco/falco.yaml` ile kontrol edin. Ana kurallar, yerel dosya ve `/etc/falco/rules.d` bu sırada okunmalı. Modern eBPF birimi için etkin `engine.kind` değerini ve yerel kayıt için `stdout_output.enabled` ayarını inceleyin.

Aşağıdaki ek gözlem kuralı konteynerdeki başarılı `reindex` başlangıçlarını yakalar. [`evt.failed`](https://falco.org/docs/reference/rules/supported-fields/) sistem çağrısının sonucunu verir. Önce istisna olmadan staging’de sınayın. Host üzerinde çalışan süreç ve `ENOENT` ile sonuçlanan başlatma denemesi bu kuralı tetiklememeli. İndeksin değiştiğini uygulama kayıtlarından doğrulayın.

```yaml
- rule: Index Refresh
  desc: Track index jobs in containers
  condition: >
    spawned_process and container and proc.name = reindex
    and evt.failed = false
  output: >
    Index job (container=%container.name process=%proc.name)
  priority: WARNING
```

Bakım onayı yalnız `index-lab` içinde `scheduler` tarafından başlatılan çağrıyı kapsıyorsa yukarıdaki kurala şu [istisna bloğunu](https://falco.org/docs/concepts/rules/exceptions/) aynı girintiyle ekleyin.

```yaml
  exceptions:
    - name: approved_index_check
      fields: [container.name, proc.pname]
      comps: [=, =]
      values:
        - [index-lab, scheduler]
```

Her değer çifti tek eşleşmedir. Alan, karşılaştırma ve değer sayıları uyuşmalı. Aynı konteynerde başka üst süreç ve aynı üst süreçle başka konteyner denemeleri hâlâ alarm üretmeli. Bu adlar kimlik doğrulaması sağlamaz. Diğer güvenlik kurallarını koruyun ve bakım sonunda istisnayı kaldırıp tekrar sınayın.

### 4. Servisi Yeniden Başlatmadan Önce Doğrulama (Zorunlu)

Kural veya config hatası Falco'nun başlamasını engeller. Değişiklik sonrası **mutlaka** `--validate` çalıştırın:

```bash
sudo falco --validate /etc/falco/falco_rules.yaml --validate /etc/falco/falco_rules.local.yaml
sudo falco -c /etc/falco/falco.yaml --dry-run
```

`--validate` kural dosyalarını sınar. [`--dry-run`](https://falco.org/docs/reference/daemon/cli-arguments/) ayarlarla birlikte olay işlemeden başlangıcı dener. Otomatik dosya izlemesi açıksa önce izlenen dizin dışında aday kopyalarla çalışın. Adayın başvurduğu yolları da bu kopyalara yönlendirin. Test başarısızsa çalışan yapılandırmayı koruyun.

Doğrulama hatasız geçerse servisi etkinleştirip yeniden başlatın:

```bash
sudo systemctl enable --now falco-modern-bpf
sudo systemctl restart falco-modern-bpf
```

:::tip[Alarm Entegrasyonu]
`journald` loglarını tek başına bırakmayın. Falco olaylarını Slack, Telegram, Prometheus veya Loki'ye aktarmak için [Merkezi Loglama](../how-to/centralized-logging.md) hattına bağlayın veya `falcosidekick` kullanın (Sidekick container'ı da `127.0.0.1` / internal network kuralına uymalıdır).
:::

### 5. Merkezi teslimi doğrulama

Laboratuvarda yalnız loopback üzerinde JSON kabul eden bir aktarıcı mevcut. Aşağıdaki alanları etkin yapılandırmaya bir kez ekleyin. Yolu ve portu kendi aktarıcınızla eşleştirin. Host dışına gönderimde kimliği doğrulanmış TLS kullanın.

```yaml
http_output:
  enabled: true
  url: http://127.0.0.1:2801/events
json_output: true
stdout_output:
  enabled: true
```

Yeni bir test olayını yerel kayıttan ve merkezi aramadan özgün JSON biçiminde alın.

```bash
jq -r '[.time, .rule, .hostname] | @tsv' local.json central.json
```

İki kayıtta aynı zaman, kural ve host görünmeli. HTTP 404 durumunda alıcı yolunu, 202 sonrasında kayıt eksikse kuyruk, indeksleme ve zaman filtresini kontrol edin. Teslim bozulduysa doğrulanmış son çıkış ayarını geri yükleyin. Yerel kanıtı koruyun.

## Sonuç Nasıl Okunur

Falco olaylarında öncelik sırası ve temel alanlar:

- **`CRITICAL` / `ERROR`:** Yüksek olasılıklı ihlal sinyali (ör. container'dan host hassas dosyalarına erişim, beklenmeyen kernel/privilege işlemi). Derhal [Şüpheli Sunucu](../runbooks/suspected-compromise.md) runbook'unu başlatın.
- **`WARNING`:** Şüpheli ama meşru bakım kaynaklı olabilecek davranış (ör. container içinde `apt` veya `sh` çalışması). Değişiklik kaydıyla (change window) doğrulayın.
- **`NOTICE` / `INFO`:** Bilgilendirme amaçlı; production'da gürültüyü azaltmak için `priority: warning` eşiği iyi bir başlangıçtır.
- **Kritik JSON alanları:** `rule` (tetiklenen kural), `output_fields.container.name`, `output_fields.container.image.repository`, `output_fields.proc.cmdline` ve `output_fields.user.name`.

## Verification

```bash
# 1. Sürümü ve depo kaydındaki anahtar yolunu kontrol et
falco --version
grep -q 'signed-by=/usr/share/keyrings/falco-archive-keyring.gpg' /etc/apt/sources.list.d/falcosecurity.list && echo "OK: signed-by"

# 2. Yerel kuralları dayandıkları ana kurallarla birlikte doğrula
sudo falco --validate /etc/falco/falco_rules.yaml --validate /etc/falco/falco_rules.local.yaml

# 3. modern eBPF birimini ve yerel çıktı ayarlarını kontrol et
sudo systemctl is-active falco-modern-bpf
sudo grep -E '^(json_output|priority):' /etc/falco/config.d/local.yaml
```

[`--validate`](https://falco.org/docs/reference/daemon/cli-arguments/) kural dosyalarını denetler. Çıktı biçimi veya önem eşiği değiştiyse izole test makinesinde aynı kuralları yükleyen `sudo falco -c /etc/falco/falco.yaml --dry-run` da başarılı olmalı. Sonrasında alıcıdaki kural, zaman, süreç ve konteyneri yerel olayla karşılaştırın. Staging ortamında `web-maint-1` adında çalışan, root dışı kullanıcılı ve `dpkg` kurulu bir bakım konteyneri varsa aşağıdaki sürüm sorgusu için değişiklik kaydı açın.

```bash
docker exec web-maint-1 dpkg --version
sudo journalctl -u falco-modern-bpf --since '2 minutes ago' -o cat --no-pager \
  | jq -Rr 'fromjson? | select(.rule == "Handbook Package Manager in Container") | [.time, .priority, .output_fields["container.name"], .output_fields["proc.name"]] | @tsv'
```

**Dene** terminalinde son iki dakikadaki her yeni eşleşme için zaman, `Warning`, `web-maint-1` ve `dpkg` bekleyin. Sonuç boşsa önce filtresiz günlüğü inceleyin. Değişiklikten önce üretilen düz metin olaylar JSON filtresinden geçmez.

```bash
sudo journalctl -u falco-modern-bpf --since '2 minutes ago' -o cat --no-pager
```

Servis `active` olmalı. Test penceresinde `web-maint-1` ve `dpkg` değerlerini hem yerel çıktıda hem merkezi alıcıda arayın. Olay görünmüyorsa yerel kuralların yüklenme sırasını, minimum önem seviyesini ve [çıktı kanalını](https://falco.org/docs/concepts/outputs/channels/) doğrulayın. Ham komut satırlarını bildirimlere taşımayın.

## Handbook İlişkisi

- [Trivy (Image Taraması)](trivy.md): Deploy öncesi statik imaj/CVE taraması; Falco ise çalışma anı (runtime) davranış tespitidir. Birbirini tamamlar.
- [Docker Güvenliği (Hardening)](docker.md): Önleyici container sertleştirme kuralları (non-root, `read_only`, `cap_drop`).
- [Docker Bench Security](docker-bench.md): CIS Docker konfigürasyon denetimi.
- [auditd ile Değişiklik Takibi](auditd.md): Host dosya/kimlik değişiklik kaydı; Falco ise container-aware gerçek zamanlı syscall tespitidir.
- [Şüpheli Sunucu ve Yetkisiz Erişim](../runbooks/suspected-compromise.md): `CRITICAL` Falco alarmı geldiğinde izlenecek müdahale prosedürü.
- [Merkezi Loglama](../how-to/centralized-logging.md): Falco JSON olaylarının host dışına güvenli taşınması.
