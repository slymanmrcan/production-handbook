# Kullanıcı Yönetimi

Sunucuda asla `root` kullanıcısı ile gündelik işlem yapmayın. Her yöneticinin kendi kullanıcı hesabı olmalıdır.

## 0. Yönetici Hesap Standardı (Day 0)

Kullanıcı yönetimi sadece "hesap açma" işi değildir. Production host'ta hangi hesap tiplerinin var olacağı baştan tanımlanmalıdır.

Önerilen model:

- **Root:** SSH kapalı, sadece break-glass veya console erişimi için
- **Named admin user:** Her insan operatör için ayrı hesap
- **Deploy / service user:** Otomasyon veya CI/CD için ayrı hesap
- **Restricted user:** Sudo'suz, sınırlı erişimli hesap

### Neden ortak root yerine named admin?

- Audit izi daha temiz olur
- `sudo` log'larında kimin ne yaptığı görünür
- Bir kişi ayrıldığında sadece onun hesabını kapatırsınız
- Ortak hesap anahtarı döndürme derdi azalır

### İsimlendirme önerisi

İnsan hesapları:

- `ali.ops`
- `ayse.sre`
- `mehmet.dev`

Servis veya deploy hesapları:

- `deployer`
- `backupbot`
- `ci-runner`

### Dedicated Admin User Oluşturma

```bash
sudo adduser aliops
sudo usermod -aG sudo aliops
sudo mkdir -p /home/aliops/.ssh
sudo chmod 700 /home/aliops/.ssh
sudo touch /home/aliops/.ssh/authorized_keys
sudo chmod 600 /home/aliops/.ssh/authorized_keys
sudo chown -R aliops:aliops /home/aliops/.ssh
```

Public key'i ekledikten sonra test edin:

```bash
ssh aliops@SUNUCU_IP
sudo whoami
sudo -l
```

Beklenen:

- SSH login çalışmalı
- `sudo whoami` -> `root`
- Kullanıcı root olmadan adminlik yapabiliyor olmalı

## 1. Kullanıcı İşlemleri (Lifecycle)

### Yeni Kullanıcı Ekleme

Sadece kullanıcı değil, home dizini ve varsayılan kabuğu ile birlikte oluşturur.

```bash
adduser yeni_kullanici
```

### Kullanıcı Silme

Kullanıcıyı ve dosyalarını silmek için:

```bash
deluser --remove-home eski_kullanici
```

Silmeden önce düşünülmesi gerekenler:

- Bu kullanıcı bir service account mu?
- Cron veya systemd unit bu kullanıcı ile mi çalışıyor?
- Home dizininde yedeklenmesi gereken veri var mı?

## 2. Yetkilendirme (Gruplar)

### Sudo (Yönetici) Yetkisi

Bir kullanıcıya `sudo` hakkı vermek için onu `sudo` grubuna ekleyin:

```bash
usermod -aG sudo yeni_kullanici
```

Her kullanıcıya sudo vermek doğru değildir. Sudo; insan operatör, on-call ve platform sorumluları ile sınırlı kalmalıdır.

### Docker Yetkisi

Her seferinde `sudo docker` yazmamak için:

```bash
usermod -aG docker yeni_kullanici
```

> Not: `docker` grubuna girmek pratikte root benzeri yetki verir. Bu gruba kullanıcı eklemek, sıradan bir "konfor ayarı" değildir.

## 3. Hesap Güvenliği

### Hesabı Kilitleme (Lock)

Bir personel ayrıldıysa veya şüpheli işlem varsa hesabı silmeden kilitleyebilirsiniz.

```bash
passwd -l hedef_kullanici
passwd -u hedef_kullanici
```

### Shell Erişimini Kapatma

SSH veya interactive shell istemediğiniz hesaplar için:

```bash
sudo usermod -s /usr/sbin/nologin hedef_kullanici
```

Bu yöntem service account'lar için çok değerlidir.

### Parola Değişimi Zorlama

```bash
chage -d 0 hedef_kullanici
```

### Sadece SSH Key

SSH hardening yaptıysanız (`PasswordAuthentication no`), kullanıcı için key tanımlayın:

```bash
su - yeni_kullanici
mkdir .ssh
chmod 700 .ssh
touch .ssh/authorized_keys
chmod 600 .ssh/authorized_keys
nano .ssh/authorized_keys
```

## 4. Kim Kimdir?

Sunucuda şu an kimlerin olduğunu veya geçmişte kimlerin girdiğini görmek için:

```bash
w
last
lastb
```

Ek faydalı kontroller:

```bash
getent passwd
getent group sudo
sudo journalctl _COMM=sudo --since today
```

## 5. Varsayılan Cloud Kullanıcılarını (opc/ubuntu) Kapatma 🛡️

Oracle Cloud (`opc`), AWS (`ubuntu/ec2-user`) gibi sağlayıcılar varsayılan kullanıcılar verir. Güvenlik için bu kullanıcıyı devre dışı bırakıp kendi standardınızı kullanmalısınız.

### Adım 1: Yeni Admin Oluşturun

Önce kendinize bir kullanıcı açın ve sudo verin.

### Adım 2: Test Edin

Yeni terminal açıp yeni kullanıcı ile giriş yapabildiğinizi ve `sudo` komutu çalıştırabildiğinizi doğrulayın. Test etmeden eski kullanıcıyı kapatmayın.

### Adım 3: SSH Erişimini Kısıtlayın (`AllowUsers`)

`/etc/ssh/sshd_config` içine:

```bash
AllowUsers yeni_kullanici baska_admin
```

Sonra:

```bash
sudo sshd -t
sudo systemctl restart ssh
```

### Adım 4: Varsayılan Kullanıcıyı Kilitleyin

Silmek yerine kilitlemek genelde daha güvenlidir:

```bash
sudo usermod -L opc
sudo usermod -s /usr/sbin/nologin opc
```

Artık `opc` veya `ubuntu` ile giriş yapılamaz.

## 6. Kısıtlı Kullanıcı Oluşturma (Geliştirici) 👨‍💻

Bazen ekibe yeni katılan bir geliştiriciye erişim vermeniz gerekir ama yönetici yetkisi vermek istemezsiniz.

### Adım 1: Kullanıcıyı Oluşturun

```bash
sudo adduser mehmet
```

### Adım 2: SSH İzni Verin

`AllowUsers` kullanıyorsanız bu kullanıcıyı da listeye ekleyin:

```bash
AllowUsers admin_user mehmet
```

Uygula:

```bash
sudo sshd -t
sudo systemctl restart ssh
```

### Adım 3: SSH Anahtarını Ekleyin

Kullanıcıya sadece public key verin; parola auth'a dönmeyin.

### Adım 4: Test

```bash
ssh mehmet@sunucu
sudo apt update
```

Beklenen:

```text
mehmet is not in the sudoers file.
```

Bu hatayı alıyorsanız işlem başarılıdır. Kullanıcı giriş yapabilir ama sistem yönetemez.

---

## 7. PAM `faillock` ve `sudo` Loglama { #pam-faillock-sudo-logging }

SSH tarafında [Fail2ban](../security/fail2ban.md) ağ tabanlı kaba kuvveti keser; ancak yerel konsol, `su`, `sudo` veya PAM tabanlı oturumlarda ardışık hatalı parola denemelerini kilitlemek ve tüm yetkili komutları kayıt altına almak için PAM `faillock` ve `sudo` loglama kullanılır.

### PAM `faillock` (Hatalı Giriş Kilitleme)

Ubuntu 22.04/24.04 ve Debian 12'de `pam_faillock` yapılandırması `/etc/security/faillock.conf` üzerinden yönetilir:

```bash
cat <<'EOF' | sudo tee /etc/security/faillock.conf > /dev/null
# 15 dakika içinde 5 başarısız denemede hesabı 15 dakika kilitle
deny = 5
fail_interval = 900
unlock_time = 900
audit
silent
EOF

sudo chmod 644 /etc/security/faillock.conf
```

:::caution[Kilitlenme Koruması]
`even_deny_root` eklemeden önce bulut konsolu (out-of-band) kurtarma erişiminizin çalıştığından emin olun. Kilitlenen bir hesabı kontrol etmek veya açmak için:

```bash
sudo faillock --user aliops
sudo faillock --user aliops --reset
```
:::

### `sudo` Komut ve I/O Loglama

`/etc/sudoers` dosyasını doğrudan düzenlemeyin; drop-in dosyası oluşturup `visudo -cf` ile **mutlaka** doğrulayın:

```bash
cat <<'EOF' | sudo tee /etc/sudoers.d/90-logging > /dev/null
Defaults use_pty
Defaults logfile="/var/log/sudo.log"
Defaults log_input, log_output
Defaults iolog_dir="/var/log/sudo-io/%{user}"
EOF

sudo chmod 440 /etc/sudoers.d/90-logging
sudo visudo -cf /etc/sudoers.d/90-logging
```

- `use_pty`: `sudo` altındaki komutların arka planda terminali ele geçirmesini önler.
- `logfile`: Tüm `sudo` çağrılarını ayrı bir dosyada toplar (`logrotate` ile döndürülmesi önerilir; bkz. [Logrotate](logrotate.md)).
- `log_input, log_output`: Yetkili oturumun girdi/çıktı kaydını `sudoreplay` ile incelenebilir şekilde saklar.

## Ek: Verify Matrix

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| Kullanıcı var mı | `getent passwd aliops` | Kullanıcı kaydı görünmeli |
| Sudo üyeliği | `id aliops` | `sudo` grubu görünmeli |
| Sudo policy | `sudo -l -U aliops` | Beklenen yetki görünmeli |
| SSH key izinleri | `namei -l /home/aliops/.ssh/authorized_keys` | Dizin ve dosya izinleri güvenli olmalı |
| Kilitli hesap durumu | `passwd -S hedef_kullanici` | Hesap durumu okunabilmeli |
| PAM faillock ayarı | `grep -E '^(deny|unlock_time)' /etc/security/faillock.conf` | `deny = 5` ve `unlock_time = 900` görünmeli |
| Sudoers syntax & log | `sudo visudo -cf /etc/sudoers.d/90-logging && sudo tail -n 5 /var/log/sudo.log` | `parsed OK` ve son `sudo` kayıtları görünmeli |
| Son girişler | `last \| head` | Beklenen kullanıcı hareketleri görünmeli |
