# Betiğe ve girdilerine güvenmeden önce

Bir betiği çalıştırmadan önce kaynağı, yazabildiği dizinleri, hangi hesapla çalıştığını ve hata halinde hangi dosyaların kalacağını belirleyin.

## 1. Sırların içeriğini açmadan izinleri inceleyin

**Dene** içinde `/run/secrets/db_password` yalnız eğitim amaçlı bir dosyadır. Uygulama `app` hesabıyla çalışır. Gerçek parola veya anahtar girmeyin.

```bash
sudo stat -c '%U %G %a %n' /run/secrets/db_password
sudo -u app test -r /run/secrets/db_password
echo $?
test -r /run/secrets/db_password
echo $?
```

Örnekte sahibi `app`, izin `600`. Uygulama okuyabilir, `ops` hesabı doğrudan okuyamaz. `test -r` erişimi kontrol eder. Parolanın doğru olduğunu uygulamanın güvenli bağlantı testiyle doğrulayın.

[Dosya tabanlı sırları](../security/secrets.md) imaj, Git, günlük ve genel yedek kapsamının dışında tutun. `.env` dosyasını kabukta çalıştırmayın. `source` komutları da yürütür. `set -x`, tüm ortamı yazdırma ve parola argümanları hassas bilgiyi açığa çıkarabilir.

## 2. Kaynağın değiştiğini yakalayın

Yayıncıdan gelen dosyayı yalnız yetkili hesabın yazabildiği ayrı bir dizine indirin. Çalıştırmadan önce imzayı güvenilir anahtarla veya özeti bağımsız doğrulanmış bir kayıttan denetleyin. Dosyanın yanında aynı kaynaktan alınan yeni bir özet tek başına kaynağı doğrulamaz.

**Dene** içinde `release.txt` zararsız bir metin, `SHA256SUMS` ise bağımsız kayıt örneğidir.

```bash
cat SHA256SUMS
sha256sum -c SHA256SUMS
cp -n release.txt release.before
```

Yalnız bu örneğin içeriğini değiştirin.

```bash
echo changed > release.txt
sha256sum -c SHA256SUMS
echo $?
```

`FAILED` ve sıfırdan farklı kod işlemeyi durdurmalıdır. [Özet denetimini](https://www.gnu.org/software/coreutils/manual/html_node/cksum-invocation.html) geçirmek için manifesti yeniden yazmayın. Gerçekte şüpheli kopyayı inceleme için koruyun. Burada bilinen kopyaya dönün.

```bash
cp release.before release.txt
sha256sum -c SHA256SUMS
echo $?
```

`OK` yalnız kayıttaki baytlarla eşleşmeyi gösterir. Betiğin tamamını ve dışarıdan çağırdığı dosyaları inceleyin. `bash -n` ve `shellcheck` sonrasında yalıtılmış ortamda yetkisiz hesapla deneyin.

## 3. Yetki ve dosya sınırları

| Risk | Kontrol | Hata halinde |
| --- | --- | --- |
| Yönetici olarak değiştirilebilir dosya çalıştırmak | `namei -l /usr/local/bin/backup-db.sh` ile tüm yolu inceleyin. | Üst dizin veya betik yetkisiz hesaba açıksa durun. |
| İstenmeyen hedefe yazmak | İzin verilen dizini sabitleyin, dosya adını doğrulayın ve yolları tırnaklayın. | Boş değer, beklenmeyen yol veya sembolik bağlantıda reddedin. |
| Geçici çıktı sızıntısı | `umask 077`, [mktemp](https://www.gnu.org/software/coreutils/manual/html_node/mktemp-invocation.html) ve yalnız o dosyayı kaldıran `EXIT` tuzağı kullanın. | Önceki sağlam kopyayı koruyun. Kesinti sonrası kalıntıları inceleyin. |
| İkinci çalışmada değişen yapılandırma | Yönetilen bir ek dosya ve önceki sürümün kopyasını kullanın. | Farkı inceleyin. SSH için `sudo sshd -t`, Nginx için `sudo nginx -t` başarısızsa etkinleştirmeyin. |

Silme ve sahiplik işlemlerini genel dizin ağaçlarına uygulamayın. Tırnaklama tek başına yolun doğru olduğunu kanıtlamaz. Docker erişimi de yönetici yetkisi sağlayabilir. [Kısıtlı dağıtım hesabı](../how-to/cicd-deploy.md) ile insan yöneticiyi ayırın. Sızıntı şüphesinde çalışmayı durdurun, erişimi iptal edin ve [olay müdahalesini](../runbooks/suspected-compromise.md) başlatın.
