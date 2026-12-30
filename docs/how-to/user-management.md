# Kullanıcı yönetimi ve yetki denetimi

Her yöneticiye kişisel bir hesap açın. Otomasyon hesabını insan yöneticiden ayırın. **Dene** örneği bir yönetim konsolunda başlar. `adduser` parola toplamadan örnek hesap oluşturur. `ssh` ve `su` sanal oturumu değiştirir. `exit` önceki kullanıcıya döner.

## 1. Kişisel yönetici oluşturun

```bash
sudo adduser aliops
sudo usermod -aG sudo aliops
id aliops
sudo mkdir -p /home/aliops/.ssh
sudo chmod 700 /home/aliops/.ssh
sudo touch /home/aliops/.ssh/authorized_keys
sudo chmod 600 /home/aliops/.ssh/authorized_keys
sudo chown -R aliops:aliops /home/aliops/.ssh
sudo nano /home/aliops/.ssh/authorized_keys
```

`-aG` mevcut ek grupları korur. Gerçekte yeni üyelik için yeni bir oturum açın. Editörde yalnız doğrulanmış açık anahtarı ekleyin. Dene için aşağıdaki geçersiz örnek yeterlidir.

```text
ssh-ed25519 SIMULATED-PUBLIC-KEY aliops@workstation
```

Gerçek bağlantıyı ikinci terminalden sınayın. Başarısız olursa eski oturumda kalın ve önce dosyanın yolunu, sahibini ve izinlerini kontrol edin.

```bash
ssh aliops@SUNUCU_IP
whoami
sudo whoami
sudo -l
exit
```

İlk kimlik `aliops`, yetkili komutun kimliği `root` olmalıdır. SSH anahtarıyla bağlanmak tek başına sudo yetkisi vermez.

## 2. Sınırlı kullanıcıyla karşılaştırın

```bash
sudo adduser mehmet
id mehmet
sudo -l -U mehmet
getent group sudo
getent group docker
```

Sonuçta `mehmet` yönetici olmamalı. [Docker grubu](https://docs.docker.com/engine/install/linux-postinstall/) standart root yetkili daemon üzerinde root düzeyinde yetki sağlar. Kolaylık için bu gruba kullanıcı eklemeyin. CI için [sınırlı dağıtım hesabı](cicd-deploy.md) kullanın.

Aşağıdaki deneyi yönetim konsolunda yapın. `su` ile kullanıcıya geçmek o kişinin SSH anahtarıyla giriş yapabildiğini kanıtlamaz.

```bash
sudo su - mehmet
whoami
sudo apt update
exit
sudo journalctl _COMM=sudo --since today
```

Güncelleme reddedilmeli ve günlükte ilgili kullanıcı görünmelidir. Beklenmedik yetki varsa yeni erişim vermeden önce grup üyeliklerini ve `sudoers` kurallarını inceleyin.

## 3. Parola kilidini SSH erişiminden ayırın

Yalnız deneme hesabında kullanın. [passwd kılavuzuna](https://man7.org/linux/man-pages/man1/passwd.1.html) göre `-l` parola ile kimlik doğrulamayı kilitler. Açık anahtar gibi başka yollar geçerli kalabilir.

```bash
sudo passwd -l mehmet
sudo passwd -S mehmet
sudo passwd -u mehmet
sudo passwd -S mehmet
```

Örnek hesapta önce `L`, sonra `P` beklenir. Önceden parolası olmayan bir kullanıcıyı gelişigüzel açmayın. İlk girişte parola değişimi gerekiyorsa `sudo chage -d 0 mehmet` kullanmadan önce etkileşimli parola değiştirme olanağını doğrulayın.

### Etkileşimli kabuğu kapatma ve geri alma

```bash
getent passwd mehmet
sudo usermod -s /usr/sbin/nologin mehmet
getent passwd mehmet
sudo su - mehmet
```

Son komut kabuk açamamalı. Bu değişiklik mevcut oturumları sonlandırmaz. Erişimi iptal ederken açık anahtarları, SSH yönlendirmelerini, etkin oturumları, görevleri ve uygulama kimlik bilgilerini de inceleyin.

```bash
sudo usermod -s /bin/bash mehmet
getent passwd mehmet
```

Dene başlangıç kabuğu `/bin/bash` kullanır. Gerçekte kaydettiğiniz özgün kabuğa dönün.

## 4. Oturum ve hesap kayıtlarını inceleyin

```bash
w
last
sudo lastb
getent passwd
getent group sudo
```

Günlüklerin varlığı dağıtıma ve saklama süresine bağlıdır. Dene içinde `last` ve `lastb` bu sayfadaki SSH denemelerini gösterir. Boş bir günlük giriş denenmediğinin kanıtı değildir.

## 5. Sağlayıcı hesabından geçiş

`opc` veya `ubuntu` gibi varsayılan hesaplar sağlayıcı otomasyonu için kullanılıyor olabilir. Önce bağımlılıkları ve kurtarma yolunu denetleyin. Başarılı ikinci SSH bağlantısı ve sudo doğrulaması olmadan bu hesapları kapatmayın.

`AllowUsers` kullanıyorsanız tüm onaylı yöneticileri ve gerekli otomasyon hesaplarını koruyun. Aşağıdaki SSH yapılandırma örneği yalnız iki insan yöneticisi olan bir sunucu içindir. **Dene** içinde güncel yapılandırmayı yedekleyin ve dosyanın sonuna örnek satırı ekleyin. Gerçekte bu ayarı `Match` bloklarının dışında tutun. Mevcut kuralları incelemeden ekleme yapmayın.

```bash
sudo cp -n /etc/ssh/sshd_config /root/sshd_config.before
sudo cat /root/sshd_config.before
sudo nano /etc/ssh/sshd_config
```

```text
AllowUsers ops aliops
```

```bash
sudo sshd -t && sudo systemctl reload ssh
sudo ss -lntp
ssh aliops@SUNUCU_IP
whoami
```

Sözdizimi doğru olsa bile bir kullanıcı listeden dışlanmış olabilir. Başarılı girişte `aliops` görmelisiniz. `exit` ile önceki sanal oturuma dönün. Yalnız Dene içinde listeden `aliops` adını çıkarın. Kaydettiğinizde önceki kuralla giriş yapılabilir. Denetim ve yükleme sonrasında yeni giriş reddedilmelidir.

Geri dönüş için yedeğin bu denemeden hemen önceki ayarları içerdiğini doğrulayın. Açık yönetim konsolundan aşağıdaki adımları uygulayın. Gerçekte etkin ayarları ve bağlantı yöntemini [SSH rehberine](../security/ssh.md) göre denetleyin.

```bash
sudo cp /root/sshd_config.before /etc/ssh/sshd_config && sudo sshd -t && sudo systemctl reload ssh
ssh aliops@SUNUCU_IP
whoami
```

Başarılı girişten sonra `exit` ile yönetim konsoluna dönün.

## 6. Hesap kaldırma

Önce kullanıcıya ait servisleri, cron görevlerini ve dosyaları bulun. Verileri yedekleyin. `deluser --remove-home` ev dizinini de siler. Aşağıdaki örnek yalnız bu alıştırmada açılan geçici hesap içindir.

```bash
id mehmet
sudo deluser --remove-home mehmet
getent passwd mehmet
```

Son sorgu kullanıcı bulamamalı. Hesabı aynı adla tekrar oluşturmak eski UID'yi veya dosyaları geri getirmez.

## 7. PAM kilitlemesi ve sudo günlükleri { #pam-faillock-sudo-logging }

[Linux-PAM kılavuzuna](https://man7.org/linux/man-pages/man8/pam_faillock.8.html) göre `faillock.conf` seçenekleri ancak ilgili PAM yığını `pam_faillock` çağırıyorsa etkili olur. Örneğin aşağıdaki dosya kesiti 900 saniyelik aralıkta beş hatalı deneme ve 900 saniyelik kilit süresi tanımlar.

```text
deny = 5
fail_interval = 900
unlock_time = 900
audit
silent
```

Gerçek makinede önce yedek ve bağımsız kurtarma konsolu hazırlayın. Pilot hesapta `sudo faillock --user aliops` ile kayıtları inceleyin. Yalnız yetkili kurtarma işleminde `sudo faillock --user aliops --reset` kullanın ve sayacı tekrar okuyun. SSH anahtar hataları her zaman PAM parola sayacına yansımaz.

Sudo ayarlarını `sudo visudo -f /etc/sudoers.d/90-logging` ile düzenleyin. Etkinleştirmeden önce erişiminizi açık tutun. `sudo visudo -c` ile tüm politikayı doğrulayın. Sorunda açık yönetim konsolundan önceki sürümü geri alın. `log_input` ve `log_output` gizli verileri kaydedebilir. Erişim ve saklama politikasını belirlemeden açmayın.

Dene, PAM veya sudoers dosyalarını yorumlamaz. Sanal oturumda izin verilen ve reddedilen komutları şu günlükle karşılaştırabilirsiniz.

```bash
sudo journalctl _COMM=sudo --since today
```
