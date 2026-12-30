# Server Bootstrap Script 🛡️

Bu betik yeni bir Ubuntu/Debian sunucusunda temel kurulumu yapar. SSH geçişinden önce ve sonra bağımsız konsoldan erişim doğrulaması gerekir.

> **Güncelleme v4** — Yönetici parolası artık kilitlenmiyor. Onaylı anahtar, yerel parola ve sudo politikası hazır olana kadar betik SSH ve UFW ayarlarını değiştirmeden durur. Otomatik Docker grubu üyeliği kaldırıldı.

> **GÜNCELLEME (v3):** Idempotent config yazımı, daha sıkı SSH/Docker hardening, `curl | sh` kaldırımı ve doğrulama adımları güçlendirildi.

## Özellikler

- **Kullanıcı:** İnsan yönetici için `ops`. [CI hesabını](../../how-to/cicd-deploy.md) ayrı tutun.
- **SSH:** Port 2222, Root Login Kapalı, Timeout ayarları.
- **Güvenlik:** UFW, Fail2Ban (SSH korumalı), Kernel Hardening.
- **Sistem:** Timezone (Europe/Istanbul), Swap, Auto-Upgrades.
- **Docker:** Docker Engine + Compose v2.

## Kullanım

Yeni sunucuda önce [resmî Docker APT deposunu](../../how-to/docker.md) dağıtımınıza göre ekleyin. Betik Docker CE ve Compose eklentisini aynı depodan kurar. Mevcut bir Docker kurulumunu bu betikle dönüştürmeyin.

Yalnız yeni kurulumda, açık kalan bağımsız root konsolundan çalışın. Varsayılan yönetici `ops`. Yeniden çalıştırırken aynı `NEW_USER` değerini kullanın. Mevcut bir makinede otomatik hesap değişimi yapmayın. Mevcut SSH erişiminin yalnız anahtarla olduğunu doğrulayın. Yönetim portunu önce sağlayıcı tarafında izinli kaynaklara açın.

```bash
nano setup.sh
# Kodu yapıştır
chmod +x setup.sh
bash -n setup.sh && NEW_USER=ops ./setup.sh
```

İlk çalıştırma hesap hazır değilse durur. Konsolda doğrulanmış yönetici açık anahtarını `/home/ops/.ssh/authorized_keys` içine ayrı satır olarak ekleyin. `ssh-keygen -lf /home/ops/.ssh/authorized_keys` sonucunu güvenilir kayıtla karşılaştırın. Dizin `700`, dosya `600` ve sahip `ops` olmalı. Parola kilitliyse SSH parola girişinin kapalı olduğunu doğruladıktan sonra yalnız güvenli yerel konsolda `passwd ops` kullanın. Parolayı betiğe, komut satırına veya günlüğe yazmayın.

İkinci terminalde mevcut porttan anahtarla giriş yapıp `sudo -k && sudo -v && sudo -l` çalıştırın. SSH başarılı olup sudo başarısızsa teslimi durdurun. Konsoldan `passwd -S ops`, `visudo -c` ve `sudo -l -U ops` ile inceleyin. [Ubuntu sudo politikası](https://documentation.ubuntu.com/server/how-to/security/user-management/) için yönetici yetkisini doğruladıktan sonra betiği yeniden çalıştırın.

## Kaynak Kod

```bash
#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 077

# --- CONFIG ---
NEW_USER="${NEW_USER:-ops}"
SSH_PORT="${SSH_PORT:-2222}"
SWAP_SIZE="${SWAP_SIZE:-2G}"
TIMEZONE="${TIMEZONE:-Europe/Istanbul}"
LOG_FILE="${LOG_FILE:-/var/log/server-setup.log}"
SSH_CONF_DIR="/etc/ssh/sshd_config.d"
SSH_OVERRIDE_FILE="${SSH_CONF_DIR}/90-server-hardening.conf"
SYSCTL_FILE="/etc/sysctl.d/99-server-hardening.conf"
F2B_FILE="/etc/fail2ban/jail.d/server-hardening.local"
# --------------

log() {
  printf '[bootstrap] %s\n' "$*"
}

die() {
  printf '[bootstrap] ERROR: %s\n' "$*" >&2
  exit 1
}

require_root() {
  [[ ${EUID:-$(id -u)} -eq 0 ]] || die "root olarak calistirin"
}

ensure_line() {
  local file="$1"
  local line="$2"
  mkdir -p "$(dirname "$file")"
  touch "$file"
  grep -Fxq "$line" "$file" || printf '%s\n' "$line" >> "$file"
}

require_root
[[ "$NEW_USER" =~ ^[a-z_][a-z0-9_-]*$ && "$NEW_USER" != root && "$NEW_USER" != deployer ]] || die "ayri bir insan yonetici hesabi secin"
[[ "$SSH_PORT" =~ ^[1-9][0-9]{0,4}$ && "$SSH_PORT" -le 65535 ]] || die "gecersiz SSH portu"
mkdir -p /var/log
touch "$LOG_FILE"
exec > >(tee -a "$LOG_FILE") 2>&1
trap 'die "komut basarisiz oldu (satir ${LINENO})"' ERR

log "sunucu kurulumu baslatiliyor: $(date '+%F %T')"

# 1. Backup SSH Config
if [ -f /etc/ssh/sshd_config ]; then
  cp -n /etc/ssh/sshd_config /etc/ssh/sshd_config.backup
fi

# 2. Update
export DEBIAN_FRONTEND=noninteractive
log "paketler guncelleniyor"
apt-get update
apt-get upgrade -y
apt-get install -y sudo openssh-server ufw fail2ban git unattended-upgrades \
  htop vim tmux ncdu net-tools docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# 3. Timezone
log "timezone ayarlaniyor: ${TIMEZONE}"
timedatectl set-timezone "$TIMEZONE"
if command -v locale-gen >/dev/null 2>&1; then
  locale-gen en_US.UTF-8
fi
update-locale LANG=en_US.UTF-8

# 4. Create User
if id "$NEW_USER" >/dev/null 2>&1; then
  log "kullanici zaten var: ${NEW_USER}"
  id -nG "$NEW_USER" | grep -qw sudo || die "mevcut hesaba otomatik yonetici yetkisi verilmez"
else
  log "kullanici olusturuluyor: ${NEW_USER}"
  adduser --gecos "" --disabled-password "$NEW_USER"
  usermod -aG sudo "$NEW_USER"
fi
[[ "$(getent passwd "$NEW_USER" | cut -d: -f6)" == "/home/$NEW_USER" ]] || die "hesap dizinini kontrol edin"
runuser -u "$NEW_USER" -- install -d -m 0700 "/home/$NEW_USER/.ssh"
auth_keys="/home/$NEW_USER/.ssh/authorized_keys"
if [ ! -f "$auth_keys" ]; then
  runuser -u "$NEW_USER" -- touch "$auth_keys"
fi
runuser -u "$NEW_USER" -- chmod 600 "$auth_keys"
[[ -s "$auth_keys" ]] || die "yonetici anahtari eksik: $auth_keys"
runuser -u "$NEW_USER" -- ssh-keygen -lf "$auth_keys" >/dev/null || die "gecerli acik anahtar bulunamadi"
[[ "$(passwd -S "$NEW_USER" | awk '{print $2}')" == P ]] || die "yerel sudo parolasini konsoldan dogrulayin"
visudo -c
sudo -l -U "$NEW_USER" || die "sudo politikasi dogrulanamadi"

# 5. SSH Hardening
log "ssh sertlestiriliyor (port: ${SSH_PORT})"
install -d -m 0755 "$SSH_CONF_DIR"
cat > "$SSH_OVERRIDE_FILE" <<EOF
Port ${SSH_PORT}
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
X11Forwarding no
AllowAgentForwarding no
MaxAuthTries 3
ClientAliveInterval 300
ClientAliveCountMax 2
LoginGraceTime 30
AllowUsers ${NEW_USER}
EOF

ssh_service="ssh"
if systemctl list-unit-files | awk '{print $1}' | grep -qx 'sshd.service'; then
  ssh_service="sshd"
fi

sshd -t
effective="$(sshd -T)"
for setting in "port $SSH_PORT" "permitrootlogin no" "passwordauthentication no" "kbdinteractiveauthentication no" "pubkeyauthentication yes" "allowusers $NEW_USER"; do
  grep -Fxq "$setting" <<< "$effective" || die "etkin SSH ayari uyusmuyor: $setting"
done
ufw allow "${SSH_PORT}/tcp"
if systemctl is-active --quiet ssh.socket; then
  systemctl daemon-reload
  systemctl restart ssh.socket
  if systemctl is-active --quiet "$ssh_service"; then
    systemctl reload "$ssh_service"
  fi
else
  systemctl reload "$ssh_service"
fi
ss -Hlnt "sport = :$SSH_PORT" | grep -q LISTEN || die "SSH dinleyicisini konsoldan kontrol edin"

# 6. Firewall (UFW)
log "firewall ayarlaniyor"
ufw default deny incoming
ufw default allow outgoing
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# 7. Fail2Ban
log "fail2ban ayarlaniyor"
install -d -m 0755 /etc/fail2ban/jail.d
cat > "$F2B_FILE" <<EOF
[DEFAULT]
bantime = 3600
findtime = 600
maxretry = 3

[sshd]
enabled = true
port = ${SSH_PORT}
mode = aggressive
backend = systemd
maxretry = 3
EOF

systemctl enable --now fail2ban
systemctl restart fail2ban

# 8. Docker Install
log "docker kurulumu kontrol ediliyor"
if ! command -v docker >/dev/null 2>&1; then
  die "docker binary kurulamadı"
fi
if systemctl list-unit-files --type=service --no-legend 2>/dev/null | awk '$1 == "docker.service" { found = 1 } END { exit found ? 0 : 1 }'; then
  systemctl enable --now docker
  docker compose version
else
  log "uyari: docker.service bulunamadi; servis elle dogrulanmali"
fi

# 9. Swap Setup
if swapon --show | awk 'NR>1 { found=1 } END { exit !found }'; then
  log "swap zaten aktif"
else
  log "swap olusturuluyor: ${SWAP_SIZE}"
  if [ ! -f /swapfile ]; then
    fallocate -l "$SWAP_SIZE" /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
  ensure_line /etc/fstab '/swapfile none swap sw 0 0'
fi

# 10. Unattended Upgrades
log "otomatik guncellemeler ayarlaniyor"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<EOF
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF

# 11. Kernel Hardening
log "kernel hardening uygulanıyor"
cat > "$SYSCTL_FILE" <<EOF
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
vm.swappiness = 10
EOF
sysctl --system

echo ""
echo "════════════════════════════════════════════════════"
echo "✅ Kurulum Tamamlandi!"
echo "════════════════════════════════════════════════════"
echo ""
echo "📋 ÖZET:"
echo "   • Kullanıcı: $NEW_USER"
echo "   • SSH Port: $SSH_PORT"
echo "   • Firewall: Aktif (80, 443, $SSH_PORT)"
echo "   • Fail2Ban: Aktif"
echo "   • Docker: Kurulu"
echo ""
echo "⚠️  ÖNEMLİ ADIMLAR:"
echo "   1. Mevcut terminali kapatmayın."
echo "   2. Yeni terminal açıp test edin:"
echo "      ssh -p $SSH_PORT $NEW_USER@<SERVER_IP>"
echo "   3. Yeni oturumda sudo -k && sudo -v && sudo -l ile yetkiyi sınayın."
echo "   4. İki denetim de geçene kadar konsolu açık tutun."
echo ""
echo "🔎 Doğrulama:"
echo "   • sshd -T | grep -E '^(port|permitrootlogin|passwordauthentication|kbdinteractiveauthentication|allowusers)'"
echo "   • ufw status verbose"
echo "   • systemctl is-active fail2ban docker"
echo "   • swapon --show"
echo "   • sysctl vm.swappiness"
echo "📝 Log dosyası: $LOG_FILE"
echo "════════════════════════════════════════════════════"
```

## Doğrulama

Kurulumdan sonra yeni terminalde şu kontrolleri yapın:

```bash
sudo -k && sudo -v && sudo -l
sudo sshd -T | grep -E '^(port|permitrootlogin|passwordauthentication|kbdinteractiveauthentication|allowusers)'
sudo ufw status verbose
systemctl is-active fail2ban docker
swapon --show
sysctl vm.swappiness
id -nG
```

Beklenen sonuç:

- SSH sadece tanımlı portta dinlemeli ve password login kapalı olmalı.
- UFW `active` dönmeli.
- `fail2ban` ve `docker` `active` olmalı.
- `swapon --show` ile `/swapfile` görünmeli.
- `vm.swappiness` `10` dönmeli.
- Yeni anahtarlı oturumda `ops` için sudo doğrulaması başarılı olmalı. Sorun çıkarsa konsolu koruyun. Önceki SSH ayarını geri yükleyip [dinleyici türüne göre](../../security/ssh.md) `sshd -t` sonrasında etkinleştirin.
