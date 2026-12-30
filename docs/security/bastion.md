# Bastion Host (Jump Box) Mimarisi 🏰

Bastion Host (Kale Sunucusu), ağınızın tek giriş kapısıdır. Diğer tüm sunucular internete kapalıdır (Private Network), sadece Bastion sunucusundan gelen bağlantıları kabul ederler.

Bu yapı, saldırı yüzeyini **tek bir noktaya** indirger ve bu noktayı çok sıkı korumanıza olanak tanır.

## 1. Mimari

```mermaid
graph LR
    User["💻 Sen (Laptop)"] -->|"SSH (22)"| Bastion["🏰 Bastion Host<br/>(Public IP)"]
    Bastion -->|"SSH (Internal)"| App1["App Server 1<br/>(Private IP)"]
    Bastion -->|"SSH (Internal)"| DB1["DB Server 1<br/>(Private IP)"]

    style Bastion fill:#e7efff,stroke:#315dc8,color:#182236
```

- **Bastion:** Public IP'ye sahip tek sunucu. Çok sıkı güvenlik önlemleri var (2FA, IP Whitelist).
- **Internal Sunucular:** Sadece Private IP'leri var. Dış dünyadan SSH erişimi YOK.

## 2. Bastion Sunucu Kurulumu

**Dene** terminalinde aynı özel ağdaki iki sunucu için örnek ayarlar ve istemci profilleri hazırdır. `sudo` ile bastion’ı, `ssh` ile örnek istemciyi kontrol edin. İzin eklemeden önce `ssh db-lab` bağlantısı zaman aşımına uğrar. Gerçek bağlantı açılmaz, anahtar veya ikinci faktör kodu istenmez.

Bu sunucu üzerinde **hiçbir uygulama çalışmamalıdır**. Sadece SSH servisi olmalıdır.

### Adım 1: Sıkılaştırma (Hardening)

Standart güvenlik önlemlerini (Key-only auth, root login disable) uygulayın. Ek olarak:

Bu örnekte geçiş hesabı `jumpops`, hedef `10.0.0.5:2222` ve bastion portu `22`. Genel ayarları etkin SSH yapılandırmasının global bölümünde, `Match` bloğunu dosyanın sonunda düzenleyin. Mevcut anahtar ve ikinci faktör kurallarınızı koruyun.

```text
PermitRootLogin no
AllowAgentForwarding no
X11Forwarding no
PermitTunnel no
AllowTcpForwarding no

Match User jumpops
    AllowTcpForwarding local
    PermitOpen 10.0.0.5:2222
    AllowStreamLocalForwarding no
    MaxSessions 0
```

[OpenSSH ayarlarında](https://man.openbsd.org/sshd_config) `MaxSessions 0` bu hesaptan kabuk ve alt sistem oturumlarını engeller. `ProxyJump` için hedefe giden yerel TCP yönlendirmesi açık kalır. Sunucuyu ayrı bir yönetici hesabıyla yönetin. `DisableForwarding yes` veya anahtar kısıtları yönlendirmeyi engelliyorsa bağlantı kurulmaz.

```bash
sudo sshd -t && sudo sshd -T -C user=jumpops,host=ops.example.com,addr=192.0.2.10 | grep -E '^(allowagentforwarding|allowtcpforwarding|permitopen|maxsessions|disableforwarding) '
```

Beklenen değerler sırasıyla ayar adlarına göre `no`, `local`, `10.0.0.5:2222`, `0` ve `no`. Testte yönetici IP’nizi kullanın. Bağımsız konsol erişimini doğrulayın. Mevcut oturumu kapatmadan `sudo sshd -t && sudo systemctl reload ssh` çalıştırıp ikinci bir terminalden bağlantıyı sınayın.

### Adım 2: 2FA (Google Authenticator)

Bu sunucuya giren herkesin telefonundaki kodu girmesi zorunlu olmalıdır.
_(Detaylar için [Google Auth (2FA)](2fa.md) sayfasına bakın)_

### Adım 3: Firewall (Kritik!)

Önce mevcut kuralları denetleyin. Örnek adresi gerçek yönetim adresinizle değiştirin. Bu örnekte UFW etkin ve varsayılan gelen trafik politikası `deny` olmalıdır.

```bash
sudo ufw status verbose
sudo ufw insert 1 allow from 192.0.2.10 to any port 22 proto tcp
sudo ufw status numbered
```

İkinci bir terminalden doğrulama yapmadan eski erişim kuralını kaldırmayın. Geniş izinleri hem IPv4 hem IPv6 için ayrıca denetleyin.

## 3. Bağlantı (Client Usage)

Bastion kullanmak zor veya yavaş değildir. `ProxyJump` özelliği ile sanki direkt bağlanıyormuşsunuz gibi çalışır.

### Yöntem 1: Tek Seferlik Komut (-J)

**Dene** içinde yönetim kuralını ekledikten sonra hem aşağıdaki komut hem `ssh db-lab` aynı özel hedefe ulaşmalı. `ssh -G` yalnız istemci ayarlarını gösterir.

```bash
# Format: ssh -J <bastion-user>@<bastion-host> <target-user>@<target-host>

ssh -J jumpops@bastion.example.com -p 2222 ops@10.0.0.5
```

İki sunucunun anahtar parmak izlerini ayrı ayrı güvenilir kanaldan doğrulayın.

### Yöntem 2: SSH Config

İstemcinin `~/.ssh/config` dosyasında daha geniş `Host *` kurallarından önce tanımlayın. [ProxyJump](https://man.openbsd.org/ssh_config#ProxyJump) kullanırken hedef anahtarı istemcide kalır.

```ssh
Host jump
    HostName bastion.example.com
    User jumpops
    Port 22
    IdentityFile ~/.ssh/id_ed25519_jump
    IdentitiesOnly yes
    ForwardAgent no

Host db-lab
    HostName 10.0.0.5
    User ops
    Port 2222
    IdentityFile ~/.ssh/id_ed25519_ops
    IdentitiesOnly yes
    ForwardAgent no
    ProxyJump jump
```

```bash
ssh -G jump | grep -E '^(user|hostname|port|forwardagent) '
ssh -G db-lab | grep -E '^(user|hostname|port|forwardagent|proxyjump) '
ssh db-lab
```

Her iki istemci profilinde `forwardagent no`, hedefte `proxyjump jump` beklenir. Hedef sunucunun olay kayıtlarını da kontrol edin.

## 4. Avantajlar

1.  **Tek Noktadan Denetim:** Kimin ne zaman bağlandığını sadece Bastion loglarına bakarak görebilirsiniz.
2.  **Yama Yönetimi:** Bastion ve hedef sunucuların SSH güncellemelerini birlikte planlayın.
3.  **İzolasyon:** Arka plandaki veritabanı veya uygulama sunucularını `0.0.0.0`'a açmanıza gerek kalmaz.

## 5. Farklı Ağ Senaryoları

Bastion sunucusunun nerede olduğuna göre iki farklı kurulum stratejisi vardır.

### Senaryo A: Aynı Ağda (VPC/LAN) - ⭐ Önerilen

En güvenli yöntemdir. Hedef sunucuların **Public IP adresi yoktur**.

- **Bastion:** Public IP + Private IP (örn: `10.0.0.2`)
- **App Server:** Sadece Private IP (örn: `10.0.0.5`)

Saldırgan App Server'a istese de ulaşamaz çünkü internete kapalıdır. Bastion üzerinden `10.0.0.5`'e tünel atılır.

### Senaryo B: Farklı Ağlarda (Remote Bastion)

Bu komutları ayrı hedef sunucunun konsolunda çalıştırın. **Dene** iki sunucunun UFW tablolarını ayrı başlıklarla gösterir. Hedefin `2222/tcp` kuralı bastion üzerindeki `22/tcp` erişimini değiştirmez.

Eğer Bastion AWS'de, App Server ise başka bir veri merkezindeyse ve aralarında özel bir ağ (VPN/VPC Peering) yoksa:

- Bastion çıkış adresi için `198.51.100.10`, hedef için `203.0.113.20` örneğini kendi sabit adreslerinizle değiştirin.
- `PermitOpen` ve hedef `HostName` değerlerini yeni adresle eşleştirin. Özel ağdaki örneğin `2222` yönetim portunu koruyun. SSH değişikliğini yukarıdaki yöntemle sınayın.

Hedef sunucuda varsayılan gelen trafik politikası `deny` iken önce bastion kaynağını izin listesine alın.

```bash
sudo ufw status verbose
sudo ufw insert 1 allow from 198.51.100.10 to any port 2222 proto tcp
sudo ufw status numbered
```

İkinci terminalden `ssh db-lab` ile doğrulayın. Sonra geniş SSH izinlerini [güvenlik duvarı rehberine](firewall.md) göre kaldırın. Bulut güvenlik grubunda ve IPv6 kurallarında da aynı erişim sınırını kontrol edin.
