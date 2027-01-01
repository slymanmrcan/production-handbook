# /tmp Hardening

Bu sayfa world-writable temp alanlarında kod çalıştırmayı zorlaştırmak için kullanılır. Hedef `noexec`, `nosuid` ve `nodev` ile geçici alanın zararlı binary/script çalıştırma alanına dönüşmesini engellemektir.

## Kapsam

- `/tmp` ve gerekirse `/var/tmp`
- Ubuntu/Debian hostlar
- İnteraktif admin ve automation işleri olan makineler

## Ne Zaman Kullanılır { #ne-zaman-kullanilir }

- Sunucuya local code execution riskini azaltmak istiyorsan
- Temp dizinlerinden çalışan exploit veya dropper davranışını zorlaştırmak istiyorsan
- Baseline hardening aşamasında mount policy tanımlıyorsan

## Ne Zaman Dikkatli Olunmalı { #ne-zaman-dikkatli-olunmali }

- Bazı installer veya vendor scriptler `/tmp` içinde executable payload bekleyebilir
- RAM'i küçük hostlarda `tmpfs` boyutu bilinçli seçilmeli
- Canlı remote erişim varken mount değişikliği yapmadan önce break-glass planı hazır olmalı

## Önkoşullar

- Console veya alternatif SSH session
- `/tmp`'yi kullanan kritik uygulamaları önceden bilmek
- Fstab değişiklikleri için yedek

## Mevcut Durumu Kontrol Et

**Dene** terminalinde `/tmp` zaten tmpfs olarak bağlı. `nosuid` ve `nodev` etkin, `noexec` henüz yok. `/var/tmp` ayrı bir disk. İlk seçenekte yalnızca mevcut `/tmp` satırını değiştirin.

```bash
findmnt /tmp
findmnt /var/tmp
mount | rg ' /tmp | /var/tmp '
```

## Uygulama Seçenekleri

### Seçenek 1: `tmpfs` ile /tmp

Yeterli RAM varsa en basit ve temiz model budur:

```bash
sudo cp /etc/fstab /etc/fstab.bak
sudo nano /etc/fstab
```

Örnek satır:

```fstab
tmpfs /tmp tmpfs rw,nosuid,nodev,noexec,relatime,size=1G 0 0
```

### Seçenek 2: Mevcut Disk Mount'u üzerinde mount option

Eğer `/tmp` ayrı bir filesystem ise, sadece mount option ekle:

```fstab
UUID=<uuid> /tmp ext4 rw,nosuid,nodev,noexec,relatime 0 2
```

Bu ikinci model, `tmpfs`'e göre daha az RAM tüketir ve bazen uzun temp kullanan işlerde daha uyumludur.

## /var/tmp Hakkında { #vartmp-hakkinda }

`/var/tmp` rebootlar arasında saklanabilen temp alanıdır. Bunu da sertleştirebilirsin, ama her hostta aynı şeyi yapma. Önce uygulamanın bu alanı kullanıp kullanmadığını doğrula.

## Değişikliği Uygula

[`findmnt --verify`](https://man7.org/linux/man-pages/man8/findmnt.8.html) ile tabloyu kontrol edin. [`mount -a`](https://man7.org/linux/man-pages/man8/mount.8.html) bağlı bir dosya sistemini normalde atlar. Simülasyonda bu noktada eski seçenekleri görmelisiniz.

```bash
sudo findmnt --verify
sudo systemctl daemon-reload
sudo mount -a
sudo findmnt /tmp
```

Eğer mevcut mount zaten varsa ve sadece option değiştirdinse:

```bash
sudo mount -o remount /tmp
findmnt -no OPTIONS /tmp
```

## Riskler ve Tuzaklar

- `noexec` uygulandıktan sonra temp'ten çalışan installer bozulabilir.
- `nosuid` ve `nodev` genelde güvenlidir, ama eski tool'lar sorun çıkarabilir.
- `tmpfs` boyutu yanlış seçilirse OOM veya temp fill yaşanabilir.
- Root shell dahi olsa mount option'ları dikkatsiz değiştirme.

## Break-Glass ve Geri Alma

Kritik bir maintenance gerekiyorsa geçici olarak geri al:

```bash
sudo mount -o remount,exec /tmp
```

İşin bittiğinde aynı değişiklikleri geri kapat:

```bash
sudo mount -o remount,noexec,nosuid,nodev /tmp
sudo findmnt /tmp
```

Eğer fstab değişikliği yaptıysan ve sistem bozulduysa, console üzerinden `/etc/fstab` yedeğini geri koy:

```bash
sudo cp /etc/fstab.bak /etc/fstab
sudo findmnt --verify
sudo systemctl daemon-reload
sudo mount -a
findmnt -no OPTIONS /tmp
```

Yedeği geri yüklemek etkin bağlantı seçeneklerini kendiliğinden değiştirmez. **Dene** içinde geçici `exec` ve ardından `noexec,nosuid,nodev` uygulayın. Her adımda `findmnt -no OPTIONS /tmp` ile etkin seçenekleri okuyun. `cat /etc/fstab` ile kalıcı kaydın değişmediğini doğrulayın.

## Verification Matrix

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| Mount optionlar aktif mi | `findmnt -no OPTIONS /tmp` | `noexec,nosuid,nodev` görünmeli |
| Çalıştırılabilir script engelleniyor mu | `echo 'echo ok' >/tmp/test.sh && chmod +x /tmp/test.sh && /tmp/test.sh` | `Permission denied` veya benzeri hata |
| Mount doğru yeniden yüklendi mi | `sudo mount -a` | Hata olmamalı |
| Fstab yedeği var mı | `ls -l /etc/fstab.bak` | Yedek dosya görünmeli |
| Sistem hâlâ usable mi | `systemctl --failed` | Yeni failure olmamalı |
