# PostgreSQL bellek ve kilit ayarları

Önce [PostgreSQL şablonuyla](../file-templates/postgres.md) kalıcı depolamayı ve uygulama rolünü kurun. Buradaki alıştırma Ubuntu'da paketle kurulmuş PostgreSQL 16 kullanır. Konteynerde düzenlenecek dosya ve yükleme yöntemi farklıdır.

## Bellek bütçesini hesaplayın

[`work_mem`](https://www.postgresql.org/docs/16/runtime-config-resource.html) bir sorgu içindeki sıralama gibi işlemler için ayrı ayrı kullanılabilir. 32 eşzamanlı sorgu ikişer 64 MiB alan kullanırsa yalnız bu alanlar 4 GiB tutar. Paralel çalışanlar ve hash işlemleri bütçeyi büyütebilir. Bağlantı havuzunu da hesaba katın.

8 GiB sınırı olan bir örnekte aşağıdaki değerleri pilotta deneyebilirsiniz. `effective_cache_size` planlayıcının tahminidir, bellek ayırmaz. `shared_buffers` ve `max_connections` değişikliği için yeniden başlatma planlayın. Gecikmeyi, tepe belleği ve `pg_stat_database.temp_bytes` artışını aynı yükte karşılaştırın.

```ini
shared_buffers = 2GB
effective_cache_size = 5GB
max_connections = 100
maintenance_work_mem = 256MB
work_mem = 4MB
log_lock_waits = on
```

## Yeniden yüklenebilen iki ayarı deneyin

Dene'de etkin değerler `64MB` ve `off`. Yalnız aşağıdaki kesiti değiştirin. Yedeğin uzantısı `.conf` olmamalı.

```bash
sudo -u postgres psql -XAtc 'SHOW work_mem; SHOW log_lock_waits;'
sudo cp -n /etc/postgresql/16/main/conf.d/90-memory.conf /etc/postgresql/16/main/memory.before
sudo nano /etc/postgresql/16/main/conf.d/90-memory.conf
```

```ini
work_mem = 4MB
log_lock_waits = on
```

[`pg_file_settings`](https://www.postgresql.org/docs/16/view-pg-file-settings.html) disk üzerindeki dosyaları okur. Hata sorgusu satır döndürürse ilerlemeyin. Dene yalnız başlangıç ve hedef kesitlerini tanır.

```bash
sudo -u postgres psql -XAtc 'SELECT sourcefile, sourceline, error FROM pg_file_settings WHERE error IS NOT NULL;'
sudo -u postgres psql -XAtc 'SHOW work_mem; SHOW log_lock_waits;'
```

`pg_reload_conf()` için `t` sinyalin gönderildiğini gösterir. Yeni oturumda `4MB` ve `on` değerlerini ayrıca doğrulayın.

```bash
sudo -u postgres psql -XAtc 'SELECT pg_reload_conf();'
sudo -u postgres psql -XAtc 'SHOW work_mem; SHOW log_lock_waits;'
sudo -u postgres psql -XAtc 'SELECT 1;'
```

### Geri dönüş

```bash
sudo cp /etc/postgresql/16/main/memory.before /etc/postgresql/16/main/conf.d/90-memory.conf
sudo -u postgres psql -XAtc 'SELECT sourcefile, sourceline, error FROM pg_file_settings WHERE error IS NOT NULL;'
sudo -u postgres psql -XAtc 'SELECT pg_reload_conf();'
sudo -u postgres psql -XAtc 'SHOW work_mem; SHOW log_lock_waits;'
```

## Engelleyici işlemi teşhis edin

Gerçek sunucuda [izleme yetkisi](https://www.postgresql.org/docs/17/predefined-roles.html) olan ayrı bir bağlantı kullanın. `pg_read_all_stats` başka oturumların hassas bilgilerine erişebilir. Uygulama hesabına vermeyin. Aşağıdaki sorgu [engelleyicileri](https://www.postgresql.org/docs/17/functions-info.html) sorgu metnini yazdırmadan listeler.

```sql
SELECT w.pid AS waiting_pid, w.wait_event, b.pid AS blocking_pid,
       b.usename, b.application_name, b.state, now() - b.xact_start AS age
FROM pg_stat_activity AS w
CROSS JOIN LATERAL unnest(pg_blocking_pids(w.pid)) AS blocker(pid)
LEFT JOIN pg_stat_activity AS b ON b.pid = blocker.pid;
```

İşlemin sahibini ve migration durumunu doğrulayın. Commit veya geri alma kararını işlem sahibi versin. Tek bir PID gözlemine göre oturum kapatmayın. Sonrasında aynı sorguyu, uygulamanın p95 gecikmesini ve zaman aşımı sayısını tekrar kontrol edin.

## Birden çok proje ve geçici erişim

Ortak kümede her proje için ayrı veritabanı ve rol tanımlayın. `PUBLIC` bağlantı haklarını gözden geçirin. Bir projeyi diğerinin ağına almayın. Paylaşılan kümenin bakım ve geri yükleme etkisini ayrıca değerlendirin.

[Yerel port yayını](https://docs.docker.com/engine/network/port-publishing/) gerekirse Engine 28+ üzerinde şablondaki `db` servisine ayrı `compose.local.yaml` dosyasında `ports: ["127.0.0.1:54321:5432"]` ekleyin. Bağımsız veritabanı projesinde `docker compose -f postgres.yaml -f compose.local.yaml config --quiet` ve ardından aynı dosyalarla `up -d --wait db` çalıştırın. Birleşik projede mevcut dosya sırasını koruyup yerel dosyayı en sona ekleyin. Port değişikliği konteyneri yeniden oluşturacağı için kesintiyi planlayın. Şablondaki `internal` ağın sürücüsü yayına izin vermiyorsa ağı açmayın, yetkili yerel oturumu kullanın.

```bash title="İş istasyonunda geçici tünel · gerçek sunucu" frame="code"
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:5433:127.0.0.1:54321 ops@db.example.com
```

İkinci terminalde `psql -h 127.0.0.1 -p 5433 -U app_user -d app_production -W -c 'SELECT current_user;'` ile doğrulayın. Tüneli kapatın. Yerel dosyayı komuttan çıkarıp önceki yapılandırmayı geri yükleyin. Bağımsız projede `docker compose -f postgres.yaml up -d --wait db` çalıştırın. `docker compose -f postgres.yaml port db 5432` artık bir adres göstermemeli.
