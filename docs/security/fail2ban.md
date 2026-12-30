# Fail2ban ile Aktif Koruma

**Fail2ban**, sunucunuzdaki log dosyalarını sürekli okuyan bir "Güvenlik Bekçisi"dir.

> [!CAUTION] > **Çakışma Uyarısı:** Eğer sunucunuzda **CrowdSec** yüklü ise Fail2ban kurmayın! İki araç aynı anda çalışırsa Firewall kuralları (iptables/nftables) birbirine girer ve sunucuyu kilitleyebilir.
> Modern ve daha performanslı bir alternatif için [CrowdSec](crowdsec.md) rehberine bakın.

## Sık Sorulan Sorular (Önce Burayı Okuyun!)

### 1. Sadece SSH'ı mı korur?

**HAYIR.** Fail2ban, log üreten **her şeyi** koruyabilir.

- **SSH:** Yanlış şifre deneyenleri banlar.
- **Nginx/Apache:** 403/404 hatalarını çok alanları veya botları banlar.
- **WordPress:** `/wp-login.php` sayfasına saldıranları banlar.

### 2. Kurdum ve "Active" yazıyor, koruyor mu?

Servisin çalışması tek başına yeterli değildir. Fail2ban, SSH günlüklerini filtreler. Bir IP'yi engellemek için kullanılan kuralın hangi portlara uygulanacağı ise seçilen eyleme ve jail ayarlarına bağlıdır. SSH portunu değiştirdiyseniz hem çalışan jail'i hem de güvenlik duvarını doğrulayın.

:::tip[Tarayıcıda dene]
**Dene** boş bir komut satırı açar. Bu sayfadaki sanal sunucuda SSH 2222'de çalışıyor. Önceden bırakılmış `sshd.local` dosyasında port 22 ve eşik 8. Önce paketi kurun, sonra aşağıdaki komutlarla durumu okuyun. Örnek engellenmiş IP, hazır test verisidir.
:::

---

## 1. Kurulum ve Kontrol

Önce paketi kurun ve servisin durumuna bakın:

```bash
sudo apt update
sudo apt install -y fail2ban
sudo systemctl status fail2ban --no-pager
```

Çalışan SSH portunu ve mevcut eşiği karşılaştırın.

```bash
sudo ss -lntp | grep sshd
sudo fail2ban-client get sshd maxretry
```

Eğer "active (running)" değilse servisi başlatın:

```bash
sudo systemctl enable --now fail2ban
```

> [!TIP] > **Neden `--no-pager`?** > `systemctl` normalde çıktı uzunsa (less) içine girer. `--no-pager` eklerseniz çıktıyı ekrana basar ve terminale geri döner.
> Diğer yararlı parametreler:
>
> - `systemctl status fail2ban -l`: Satırları kesmeden (truncate) tüm hatayı gösterir.
> - `systemctl status fail2ban -n 50`: Son 10 satır yerine son 50 satırı gösterir.

## 2. Konfigürasyon Mantığı (Nasıl Ayarlayacağız?)

Fail2ban'in ayar dosyasını (`jail.conf`) **ASLA değiştirmeyin**. Çünkü güncelleme gelince dosya sıfırlanır, ayarlarınız gider.

Bunun yerine **"Parçalı Yönetim"** (Modular) yapısını kullanacağız.

### Neden `jail.d` kullanıyoruz?

Tüm ayarları tek bir devasa dosyaya (`jail.local`) yazmak eski bir yöntemdir. Yönetmesi zordur.
Biz `/etc/fail2ban/jail.d/` klasörü altına her servis için ayrı bir dosya koyacağız.

- `sshd.local`: Sadece SSH ayarları.
- `nginx.local`: Sadece Nginx ayarları.
- `whitelist.local`: Sadece güvenli IP listesi.

Bu sayede bir şeyi kapatmak isterseniz, o dosyayı silmeniz yeterlidir.

### Gelecek için Örnekler (Future Proof)

`/etc/fail2ban/jail.d/` altına şu dosyaları oluşturabilirsiniz:

**1. Nginx Proxy Manager (`jail.d/npm.local`):**

```ini
[npm-proxy]
enabled = true
port = 80,443
filter = nginx-proxy-manager
logpath = /data/logs/proxy-host-*.log
maxretry = 3
```

**2. PostgreSQL (`jail.d/postgresql.local`):**

```ini
[postgresql]
enabled = true
port = 5432
filter = postgresql
logpath = /var/log/postgresql/postgresql-*-main.log
maxretry = 5
```

**3. MySQL (`jail.d/mysql.local`):**

```ini
[mysqld-auth]
enabled = true
port = 3306
logpath = /var/log/mysql/error.log
maxretry = 5
```

Her servis için ayrı dosya açmak, yönetimi çocuk oyuncağı yapar.

## 3. SSH Koruması (Jail Oluşturma)

Hadi ilk parçamızı (modülümüzü) oluşturalım. SSH servisini koruyacak ayarları yapıyoruz.
Dosya yoksa oluşacaktır, korkmayın.

```bash
sudo nano /etc/fail2ban/jail.d/sshd.local
```

Dosyanın içine aşağıdaki ayarları yapıştırın. Port kısmının sizin kullandığınız portla (**2222**) aynı olduğundan emin olun.

```ini
[sshd]
enabled = true
backend = systemd
port = 2222
maxretry = 5
findtime = 10m
bantime = 1h
mode = aggressive
```

## 4. İleri Düzey Kavramlar (Filtreler ve Eylemler)

Fail2ban'in nasıl çalıştığını anlamak için iki kavramı bilmek gerekir:

### Filtreler (Filters)

Log dosyasında "neyin saldırı olduğunu" anlayan Regex kurallarıdır. `/etc/fail2ban/filter.d/` altında dururlar. Örn: `sshd.conf` içinde "Failed password" yazısını arayan kurallar vardır. Genelde bunlara dokunmanız gerekmez.

### Eylemler (Actions)

Bir IP banlanınca ne olacak?

- **action\_:** Sadece Firewall (iptables/ufw) kuralı ekler (Varsayılan).
- **action_mw:** Banlar ve `destemail` adresine mail atar.
- **action_mwl:** Banlar, mail atar ve mailin içine logları da ekler.

> [!NOTE]
> Mail almak isterseniz sunucuda `sendmail` veya `postfix` kurulu olmalıdır. Günümüzde sunucudan mail atmak zor olduğu için (SPAM riski), genelde Slack/Discord webhook'ları tercih edilir.

## 5. Whitelist (Kendini Banlamamak)

Eğer sabit bir IP adresiniz varsa, kendinizi güvenli listeye ekleyebilirsiniz.

```bash
sudo nano /etc/fail2ban/jail.d/whitelist.local
```

En üste IP adresinizi ekleyin (birden fazla IP varsa boşlukla ayırın):

```ini
[DEFAULT]
ignoreip = 127.0.0.1/8 192.168.1.50/32
```

## 6. Aktifleştirme ve Kontrol

Ayarları geçerli kılmak için servisi yeniden başlatın:

```bash
sudo fail2ban-client -t && sudo systemctl restart fail2ban
```

### Durum Sorgulama

```bash
# Genel durum (Hangi hapishaneler aktif?)
sudo fail2ban-client status
# Çıktı: Jail list: sshd

# SSH Jail detayları (Kimler banlanmış?)
sudo fail2ban-client status sshd
```

### Derinlemesine Kontrol (Firewall Seviyesi)

Bu örnekte `iptables` eylemi kullanılıyor ve etkin bir engel var. Gerçek sistemde henüz engellenen IP yoksa veya farklı bir eylem kullanılıyorsa bu sorgu eşleşme döndürmeyebilir.

```bash
sudo iptables -S | grep f2b
```

Çıktıda şuna benzer satırlar görmelisiniz:

```
-N f2b-sshd
-A INPUT -p tcp -m multiport --dports 2222 -j f2b-sshd
-A f2b-sshd -s 198.51.100.23/32 -j REJECT
```

Son satırdaki `198.51.100.23`, örnekte engellenmiş adrestir.

## 7. Etkin ayarı doğrulama

Aşağıdaki sorgular, çalışan servisin belleğindeki değerleri gösterir. Simülasyonda dosyayı kaydettikten sonra ilk sorguyu tekrarlayın. Denetim ve yükleme tamamlanana kadar eşik 8 kalır. Yükleme sonrası eşik 5, izleme süresi 600 saniye ve engel süresi 3600 saniye olmalı.

```bash
sudo fail2ban-client get sshd maxretry
sudo fail2ban-client get sshd findtime
sudo fail2ban-client get sshd bantime
sudo fail2ban-client get sshd ignoreip
```

Bir ayarı değiştirdiğinizde servisi yeniden başlatmadan da denetleyip yükleyebilirsiniz. Son kayıttan sonra tekrar denetim yapmadan yükleme denerseniz simülasyon işlemi durdurur.

```bash
sudo fail2ban-client -t && sudo fail2ban-client reload
sudo fail2ban-client status sshd
sudo iptables -S | grep f2b-sshd
```

## 8. Sorun Giderme (Troubleshooting)

İşler ters gittiğinde kontrol etmeniz gerekenler:

### Hata: "Failed to access socket"

Komutu yazdınız ve şu hatayı aldınız:

```
ERROR Failed to access socket path: /var/run/fail2ban/fail2ban.sock. Is fail2ban running?
```

**Anlamı:** Fail2ban servisi çökmüş (Running değil).
**Çözümü:**

1.  Servisi başlatmayı deneyin: `sudo systemctl restart fail2ban`
2.  Eğer başlamıyorsa, konfigürasyon dosyanızda **yazım hatası** vardır.
3.  Hatayı bulmak için: `sudo fail2ban-client -t`
4.  Veya detaylı log için: `journalctl -u fail2ban.service -e`

### Uyarı: "Wrong value for 'maxretry'"

`fail2ban-client -t` yaptıysanız ve bu uyarıyı görüyorsanız, dosyada bir şeyi yanlış yazdınız.

- **Yanlış:** Dosyanın en başına `[sshd]` etiketi koymayı unutmuş olabilirsiniz.
- **Yanlış:** Satırbaşlarında gereksiz boşluk bırakmış olabilirsiniz.
- **Doğru:** Her blok mutlaka `[köşeli parantez]` ile başlamalıdır.

### Hata: Dosya Yanlış Yerde

Dosyalar mutlaka `/etc/fail2ban/jail.d/` klasöründe olmalıdır.
Eğer yanlışlıkla `/etc/fail2ban/sshd.local` (bir üst klasör) oluşturduysanız silin:

```bash
sudo rm /etc/fail2ban/sshd.local
```

### Sorun: "Test Ediyorum Banlamıyor"

Terminalden "Permission denied (publickey)" hatası alıyorsunuz ama Fail2ban saymıyor mu?
**Sebep:** Fail2ban varsayılan olarak "Wrong Password" hatalarına bakar. Public Key hataları daha sessizdir.
**Çözüm:** Konfigürasyon dosyanıza (`sshd.local`) şu satırı ekleyin:

```ini
mode = aggressive
```

### Sorun: "iptables Listesinde Göremiyorum"

Eğer `iptables -S` boş dönüyorsa, sunucunuz `nftables` kullanıyor olabilir. Şunu deneyin:

```bash
sudo nft list ruleset | grep -i fail2ban
```

**Dene** içinde bu filtre eşleşme bulmaz. Sanal sunucuda `sudo iptables -S | grep f2b` ile `f2b-sshd` zincirini ve geçerli portu kontrol edin.
