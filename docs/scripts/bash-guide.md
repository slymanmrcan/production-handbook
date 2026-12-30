# Bash ile dosya işleyin ve hataları yönetin

Bir rapor dosyasındaki satırları sayarak başlayın. Sonra boşluklu yolları, döngüleri ve hata kodlarını aynı örnek üzerinde deneyin. Gerçek komutları yalnız size ait boş bir test dizininde çalıştırın.

## 1. İlk dosya {#temel-syntax}

**Dene** içinde `daily report.txt` üç satırlık örnek veridir. `nano` ile açılan betiğin tamamını aşağıdaki içerikle değiştirip kaydedin. Sanal terminal yalnız bu betiğin verilen biçimini tanır.

```bash
pwd
wc -l < "daily report.txt"
nano count.sh
```

```bash title="count.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
input="daily report.txt"
wc -l < "$input" > count.txt
```

```bash
bash -n count.sh
chmod 0700 count.sh
./count.sh
echo $?
cat count.txt
wc -l count.txt
```

`count.txt` içinde `3` yazarken `wc -l count.txt` bir satır sayar. [wc](https://www.gnu.org/software/coreutils/manual/html_node/wc-invocation.html) satır sonu karakterlerini sayar. Sonunda yeni satır bulunmayan bir metinde görünen satır sayısı farklı olabilir. `<` ile standart girdiden okuduğu için ilk komut dosya adını yazmaz.

İlk satır yorumlayıcıyı belirler. `bash -n` dosyayı ayrıştırır, girdileri açıp çalıştırmaz. `-e` belirli başarısızlıklarda durur, `-u` tanımsız değişkenleri yakalar, `-E` fonksiyonlarda ve alt kabuklarda `ERR` tuzağını devralır. `pipefail` açıkken boru hattı başarısız olan en sağdaki komutun durumunu döndürür. `if` koşulu gibi [istisnalarda](https://www.gnu.org/software/bash/manual/html_node/The-Set-Builtin.html) hatayı kendiniz ele alın.

## 2. Değişkenler ve metin {#degiskenler}

| Yazım | İşlev |
| --- | --- |
| `input="daily report.txt"` | Atamada `=` çevresinde boşluk bırakılmaz. |
| `"$input"` | Boşluk ve joker karakterleri içeren değer tek argüman kalır. |
| `'${input}'` | Tek tırnak içindekiler olduğu gibi korunur. |
| `${input%.txt}` | Sondaki `.txt` eşleşmesini kaldırır. |
| `${input// /_}` | Boşlukları alt çizgiyle değiştirir. |
| `${#input}` ve `${input:0:5}` | Uzunluğu ve ilk beş karakteri verir. |
| `${MODE:-check}` | Boş veya tanımsızsa varsayılan kullanır. |
| `${FILE:?dosya gerekli}` | Zorunlu değer eksikse hata üretir. |
| `name=$(hostname)` | Standart çıktıyı sondaki yeni satırlar olmadan yakalar. |

Yerel değerleri gereksiz yere `export` etmeyin. `printf '%s\n' "$input"` gibi sabit bir biçim kullanın. Kullanıcı girdisini biçim dizesi olarak vermeyin.

## 3. Koşullar ve döngüler {#kosullar-donguler}

Sözdizimi geçerli bir dosya, çalıştırma izni olmadığında yine başarısız olur. **Dene** içinde yalnız kendi betiğinizin iznini değiştirin.

```bash
chmod 0600 count.sh
bash -n count.sh
./count.sh
echo $?
```

Doğrudan çağrı `126` ile durur. `bash count.sh` dosyayı okuyan yorumlayıcıyı çalıştırır. İki çağrının izin gereksinimleri farklıdır.

```bash
chmod 0700 count.sh
test -x count.sh
./count.sh
cat count.txt
```

`[[ -f $input && -r $input ]]` normal dosya ve okuma erişimini sınar. `-s` boyutun sıfırdan büyük olduğunu, `-d` dizini, `-w` yazma iznini sınar. Metin için `==` ve `!=`, sayı için `-eq`, `-ne`, `-lt`, `-le`, `-gt` veya `-ge` kullanın. Aritmetikten önce girdiyi doğrulayın. Ön kontrol, gerçek okuma hatasını ele alma gereğini ortadan kaldırmaz.

## 4. Fonksiyonlar ve seçenekler {#fonksiyonlar}

Aşağıdaki bağımsız dosya Bash içindir. `read -r` ters eğik çizgileri korur. `IFS=` satırın baş ve son boşluklarını tutar. `|| [[ -n $line ]]` son satırda yeni satır karakteri bulunmayan girdiyi de işler.

```bash title="scan.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail

scan() {
  local file=$1 line count=0
  [[ -f $file && -r $file ]] || {
    printf 'Okunamayan dosya: %s\n' "$file" >&2
    return 1
  }
  while IFS= read -r line || [[ -n $line ]]; do
    case "$line" in
      ERROR\ *) count=$((count + 1)) ;;
    esac
  done < "$file"
  printf '%s\t%s\n' "$file" "$count"
}

main() {
  case ${1:-} in
    --help) printf 'Kullanım: scan.sh dosya ...\n'; return 0 ;;
    '') printf 'En az bir dosya gerekli\n' >&2; return 2 ;;
  esac
  local file
  local -a inputs=("$@")
  for file in "${inputs[@]}"; do
    scan "$file"
  done
}
main "$@"
```

`return` fonksiyonu bitirir, `exit` betiği sonlandırır. Sonuç metni için `printf`, başarı veya hata için durum kodu kullanın. `"$@"` ve `"${inputs[@]}"` her yolu ayrı argüman olarak korur.

## 5. Dosyalar ve yönlendirme {#dosya-islemleri}

Önce çalışan dosyayı yedekleyin. Örnekte `count.before` başlangıçta yoktur. `cp -n` mevcut bir yedeği yenilemez.

```bash
cp -n count.sh count.before
stat -c '%a %n' count.sh count.before
cat count.before
```

- `>` hedefi keser, `>>` ekler, `2>` hata akışını yönlendirir. `> log 2>&1` iki akışı aynı dosyaya yollar. Sıra önemlidir.
- `mkdir -p` ve `umask` davranışını [izin örneğinde](conventions.md) sınayın. Geçici çalışma dizinleri için `mktemp -d` kullanın.
- Dosya listesini `for file in *.log` ile dolaşıyorsanız eşleşme olmadığında desenin aynen kalabileceğini hesaba katın. Adında boşluk olan dosyaları `ls` çıktısını bölerek işlemeyin.

## 6. Günlükleri süzün {#log-analizi}

**Dene** içindeki `batch.log` uygulaması önem seviyesini satırın ilk alanına yazar. Tüm satırları ve yalnız hataları ayrı sayın.

```bash
cat batch.log
grep -n '^ERROR ' batch.log
grep -c '^ERROR ' batch.log
grep -c '^FATAL ' batch.log
echo $?
```

Son arama `0` yazıp `1` ile çıkar. [grep](https://www.gnu.org/software/grep/manual/grep.html#Exit-Status) eşleşme yokluğunu okuma hatasından ayırır. Kendi test dizininizde bu dosyayı şu şekilde üretip fonksiyonu karşılaştırın.

```bash title="Boş bir test dizininde scan.sh denemesi" frame="code"
set -Eeuo pipefail
bash -n scan.sh
shellcheck scan.sh
printf '%s\n' 'INFO start' 'ERROR timeout' 'INFO retry' 'ERROR unavailable' > batch.log
cp batch.log "daily report.txt"
bash scan.sh --help
bash scan.sh batch.log "daily report.txt"
awk '$1=="ERROR" {n++} END {print n+0}' batch.log
sed -n '2,4p' batch.log
```

Her dosyada iki hata sayılmalı. `sed` ikinci ile dördüncü satır arasını gösterir. Nginx erişim günlüğünde önce `log_format` tanımını okuyun. Sabit bir sütunu koşulsuz HTTP kodu saymayın. JSON kaydını yapılandırılmış ayrıştırıcıyla okuyun. Sistem günlükleri için birim ve zaman aralığını [komut referansından](../reference/commands/system.md) seçin.

## 7. Hata yönetimi {#hata-yonetimi}

Bir hatadan hemen sonra `echo $?` kullanın. Başka komut çalıştırmak durumu değiştirir. Yalnızca beklenen hatayı `if` içinde yakalayın. `|| true` ile bütün hataları yutmak eksik raporu başarılı gösterebilir. `ERR` tuzağına sır içerebilecek komut satırlarını yazmayın.

```bash
cp count.before count.sh
bash -n count.sh
./count.sh
cat count.txt
```

## 8. Güvenli çıktı şablonu {#production-sablon}

Tek yazarlı, özel çalışma dizininde önce geçici dosyayı doldurun. Aynı dosya sisteminde `mv -T` önceki raporu yalnız hazırlık tamamlandıktan sonra değiştirir. Değerli bir yedeğin üzerine yazmak için bu şablonu kullanmayın.

```bash title="summary.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
tmp=$(mktemp ./.summary.XXXXXXXX)
trap 'rm -f -- "$tmp"' EXIT
bash ./scan.sh batch.log > "$tmp"
test -s "$tmp"
mv -T -- "$tmp" summary.txt
```

Gerçek testte `bash -n summary.sh` ve `shellcheck summary.sh` çalıştırın. `bash summary.sh` sonrasında `cat summary.txt` ile sayımı doğrulayın. Ayrı testte girdi dosyasını geçici olarak taşıyın. İş başarısız olmalı ve önceki rapor aynı kalmalı. Girdiyi geri koyup tekrarlayın. `EXIT` tuzağı güç kaybında veya `SIGKILL` sonrasında çalışmaz.

Veritabanı işi için [kilitli yedekleme betiğine](library/backup.md), zamanlama için [systemd rehberine](execution.md) geçin.
