# Veritabanı bağlantı kesintisi

Yeni yazmalar hata veriyorsa tekrar deneme hızını düşürün. Sonucu belirsiz işlemleri ayrı kaydedin. Güncel veri gerektiren okumaları gecikmiş replikaya yönlendirmeyin. Veritabanı sahibini çağırın. Yeniden başlatmadan önce bağlantı, depolama ve kurtarma durumunu ayırın.

## Arızanın sınırını bulun

**Dene** içinde sipariş API'si `127.0.0.1:4200` adresinde. PostgreSQL için yetkili izleme oturumu hazır. Uygulama yeni bağlantı alamıyor. İzleme oturumu çalışmaya devam ediyor.

```bash
date -u
systemctl is-active app
sudo ss -lntp | grep 4200
curl -fsS http://127.0.0.1:4200/readyz
echo $?
```

503 yanıtı hazırlık denetiminin başarısız olduğunu gösterir. Tek başına veritabanının durduğunu göstermez. Gerçek olayda aynı uygulama ağından doğru DNS adı, port, TLS, kullanıcı ve veritabanı seçimini kontrol edin.

```bash
df -h
df -i
free -h
vmstat 1 3
```

| Belirti | Gerçek sistemde doğrulama |
| --- | --- |
| Bağlantı reddi veya zaman aşımı | Sunucudaki gerçek küme birimini ve günlüğünü inceleyin. Konteynerde servis adını ve özel ağı, yönetilen hizmette sağlayıcı olaylarını kontrol edin. Veritabanı portunu dışarı açmayın. |
| PostgreSQL dinliyor | Yetkili profille `pg_isready` ve `psql -XAtc 'SELECT 1;'` çalıştırın. Bağlantı kabulü, uygulama hesabının gerekli tabloya erişebildiğini kanıtlamaz. |
| MySQL veya MariaDB | Seçilen sunucu ve hesap için güvenli istemci profiliyle `mysql -e 'SELECT 1;'` veya `mariadb -e 'SELECT 1;'` kullanın. Hesap, TLS ve bağlantı sınırını doğrulayın. |
| Disk, OOM veya recovery hatası | [Disk](disk-full.md), [bellek](oom-kill.md) ve [replikasyon](replication-lag.md) durumunu inceleyin. WAL ve veri dosyalarını silmeyin. |

## Havuzu kullanan servisi belirleyin

```bash
psql -XAtc "SELECT application_name, count(*) FROM pg_stat_activity WHERE application_name IN ('exporter','orders') GROUP BY 1 ORDER BY 1;"
psql -XAtc "SELECT count(*) FROM pg_stat_activity WHERE application_name='exporter';"
systemctl is-active exporter
cat /etc/systemd/system/exporter.service.d/50-local.conf
```

[pg_stat_activity](https://www.postgresql.org/docs/17/monitoring-stats.html) sorgusu yalnız iki uygulama adını karşılaştırır. Örnekte `exporter` 82, `orders` 15 bağlantı tutuyor. Gerçekte `application_name` istemci tarafından ayarlanabilir. Hesabı, kaynağı, işlem durumunu, tüm kopyaların havuzlarını ve ayrılmış bağlantıları birlikte inceleyin. Oturumları topluca sonlandırmayın.

## Veritabanını durdurmadan yükü azaltın

Örnekte yalnız bir `exporter` var ve sahibi kesintiyi onaylamış. Eğitim havuzu yeni süreç açıldığında belirlenen bağlantıları kurar. Dört bağlantı bu deneye özeldir. Üretimde hedef bütçeyi ölçün. Hatada durun.

```bash
sudo cp -n /etc/systemd/system/exporter.service.d/50-local.conf /etc/systemd/system/exporter.before
sudo nano /etc/systemd/system/exporter.service.d/50-local.conf
```

```ini
[Service]
Environment=PG_POOL_MAX=4
```

```bash
sudo systemd-analyze verify exporter.service
sudo systemctl daemon-reload
sudo systemctl restart exporter
```

## Sonucu doğrulayın

```bash
systemctl is-active exporter
psql -XAtc "SELECT count(*) FROM pg_stat_activity WHERE application_name='exporter';"
curl -fsS http://127.0.0.1:4200/readyz
```

Bağlantı sayısı örnekte 4 olur ve hazırlık düzelir. Gerçekte tek bir yetkili okuma, uygulama hata oranı, sorgu süresi ve `exporter` metriklerinin güncelliğini doğrulayın. Yeni bağlantı havuzu zamanla dolabilir.

## Geri dönüş ve devir

İzleme bozulursa bağlantı bütçesi elverdiğinde önceki onaylı kesite dönün ve aynı doğrulama sırasını izleyin. Eski 82 bağlantıyı kapasite yetersizken geri açmayın. Yazma hedefi belirsizse, veri bozulması şüphesi veya recovery döngüsü varsa yazmayı sınırlı tutun. Veritabanı ekibinin onayı olmadan terfi veya [geri yükleme](backup-restore-fail.md) başlatmayın.
