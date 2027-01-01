# SSHGuard

SSHGuard, log üzerinden tekrar eden brute-force desenlerini okuyup firewall backend'i ile geçici ban uygulayan hafif bir koruma katmanıdır. SSH hardening'in yerini almaz; onu tamamlar.

## Kapsam

- SSH brute-force ve benzeri tekrarlı login denemeleri
- UFW veya nftables kullanan Ubuntu/Debian hostlar
- Az kaynak tüketen, basit ban politikası gereken sistemler

## Ne Zaman Kullanılır { #ne-zaman-kullanilir }

- SSH portu açık ama ağır bir anti-bruteforce aracına ihtiyaç yoksa
- Düz regex tabanlı jail yönetimi yerine daha sade bir çözüm istiyorsan
- Gömülü, küçük VPS veya tek host ortamında çalışıyorsan

## Ne Değildir

- WAF değildir
- SIEM değildir
- SSH sertleştirmenin alternatifi değildir
- Karmaşık uygulama-level kurallar için doğru araç değildir

## Önkoşullar

- UFW veya nftables aktif bir firewall modeli
- SSH loglarının journal veya syslog üzerinden okunabilir olması
- Management subnet veya bastion IP'si için allowlist
- SSH key-based girişin zaten çalışıyor olması

## Tasarım Prensibi { #tasarim-prensibi }

SSHGuard tek başına "güvenlik" sağlamaz; sadece tekrar eden küme davranışı görünce firewall kuralı ekler. Bu nedenle:

- Önce SSH hardening yap
- Sonra SSHGuard'ı ekle
- En son whitelist ve rollback yolunu doğrula

## Kurulum

**Dene** içinde yönetim adresi `203.0.113.10` ve SSH portu `22`. Kurulumdan önce ve sonra `systemctl is-active sshguard` çıktısını karşılaştırın. Örnekte paket hazır bir nftables yardımcısı ve tek adresli istisna dosyasıyla gelir. Gerçek makinede önce paket içeriğini ve mevcut ayarları okuyun.

```bash
sudo apt update
sudo apt install -y sshguard
```

Servis ve config yerini hostta doğrula:

```bash
systemctl cat sshguard
ls /etc/sshguard 2>/dev/null
dpkg -L sshguard | grep sshg-fw
```

## Yapılandırma { #yapilandirma }

Ubuntu/Debian build'lerinde config genellikle `/etc/sshguard/sshguard.conf` altındadır. Backend helper yolu dağıtıma göre değişebilir; aktif sistemde doğrula.

Örnek:

```ini
# /etc/sshguard/sshguard.conf
BACKEND="/usr/lib/x86_64-linux-gnu/ssh_guard/sshg-fw-nft-sets"
THRESHOLD=30
BLOCK_TIME=600
WHITELIST_FILE="/etc/sshguard/whitelist"
```

Whitelist dosyası:

```text
203.0.113.10
```

Notlar:

- Örnekteki yolu `dpkg -L` çıktısıyla karşılaştırın. Dağıtımın sağladığı günlük kaynağını ve diğer gerekli ayarları koruyun.
- `BLOCK_TIME`'i test ortamında kısa, production'da daha uzun seç.
- Whitelist'i mutlaka management subnet'e göre doldur.

## Uygulama

```bash
sudo install -d -m 0755 /etc/sshguard
sudo nano /etc/sshguard/sshguard.conf
sudo nano /etc/sshguard/whitelist
sudo grep -Fx 203.0.113.10 /etc/sshguard/whitelist
sudo systemctl enable --now sshguard
sudo systemctl restart sshguard
```

Örnekte yönetim erişimi UFW üzerinde önceden tanımlı. UFW listesini ve SSHGuard’ın nftables tablolarını ayrı kontrol edin. Tabloların görünmesi tek başına engelleme kanıtı değildir.

```bash
systemctl is-active sshguard
sudo ufw status numbered
sudo nft list tables | grep sshguard
```

## Riskler ve Tuzaklar

- Whitelist olmadan kendi IP'ni banlayabilirsin.
- Backend helper yolu yanlış ise servis başlar gibi görünüp rule uygulayamayabilir.
- SSHGuard, log pattern'ini görmezse hiçbir şey yapmaz.
- Sadece SSH değil, diğer servisler için de log kaynağı tutarlılığı gerekir.

## Break-Glass ve Rollback

Olay anında en kolay geri dönüş:

```bash
sudo systemctl stop sshguard
```

**Dene** terminalinde durdurma sonrası tablo sorgusu eşleşme bulmaz. Servisi yeniden başlatıp aynı sorguyu tekrarlayın. Gerçek bir olayda yalnızca onaylanan geçici kuralı ilgili güvenlik duvarından kaldırın. UFW kullanıyorsanız güncel kural numarasını tekrar okuyun.

```bash
sudo systemctl start sshguard
sudo nft list tables | grep sshguard
```

`ufw` yerine `nftables` kullanıyorsan ilgili temporary deny kurallarını sil ve firewall'u reload et. Console erişimi olmadan production'da deneme yapma.

## Verification Matrix

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| Servis ayakta mı | `systemctl is-active sshguard` | `active` |
| Loglar geliyor mu | `journalctl -u sshguard -b -n 50 --no-pager` | Ban ve izleme kayıtları görünmeli |
| Firewall backend aktif mi | `sudo ufw status numbered` veya `sudo nft list ruleset` | Kurallar görünmeli |
| Whitelist çalışıyor mu | `journalctl -u sshguard -b \| rg -i whitelist` | Allowlisted IP'ler ban yememeli |
| Test ban çalışıyor mu | Test host'tan hatalı SSH denemesi | Geçici blok uygulanmalı |

