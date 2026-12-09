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

Anahtarlar asla gevşek izinlerle oluşturulmamalıdır. `umask 077` ile dosyaların ilk anda `600` izinle yazılmasını garanti edin:

```bash
sudo install -d -m 700 /etc/wireguard

sudo bash -c '
set -Eeuo pipefail
umask 077
wg genkey | tee /etc/wireguard/server.key | wg pubkey > /etc/wireguard/server.pub
chmod 600 /etc/wireguard/server.key /etc/wireguard/server.pub
'
```

İstemci (admin bilgisayarı) anahtar çiftini **kendi yerel makinenizde** üretin; istemcinin `private.key` dosyası sunucuya taşınmaz:

```bash
# Yerel makinede (macOS / Linux)
umask 077
wg genkey | tee client.key | wg pubkey > client.pub
chmod 600 client.key client.pub
```

:::caution[Private Key Güvenliği]
`server.key`, `client.key` ve `wg0.conf` dosyalarının izni her zaman `600` (`root:root`) olmalıdır. Bu dosyaları asla Git reposuna, sohbet kanallarına veya yedek şablonlarına koymayın.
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

Dosya izinlerini kilitleyin ve servisi başlatmadan **önce** konfigürasyonu doğrulayın:

```bash
sudo chown root:root /etc/wireguard/wg0.conf
sudo chmod 600 /etc/wireguard/wg0.conf

# Syntax ve blok doğrulaması (servisi başlatmadan önce zorunlu)
sudo wg-quick strip wg0 > /dev/null
```

Komut hatasız dönüyorsa servisi etkinleştirin:

```bash
sudo systemctl enable --now wg-quick@wg0
```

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

:::caution[Kilitlenme (Lockout) Koruması]
VPN üzerinden yeni SSH oturumu açıp `sudo -v` ile doğrulamadan public SSH UFW kuralını **asla silmeyin**. Bulut sağlayıcınızın seri konsol (out-of-band console) erişiminin çalıştığından emin olun. Kilitlenme durumunda [SSH Lockout](../runbooks/ssh-lockout.md) runbook'una başvurun.
:::

### 3. Public SSH Kuralını Kaldırın ve `sshd` Dinleme Adresini Daraltın

VPN üzerinden SSH doğrulandıktan sonra eski public SSH kuralını numarasıyla silin:

```bash
sudo ufw status numbered
# Public SSH kuralının numarasını (<N>) kontrol edip silin
sudo ufw delete <N>
```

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

- **`latest handshake`:** Aktif istemci için son 2–3 dakika içinde güncel bir zaman görünmelidir. Bu satır hiç yoksa UDP `51820` paketi sunucuya ulaşmıyor (UFW, bulut Security Group veya yanlış `PublicKey`) demektir.
- **`transfer`:** Hem `received` hem `sent` değerleri artmalıdır. Sadece `received` artıp `sent` `0 B` kalıyorsa anahtar eşleşmesi veya dönüş rotası hatalıdır.
- **`allowed ips`:** Her peer için `/32` (tek istemci IP'si) tanımlı olmalıdır; gereksiz geniş alt ağ vermeyin.

## Verification

```bash
# 1. Konfigürasyon ve anahtar dosya izinleri 600 mü?
sudo stat -c '%U:%G %a %n' /etc/wireguard/wg0.conf /etc/wireguard/server.key

# 2. wg0 konfigürasyon sözdizimi geçerli mi?
sudo wg-quick strip wg0 > /dev/null && echo "OK: wg0 config valid"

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
