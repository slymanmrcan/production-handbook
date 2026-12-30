# AppArmor (Mandatory Access Control — MAC)

**AppArmor**, Ubuntu ve Debian sistemlerde Linux çekirdeği (LSM — Linux Security Modules) seviyesinde çalışan bir **Mandatory Access Control (MAC)** mekanizmasıdır. Standart Unix dosya izinlerinden (`chmod`/`chown` — DAC) bağımsız olarak, her binary'nin veya container'ın hangi dosya yollarına erişebileceğini, hangi ağ soketlerini açabileceğini ve hangi Linux yeteneklerini (`capabilities`) kullanabileceğini **profil bazlı** sınırlar.

Bir servis veya container ele geçirilse bile (örneğin `root` olsa dahi), üzerinde aktif bir AppArmor profili varsa profilin izin vermediği `/etc/shadow`, `/proc/sysrq-trigger` veya kritik host yollarına erişemez.

## Ne Zaman Kullanılır

- Ubuntu `22.04/24.04 LTS` ve Debian `12` sunucularda host ve Docker katmanında derin savunma (defense-in-depth) kurulurken
- [Docker Bench (CIS)](docker-bench.md) taramasında **CIS 5.1** (`Ensure that, if applicable, an AppArmor Profile is enabled`) maddesi `WARN` verdiğinde
- Container'ların varsayılan `docker-default` profili ile çalıştığını doğrulamak veya hassas servisler için dar özel profil uygulamak gerektiğinde

## Ne İşe Yarar

- Host servislerini (Nginx, PostgreSQL, rsyslog, sshd vb.) ve Docker container'larını (`docker-default`) kernel seviyesinde sınırlar
- Profil ihlallerini `enforce` modunda anında engeller, `complain` modunda ise servisi kesmeden loglayarak güvenli profil geliştirme imkânı sunar
- `auditd` veya `journalctl -k` üzerinden `apparmor="DENIED"` kayıtlarıyla yetkisiz dosya/capability denemelerini görünür kılar

## Ne İşe Yaramaz

- Ağ katmanında firewall ([UFW](firewall.md)) veya container ağ izolasyonu ([Docker Gateway](docker-gateway.md)) yerine geçmez
- İmaj içi paket zafiyetlerini ([Trivy](trivy.md)) veya uygulama mantığı hatalarını kapatmaz
- Kernel modülü kapalıysa veya container `apparmor=unconfined` ile başlatıldıysa koruma sağlamaz

---

## 1. Kurulum ve Durum Kontrolü (`aa-status`)

Ubuntu LTS sistemlerde AppArmor varsayılan olarak kuruludur. Yönetim araçları (`aa-enforce`, `aa-complain`, `aa-logprof`) ve ek profiller için `apparmor-utils` paketini kurun:

```bash
sudo apt-get update
sudo apt-get install -y apparmor apparmor-utils apparmor-profiles
sudo systemctl enable --now apparmor
```

Debian `12` üzerinde AppArmor kernel tarafında aktif değilse `/etc/default/grub` içinde `GRUB_CMDLINE_LINUX` satırına `apparmor=1 security=apparmor` ekleyin, ardından `sudo update-grub` çalıştırıp sunucuyu yeniden başlatın.

Mevcut durumu `aa-status` ile inceleyin:

```bash
sudo aa-status
```

Örnek çıktı yapısı:

```text
apparmor module is loaded.
42 profiles are loaded.
40 profiles are in enforce mode.
   /usr/sbin/tcpdump
   docker-default
   ...
2 profiles are in complain mode.
5 processes have profiles defined.
5 processes are in enforce mode.
0 processes are in complain mode.
0 processes are unconfined but have a profile defined.
```

:::tip[`unconfined but have a profile defined` Uyarısı]
Eğer bir servis için profil yüklü olmasına rağmen süreç `unconfined` görünüyorsa, o servis AppArmor profili yüklenmeden önce başlatılmıştır. İlgili servisi `sudo systemctl restart <servis>` ile yeniden başlatarak profile bağlayın.
:::

---

## 2. `enforce` ve `complain` Modları

AppArmor profilleri iki temel çalışma moduna sahiptir:

| Mod | Davranış | Ne Zaman Kullanılır |
| :--- | :--- | :--- |
| **`enforce`** | Profil dışındaki tüm dosya/ağ/capability erişimlerini **engeller** ve `DENIED` logu yazar | Production'da standart ve zorunlu mod |
| **`complain`** | Erişimi **engellemez**, yalnızca `ALLOWED` (complain) logu üretir | Yeni veya özelleştirilmiş profili canlıya almadan önce test ederken |

### Mod Değiştirme Komutları

```bash
# Bir profili production için enforce moduna al
sudo aa-enforce /etc/apparmor.d/usr.sbin.nginx

# Yeni bir profili servisi kesmeden gözlemlemek için complain moduna al
sudo aa-complain /etc/apparmor.d/usr.sbin.nginx

# Loglanan olaylardan profil kurallarını etkileşimli güncelle
sudo aa-logprof
```

**Dene** içinde örnek Nginx profili hazırdır. Mod değişikliklerini `sudo aa-status` ile izleyin ve deneme sonunda profili tekrar `enforce` moduna alın. `sudo aa-logprof` yalnızca aşağıdaki portal olayına ait öneriyi gösterir. Kuralı otomatik olarak kaydetmez.

:::caution[Profilden Kaçınmayın (`aa-disable`)]
Bir servis AppArmor yüzünden hata verdiğinde ilk refleks olarak `aa-disable` ile profili tamamen kapatmayın. Önce `journalctl -k | grep -i apparmor` (veya `/var/log/audit/audit.log`) üzerinden `DENIED` satırını okuyun, gerekirse geçici olarak `aa-complain` + `aa-logprof` ile yalnızca eksik izni dar kapsamda ekleyin ve tekrar `aa-enforce` moduna dönün.
:::

### `DENIED` Kayıtlarını Okuma

```bash
# Kernel ring buffer / journald üzerinden son AppArmor engellemeleri
sudo journalctl -k --since "1 hour ago" | grep -i 'apparmor="DENIED"'

# auditd aktifse audit loglarından süzme
sudo ausearch -m AVC -ts recent 2>/dev/null || true
```

---

## 3. Docker ve `docker-default` Profili (CIS 5.1 Karşılığı)

Docker Engine, AppArmor etkin bir Ubuntu/Debian host'ta `docker-default` adlı yerleşik profili otomatik olarak üretir ve tüm container'lara **enforce** modunda uygular. Bu profil container içinden `/proc/sysrq-trigger`, `/proc/kcore`, ham disk mount (`mount`) ve kritik `/sys` yazma işlemlerini engeller.

### 3.1. `docker-bench-security` CIS 5.1 Karşılığı

[Docker Bench Security](docker-bench.md) çalıştırıldığında **5.1 — Ensure that, if applicable, an AppArmor Profile is enabled** maddesi her çalışan container'ın `.AppArmorProfile` alanını denetler:

- **PASS:** Container `docker-default` veya özel bir AppArmor profiliyle çalışıyor.
- **WARN:** Host üzerinde AppArmor kapalı/eksik, `apparmor_parser` bulunamıyor veya container `security_opt: ["apparmor=unconfined"]` ile başlatılmış.

### 3.2. Çalışan Container'ların Profilini Kontrol Etme

```bash
docker ps -q | xargs -r docker inspect --format '{{.Name}} -> {{.AppArmorProfile}}'
```

Beklenen çıktı her container için `docker-default` (veya kendi tanımladığınız özel profil adı) olmalıdır; `unconfined` veya boş string görmemelisiniz.

### 3.3. Compose'da Açık Profil Tanımı ve Yasaklı Desen

Docker varsayılan olarak `docker-default` uygular; bunu Compose dosyasında açıkça belgeleyebilir veya daha dar bir özel profil atayabilirsiniz:

```yaml
services:
  app:
    image: ghcr.io/org/myapp:sha-a1b2c3d4e5f6
    security_opt:
      - no-new-privileges:true
      - apparmor=docker-default
    cap_drop:
      - ALL
```

:::caution[`apparmor=unconfined` Yasaktır]
`security_opt: ["apparmor=unconfined"]` tanımı container üzerindeki MAC korumasını tamamen kaldırır ve **CIS 5.1** denetiminden kalmanıza yol açar. Production Compose dosyalarında **asla** kullanmayın.
:::

### 3.4. Özel Container Profili Yükleme (İleri Seviye)

Standart `docker-default` ötesinde, örneğin belirli bir container'ın `/bin/sh` veya ağ ham soketlerini tamamen yasaklamak için özel bir profil yazıp çekirdeğe yükleyebilirsiniz:

```bash
# /etc/apparmor.d/containers/docker-myapp-strict
cat <<'EOF' | sudo tee /etc/apparmor.d/containers/docker-myapp-strict > /dev/null
#include <tunables/global>

profile docker-myapp-strict flags=(attach_disconnected,mediate_deleted) {
  #include <abstractions/base>

  network inet tcp,
  network inet6 tcp,
  deny network raw,
  deny network packet,

  file,
  umount,

  deny @{PROC}/* w,
  deny @{PROC}/{[^1-9],[^1-9][^0-9],[^1-9s][^0-9y][^0-9s],[^1-9][^0-9][^0-9][^0-9]*}/** w,
  deny /sys/[^f]*/** wklx,
  deny /sys/f[^s]*/** wklx,
  deny /sys/fs/[^c]*/** wklx,
  deny /sys/fs/c[^g]*/** wklx,
  deny /sys/fs/cg[^r]*/** wklx,
  deny mount,
}
EOF

# Profili doğrula ve çekirdeğe yükle
sudo apparmor_parser -r -W /etc/apparmor.d/containers/docker-myapp-strict
```

Ardından Compose servisinde `security_opt: ["apparmor=docker-myapp-strict"]` ile kullanabilirsiniz.

---

## Verification

**Dene** ile örnek portalın tema dosyasını kontrol edin. İlk istek `403` döner. Günlükte engellenen yolu bulun. Yerel ek dosyasına yalnızca aşağıdaki okuma iznini kaydedin.

```bash
curl -I https://portal.example.com/theme/main.css
sudo journalctl -k -g 'main.css' -n 1 --no-pager
sudo nano /etc/apparmor.d/local/opt.portal.bin.portal
```

Profil adı `/opt/portal/bin/portal` ise ana profilin `local/opt.portal.bin.portal` ekini içerdiğini doğrulayın. Onaylanan okuma yalnız tek CSS dosyası içinse yerel ek şu kuralla sınırlı kalmalı.

```text
/srv/theme/main.css r,
```

[Ayrıştırıcıyla](https://manpages.ubuntu.com/manpages/noble/man8/apparmor_parser.8.html) yerel eki içeren ana profili önce yüklemeden sınayın.

```bash
sudo apparmor_parser -Q /etc/apparmor.d/opt.portal.bin.portal &&
  sudo apparmor_parser -r /etc/apparmor.d/opt.portal.bin.portal
sudo aa-status | grep portal
curl -I https://portal.example.com/theme/main.css
```

Profili enforce modunda tutun. Yeni isteğin başarılı olduğunu ve izinsiz yazma için kural eklenmediğini denetleyin. Geri dönüşte önceki yerel eki geri yükleyip aynı doğrulamayı tekrarlayın.

```bash
# 1. Çekirdekte AppArmor etkin mi?
aa-enabled && echo "OK: AppArmor enabled"

# 2. Servis aktif ve profiller enforce modunda mı?
sudo systemctl is-active apparmor
sudo aa-status | head -n 15

# 3. docker-default profili yüklü mü?
sudo aa-status | grep -w 'docker-default'

# 4. Tüm çalışan container'lar AppArmor profili ile mi çalışıyor? (unconfined olmamalı)
docker ps -q | xargs -r docker inspect --format '{{.Name}} -> {{.AppArmorProfile}}'

# 5. Docker Bench CIS 5.1 kontrolü (kuruluysa)
test -x /opt/security-tools/docker-bench-security/docker-bench-security.sh &&
  (cd /opt/security-tools/docker-bench-security && sudo ./docker-bench-security.sh -c check_5_1)
```

Beklenen sonuç:

- `aa-enabled` çıktısı `Yes` ve `exit 0` döner.
- `systemctl is-active apparmor` çıktısı `active` olur.
- `aa-status` içinde `docker-default` profili `enforce` listesinde görünür.
- Çalışan hiçbir container `unconfined` veya boş profil dönmez.
- `docker-bench-security.sh -c check_5_1` çıktısı `[PASS] 5.1 - Ensure that, if applicable, an AppArmor Profile is enabled` verir.

---

## Handbook İlişkisi

- [Docker Bench (CIS)](docker-bench.md): **CIS 5.1** AppArmor uyarısının denetim kaynağı ve tam Docker CIS kontrol listesi.
- [Docker Güvenliği (Hardening)](docker.md): `cap_drop`, `no-new-privileges`, `read_only` ve `seccomp` ile AppArmor'ı tamamlayan container sertleştirme katmanı.
- [auditd ile Değişiklik Takibi](auditd.md): AppArmor `AVC` / `DENIED` olaylarının kalıcı loglanması.
- [Kernel Hardening (Sysctl)](sysctl.md): Kernel ağı ve bellek parametreleriyle host sertleştirmesi.
- [Falco (Container Runtime)](falco.md): AppArmor'ın önleyici (MAC) katmanını canlı davranış tespitiyle tamamlar.
