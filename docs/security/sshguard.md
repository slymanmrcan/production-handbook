# SSHGuard

SSHGuard, log uzerinden tekrar eden brute-force desenlerini okuyup firewall backend'i ile gecici ban uygulayan hafif bir koruma katmanidir. SSH hardening'in yerini almaz; onu tamamlar.

## Kapsam

- SSH brute-force ve benzeri tekrarli login denemeleri
- UFW veya nftables kullanan Ubuntu/Debian hostlar
- Az kaynak tuketen, basit ban politikasi gereken sistemler

## Ne Zaman Kullanilir

- SSH portu acik ama agir bir anti-bruteforce aracina ihtiyac yoksa
- Duz regex tabanli jail yonetimi yerine daha sade bir cozum istiyorsan
- Gomulu, kucuk VPS veya tek host ortaminda calisiyorsan

## Ne Degildir

- WAF degildir
- SIEM degildir
- SSH sertlestirmenin alternatifi degildir
- Karmaşık uygulama-level kurallar icin dogru arac degildir

## Onkosullar

- UFW veya nftables aktif bir firewall modeli
- SSH loglarinin journal veya syslog uzerinden okunabilir olmasi
- Management subnet veya bastion IP'si icin allowlist
- SSH key-based girisin zaten calisiyor olmasi

## Tasarim Prensibi

SSHGuard tek basina "güvenlik" saglamaz; sadece tekrar eden kume davranisi gorunce firewall kurali ekler. Bu nedenle:

- Once SSH hardening yap
- Sonra SSHGuard'i ekle
- En son whitelist ve rollback yolunu doğrula

## Kurulum

**Dene** içinde yönetim adresi `203.0.113.10` ve SSH portu `22`. Kurulumdan önce ve sonra `systemctl is-active sshguard` çıktısını karşılaştırın. Örnekte paket hazır bir nftables yardımcısı ve tek adresli istisna dosyasıyla gelir. Gerçek makinede önce paket içeriğini ve mevcut ayarları okuyun.

```bash
sudo apt update
sudo apt install -y sshguard
```

Servis ve config yerini hostta dogrula:

```bash
systemctl cat sshguard
ls /etc/sshguard 2>/dev/null
dpkg -L sshguard | grep sshg-fw
```

## Yapilandirma

Ubuntu/Debian build'lerinde config genellikle `/etc/sshguard/sshguard.conf` altindadir. Backend helper yolu distroya gore degisebilir; aktif sistemde dogrula.

Ornek:

```ini
# /etc/sshguard/sshguard.conf
BACKEND="/usr/lib/x86_64-linux-gnu/ssh_guard/sshg-fw-nft-sets"
THRESHOLD=30
BLOCK_TIME=600
WHITELIST_FILE="/etc/sshguard/whitelist"
```

Whitelist dosyasi:

```text
203.0.113.10
```

Notlar:

- Örnekteki yolu `dpkg -L` çıktısıyla karşılaştırın. Dağıtımın sağladığı günlük kaynağını ve diğer gerekli ayarları koruyun.
- `BLOCK_TIME`'i test ortaminda kisa, production'da daha uzun sec.
- Whitelist'i mutlaka management subnet'e gore doldur.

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
- Backend helper yolu yanlis ise servis baslar gibi gorunup rule uygulayamayabilir.
- SSHGuard, log pattern'ini gormezse hicbir sey yapmaz.
- Sadece SSH degil, diger servisler icin de log kaynagi tutarliligi gerekir.

## Break-Glass ve Rollback

Olay aninda en kolay geri donus:

```bash
sudo systemctl stop sshguard
```

**Dene** terminalinde durdurma sonrası tablo sorgusu eşleşme bulmaz. Servisi yeniden başlatıp aynı sorguyu tekrarlayın. Gerçek bir olayda yalnızca onaylanan geçici kuralı ilgili güvenlik duvarından kaldırın. UFW kullanıyorsanız güncel kural numarasını tekrar okuyun.

```bash
sudo systemctl start sshguard
sudo nft list tables | grep sshguard
```

`ufw` yerine `nftables` kullaniyorsan ilgili temporary deny kurallarini sil ve firewall'u reload et. Console erişimi olmadan production'da deneme yapma.

## Verification Matrix

| Kontrol | Komut | Beklenen Sonuc |
| :------ | :---- | :------------- |
| Servis ayakta mi | `systemctl is-active sshguard` | `active` |
| Loglar geliyor mu | `journalctl -u sshguard -b -n 50 --no-pager` | Ban ve izleme kayitlari gorunmeli |
| Firewall backend aktif mi | `sudo ufw status numbered` veya `sudo nft list ruleset` | Kurallar gorunmeli |
| Whitelist calisiyor mu | `journalctl -u sshguard -b \| rg -i whitelist` | Allowlisted IP'ler ban yememeli |
| Test ban calisiyor mu | Test host'tan hatali SSH denemesi | Geçici blok uygulanmali |

