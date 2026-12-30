# PostgreSQL yedeğini boş hedefte sınayın

**Güncelleme** — Eski `--force` çağrısını kaldırın. Betik oturum sonlandırmaz, veritabanı silmez. Yalnız yalıtılmış `staging-db` içinde yeni bir `drill_db` oluşturur. Ad kullanımdaysa durur.

:::caution[İşleme başlamadan]
Yalnız kaynağı ve içeriği güvenilir, [yedekleme betiğinin](backup.md) ürettiği düz SQL arşivini kullanın. SQL ve `psql` komutları kod çalıştırabilir. Üretim erişimi, kimlik bilgileri ve dış bildirimleri bulunmayan geçici bir küme ayırın. Docker bağlamını, konteyner kimliğini ve bağlı diskleri ikinci bir operatörle doğrulayın. Tek başına konteyner adı yalıtım sağlamaz.
:::

## 1. Kopyayı ve hedefi tanıyın

**Dene** içinde iki kayıtlık örnekle çalışın. Burada boş veritabanı önceden oluşturulmuştur. Gerçek betik yeni hedefi kendisi açar.

```bash
sudo sha256sum -c /root/db.sha256
sudo gzip -t /var/backups/db/db-2026-01-12_094800.sql.gz
echo $?
```

Yedekten bağımsız doğrulanmış manifestte doğru dosya için `OK`, sıkıştırma denetiminden sonra `0` arayın. Son kod yalnız son komutundur. Birinde hata varsa ilerlemeyin.

```bash
docker exec staging-db pg_isready -q -U drill -d drill_db
docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT current_database(), current_user, count(*) FROM pg_tables WHERE schemaname = $$public$$;'
```

Örnekte `drill_db|drill|0` görülür. Bu sorgu yalnız `public` tablolarını sayar. Çalışan bir sunucunun veya boş bir şemanın doğru hedef olduğunu varsaymayın.

## 2. Küçük örneği yükleyin

Yalnız **Dene** içinde, iki satırlık doğrulanmış örneği gönderin. `sudo` sadece soldaki komutu kapsar. Sanal kullanıcı Docker erişimine sahiptir.

```bash
sudo gzip -dc /var/backups/db/db-2026-01-12_094800.sql.gz | docker exec -i staging-db psql -X -q -v ON_ERROR_STOP=1 -1 -f - -U drill -d drill_db
echo $?
docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT count(*) FROM orders;'
```

İlk denemede çıkış kodu `0`, satır sayısı `2` olmalı. Üretimde bu boru hattını doğrudan kullanmayın. Akış kesilirse SQL'in geçerli bir bölümü uygulanabilir. Aşağıdaki betik önce özel bir dosyaya açar. Açılmış SQL ve hedef verisi için ayrı ayrı boş alan ayırın.

## 3. Yeni kümede gerçek prova

Test kümesinde `drill_admin` için `CREATEDB` ve nesne sahibi `drill` rolüne geçiş yetkisi gerekir. İçe aktarımı yapan `drill` süper kullanıcı olmamalı. İki rolün de konteyner içinde kullanıcıdan parola istemeden güvenli yerel bağlantı kurabildiğini sınayın. Gerekli uzantıları ve rollerle ilgili önkoşulları hazırlayın. [createdb](https://www.postgresql.org/docs/17/app-createdb.html) hedefi `template0` üzerinden açar.

```bash title="restore-db.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
readonly dir=/var/backups/db
readonly container=staging-db database=drill_db role=drill

die() { printf '[restore-db] %s\n' "$1" >&2; exit 1; }

[[ $# == 2 && $1 =~ ^db-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}\.sql\.gz$ &&
   $2 =~ ^[0-9a-f]{64}$ ]] || die "Kullanım: restore-db.sh dosya_adı güvenilir_sha256"
[[ -d $dir && ! -L $dir && $(stat -c '%u:%a' "$dir") == 0:700 ]] ||
  die "Root sahipliğinde özel dizin gerekli"
exec 9>"$dir/.db.lock"
flock -n 9 || die "Kilit alınamadı"
file="$dir/$1"
[[ -f $file && ! -L $file && $(stat -c '%u:%a' "$file") == 0:600 ]] ||
  die "Yedek dosyasını ve izinleri denetleyin"
printf '%s  %s\n' "$2" "$file" | sha256sum -c -
sql=$(mktemp "$dir/.restore.XXXXXXXX")
trap 'rm -f -- "$sql"' EXIT
gzip -dc -- "$file" > "$sql"
[[ -s $sql ]] || die "SQL dosyası boş"

docker exec "$container" createdb -w -h /var/run/postgresql -U drill_admin \
  -T template0 -O "$role" "$database"
docker exec -i "$container" psql -w -h /var/run/postgresql -U "$role" -d "$database" \
  -X -q -v ON_ERROR_STOP=1 -1 -f - < "$sql"
```

[psql](https://www.postgresql.org/docs/17/app-psql.html) başlangıç dosyalarını atlar, ilk SQL hatasında durur ve girdiyi tek işlemde uygular. Kendi işlem sınırlarını yöneten, bağlantı değiştiren veya tek işlemde çalışamayan dökümler bu yönteme uygun değildir. Veritabanı oluşturma ayrı bir adımdır. Yükleme başarısız olursa hedef inceleme için kalır.

## 4. Sonucu kabul edin veya durun

Arşivi ayrı test sunucusunda `root:root` sahipliğinde `0700` izinli `/var/backups/db` dizinine `0600` ile koyun. `FILE_NAME` için yalnız dosya adını, `EXPECTED_SHA256` için bağımsız kayıttaki küçük harfli özeti atayın. Kurtarma anında dosyadan yeni bir güven kaydı üretmeyin.

```bash title="Yalnız yalıtılmış test sunucusunda" frame="code"
set -Eeuo pipefail
bash -n restore-db.sh
shellcheck restore-db.sh
sudo install -o root -g root -m 0750 restore-db.sh /usr/local/bin/restore-db.sh
sudo /usr/local/bin/restore-db.sh "${FILE_NAME:?}" "${EXPECTED_SHA256:?}"
sudo docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT count(*) FROM public.orders;'
```

`orders` yerine kaynağınızdaki bilinen tabloyu seçin. Satır sayısını, son işlemi, örnek siparişin tutarını ve durumunu yedek anındaki kayıtla karşılaştırın. Uygulamadan okuma yapın ve [kurtarma süresini ölçün](../../how-to/disaster-recovery-drill.md). Yalnız SQL'in tamamlanması geçiş onayı vermez.

Özet farkında, mevcut hedefte veya SQL hatasında işlem başarısız olmalı. Üretimi yönlendirmeyin. Kanıtı koruyup test erişimini kapatın. [Arıza rehberine](../../runbooks/backup-restore-fail.md) göre yeni ve boş bir ortamda tekrarlayın.
