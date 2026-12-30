# Paket Yönetimi ve Docker

## 1. APT ile güncelleme ve temizlik

**Dene** bu sayfada sanal bir Ubuntu 24.04 yönetici konsolu açar. Paket listesi ve sürümler örnektir. Gerçek sunucuda önce yedek, kurtarma yolu ve bakım penceresini doğrulayın. Aşağıdaki yönetim komutlarını yetkili hesapla çalıştırın.

```bash
sudo apt update
apt list --upgradable
sudo apt upgrade
sudo apt autoremove --purge
sudo apt clean
```

`update` dizini yeniler. `upgrade` ve `autoremove` onayından önce planı okuyun. Otomatik kurulmuş bir bağımlılığı hâlâ kullanıyorsanız kaldırmayı iptal edin ve gerekirse `sudo apt-mark manual PAKET` ile işaretleyin. `--purge` paket ayarlarını da silebilir. `clean` indirilen paket arşivlerini temizler.

### Geçici sürüm sabitleme

Aşağıdaki örneği **Dene** içinde `tree` paketiyle deneyin. Gerçek bir istisna için bitiş tarihi belirleyin. Sabitlenen paketin güvenlik yamaları da gecikebilir.

```bash
sudo apt install tree
sudo apt-mark hold tree
apt-mark showhold
sudo apt-mark unhold tree
apt-mark showhold
```

İlk listede `tree` görünmeli, ikinci listeden kalkmalıdır. `unhold` tek başına güncelleme kurmaz.

## 2. Docker Kurulumu (Resmi Yöntem)

Bu örnek temiz bir Ubuntu sunucusu içindir. Mevcut bir Docker veya containerd kurulumu varsa önce çalışan iş yüklerini ve veri taşıma planını inceleyin. [Ubuntu için Docker belgelerindeki](https://docs.docker.com/engine/install/ubuntu/) çakışan paketleri kontrol edin. Debian için [Debian deposunu](https://docs.docker.com/engine/install/debian/) kullanın.

### Kurulum ve kontrol

Depo, imza anahtarı ve kurulum adımları [Docker kurulum rehberinde](docker.md) yer alıyor. Dene oturumları sayfalar arasında paylaşılmaz. Bu sayfada kurulum öncesi sonucu görün ve kurulum rehberinde aynı kontrolleri tekrarlayın.

```bash
command -v docker
sudo docker version
docker compose version
```

İlk komut istemcinin yolunu verir. İstemci var ama sunucu bilgisi yoksa daemon durumunu ve soket yetkisini inceleyin. Son komut Compose eklentisini kontrol eder.

## 3. Haricî paket depoları

Önce dağıtımın paketlerini inceleyin. Haricî depo gerekiyorsa dağıtım, sürüm ve mimari desteğini üreticiden doğrulayın. İmza anahtarını yalnız o depoya bağlayın.

## 4. Snap ve Flatpak

Aynı yazılımın birden fazla kurulumunu yönetmek güncelleme takibini zorlaştırır. Kurulumu değiştirmeden önce hangi paketin çalıştığını, verinin nerede tutulduğunu ve güncelleme sorumluluğunu belirleyin. Snap paketlerinin salt okunur bağlama noktaları tek başına disk doluluğu belirtisi değildir.

## 5. Güncelleme sonrası servis kontrolü

Bir kütüphane güncellendiğinde çalışan süreç eski kopyayı kullanmaya devam edebilir. Paket kurulum betikleri de servisleri yeniden başlatabilir. Güncelleme zamanını buna göre seçin.

- **Ubuntu 24.04 Server** imajlarında APT'nin çağırdığı `needrestart` varsayılan olarak etkilenen servisleri doğrudan yeniden başlatır. İstisnalar ve yerel ayarlar sonucu değiştirebilir. [Ubuntu 24.04 davranış değişikliği](https://discourse.ubuntu.com/t/needrestart-changes-in-ubuntu-24-04-service-restarts/44671)
- **Ubuntu 22.04 ve Debian 12** üzerinde kurulu paketi, yerel ayarları ve APT çağrı biçimini kontrol edin. Etkileşimli oturum ile otomatik güncelleme farklı davranabilir. Tüm sunucularda otomatik modu zorlamayın.

```bash
dpkg -s needrestart
sudo needrestart -r l
```

Paket eksikse ilk sorgu hata verir ve listeleme komutu bulunamaz. Kurup tekrar denetleyin.

```bash
sudo apt install needrestart
dpkg -s needrestart
```

Dene oturumu, eksik paketi göstermek için `needrestart` kurulu olmadan başlar. Kurulumdan sonra [listeleme modunu](https://manpages.debian.org/bookworm/needrestart/needrestart.1.en.html) deneyin.

```bash
sudo needrestart -r l
systemctl --failed
```

İlk komut servisleri yeniden başlatmaz. Örnek makinede bekleyen servis yoktur. Gerçek sunucuda yeniden başlatılması gereken servisleri ve çekirdek uyarısını ayrı değerlendirin. Başarısız birim varsa yeni güncellemeyi durdurun, günlükleri ve uygulama sağlık yanıtını kontrol edin. Gerekirse test edilmiş yedeğe dönün. [Servis kesintisi prosedürü](../runbooks/service-down.md)
