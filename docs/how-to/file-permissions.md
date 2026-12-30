# Dosya İzinleri (chmod, chown, umask) 🔐

Linux'ta dosya ve dizin izinleri, sistemin güvenliğinin temelidir. Bu rehber, izinleri nasıl okuyacağınızı, değiştireceğinizi ve yöneteceğinizi anlatır.

---

## 🔍 İzin Yapısı {#izin-yapisi}

### İzin Gösterimi

```bash
ls -l dosya.txt
```

Örnek çıktıdaki boyut, kullanıcı ve tarih değişebilir. En soldaki on karakteri inceleyin.

```text
-rw-r--r-- 1 user group 1234 Jan 22 10:00 dosya.txt
│││││││││  │ │    │     │    │            │
│││││││││  │ │    │     │    │            └─ Dosya adı
│││││││││  │ │    │     │    └─ Tarih
│││││││││  │ │    │     └─ Boyut
│││││││││  │ │    └─ Grup
│││││││││  │ └─ Sahip (owner)
│││││││││  └─ Link sayısı
││││││││└─ Diğer kullanıcılar (others): r-- (okuma)
│││││└─ Grup (group): r-- (okuma)
││└─ Sahip (owner): rw- (okuma + yazma)
└─ Dosya tipi: - (normal dosya)
```

### Dosya Tipleri

| Sembol | Tip               |
| :----- | :---------------- |
| `-`    | Normal dosya      |
| `d`    | Dizin (directory) |
| `l`    | Sembolik link     |
| `c`    | Karakter cihazı   |
| `b`    | Blok cihazı       |
| `s`    | Socket            |
| `p`    | Named pipe        |

### İzin Tipleri

| Sembol | İzin                 | Sayısal | Dosya                 | Dizin                     |
| :----- | :------------------- | :------ | :-------------------- | :------------------------ |
| `r`    | Read (Okuma)         | 4       | Dosya içeriğini okuma | Dizin içeriğini listeleme |
| `w`    | Write (Yazma)        | 2       | Dosyayı değiştirme    | `x` ile birlikte dosya oluşturma ve silme     |
| `x`    | Execute (Çalıştırma) | 1       | Dosyayı çalıştırma    | Dizini geçme ve adı bilinen öğeye erişme         |
| `-`    | İzin yok             | 0       | -                     | -                         |

---

## 👁️ İzinleri Görüntüleme {#izinleri-goruntuleme}

```bash
# Dosya izinlerini göster
ls -l dosya.txt

# Dizin izinlerini göster (dizinin kendisi)
ls -ld /var/www

# Tüm dosyaları göster (gizli dahil)
ls -la

# İnsan okunabilir boyutlarla
ls -lh

# Sayısal izinlerle göster
stat -c "%a %n" dosya.txt
# Çıktı: 644 dosya.txt
```

---

## 🔧 chmod - İzin Değiştirme {#chmod}

### Sayısal Yöntem (Octal)

```bash
# Sayısal izin hesaplama:
# r (4) + w (2) + x (1) = 7 (tüm izinler)
# r (4) + w (2) = 6 (okuma + yazma)
# r (4) + x (1) = 5 (okuma + çalıştırma)
# r (4) = 4 (sadece okuma)

# Örnek: 755
# 7 (rwx) = Sahip: okuma + yazma + çalıştırma
# 5 (r-x) = Grup: okuma + çalıştırma
# 5 (r-x) = Diğerleri: okuma + çalıştırma

chmod 755 script.sh
chmod 644 config.txt
chmod 600 secret.key
chmod 700 private_dir
```

### Sembolik Yöntem

```bash
# Kullanıcı tipleri:
# u = user (sahip)
# g = group (grup)
# o = others (diğerleri)
# a = all (hepsi)

# İşlemler:
# + = izin ekle
# - = izin kaldır
# = = izinleri ayarla (diğerlerini sıfırla)

# Örnekler:
chmod u+x script.sh          # Sahibe çalıştırma izni ekle
chmod g-w file.txt           # Gruptan yazma iznini kaldır
chmod o-r secret.txt         # Diğerlerinden okuma iznini kaldır
chmod a+r public.txt         # Herkese okuma izni ekle
chmod u=rwx,g=rx,o=r file   # İzinleri ayarla (754)
chmod a+x script.sh          # Herkese çalıştırma ekle
```

### Dizin ağacında izinler

Tüm dosyalara tek bir çalıştırma izni vermeyin. Yalnız genel erişime açık statik dosyalardan oluşan bir test dizininde dosya ile dizini ayrı seçin. Özel dosya veya yazılabilir uygulama dizini varsa önce kapsamı daraltın.

```bash
sudo find /var/www/html -type d -exec chmod 755 {} \;
sudo find /var/www/html -type f -exec chmod 644 {} \;
sudo -u www-data test -r /var/www/html/index.html
```

### Yaygın İzin Kombinasyonları

| İzin        | Sayısal | Kullanım                                |
| :---------- | :------ | :-------------------------------------- |
| `rwx------` | 700     | Özel dizinler (sadece sahip erişebilir) |
| `rwxr-xr-x` | 755     | Çalıştırılabilir dosyalar, dizinler     |
| `rw-r--r--` | 644     | Normal dosyalar (config, text)          |
| `rw-------` | 600     | Hassas dosyalar (SSH key, şifreler)     |
| `rw-rw-r--` | 664     | Grup ile paylaşılan dosyalar            |
| `rwxrwxrwx` | 777     | **ASLA KULLANMA!** (Güvenlik riski)     |

---

## 👤 chown - Sahiplik Değiştirme {#chown}

### Sahip ve grup değişikliği

Örnek dosyanın ilk sahibini kaydedin. `chown` ile sahip ve grup, `chgrp` ile yalnız grup değişir. Dene içinde oturum sahibi `ops`, ikinci grup `releases` olarak tanımlıdır.

```bash
stat -c '%U %G %a' dosya.txt
sudo chown root:releases dosya.txt
ls -l dosya.txt
sudo chown ops:ops dosya.txt
chgrp releases dosya.txt
chgrp ops dosya.txt
```

### Sahipliği Görüntüleme

```bash
# Dosya sahibini göster
ls -l dosya.txt

# Sayısal UID/GID ile göster
ls -n dosya.txt

# Sadece sahip ve grup
stat -c "%U %G" dosya.txt
```

---

## 🎭 umask - Varsayılan İzinler {#umask}

`umask`, yeni oluşturulan dosya ve dizinlerin **varsayılan izinlerini** belirler.

### Maske nasıl işler?

Varsayılan ACL yoksa maske, uygulamanın istediği izinlerden ilgili bitleri kapatır. Normal bir dosya için `0666 & ~0022 = 0644`, dizin için `0777 & ~0022 = 0755` olur. Maske var olan dosyaları değiştirmez.

### umask Kullanımı

```bash
# Mevcut umask'ı göster
umask
# Çıktı: 0022

# Sembolik gösterim
umask -S
# Çıktı: u=rwx,g=rx,o=rx

# umask değiştir (geçici)
umask 077

touch ozel.txt
stat -c '%a %n' ozel.txt
umask 022
```

Yeni dosya `600` olmalıdır. Son satır Dene içindeki ilk maskeye döner. Gerçekte kendi başlangıç değerinizi kullanın.

### Önerilen umask değerleri

| umask | Dosya | Dizin | Kullanım                        |
| :---- | :---- | :---- | :------------------------------ |
| `022` | 644   | 755   | Varsayılan (Ubuntu/Debian)      |
| `027` | 640   | 750   | Orta güvenlik                   |
| `077` | 600   | 700   | Yüksek güvenlik (özel dosyalar) |
| `002` | 664   | 775   | Grup paylaşımı                  |

---

## 🔒 Özel İzinler (SUID, SGID, Sticky Bit) {#ozel-izinler}

### SUID, SGID ve sticky bit

```bash
ls -l /usr/bin/passwd
ls -ld /tmp
```

Örnek çıktının ilk sütunu şöyledir.

```text
-rwsr-xr-x
drwxrwxrwt
```

- **SUID** desteklenen bir çalıştırılabilir dosyada etkin kullanıcı kimliğini dosya sahibine geçirir. `passwd` üzerindeki izinleri değiştirmeyin.
- **SGID** dizinde yeni dosyaların üst dizinin grubunu almasını sağlar. Aşağıdaki paylaşılan dizin örneğinde bunu sınayın.
- **Sticky bit** yazılabilir dizinde başkasının dosyasını silmeyi ve yeniden adlandırmayı sınırlar. Dosya sahibi, dizin sahibi ve yeterli yetkiye sahip süreçler istisnadır. Dosyanın içeriğine yazma izni ayrıca denetlenir.

## 📝 ACL (Gelişmiş İzinler) {#acl}

ACL (Access Control List), standart izinlerden daha detaylı kontrol sağlar.

### Bir hesaba geçici okuma izni verin

`mount` çıktısında `acl` sözcüğünün bulunmaması ACL'nin kapalı olduğunu kanıtlamaz. Bir test dosyasında [ACL maskesini](https://man7.org/linux/man-pages/man5/acl.5.html) ve gerçek erişimi karşılaştırın. Üst dizinlerin geçiş izni de gereklidir.

```bash
sudo apt install acl
sudo touch /shared/rapor.txt
sudo chmod 600 /shared/rapor.txt
sudo -u app test -r /shared/rapor.txt
echo $?
sudo setfacl -m u:app:r /shared/rapor.txt
getfacl /shared/rapor.txt
sudo -u app test -r /shared/rapor.txt
echo $?
```

İlk okuma denetimi başarısız olmalı. Sonraki denetim sessizce tamamlanır ve `0` döndürür. Kullanıcı kaydını kaldırıp yeniden sınayın.

```bash
sudo setfacl -x u:app /shared/rapor.txt
getfacl /shared/rapor.txt
sudo -u app test -r /shared/rapor.txt
echo $?
```

Son kod tekrar `1` olmalı. `setfacl -b` diğer kullanıcıların kayıtlarını da silebilir.

## 🛠️ Pratik Örnekler {#pratik-ornekler}

### 1. Servis hesabıyla çalıştırma

Dene içinde uygulama durmuştur. Başlangıç dosyasını `root` yönetir. Uygulama grubu okuyup çalıştırabilmeli, dosyaya yazamamalıdır.

```bash
stat -c '%U %G %a' /opt/app/start.sh
sudo -u app test -x /opt/app/start.sh
sudo chown root:app /opt/app/start.sh
sudo chmod 750 /opt/app/start.sh
sudo -u app test -x /opt/app/start.sh
sudo systemctl start app
curl -fsS http://127.0.0.1:4000/healthz
```

İlk erişim denetimi hata verir. Düzeltme sonrasında denetim geçmeli ve sağlık isteği yanıt almalıdır. Geri almak için hizmeti bakım penceresinde durdurup ilk satırda kaydettiğiniz sahibi, grubu ve izinleri geri yükleyin.

### 2. SSH Key İzinleri

```bash
# SSH dizini
chmod 700 ~/.ssh

# Private key
chmod 600 ~/.ssh/id_rsa

# Public key
chmod 644 ~/.ssh/id_rsa.pub

# authorized_keys
chmod 600 ~/.ssh/authorized_keys
```

### 3. Script Çalıştırılabilir Yapma

```bash
# Script'e çalıştırma izni ver
chmod u+x script.sh

# Sadece sahip çalıştırabilsin
chmod 700 script.sh

# Herkes çalıştırabilsin
chmod 755 script.sh
```

### 4. Paylaşılan Proje Dizini

```bash
# Grup ile paylaşılan dizin
sudo mkdir /shared/project
sudo chown :developers /shared/project
sudo chmod 2770 /shared/project
sudo setfacl -d -m g:developers:rwx /shared/project
sudo touch /shared/project/deneme.txt
sudo getfacl /shared/project/deneme.txt
```

### 5. Veri dizinleri, günlükler ve hassas dosyalar

Sahipliği değiştirmeden önce bind mount için gerçek UID ve GID eşlemesini doğrulayın. Günlükleri tüm kullanıcılara açmayın. Dosyayı yazan hizmetin ve günlük toplama hesabının erişimini koruyun.

```bash
ls -ld ~/docker-volumes/app
sudo stat -c '%U %G %a' /var/log/auth.log
mkdir -p ~/.config/app
chmod 700 ~/.config/app
umask 077
touch ~/.config/app/secrets.conf
chmod 600 ~/.config/app/secrets.conf
stat -c '%U %G %a' ~/.config/app/secrets.conf
umask 022
```

## Sorun giderme

### İzin Hatası: "Permission denied"

```bash
# Dosya izinlerini kontrol et
ls -l dosya.txt

# Sahipliği kontrol et
stat dosya.txt

# Üst dizin izinlerini kontrol et
ls -ld $(dirname dosya.txt)
```

Eksik olan izni belirleyin. Betik çalıştırma iznini yalnız ihtiyaç duyan hesaba verin.

### Betik çalışmıyor

```bash
# Çalıştırma izni var mı?
ls -l script.sh

# Sahibi için çalıştırma izni verin
chmod u+x script.sh

# Shebang var mı?
head -1 script.sh
# Bu Bash örneğinde ilk satır #!/bin/bash olmalı
```

### Web Dosyaları 403 Forbidden

```bash
# Nginx/Apache kullanıcısı erişebiliyor mu?
sudo -u www-data ls /var/www/html

sudo -u www-data test -r /var/www/html/index.html
```

Web sunucusu dosyayı okuyabiliyor ama hâlâ 403 dönüyorsa Nginx erişim kurallarını ve hata günlüğünü inceleyin. Tüm siteyi web sürecinin yazabileceği hâle getirmeyin.

## Kaynaklar

- [chmod man page](https://man7.org/linux/man-pages/man1/chmod.1.html)
- [chown man page](https://man7.org/linux/man-pages/man1/chown.1.html)
- [umask man page](https://man7.org/linux/man-pages/man2/umask.2.html)
- [ACL Guide](https://wiki.archlinux.org/title/Access_Control_Lists)
