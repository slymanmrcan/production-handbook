# CrowdSec ile Modern Koruma 🛡️

CrowdSec erişim günlüklerini ayrıştırır, şüpheli olayları ilişkilendirir ve gerektiğinde süreli bir karar üretir. IP engelini güvenlik duvarına **bouncer** uygular.

:::caution[Mevcut erişimi koruyun]
Geçişi önce staging ortamında deneyin. [Fail2ban](fail2ban.md) kullanıyorsanız yeni akışı doğrulamadan mevcut korumayı kaldırmayın. Aynı trafiğe iki ayrı aracın kural yazmasını önleyin. Geçiş sırasında ikinci SSH oturumunu ve sağlayıcı konsolunu hazır tutun.
:::

---

## Terimler

| Terim          | Anlamı         | Açıklama                                                                                  |
| :------------- | :------------- | :---------------------------------------------------------------------------------------- |
| **Bouncer**    | Kapı Görevlisi | Kararları uygulayan parçadır. (Örn: `iptables` bouncer'ı IP'yi bloklar).                  |
| **Scenario**   | Kural/Senaryo  | Neyin saldırı olduğunu tanımlar. (Örn: "3 dakikada 5 hatalı SSH girişi").                 |
| **Decision**   | Karar          | Bir senaryo tetiklenince alınan aksiyon. (Örn: "Bu IP'yi 4 saat banla").                  |
| **Collection** | Paket          | İlgili senaryo ve ayrıştırıcıların (parsers) toplu halidir. (Örn: `crowdsecurity/nginx`). |
| **Alert**      | Uyarı          | Bir saldırı tespit edildiğinde oluşturulan kayıt (Henüz aksiyon alınmamış olabilir).      |

---

## 1. Hangi bileşen gerekli?

Günlükleri incelemek için CrowdSec motoru ve ilgili servisin koleksiyonu gerekir. Engelleme için bir bouncer seçin. Bir alarmın oluşması, etkin bir karar üretildiğini veya güvenlik duvarının trafiği engellediğini tek başına kanıtlamaz.

## 2. Kurulum (Debian/Ubuntu)

[Resmî Linux kurulumundaki](https://docs.crowdsec.net/u/getting_started/installation/linux/) APT yöntemini kullanın. Önce anahtarı geçici bir dizinde inceleyin. Parmak izini güvendiğiniz bağımsız bir kayıtla karşılaştırın.

```bash
sudo apt-get update
sudo apt-get install -y curl gnupg ca-certificates
keydir=$(mktemp -d)
curl -fsSL https://packagecloud.io/crowdsec/crowdsec/gpgkey -o "$keydir/crowdsec.asc" &&
  gpg --show-keys --fingerprint "$keydir/crowdsec.asc"
```

Eşleşme doğrulanırsa aynı oturumda yalnız bu depo için anahtarı tanımlayın. Mevcut depo tanımı varsa ikinci bir kayıt oluşturmayın.

```bash
(
  set -Eeuo pipefail
  gpg --batch --yes --dearmor -o "$keydir/crowdsec.gpg" "$keydir/crowdsec.asc"
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo install -m 0644 "$keydir/crowdsec.gpg" /etc/apt/keyrings/crowdsec.gpg
  echo 'deb [signed-by=/etc/apt/keyrings/crowdsec.gpg] https://packagecloud.io/crowdsec/crowdsec/any any main' |
    sudo tee /etc/apt/sources.list.d/crowdsec.list >/dev/null
  sudo apt-get update
  apt-cache policy crowdsec
)
```

Aday paketin kaynağı doğruysa `sudo apt-get install -y crowdsec` ile motoru kurun. `sudo cscli collections list` ile algılanan servisleri kontrol edin. Önce log akışını ve yönetim erişimini doğrulayın. Engelleme bileşenini son adımda ekleyin.

## 3. Kritik Ayar: Whitelist (Beyaz Liste) 🏳️

İstisna gerekiyorsa yalnızca doğruladığınız sabit yönetim adresini kullanın. Aşağıdaki örnek adresleri doğrudan uygulamayın. Paylaşımlı NAT arkasındaki tüm istemcileri kapsam dışı bırakmamaya dikkat edin.

1.  Whitelist dosyasını oluşturun/düzenleyin:

    ```bash
    sudo nano /etc/crowdsec/parsers/s02-enrich/my-whitelist.yaml
    ```

2.  Şu içeriği (kendi IP'nizle) ekleyin:

    ```yaml
    name: my-custom-whitelist
    description: "Guvenli IP listem"
    whitelist:
      reason: "Ofis/Ev IP"
      ip:
        - "192.168.1.5" # Yerel IP örneği
        - "203.0.113.55" # Statik WAN IP'niz
      # cidr:                 # İsterseniz blok olarak ekleyin
      #   - "192.168.0.0/24"
    ```

3.  Yapılandırmayı doğrulayıp servisi yeniden yükleyin.

    ```bash
    sudo crowdsec -c /etc/crowdsec/config.yaml -t && sudo systemctl reload crowdsec
    ```

## 4. Kararları uygulamadan önce gözlemleyin

Yeni motoru staging ortamında henüz bouncer bağlamadan çalıştırın. Normal trafik sırasında `sudo cscli metrics show acquisition` ile okunan ve ayrıştırılan satırları izleyin. `sudo cscli alerts list` ile alarm kayıtlarını inceleyin. Üretimdeki engelleme politikasını test için devre dışı bırakmayın.

## 5. Temel Komutlar (`cscli`)

CrowdSec'in kalbi `cscli` komutudur.

### Durum ve Metrikler

```bash
# Genel sağlık durumu
sudo cscli metrics

# Bouncer'lar çalışıyor mu?
sudo cscli bouncers list
```

### Kararlar ve Banlama

```bash
# Şu an kimler banlı?
sudo cscli decisions list

# Örnek olayda yalnızca ilgili adresi sorgula
sudo cscli decisions list --ip 198.51.100.24
```

### Uyarılar (Alerts)

```bash
# Geçmiş uyarıları listele
sudo cscli alerts list
```

---

## 6. Nginx günlüklerini bağlayın

Önce `sudo cscli collections list` çıktısında `crowdsecurity/nginx` koleksiyonunu arayın. Eksikse `sudo cscli collections install crowdsecurity/nginx` ile ekleyin. [Koleksiyonun kullandığı log kaynağını](https://docs.crowdsec.net/u/troubleshooting/issue_mismatch_collections/) ayrıca tanımlayın.

```bash
sudo test -r /var/log/nginx/access.log && echo OK
sudo grep -Rn 'nginx' /etc/crowdsec/acquis.yaml /etc/crowdsec/acquis.d/
```

Aynı dosya bir joker desenle zaten okunuyorsa ikinci kez eklemeyin. Gerçek erişim günlüğünün yolu aşağıdaki örnekle uyuşuyorsa `/etc/crowdsec/acquis.d/nginx.yaml` içinde kullanın.

```yaml
filenames:
  - /var/log/nginx/access.log
labels:
  type: nginx
```

```bash
sudo crowdsec -c /etc/crowdsec/config.yaml -t && sudo systemctl reload crowdsec
sudo cscli metrics show acquisition
```

Normal bir istekten sonra [kaynak metriklerini](https://docs.crowdsec.net/u/getting_started/post_installation/metrics/) tekrar okuyun. `Lines read` artmıyorsa dosya yolu ve okuma iznini kontrol edin. Okuma artarken `Lines parsed` sıfırda kalıyorsa etiket, koleksiyon ve Nginx log biçimini karşılaştırın.

## 7. Engelleme ve Docker trafiği

[Firewall bouncer](https://docs.crowdsec.net/u/bouncers/firewall/) paketini host’un etkin güvenlik duvarına göre seçin. Örneğin nftables için `sudo apt-get install crowdsec-firewall-bouncer-nftables`, iptables için `sudo apt-get install crowdsec-firewall-bouncer-iptables` kullanılır. Yalnızca seçilen paketi bakım penceresinde kurun.

Host üzerinde çalışan Nginx ve Docker’ın yönlendirdiği paketler farklı zincirlerden geçebilir. Docker’ın iptables arka ucunda yayımlanan edge portları için `DOCKER-USER` zincirini de inceleyin. [Docker Gateway](docker-gateway.md) kurallarını koruyun. Uygulama servislerine firewall yetkisi veya Docker soketi vermeyin.

### Doğrulama

```bash
systemctl is-active crowdsec
systemctl is-active crowdsec-firewall-bouncer
sudo cscli bouncers list
sudo cscli decisions list
```

Bouncer’ın son API sorgusu güncel olmalı. Etkin bir karar varsa hedef adresi ve kalan süreyi kullanılan arka uçtaki kuralla karşılaştırın. nftables için `sudo nft list ruleset`, iptables için `sudo iptables -S` ve ilgili `ipset` üyeliğini kontrol edin. İkinci yönetim oturumunun hâlâ bağlanabildiğini doğrulayın.

## 8. Web konsolu

[CrowdSec konsolu](https://app.crowdsec.net) isteğe bağlıdır. Kayıt öncesinde hangi olay verilerinin paylaşılacağını kontrol edin. Kayıt kodunu günlüklerde, destek taleplerinde veya repoda paylaşmayın.

---

## 9. Sorun Giderme (Troubleshooting) 🔧

**S: Bir IP banlandı ama hala erişebiliyor?**
C: Bouncer kurulmamış veya çalışmıyor olabilir. `sudo cscli bouncers list` ile kontrol edin.

**S: Kendi IP'mi banladım!**
C: Acil durum: Başka bir IP'den (mobil veri vb.) bağlanıp `sudo cscli decisions delete --ip <IP>` yapın. Sonra Whitelist ayarlayın!

**S: Loglarda "file not found" hataları var.**
C: `acquis.yaml` dosyasındaki log yollarını kontrol edin. Ubuntu'da auth logları `/var/log/auth.log`, bazılarında `/var/log/secure` olabilir.
