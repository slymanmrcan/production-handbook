# Sunucu sağlığını kontrol edin

**Güncelleme** — Bellek ölçümü `MemAvailable` kullanır. Eksik araç veya ölçüm hata verir. Beklenen servis bulunamazsa denetim uyarıyla biter.

Bu profil Ubuntu veya Debian üzerinde SSH, Docker ve doğrudan ana makinede Nginx çalıştığını varsayar. Soketle başlatılan SSH, konteynerde proxy veya yalnız HTTPS kullanıyorsanız beklenen birim ve portları uyarlayın.

## 1. Basınç hangi kaynakta?

```bash
uptime
nproc
free -h
df -h
df -i
```

Bir dakikalık yük ortalaması CPU yüzdesi değildir. Çalışmaya hazır veya kesilemez beklemede olan görevler bu değeri artırabilir. Yükü işlemci sayısı ve olağan değerlerle karşılaştırın. Bellekte `available` alanını, diskte hem blokları hem inode kullanımını inceleyin. Swap kullanımı tek başına bellek sıkışmasını kanıtlamaz.

## 2. Birim, dinleyici ve uygulama

**Dene** içinde API yalnız `127.0.0.1:4000` üzerinde çalışıyor. Servis durumuyla aynı makineden yapılan HTTP isteğini karşılaştırın.

```bash
systemctl is-active ssh
systemctl is-active docker
systemctl is-active nginx
sudo ss -ltnp
curl -fsS http://127.0.0.1:4000/healthz
```

Yalnız **Dene** içinde örnek uygulamayı durdurun. Nginx etkin kalsa da [curl](https://curl.se/docs/manpage.html) bağlantı kuramaz ve `7` ile çıkar.

```bash
sudo systemctl stop app
systemctl is-active nginx
curl -fsS http://127.0.0.1:4000/healthz
echo $?
```

```bash
sudo systemctl start app
systemctl is-active app
curl -fsS http://127.0.0.1:4000/healthz
```

Gerçek sunucuda kesinti üretmeyin. Sorun varsa [servis müdahalesini](../../runbooks/service-down.md) izleyin. Dış erişimi ve veritabanına bağlı hazır olma yolunu [yayın listesiyle](../../checklists/app-launch.md) ayrıca sınayın.

## 3. Salt okunur kontrol dosyası

```bash title="health-check.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
export LC_ALL=C PATH=/usr/sbin:/usr/bin:/sbin:/bin
status=0
disk_limit=${DISK_WARN_PERCENT:-85}
inode_limit=${INODE_WARN_PERCENT:-85}
mem_limit=${MEM_WARN_PERCENT:-90}
factor=${LOAD_WARN_FACTOR:-1.50}

invalid() { printf '[ERROR] %s\n' "$1" >&2; exit 2; }
warn() { printf '[WARN] %s\n' "$1" >&2; status=1; }
percent() {
  [[ $2 =~ ^[0-9]+$ ]] || invalid "missing $1"
  printf '%s %s%%\n' "$1" "$2"
  if (( $2 >= $3 )); then warn "$1 threshold reached"; fi
}

(( $# == 0 )) || invalid "unexpected arguments"
for limit in "$disk_limit" "$inode_limit" "$mem_limit"; do
  [[ $limit =~ ^([1-9][0-9]?|100)$ ]] || invalid "invalid percentage"
done
[[ $factor =~ ^[0-9]{1,3}(\.[0-9]{1,3})?$ ]] || invalid "invalid load factor"
awk -v f="$factor" 'BEGIN {exit !(f > 0)}' || invalid "invalid load factor"
for tool in nproc free df systemctl ss; do
  command -v "$tool" >/dev/null || invalid "missing $tool"
done

cores=$(nproc)
read -r load _ < /proc/loadavg
[[ $load =~ ^[0-9]+(\.[0-9]+)?$ ]] || invalid "missing load"
printf 'load1 %s, CPUs %s\n' "$load" "$cores"
if awk -v l="$load" -v c="$cores" -v f="$factor" 'BEGIN {exit !(l > c*f)}'; then
  warn "high load"
fi
memory=$(awk '/^MemTotal:/ {t=$2} /^MemAvailable:/ {a=$2}
  END {if (t>0 && a!="") printf "%.0f", 100*(t-a)/t}' /proc/meminfo)
percent memory "$memory" "$mem_limit"
free -k
disk=$(df -P / | awk 'NR==2 {sub(/%$/, "", $5); print $5}')
inodes=$(df -Pi / | awk 'NR==2 {sub(/%$/, "", $5); print $5}')
percent disk "$disk" "$disk_limit"
percent inodes "$inodes" "$inode_limit"

for unit in ssh.service docker.service nginx.service; do
  systemctl is-active --quiet "$unit" || warn "$unit inactive or unavailable"
done
listeners=$(ss -H -ltn)
for port in 80 443; do
  awk -v p=":$port" '$4 ~ (p "$") {found=1} END {exit !found}' <<< "$listeners" ||
    warn "no TCP listener on $port"
done
exit "$status"
```

## 4. Kurulum ve kabul

```bash title="Test makinesinde yetkisiz kullanıcıyla çalıştırma" frame="code"
set -Eeuo pipefail
bash -n health-check.sh
shellcheck health-check.sh
sudo install -o root -g root -m 0755 health-check.sh /usr/local/bin/health-check.sh
/usr/local/bin/health-check.sh
```

Başarı `0`, eşik veya servis uyarısı `1`, geçersiz parametre `2` üretir. Diğer komut hatalarında da sıfırdan farklı kodu ve hata akışını inceleyin. Ayrı denemede `MEM_WARN_PERCENT=101 /usr/local/bin/health-check.sh` ile yanlış eşiğin reddini sınayın. Beklenmeyen alarm artışında önceki profil ve betiğe dönün. Eşiği yükseltmeden önce ölçümleri [kaynak teşhisiyle](../../troubleshooting/index.md) doğrulayın.
