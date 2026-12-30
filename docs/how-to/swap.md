# Swap alanı oluşturma ve geri alma

Linux, bellek baskısı altında kullanılmayan bellek sayfalarını swap alanına taşıyabilir. Boyutu belirlerken yük altındaki bellek tüketimini, disk gecikmesini ve boş alanı ölçün. Tüm sunucular için geçerli bir RAM çarpanı yoktur.

## 1. Başlangıç durumunu kontrol edin

```bash
free -h
swapon --show
df -hT
cat /etc/fstab
```

`free` çıktısında swap satırının **total** sütununa bakın. `used` değerinin sıfır olması swap bulunmadığı anlamına gelmez. **Dene** makinesinde başlangıçta etkin alan yoktur. Örnek, ext4 üzerinde yeni bir 2 GiB dosya kullanır.

Gerçekte `/swapfile` mevcutsa durun. Önce dosyanın kime ait olduğunu ve nasıl kullanıldığını belirleyin. [swapon kılavuzuna](https://man7.org/linux/man-pages/man8/swapon.8.html) göre boşluklu dosyalar ve bazı dosya sistemlerinde `fallocate` ile ayrılan alanlar reddedilebilir. Btrfs gibi özel gereksinimli sistemlerde dosya sistemi belgelerini izleyin.

## 2. Dosyayı hazırlayın

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
stat -c '%U %G %a' /swapfile
```

Sahip ve grup `root root`, izin `600` olmalı. İzinleri doğrulamadan biçimlendirmeyin.

```bash
sudo mkswap /swapfile
sudo swapon /swapfile
swapon --show
free -h
```

`mkswap` imzayı yazar. Yalnız `swapon` sonrasında etkin alanı görürsünüz. Dene içinde biçimlendirmeden önce etkinleştirmeyi deneyerek hata durumunu da inceleyebilirsiniz.

## 3. Sonraki açılışı hazırlayın

```bash
sudo cp -n /etc/fstab /root/fstab.before-swap
sudo cat /root/fstab.before-swap
grep swap /etc/fstab
```

Güncel bir yedek olmadan ilerlemeyin. İlk denemede `grep` eşleşme bulmayabilir. Kaynak zaten tanımlıysa ikinci kez eklemeyin. Yorumlu satırı düzeltmek için `sudo nano /etc/fstab` kullanın. Yalnız kayıt yoksa aşağıdaki satırı **bir kez** ekleyin.

```bash
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
sudo findmnt --verify --quiet && sudo systemctl daemon-reload
grep '^/swapfile ' /etc/fstab
```

Tek satır görünmeli. Denetim başarısızsa hatayı düzeltmeden yeniden başlatmayın. Sonraki planlı açılışta `swapon --show` ile gerçek etkinliği doğrulayın.

## 4. Swappiness değerini ölçerek değiştirin

[Linux çekirdek belgelerinde](https://docs.kernel.org/admin-guide/sysctl/vm.html#swappiness) `vm.swappiness` aralığı 0–200'dür. Değer, swap ile dosya sistemi üzerinden sayfa geri kazanmanın göreli maliyetini etkiler. `100` eşit maliyeti temsil eder. `0` swap'ı tamamen kapatmaz.

```bash
sysctl vm.swappiness
sudo sysctl vm.swappiness=10
cat /proc/sys/vm/swappiness
```

`10` yalnız bir deneme değeridir. Gerçek yükte gecikme ve bellek baskısını karşılaştırın. Örnekte önceki değer `60` olduğu için geri dönüş aşağıdaki gibidir.

```bash
sudo sysctl vm.swappiness=60
sysctl vm.swappiness
```

## 5. Geri dönüş

Yalnız bu denemede oluşturduğunuz dosya için uygulayın. Önce bellek baskısını ve kullanılan swap miktarını kontrol edin. RAM yetersizse durun. `swapoff` başarısız olursa dosyayı silmeyin.

```bash
free -h
swapon --show
sudo swapoff /swapfile
swapon --show
```

Dosya etkin listeden kalktıktan sonra `/etc/fstab` içinden yalnız eklediğiniz satırı kaldırın. Kök dosya sistemi kaydını koruyun.

```bash
sudo nano /etc/fstab
```

```bash
sudo findmnt --verify --quiet && sudo systemctl daemon-reload
cat /etc/fstab
```

Denetim geçtiyse ve artık bu dosyaya başvuru yoksa silin.

```bash
sudo rm /swapfile
free -h
```
