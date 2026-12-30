# Otomatik Güvenlik Güncellemeleri

`unattended-upgrades` izin verdiğiniz kaynaklardaki güncellemeleri zamanlayıcıyla kurar. Bu örnek Ubuntu içindir. Debian'da dağıtımla gelen `Origins-Pattern` kurallarını koruyun. Değişiklikten önce APT ayarlarının yedeğini alın ve [bakım penceresini](../how-to/package-management.md) planlayın.

## 1. Kurulum

Paketi kurun:

```bash
sudo apt update
sudo apt install -y unattended-upgrades apt-listchanges
```

## 2. Günlük denetimi açın

Önce mevcut değerleri okuyun. Başka ayarları silmeden aşağıdaki üç anahtarı düzenleyin. Süreler gün cinsindendir. Zamanlayıcının rastgele gecikmesi nedeniyle çalışma saati değişebilir.

```bash
sudo nano /etc/apt/apt.conf.d/20auto-upgrades
```

İçeriği şöyle olmalı:

```apt
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
```

- **Update-Package-Lists "1":** Her gün paket listesini güncelle (`apt update`).
- **Unattended-Upgrade "1":** Her gün izin verilen güncellemeleri denetle ve uygun olanları kur.
- **AutocleanInterval "7":** 7 günde bir önbelleği temizle.

## 3. İzin verilen kaynaklar ve yeniden başlatma

Ana ayarlar `/etc/apt/apt.conf.d/50unattended-upgrades` dosyasındadır.
Dağıtımın sağladığı diğer kaynakları koruyun. Dene örneğinde güvenlik satırı özellikle kapalı başlar.

```bash
sudo nano /etc/apt/apt.conf.d/50unattended-upgrades
```

Bu dosyada çoğu ayar `//` ile yorum satırı halindedir. Aşağıdaki adımları izleyin:

1.  **Allowed-Origins (Kontrol Edin):**
    Genelde varsayılan olarak açıktır. `${distro_id}:${distro_codename}-security` satırının başında `//` **olmadığından** emin olun.

    ```apt
    Unattended-Upgrade::Allowed-Origins {
        "${distro_id}:${distro_codename}-security";
    };
    ```

2.  **Temizlik ve yeniden başlatma** politikalarını ayrı değerlendirin. Otomatik yeniden başlatma varsayılan olarak kapalıdır. Bakım penceresi, konsol erişimi ve açılış sonrası servis kontrolleri hazır olmadan açmayın. Otomatik paket temizliği için de önce kaldırılacak bağımlılıkları inceleyin.

    ```apt
    Unattended-Upgrade::Automatic-Reboot "false";
    ```

    Bu ayar yalnızca makinenin yeniden başlatılmasını denetler. Paket kurulumu sırasında servisler yeniden başlayabilir.

## 4. İleri Düzey Ayarlar

### Geçici paket istisnası

:::caution[Güvenlik yamalarını engellemeyin]
`libc6`, çekirdek, OpenSSH veya web sunucusunu topluca hariç tutmayın. Bir istisna, o paketin yamalarıyla birlikte ona bağımlı güncellemeleri de engelleyebilir. [Ubuntu belgelerine](https://ubuntu.com/server/docs/how-to/software/automatic-updates/) göre eşleştirme paket adının başından yapılır. Tam ad için sonuna `$` ekleyin.
:::

Yalnız doğrulanmış bir uyumsuzlukta gerekçeyi, sorumluyu, geçici önlemi ve bitiş tarihini kaydedin. Aşağıdaki hayalî paket adı sadece eşleştirmeyi gösterir.

```apt
Unattended-Upgrade::Package-Blacklist {
    "ornek-uygulama$";
};
```

**Dene** içinde önce 5. bölümdeki kuru denemeyi çalıştırın. Sonra yukarıdaki bloğu `50unattended-upgrades` dosyasına ekleyip tekrar deneyin.

```bash
apt-config dump | grep Package-Blacklist
sudo unattended-upgrade --dry-run --debug
```

Örnekte yalnız `ornek-uygulama` dışarıda kalır. Sondaki `$` işaretini kaldırırsanız `ornek-uygulama-cli` de eşleşir. Denemeden sonra eklediğiniz bloğu kaldırın. Başka istisna yoksa Dene içinde `grep` eşleşme bulamaz. İki paket de yeniden denetlenmelidir.

Gerçek sunucuda istisna süresi dolduğunda ilgili satırı kaldırın. Kuru denemeyi yineleyin, ardından bakım penceresinde kurulan sürümü doğrulayın. Beklenmeyen paketler dışlandıysa yedek ayarlara dönün.

### Diğer Depoları (Docker, Nginx) Dahil Etme

Haricî bir depoyu eklemek tek başına otomatik güncellemeye izin vermez. Deponun imzasını ve `InRelease` içindeki `Origin` ile `Suite` alanlarını doğrulayın. Kuru denemede beklenen kaynakları ve güncellenecek paketleri karşılaştırın.

### E-Posta Bildirimi

Bu ayar için sunucuda e-posta gönderimi yapılandırılmış olmalı. Örnek adresi kendi alıcı adresinizle değiştirin ve test iletisinin teslim edildiğini doğrulayın.

```apt
Unattended-Upgrade::Mail "admin@example.com";
Unattended-Upgrade::MailReport "on-change"; // Sadece güncelleme olursa yaz
```

## 5. Test Etme (Dry Run)

Ayarları paket kurmadan sınayın.

```bash
apt-config dump | grep Periodic
sudo unattended-upgrade --dry-run --debug
```

Tarayıcıda **Dene** ile önce paketi kurun. `20auto-upgrades` dosyasına günlük ayarları kaydedin ve `50unattended-upgrades` içinde güvenlik kaynağının başındaki `//` işaretini silin. `apt-config` kaydedilen sıklığı gösterir. `--dry-run` paket kurmadan kaynak seçimini sınar. Sanal paketler örnektir. Dene, istisna olarak küçük harf, rakam ve kısa çizgi içeren basit adları ve sondaki `$` işaretini tanır. Tam düzenli ifade desteği, bağımlılık çözümü, e-posta teslimi ve gerçek paket kurulumu bu denemenin kapsamı dışındadır.

## 6. Logları İzleme

Son çalıştırmanın zamanını ve kurulan paketleri günlükten kontrol edin. Günlüğü okumak için yönetici yetkisi gerekebilir.

```bash
# Ana log dosyası
cat /var/log/unattended-upgrades/unattended-upgrades.log

# Son 10 satır
tail -n 10 /var/log/unattended-upgrades/unattended-upgrades.log
```

## 7. Servis Durumu

Otomatik yükseltmeyi tetikleyen systemd zamanlayıcısını kontrol edin.

```bash
systemctl status apt-daily-upgrade.timer
```

Zamanlayıcı beklerken `Active: active (waiting)` görünür. Bu tek başına güncelleme kurulduğunu kanıtlamaz. Kuru deneme kaydını gerçek kurulumla karıştırmayın. Kurulu sürümü ve servis sağlığını ayrıca doğrulayın.

## 8. Güncelleme Bildirimleri (MOTD) 📢

SSH ile sunucuya giriş yaptığınızda karşınıza çıkan _"3 updates can be applied immediately"_ yazısını sağlayan araç `update-notifier-common` paketidir.

### Kontrol Etme

Sisteminizde yüklü değilse (Ubuntu Minimal sürümlerde olmayabilir):

```bash
apt list --installed update-notifier-common
```

Yüklü değilse kurun:

```bash
sudo apt install update-notifier-common
```

### Nasıl Çalışır?

Bu araç `/var/lib/update-notifier/updates-available` adında bir dosyayı günceller. SSH girişinde (PAM modülü) bu dosya okunur ve size mesaj olarak gösterilir.

Eğer mesajın güncel olmadığını düşünüyorsanız, manuel olarak tetikleyebilirsiniz:

```bash
/usr/lib/update-notifier/update-motd-updates-available
```
