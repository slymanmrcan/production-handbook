# Dosya ve dizin komutları

**Dene** içinde `~/logs/batch.log` dört satırlık bir test günlüğüdür. Gerçek sunucuda yalnız yetkili olduğunuz dizini inceleyin. Günlükleri paylaşmadan önce kişisel verileri ve kimlik bilgilerini ayıklayın.

## Yolu ve izinleri doğrulayın

```bash
pwd
ls -lah logs
find logs -maxdepth 1 -type f -name '*.log' -print
stat -c '%U:%G %a %n' logs/batch.log
namei -l /home/ops/logs/batch.log
```

`-maxdepth 1` alt dizinlere inmeyi önler. Kabuk genişletmesin diye deseni tırnak içine alın. `namei` ile üst dizinlerde geçiş iznine de bakın.

| Gerçek sistemde arama | Amaç |
| --- | --- |
| `find /var/log -xdev -type f -size +100M` | Aynı dosya sistemindeki 100 MiB'tan büyük dosyalar |
| `find /etc -xdev -type f -mtime -1` | Yaklaşık son 24 saatte içeriği değişen dosyalar |
| `file -- rapor.bin` | İçerik türü hakkında ilk tahmin |
| `grep -rIn -e ERROR -e PANIC logs` | Alt dizinlerde ikili dosyaları atlayarak satır numarasıyla arama. `ripgrep` kuruluysa `rg -n -e ERROR -e PANIC logs` da kullanılabilir. |
| `tail -F logs/batch.log` | Günlük döndürüldüğünde dosya adını yeniden açarak izleme. Bitirmek için Ctrl+C kullanın. |

## Satırları inceleyin

```bash
head -n 2 logs/batch.log
sed -n '2,3p' logs/batch.log
tail -n 1 logs/batch.log
wc -l logs/batch.log
grep -n ERROR logs/batch.log
```

`wc -l` satır sonlarını sayar. Son satır yeni satır karakteriyle bitmiyorsa sayı farklı olabilir. [grep](https://man7.org/linux/man-pages/man1/grep.1.html) için 0 eşleşme bulunduğunu, 1 bulunmadığını, 2 okuma veya kullanım hatasını gösterir.

```bash
grep -n PANIC logs/batch.log
echo $?
grep -n ERROR logs/missing.log
echo $?
```

## Yalnız gerekli kayıtları ayırın

Sanal dizinde `errors.txt` başlangıçta yoktur. `>` mevcut dosyayı kısaltır. Gerçekte yeni bir hedef kullanın. `umask` daha önce oluşturulan dosyanın izinlerini değiştirmez.

```bash
umask
umask 077
grep -n ERROR logs/batch.log > errors.txt
stat -c '%a %n' errors.txt
wc -l errors.txt
cat errors.txt
```

Dosya `600` olmalı. İkinci ve dördüncü satırlar görünmeli. Bir kullanıcıya erişim vermeden önce dosya ve üst dizin izinlerini birlikte değerlendirin.

```bash
sudo -u app test -r /home/ops/errors.txt
echo $?
test -r errors.txt
echo $?
```

`app` hesabının erişimi reddedilirken `ops` okuyabilmeli. Şimdi yalnız çıkardığınız kayıtları salt okunur yapın. Yeniden yönlendirme başarısız olduğunda mevcut içeriğin korunduğunu kontrol edin.

```bash
chmod 400 errors.txt
stat -c '%U:%G %a %n' errors.txt
grep -n ERROR logs/batch.log > errors.txt
echo $?
cat errors.txt
chmod 600 errors.txt
test -w errors.txt
echo $?
```

Sanal oturumda `ops` ilk yazma denemesinde izin hatası alır. İzni geri verdiğinizde `test -w` sıfır döner. Gerçekte `chown` sahibi, `chgrp` grubu, `chmod` izinleri değiştirir. [Dosya izinleri rehberindeki](../../how-to/file-permissions.md) gibi önce tek dosyada deneyin. Yetkili bir kopya gerekiyorsa ayrı dizin, doğru sahip ve en dar izinlerle `install` kullanın.

## Arşivi ayrı dizine açın

Bu alıştırma yalnız başlangıç günlüğünün [GNU tar](https://www.gnu.org/software/tar/manual/html_node/Keep-Old-Files.html) ile hazırlanmış örnek arşivini tanır. Kaynak değişirse hazır bir özet veya başarılı geri yükleme sonucu üretilmez. Üretimde güvenilir bir kaynaktan alınan doğrulama değerini de kontrol edin.

```bash
sha256sum logs/batch.log
tar -czf logs.tar.gz logs/batch.log
tar -tzf logs.tar.gz
```

Listede yalnız göreli `logs/batch.log` yolu bulunmalı. Kaynağı belirsiz bir arşivi üretim dizinine açmayın. Listeleme tek başına güvenlik sağlamaz.

```bash
install -d -m 700 restore
tar -xzf logs.tar.gz -C restore --keep-old-files
sha256sum restore/logs/batch.log
stat -c '%a %n' restore/logs/batch.log
```

İki özet aynı olmalı. `--keep-old-files` var olan dosyanın üzerine yazmayı reddeder. Yalnız Dene'de aynı komutu tekrarlayın.

```bash
tar -xzf logs.tar.gz -C restore --keep-old-files
echo $?
sha256sum restore/logs/batch.log
umask 022
```

İkinci açma işleminde 2 beklenir. Dosya değişmemeli. Son satır sanal oturumun ilk maskesini geri getirir. Gerçekte kendi başlangıç değerinizi kullanın. Geri yükleme başarısızsa asıl veriyi koruyup [kurtarma provasını](../../how-to/disaster-recovery-drill.md) izleyin.
