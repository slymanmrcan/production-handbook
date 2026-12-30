# SSH erişimini kurtarma

Mevcut yönetim oturumunu açık tutun. Yeni bağlantı kurulamıyorsa güvenilir sağlayıcı konsolunu ve yetkili ikinci bir istemciyi hazırlayın. Beklenmeyen anahtar değişikliği veya tanımadığınız başarılı giriş varsa [şüpheli erişim](suspected-compromise.md) akışına geçin.

## Hatanın katmanını bulun

| Belirti | İlk kontrol |
| --- | --- |
| Zaman aşımı | Kaynak IP, yönetim ağı, sağlayıcı kuralı, dönüş rotası ve yerel filtre |
| Bağlantı reddi | Doğru adres, port, SSH dinleyicisi ve varsa `ssh.socket` |
| Sunucu anahtarı değişti | Konsoldan ve bağımsız envanterden parmak izi. Kimliği doğrulamadan kaydı değiştirmeyin. |
| `Permission denied (publickey)` | Kullanıcı, istemci anahtarı, günlük, sahiplik ve etkin SSH ayarları |

**Dene** içinde onaylı dosya aktarımından sonra erişim kesilmiş. Konsolda `ops` kullanıcısısınız. `ssh` komutu ayrı yönetim bilgisayarından bağlantıyı temsil eder. Bu sunucunun yönetim portu `2222`.

```bash
ssh -p 2222 ops@web-01
echo $?
```

Örnekte istemci 255 döner. Bu kod tek başına nedeni göstermez. Konsoldan devam edin.

```bash
whoami
hostname
systemctl is-active ssh
sudo ss -lntp | grep sshd
sudo sshd -t
sudo journalctl -u ssh.service -n 3 --no-pager
```

## Yalnız hatalı izni düzeltin

```bash
ls -ld ~/.ssh ~/.ssh/authorized_keys
stat -c '%a' ~/.ssh/authorized_keys
```

Günlükte izin reddi var. Dosya `ops` hesabına ait, ancak `664` ile grup tarafından yazılabilir. [OpenSSH](https://man.openbsd.org/sshd.8) izin denetimi nedeniyle bu dosyayı reddedebilir. Gerçekte ana dizini, üst dizinleri, `Match` kurallarını ve etkin `AuthorizedKeysFile` yolunu da kontrol edin. Anahtarı güvenilir kayıtla karşılaştırın.

```bash
chmod 600 ~/.ssh/authorized_keys
stat -c '%a' ~/.ssh/authorized_keys
sudo sshd -t
```

Bu değişiklik için servisi yeniden başlatmak gerekmez. `StrictModes` denetimini, anahtarla giriş koşulunu ve kaynak IP kısıtını koruyun. Yanlış kullanıcıdaysanız durun. Kurtarmak için parola veya doğrudan root girişini açmayın.

## İkinci bağlantıyla doğrulayın

```bash
ssh -p 2222 ops@web-01
sudo journalctl -u ssh.service -n 3 --no-pager
```

Yeni başarılı kayıttaki kullanıcı ve kaynak IP'yi ikinci istemciyle eşleştirin. Önceki reddin günlükte kalması normaldir. Gerçekte yeni oturumun gereken yönetim yetkisine sahip olduğunu da kontrol edin. Ancak bundan sonra konsolu kapatın.

## Konsola erişilemiyorsa

Yetkili kurtarma ortamını sağlayıcı prosedürüyle açın. Hedef disk ve UUID'yi envanterle eşleştirin. İlk incelemeyi salt okunur yapın. Şifreleme, RAID veya LVM düzeni belirsizse yazmadan depolama ekibini çağırın. Kurtarma işletim sisteminin SSH ayarlarıyla asıl sistemi karıştırmayın.

Son değişiklik SSH yapılandırmasındaysa yalnız bilinen güvenli dosyayı geri alın. Asıl sistemde `sudo sshd -t` geçmeden yeniden yükleme yapmayın. İkinci bağlantı başarısızsa konsolu koruyun. Yazılabilir eski anahtar iznine dönmeyin. Kaynak IP, port, test saati ve değişen izni kaydedin.
