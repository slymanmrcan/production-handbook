# SSH 2FA (TOTP)

Bu sayfa SSH oturumlarına ikinci faktör eklemek için kullanilir. Amaç, bir SSH anahtari veya sifresi ele gecse bile tek basina girisi yeterli olmaktan cikarmaktir.

## Kapsam

- SSH ile interaktif admin girişi olan hostlar
- Internet'e acik veya bastion arkasindan yonetilen sunucular
- Non-root admin hesabiyla yonetilen Ubuntu/Debian makineler

## Ne Zaman Kullanilir

- SSH anahtari ile giris zaten varsa ve ek kimlik dogrulama istiyorsan
- Tek bir key sızıntısının tam yetki vermesini istemiyorsan
- Prod hostlara uzaktan erisim yapiyorsan

## Kullanma Durumu

- Tamamen non-interaktif servis hesaplari
- Sadece automated CI/CD pull kullanimi
- Console veya provider recovery yolu olmayan hostlar

## Onkosullar

- Calisan bir SSH oturumu veya provider console erişimi
- Gerekirse geri almak icin `root` veya `sudo` yetkisi
- Saat senkronu calisiyor olmasi
- Once key-based login'in test edilmis olmasi

## Rollout Prensibi

1. Mevcut calisan oturumu kapatma.
2. Ilk olarak kullanici bazinda TOTP secret olustur.
3. SSH config'i bir drop-in dosyasina al.
4. `sshd -t` ile syntax kontrolu yap.
5. Etkin olacak ayarları doğrula ve ilk oturumu açık tutarak SSH yapılandırmasını yeniden yükle.
6. Yeni bir terminalden girişi test et. İkinci oturumu doğrulamadan ilkini kapatma.

## Kullanici Secret Olusturma

Paket:

```bash
sudo apt update
sudo apt install -y libpam-google-authenticator
```

Kendi admin kullanicinla secret olustur:

```bash
google-authenticator
```

Interaktif sorularda pratik cevaplar:

- Time-based token: `y`
- Secret ve recovery code'lari kaydet: `evet`
- Ayni token'in tekrar kullanimini engelle: `y`
- Time skew window'u buyutme: `n`
- Rate limiting: `y`

## SSHD ve PAM Yapilandirmasi

`/etc/ssh/sshd_config.d/50-2fa.conf` gibi bir drop-in kullanmak rollback icin daha temizdir:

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

- Bu ayar, SSHD tarafinda kbd-interactive akisini zorlar.
- Eski OpenSSH surumlerinde `ChallengeResponseAuthentication yes` kullanilmis olabilir.
- Ilk rollout'ta eski password login'e bel baglama; once key + TOTP akisini dogrula.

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

- Secret olusturmadan PAM'i acarsan kilitlenme riski artar.
- Tek terminalde test edip diger oturumu kapatma.
- Saat kaymasi 2FA kodunu gecersiz kilabilir.
- `PasswordAuthentication no` legacy baglantilari keser.
- Root ile dogrudan SSH girişi yerine admin user ve `sudo` modeli tercih et.

## Break-Glass ve Rollback

Elinde her zaman en az bir geri donus yolu bulunsun:

- Provider serial/console erişimi
- Acik kalan calisan SSH oturumu
- Known-good admin key

Geri alma:

```bash
sudo rm -f /etc/ssh/sshd_config.d/50-2fa.conf
sudo mv /etc/pam.d/sshd.bak /etc/pam.d/sshd
sudo sshd -t && sudo systemctl reload ssh
```

Eger kendi oturumunu kilitlediysen, console uzerinden yukaridaki rollback'i uygula. `restart` yerine once `sshd -t`, sonra `reload`.

## Verification Matrix

| Kontrol | Komut | Beklenen Sonuc |
| :------ | :---- | :------------- |
| SSHD config parse oluyor mu | `sudo sshd -t` | Hata olmamali |
| Aktif policy gorunuyor mu | `sshd -T \| rg 'usepam\|kbdinteractiveauthentication\|passwordauthentication\|authenticationmethods'` | Kural seti gorunmeli |
| Servis reload oldu mu | `systemctl status ssh --no-pager -l` | `active (running)` |
| Ikinci terminalden giris calisiyor mu | `ssh -vvv kullanici@sunucu` | Key + TOTP akisi gorunmeli |
| Log kaydi geliyor mu | `journalctl -u ssh -b -n 100 --no-pager` | Yetkilendirme denemeleri gorunmeli |
| Saat senkron mu | `timedatectl status` | NTP senkronu gorunmeli |
