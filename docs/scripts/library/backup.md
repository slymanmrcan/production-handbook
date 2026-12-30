# PostgreSQL yedeği alın

**Güncelleme** — Betik artık aynı isimdeki dosyanın üzerine yazmaz. Geri yüklemeyle ortak kilit kullanır. Eski kopyaları kendiliğinden silmez.

Bu betik tek bir PostgreSQL veritabanının şema ve verisini sıkıştırılmış düz SQL olarak saklar. [pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) küme rollerini ve tablespace tanımlarını taşımaz. Bu örnek sahiplik ve erişim izinlerini de dışarıda bırakır. Rolleri, uzantıları ve yetki planını ayrıca kaydedin. MySQL için bu betiği kullanmayın.

## 1. Önce bir yedeği inceleyin

**Dene** oturumunda iki satırlık küçük SQL örneği hazır. Dosya adındaki zaman UTC'dir. Gerçek çalışmada işi ve kesim zamanını yedek envanterinden seçin.

```bash
date -u
sudo ls /var/backups/db
sudo stat -c '%U %a %n' /var/backups/db/db-2026-01-12_094800.sql.gz
sudo gzip -t /var/backups/db/db-2026-01-12_094800.sql.gz
echo $?
```

Bu örnekte dosya sahibi `root`, izin `600`. Son kod `0` ise sıkıştırma sağlam. İçeriğin doğru veritabanına ait olduğunu bağımsız kayıt ve geri yükleme testiyle belirleyin.

```bash
sudo sha256sum /var/backups/db/db-2026-01-12_094800.sql.gz
sudo sha256sum -c /root/db.sha256
```

Özeti yedek alındığı anda dosya adıyla birlikte ayrı, değişiklikleri izlenen bir yerde tutun. İkinci komut o kaydın güvenilir kopyasını okur. Eksik dosyada veya farkta son sağlam kopyayı koruyun.

## 2. Kaynağı hazırlayın

Aşağıdaki dosya Docker'a erişebilen root zamanlayıcısı içindir. Tek kaynak için ayrılmış yerel dizinin üst yollarını ve Docker bağlamını doğrulayın. Betikteki konteyner, rol ve veritabanı adlarını kendi kaynağınızla eşleştirin. Konteynerdeki `pg_dump` sürümünü sunucuya göre seçin. `backup_reader` gerekli tabloları ve dizileri okuyabilmeli. Satır güvenliği ve özel nesnelerin kapsamını ayrıca sınayın.

Parolayı argümana yazmayın. Konteynerde yerel kimlik doğrulaması veya istemci kullanıcısının okuyabildiği `0600` izinli [libpq parola dosyası](https://www.postgresql.org/docs/17/libpq-pgpass.html) hazırlayın. `-w` parola istenmesi durumunda kullanıcı girdisi beklemeden hata döndürür.

```bash title="backup-db.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
readonly dir=/var/backups/db
readonly container=orders-db database=orders role=backup_reader

die() { printf '[backup-db] %s\n' "$1" >&2; exit 1; }

[[ $# == 0 ]] || die "Argüman beklenmiyor"
[[ -d $dir && ! -L $dir && $(stat -c '%u:%a' "$dir") == 0:700 ]] ||
  die "Root sahipliğinde özel dizin gerekli"
exec 9>"$dir/.db.lock"
flock -n 9 || die "Kilit alınamadı"
stamp=$(date -u +%F_%H%M%S)
file="$dir/db-$stamp.sql.gz"
tmp=$(mktemp "$dir/.dump.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT

docker exec "$container" pg_dump -w -h /var/run/postgresql -U "$role" \
  --format=plain --no-owner --no-privileges -d "$database" | gzip -c > "$tmp"
gzip -t "$tmp"
ln -T -- "$tmp" "$file"
sha256sum "$file"
```

`pipefail` sayesinde `pg_dump` hata verirse gzip geçerli bir akış üretse bile dosya yayımlanmaz. [flock](https://manpages.ubuntu.com/manpages/noble/en/man1/flock.1.html) aynı makinede aynı kilidi kullanan işleri sıraya girmeden durdurur. Dizin yerel olmalı ve sabit bağlantıyı desteklemeli. `ln -T` dolu adda başarısız olur. `EXIT` geçici adı kaldırır. Zorla sonlandırma sonrası kalıntıları inceleyin. Özet alınamadıysa dosya oluşmuş olsa bile işi başarısız kaydedin.

## 3. Kurun ve sınayın

Yalnız test sunucusunda, yeni ve boş dizinle başlayın. Eski bir dizinin izinlerini veya kurulu betiği incelemeden değiştirmeyin. Herhangi bir hata sonraki adımı durdurmalı.

```bash title="Test sunucusunda ilk kurulum" frame="code"
set -Eeuo pipefail
bash -n backup-db.sh
shellcheck backup-db.sh
sudo install -d -o root -g root -m 0700 /var/backups/db
sudo install -o root -g root -m 0750 backup-db.sh /usr/local/bin/backup-db.sh
sudo /usr/local/bin/backup-db.sh
```

- Gerçek dosyaya ilk bölümdeki kontrolleri uygulayın. Başarısız bağlantı, dolu disk ve çakışan işte yeni bir nihai dosya oluşmamalı. Önceki dosyanın özeti değişmemeli.
- [Uzak kopyayı](../../how-to/backups.md) alın. [Boş hedefte geri yükleyin](restore.md). Bilinen kayıt ve uygulama okuması geçmeden kopyayı kurtarılabilir saymayın.
- Saklama politikasında uzak doğrulamayı, yasal süreleri ve son sağlam kopyayı hesaba katın. `sudo find /var/backups/db -maxdepth 1 -type f -name 'db-*.sql.gz' -mtime +7 -print` yalnız adayları listeler. Yaşı ve boş alanı izleyin.
- [Zamanlayıcı](../execution.md) hata verirse yeni tetiklemeleri durdurun. Önceki onaylı betiği geri alın, elle deneyin ve yedek yaşını yeniden ölçün.
