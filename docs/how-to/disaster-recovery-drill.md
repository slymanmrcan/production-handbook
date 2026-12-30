# PostgreSQL geri yükleme tatbikatı

Tatbikattan önce hizmet sahibiyle iki hedef belirleyin. **RPO** kabul edilebilir veri kaybı penceresidir. **RTO** kesintiden hizmetin yeniden kabulüne kadar tanınan süredir. Örnek sipariş hizmetinde sınırlar 15 ve 30 dakikadır.

## Hedefi yalıtın

Üretim bağlantıları, kimlik bilgileri ve dış bildirimleri olmayan bir test ortamı ayırın. Geri yüklenen uygulamanın gerçek sipariş, ödeme veya e-posta üretmesini engelleyin. Kaynağı ve geri yükleme rolünü doğrulayın. SQL dosyaları komut çalıştırabildiğinden yalnızca güvenilir yedeği yükleyin.

**Dene** içinde `dr-lab` üzerinde PostgreSQL 17 çalışıyor. `staging-db` konteynerindeki `drill_db` boş, `drill` rolü hazırdır. [Yedekleme rehberindeki](backups.md) küçük örnek ve bağımsız doğrulama kaydı bu oturuma önceden alınmıştır. Sayfalar arasında dosya taşınmaz.

```bash
hostname
sudo ls /var/backups/db
sudo cat /root/db.sha256
```

Üretimde sadece host adına bakarak karar vermeyin. Docker bağlamını, hedef sunucuyu, volume kimliğini, veritabanı adını ve ağ yalıtımını ikinci bir operatörle kontrol edin. Şüphe varsa durun.

## Sıkıştırmayı, içeriği ve bağlantıyı kontrol edin

```bash
sudo gzip -t /var/backups/db/db-2026-01-12_094800.sql.gz
sudo sha256sum -c /root/db.sha256
docker exec staging-db pg_isready -q -U drill -d drill_db
echo $?
```

Her adımın sonucunu ayrı değerlendirin. `sha256sum -c` için güvenilir manifesti yedeğin alındığı anda oluşturup ayrı saklayın. Kurtarma sırasında aynı dosyadan yeniden üretmeyin. [`pg_isready -q`](https://www.postgresql.org/docs/17/app-pg-isready.html) bağlantı kabulünü sessizce sınar. Yetkiyi ve veriyi ayrıca sorgulayın.

## Önce boş hedefi, sonra kayıtları sınayın

Bu sorgu sanal hedefte ilk çalıştırmada `orders` tablosunu bulamaz. Gerçek ortamda bu hata tek başına veritabanının boş olduğunu kanıtlamaz. `template0` tabanlı yeni, bağımsız bir veritabanı oluşturun. Rol, sahiplik ve eklenti gereksinimlerini hazırlayın.

```bash
docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT count(*) FROM orders;'
```

Aşağıdaki işlem yalnızca **izole tatbikat** içindir. Örnek [düz SQL yedeğini](https://www.postgresql.org/docs/17/backup-dump.html) standart girdiden okur. [`psql -X`](https://www.postgresql.org/docs/17/app-psql.html) başlangıç dosyasını atlar. `ON_ERROR_STOP` SQL hatasında durur. `-1 -f -` tek transaction içinde yürütülebilen bu örneğe uygundur. Özel biçimli arşivler için `pg_restore` gerekir. Gerçek çalışmada önce Bash’te `set -o pipefail` etkinleştirin.

```bash
sudo gzip -dc /var/backups/db/db-2026-01-12_094800.sql.gz | docker exec -i staging-db psql -X -q -v ON_ERROR_STOP=1 -1 -f - -U drill -d drill_db
echo $?
```

Her iki işlem de sıfırla bitmelidir. Akışın erken kesilmesi halinde geçerli bir SQL öneki işlenmiş olabilir. Hatalı hedefi hizmete açmayın, ayrı bir boş veritabanında yeniden deneyin. [Kütüphane betiği](../scripts/library/restore.md) hedefi kendisi oluşturur. Bu provadaki gibi önceden açılmış bir hedefte durur.

```bash
docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT count(*) FROM orders;'
```

Sanal tabloda **2** kayıt vardır. İkinci yükleme aynı tabloda hata verir. İlk yüklemedeki iki satır korunur. Gerçek veride sayıyı ve son işlenen siparişi yedek zamanındaki bağımsız kayıtla karşılaştırın. Test uygulamasından bir siparişi okuyun ve yan etkileri kapalı bir deneme işlemini tamamlayın.

## Süreyi hesaplayın

```bash
cat timeline.log
```

Bu dosya tamamlanmış bir tatbikatın UTC kaydıdır. Komutları yazma sürenizi ölçmez.

| Olay | Saat | Karar |
| --- | --- | --- |
| Geri kazanılan son tutarlı kayıt | 09.48 | Kesintiye kadar 12 dakika veri kaybı var. RPO sağlandı. |
| Kesinti | 10.00 | RTO sayacı başladı. |
| SQL yüklemesi bitti | 10.22 | Uygulama testi henüz bitmedi. |
| İlk başarılı sipariş işlemi | 10.34 | Hizmete dönüş 34 dakika sürdü. RTO 4 dakika aşıldı. |

**Sonuç başarısız.** Yüklemeden sonraki 12 dakikayı erişim, uygulama başlatma ve kabul kontrolü olarak ayırın. Gecikmenin sahibini ve tekrar tarihini kaydedin. Gerçek rapora snapshot kimliğini, zaman dilimini, kontrol sonuçlarını ve kanıtların konumunu ekleyin.

## Hata ve geri dönüş

- Kaynak veya özet uyuşmazsa kanıtları koruyun. Önceki bağımsız kopyayla yeni bir hedefte başlayın.
- Yükleme veya uygulama kontrolü başarısızsa trafik geçişini durdurun. Üretim hedefini değiştirmeyin. Test erişimini kaldırın ve hassas verileri saklama politikasına göre temizleyin.
- Örnek takvim olarak her gün yedek yaşını, her hafta bütünlüğü, her ay izole yüklemeyi ve her çeyrekte uçtan uca kurtarma süresini sınayın. Hedefler değiştiğinde sıklığı yeniden değerlendirin.
