# Disk, dosya sistemi ve LVM yönetimi

LVM fiziksel disk bölümünü bir depolama havuzuna ekler. Uygulamaya bu havuzdan mantıksal bir birim ayırırsınız. Dosya sistemi bu birimin üzerinde yer alır. **Dene** içinde boş bir 80 GiB diskle başlayıp bu katmanları sırayla kuracaksınız. Bağımsız **Kendini dene** alıştırması ise dolmaya yaklaşmış, önceden kurulu birimle başlar.

:::danger[Yanlış aygıt veri kaybına yol açar]
`mklabel` mevcut bölüm tablosunu değiştirir. `pvcreate` ve `mkfs` veri yazan işlemlerdir. Gerçekte diskin seri numarasını ve sağlayıcıdaki birim kimliğini karşılaştırın. Mevcut imza, bölüm, kullanım veya belirsizlik varsa durun. Geri yüklemesi sınanmış yedek olmadan ilerlemeyin. Sanal makinedeki korumalar gerçek komutlarda bulunmayabilir.
:::

## 1. Hedef diski belirleyin

```bash
lsblk -o NAME,SIZE,FSTYPE,TYPE,MOUNTPOINTS
df -hT
sudo blkid
sudo apt install parted lvm2
sudo pvs
sudo vgs
sudo lvs
```

Örnekte kök dizin `/dev/vda2` üzerindedir. Yeni disk `/dev/sdb` üzerinde bölüm yoktur. İlk üç LVM sorgusu boş döner. Gerçekte boş çıktı, aygıtın silinebileceğini kanıtlamaz.

## 2. Bölümü ve LVM katmanlarını oluşturun

Yalnızca **boş olduğu doğrulanmış yeni disk** için GPT tablosu oluşturun. Bir adım hata verirse sonrakine geçmeyin.

```bash
sudo parted /dev/sdb --script mklabel gpt
sudo parted /dev/sdb --script mkpart primary 1MiB 100%
sudo partprobe /dev/sdb
lsblk /dev/sdb
```

`sdb1` görünüyorsa önce fiziksel birimi (PV), sonra birim grubunu (VG) ve son olarak 50 GiB mantıksal birimi (LV) oluşturun.

```bash
sudo pvcreate /dev/sdb1
sudo vgcreate vg_data /dev/sdb1
sudo lvcreate -n lv_app -L 50G vg_data
sudo pvs
sudo vgs
sudo lvs
```

`lv_app`, `vg_data` içinde görünmeli. Bölüm hizalaması ve LVM üst verisi nedeniyle kullanılabilir alan 80 GiB'den biraz küçüktür.

## 3. Dosya sistemini oluşturun ve bağlayın

Burada ext4 kullanıyoruz. XFS kullanan bir sistemde büyütme aracını ayrıca doğrulayın. XFS için yerinde küçültme planlamayın.

```bash
sudo mkfs.ext4 /dev/vg_data/lv_app
sudo blkid /dev/vg_data/lv_app
sudo mkdir -p /srv/app
ls -la /srv/app
df -hT /srv/app
```

Dizin boş olmalı. Bağlama öncesinde `df` üst dosya sistemini, örnekte `/` kökünü gösterir. Dolu bir dizine disk bağlamak eski dosyaları gizler. Dizin doluysa durun ve veri taşıma planı hazırlayın.

```bash
sudo cp -n /etc/fstab /root/fstab.before-app
sudo cat /root/fstab.before-app
sudo nano /etc/fstab
```

Yedeğin güncel olduğunu doğrulayın. Kök satırını koruyup **bir kez** aşağıdaki satırı ekleyin. UUID sanal örneğe aittir. Gerçek sistemde az önce okuduğunuz UUID'yi kullanın.

```text
UUID=18162ed0-2038-4afb-afde-284cf205c658 /srv/app ext4 defaults,nodev,nosuid 0 2
```

```bash
sudo findmnt --verify --quiet && sudo systemctl daemon-reload
sudo mount /srv/app
findmnt /srv/app
df -hT /srv/app
```

[findmnt](https://man7.org/linux/man-pages/man8/findmnt.8.html) ile tablo denetimi başarısızsa bağlamayın ve yeniden başlatmayın. Dene yalnızca örnek kök kaydıyla yukarıdaki ek kaydı tanır. Bağlamadan sonra `/dev/mapper/vg_data-lv_app` ve `ext4` görmelisiniz. Uygulama bu diske bağımlıysa disk yokken kök dizine veri yazmaması için servis başlangıcını bağlamaya bağlayın. Sonraki planlı açılışta aynı kontrolleri yineleyin.

## 4. Alanı kontrollü büyütün

```bash
sudo vgs
sudo lvs
sudo lvextend -L +20G -r /dev/vg_data/lv_app
sudo vgs
sudo lvs
df -hT /srv/app
```

Örnekte `VFree` yaklaşık 30 GiB'den 10 GiB'ye iner. `LSize` 50 GiB'den 70 GiB'ye çıkar. [lvextend](https://man7.org/linux/man-pages/man8/lvextend.8.html) komutundaki `+` mevcut boyuta ekleme yapar. `-r` dosya sistemini de büyütmeye çalışır. LV büyümüş ama dosya sistemi aynı kalmışsa komutu tekrar etmeyin. Önce dosya sistemi hatasını inceleyin.

Ayrı bir örnekte grupta 24 GiB boş alan ve zorunlu 8 GiB rezerv varsa en fazla 16 GiB ayırabilirsiniz. 20 GiB isteği için yeni kapasite veya değişiklik onayı alın.

### Kök diski büyütürken

Önce `lsblk -f` ve `sudo pvs` ile gerçek aygıt zincirini bulun. Sağlayıcı diski büyüttükten sonra gerekiyorsa `growpart` ile ilgili bölümü, `pvresize` ile PV'yi büyütün. `sudo vgs` yeni alanı göstermeden LV adımına geçmeyin. Bu örneğin kök diski LVM kullanmadığı için bu işlem burada uygulanmaz.

## 5. Bağlamayı geri alın

Yalnız örneği sonlandırırken veya bakım penceresinde, uygulamayı ve yazan süreçleri durdurduktan sonra uygulayın. Başka değişiklikler varsa eski dosyanın tamamını geri yüklemek yerine yalnız eklediğiniz satırı kaldırın.

```bash
sudo umount /srv/app && sudo cp /root/fstab.before-app /etc/fstab
sudo findmnt --verify --quiet && sudo systemctl daemon-reload
findmnt /srv/app
sudo lvs
```

Bağlama kalktığında `findmnt` eşleşme bulamaz. LV ve veriler kalır. Bu işlem diski biçimlendirmeden önceki duruma döndürmez. Veri kaybında yazmayı durdurun ve doğrulanmış yedekten ayrı bir hedefe geri yükleyin.
