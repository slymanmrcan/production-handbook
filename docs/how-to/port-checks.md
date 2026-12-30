# Ağ ve port kontrolleri

Bir servis için üç ayrı soruyu yanıtlayın. Hangi süreç dinliyor? Güvenlik duvarı hangi kaynağa izin veriyor? İstemci beklenen uygulama yanıtını alıyor mu?

**Dene** içinde SSH yönetim kaynağı `203.0.113.10`, örnek sunucunun dış adresi `192.0.2.20` ve alan adı `app.example.com`. Nginx 80 ve 443 üzerinden, uygulama yalnız `127.0.0.1:4000` üzerinden dinliyor. Süreç numaraları ve adresler örnektir. Gerçek sistemde kendi değerlerinizi kullanın.

## 1. Dinleyiciyi ve sahibi olan süreci bulun

```bash
sudo ss -lntup
sudo ss -lntp '( sport = :443 )'
sudo apt install lsof netcat-openbsd
sudo lsof -iTCP -sTCP:LISTEN -nP
sudo lsof -iTCP:443 -sTCP:LISTEN -nP
ps -fp 1138
systemctl status nginx --no-pager -l
```

[ss](https://man7.org/linux/man-pages/man8/ss.8.html) filtresi yalnız 443 numaralı yerel TCP portunu seçer. Başlık dışında satır yoksa o adreste bağlantıyı karşılayacak süreç olmayabilir. `ps` için gerçek PID'yi önceki satırdan alın. `0.0.0.0` tüm IPv4 arayüzlerini kapsar. IPv6 dinleyicilerini ve sağlayıcının kurallarını ayrıca kontrol edin.

## 2. Yönetim bağlantısını koruyun

```bash
sudo ufw status verbose
sudo ufw app list
```

Dene örneğinde UFW kapalı başlar. Mevcut bir sunucuda önce kuralları okuyun. Aşağıdaki deneyi **yalnız sanal oturumda** yapın. Bilerek 443 iznini henüz eklemiyoruz. Gerçek kurulum için [UFW rehberini](../security/firewall.md) izleyin. SSH portunu ve yönetim IP adresini doğrulayın, kurtarma konsolunu açık tutun.

```bash
sudo ufw allow from 203.0.113.10 to any port 22 proto tcp
sudo ufw default deny incoming
sudo ufw allow 80/tcp
sudo ufw show added
sudo ufw enable
sudo ufw status verbose
```

## 3. Yerel ve uzak erişimi karşılaştırın

İlk komutu sunucuda, ikincisini dışarıdaki yetkili bir istemcide çalıştırın. Dene, hedef adrese göre iki konumu ayrı modeller.

```bash
nc -zv 127.0.0.1 443
nc -zv 192.0.2.20 443
```

Örnekte ilk bağlantı başarılı olur. İkincisi zaman aşımına uğrar. Gerçekte zaman aşımı tek başına UFW'yi işaret etmez. Rota, sağlayıcı güvenlik grubu ve yük dengeleyici de etkili olabilir.

```bash
sudo ufw allow 443/tcp
sudo ufw status numbered
nc -zv 192.0.2.20 443
curl -fsS https://app.example.com/healthz
```

TCP bağlantısı artık kurulmalı. `curl` sertifikayı denetler ve uygulamanın sağlık yanıtını okur. `502` alırsanız uygulamaya giden yolu kontrol edin. Aşağıdaki kesinti deneyini yalnız **Dene** içinde yapın. Nginx çalışmaya devam ettiği için TCP testi geçer. Uygulama durduğu için ikinci istek başarısız olur.

```bash
sudo systemctl stop app
nc -zv 192.0.2.20 443
curl -fsS https://app.example.com/healthz
echo $?
```

Bu örnekte HTTP yanıtı `502`, [curl çıkış kodu](https://curl.se/docs/manpage.html#EXIT-CODES) ise `-f` nedeniyle `22` olur. `echo $?` yalnızca hemen önceki komutun çıkış kodunu gösterir. Uygulamayı başlatıp yanıtı tekrar okuyun.

```bash
sudo systemctl start app
systemctl is-active app
curl -fsS https://app.example.com/healthz
```

## 4. Gerçek sunucuda ek kanıt ve geri dönüş

- Sunucunun kullandığı arka uca göre `sudo nft list ruleset` veya `sudo iptables -S` ve `sudo iptables -L -n -v` ile paket filtrelerini inceleyin. Docker'ın yayımladığı portları [ayrıca doğrulayın](../security/docker-gateway.md).
- TLS zincirinde sorun varsa dış istemcide `openssl s_client -connect app.example.com:443 -servername app.example.com -verify_hostname app.example.com -verify_return_error </dev/null` ile alan adını ve sertifika doğrulamasını inceleyin.
- Yanlış izin eklediyseniz `sudo ufw status numbered` listesinden ilgili numarayı bulun. Yönetim kuralını koruyarak yalnız yeni kuralı `sudo ufw delete NUMARA` ile kaldırın. Numaralar değişebileceğinden listeyi tekrar okuyun. Dış testi yineleyin.

Dene çekirdek kural kümelerini veya sertifika zincirini üretmez. Bu kanıtlar gerçek makineden alınmalıdır.
