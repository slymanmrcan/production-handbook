# Gizli değer içermeyen .env.example

`.env.example` uygulamanın hangi anahtarları okuduğunu belgeler. [Compose değişken çözümleme](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/) ile servis [`env_file`](https://docs.docker.com/reference/compose-file/services/#env_file) girdisi farklı iş yapar. İlki Compose dosyasını oluşturur, ikincisi konteyner ortamını besler. Aynı anahtar için servisteki `environment` önceliklidir.

```ini
ASPNETCORE_ENVIRONMENT=Production
ASPNETCORE_HTTP_PORTS=8080
DB_HOST=db
DB_PORT=5432
DB_NAME=app_production
DB_USER=app_user
DB_PASSWORD_FILE=/run/secrets/db_password
```

[Compose şablonunda](docker-compose.md) API `.env.production` kullanır. Uygulama dosya yolunu okuyup içeriğini açmalıdır. Bu anahtarı tanımlamak dosyayı kendiliğinden bağlamaz. Parola, token ve imzalama anahtarlarını `.env.example` içine koymayın.

## Yerel dosyayı koruyun

Depodaki `.gitignore` için aşağıdaki kesiti kullanın. Daha önce izlenmiş bir dosyayı bu kurallar geçmişten kaldırmaz. Bir sır yayımlandıysa [iptal ve rotasyon](../security/secrets.md) uygulayın.

```text
.env
.env.*
!.env.example
secrets/
data/
redis-data/
backups/
```

```bash title="Gerçek proje kökünde ilk hazırlık" frame="code"
set -Eeuo pipefail
test ! -e .env.production
install -m 600 .env.example .env.production
git check-ignore -v .env.production
git ls-files -- .env.production secrets/ data/ redis-data/ backups/
```

Son komut dosya listelememeli. Gereken dosya bağlarını yalnız kullanan servise verin.

## Dene ile yanlış yolu bulun

Sanal `app` servisi `.env.staging` dosyasını okur. Başlangıçta parola dosyasının yolu eksik. İlk `printenv` bu yüzden başarısız olur. Tüm ortamı veya sırrın kendisini ekrana basmayın.

```bash
docker compose exec -T app printenv DB_PASSWORD_FILE
echo $?
chmod 600 .env.staging
stat -c '%a' .env.staging
cp -n .env.staging env.before
nano .env.staging
```

```ini
DB_HOST=db
DB_PASSWORD_FILE=/run/secrets/db_password
```

Sanal parola dosyası `/etc/lab/db_password` yolundan salt okunur bağlanır. Gerçek ortamdaki karşılığı için dosyanın sahipliğini uygulama hesabıyla eşleştirin.

```bash
docker compose config --quiet
docker compose up -d --no-deps --wait app
docker compose exec -T app printenv DB_PASSWORD_FILE
docker compose exec -T app test -r /run/secrets/db_password
echo $?
```

Yol doğru olsa bile servis kullanıcısının dosyayı okuyabildiğini doğrulayın. Dene'deki imajda `printenv` ve `test` var. Kabuksuz imajlarda bu kontrolü uygulamanın kendi bağlantı testiyle yapın.

```bash
cp env.before .env.staging
chmod 600 .env.staging
docker compose config --quiet
docker compose up -d --no-deps --wait app
docker compose exec -T app printenv DB_PASSWORD_FILE
```

Deneme başlangıca döndüğünde yol yeniden eksik olmalı. Gerçekte çalışan son dosyayı geri yükleyin. Erişimi iptal edilmiş eski bir sırrı yeniden etkinleştirmeyin.
