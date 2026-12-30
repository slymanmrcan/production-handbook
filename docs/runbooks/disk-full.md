# Disk alanı tükeniyor

Günlük döndürmeden sonra alan alarmı sürüyor. Yazma hataları kullanıcı işlemlerini etkiliyorsa yeni toplu işleri duraklatın. Veritabanı dosyalarını, olay kayıtlarını ve geri dönüş imajlarını koruyun. **Dene** içinde `/var/log` ayrı bir bölüm, olay günlüklerinin güvenli kopyası hazır.

## Alarmın geldiği bölümü bulun

```bash
findmnt -n -o SOURCE,FSTYPE -T /var/log
df -h /var/log
df -i /var/log
```

Örnekte blok kullanımı %97, inode kullanımı %6. Boş alan varken dosya oluşturulamıyorsa [inode tükenmesine](inode-full.md) bakın. Başka bir bağlama noktasında temizlik yapmak alarmı çözmez.

```bash
sudo du -xsh /var/log
sudo du -xhd1 /var/log | sort -h
journalctl --disk-usage
```

`df` yaklaşık 30 GiB kullanım gösterirken adlarıyla erişilebilen dosyalar yaklaşık 6 GiB tutuyor. İzin hatalarını, gizlenen bağlama noktalarını ve açık dosyaları araştırın. Büyük dizinlerde `du` ek G/Ç yükü oluşturabilir.

## Alanı tutan süreci belirleyin

```bash
sudo lsof +L1
sudo readlink /proc/2431/fd/7
systemctl show shipper.service -p CanReload --value
```

[lsof +L1](https://man7.org/linux/man-pages/man8/lsof.8.html) bağlantı sayısı sıfır olan açık dosyaları bulur. `shipper` silinmiş yaklaşık 24 GiB günlük dosyasını açık tutuyor. `7w` yazma tanıtıcısıdır. Gerçekte aygıtı, PID'yi ve tanıtıcı numarasını tekrar doğrulayın.

## Yazmayı kaybetmeden alanı geri kazanın

`CanReload=yes` uygulamanın günlük dosyasını yeniden açacağını garanti etmez. Bu eğitim servisinde [günlüğü yeniden açma](../how-to/logrotate.md) yöntemi belgelenmiş ve onaylanmıştır. Başka servise aynı işlemi uygulamadan önce uygulama sahibini çağırın.

```bash
sudo systemctl reload shipper.service
sudo readlink /proc/2431/fd/7
sudo lsof +L1 | grep -F '/var/log/'
echo $?
```

Örnekte tanıtıcı artık güncel dosyaya bağlıdır. Filtre eşleşme bulamadığı için 1 döner. Gerçekte tanıtıcı değişebilir. Boru hattı ilk komutun hatasını gizleyebilir. Yetkiyi ve `lsof` tanılarını inceleyin.

## Doğrulama ve geri dönüş

```bash
df -h /var/log
df -i /var/log
sudo tail -n 1 /var/log/shipper/events.log
```

Kullanım yaklaşık %20'ye düşmeli ve yeni yazma kaydı görünmeli. Yazma durduysa önceki günlük ayarını geri alın. Eski dosya içeriğini gerektiğinde korunan kopyadan ayrı bir yere çıkarın. Yeniden doluyorsa büyüme hızını ve saklama süresini kaydedin.

Docker alanı baskınsa `docker system df -v` ile hacimleri ve önbellekleri ayırın. [Bakım planını](../scripts/library/maintenance.md) gözden geçirin. Genel silme veya dosya kısaltma uygulamayın. Salt okunur dosya sistemi ya da cihaz hatasında [G/Ç müdahalesine](disk-io.md) geçin.
