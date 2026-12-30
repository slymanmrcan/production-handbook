# Boş alan varken inode tükenmesi

Önizleme üreten servis yeni dosya oluşturamıyor. Üreticiyi duraklatın veya yeni işleri kuyrukta tutun. Kullanıcı yüklemelerini, iş kuyruklarını ve yeniden üretilebilir önbelleği birbirinden ayırın.

## Blok ve dosya sayısını karşılaştırın

```bash
df -h /srv/previews
df -i /srv/previews
sudo du --inodes -xd1 /srv/previews
```

**Dene** içinde blokların %16'sı dolu, boş inode sayısı sıfır. `du --inodes` dosyalarla birlikte dizinleri de sayar. Örnek önbellekte 65.000 dosya ve dizinin kendisi bulunur. `-x` diğer dosya sistemlerine geçişi önler. Büyük ağaçları yoğun saatlerde tekrar tekrar taramayın.

Inode varsa dosya sistemi kotasını, hesap yetkisini ve [blok kullanımını](disk-full.md) inceleyin. Dosyanın eski olması işin teslim edildiğini kanıtlamaz.

## Yeni dosya üretimini sınırlayın

```bash
systemctl is-active preview
cat /etc/systemd/system/preview.service.d/50-local.conf
journalctl -u preview -b -n 20 --no-pager
```

Sanal servis açılırken yalnız kendine ait, yeniden üretilebilir önizlemeleri sınıra indirir. Ayar ve yedek dizini dolu bölümün dışındadır. Bu davranış uygulamaya özeldir. Gerçekte üretici onayı, veri sınıfı ve geri yükleme yolu kesinleşmeden temizlik başlatmayın.

**Yalnız Dene içinde** mevcut kesiti değiştirin. Doğrulama başarısızsa durun.

```bash
sudo cp -n /etc/systemd/system/preview.service.d/50-local.conf /etc/systemd/system/preview.before
sudo nano /etc/systemd/system/preview.service.d/50-local.conf
```

```ini
[Service]
Environment=PREVIEW_CACHE_MAX_FILES=5000
```

```bash
sudo systemd-analyze verify preview.service
sudo systemctl daemon-reload
sudo systemctl restart preview
```

## Sonucu doğrulayın

```bash
systemctl is-active preview
df -i /srv/previews
sudo du --inodes -xd1 /srv/previews
```

Örnekte `IFree` 60.000 olur. Önbellek diziniyle birlikte 5.001 inode kullanır. Gerçekte hizmet hesabıyla tek bir deneme önizlemesi üretin, işin bir kez tüketildiğini ve boş inode sayısının kararlı kaldığını doğrulayın.

## Geri dönüş ve yardım çağrısı

Önbellek sınırı yeniden üretim yükünü artırıyorsa yeni işleri azaltın. Kapasite yeterliyse `preview.before` içindeki onaylı değere dönüp aynı doğrulama ve başlatma sırasını izleyin. Ayarı geri almak kaldırılmış dosyaları geri getirmez. Kaynağı belirsiz veri, azalmayan doluluk veya kök bölümde tahsis hatası varsa depolama ekibine devredin.
