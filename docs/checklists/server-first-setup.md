# İlk kurulum kontrol listesi (Day 0)

İlk oturumu açık tutun. Sağlayıcının kurtarma konsolunu ve ikinci bir SSH bağlantısını doğrulamadan erişim ayarlarını değiştirmeyin.

## 1. Kimlik ve erişim

**Dene** oturumunda ilk paket ve hesap hazırlığı yapılmış durumdadır. `ops` hesabının anahtar dosyasını içerik göstermeden inceleyin.

```bash
id ops
stat -c '%U %a %n' /home/ops/.ssh /home/ops/.ssh/authorized_keys
test -s ~/.ssh/authorized_keys
echo $?
sudo sshd -t
echo $?
```

İki denetim de `0` ile bitmeli. İlk sonuç dosyanın dolu olduğunu, ikincisi yapılandırmanın denetimden geçtiğini gösterir. Gerçek sunucuda parmak izini güvenilir kayıtla ve ikinci bağlantıyı [kurulum betiğindeki teslim adımlarıyla](../scripts/library/bootstrap.md) doğrulayın.

| İşlem         | Komut                                           | Doğrulama                                                          |
| :------------ | :---------------------------------------------- | :-------------------------------------------------------------------------- |
| **Paketler**    | `sudo apt update` ve planı inceleyerek `sudo apt upgrade`             | `apt list --upgradable` çıktısında kalan her güncellemenin neden beklediğini belirleyin.                    |
| **Makine adı**  | `sudo hostnamectl set-hostname <name>`               | `hostname` komutu yeni ismi dönmeli.                                        |
| **Dil**    | `sudo update-locale LANG=C.UTF-8`     | Yeni oturumda `locale` çıktısında `LANG=C.UTF-8` görünmeli.                               |
| **Yönetici** | Hesap yoksa `sudo adduser ops && sudo usermod -aG sudo ops` | `getent group sudo` çıktısında `ops` görünmeli.                        |
| **SSH anahtarı** | Konsoldan doğrulanmış açık anahtarı `ops` için ekleyin. | `ssh -o PreferredAuthentications=publickey ops@<IP>` geçerli portta başarılı olmalı. |
| **Yetki testi** | Yeni `ops` oturumunda `sudo -k && sudo -v && sudo -l` | Yerel doğrulama ve yönetici yetkileri çalışmalı. Hata varsa geçişi durdurun ve konsolu açık tutun. |
| **Saat Senkronu** | `sudo timedatectl set-ntp true`                  | `timedatectl show --property=NTPSynchronized --value` için `yes` olmalı.      |

## 2. SSH erişimini sınırlandırın

`/etc/ssh/sshd_config` ile dahil edilen dosyaları birlikte inceleyin. `Match` kuralları varsa bağlantının kullanıcı ve adres bilgilerini `sudo sshd -T -C user=ops,host=client.example.org,addr=203.0.113.10` ile ayrıca sınayın. Örnekteki değerleri gerçek istemci bilgileriyle değiştirin.

| Parametre                | Değer  | Neden?                               | Doğrulama |
| :----------------------- | :----- | :----------------------------------- | :--------- |
| `PermitRootLogin`        | `no`   | Doğrudan root girişini engeller.    | `sudo sshd -T \| grep -E '^permitrootlogin no$'` çıktısı dönmeli. |
| `PasswordAuthentication` | `no`   | Parola yöntemini kapatır. Klavye etkileşimli girişi ayrıca denetleyin.                | `sudo sshd -T \| grep -E '^passwordauthentication no$'` çıktısı dönmeli. |
| `KbdInteractiveAuthentication` | Yalnız anahtarlı profilde `no` | PAM üzerinden klavye etkileşimli yolu kontrol eder. | `sudo sshd -T \| grep '^kbdinteractiveauthentication '` sonucunu etkin profille karşılaştırın. [İkinci faktör](../security/2fa.md) kullanıyorsanız o profilin koşullarını sınayın. |
| `PubkeyAuthentication`   | `yes`  | Açık anahtarla girişe izin verir.          | `sudo sshd -T \| grep -E '^pubkeyauthentication yes$'` çıktısı dönmeli. |
| `PermitEmptyPasswords`   | `no`   | Boş parolayla girişi engeller.       | `sudo sshd -T \| grep -E '^permitemptypasswords no$'` çıktısı dönmeli. |
| `Port` | Örnekte `22` | Portu değiştirmek isteğe bağlıdır. | `sudo sshd -T \| grep '^port '` ile yapılandırmayı, `sudo ss -ltnp` ile gerçek dinleyiciyi kontrol edin. |
| `AllowUsers` | Gerekiyorsa izinli hesaplar | Liste dışında kalan yönetici hesapları da erişimi kaybeder. | `sudo sshd -T \| grep '^allowusers '` çıktısını onaylı listeyle karşılaştırın. Kural yoksa bu satır görünmez. |

[SSH rehberinde](../security/ssh.md) anlatılan etkin ayarları ve `ssh.socket` durumunu denetleyin. `sudo sshd -t` başarısızsa önceki dosyayı geri yükleyin ve denetimi yineleyin. Yeni bağlantı doğrulanana kadar eski erişim kuralını koruyun.

## 3. Güvenlik duvarı

**Dene** oturumunda [UFW](https://documentation.ubuntu.com/server/how-to/security/firewalls/) başlangıçta kapalıdır. Örnekte yönetim adresi `203.0.113.10`, çalışan SSH portu `22` ve çıkış politikası izinlidir. Gerçekte önce kaynak IP adresinizi, SSH portunuzu ve sağlayıcı kurallarını kontrol edin. Mevcut kurallar varsa [UFW rehberini](../security/firewall.md) izleyin.

```bash
sudo apt install ufw
sudo ss -ltnp
sudo ufw status verbose
sudo ufw allow from 203.0.113.10 to any port 22 proto tcp
sudo ufw default deny incoming
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw show added
```

Yalnızca web trafiği kabul edecek sunucuda 80 ve 443 izinlerini ekleyin. Yönetim izni eksikse etkinleştirmeyin.

```bash
sudo ufw enable
sudo ufw status verbose
sudo ufw status numbered
```

`active`, gelen bağlantılar için `deny` ve SSH satırında kısıtlı kaynak beklenir. İkinci bağlantı başarısızsa açık oturumdan doğru kaynak ve port için izin ekleyin. Erişimi doğrulayıp hatalı kuralı güncel numarasıyla kaldırın.

:::tip[Admin Erişimini VPN Arkasına Alın]
SSH ve admin panellerini public internetten tamamen gizlemek için [WireGuard VPN](../security/wireguard.md) kurup SSH'ı yalnızca `wg0` arayüzünden açın.
:::

## 4. Sistemi güvenli hâle getirin

| Ayar            | Dosya/Komut                                                         | Doğrulama                                                                |
| :-------------- | :------------------------------------------------------------------ | :-------------------------------------------------------------------- |
| **Saat dilimi**    | `sudo timedatectl set-timezone UTC`                                      | `timedatectl show --property=Timezone --value` için `UTC` olmalı.       |
| **Çekirdek ayarları** | `sysctl vm.swappiness` | Değeri iş yükü ölçümleriyle karşılaştırın. [Swap rehberini](../how-to/swap.md) inceleyin. |
| **Otomatik güncelleme** | `sudo apt install unattended-upgrades`                                   | `apt-config dump \| grep Periodic` ile sıklığı, `systemctl status apt-daily-upgrade.timer` ile zamanlayıcıyı doğrulayın.              |
| **Fail2Ban**    | `sudo apt install fail2ban`                                              | `sudo fail2ban-client status sshd` ile SSH korumasını doğrulayın. Engellenen IP sayısı sıfır olabilir. |
| **Auditd**      | `sudo apt install auditd` ([auditd](../security/auditd.md))              | `systemctl is-active auditd` için `active` ve `sudo auditctl -l` kuralları listelemeli. |
| **Günlükler** | `journalctl --disk-usage`                                        | Disk tüketimini sınırlarla karşılaştırın. `journalctl -p err -b` ile son açılıştaki hataları inceleyin. |
| **Başarısız birimler** | `systemctl --failed`                                               | `0 loaded units listed` veya bilinçli istisnalar görünmeli.           |

## 5. Docker altyapısı

Docker kullanacaksanız kurulumu tamamladıktan sonra bu kontrolleri yapın.

```bash
systemctl is-active docker
stat -c '%U %G %a' /var/run/docker.sock
sudo docker ps
systemctl --failed
```

Örnekte `ops` Docker grubunda değildir. `sudo` ile yapılan denetimi normal kullanıcının yetkisiyle karıştırmayın. [Soket ve grup denetimini](../scripts/library/audit.md) kaydedin.

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| **Docker servisi** | `systemctl is-active docker` | `active` dönmeli. |
| **Docker sürümü** | `sudo docker version --format '{{.Server.Version}}'` | Sunucunun Docker Engine sürümü görünmeli. |
| **Compose eklentisi** | `docker compose version` | Compose v2 eklentisinin sürümü görünmeli. |
| **Grup üyeliği** | `id ops` | `sudo` üyeliğini doğrulayın. Otomatik `docker` üyeliği vermeyin. [CI hesabını](../how-to/cicd-deploy.md) ayrı tutun. |
| **Soket izinleri** | `stat -c '%U %G %a' /var/run/docker.sock` | Genelde `root docker 660` benzeri dar izinler görünmeli. |
| **Docker CIS Denetimi** | [Docker Bench](../security/docker-bench.md) | `daemon.json` ve runtime kontrolleri doğrulanmış olmalı. |

## 6. Yeniden başlatma sonrası kontroller

| Adım | Komut / İşlem | Beklenen Sonuç |
| :--- | :------------ | :------------- |
| **Yeniden başlatma** | Gerekiyorsa bakım penceresinde `sudo reboot` | Sunucu yeniden açılmalı. |
| **Açılış zamanı** | `who -b` | Son açılış bakım zamanıyla eşleşmeli. |
| **Uptime** | `uptime` | Yük ortalamasını işlemci sayısı ve olağan değerlerle karşılaştırın. |
| **SSH bağlantısı** | Yönetim bilgisayarından doğrulanmış portla `ssh -p <port> ops@<IP>` | Yeni oturumda `sudo -k && sudo -v` başarılı olmalı. |
| **Hata günlüğü** | `journalctl -p err -b --no-pager` | Açılışta kritik servis hatası olmamalı. |
| **Docker Test** | `sudo docker ps` | Hata vermeden çalışmalı. |
| **Güvenlik duvarı** | `sudo ufw status verbose` | Yeniden başlatma sonrasında `active` görünmeli. |

**Teslim kararı** — Yeni oturum, sudo, saat veya beklenen dinleyiciler doğrulanamıyorsa Day 1'e geçmeyin. Konsoldan son çalışan dosya ve kuralları geri alın. `sudo sshd -t` geçtikten sonra [SSH geçişini](../security/ssh.md) tekrarlayın. Kurulum zamanı, yönetim kaynağı ve sonuçları sırları ayıklayarak kaydedin.
