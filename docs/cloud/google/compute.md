# Google Compute Engine

Compute Engine, Google Cloud üzerinde klasik Linux VM kurulumunun ana servisidir. Bu sayfa küçük production sunucuları için pratik bir başlangıç verir.

## 1. Instance Planlama

Kurulumdan önce şu kararları verin:

- machine type
- zone
- boot disk boyutu
- public veya private networking
- SSH erişim modeli

Öneri:

- düşük trafik host için küçük bir machine type
- production için SSD tabanlı boot disk
- kritik servisler için reserved static IP

## 2. Instance Oluşturma

Örnek komut:

```bash
gcloud compute instances create app-01 \
  --zone europe-west1-b \
  --machine-type e2-medium \
  --image-family debian-12 \
  --image-project debian-cloud \
  --boot-disk-size 30GB \
  --tags app-server
```

Ubuntu isterseniz image project farklıdır, ama mantık aynıdır.

## 3. SSH ile İlk Giriş

```bash
gcloud compute ssh app-01 --zone europe-west1-b
```

Bu akışın düzgün çalışması için:

- firewall SSH portunu açmış olmalı
- OS firewall SSH'ı engellememeli
- metadata / SSH key akışı uygun olmalı

İlk girişte yapmanız gerekenler:

1. `hostnamectl`
2. `timedatectl`
3. `locale`
4. `apt update && apt full-upgrade -y`
5. non-root sudo user doğrulaması

## 4. Uygulama Servisi İçin Temel Host Hazırlığı

Örnekte `app-01` dış trafiği karşılayan reverse proxy sunucusudur. SSH kuralındaki örnek IP’yi kendi yönetim IP’nizle değiştirin. Önce [VPC kurallarını](networking.md) inceleyin. Sağlayıcı konsolunu ve ilk oturumu açık tutun. UFW etkinleşince ikinci terminalden anahtarla giriş yapabildiğinizi doğrulayın.

```bash
sudo apt update
sudo apt full-upgrade -y
sudo apt install -y ufw curl git
sudo ufw default deny incoming
sudo ufw allow from 203.0.113.10 to any port 22 proto tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status verbose
```

## 5. Metadata ve Startup Script

Yalnız içeriğini denetlediğiniz `startup.sh` dosyasını kullanın. **Dene** içinde dosya hazırdır. Bu ve sonraki `gcloud` işlemlerini yönetim makinesinden yapın.

```bash
gcloud compute instances add-metadata app-01 \
  --zone europe-west1-b \
  --metadata-from-file startup-script=./startup.sh
```

Başlangıç scripti şunları yapabilir:

- package update
- logging agent setup
- host timezone/locale
- app user yaratma

## 6. Stop / Start / Reboot

Bu işlemler kesintiye yol açar. Bakım onayı olmadan uygulamayın. `reset` son çaredir. Her işlemden sonra durum geçişinin tamamlanmasını bekleyin.

```bash
gcloud compute instances stop app-01 --zone europe-west1-b
gcloud compute instances start app-01 --zone europe-west1-b
gcloud compute instances reset app-01 --zone europe-west1-b
gcloud compute instances list
```

`reset` daha serttir; kısa bir reboot gibi düşünün.

## 7. Serial Console ve Troubleshooting

SSH bozulursa serial console devreye girer.

```bash
gcloud compute instances get-serial-port-output app-01 --zone europe-west1-b
```

Bu çıktı:

- boot hataları
- network init problemleri
- disk mount sorunları
- cloud-init hataları

gibi durumlarda değerlidir.

## 8. Verify Matrix

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| Instance oluştu mu | `gcloud compute instances list` | `app-01` görünmeli |
| SSH çalışıyor mu | `gcloud compute ssh app-01 --zone europe-west1-b` | Giriş yapılabilmeli |
| Çalışıyor mu | `gcloud compute instances list` | Instance yeniden ayağa kalkmalı |
| Host kontrolü | `hostnamectl` | Beklenen hostname görünmeli |
| Cloud-init logu | `cloud-init status --long` | `done` veya beklenen state görünmeli |

