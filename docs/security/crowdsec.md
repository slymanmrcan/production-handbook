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
gpg --batch --yes --dearmor -o "$keydir/crowdsec.gpg" "$keydir/crowdsec.asc" &&
  sudo install -d -m 0755 /etc/apt/keyrings &&
  sudo install -m 0644 "$keydir/crowdsec.gpg" /etc/apt/keyrings/crowdsec.gpg &&
  echo 'deb [signed-by=/etc/apt/keyrings/crowdsec.gpg] https://packagecloud.io/crowdsec/crowdsec/any any main' \
    | sudo tee /etc/apt/sources.list.d/crowdsec.list > /dev/null &&
  sudo apt-get update &&
  apt-cache policy crowdsec
```

:::tip[Tarayıcıda dene]
**Dene** terminalinde APT dizini hazırdır. Depo kurulumunu da denemek için `keydir` adımından başlayın. `&&` ile bağlı satırları tek komut olarak yapıştırın. Parmak izi alanında yalnız eğitim etiketi görünür. `0.0.0+lab` paketi, geçmiş alarm ve iki karar eğitim verisidir. Gerçek anahtar doğrulaması, paket kurulumu veya ağ engellemesi yapılmaz.
:::

Aday paketin kaynağı doğruysa motoru kurup algılanan servisleri kontrol edin. Önce log akışını ve yönetim erişimini doğrulayın. Engelleme bileşenini son adımda ekleyin.

```bash
apt-cache policy crowdsec
sudo apt-get install -y crowdsec
sudo cscli collections list
```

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

[Kaynak ayarlarında](https://docs.crowdsec.net/docs/configuration/crowdsec_configuration/) `acquisition_dir` değerinin `/etc/crowdsec/acquis.d` dizinini gösterdiğini kontrol edin. Aynı dosya bir joker desenle zaten okunuyorsa ikinci kez eklemeyin. Örnek terminalde ilk `grep` eşleşme bulmaz. Dosya yolu doğruysa ve koleksiyon eksikse şu adımları kullanın.

```bash
sudo cscli collections install crowdsecurity/nginx
sudo nano /etc/crowdsec/acquis.d/nginx.yaml
```

Kaynak dosyasına aşağıdaki içeriği kaydedin.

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

**Dene** terminalinde aşağıdaki isteği iki kez gönderin. Her istek iki sayacı da bir artırır. Yalnızca metrikleri okumak sayıları değiştirmez.

```bash
curl -I http://127.0.0.1/
sudo cscli metrics show acquisition
```

### SSH kaynağı ve ayrıştırıcı

SSH kayıtları yalnız [journald](https://docs.crowdsec.net/docs/log_processor/data_sources/journald/) üzerinden geliyorsa `sudo journalctl _COMM=sshd -n 1 -o json | jq -er '._SYSTEMD_UNIT'` ile doğrudan süreç kaydındaki birimi kontrol edin. Çıktı yoksa önce SSH oturumuna ait gerçek kaydı ve süreç adını bulun. Aynı satırlar zaten okunuyorsa ikinci kaynak eklemeyin. `sudo cscli collections list` çıktısında yoksa `sudo cscli collections install crowdsecurity/sshd` ile koleksiyonu ekleyin.

Bu Ubuntu örneğinde birim `ssh.service` ve koleksiyon başlangıçta eksik. **Dene** terminalinde `ssh.log` hazırdır. Dosyayı ayrıştırmak canlı günlüğe yeni bir SSH kaydı eklemez.

```bash
sudo cscli collections install crowdsecurity/sshd
sudo nano /etc/crowdsec/acquis.d/ssh.yaml
```

Kaynak dosyasına şu filtreyi kaydedin.

```yaml
source: journalctl
journalctl_filter:
  - _SYSTEMD_UNIT=ssh.service
labels:
  type: syslog
```

```bash
sudo cscli parsers list
sudo cscli explain --file ssh.log --type syslog
sudo crowdsec -c /etc/crowdsec/config.yaml -t && sudo systemctl reload crowdsec
sudo cscli metrics show acquisition
```

[Ayrıştırma denemesinde](https://docs.crowdsec.net/docs/cscli/cscli_explain/) biçimi korunmuş, hassas verileri ayıklanmış bir SSH örneği kullanın. `crowdsecurity/sshd-logs` eşleşmesini arayın. Yükleme sonrasında kaynağın okunan ve ayrıştırılan satır sayılarını kaydedin. Kontrollü bir SSH oturumundan sonra aynı sayaçları tekrar ölçün. Örnek çözülüyor ama sayaçlar değişmiyorsa birim filtresini ve günlük okuma yetkisini inceleyin.

### Alarmdan karara

[LAPI profilleri](https://docs.crowdsec.net/u/getting_started/post_installation/profiles/) alarmdan hangi kararın çıkacağını belirler. Aşağıdaki örnek, `/etc/crowdsec/profiles.yaml` içindeki mevcut IP profilinin yerini gösterir. Yinelenen profil eklemeyin. Özel profillerin sırasını ve bildirimlerini koruyun.

```yaml
name: edge_ip
filters:
  - Alert.Remediation == true && Alert.GetScope() == "Ip"
decisions:
  - type: ban
    duration: 4h
on_success: break
```

`break` eşleşme sonrasında sonraki profillere geçişi durdurur. Yukarıdaki yapılandırma testinden sonra staging’de yeni bir denemenin alarm ID’sini, karar ID’sini ve kalan süreyi karşılaştırın.

## 7. Engelleme ve Docker trafiği

[Firewall bouncer](https://docs.crowdsec.net/u/bouncers/firewall/) paketini host’un etkin güvenlik duvarına göre seçin. iptables için `crowdsec-firewall-bouncer-iptables` kullanılır. Yalnızca seçilen paketi bakım penceresinde kurun. İkinci yönetim oturumunu açık tutun.

**Dene** terminalinde nftables kullanılıyor. Kurulum öncesi ve sonrası tabloyu karşılaştırın. İlk sorguda tablo yoktur. Kurulum sonrası `198.51.100.24` adresini `cscli` kümesinde ve bu kümeyi kullanan `input` kuralını arayın. Simülasyon eşitlemeyi anında yapar. Gerçek paket akışı üretilmediği için sayaç sıfırda kalır.

```bash
sudo nft list table ip crowdsec
sudo apt-get install crowdsec-firewall-bouncer-nftables
sudo nft list table ip crowdsec
```

Host üzerinde çalışan Nginx ve Docker’ın yönlendirdiği paketler farklı zincirlerden geçebilir. Docker’ın iptables arka ucunda yayımlanan edge portları için `DOCKER-USER` zincirini de inceleyin. [Docker Gateway](docker-gateway.md) kurallarını koruyun. Uygulama servislerine firewall yetkisi veya Docker soketi vermeyin.

### Doğrulama

```bash
systemctl is-active crowdsec
systemctl is-active crowdsec-firewall-bouncer
sudo cscli bouncers list
sudo cscli decisions list
```

Bouncer’ın son API sorgusu güncel olmalı. Etkin bir karar varsa hedef adresi ve kalan süreyi kullanılan arka uçtaki kuralla karşılaştırın. nftables için `sudo nft list ruleset`, iptables için `sudo iptables -S` ve ilgili `ipset` üyeliğini kontrol edin. İkinci yönetim oturumunun hâlâ bağlanabildiğini doğrulayın.

Host Nginx örneğinde [bouncer ayarlarında](https://github.com/crowdsecurity/cs-firewall-bouncer/blob/main/config/crowdsec-firewall-bouncer.yaml) `nftables.ipv4.set-only: false` yönetilen moda karşılık gelir. `set-only: true` durumunda kümenin kullanıldığı kuralı ayrı bir yönetici sağlamalıdır. Host trafiği için `nftables_hooks` içinde `input` arayın. Yönlendirilen trafik için gereken `forward` veya IPv6 korumasını kaldırmayın.

```bash
sudo nft list table ip crowdsec
sudo nft list chain ip crowdsec crowdsec-chain-input
sudo nft list counter ip crowdsec crowdsec-blacklists-cscli
```

Önce tabloyu listeleyin. Diğer iki komutta bu listede görünen adları kullanın. Örnekte bouncer yönetilen modda [zincir adına kancayı](https://github.com/crowdsecurity/cs-firewall-bouncer/blob/main/pkg/nftables/nftables_context.go), [küme adına karar kaynağını](https://github.com/crowdsecurity/cs-firewall-bouncer/blob/main/pkg/nftables/nftables.go) ekler. `cscli` kaynaklı test kararı için `crowdsec-blacklists-cscli` kümesi ve aynı isimde sayaç oluşur. Kaynak adresin kümede olduğunu, ilgili kuralın bu kümeye başvurduğunu ve kontrollü testte sayacın arttığını doğrulayın. Aynı anda izinli kaynaktan hizmete erişilebilmeli.

## 8. Web konsolu

[CrowdSec konsolu](https://app.crowdsec.net) isteğe bağlıdır. Kayıt öncesinde hangi olay verilerinin paylaşılacağını kontrol edin. Kayıt kodunu günlüklerde, destek taleplerinde veya repoda paylaşmayın.

---

## 9. Sorun Giderme (Troubleshooting) 🔧

SSH için geçerli bir ban varken `systemctl is-active crowdsec-firewall-bouncer` sonucu `failed` ise aynı kararı tekrar üretmeyin. Önce bouncer günlüğünü koruyun. Erişim düzeldiğinde `sudo cscli bouncers list` ile son sorguyu, gerçek firewall kümesinde IP üyeliğini ve izinli test istemcisinin engellendiğini ayrı ayrı doğrulayın.

**S: Bir IP banlandı ama hala erişebiliyor?**
C: Bouncer kurulmamış veya çalışmıyor olabilir. `sudo cscli bouncers list` ile kontrol edin.

**S: Yanlış bir engeli nasıl geri alırım?**

İkinci yönetim oturumunda `sudo cscli alerts list --ip 198.51.100.17` ve `sudo cscli decisions list --ip 198.51.100.17` sonuçlarını karşılaştırın. Örnek IP yerine doğrulanmış kaynağı kullanın. Kaynak sahipliğini, olay zamanını ve değişiklik onayını doğrulayın. Hatalı istemciyi düzelttikten sonra yalnız onaylı **karar ID’sini** [kaldırın](https://docs.crowdsec.net/docs/cscli/cscli_decisions_delete/). Örneğin karar 918 ise `sudo cscli decisions delete --id 918` kullanın. Bouncer eşitlemesi sonrası erişimi ve diğer engellerin korunduğunu sınayın. Alarm kaydını saklayın.

**S: Loglarda "file not found" hataları var.**
C: `acquis.yaml` dosyasındaki log yollarını kontrol edin. Ubuntu'da auth logları `/var/log/auth.log`, bazılarında `/var/log/secure` olabilir.
