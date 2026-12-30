# Yeni sunucuda ilk kurulumu yapın

**Güncelleme** — Yönetim IPv4 adresi ve ikinci oturum onayı zorunlu. Varsayılanlar [ilk kurulum listesiyle](../../checklists/server-first-setup.md) uyumlu olarak mevcut SSH portu `22` ve `UTC`. Paket yükseltmesini ayrı bakımda planlayın.

## 1. Erişimi önce kanıtlayın

**Dene** içinde `ops` oturumunda anahtar dosyasını ve grup üyeliğini kontrol edin. Örnekte bağlantı portu 22. Bu kontroller yeni bir bağlantı açmaz.

```bash
id -nG
stat -c '%U %a %n' /home/ops/.ssh /home/ops/.ssh/authorized_keys
test -s ~/.ssh/authorized_keys
echo $?
sudo sshd -t
sudo ss -ltnp
```

`ops`, `sudo` grubunda olmalı. Dizin `700`, dosya `600` ve ikisi de `ops` sahipliğinde olmalı. `test -s` için `0` yalnız dolu dosyayı gösterir. Açık anahtarın parmak izini güvenilir kayıtla karşılaştırın.

## 2. Konsoldan iki aşamada çalışın

- Yalnız yeni, tek yönetici hesaplı, systemd ve etkin `ssh.service` kullanan bir Ubuntu veya Debian makinesi seçin. [Docker APT deposunu](../../how-to/docker.md) hazırlayın. Mevcut Docker kurulumunda, özel UFW kurallarında, birden çok ağ yolunda, IPv6 üzerinden yönetimde veya `Match` blokları varsa bu örneği doğrudan çalıştırmayın.
- Sağlayıcı konsolunu açık tutun. Makine görüntüsü ile `/etc/ssh`, UFW, Fail2Ban, APT, sysctl ve fstab ayarlarının kopyasını alın. Sağlayıcı tarafında SSH'ı yönetim kaynağıyla sınırlayın. Port geçişini [SSH rehberinde](../../security/ssh.md) ayrı tamamlayın. `ssh.socket` etkinse dinleyiciyi ayrıca doğrulayın.
- Aşağıdaki dosyayı `setup.sh` olarak kaydedin. Root konsolunda `bash -n setup.sh` ve `shellcheck setup.sh` çalıştırın. `ADMIN_IP` değişkenine sağlayıcının gördüğü tek sabit yönetim IPv4 adresini, `SSH_PORT` değişkenine mevcut SSH portunu atayın. `NEW_USER` için varsayılan `ops` değerini koruyun.
- İlk çağrı `ADMIN_IP="$ADMIN_IP" SSH_PORT="$SSH_PORT" ACCESS_VERIFIED=0 bash setup.sh` paket ve hesap işlemlerinden sonra SSH erişim kurallarını uygulamadan durur. Kurulumun nerede durduğunu `/var/log/server-setup.log` içinde kontrol edin. Beklenmedik hata varsa ilerlemeyin.

Ön koşul olarak `sudo sshd -T` çıktısında `passwordauthentication no`, `kbdinteractiveauthentication no` ve `pubkeyauthentication yes` değerlerini doğrulayın. İlk çalıştırmada hesap oluşturulduktan sonra doğrulanmış yönetici açık anahtarını konsoldan `/home/ops/.ssh/authorized_keys` içine ayrı satır olarak ekleyin. `ssh-keygen -lf /home/ops/.ssh/authorized_keys` sonucunu güvenilir kayıtla karşılaştırın. Dizin `700`, dosya `600` ve sahip `ops` olmalı. Parola kilitliyse yalnız güvenli yerel konsolda `passwd ops` kullanın. Parolayı betiğe, komut satırına veya günlüğe yazmayın.

İkinci terminalde mevcut porttan anahtarla giriş yapıp `sudo -k && sudo -v && sudo -l` çalıştırın. SSH başarılı olup sudo başarısızsa teslimi durdurun. Konsoldan `passwd -S ops`, `visudo -c` ve `sudo -l -U ops` ile inceleyin. [Ubuntu sudo politikası](https://documentation.ubuntu.com/server/how-to/security/user-management/) için yönetici yetkisini doğruladıktan sonra ikinci adıma geçin.

Yeni oturum ve sudo doğrulandıktan sonra aynı konsolda `ADMIN_IP="$ADMIN_IP" SSH_PORT="$SSH_PORT" ACCESS_VERIFIED=1 bash setup.sh` çağrısını yapın. Bu bayrak operatör onayıdır. `AllowUsers` yalnız belirtilen yöneticiyi kabul eder. [Dağıtım hesabı](../../how-to/cicd-deploy.md) gibi başka hesaplar varsa durun.

## 3. Kurulum dosyası

```bash title="setup.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C

# --- CONFIG ---
NEW_USER="${NEW_USER:-ops}"
SSH_PORT="${SSH_PORT:-22}"
SWAP_SIZE="${SWAP_SIZE:-2G}"
TIMEZONE="${TIMEZONE:-UTC}"
LOG_FILE=/var/log/server-setup.log
ADMIN_IP="${ADMIN_IP:-}"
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
[[ $# == 0 ]] || die "arguman beklenmiyor"
[[ "$SSH_PORT" != 80 && "$SSH_PORT" != 443 ]] || die "web portunu kullanmayin"
[[ "$ADMIN_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || die "tek bir yonetim IPv4 adresi gerekli"
IFS=. read -r -a octets <<< "$ADMIN_IP"
for octet in "${octets[@]}"; do
  [[ "$octet" =~ ^(0|[1-9][0-9]{0,2})$ && "$octet" -le 255 ]] || die "gecersiz IPv4 adresi"
done
[[ "$ADMIN_IP" != 0.0.0.0 ]] || die "yonetim adresi gerekli"
sshd -t
systemctl is-active --quiet ssh.service || die "etkin ssh.service gerekli"
current=$(sshd -T)
[[ "$(awk '$1=="port" {print $2}' <<< "$current")" == "$SSH_PORT" ]] || die "mevcut SSH portunu kontrol edin"
for setting in "passwordauthentication no" "kbdinteractiveauthentication no" "pubkeyauthentication yes"; do
  grep -Fxq "$setting" <<< "$current" || die "once anahtar ile erisimi dogrulayin: $setting"
done
ss -Hlnt "sport = :$SSH_PORT" | grep LISTEN >/dev/null || die "mevcut SSH portunu koruyun"
exec 9>/run/server-setup.lock
flock -n 9 || die "kurulum kilidi alinamadi"
mkdir -p /var/log
touch "$LOG_FILE"
chmod 600 "$LOG_FILE"
exec > >(tee -a "$LOG_FILE") 2>&1
trap 'die "komut basarisiz oldu (satir ${LINENO})"' ERR

log "sunucu kurulumu baslatiliyor: $(date '+%F %T')"

# 1. Backup SSH Config
if [ -f /etc/ssh/sshd_config ]; then
  if [[ ! -e /etc/ssh/sshd_config.backup ]]; then
    cp -p /etc/ssh/sshd_config /etc/ssh/sshd_config.backup
  fi
fi

# 2. Update
export DEBIAN_FRONTEND=noninteractive
log "paketler guncelleniyor"
apt-get update
apt-get install -y sudo locales openssh-server ufw fail2ban git unattended-upgrades \
  htop vim tmux ncdu net-tools docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# 3. Timezone
log "timezone ayarlaniyor: ${TIMEZONE}"
timedatectl set-timezone "$TIMEZONE"
update-locale LANG=C.UTF-8

# 4. Create User
if id "$NEW_USER" >/dev/null 2>&1; then
  log "kullanici zaten var: ${NEW_USER}"
  id -nG "$NEW_USER" | tr ' ' '\n' | grep -Fx sudo >/dev/null || die "mevcut hesaba otomatik yonetici yetkisi verilmez"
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

[[ "${ACCESS_VERIFIED:-0}" == 1 ]] || die "ikinci SSH oturumu ve sudo testini tamamlayin"

# 5. SSH Hardening
log "ssh sertlestiriliyor (port: ${SSH_PORT})"
install -d -m 0755 "$SSH_CONF_DIR"
cat > "$SSH_OVERRIDE_FILE" <<EOF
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

sshd -t
effective="$(sshd -T)"
for setting in "port $SSH_PORT" "permitrootlogin no" "passwordauthentication no" "kbdinteractiveauthentication no" "pubkeyauthentication yes" "allowusers $NEW_USER"; do
  grep -Fxq "$setting" <<< "$effective" || die "etkin SSH ayari uyusmuyor: $setting"
done
[[ "$(awk '$1=="port" {print $2}' <<< "$effective")" == "$SSH_PORT" ]] || die "birden fazla SSH portu"
ufw allow from "$ADMIN_IP" to any port "$SSH_PORT" proto tcp
systemctl reload ssh.service
ss -Hlnt "sport = :$SSH_PORT" | grep LISTEN >/dev/null || die "SSH dinleyicisini konsoldan kontrol edin"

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

fail2ban-client -t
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
  die "docker.service bulunamadi"
fi

# 9. Swap Setup
if swapon --show | awk 'NR>1 { found=1 } END { exit !found }'; then
  log "swap zaten aktif"
else
  log "swap olusturuluyor: ${SWAP_SIZE}"
  [[ ! -L /swapfile ]] || die "swapfile symlink"
  if [ ! -e /swapfile ]; then
    fallocate -l "$SWAP_SIZE" /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  [[ -f /swapfile && $(stat -c '%u:%a' /swapfile) == 0:600 ]] || die "swapfile izinleri"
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

systemctl is-active --quiet docker
systemctl is-active --quiet fail2ban
log "İkinci oturumdan SSH, sudo ve güvenlik duvarını yeniden doğrulayın."
```

## 4. Teslim veya geri dönüş

**Dene** içinde kurulum sonrası örneği inceleyin. Her servisi ayrı sorgulayın. [systemctl is-active](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html) birden fazla adla çağrıldığında birinin etkin olması başarıya yeter.

```bash
sudo ufw status verbose
systemctl is-active fail2ban
systemctl is-active docker
systemctl --failed
```

Gerçek sunucuda `sudo sshd -T` ile etkin ayarları, `sudo ss -ltnp` ile dinleyiciyi, `sudo fail2ban-client status sshd` ile korumayı ve `sudo docker compose version` ile eklentiyi doğrulayın. `swapon --show` ve `sysctl vm.swappiness` değerlerini planla karşılaştırın. Önceden açık geniş SSH izinleri varsa teslim etmeyin.

Yeni anahtarlı oturumda sudo başarısızsa konsolu koruyun. Önceki SSH dosyalarını, özellikle `90-server-hardening.conf` değişikliğini ve yönetim iznini geri alın. [OpenSSH denetimini](https://documentation.ubuntu.com/server/how-to/security/openssh-server/) `sshd -t` ile geçmeden yeniden yüklemeyin. Kısmi kurulumda gerekiyorsa başlangıç görüntüsüne dönün.
