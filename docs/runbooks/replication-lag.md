# Replika gecikmesi

Sipariş kaydı bir uçta güncel, diğerinde eski görünüyor. Tutarlılık isteyen okumaları geciken hedeften çıkarın. Ana sunucunun kapasitesini doğrulamadan tüm okumaları ona taşımayın. Yazma hedefini değiştirmeyin.

## PostgreSQL'de aktarım ve uygulamayı ayırın

**Dene** içindeki PostgreSQL 17 oturumu yalnız eğitim replikasına bağlıdır. Bakım tamamlanmış ve WAL uygulamasına devam izni verilmiştir. Gerçekte küme kimliğini, sunucu rolünü, bakım kaydını ve veri sahibinin kararını doğrulayın.

```bash
date -u
psql -XAtc 'SELECT pg_is_in_recovery();'
psql -XAtc 'SELECT pg_get_wal_replay_pause_state();'
psql -XAtc 'SELECT pg_wal_lsn_diff(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn());'
```

[PostgreSQL kurtarma işlevlerinde](https://www.postgresql.org/docs/17/functions-admin.html) `t` kurtarma halinde olunduğunu gösterir. `paused` gerçekten duraklatılmış, `pause requested` isteğin henüz tamamlanmadığı anlamına gelir. Noktasal kurtarma, planlı gecikme veya inceleme nedeniyle bekletiliyorsa devam ettirmeyin.

Örnekte alınan ve uygulanan WAL konumlarının farkı 4.451.680 bayttır. Bu sayı yalıtılmış denemeden alınmıştır. Saniye cinsinden gecikmeyi veya ana sunucuda henüz gönderilmeyen veriyi göstermez. Boş değer ölçümün kullanılamadığı anlamına gelebilir.

```bash
df -h
df -i
vmstat 1 3
```

Gerçekte ana sunucuda `pg_stat_replication` içindeki gönderme, yazma, kalıcılaştırma ve uygulama konumlarını karşılaştırın. Replikada `pg_stat_wal_receiver` ve günlükleri inceleyin. Sessiz bir sistemde son işlemin yaşı artabilir. Bağlantı kesikken de yerel WAL farkı sıfır olabilir.

## Yalnız onaylı beklemeyi kaldırın

:::caution[Veri durumunu ilerleten işlem]
Aşağıdaki komut yalnız örnekteki yetkili replika içindir. Uygulanan WAL, yeniden duraklatarak geri alınamaz. Hedef, izin veya kurtarma noktası belirsizse durun.
:::

```bash
psql -XAt -v ON_ERROR_STOP=1 -c 'SELECT pg_wal_replay_resume();'
echo $?
```

```bash
psql -XAtc 'SELECT pg_is_in_recovery();'
psql -XAtc 'SELECT pg_get_wal_replay_pause_state();'
psql -XAtc 'SELECT pg_wal_lsn_diff(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn());'
```

Sanal örnek bir sonraki ölçüme geçer. Rol `t` kalır, durum `not paused` ve fark 0 olur. Gerçekte uygulama zaman alır. Düzenli ölçümlerde farkın azaldığını, aktarımın sürdüğünü ve bilinen bir iş kaydının doğru sürümde olduğunu doğrulayın.

## MySQL ve MariaDB için ayrı yol

Gerçek sistemde sürümün ve kanalın desteklediği durum komutunu kullanın. [MySQL 8.4](https://dev.mysql.com/doc/refman/8.4/en/show-replica-status.html) için `SHOW REPLICA STATUS\G` çıktısında alıcı ve uygulayıcı durumunu, son hatayı ve kanal adını inceleyin. `Seconds_Behind_Source` tek başına yeterli değildir. MariaDB sürümünüzün alan adlarını kullanın.

MySQL 8.4'te yetkili, salt okunur oturumla işçi hatalarını kanal bazında inceleyin.

```sql
SELECT CHANNEL_NAME, WORKER_ID, LAST_ERROR_NUMBER
FROM performance_schema.replication_applier_status_by_worker
WHERE LAST_ERROR_NUMBER <> 0;
```

1062 hatasında çakışan satırı kaynakla karşılaştırın. İşlem atlamayın. Biriken WAL veya binlog alanı tehdit ediyorsa, gerekli günlükler artık yoksa ya da doğrulama tutmuyorsa replikayı trafik dışında bırakın. Veritabanı ekibiyle [doğrulanmış yedekten](backup-restore-fail.md) yeniden kurulum planlayın. Son sağlam konumu, zaman aralığını ve etkilenen okumaları kaydedin.
