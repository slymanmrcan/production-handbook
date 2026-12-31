# AWS EBS: Blok Depolama ve Disk Operasyonu

EBS, AWS üzerinde kalıcı blok disk katmanıdır. Küçük production server'da uygulama verisi, log, yedek staging alanı veya database için kullanılır.

## 1. Temel Kural

EBS volume:

- aynı AZ içinde olmalı
- instance'a attach edilmeli
- dosya sistemi oluşturulduktan sonra mount edilmelidir
- root volume ile data volume aynı şey değildir

## 2. Volume Tipi Seçimi

Küçük prod için varsayılan tercih:

- `gp3`

Neden:

- gp2'ye göre daha esnek
- boyuttan bağımsız performans ayarı yapılabilir
- çoğu Linux sunucu için yeterli

## 3. Volume Oluşturma ve Attach

### Console Akışı

1. EC2 -> Elastic Block Store -> Volumes
2. Create Volume
3. Aynı AZ seç
4. `gp3` seç
5. İlgili instance'a attach et

### CLI ile Kontrol

```bash
aws ec2 describe-volumes --output table
aws ec2 describe-volumes --filters Name=status,Values=in-use --output table
```

## 4. Instance İçinde Diski Tanıma

Nitro tabanlı instance'larda disk isimleri genelde `nvme` olur.

```bash
lsblk
sudo blkid
```

Örnek cihazlar:

- `/dev/nvme1n1`
- `/dev/nvme1n1p1`
- `/dev/xvdf`

## 5. İlk Kurulum

`VOL` veri diskinin kimliği olmalı. `lsblk` ve `blkid` çıktısını envanterle karşılaştırın. Yalnız yeni, boş ve bağlı olmayan veri diskini biçimlendirin. **Dene** içinde disk boştur.

```bash
sudo mkfs.ext4 /dev/nvme1n1
sudo mkdir -p /data
```

UUID ile mount edin:

```bash
sudo blkid /dev/nvme1n1
sudo nano /etc/fstab
```

Örnek satır:

```fstab
UUID=<uuid> /data ext4 defaults,noatime,nofail 0 2
```

Uygula:

```bash
sudo mount -a
df -hT /data
findmnt /data
```

## 6. `DeleteOnTermination`

Bu ayar kritik:

- Root volume için bazen uygundur
- Data volume için çoğu zaman yanlış seçimdir

Prod data için düşünmeniz gereken soru:

- Instance terminate olursa bu disk de silinsin mi?

Çoğu durumda cevap `hayır`dır.

## 7. Volume Resize

EBS volume boyutunu AWS tarafında büyüttükten sonra Linux içinde de filesystem'i büyütmeniz gerekir.

### 1. Disk Boyutunu AWS'de Artır

Önce yedek alın. `VOL` ile örnekteki `/dev/nvme1n1` eşleşmesini doğrulayın. Aşağıdaki işlem ek maliyet oluşturur. Onaydan sonra 50 GiB veri diskini 100 GiB’a büyütün. Yeni boyut görünmeden dosya sistemine geçmeyin.

```bash
aws ec2 modify-volume --volume-id "$VOL" --size 100
aws ec2 describe-volumes --volume-ids "$VOL" --output table
lsblk
```

### 2. Dosya sistemini büyütün

Bu örnekte [ext4 doğrudan veri diski üzerindedir](https://docs.aws.amazon.com/ebs/latest/userguide/recognize-expanded-volume-linux.html). Bölüm, LVM veya XFS varsa durun ve [uygun yolu seçin](../../how-to/storage-lvm.md).

```bash
sudo resize2fs /dev/nvme1n1
```

### Verify

```bash
lsblk
df -hT /data
```

## 8. Snapshot

Snapshot, EBS volume'un noktasal yedeğidir. Backup stratejisinin temel parçasıdır.

### Snapshot Oluşturma

```bash
aws ec2 create-snapshot --volume-id "$VOL" --description "prod-data-snapshot"
```

### Snapshot Listeleme

`SNAP` değerini dönen snapshot kimliğinden alın. **Dene** içinde listeleme anında sanal işlem tamamlanır.

```bash
aws ec2 describe-snapshots --owner-ids self --output table
```

### Geri Dönüş

Snapshot'tan yeni volume oluşturun, sonra attach edin.

## 9. App-Consistent ve Crash-Consistent Farkı

Snapshot tek başına her zaman uygulama tutarlılığı sağlamaz.

- Crash-consistent: disk o anda ne haldeyse onu alır
- App-consistent: uygulama flush/freeze sonrası alınır

Database için mümkünse:

- önce backup script
- sonra snapshot
- gerekiyorsa `fsfreeze`

## 10. Küçük Prod İçin Önerilen Disk Modeli

| Kullanım | Öneri |
| :------- | :---- |
| OS | Root volume, gp3 |
| Uygulama verisi | Ayrı EBS volume |
| Loglar | Gerekirse ayrı volume |
| Backup staging | Ayrı küçük volume veya path |

## 11. Sık Hatalar

- Volume'u farklı AZ'de oluşturmaya çalışmak
- `mkfs` komutunu yanlış diske çalıştırmak
- `fstab`'de UUID yerine değişebilen device name kullanmak
- Resize sonrası filesystem büyütmeyi unutmak
- Snapshot'ı backup sanmak ama restore test yapmamak

## 12. Verify Matrix

VM sonlandırma onayından önce veri diskinin gerçek VolumeId değerini [bağlama kaydıyla](https://docs.aws.amazon.com/cli/latest/reference/ec2/describe-instances.html) karşılaştırın.

```bash
MAPPING_QUERY='Reservations[0].Instances[0].BlockDeviceMappings[].[DeviceName,Ebs.VolumeId,Ebs.DeleteOnTermination]'
aws ec2 describe-instances --instance-ids "$INSTANCE_ID" --query "$MAPPING_QUERY" --output text
aws ec2 describe-snapshots --snapshot-ids "$SNAP" --query 'Snapshots[0].[VolumeId,State]' --output text
```

Korunacak disk için `DeleteOnTermination` değeri `False` olmalı. Snapshot kaynağını ve `completed` durumunu doğrulayın. Aynı snapshot’tan izole diske dönüp örnek veriyi okuyana kadar sonlandırmayı bekletin.

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| Volume listesi | `aws ec2 describe-volumes --output table` | Volume görünmeli |
| Attach durumu | `aws ec2 describe-volumes --filters Name=status,Values=in-use --output table` | Attached volume görünmeli |
| Disk görünürlüğü | `lsblk` | Yeni disk görünmeli |
| UUID | `sudo blkid` | Mount için UUID görünmeli |
| Mount | `sudo mount -a` | Hata olmamalı |
| Filesystem | `df -hT /data` | Boyut doğru görünmeli |
| Snapshot | `aws ec2 describe-snapshots --owner-ids self --output table` | Snapshot görünmeli |

## 13. Sonraki Adımlar

- [AWS Concepts](concepts.md)
- [AWS EC2](ec2.md)
- [AWS Networking](networking.md)
- [AWS CLI](cli.md)
