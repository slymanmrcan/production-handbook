# Tekrar çalıştırılabilen Bash betikleri yazın

Aynı girdilerle ikinci çalışmada neyin değişeceğini tanımlayın. Bir durum dosyası tek satır kalmalı. Yedek işi ise her başarıda yeni bir dosya üretirken eski kopyayı korumalı.

## 1. İzinleri ve tekrar davranışını sınayın

**Dene** içinde `ops` ev dizininde başlayın. Editördeki içeriği aşağıdaki dosyanın tamamıyla değiştirin ve kaydedin.

```bash
pwd
umask
nano workspace.sh
```

```bash title="workspace.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
mkdir -p reports
printf "%s\n" ready > reports/status
```

```bash
bash -n workspace.sh
chmod 0700 workspace.sh
./workspace.sh
stat -c '%a %n' reports reports/status
cat reports/status
```

İlk oluşturmada, varsayılan ACL bulunmayan dizinde `700` ve `600` beklenir. `mkdir -p` mevcut dizini korur. Üst dizine güvenilmiyorsa bu örneği kullanmayın.

```bash
./workspace.sh
wc -l reports/status
umask
```

Satır sayısı `1` olmalı. Betiğin alt süreçte ayarladığı maske giriş kabuğunu değiştirmez. `source workspace.sh` kullanmak bu sınırı kaldırır.

## 2. İzin hatasını görün ve düzeltin

Yalnız **Dene** içinde oluşturduğunuz durum dosyasını yazmaya kapatın. `ops` bu dosyayı güncelleyemez.

```bash
chmod 0400 reports/status
./workspace.sh
echo $?
cat reports/status
```

Hata koduna rağmen eski `ready` satırı durur. Önceki çalışmanın çıktısını güncel başarı saymayın.

```bash
chmod 0600 reports/status
./workspace.sh
echo $?
wc -l reports/status
```

## 3. Yazım ve hata kuralları

| Karar | Uygulama |
| --- | --- |
| Kabuk | `#!/usr/bin/env bash` ve `set -Eeuo pipefail` kullanın. [Bash seçeneklerinin](https://www.gnu.org/software/bash/manual/html_node/The-Set-Builtin.html) istisnalarını inceleyin. |
| Değişken | Dış girdiyi doğrulayın. Sabiti `readonly`, fonksiyon içini `local` ile sınırlayın. `local result` ve `result=$(komut)` satırlarını ayırın. |
| Argüman | Yolları ve `"$@"` ifadesini tırnaklayın. Birden çok argümanı dizide tutun. `eval` veya `ls` çıktısını ayrıştıran döngüler kullanmayın. |
| Hata | Beklenen olumsuz durumları `if` ile ayırın. `grep` için `1` eşleşme yok, `2` hata anlamına gelir. |
| Günlük | Sonucu standart çıktıya, uyarı ve hatayı `>&2` ile hata akışına gönderin. Zamanı, işi ve başarısız adımı kaydedin. Sırları yazmayın. |
| Temizlik | Yalnız işin kendi geçici dosyasını `EXIT` ile kaldırın. Eşzamanlı yazarlarda kilit ve çakışma politikası tanımlayın. |

Karmaşık işlerde `main "$@"` ile akışı belirginleştirin. [Fonksiyon ve seçenek örneğini](bash-guide.md#fonksiyonlar) inceleyin. Geçersiz girdi ve izin hatasında işlemin devam etmediğini sınayın.

## 4. Teslim

Gerçek Linux dizininde `bash -n workspace.sh` ile ayrıştırmayı ve `shellcheck workspace.sh` ile kullanım hatalarını kontrol edin. Yalnız boş test dizininde iki kez çalıştırıp izin ve satır sayısı denetimlerini yineleyin. Eski dosyaların izinlerini otomatik düzeltmeyin. Sahipliği ve kullanımı doğruladıktan sonra [güvenlik rehberini](safety.md) izleyin.
