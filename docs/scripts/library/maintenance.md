# Disk bakımını önce prova edin

**Güncelleme** — Varsayılan kip denemedir. Bakım yalnız yedi günden eski uygun Docker derleme önbelleğini ve APT paket önbelleğini hedefler. Önceki geniş temizlik, paket kaldırma ve günlük silme adımlarını zamanlayıcılardan çıkarın. `ALLOW_VOLUME_PRUNE=1` artık reddedilir.

## 1. Alanı ne tüketiyor?

**Dene** oturumunda önce blok, inode ve günlük tüketimini ayırın. Docker erişimi bu laboratuvarda hazırdır.

```bash
df -h
df -i
journalctl --disk-usage
docker system df -v
docker volume ls -q
```

`Use%` veri bloklarını, `IUse%` dosyalar için ayrılmış inode kullanımını gösterir. Docker veri dizini ayrı bir diskteyse o diski de ölçün. [Docker temizliğinde](https://docs.docker.com/engine/manage-resources/pruning/) kullanılmayan imaj geri dönüş için gerekebilir. Bağlı olmayan hacim hâlâ tek veri kopyası olabilir. Disk kritikse önce [disk doluluğu müdahalesini](../../runbooks/disk-full.md) izleyin.

## 2. Planı kontrol edin

**Dene** içinde kurulu örneğin yalnız prova çağrısı desteklenir. Çalıştırdıktan sonra hacimleri ve disk kullanımını tekrar okuyun. Plan tek başına yer açmaz.

```bash
sudo ALLOW_VOLUME_PRUNE=0 DRY_RUN=1 /usr/local/bin/maintenance.sh
echo $?
docker volume ls -q
df -h
```

İki temizlik komutunda `[dry-run]` ve hacimler için `skipped` arayın. [builder prune](https://docs.docker.com/reference/cli/docker/builder/prune/) için `until=168h` filtresi ve varsayılan önbellek kapsamı geçerlidir. Alan kazancını önceden kesinleştiremezsiniz.

## 3. Bakım dosyası

Bu örnek Docker ve APT bulunan tek sunucu içindir. Zamanlayıcıya yalnız prova çağrısını bağlayın. Aynı anda başka bir bakım veya derleme çalıştırmayın.

```bash title="maintenance.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
readonly DRY_RUN="${DRY_RUN-1}"
readonly ALLOW_VOLUME_PRUNE="${ALLOW_VOLUME_PRUNE-0}"

die() { printf '[maintenance.sh] %s\n' "$1" >&2; exit 1; }
log() { printf '[maintenance.sh] %s\n' "$1"; }
run() {
  if [[ $DRY_RUN == 1 ]]; then
    log "[dry-run] $*"
  else
    "$@"
  fi
}

[[ $# == 0 && $DRY_RUN =~ ^[01]$ && $ALLOW_VOLUME_PRUNE == 0 ]] || die "invalid maintenance mode"
(( EUID == 0 )) || die "root required"
exec 9>/run/maintenance.lock
flock -n 9 || die "lock unavailable"
command -v docker >/dev/null
command -v apt-get >/dev/null
docker info >/dev/null
run docker builder prune --filter until=168h --force
log "docker volume prune skipped"
run apt-get clean

for flag in -P -Pi; do
  used=$(df "$flag" / | awk 'NR==2 {sub(/%$/, "", $5); print $5}')
  [[ $used =~ ^[0-9]+$ ]] || die "unreadable usage"
  log "df $flag / $used%"
  if (( used >= 85 )); then
    log "warning: threshold reached"
  fi
done
```

Eşik uyarısı tek başına çıkış kodunu değiştirmez. Hatalı kip, kilit çakışması, erişilemeyen Docker veya başarısız işlem sıfırdan farklı kod üretir. `/run` kilidi yalnız bu betiğin diğer örneklerini engeller.

## 4. Test ve karar

```bash title="Test makinesinde kurulum ve prova" frame="code"
set -Eeuo pipefail
bash -n maintenance.sh
shellcheck maintenance.sh
sudo install -o root -g root -m 0750 maintenance.sh /usr/local/bin/maintenance.sh
sudo ALLOW_VOLUME_PRUNE=0 DRY_RUN=1 /usr/local/bin/maintenance.sh
```

`sudo` atamaları reddederse durun. Deneme öncesi ve sonrasında aynı imajın kimliğini `docker image inspect -f '{{.Id}}' orders:2.4.1` ile karşılaştırın. Gerçek etiketinizi kullanın. Hacim listesini kaydedin ve geri yüklemeyi ayrı ortamda sınayın.

Yalnız onaylı bakım penceresinde, önbellek kaybı kabul ediliyorsa aynı çağrıda `DRY_RUN=0` kullanın. Alan açılmadıysa silme kapsamını genişletmeyin. Hatalı işin zamanlayıcısını durdurun, önceki sürüme dönün ve ilk ölçümleri yineleyin. Silinen önbellek için yeniden derleme veya paket indirme gerekebilir. Günlük saklama süresini [ayrı yönetin](../../runbooks/disk-full.md).
