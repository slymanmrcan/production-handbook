# SSH 2FA (TOTP)

Bu sayfa SSH oturumlarına ikinci faktör eklemek için kullanılır. Amaç, bir SSH anahtarı veya şifresi ele geçse bile tek başına girişi yeterli olmaktan çıkarmaktır.

## Kapsam

- SSH ile interaktif admin girişi olan hostlar
- İnternet'e açık veya bastion arkasından yönetilen sunucular
- Non-root admin hesabıyla yönetilen Ubuntu/Debian makineler

## Ne Zaman Kullanılır { #ne-zaman-kullanilir }

- SSH anahtarı ile giriş zaten varsa ve ek kimlik doğrulama istiyorsan
- Tek bir key sızıntısının tam yetki vermesini istemiyorsan
- Prod hostlara uzaktan erişim yapıyorsan

## Ne Zaman Kullanılmaz { #kullanma-durumu }

- Tamamen non-interaktif servis hesapları
- Sadece automated CI/CD pull kullanımı
- Console veya provider recovery yolu olmayan hostlar

## Önkoşullar

- Çalışan bir SSH oturumu veya provider console erişimi
- Gerekirse geri almak için `root` veya `sudo` yetkisi
- Saat senkronu çalışıyor olması
- Önce key-based login'in test edilmiş olması

## Rollout Prensibi

1. Mevcut çalışan oturumu kapatma.
2. İlk olarak kullanıcı bazında TOTP secret oluştur.
3. SSH config'i bir drop-in dosyasına al.
4. `sshd -t` ile syntax kontrolü yap.
5. Etkin olacak ayarları doğrula ve ilk oturumu açık tutarak SSH yapılandırmasını yeniden yükle.
6. Yeni bir terminalden girişi test et. İkinci oturumu doğrulamadan ilkini kapatma.

## Kullanıcı Secret Oluşturma { #kullanici-secret-olusturma }

Paket:

```bash
sudo apt update
sudo apt install -y libpam-google-authenticator
```

Kendi admin kullanıcınla secret oluştur:

```bash
google-authenticator
```

İnteraktif sorularda pratik cevaplar:

- Time-based token: `y`
- Secret ve recovery code'ları kaydet: `evet`
- Aynı token'ın tekrar kullanımını engelle: `y`
- Time skew window'u büyütme: `n`
- Rate limiting: `y`

## SSHD ve PAM Yapılandırması { #sshd-ve-pam-yapilandirmasi }

`/etc/ssh/sshd_config.d/50-2fa.conf` gibi bir drop-in kullanmak rollback için daha temizdir:

```nginx
UsePAM yes
KbdInteractiveAuthentication yes
PasswordAuthentication no
PubkeyAuthentication yes
AuthenticationMethods publickey,keyboard-interactive
```

Önce PAM dosyasını yedekleyin. Bu örnek yalnız insan yöneticiler için anahtar ve TOTP ister. Ubuntu/Debian üzerinde `@include common-auth` parola istemi ekleyebilir. Bu iki faktörlü akışta SSH’a özgü `auth` zincirini kontrol edin. Mevcut hesap ve oturum kontrollerini koruyun. CI için etkileşimsiz hesabı ayrıca değerlendirin.

```pam
# /etc/pam.d/sshd
auth required pam_google_authenticator.so
```

Notlar:

- Bu ayar, SSHD tarafında kbd-interactive akışını zorlar.
- Eski OpenSSH sürümlerinde `ChallengeResponseAuthentication yes` kullanılmış olabilir.
- İlk rollout'ta eski password login'e bel bağlama; önce key + TOTP akışını doğrula.

## Tarayıcıda ikinci faktörü dene

**Dene** ile önce yukarıdaki paketi kurun. Sanal `ops` hesabının örnek kaydı hazır. Gerçek anahtar, doğrulama kodu veya kurtarma kodu girmeyin. Bu alıştırma yalnızca yapılandırmayı ve anahtarla tek başına bağlantının sonucunu gösterir.

```bash
stat -c '%U %a' ~/.google_authenticator
ssh -o BatchMode=yes ops@web-01 whoami
sudo cp /etc/pam.d/sshd /etc/pam.d/sshd.bak
sudo nano /etc/pam.d/sshd
sudo nano /etc/ssh/sshd_config.d/50-2fa.conf
```

Sanal PAM dosyasında yalnızca `@include common-auth` satırını yukarıdaki `auth required pam_google_authenticator.so` satırıyla değiştirin. İkinci dosyaya beş SSH ayarını kaydedin. Hesap ve oturum kontrollerini koruyun.

```bash
sudo grep pam_google_authenticator.so /etc/pam.d/sshd
sudo sshd -t && sudo sshd -T -C user=ops,host=bastion.internal,addr=10.0.0.2 | grep -E '^(usepam|kbdinteractiveauthentication|passwordauthentication|authenticationmethods) '
sudo sshd -t && sudo systemctl reload ssh
ssh -o BatchMode=yes ops@web-01 whoami
```

İlk bağlantı `ops` döndürür. Yeniden yüklemeden sonraki denemede `BatchMode=yes` ikinci faktörü soramadığı için erişim reddedilmelidir. Bu sonuç tek başına TOTP ile başarılı girişin kanıtı değildir.

## Uygulama

```bash
sudo cp -n /etc/pam.d/sshd /etc/pam.d/sshd.bak
sudo install -d -m 0755 /etc/ssh/sshd_config.d
printf '%s\n' 'UsePAM yes' 'KbdInteractiveAuthentication yes' \
  'PasswordAuthentication no' 'PubkeyAuthentication yes' \
  'AuthenticationMethods publickey,keyboard-interactive' \
  | sudo tee /etc/ssh/sshd_config.d/50-2fa.conf > /dev/null
sudo sshd -t && sudo sshd -T -C user=ops,host=bastion.internal,addr=10.0.0.2 \
  | grep -E '^(usepam|kbdinteractiveauthentication|passwordauthentication|authenticationmethods) '
```

[Bağlantı bağlamını](https://man.openbsd.org/sshd.8) gerçek istemciye göre değiştirin. `usepam yes`, `kbdinteractiveauthentication yes`, `passwordauthentication no` ve `authenticationmethods publickey,keyboard-interactive` beklenir. Değerler farklıysa önce include sırasını ve Match bloklarını inceleyin. Konsolu açık tutun. Yalnız doğru ayarlarla `sudo sshd -t && sudo systemctl reload ssh` çalıştırın. İkinci oturumda anahtar ve TOTP ile girişin başarılı, tek başına anahtarın yetersiz olduğunu doğrulayın.

## Riskler ve Tuzaklar

- Secret oluşturmadan PAM'i açarsan kilitlenme riski artar.
- Tek terminalde test edip diğer oturumu kapatma.
- Saat kayması 2FA kodunu geçersiz kılabilir.
- `PasswordAuthentication no` legacy bağlantıları keser.
- Root ile doğrudan SSH girişi yerine admin user ve `sudo` modeli tercih et.

## Break-Glass ve Rollback

Elinde her zaman en az bir geri dönüş yolu bulunsun:

- Provider serial/console erişimi
- Açık kalan çalışan SSH oturumu
- Known-good admin key

Geri alma:

```bash
sudo rm -f /etc/ssh/sshd_config.d/50-2fa.conf
sudo mv /etc/pam.d/sshd.bak /etc/pam.d/sshd
sudo sshd -t && sudo systemctl reload ssh
```

Eğer kendi oturumunu kilitlediysen, console üzerinden yukarıdaki rollback'i uygula. `restart` yerine önce `sshd -t`, sonra `reload`.

## Verification Matrix

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| SSHD config parse oluyor mu | `sudo sshd -t` | Hata olmamalı |
| Aktif policy görünüyor mu | `sshd -T \| rg 'usepam\|kbdinteractiveauthentication\|passwordauthentication\|authenticationmethods'` | Kural seti görünmeli |
| Servis reload oldu mu | `systemctl status ssh --no-pager -l` | `active (running)` |
| İkinci terminalden giriş çalışıyor mu | `ssh -vvv kullanici@sunucu` | Key + TOTP akışı görünmeli |
| Log kaydı geliyor mu | `journalctl -u ssh -b -n 100 --no-pager` | Yetkilendirme denemeleri görünmeli |
| Saat senkron mu | `timedatectl status` | NTP senkronu görünmeli |
