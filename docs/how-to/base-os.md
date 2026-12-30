# İlk bağlantı ve temel sistem { #temel-os-kurulumu }

Yeni bir Ubuntu veya Debian sunucusunda önce doğru makineye bağlandığınızı doğrulayın. Ardından güncellemeleri, kişisel yönetici hesabını ve saat eşitlemesini hazırlayın. **Dene** oturumu bir Ubuntu 24.04 yönetim konsoludur. Örnek adresleri, makine adlarını ve sürümleri kendi envanterinizle değiştirin.

## 1. İlk bağlantı (SSH) { #1-ilk-baglant-ssh }

İlk komutu kendi bilgisayarınızda çalıştırın. Sağlayıcının verdiği başlangıç hesabını kullanın. Sunucunun anahtar parmak izini sağlayıcı konsolu gibi bağımsız bir kanaldan doğrulayın. Beklenmeyen değişiklikte bağlantıyı durdurun.

```bash
ssh KULLANICI@SUNUCU_IP
```

Özel port için `-p PORT`, farklı kimlik dosyası için `-i ANAHTAR_DOSYASI` kullanın. Dene karşılama metnini gösterir. Gerçek SSH bağlantısı açmaz.

```bash
whoami
hostnamectl --static
cat /etc/os-release
uname -r
ip -br a
```

Hesap, adres veya dağıtım beklediğinizden farklıysa devam etmeyin. Erişim ayarlarını değiştirirken ilk oturumu ve sağlayıcının kurtarma konsolunu açık tutun.

## 2. İlk güncelleme

Önce geri yüklenebilir bir yedek ve bakım penceresi hazırlayın. APT dizinini yenilemek kurulu paketleri değiştirmez. [Paket yönetimi](package-management.md) rehberindeki planı inceleyin. Ubuntu 24.04'te APT'nin çağırdığı `needrestart` etkilenen servisleri otomatik olarak yeniden başlatabilir.

```bash
sudo apt update
apt list --upgradable
sudo apt upgrade
```

`apt upgrade` kurulu paketleri kaldırmadan yükseltir. `full-upgrade` gerekirse paket kaldırabilir. Planı incelemeden otomatik onay vermeyin. Bekleyen paketlerin nedenini araştırın.

```bash
sudo apt install needrestart
sudo needrestart -r l
test -f /var/run/reboot-required && cat /var/run/reboot-required || echo "reboot not required"
systemctl --failed
```

`-r l` yalnız listeleme yapar. Yeniden başlatma işareti her dağıtımda üretilmez. Çekirdek sürümünü ve servisleri ayrıca kontrol edin. Başarısız servis varsa [servis kesintisi prosedürüne](../runbooks/service-down.md) geçin.

## 3. Kişisel yönetici hesabı

`aliops` insan yöneticidir. Otomasyon için [ayrı ve kısıtlı bir hesap](cicd-deploy.md) kullanın. Gerçek `adduser` etkileşimlidir. Dene parola toplamaz.

```bash
sudo adduser aliops
sudo usermod -aG sudo aliops
id aliops
groups aliops
sudo mkdir -p /home/aliops/.ssh
sudo chmod 700 /home/aliops/.ssh
sudo touch /home/aliops/.ssh/authorized_keys
sudo chmod 600 /home/aliops/.ssh/authorized_keys
sudo chown -R aliops:aliops /home/aliops/.ssh
sudo nano /home/aliops/.ssh/authorized_keys
```

Yalnız bu kişiye ait doğrulanmış **açık anahtarı** yeni satıra yapıştırın. Root hesabının tüm anahtarlarını kopyalamayın. Dene içinde yalnızca şu geçersiz örnek anahtarı kullanın.

```text
ssh-ed25519 SIMULATED-PUBLIC-KEY aliops@workstation
```

```bash
sudo ls -ld /home/aliops/.ssh /home/aliops/.ssh/authorized_keys
```

Dizin `700`, dosya `600` ve sahibi `aliops` olmalı. İkinci bir terminalden bağlanın. İlk komut başarısızsa sonraki komutları eski oturumda çalıştırıp sonucu yeni hesap için kanıt saymayın.

```bash
ssh aliops@SUNUCU_IP
whoami
sudo whoami
sudo -l
```

Sırasıyla `aliops` ve `root` görmelisiniz. Dene aynı sayfada kullanıcı değiştirir. `exit` ile önceki sanal oturuma dönebilirsiniz.

## 4. SSH erişimini sınırlandırın

Önce açık anahtarla giriş ve yerel `sudo` doğrulamasını tamamlayın. [OpenSSH](https://ubuntu.com/server/docs/how-to/security/openssh-server/) ayarlarında dahil edilen dosyaların önceliğini kontrol edin. Aşağıdaki kesit Dene içindeki servis moduna aittir. Gerçekte etkin portu koruyun.

```bash
sudo cp -n /etc/ssh/sshd_config /root/sshd_config.before
sudo cat /root/sshd_config.before
sudo nano /etc/ssh/sshd_config
```

```text
Port 22
PermitRootLogin no
PasswordAuthentication no
PermitEmptyPasswords no
```

```bash
sudo sshd -t && sudo systemctl reload ssh
sudo ss -lntp
```

Sözdizimi denetimi giriş yetkisini sınamaz. Gerçekte `sudo sshd -T` ile etkin değerleri ve ikinci bir bağlantıyla girişi doğrulayın. Başarısızsa açık konsoldan yedek dosyayı geri yükleyin ve aynı denetimli yüklemeyi yineleyin. Port değişikliği için önce [UFW](../security/firewall.md) ve [SSH servis veya soket adımlarını](../security/ssh.md) izleyin. Eski kuralı ancak yeni bağlantı çalışınca kaldırın.

## 5. Makine adı, saat ve dil

### Makine adı

Envanterdeki adı kullanın. Aşağıdaki örnekte `web-01` adı `prod-api-01` olarak değişir. Cloud-init tarafından yönetilen dosyalarda kalıcı değişikliği kaynağında yapın.

```bash
hostnamectl --static
sudo hostnamectl set-hostname prod-api-01
sudo nano /etc/hosts
```

Dene içinde `127.0.1.1` satırındaki eski adı değiştirin. Diğer satırları koruyun.

```text
127.0.1.1 prod-api-01
```

```bash
hostnamectl
hostnamectl --static
getent hosts "$(hostname)"
```

Son komut eşleşme bulamazsa dosyayı ve ad çözümlemeyi kontrol edin. Sorun sürerse eski makine adını ve eşlemesini birlikte geri alın.

### Saat dilimi ve eşitleme

Sunucuda UTC kullanmak farklı bölgelerden gelen günlükleri karşılaştırmayı kolaylaştırır. Yerel saati uygulama veya arayüz katmanında gösterebilirsiniz.

```bash
timedatectl
sudo timedatectl set-timezone UTC
sudo timedatectl set-ntp true
timedatectl status
timedatectl show --property=Timezone --value
timedatectl show --property=NTPSynchronized --value
date -u
```

Saat diliminin `UTC` olması eşitleme yapıldığını göstermez. İlk eşitleme zaman alabilir. `NTPSynchronized` değeri `yes` olana kadar kaynakları ve ağ erişimini kontrol edin.

### Chrony ile kaynak doğrulaması { #chrony }

Kimliği doğrulanmış zaman kaynağı gerekiyorsa [Chrony ve NTS](https://ubuntu.com/server/docs/how-to/networking/chrony-client/) seçeneklerini değerlendirin. Aynı anda iki zaman istemcisi çalıştırmayın. Gerçekte etkin kaynakları, `confdir` ayarını ve mevcut hizmeti kontrol edin. Paket değişimi önceki istemciyi kaldırabilir.

```bash
sudo apt install chrony
systemctl is-active chrony
chronyc sources -v
chronyc authdata
sudo nano /etc/chrony/conf.d/nts.conf
```

Dene yalnızca boş dosyayı ve aşağıdaki örnek kaynağı tanır. Gerçek kaynak seçimi ağ erişimi, sertifika denetimi ve diğer kaynaklara bağlıdır.

```text
server time.cloudflare.com iburst nts
```

Kaydetmek mevcut daemon ayarını değiştirmez. Önce `chronyc authdata` ile eski duruma bakın, ardından yükleyin.

```bash
sudo systemctl restart chrony
chronyc tracking
chronyc sources -v
chronyc authdata
```

[Chronyc kılavuzuna](https://chrony-project.org/doc/4.5/chronyc.html) göre seçilen kaynağı `^*` ile bulun ve **aynı** kaynağın kimlik doğrulama modunu kontrol edin. Yalnızca listede `NTS` görünmesi yeterli değildir. Dene eşitleme sonrası örnek ölçümleri gösterir. Başarısızlıkta eski kaynak dosyasını geri yükleyip servisi ve seçili kaynağı tekrar denetleyin.

### Dil ve karakter kümesi

```bash
sudo update-locale LANG=C.UTF-8
cat /etc/default/locale
localectl status
locale
```

`locale` açık oturumun değerlerini gösterir. Yeni varsayılanı sonraki oturumda kontrol edin. `LC_ALL` tüm kategorileri geçersiz kıldığı için yalnız gerektiğinde komut bazında kullanın.

## 6. Temel araçlar ve kaynaklar

```bash
sudo apt install curl git jq htop nano tree
command -v htop
lsb_release -a
lscpu
free -h
df -h
uptime
top -b -n 1 | head -n 20
```

Gerçek terminalde `htop` etkileşimlidir. Dene tek ölçüm için `top` özetini verir. Yükü işlemci sayısıyla, bellek kullanımını `available` ile ve disk kullanımını bağlama noktalarıyla karşılaştırın.

## 7. Kaynakları sınırlı sunucular

```bash
cat /proc/sys/vm/swappiness
systemctl list-unit-files --state=enabled
journalctl --disk-usage
```

Ölçüm yapmadan çekirdek parametrelerini veya servisleri değiştirmeyin. Gerekiyorsa [swap](swap.md), [servis temizliği](../security/services.md) ve [çekirdek ayarları](../security/sysctl.md) rehberlerinden ilgili adımı seçin.

## 8. Güncellemeler ve teslim kontrolü

[Otomatik güvenlik güncellemelerinde](../security/updates.md) paket kaynaklarını ve günlük sıklığı doğrulayın. Üretim öncesi [ilk kurulum kontrol listesini](../checklists/server-first-setup.md) tamamlayın.

```bash
apt list --upgradable
systemctl --failed
sudo ss -lntp
```

Açıklanamayan bekleyen güncelleme, başarısız birim veya beklenmeyen dinleyici varsa yeni uygulama kurmadan önce nedenini araştırın.
