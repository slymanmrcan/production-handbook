# Bash betiklerini seçin ve sınayın

Bir işi otomatikleştirmeden önce başarının nasıl ölçüleceğini, hangi durumda durulacağını ve önceki sürüme nasıl dönüleceğini belirleyin. Bu sayfalardaki başlıklı dosyalar kaynak koddur. Markdown dosyasının tamamını Bash'e vermeyin.

| İhtiyaç | Betik | Teslimden önce aranan kanıt |
| --- | --- | --- |
| Yeni sunucu | [İlk kurulum](library/bootstrap.md) | İkinci anahtarlı oturum ve sudo |
| Disk bakımı | [Bakım](library/maintenance.md) | Prova planı, korunan hacimler ve geri dönüş imajı |
| PostgreSQL | [Yedek](library/backup.md) | Tamamlanmış dosya, ayrı özet ve uzak kopya |
| Kurtarma | [Geri yükleme](library/restore.md) | Yeni hedefte kayıt ve uygulama testi |
| Güvenlik | [Denetim](library/audit.md) | Yetkiler ve dinleyiciler için gözden geçirilmiş rapor |
| Günlük izleme | [Sağlık](library/health-check.md) | Kaynak, servis ve uçtan uca istek sonuçları |

## 1. Deneme dosyasını hazırlayın

**Dene** içinde `ops` kullanıcısının ev dizininde çalışın. `nano` ile dosyayı açın. İçeriği aşağıdaki dosyanın tamamıyla değiştirin ve kaydedin. Her sayfanın kendi sanal dosyaları vardır.

```bash
pwd
umask 077
nano report.sh
```

```bash title="report.sh" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
hostname > report.txt
df -h / >> report.txt
```

## 2. Yazılan dosyayı doğrulayın

Dene yalnız bu küçük örneği tanır. İzinleri ve içeriği kontrol eder. Gerçek makinede [Bash](https://www.gnu.org/software/bash/manual/) sözdizimini `bash -n`, olası kullanım hatalarını [ShellCheck](https://www.shellcheck.net/) ile ayrıca sınayın. Tarayıcı genel bir Bash yorumlayıcısı çalıştırmaz.

```bash
bash -n report.sh
chmod 0700 report.sh
./report.sh
echo $?
cat report.txt
stat -c '%U %a %n' report.sh report.txt
```

İlk satırı `hostname` ile, diğer satırları kök diskin `df -h /` ölçümüyle karşılaştırın. Rapor başlangıçta yoksa `077` maskesiyle `600` oluşur. Önceden var olan dosyanın izinleri yazma sırasında daralmaz.

```bash
hostname
df -h /
./report.sh
wc -l report.txt
```

Örnekte üç satır kalmalı. `>` ilk yazmada önceki içeriği keser, `>>` aynı rapora ekler. İkinci komut başarısız olursa rapor eksik kalabilir. Yedek gibi değerli çıktılarda [geçici dosya ve güvenli yayımlama](library/backup.md) kullanın.

## 3. Gerçek sunucuya geçiş

1. [Bash rehberinde](bash-guide.md) girdi, alıntılama ve hata akışını inceleyin. [Yazım standardına](conventions.md) göre beklenen çıkış kodlarını kaydedin.
2. [Güvenlik kontrolünde](safety.md) yetki, kaynak ve sırların nerede tutulduğunu değerlendirin. Kodu baştan sona inceleyin. `bash -n report.sh` ve `shellcheck report.sh` çalıştırın.
3. Ayrı test ortamında doğru ve eksik girdiyi, ikinci çalışmayı ve yetki hatasını deneyin. Yalnız gerekli hesabın yazabildiği bir çalışma dizini seçin.
4. Önceki onaylı dosyayı saklayın. Gerçek betiği kendi sayfasındaki izinlerle kurun. [Çalıştırma rehberinde](execution.md) zaman aşımı, günlük ve zamanlayıcıyı doğrulayın. [GitHub Actions](automation.md) kullanıyorsanız dağıtım yetkisini ayrı tutun.

Beklenmeyen sonuçta yeni tetiklemeleri durdurun, kanıtları koruyun ve önceki onaylı dosya ile birim ayarlarını geri alın. Aynı verilerle tekrar doğrulamadan zamanlayıcıyı açmayın.
