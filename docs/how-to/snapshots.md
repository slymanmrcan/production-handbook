# Timeshift ile değişiklik öncesi sistem görüntüsü

[Timeshift](https://github.com/linuxmint/timeshift) sistem dosyalarını ve ayarlarını geri almak için kullanılır. Kullanıcı dizinleri varsayılan olarak kapsam dışındadır. `/root`, uygulama verisi, ayrı diskler ve veritabanlarının korunduğunu varsaymayın. Önce [bağımsız yedeği](backups.md) ve [geri yükleme kaydını](disaster-recovery-drill.md) doğrulayın.

## Hedefi belirleyin

**Dene** içindeki Ubuntu makinesinde kök bölüm `/dev/vda2`, ayrı ext4 hedef `/dev/vdb1` ve bağlantı noktası `/mnt/snap` olarak hazırlanmıştır. Gerçek disk adlarını kendiniz doğrulayın.

```bash
df -Th /
lsblk -f
df -Th /mnt/snap
```

`df` çıktısında hedef dizin hâlâ kök diski gösteriyorsa durun. UUID, dosya sistemi, boş alan ve bağlantı noktasını eşleştirin. Kaynak, değişim hızı ve saklama sayısına göre alan ayırın.

| Kip | Ne zaman kullanılır? | Sınır |
| --- | --- | --- |
| RSYNC | Örnekteki gibi ayrı bir Linux dosya sistemine kopyalarken | İlk kopya alan ve zaman gerektirir. Sonraki görüntüler değişmeyen dosyaları hard link ile paylaşır. |
| BTRFS | Timeshift’in desteklediği Ubuntu tipi `@` ve uygun `@home` düzeninde | Aynı aygıt kaybolursa üzerindeki görüntüler de kaybolabilir. Alt birim düzenini önceden kontrol edin. |

## Paketi kurun ve listeyi okuyun

Gerçek sunucuda önce `apt-cache policy timeshift` ile dağıtımınızdaki paketi inceleyin. [Ubuntu 24.04 komut seçenekleri](https://manpages.ubuntu.com/manpages/noble/en/man1/timeshift.1.html) kurulu sürümde `timeshift --help` ile karşılaştırılabilir.

```bash
sudo apt-get update
sudo apt-get install -y timeshift
command -v timeshift
```

```bash
sudo timeshift --list --snapshot-device /dev/vdb1
```

İlk liste boşsa [Timeshift](https://github.com/linuxmint/timeshift/blob/master/src/AppConsole.vala) başarısız durum döndürebilir. `No snapshots found` ile bağlama ve izin hatalarını ayırın. Hedefi doğrulamadan devam etmeyin.

## Tek seferlik görüntü alın

Yalnız örnek hedefte aşağıdaki komutu kullanın. `--tags O` isteğe bağlı görüntüyü belirtir. `--create` her çağrıda yeni görüntü ister. Dene tek sanal kayıt oluşturur ve tarih, etiket, açıklama alanlarını gösterir. Disk kopyalamaz.

```bash
sudo timeshift --create --rsync --snapshot-device /dev/vdb1 --comments pre-change --tags O
sudo timeshift --list --snapshot-device /dev/vdb1
```

`pre-change` açıklamasını, zamanı ve hedefi karşılaştırın. Gerçekte boş alanı yeniden ölçün. Saklama politikasını kurulu sürüm üzerinden ayarlayın. Onaylı bir kurtarma noktası kalmadan eski görüntüleri silmeyin.

## Bakım kararı ve geri dönüş

1. SSH olmadan sağlayıcı konsoluna veya kurtarma ortamına erişimi fiilen sınayın. Kök disk, önyükleme bölümleri ve şifreleme anahtarlarını kaydedin. Bunlar veya bağımsız veri yedeği eksikse bakımı erteleyin.
2. Yalıtılmış bir kopyada kurtarma ortamını başlatın. `sudo timeshift --list` ile görüntüyü seçin. Etkileşimli `sudo timeshift --restore` öncesinde hedef UUID’yi, EFI bölümünü ve önyükleyici seçimini doğrulayın. Yanlış hedefte onay vermeyin.
3. İlk açılışta kök dosya sistemini, başarısız servisleri ve uygulamayı denetleyin. Dene burada **mevcut** makinenin durumunu gösterir. Gerçek kurtarmanın kanıtını kurtarılan makineden alın.

```bash
df -Th /
systemctl --failed
systemctl is-active app
curl -fsS http://127.0.0.1:4000/healthz
```

Deneme başarısızsa kopyayı trafiğe açmayın. Önceki çalışan diski koruyun. Sağlayıcı snapshot'ında da kapsanan diskleri, uygulama tutarlılığını ve ayrı bir makineye geri yüklemeyi doğrulayın. Timeshift kurulumu tek başına GRUB menüsü veya her paket yükseltmesinden önce otomatik görüntü oluşturma garantisi vermez.
