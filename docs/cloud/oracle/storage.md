# Oracle Block Volume: Ekstra Depolama

Block Volume, boot disk'ten bağımsız veri alanı için kullanılır. Uygulama verisi, Docker data-root, database dosyaları ve log arşivi gibi kalıcı veri için doğru model budur.

Temel prensip:

- Boot volume işletim sistemi içindir.
- Block volume veri içindir.
- Disk bozulursa veya instance yeniden kurulur ise veri katmanı ayrık kalır.

## 1. Ne Zaman Block Volume Kullanılır? { #1-ne-zaman-block-volume-kullanilir }

Aşağıdaki senaryolarda ayrık block volume düşünülmelidir:

- Docker image / container data saklama
- PostgreSQL / MySQL / MariaDB data dosyaları
- Uygulama upload klasörleri
- Uzun ömürlü log ve backup staging alanları
- Tek bir boot volume'a sığmayan veri

Boot volume üzerine doğrudan veri koymak hızlı başlatır ama operasyonu zorlaştırır. Sunucu tekrar kurulduğunda veri taşıması daha zahmetli olur.

## 2. Volume Oluşturma

Panelden oluştururken dikkat edilmesi gerekenler:

- Instance ile aynı `Availability Domain` içinde olmalı
- Gerekli kapasiteyi ilk günden planlayın
- Tüm veri için tek volume veya ayrık volume stratejisi seçin

CLI ile listeleme:

```bash
oci bv volume list --compartment-id "$C" --all
oci bv volume get --volume-id "$VOLUME_ID"
```

## 3. Attach Mantığı { #3-attach-mantigi }

Block volume, instance'a bağlanır. İki yaygın attach tipi vardır:

- `Paravirtualized`: Daha basit operasyon, çoğu standart Linux kurulumunda yeterli
- `iSCSI`: Ayrık device mantığı, ek bağlantı adımları gerekir

Yeni başlayanlar için operasyon basitliği nedeniyle paravirtualized genelde yeterlidir. iSCSI gerekiyorsa attachment sonrasında sunucuda ek connect adımları çalıştırılır.

### Attach listesini görüntüleme

```bash
oci compute volume-attachment list --compartment-id "$C" --instance-id "$INSTANCE_ID" --all
```

### Attach işlemi

Console'dan attach edebileceğiniz gibi CLI da kullanabilirsiniz. Komut tipi attachment tipine göre değişir. En pratik iş akışı:

1. Volume'u oluştur
2. Instance'a attach et
3. Linux tarafında disk görünüyor mu bak
4. Dosya sistemi oluştur
5. UUID ile mount et

Paravirtualized attach örneği:

```bash
oci compute volume-attachment attach-paravirtualized-volume \
  --instance-id "$INSTANCE_ID" \
  --volume-id "$VOLUME_ID"
```

iSCSI attach örneği:

```bash
oci compute volume-attachment attach-iscsi-volume \
  --instance-id "$INSTANCE_ID" \
  --volume-id "$VOLUME_ID"
```

> [!NOTE]
> iSCSI kullanırsanız attach sonrası bağlantı komutlarını da çalıştırmanız gerekir. Bu komutlar attachment detayında verilir. Paravirtualized model genelde daha az operasyonel adım ister.

## 4. Diski Görüntüleme ve Hazırlama { #4-diski-goruntuleme-ve-hazirlama }

Attach tamamlandıktan sonra sunucu içinde disk görünür:

```bash
lsblk
sudo blkid
```

Diskin adını tahmin etmeyin. `lsblk` ile gerçek device adını bulun. OCI tarafında isimler reboot veya yeniden attach sonrası değişebilir.

> [!WARNING]
> Aşağıdaki format işlemi diskteki tüm veriyi siler. Yalnızca yeni volume için uygulayın.

### ext4 ile formatlama

```bash
sudo mkfs.ext4 /dev/sdb
```

### xfs ile formatlama

```bash
sudo mkfs.xfs /dev/sdb
```

## 5. Mount ve Kalıcı Hale Getirme { #5-mount-ve-kalici-hale-getirme }

Mount noktası oluşturun:

```bash
sudo mkdir -p /mnt/data
```

UUID alın. **Dene** içinde `sudo nano /etc/fstab` ile var olan kök kaydını koruyarak aşağıdaki satırı gerçek UUID ile ekleyin. Örnekte bölüm veya LVM yoktur.

```bash
sudo blkid -s UUID -o value /dev/sdb
sudo nano /etc/fstab
```

`/etc/fstab` için UUID kullanın:

```ini
UUID=<UUID-BURAYA>  /mnt/data  ext4  defaults,noatime,_netdev,nofail  0  2
```

Parametrelerin anlamı:

- `defaults`: standart mount seçenekleri
- `noatime`: gereksiz yazma azalır
- `_netdev`: ağ bağlantısı hazır olmadan mount etme
- `nofail`: boot sırasında volume yoksa sistemi kilitleme

Test:

```bash
sudo mount -a
df -hT | grep /mnt/data
```

Eğer xfs kullandıysanız fstab satırındaki dosya sistemi tipi `xfs` olmalı.

## 6. Erişim ve Yetki

Varsayılan olarak mount edilen klasör root'a aittir. Uygulama kullanıcısına yetki verin:

```bash
sudo chown deployer:deployer /mnt/data
sudo chmod 750 /mnt/data
```

Docker data-root veya servis kullanıcısı için ayrık grup modeli kuruyorsanız sahibini o gruba verin.

## 7. Volume Büyütme / Extend

Block volume büyütme iki aşamada olur:

1. OCI tarafında volume kapasitesini artırırsınız
2. Linux tarafında filesystem'i büyütürsünüz

### OCI tarafı { #oci-tarafi }

CLI ile:

```bash
oci bv volume update --volume-id "$VOLUME_ID" --size-in-gbs 100
```

Notlar:

- Sadece artırma yapılır.
- Küçültme yoktur.
- Değişiklikten sonra volume durumunu kontrol edin.

```bash
oci bv volume get --volume-id "$VOLUME_ID"
```

### Linux tarafı { #linux-tarafi }

Volume bir partition üzerinde değilse:

```bash
sudo resize2fs /dev/sdb
```

XFS kullanıldıysa:

```bash
sudo xfs_growfs /mnt/data
```

Eğer arada partition varsa önce partition'u büyütmeniz gerekir, sonra filesystem'i genişletirsiniz. Bu durumda tipik akış:

```bash
sudo growpart /dev/sdb 1
sudo resize2fs /dev/sdb1
```

LVM kullanılıyorsa akış farklıdır:

```bash
sudo pvresize /dev/sdb
sudo lvextend -r -l +100%FREE /dev/mapper/vg0-data
```

## 8. Backup ve Risk

Volume büyütmeden önce backup düşünün. Özellikle production verisi için:

- snapshot
- application-level backup
- restore testi

Volume'un büyümesi veri güvenliği anlamına gelmez. Yanlış mount, yanlış fstab veya yanlış filesystem komutu veri kaybına yol açabilir.

## 9. Docker Verisini Ayrık Volume Üzerine Taşıma { #9-docker-verisini-ayrik-volume-uzerine-tasima }

Docker kullanıyorsanız `/var/lib/docker` gibi alanları ayrık volume'a taşımak operasyonu kolaylaştırır.

Tipik model:

```bash
sudo mkdir -p /mnt/docker
sudo chown root:root /mnt/docker
```

Docker daemon config içinde `data-root` tanımlanır ve sonrasında servis yeniden başlatılır. Bu repo'daki Docker rehberi ile birlikte uygulayın.

## 10. Verify Matrix

`oci bv volume get --volume-id "$VOLUME_ID"` ile sağlayıcıdaki kapasiteyi, `lsblk` ile görünen aygıtı, `findmnt -M /mnt/data` ve `df -hT /mnt/data` ile dosya sistemini karşılaştırın. Aygıt genişlemiş ve doğrudan ext4 kullanıyorsa ikinci hacim artışı veya bölüm oluşturma önermeyin. Kaynak kimliğini ve yedeği doğrulayıp yalnız eksik katman için onay alın.

Kurulumdan sonra şu kontrolleri yapın:

```bash
lsblk
sudo blkid
df -hT
mount | grep /mnt/data
```

OCI tarafında:

```bash
oci bv volume list --compartment-id "$C" --all
oci bv volume get --volume-id "$VOLUME_ID"
oci compute volume-attachment list --compartment-id "$C" --instance-id "$INSTANCE_ID" --all
```

Eğer büyütme yaptınızsa:

```bash
df -hT | grep /mnt/data
```

Bu çıktıda yeni kapasite görünmelidir.
