# auditd ile Değişiklik Takibi (Linux Audit Framework)

`auditd`, Linux çekirdeğinin yerleşik denetim (audit) alt sistemini kullanarak kritik dosyalara yapılan yazma, yetki değişikliği ve erişim olaylarını gerçek zamanlı kaydeder. Bir olay anında veya şüpheli değişiklikte **"Bu dosyayı kim, hangi process ile ve tam olarak ne zaman değiştirdi?"** sorusuna kanıt üretir.

## Ne Zaman Kullanılır

- Production sunucusunda kimlik (`passwd`/`shadow`), `sudoers`, SSH, Docker ve cron değişikliklerini izlemek istediğinizde
- [Docker Bench](docker-bench.md) `Section 1.1.x` auditd uyarılarını kapatmak istediğinizde
- Bir güvenlik olayında ([Şüpheli Sunucu](../runbooks/suspected-compromise.md)) iz sürmek ve adli (forensic) zaman çizelgesi çıkarmak için
- Birden fazla admin veya otomasyon aracının eriştiği sunucularda hesap verebilirlik (audit trail) gerektiğinde

## Ne İşe Yarar

- Kritik dosya ve dizinlerdeki yazma (`w`) ve öznitelik/izin (`a`) değişikliklerini çekirdek seviyesinde yakalar
- Olayı başlatan gerçek kullanıcıyı (`auid` — `sudo` ile root'a geçilse bile orijinal oturum UID'si), çalışan ikili dosyayı (`exe`) ve zaman damgasını kaydeder
- `ausearch` ve `aureport` ile anahtar (`-k`) bazlı hızlı filtreleme ve özet raporlama sağlar

## Ne İşe Yaramaz

- Yetkisiz dosya değişikliğini **engellemez**; yalnızca tespit ve kayıt (detective control) üretir
- Değişikliğin satır satır içeriğini (diff) saklamaz; dosya bütünlüğü karşılaştırması için [AIDE (FIM)](fim.md) ile birlikte kullanılmalıdır
- Logları otomatik olarak uzak sunucuya taşımaz; saldırganın yerel logları silmesine karşı [Merkezi Loglama](../how-to/centralized-logging.md) ile desteklenmelidir

### AIDE (FIM) ile Farkı

| Özellik | [AIDE (FIM)](fim.md) | `auditd` |
| :------ | :------------------- | :------- |
| **Çalışma Şekli** | Periyodik (cron) hash/snapshot karşılaştırması | Çekirdek (kernel) seviyesinde gerçek zamanlı olay kaydı |
| **Cevapladığı Soru** | **Hangi dosya değişti?** (ve hash/izin farkı) | **Kim, hangi komutla ve ne zaman değiştirdi?** |
| **Kör Noktası** | İki tarama arasında yazılıp silinen değişiklikleri kaçırabilir | Değişiklik içeriğinin (diff) kendisini saklamaz |
| **En İyi Kullanım** | Birlikte: AIDE drift'i yakalar, `auditd` faili ve süreci gösterir | |

## Kurulum (Ubuntu / Debian)

```bash
sudo apt-get update
sudo apt-get install -y auditd audispd-plugins
sudo systemctl enable --now auditd
```

## Yapılandırma

:::tip[Tarayıcıda tek dosyayı izle]
Paketi kurduktan sonra **Dene** ile aşağıdaki dosyayı açın. İçine `-w /etc/ssh/sshd_config -p wa -k ssh_config` yazıp kaydedin. İlk kontrol değişiklik bildirir. Yüklemeden önce yapılan bir `touch` için geriye dönük olay oluşmaz.

```bash
sudo nano /etc/audit/rules.d/50-ssh.rules
sudo augenrules --check
sudo augenrules --load
sudo auditctl -l | grep ssh_config
sudo touch /etc/ssh/sshd_config
sudo ausearch -k ssh_config -i
sudo aureport -k --summary
```

Simülasyon son 100 olayı bellekte tutar. `nano` kayıtlarını, tek bir mutlak yola uygulanan `touch` ve sayısal `chmod` işlemlerini izler. Aşağıdaki şablondaki `x` kuralları listelenir. Sanal terminal süreç başlatma olayı üretmez.
:::

### 1. Denetim Kuralları (`/etc/audit/rules.d/hardening.rules`)

`augenrules`, `/etc/audit/rules.d/` altındaki dosyaları derler. **Dene** içinde aşağıdaki bloğu `EOF` dahil kopyalayıp boş komut alanına yapıştırın. **Enter** dosyayı kaydeder. Etkin kurallar `sudo augenrules --load` adımında değişir.

```bash
cat <<'EOF' | sudo tee /etc/audit/rules.d/hardening.rules > /dev/null
# Mevcut kuralları temizle ve buffer ayarla
-D
-b 8192
-f 1

# 1. Kimlik ve kullanıcı dosyaları
-w /etc/passwd -p wa -k identity
-w /etc/shadow -p wa -k identity
-w /etc/group -p wa -k identity
-w /etc/gshadow -p wa -k identity

# 2. Sudo yetkileri
-w /etc/sudoers -p wa -k sudoers
-w /etc/sudoers.d/ -p wa -k sudoers

# 3. SSH yapılandırması ve yetkili anahtarlar
-w /etc/ssh/sshd_config -p wa -k ssh_config
-w /etc/ssh/sshd_config.d/ -p wa -k ssh_config
-w /root/.ssh/authorized_keys -p wa -k ssh_keys
# Admin kullanıcınız için kullanıcı adını güncelleyin (örnek: deployer)
-w /home/deployer/.ssh/authorized_keys -p wa -k ssh_keys

# 4. Docker daemon ve socket
-w /var/run/docker.sock -p rwxa -k docker_sock
-w /etc/docker/ -p wa -k docker_config
-w /usr/bin/dockerd -p x -k docker_exec

# 5. Cron ve zamanlanmış görevler (kalıcılık tespiti)
-w /etc/crontab -p wa -k cron
-w /etc/cron.d/ -p wa -k cron
-w /etc/cron.daily/ -p wa -k cron
-w /etc/cron.hourly/ -p wa -k cron
-w /etc/cron.weekly/ -p wa -k cron
-w /etc/cron.monthly/ -p wa -k cron
-w /var/spool/cron/crontabs/ -p wa -k cron
EOF
```

:::note[İzin Bayrakları (`-p`)]
`-p wa` yazma (`write`) ve öznitelik/izin (`attribute`) değişikliklerini izler. `/var/run/docker.sock` için `rwxa` kullanmak çok yoğun Docker trafiğinde log hacmini artırabilir; gürültü yüksekse `-p wa` olarak daraltabilirsiniz.
:::

Dosya izinlerini ayarlayın, kuralları derleyip çekirdeğe yükleyin:

```bash
sudo chmod 640 /etc/audit/rules.d/hardening.rules
sudo augenrules --check
sudo augenrules --load
```

:::tip[Kuralları Kilitleme (`-e 2`)]
Kuralların çalışma zamanında kapatılmasını önlemek için testler tamamlandıktan sonra dosyanın en sonuna `-e 2` (immutable mode) ekleyebilirsiniz. Bu mod aktifken kural değiştirmek için sunucunun yeniden başlatılması gerekir; bu yüzden kuralları doğrulamadan eklemeyin.
:::

### 2. Disk Dolmasını Önleme (`/etc/audit/auditd.conf`)

`auditd` logları `/var/log/audit/audit.log` dosyasına yazılır. Kontrolsüz büyüme diski doldurup servis kesintisine yol açabilir. `/etc/audit/auditd.conf` içinde şu değerleri doğrulayın:

```ini
# /etc/audit/auditd.conf (ilgili satırlar)
max_log_file = 20
num_logs = 5
max_log_file_action = ROTATE
space_left = 100
space_left_action = SYSLOG
admin_space_left = 50
admin_space_left_action = SUSPEND
disk_full_action = SUSPEND
```

Bu ayar ile en fazla `5 × 20 MB = 100 MB` audit logu saklanır ve eski dosyalar otomatik döner (`ROTATE`).

Değişiklikten sonra servisi yeniden yükleyin (`auditd` tasarım gereği `systemctl restart` yerine `service` veya `systemctl reload` ile yönetilir):

```bash
sudo systemctl reload auditd
```

## Kullanım (`ausearch` ve `aureport`)

### Anahtar (`-k`) ile Olay Arama

```bash
# SSH config değişikliklerini insan okunur biçimde (-i) listele
sudo ausearch -k ssh_config -i

# Sudoers veya kimlik dosyalarındaki son 24 saatlik olaylar
sudo ausearch -k sudoers --start today -i
sudo ausearch -k identity --start today -i

# Cron ve Docker yapılandırma değişiklikleri
sudo ausearch -k cron -i
sudo ausearch -k docker_config -i
```

### Özet Raporlama (`aureport`)

```bash
# Genel özet (son loglar)
sudo aureport --summary

# Anahtar (key) bazlı olay sayıları
sudo aureport -k --summary

# Başarısız kimlik doğrulama ve dosya erişim özetleri
sudo aureport -au --failed
sudo aureport -f --summary
```

## Bir dosya değişikliğini oturumla eşleştirin

[FIM](fim.md) uyarısındaki yol ile zaman aralığını kullanın. Örnekte `ssh_config` anahtarı önceden tanımlı. Aynı günün başka oturumlarından gelen kullanıcıları birleştirmeyin.

```bash
sudo ausearch -k ssh_config -ts today -f /etc/ssh/sshd_config.d/50-policy.conf -i | grep -E 'type=(SYSCALL|PATH)'
sudo ausearch -a 284 -ts today -i | grep -E 'type=(SYSCALL|PATH)'
```

İlk sonuçtaki olay numarasını ikinci sorguda kullanın. Aynı makine, zaman ve olay numarasına ait PATH ve SYSCALL kayıtlarını birlikte okuyun. `auid` oturumu açan hesabı, `uid` işlemin gerçek kullanıcı kimliğini gösterir. Başarı durumunu, işlemi ve değişiklik onayını karşılaştırın. Bir kullanıcı adı tek başına onay kanıtı sağlamaz.

## Sonuç Nasıl Okunur

`ausearch -k <key> -i` çıktısında en kritik alanlar şunlardır:

- **`time`:** Değişikliğin saniye/milisaniye hassasiyetinde zamanı.
- **`auid` (Audit UID):** Oturumu ilk açan gerçek kullanıcı. Kullanıcı sonradan `sudo su` ile `root` olsa bile `auid` orijinal kullanıcıyı (`deployer`) korur.
- **`uid` / `euid`:** İşlemin o anda hangi yetkiyle çalıştığı (genellikle `root`).
- **`exe` ve `comm`:** Değişikliği yapan ikili dosya (örneğin `/usr/bin/vim`, `/usr/bin/tee`, `/usr/bin/usermod`).
- **`success=yes/no`:** İşlemin başarılı olup olmadığı (`no` başarısız yetkisiz denemeleri gösterebilir).

## Verification

```bash
# 1. Servis aktif mi?
sudo systemctl is-active auditd

# 2. Kurallar derlenmiş ve çekirdeğe yüklenmiş mi?
sudo augenrules --check
sudo auditctl -l | grep -E 'identity|sudoers|ssh_config|docker_config|cron'

# 3. Log boyutu limitleri yapılandırılmış mı?
sudo grep -E '^(max_log_file|num_logs|max_log_file_action)' /etc/audit/auditd.conf

# 4. Canlı tetikleme testi (zararsız dokunma + sorgulama)
sudo touch /etc/ssh/sshd_config
sudo ausearch -k ssh_config --start recent -i | tail -n 15

# 5. Özet rapor çalışıyor mu?
sudo aureport -k --summary
```

Beklenen sonuç:

- `systemctl is-active auditd` çıktısı `active`
- `auditctl -l` çıktısında `identity`, `sudoers`, `ssh_config`, `ssh_keys`, `docker_sock`, `docker_config`, `cron` kuralları listelenir
- `auditd.conf` içinde `max_log_file = 20`, `num_logs = 5` ve `max_log_file_action = ROTATE` görünür
- `touch /etc/ssh/sshd_config` sonrası `ausearch -k ssh_config --start recent -i` ilgili olayı `auid`, `exe=/usr/bin/touch` ve zaman damgasıyla gösterir

## Handbook İlişkisi

- [Dosya Bütünlüğü (AIDE)](fim.md): AIDE dosya değişikliğini, `auditd` ise faili ve zamanı gösterir; birlikte kullanılır.
- [Docker Bench Security](docker-bench.md): `Section 1.1.x` Docker audit kuralları bu sayfadaki kurallarla kapatılır.
- [Şüpheli Sunucu ve Yetkisiz Erişim](../runbooks/suspected-compromise.md): Olay müdahalesi sırasında `ausearch` ve `aureport` temel kanıt kaynağıdır.
- [Merkezi Loglama](../how-to/centralized-logging.md): Audit loglarının host dışına güvenli biçimde aktarılması.
- [Derleyici Kısıtlama](compilers.md): Saldırı sonrası hareket tespiti için `auditd` + loglama katmanı ile tamamlanır.
