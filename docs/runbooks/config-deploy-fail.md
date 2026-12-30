# Yapılandırma dağıtımı başarısız

Staging ortamındaki API doğrulamadan geçemedi. Son çalışan üretim sürümünü koruyun. Ayar hatasını giderene kadar terfiyi durdurun. Kimlik bilgilerini olay kanalına, komut geçmişine veya Git'e yazmayın.

## Eksik anahtarı bulun

```bash
hostname
systemctl is-active docker
tail -n 1 validation.log
cut -d= -f1 .env.example
stat -c '%U:%G %a %n' .env.staging
```

Dene'deki `validation.log` ilk dağıtımın kaydıdır. Model `DB_PASSWORD_FILE` yolunu zorunlu tutuyor. [Compose config](https://docs.docker.com/reference/cli/docker/compose/config/) yalnız Compose modelini doğrular. Uygulamanın ihtiyaç duyduğu anahtarları kendi doğrulayıcısında veya zorunlu değişken ifadelerinde ayrıca tanımlayın.

```bash
docker compose --env-file .env.staging config --quiet
curl -fsS http://127.0.0.1:4300/readyz
echo $?
```

Eksik anahtarla model reddedilir. Bu provada henüz çalışan staging API olmadığı için bağlantı hatası beklenir.

## Yalnız dosya yolunu düzeltin

**Yalnız sanal staging ortamında** parola dosyası konteynere bağlanmış ve uygulama hesabına okuma yetkisi verilmiş. Kesitte sır değeri bulunmuyor. Gerçekte dosyanın sahibini ve erişimini içerik yazdırmadan doğrulayın.

```bash
umask 077
cp -n .env.staging .env.before
nano .env.staging
```

```text
DB_HOST=orders-db
DB_PASSWORD_FILE=/run/secrets/orders
```

```bash
chmod 600 .env.staging
stat -c '%a %n' .env.staging
docker compose --env-file .env.staging config --quiet
echo $?
```

Başarıda doğrulama sessizdir. Dene yalnız örnekteki iki satırı ve dosya iznini kabul eder. `--env-file` değişkenlerin Compose modeline aktarılmasını sağlar. Uygulamanın ortamına geçmeleri için servis tanımındaki karşılıklarını ve `secrets` bağını denetleyin.

## Uygulayın ve kontrol edin

```bash
docker compose --env-file .env.staging up -d --no-deps --wait api
curl -fsS http://127.0.0.1:4300/readyz
umask 022
```

Örnekte `ready` beklenir. Son komut sanal oturumun ilk maskesini geri getirir. Gerçekte uygulama hesabıyla salt okunur bir işlem ve olaydan sonraki hata oranını kontrol edin. Sadece `restart` değişen ortamı yüklemez.

Yeni model geçersizse dağıtımı durdurun. Başladıktan sonra hata veriyorsa düğümü trafikten çıkarın ve [son çalışan imaj ile ayar çiftini](deploy-rollback.md) geri yükleyin. `.env.before` eksik ilk kayıttır. Bu dosyayı çalışan sürüm sanmayın. Olay kaydına anahtar adlarını ve sürüm kimliklerini ekleyin.
