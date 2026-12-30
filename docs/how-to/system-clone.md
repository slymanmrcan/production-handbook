# GNU tar ile sistem taşıma ve hedef diski doğrulama

Dosya arşivi disk bölümlerini, EFI önyükleme kaydını veya ayrı bağlı dosya sistemlerini kendiliğinden oluşturmaz. Taşıma öncesinde disk düzenini, UUID’leri ve kurtarma erişimini kaydedin. [Veritabanı yedeğini](backups.md) ve [geri yükleme denemesini](disaster-recovery-drill.md) ayrıca tamamlayın.

## Küçük bir arşivle prova yapın

**Dene** içindeki kurtarma makinesinde `/mnt/kaynak` salt okunur kaynak, `/mnt/yeni-disk` boş hedef olarak hazırlanmıştır. Örnek arşiv yalnızca `etc/fstab` üyesini taşır. Yetkili kullanıcıyla çalışın. Gerçek makinede doğrulamadan bu yolları veya disk adlarını kullanmayın.

```bash
sudo cat /mnt/kaynak/etc/fstab
sudo tar -czf /root/clone.tar.gz -C /mnt/kaynak etc/fstab
sudo tar -tzf /root/clone.tar.gz
```

`-C` sayesinde üye yolu göreli kalır. `-t` içeriği listeler. Güvenilmeyen arşivi root olarak açmayın. Dene mevcut arşivin üzerine yazmayı durdurur. Gerçek `tar -c` mevcut arşivi kısaltabildiği için her çalışmada benzersiz bir yol seçin.

## Hedefe açın

```bash
findmnt -n -M /mnt/yeni-disk -o SOURCE,FSTYPE
sudo blkid -s UUID -o value /dev/vdc2
sudo ls -la /mnt/yeni-disk
```

[`findmnt -M`](https://man7.org/linux/man-pages/man8/findmnt.8.html) tam bağlantı noktasını arar. Sonuç yoksa, hedef boş değilse veya aygıt beklediğinizden farklıysa durun. Örnekte `/dev/vdc2` ve `ext4` görünür.

```bash
sudo tar -xzf /root/clone.tar.gz -C /mnt/yeni-disk --keep-old-files
sudo cat /mnt/yeni-disk/etc/fstab
sudo findmnt --verify --tab-file /mnt/yeni-disk/etc/fstab
```

[GNU tar](https://man7.org/linux/man-pages/man1/tar.1.html) `--keep-old-files` ile mevcut dosyanın üzerine yazmayı reddeder. Gerçekte kısmi çıkarma olabilir. Hata halinde yeniden boş bir hedef hazırlayın.

## Yanlış ama geçerli UUID’yi yakalayın

Kaynak disk hâlâ bağlıdır. Eski UUID çözülebildiği için `findmnt --verify` tek başına doğru kökün seçildiğini kanıtlamaz. Örnekte biçimi sabit olan kök satırını hedef UUID ile karşılaştırın. İlk denemede eşleşme beklenmez.

```bash
grep -Fx "UUID=$(sudo blkid -s UUID -o value /dev/vdc2) / ext4 defaults 0 1" /mnt/yeni-disk/etc/fstab
echo $?
```

Yalnızca hedefin `fstab` kopyasını düzenleyin. Kök satırındaki UUID’yi `blkid` sonucuyla değiştirin. Kurtarma makinesinin `/etc/fstab` dosyasını değiştirmeyin.

```bash
sudo cp -n /mnt/yeni-disk/etc/fstab /root/clone.fstab.before
sudo nano /mnt/yeni-disk/etc/fstab
```

```text
UUID=f2a8d371-b80f-44a1-a8fa-9ee734a78b15 / ext4 defaults 0 1
```

```bash
sudo findmnt --verify --tab-file /mnt/yeni-disk/etc/fstab
grep -Fx "UUID=$(sudo blkid -s UUID -o value /dev/vdc2) / ext4 defaults 0 1" /mnt/yeni-disk/etc/fstab
echo $?
```

İkinci karşılaştırmada satır okunmalı ve kod `0` olmalı. Gerçek dosyada diğer bağlantıları, seçenekleri ve yinelenen kök satırlarını ayrıca inceleyin.

### Prova değişikliğini geri alın

```bash
sudo cp /root/clone.fstab.before /mnt/yeni-disk/etc/fstab
sudo cat /mnt/yeni-disk/etc/fstab
```

Bu adım eski UUID’yi geri getirir. Bu kopyayla açılış yapmayın.

## Gerçek taşıma için ayrı kurtarma ortamı

1. Yazmayı durdurun veya tutarlı bir dosya sistemi görüntüsünü salt okunur bağlayın. Kaynağı, şifreli arşiv diskini ve hedefi ayrı doğrulayın. `findmnt -R /mnt/kaynak` ile alt bağlantıları inceleyin. `--one-file-system` farklı dosya sistemlerine geçmez. Aynı dosya sistemindeki bind mount’ları ayrıca dışlayın.
2. `/boot`, EFI, uygulama verisi ve ayrı volume’ler için kendi kopyalama planınızı hazırlayın. Aşağıdaki betik yalnız kök dosya sistemini arşivler. Önceden hazırlanmış `/mnt/arsiv` üzerinde root olarak çalıştırın. Aynı aygıttaki yanlış bağlantılara karşı envanteri önceden karşılaştırın.

```bash title="Kurtarma ortamında kök dosyalarını arşivleyin" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
findmnt -M /mnt/kaynak
findmnt -M /mnt/arsiv
work=$(mktemp -d /mnt/arsiv/clone.XXXXXXXX)
cd "$work"
tar --create --gzip --file=rootfs.tar.gz --one-file-system --numeric-owner --acls --xattrs \
    --exclude=./proc --exclude=./sys --exclude=./dev --exclude=./run \
    --exclude=./tmp --exclude=./mnt --exclude=./media -C /mnt/kaynak .
tar -tzf rootfs.tar.gz > members.txt
sha256sum rootfs.tar.gz > rootfs.sha256
printf '%s\n' "$work"
```

Özeti güvenilir ayrı bir kanalda saklayın. Arşiv anahtarlar ve kişisel veriler içerebilir. Onaylı şifreli aktarımı ve sınırlı bir hesabı kullanın. Hedefte aşağıdaki örneği yalnızca üye listesini ve bağımsız özeti doğruladıktan sonra, arşivin bulunduğu dizinde çalıştırın.

```bash title="Yalnız yeni ve boş bir hedefe çıkarın" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
findmnt -M /mnt/yeni-disk
sha256sum -c rootfs.sha256
first=$(find /mnt/yeni-disk -mindepth 1 -maxdepth 1 -print -quit)
test -z "$first"
tar --extract --gzip --file=rootfs.tar.gz --directory=/mnt/yeni-disk \
    --numeric-owner --acls --xattrs --same-permissions --keep-old-files
```

Boşluk kontrolü `lost+found` gibi girdilerde de durur. İçerikleri otomatik silmeyin. Hariç tutulan sistem dizinlerini doğru kiplerle yeniden oluşturun. ACL, dosya yetenekleri ve genişletilmiş öznitelikleri ayrıca karşılaştırın.

## Açılış ve geri dönüş kararı

Hedefin `fstab` ve varsa `crypttab` kayıtlarını, initramfs’i, BIOS/UEFI düzenini ve hedef diskin önyükleyicisini dağıtımın kurtarma prosedürüne göre doğrulayın. Önyükleyiciyi tahmini bir disk adına yazmayın. Bağımsız klonlarda makine kimliği ve SSH host anahtarlarını yeniden sağlayın.

Kaynağı ayırıp ilk açılışı izole ağda yapın. `findmnt /` ve `lsblk -f` ile kök aygıtını kontrol edin. `systemctl --failed` ve uygulama kabul testleri geçmeden trafiği taşımayın. Hata halinde hedefi ayırıp eski diske dönün. İki kopyada eş zamanlı yazmayı engelleyin.
