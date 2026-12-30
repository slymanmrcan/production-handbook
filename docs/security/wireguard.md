# WireGuard VPN (Admin Erişimi)

WireGuard, Linux çekirdeğine gömülü, küçük kod tabanlı ve yüksek performanslı bir Layer 3 VPN protokolüdür. Bu rehberdeki amacı internet trafiğini tünellemek değil; **SSH, Grafana, Portainer ve veritabanı yönetim arayüzlerini public internetten tamamen gizleyip yalnızca şifreli yönetim tünelinden erişilebilir kılmaktır.**

## Ne Zaman Kullanılır

- SSH portunu (`22` / `2222`) public internete kapatmak istediğinizde
- Grafana, Prometheus, Portainer veya DB admin panellerine güvenli uzaktan erişim gerektiğinde
- Sabit ofis IP'niz olmadığı için UFW'de IP allowlist yönetemediğinizde
- Tek veya az sayıda production sunucuya hafif, bakım maliyeti düşük bir yönetim ağı kurarken

## Ne İşe Yarar

- SSH ve yönetim portlarını internet tarayıcılarından ve brute-force botlarından tamamen gizler
- Geçerli bir WireGuard private key'i olmayan paketlere yanıt vermez (port taramasında sessiz kalır)
- Split-tunnel (`AllowedIPs = 10.66.66.0/24`) ile yalnızca sunucu yönetim trafiğini tüneller; günlük internet trafiğinizi etkilemez
- Çekirdek içi (kernel-space) çalıştığı için OpenVPN/IPsec'e kıyasla çok düşük CPU ve bellek tüketir

## Ne İşe Yaramaz

- Public `80/443` üzerinden gelen web uygulaması saldırılarını (SQLi, XSS, DDoS) engellemez
- Host hardening veya SSH key politikasının yerine geçmez; VPN içinde de [SSH Hardening](ssh.md) kuralları geçerlidir
- Docker'da yanlışlıkla çıplak `PORT:PORT` ile yayınlanan servisleri UFW arkasında saklamaz ([Docker Gateway Mimarisi](docker-gateway.md))
- Çok sayıda ekip üyesi, merkezi kimlik doğrulama (SSO/RBAC) ve oturum kaydı gereken büyük filolarda tek başına yeterli olmaz

## Kurulum (Ubuntu / Debian)

:::tip[Tarayıcıda dene]
**Dene** ile aşağıdaki paketleri kurun. Sanal sunucuda SSH portu `2222` ve mevcut yönetim IP’si `203.0.113.10`. İstemci profili ve sunucu anahtarının yer tutucusu hazır. Anahtar dosyalarının izinlerini denedikten sonra [sunucu yapılandırmasına](#1-sunucu-konfigurasyonu) geçin. Terminale gerçek anahtar, parola veya doğrulama kodu girmeyin.
:::

Ubuntu 22.04/24.04 LTS ve Debian 12 çekirdeklerinde WireGuard modülü yerleşik gelir. Yalnızca kullanıcı alanı araçlarını kurmanız yeterlidir:

```bash
sudo apt-get update
sudo apt-get install -y wireguard wireguard-tools
```

Çekirdek modülünün yüklü olduğunu doğrulayın:

```bash
sudo modprobe wireguard
lsmod | grep wireguard
```

## Anahtar Üretimi (İzin 600)

Bu adımları yalnız ilk kurulumda, aynı isimli dosyalar bulunmayan dizinlerde çalıştırın. Mevcut anahtarların üzerine yazmak bağlantıyı kesebilir. **Dene** yalnızca örnek işaretçiler oluşturur. Gerçek anahtar girmeyin. `umask 077` ile dosyaların ilk anda `600` izinle yazılmasını garanti edin:

```bash
sudo install -d -m 700 /etc/wireguard

sudo bash -c 'set -Eeuo pipefail; umask 077; wg genkey | tee /etc/wireguard/server.key | wg pubkey > /etc/wireguard/server.pub; chmod 600 /etc/wireguard/server.key /etc/wireguard/server.pub'
```

İstemci (admin bilgisayarı) anahtar çiftini **kendi yerel makinenizde** üretin; istemcinin `private.key` dosyası sunucuya taşınmaz:

```bash
# Yerel makinede (macOS / Linux)
umask 077
wg genkey | tee client.key | wg pubkey > client.pub
chmod 600 client.key client.pub
```

:::caution[Private Key Güvenliği]
Sunucuda `server.key` ve `wg0.conf` dosyaları `root:root` sahipliğinde, istemcide `client.key` yerel kullanıcının sahipliğinde olmalıdır. Her üç dosyanın iznini `600` tutun. Bu dosyaları asla Git reposuna, sohbet kanallarına veya yedek şablonlarına koymayın.
:::

## Yapılandırma (`wg0.conf`)

### 1. Sunucu Konfigürasyonu

Sunucuda `/etc/wireguard/wg0.conf` dosyasını oluşturun. `PrivateKey` alanına `/etc/wireguard/server.key`, `PublicKey` alanına ise istemcinin `client.pub` değerini yazın:

```ini
# /etc/wireguard/wg0.conf
[Interface]
Address = 10.66.66.1/24
ListenPort = 51820
PrivateKey = <SERVER_PRIVATE_KEY>

# Admin 1 (Laptop)
[Peer]
PublicKey = <CLIENT_PUBLIC_KEY>
AllowedIPs = 10.66.66.2/32
```

**Dene** içinde `sudo nano` ile hazır dosyayı açın. Yalnızca `# AllowedIPs` satırının başındaki yorum işaretini kaldırın. `<SERVER_PRIVATE_KEY>` ve `<CLIENT_PUBLIC_KEY>` metinlerini koruyup **Kaydet ve çık** düğmesine basın. Simülatör bu örnekteki tek istemciyi destekler.

```bash
sudo nano /etc/wireguard/wg0.conf
```

Dosya izinlerini kilitleyin. [`wg-quick strip`](https://man7.org/linux/man-pages/man8/wg-quick.8.html) araca özgü seçenekleri ayıklar. Çıktı özel anahtar içerebildiği için `/dev/null` kullanın. Bu adım tek başına anahtarları, rotaları veya bağlantıyı doğrulamaz.

```bash
sudo chown root:root /etc/wireguard/wg0.conf
sudo chmod 600 /etc/wireguard/wg0.conf

sudo wg-quick strip wg0 > /dev/null
```

Profili kontrol ettikten sonra servisi etkinleştirin. [`wg-quick@` birimi](https://git.zx2c4.com/wireguard-tools/tree/src/systemd/wg-quick%40.service) kurulumu tamamlayınca `active (exited)` gösterebilir. Arayüzü ve istemciye giden rotayı ayrıca kontrol edin.

```bash
sudo systemctl enable --now wg-quick@wg0
sudo systemctl status wg-quick@wg0 --no-pager
ip -br -4 addr show dev wg0
ip route get 10.66.66.2
sudo wg show wg0
```

Sunucu adresi `10.66.66.1/24`, istemciye giden arayüz `wg0` olmalı. Sanal istemci henüz trafik göndermediğinden ilk çıktıda `latest handshake` görünmez.

### 2. İstemci Konfigürasyonu

Admin makinesinde `wg0-admin.conf` dosyasını oluşturun (`chmod 600`). `AllowedIPs` yalnızca yönetim alt ağını (`10.66.66.0/24`) içerir:

```ini
# İstemci (admin makinesi)
[Interface]
PrivateKey = <CLIENT_PRIVATE_KEY>
Address = 10.66.66.2/32

[Peer]
PublicKey = <SERVER_PUBLIC_KEY>
Endpoint = <SUNUCU_PUBLIC_IP>:51820
AllowedIPs = 10.66.66.0/24
PersistentKeepalive = 25
```

## UFW Kuralı ve SSH'ı Yalnızca `wg0` Üzerinden Açmak

### 1. WireGuard Portunu Açın

```bash
sudo ufw allow 51820/udp comment 'WireGuard admin VPN'
```

### 2. SSH'ı Önce `wg0` Üzerinden İzin Verin

Mevcut SSH oturumunuzu **kapatmadan** önce `wg0` arayüzünden SSH iznini ekleyin (SSH portunuz `2222` ise portu ona göre güncelleyin):

```bash
sudo ufw allow in on wg0 to any port 2222 proto tcp comment 'SSH only via WireGuard'
sudo ufw status numbered
```

İstemcide WireGuard tünelini açın ve **ikinci bir terminalde** VPN IP'si üzerinden SSH bağlantısını test edin:

```bash
ssh -p 2222 deployer@10.66.66.1
```

İstemciden yeni bir bağlantıyla `sudo` erişimini de kontrol edin. Simülasyon her `ssh` komutunu hazır istemciden gönderir. Parola istemez ve açık kabuk bırakmaz. Gerçek sunucuda ilk yönetim oturumunu açık tutun.

```bash
ssh -t -p 2222 deployer@10.66.66.1 sudo -v
```

Sunucuda tekrar kontrol edin. `latest handshake` satırı görünmeli ve veri sayaçları artmalı. El sıkışması başarılı olsa bile `wg0` üzerindeki TCP kuralı eksikse SSH bağlantısı zaman aşımına uğrayabilir.

```bash
sudo wg show wg0
sudo ufw status numbered
```

:::caution[Kilitlenme (Lockout) Koruması]
VPN üzerinden yeni SSH oturumu açıp `sudo -v` ile doğrulamadan public SSH UFW kuralını **asla silmeyin**. Bulut sağlayıcınızın seri konsol (out-of-band console) erişiminin çalıştığından emin olun. Kilitlenme durumunda [SSH Lockout](../runbooks/ssh-lockout.md) runbook'una başvurun.
:::

### 3. Public SSH Kuralını Kaldırın ve `sshd` Dinleme Adresini Daraltın

VPN üzerinden SSH ve `sudo` erişimini doğruladıktan sonra `<N>` yerine eski yönetim kuralının [güncel numarasını](https://manpages.ubuntu.com/manpages/noble/man8/ufw.8.html) yazın. **Dene** içinde `2222/tcp` ve `203.0.113.10` bulunan satırı seçin. `on wg0` satırını koruyun. Her silme işleminden sonra numaraları yeniden okuyun.

```bash
sudo ufw status numbered
# Public SSH kuralının numarasını (<N>) kontrol edip silin
sudo ufw delete <N>
sudo ufw status numbered
```

Sanal sunucuda erişimi UFW sınırlar. Sonraki isteğe bağlı `ListenAddress` ve port yönlendirme adımları gerçek kurulumlar içindir. Simülasyonda [doğrulamaya](#verification) geçin.

İsteğe bağlı ama önerilen ek sertleştirme olarak `sshd` servisini yalnızca `wg0` IP'sini dinleyecek şekilde yapılandırın (`/etc/ssh/sshd_config.d/99-wireguard.conf`):

```text
ListenAddress 10.66.66.1
```

`sshd` servisini yeniden başlatmadan önce **mutlaka** konfigürasyon testi yapın:

```bash
sudo sshd -t
sudo systemctl reload ssh
```

:::note[Boot Sırası Notu]
`ListenAddress 10.66.66.1` kullanıyorsanız, `ssh.service` açılırken `wg0` arayüzünün hazır olması gerekir. `sshd` systemd drop-in dosyasına `After=wg-quick@wg0.service` ve `Wants=wg-quick@wg0.service` ekleyin, ardından `sudo systemctl daemon-reload` çalıştırın.
:::

### 4. Admin Panellerine (Grafana, Portainer, DB UI) Erişim

Admin servisleri host üzerinde `127.0.0.1:<host>:<container>` ile veya internal Docker ağı içinde tutulur ([Docker Gateway Mimarisi](docker-gateway.md)). WireGuard aktifken bu panellere iki güvenli yoldan erişin:

- **SSH Port Forwarding (En Temiz):** Container `127.0.0.1:3000:3000` olarak kalır; VPN üzerinden geçici tünel açarsınız:
  ```bash
  ssh -p 2222 -N -L 3000:127.0.0.1:3000 deployer@10.66.66.1
  ```
- **Sadece `wg0` Üzerinden Reverse Proxy:** Nginx/Traefik içinde yalnızca `10.66.66.1:443` dinleyen ayrı bir internal `server` bloğu tanımlayın ve UFW'de yalnızca `in on wg0` izni verin.

## Alternatif: Tailscale

Self-hosted WireGuard yerine daha az anahtar yönetimi istiyorsanız **Tailscale** güçlü bir alternatiftir:

- Arka planda yine WireGuard kullanır; ancak anahtar dağıtımı, NAT traversal (CGNAT arkasındaki sunucular dahil), MagicDNS ve SSO (Google/GitHub/Okta) ile ACL yönetimini otomatikleştirir.
- **Ne zaman WireGuard:** Sıfır dış bağımlılık, kendi anahtar kontrolünüz, tek/az sunucu ve minimum saldırı yüzeyi istediğinizde.
- **Ne zaman Tailscale:** Birden fazla mühendis, sık değişen ekip üyeleri, CGNAT/dinamik IP'ler veya merkezi ACL gereksinimi olduğunda (self-hosted kontrol düzlemi isteyenler için `Headscale` seçeneği de vardır).

## Sonuç Nasıl Okunur

`sudo wg show` çıktısında şu üç alana bakın:

- **`latest handshake`:** İstemci trafik gönderdikten sonra güncel bir zaman arayın. Satır yoksa istemcinin etkinliğini, rotayı, UDP erişimini ve karşılıklı public key tanımlarını kontrol edin.
- **`transfer`:** Hem `received` hem `sent` değerleri artmalıdır. Sadece `received` artıp `sent` `0 B` kalıyorsa anahtar eşleşmesi veya dönüş rotası hatalıdır.
- **`allowed ips`:** Her peer için `/32` (tek istemci IP'si) tanımlı olmalıdır; gereksiz geniş alt ağ vermeyin.

## Verification

```bash
# 1. Konfigürasyon ve anahtar dosya izinleri 600 mü?
sudo stat -c '%U:%G %a %n' /etc/wireguard/wg0.conf /etc/wireguard/server.key

# 2. Profil okunup wg için ayıklanabiliyor mu?
sudo wg-quick strip wg0 > /dev/null

# 3. Arayüz ayakta ve UDP 51820 dinleniyor mu?
sudo wg show
sudo ss -ulnp | grep ':51820 '

# 4. UFW kuralları doğru mu? (Public SSH kapalı, 51820/udp ve wg0 SSH açık)
sudo ufw status verbose

# 5. sshd konfigürasyonu hatasız ve doğru arayüzü dinliyor mu?
sudo sshd -t && echo "OK: sshd config valid"
sudo ss -ltnp | grep sshd
```

Beklenen sonuç:

- `wg0.conf` ve `server.key` izinleri `root:root 600`
- `wg-quick strip wg0` ve `sshd -t` sıfır hata ile döner
- `wg show` çıktısında `wg0` arayüzü ve bağlı istemcide güncel `latest handshake` görünür
- `ufw status verbose` içinde `51820/udp` açık, SSH yalnızca `on wg0` üzerinden izinli, public SSH kapalıdır
- VPN kapalıyken `ssh -p 2222 deployer@<PUBLIC_IP>` zaman aşımına uğrar; VPN açıkken `ssh -p 2222 deployer@10.66.66.1` sorunsuz bağlanır

## Handbook İlişkisi

- [Bastion Host (Jump Box)](bastion.md): Çok sunuculu yapılarda WireGuard + Bastion birlikte veya birbirinin alternatifi olarak konumlanır.
- [SSH Hardening](ssh.md): WireGuard SSH'ı gizler; ancak kimlik doğrulama ve kullanıcı kısıtlamaları için SSH hardening yine zorunludur.
- [Firewall (UFW)](firewall.md): `51820/udp` ve `in on wg0` kurallarının temel firewall politikası.
- [Docker Gateway Mimarisi](docker-gateway.md): Admin panellerinin `127.0.0.1` veya internal network arkasında kalması için zorunlu ağ modeli.
