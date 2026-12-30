# Dağıtımı geri alma

Ödeme API'sinin yeni sürümü sağlıksız. Otomatik dağıtımı duraklatın. Etkilenen düğümü trafikten çıkarın. Devam eden işlemleri ve kuyruktaki işleri kaydedin. Yeni sürümle yapılmış yazmaların eski sürümde okunabildiğini doğrulayın.

## Çalışan sürümü tanımlayın

**Dene** içinde `payments-api` konteynerinin sağlık denetimi var. Operatör Docker erişimine sahip. Sürüm envanteri ve doğrulanmış önceki imaj yerelde hazır.

```bash
date -u
hostname
systemctl is-active docker
docker inspect -f '{{.Config.Image}} {{.State.Health.Status}}' payments-api
curl -fsS http://127.0.0.1:4300/readyz
echo $?
```

Örnekte `v2.8.1` sağlıksız ve 503 yanıtı `curl -f` nedeniyle 22 döner. Gerçek dağıtımda imaj etiketine ek olarak [onaylı özeti](../reference/commands/docker.md), ayar sürümünü ve son başarılı kullanıcı işlemini kontrol edin.

## Şema ve hedef kontrolü

```bash
cat .last-good-release schema.txt
IMAGE_TAG=v2.8.0 docker compose config --images
```

Eğitimde şema değişikliği yok. Compose projesindeki API imajı `IMAGE_TAG` değişkenini kullanıyor. İkinci satır yalnız seçilen imajları gösterir. Başka servis değişecekse durun.

| Dağıtım şekli | Güvenli dönüş koşulu |
| --- | --- |
| Compose | Onaylı imaj ve ona ait yapılandırma birlikte hazır. Hedef servis ve ağ doğrulandı. |
| Sürüm dizini | Önceki dizin ve bağlı ortak dosyalar doğrulandı. Dağıtım aracının atomik geçişi sınandı. |
| Git veya paket | Önceki imzalı sürümün üretilmiş paketi ve bağımlılıkları hazır. Yerel değişiklikler korundu. |

Silinen sütun, değişen veri biçimi veya taşınmış iş varsa otomatik ters migration çalıştırmayın. Uygulama ve veri sahipleriyle uyumlu ileri düzeltme veya özellik kapatma kararı alın. Geri yükleme ayrı bir [veri kurtarma işlemidir](backup-restore-fail.md).

## Yalnız API'yi geri alın

```bash
IMAGE_TAG=v2.8.0 docker compose up -d --no-deps --wait api
```

[Compose up](https://docs.docker.com/reference/cli/docker/compose/up/) değişen API konteynerini yeniden oluşturur. `--no-deps` bağlı servisleri başlatmaz. `--wait` tanımlı sağlık denetimini bekler. Ortam değişkeni yalnız o çağrıya aittir. Gerçekte hedef sürümü dağıtım kaynağında da sabitleyin.

## Sonucu doğrulayın

```bash
docker inspect -f '{{.Config.Image}} {{.State.Health.Status}}' payments-api
curl -fsS http://127.0.0.1:4300/readyz
```

Sürüm `v2.8.0` olmalı, sağlık ve hazırlık düzelmeli. Dışarıdan yetkili bir test işlemiyle doğrulayın. İşlem kimliği ve sağlayıcı referansını uzlaştırın. Belirsiz ödemeyi yeni bir anahtarla tekrarlamayın.

Çift tahsilat uyarısı, veri uyumsuzluğu veya artan gecikme varsa trafiği kapalı tutup [olay sorumlusuna](incident-response.md) bildirin. İki sürüm arasında gidip gelmeyin. Sürüm özetlerini, şema kararını ve izleme aralığını kaydedin.
