# Yedek geri yükleme başarısız

Başarısız geri yüklemeyi durdurun ve hedefi doğrulayın. Üretime veri aktarmayın. İlk denemenin arşivini, hata kaydını ve kısmi tablolarını inceleme için koruyun. Yeni denemeyi boş, yalıtılmış bir hedefte yapın. Kaynağı doğrulanmamış SQL dosyası çalıştırmayın.

**Dene** içinde bozuk yerel dosya, bağımsız doğrulanmış envantere sahip ikinci kopya ve yalnız test için ayrılmış `staging-db` var. Arşiv ve iki satırlık örnek [kurtarma provasıyla](../how-to/disaster-recovery-drill.md) aynıdır. Docker yetkisi ve servis hesabı hazırdır.

## İlk hatayı sınıflandırın

```bash
date -u
df -h
df -i
sudo gzip -t /var/backups/db/bad.sql.gz
echo $?
```

İlk dosya geçerli gzip verisi içermiyor. Deneme 1 ile kesilir. Bozuk kopyayı değiştirmeyin. İkinci kaynağın zamanını, sürümünü ve kabul edilen veri kaybı aralığını kontrol edin.

| Biçim | İzlenecek yol |
| --- | --- |
| Sıkıştırılmış düz PostgreSQL SQL dosyası | Güvenilir özet ve sıkıştırma kontrolünden sonra `psql` ile hatada duran yükleme |
| PostgreSQL custom veya directory | Uyumlu [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html) sürümüyle `pg_restore --list` incelemesi, gerekli roller ve eklentiler, boş test hedefi |
| MySQL veya MariaDB SQL dosyası | Uyumlu istemci, karakter kümesi, `DEFINER` ve yetkiler. İçerideki `USE` ve veritabanı oluşturma komutlarını inceleyin. |
| Fiziksel yedek | Motorun kendi sürüm, günlük zinciri ve kurtarma prosedürü. SQL istemcisine göndermeyin. |

## İkinci kopyayı ve hedefi doğrulayın

```bash
sudo sha256sum -c /root/db.sha256
sudo gzip -t /var/backups/db/db-2026-01-12_094800.sql.gz
echo $?
```

Özet kaynağı arşivden bağımsız doğrulanmış olmalı. `gzip -t` içeriğin güvenli olduğunu veya doğru iş verisini içerdiğini göstermez. Bir adım hata verirse durun.

```bash
docker exec staging-db pg_isready -q -U drill -d drill_db
docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT current_database(), current_user, count(*) FROM pg_tables WHERE schemaname = $$public$$;'
```

Eğitimde `drill_db|drill|0` beklenir. Bu sorgu yalnız `public` şemasındaki tabloları sayar. Gerçekte ayrı küme kimliğini, boş hedefi, diğer nesneleri, yetkileri ve üretime ağ erişiminin kapalı olduğunu bağımsız doğrulayın. Hedef belirsizse devam etmeyin.

## Yalnız test hedefine yükleyin

Aşağıdaki küçük SQL örneği tek işlem içinde çalışmaya uygundur. [psql](https://www.postgresql.org/docs/17/app-psql.html) için `-X` kullanıcı başlangıç ayarlarını atlar, `ON_ERROR_STOP` SQL hatasında durdurur, `-1` ve `-f -` standart girdiyi tek işlemde yürütür. Kendi işlem sınırlarını yöneten dosyalar için bu güvenceyi varsaymayın.

```bash
sudo gzip -dc /var/backups/db/db-2026-01-12_094800.sql.gz | docker exec -i staging-db psql -X -q -v ON_ERROR_STOP=1 -1 -f - -U drill -d drill_db
echo $?
```

`sudo` yalnız sol komuta uygulanır. Gerçek otomasyonda `set -Eeuo pipefail` kullanın ve her iki programın durumunu kontrol edin. Açma işlemi yarıda kesilirse geçerli bir SQL öneki uygulanmış olabilir. Hatalı hedefi kullanıma açmayın.

## Sonucu ve kurtarma süresini kontrol edin

```bash
docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT count(*) FROM orders;'
cat timeline.log
```

Örnekte iki kayıt beklenir. UTC çizelgesinde son veri 09:48, kesinti 10:00, ilk başarılı işlem 10:34. Olası veri boşluğu 12 dakika, hizmete dönüş 34 dakika. Bunları sözleşmedeki RPO ve RTO ile karşılaştırın.

Gerçekte şemayı, kısıtları, bilinen siparişleri, en güncel işlem kimliğini ve uygulama okumasını sınayın. Tutarsızlıkta yönlendirmeyi değiştirmeyin. Son sağlıklı hedefi koruyun. Tekrarı yeni boş hedefte başlatın. Güvenilir kopya yoksa veya kayıp bütçesi aşılmışsa veri sahibiyle [olay yönetimine](incident-response.md) geçin.
