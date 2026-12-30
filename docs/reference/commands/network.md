# Ağ ve port komutları

Önce dinleyiciyi, ardından istemcinin kullandığı adresi ve uygulama yanıtını kontrol edin. **Dene** içinde `ens3` sunucunun ağ arayüzü, `127.0.0.1:4000` yerel uygulamadır. Örnekte `lsof` ve `netcat-openbsd` hazırdır.

## Adres ve rota

```bash
ip -br a
ip route
ip route get 1.1.1.1
resolvectl status
```

[Route sorgusu](https://man7.org/linux/man-pages/man8/ip-route.8.html) çekirdeğin seçeceği arayüzü, kaynak adresi ve varsa ağ geçidini gösterir. Hedefe paket ulaştığını ayrıca sınayın. `resolvectl` için `systemd-resolved` gerekir. Başka bir çözümleyicide `/etc/resolv.conf` kaynağını inceleyin.

## Dinleyici ve süreç

```bash
sudo ss -lntup
sudo ss -lntp '( sport = :443 )'
sudo lsof -iTCP:443 -sTCP:LISTEN -nP
nc -zv 127.0.0.1 443
```

[ss](https://man7.org/linux/man-pages/man8/ss.8.html) ile `-l` dinleyicileri, `-n` sayısal adresleri, `-p` sahip süreçleri gösterir. `0.0.0.0` tüm IPv4 adreslerini kapsar. IPv6'yı ayrıca inceleyin. `nc` başarısı yalnız TCP bağlantısını doğrular.

```bash
sudo ufw status verbose
curl -fsS http://127.0.0.1:4000/healthz
```

Uygulama ve yönetim portlarını dışarı açmayın. Docker port eşlemelerini [ayrı denetleyin](../../security/docker-gateway.md). UFW, sağlayıcının güvenlik grupları ve dönüş rotası farklı katmanlardır.

## Yerel adı sınayın

`probe.lab.internal` örnekte DNS'te tanımlı değil. [getent](https://man7.org/linux/man-pages/man1/getent.1.html) sistemin isim çözümleme sırasını kullanır. İlk sorguda çıkış kodu 2 olmalı.

```bash
getent hosts probe.lab.internal
echo $?
cat /etc/hosts
sudo cp -n /etc/hosts /etc/hosts.before
sudo nano /etc/hosts
```

**Yalnız sanal dosyada** ilk iki satırı koruyup üçüncü satırı ekleyin. Gerçek sunucunun dosyasını bu örnekle değiştirmeyin.

```text
127.0.0.1 localhost
127.0.1.1 web-01
127.0.0.1 probe.lab.internal
```

```bash
getent hosts probe.lab.internal
curl --noproxy '*' -fsS http://probe.lab.internal:4000/healthz
```

Adın `127.0.0.1` adresine çözülmesi ve uygulamanın yanıt vermesi iki ayrı sonuçtur. Sanal uygulamayı durdurup farkı görün.

```bash
sudo systemctl stop app
getent hosts probe.lab.internal
curl --noproxy '*' -fsS http://probe.lab.internal:4000/healthz
echo $?
```

Ad hâlâ bulunur. [curl](https://curl.se/docs/manpage.html) bu örnekte bağlantı kuramadığı için 7 döndürür. Uygulamayı geri getirin, ardından geçici kaydı kaldırın.

```bash
sudo systemctl start app
curl --noproxy '*' -fsS http://probe.lab.internal:4000/healthz
sudo cp /etc/hosts.before /etc/hosts
getent hosts probe.lab.internal
echo $?
```

Son sorgu yine 2 vermeli. Gerçekte arada başka değişiklikler olduysa yalnız eklediğiniz satırı kaldırın.

## Gerçek ağda ek kanıt

| Amaç | Kontrol |
| --- | --- |
| DNS ve HTTPS | [DNS yanıtını sistem çözümlemesiyle karşılaştırın](../../troubleshooting/network.md). TLS doğrulamasını açık tutun. |
| Filtre kuralları | Etkin arka uca göre `sudo nft list ruleset` veya `sudo iptables -S` ve `sudo iptables -L -n -v` kullanın. Sayaçları testten önce ve sonra okuyun. |
| Trafik yolu | İzinli hedefte `mtr` veya `traceroute` ile uçtan uca davranışı karşılaştırın. Kısa ve kapsamı sınırlı paket incelemesi için [ağ teşhisine](../../troubleshooting/network.md) bakın. |

Uzaktan bağlıyken arayüzü kapatmayın, adresleri silmeyin ve kural kümesini sıfırlamayın. [Güvenlik duvarı değişikliğinde](../../security/firewall.md) mevcut oturumu koruyun. İkinci bir yetkili istemciden yönetim erişimini ve uygulama yolunu tekrar sınayın.
