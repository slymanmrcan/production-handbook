# Disk ve kaynak komutları

**Dene** içinde `/var/log` ayrı bir ext4 bölümüdür. Günlük döndürme sonrası alarm sürüyor. Bu örnekte olay kayıtlarının güvenli kopyası alınmış. Dosya silmeden alanın nerede tutulduğunu bulun.

## Doğru dosya sistemini bulun

```bash
findmnt -n -o SOURCE,FSTYPE -T /var/log
df -h /var/log
df -i /var/log
```

[findmnt -T](https://man7.org/linux/man-pages/man8/findmnt.8.html) verilen yolun bulunduğu dosya sistemini seçer. `df -h` blok kullanımını, `df -i` inode kullanımını gösterir. Örnekte alanın %97'si, inode'ların yalnız %6'sı kullanılıyor.

## Dizin boyutuyla karşılaştırın

```bash
sudo du -xsh /var/log
sudo du -xhd1 /var/log | sort -h
journalctl --disk-usage
```

`du -x` aynı dosya sistemindeki erişilebilir adları sayar. `df` 30 GiB kullanıldığını gösterirken dizin toplamı yaklaşık 6 GiB. İzin hatalarını, farklı bağlama noktalarını, anlık görüntüleri ve silinmiş açık dosyaları araştırın. Journal boyutu tek başına tüm farkı açıklamaz.

## Açık dosyayı bulun

```bash
sudo lsof +L1
sudo readlink /proc/2431/fd/7
systemctl show shipper.service -p CanReload --value
```

[lsof +L1](https://man7.org/linux/man-pages/man8/lsof.8.html) bağlantı sayısı sıfır olan açık dosyaları seçer. Burada PID `2431`, tanıtıcı `7w` ve boyut `25769803776` bayt, yani 24 GiB. `readlink` yolunda dosya tanıtıcısının yalnız numarası kullanılır. Gerçek sistemde aygıtı ve PID'yi yeniden kontrol edin.

## Alanı geri kazanın ve doğrulayın

`CanReload=yes` servisin yeniden yükleme işlemini desteklediğini gösterir. Günlüğü yeniden açıp açmadığını uygulamanın belgelerinden doğrulayın. **Yalnız bu provada** `shipper` için onaylı işlem aşağıdadır.

```bash
sudo systemctl reload shipper.service
sudo readlink /proc/2431/fd/7
sudo lsof +L1 | grep -F '/var/log/'
echo $?
```

Örnekte tanıtıcı artık güncel dosyaya işaret eder. `grep` eşleşme bulamadığında 1 döner. İlk komutun hata vermediğini boru hattı dışında da kontrol edin. Gerçek sistemde tanıtıcı numarası değişebilir.

```bash
df -h /var/log
sudo tail -n 1 /var/log/shipper/events.log
```

Kullanım yaklaşık 6 GiB'a düşmeli ve yeni bir kayıt görünmeli. Yazma kesilirse başka dosya silmeyin. Önceki günlük ayarını geri alın, uygulamanın desteklediği yeniden açma yöntemini kullanın ve [disk doluluğu müdahalesine](../../runbooks/disk-full.md) geçin.

## Kaynak baskısını ayırın

```bash
uptime
free -h
vmstat 1 3
```

`available` değerini ve son iki aralıktaki `si`, `so`, `b`, `wa` alanlarını karşılaştırın. [Performans teşhisi](../../troubleshooting/performance.md) ile aynı zaman aralığındaki uygulama gecikmesini inceleyin.

| Gerçek sunucudaki soru | Komut ve yorum |
| --- | --- |
| Hangi cihaz bağlı? | `lsblk -f` ve `findmnt -T /var/log` ile kaynağı, dosya sistemi türünü ve seçenekleri eşleştirin. |
| Hangi dizin büyümüş? | `sudo du -xhd1 /var` ile başlayın. Ayrı bağlanmış alt dizinleri ayrıca ölçün. Docker için `docker system df -v` kullanın. |
| Cihaz bekletiyor mu? | `iostat -xz -y 1 3` ile kuyruk ve bekleme süresini inceleyin. Çekirdek hatalarını `sudo journalctl -k -b --no-pager` ile zaman açısından karşılaştırın. |

Biçimlendirme, imza silme ve bölüm düzenleme teşhis adımları değildir. [LVM ve dosya sistemi büyütme](../../how-to/storage-lvm.md) öncesinde aygıtı, dosya sistemini ve geri yüklenebilir yedeği doğrulayın.
