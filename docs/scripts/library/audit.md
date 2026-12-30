# Sunucudaki güvenlik ayarlarını denetleyin

**Güncelleme** — SSH ayarları tek okumadan denetlenir. Klavye etkileşimli giriş, eksik Docker soketi ve geçersiz eşikler artık sessizce geçmez.

Bu salt okunur denetim UFW, OpenSSH, Fail2Ban ve root yetkisiyle çalışan Docker Engine bulunan sunucu içindir. Rootless Docker veya farklı güvenlik duvarında kontrol listesini uyarlayın. Dinleyiciler ve UFW kuralları elle incelenir.

## 1. Erişim yüzeyini okuyun

```bash
sudo sshd -t
echo $?
sudo ufw status verbose
sudo ss -lntup
systemctl is-active fail2ban
```

**Dene** içinde SSH yapılandırması geçerli, yönetim izni tek kaynağa bağlı. Beklenmeyen bir dış dinleyicide dağıtımı durdurun. Yerel adres, sağlayıcı güvenlik duvarı ve [Docker port yönlendirmelerini](../../security/docker-gateway.md) birlikte değerlendirin.

```bash
stat -c '%a %U %G' /var/run/docker.sock
id -nG
df -h
df -i
```

Örnek soket `660 root docker`. [Docker grubunun](https://docs.docker.com/engine/install/linux-postinstall/) üyeleri ana makinede root düzeyinde işlem yapabilir. İzinler dar olsa da üyeleri gözden geçirin. Soketi herkese açmayın.

## 2. Denetim dosyası

```bash title="audit.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
export LC_ALL=C
IFS=$'\n\t'
PATH='/usr/sbin:/usr/bin:/sbin:/bin'

readonly SCRIPT_NAME="${0##*/}"
readonly DISK_WARN_PERCENT="${DISK_WARN_PERCENT:-85}"
readonly INODE_WARN_PERCENT="${INODE_WARN_PERCENT:-85}"
status=0

log() {
  printf '[%s] %s\n' "$SCRIPT_NAME" "$*"
}

warn() {
  printf '[%s] WARN: %s\n' "$SCRIPT_NAME" "$*" >&2
  status=1
}

die() {
  printf '[%s] ERROR: %s\n' "$SCRIPT_NAME" "$*" >&2
  exit 1
}

require_root() {
  [[ ${EUID:-$(id -u)} -eq 0 ]] || die "root required"
}

have() {
  command -v "$1" >/dev/null 2>&1
}

check_ufw() {
  if ! have ufw; then
    warn "ufw not installed"
    return
  fi

  log "ufw status"
  if ufw status | awk 'NR==1 { active=($0 == "Status: active") } END { exit !active }'; then
    :
  else
    warn "ufw is not active"
    return
  fi

  ufw status numbered
}

check_listening_ports() {
  log "listening ports"
  ss -H -tulpn
}

check_sshd() {
  if ! have sshd; then
    warn "sshd not installed"
    return
  fi

  local config key expected value
  if ! sshd -t || ! config=$(sshd -T); then
    warn "cannot validate sshd configuration"
    return
  fi
  for key in permitrootlogin passwordauthentication kbdinteractiveauthentication pubkeyauthentication permitemptypasswords; do
    expected=no
    if [[ $key == pubkeyauthentication ]]; then expected=yes; fi
    value=$(awk -v key="$key" '$1 == key {print $2}' <<< "$config")
    log "sshd $key=${value:-unknown}"
    [[ $value == "$expected" ]] || warn "expected $key=$expected"
  done
}

check_fail2ban() {
  if ! have systemctl; then
    warn "systemctl unavailable; cannot check fail2ban"
    return
  fi

  if ! systemctl list-unit-files --type=service --no-legend 2>/dev/null | awk '$1 == "fail2ban.service" { found = 1 } END { exit found ? 0 : 1 }'; then
    warn "fail2ban.service not installed"
    return
  fi

  if systemctl is-active --quiet fail2ban; then
    log "fail2ban active"
  else
    warn "fail2ban inactive"
  fi
}

check_docker_socket() {
  if [[ ! -S /var/run/docker.sock ]]; then
    warn "docker socket not found"
    return
  fi

  local perms owner group
  perms="$(stat -c '%a' /var/run/docker.sock)"
  owner="$(stat -c '%U' /var/run/docker.sock)"
  group="$(stat -c '%G' /var/run/docker.sock)"

  log "docker socket perms=${perms} owner=${owner} group=${group}"
  [[ "$owner" == "root" ]] || warn "docker socket owner is ${owner}"
  [[ "$group" == "docker" || "$group" == "root" ]] || warn "docker socket group is ${group}"
  [[ "$perms" == "660" || "$perms" == "600" ]] || warn "docker socket permissions are ${perms}"
}

check_disk() {
  local used inodes
  used="$(df -P / | awk 'NR==2 { gsub("%", "", $5); print $5 }')"
  inodes="$(df -Pi / | awk 'NR==2 { gsub("%", "", $5); print $5 }')"

  [[ "$used" =~ ^[0-9]+$ ]] || die "could not read disk usage"
  [[ "$inodes" =~ ^[0-9]+$ ]] || die "could not read inode usage"

  if (( used >= DISK_WARN_PERCENT )); then
    warn "disk usage on / is ${used}%"
  else
    log "disk usage on / is ${used}%"
  fi

  if (( inodes >= INODE_WARN_PERCENT )); then
    warn "inode usage on / is ${inodes}%"
  else
    log "inode usage on / is ${inodes}%"
  fi
}

main() {
  require_root

  [[ $# == 0 ]] || die "unexpected arguments"
  for threshold in "$DISK_WARN_PERCENT" "$INODE_WARN_PERCENT"; do
    [[ $threshold =~ ^([1-9][0-9]?|100)$ ]] || die "invalid threshold"
  done
  log "security audit starting"
  check_ufw
  check_listening_ports
  check_sshd
  check_fail2ban
  check_docker_socket
  check_disk
  log "security audit complete"

  return "$status"
}

main "$@"
```

## 3. Sonucu değerlendirin

```bash title="Yönetici konsolunda ilk denetim" frame="code"
set -Eeuo pipefail
bash -n audit.sh
shellcheck audit.sh
sudo install -o root -g root -m 0750 audit.sh /usr/local/bin/audit.sh
sudo /usr/local/bin/audit.sh
```

`0` otomatik kontrollerde uyarı olmadığını gösterir. `WARN` satırı veya herhangi bir hata varsa bulguyu kapanana kadar izleyin. Test makinesinde `DISK_WARN_PERCENT=0` ile geçersiz eşik reddedilmeli. Raporları yalnız yetkili kişilerin okuyabileceği yerde tutun.

- [sshd -T](https://man.openbsd.org/sshd) disk üzerindeki etkin yapılandırmayı okur. `Match` varsa kullanıcı, adres ve makineyi `-C` ile ayrıca verin. Çalışan süreci ve yeni anahtarlı oturumu bağımsız sınayın.
- `sudo fail2ban-client status sshd` ile jail durumunu ve gerçek engelleme yolunu doğrulayın. Servisin çalışması tek başına yeterli değildir.
- Betik ayarları değiştirmez. Düzeltme sonrası tekrar çalıştırın. SSH bağlantısı bozulursa [erişim kurtarma adımlarını](../../runbooks/ssh-lockout.md) izleyin. Yeni betik eksik rapor üretiyorsa önceki onaylı sürüme dönün.
