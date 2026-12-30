# Redis önbelleğine bellek sınırı koyun

Önce hangi anahtarların kaybolabileceğini belirleyin. Tamamı yeniden üretilebilen bir önbellekte [`allkeys-lru`](https://redis.io/docs/latest/develop/reference/eviction/) az kullanılan anahtarları yaklaşık LRU ile seçer. Kuyruk, oturum veya kilit verisini aynı örneğe koymayın. `noeviction` kullanırken bellek isteyen yazılar hata verebilir. Uygulamanın bu hatayı nasıl yöneteceğini sınayın.

## Çalışan örneği ölçün

Dene içinde yalnız bu deneme için ayrılmış boş Redis, yetkili yerel oturum ve yazılabilir bir `redis.conf` var. Gerçek sunucuda `INFO memory` ile kullanılan belleği, parçalanmayı ve tamponları inceleyin. Bellek sınırını mevcut kullanımın altına indirmek anahtar kaybına yol açabilir.

```bash
redis-cli PING
redis-cli --raw CONFIG GET maxmemory
redis-cli --raw CONFIG GET maxmemory-policy
```

Başlangıç değerleri `0` ve `noeviction`. `0` bu 64 bit örnekte Redis'in kendi veri sınırı olmadığını gösterir. Aşağıdaki pilotta konteyner sınırı 512 MiB, Redis bütçesi 256 MiB. Kalan alanın yeterliliğini gerçek yük altında ölçün.

```bash
redis-cli CONFIG SET maxmemory 256mb
redis-cli CONFIG SET maxmemory-policy allkeys-lru
redis-cli --raw CONFIG GET maxmemory
redis-cli --raw CONFIG GET maxmemory-policy
```

İlk sorgu sınırı bayt olarak verir. `256 × 1024 × 1024 = 268435456`. Hata oranı, isabet oranı ve `evicted_keys` değişimini karşılaştırın.

## Kalıcılığı sınayın

[`CONFIG REWRITE`](https://redis.io/docs/latest/commands/config-rewrite/) başlangıçta okunan dosyaya yazar. Dene'de son kaydedilen ayarlar yeniden başlatmada yüklenir. [Salt okunur konteyner şablonunda](../file-templates/redis.md) sürümlenen dosyayı güncelleyip konteyneri yeniden oluşturun. Uygulama kullanıcısına `CONFIG` yetkisi vermeyin.

```bash
redis-cli CONFIG REWRITE
sudo systemctl restart redis-server
redis-cli --raw CONFIG GET maxmemory
redis-cli --raw CONFIG GET maxmemory-policy
```

## Deneme ayarlarını geri alın

Aşağıdaki değerler yalnız bu boş örneğin ilk ayarlarıdır. Üretimde kaydettiğiniz önceki bütçeyi kullanın. Ayarların geri alınması silinmiş anahtarları kurtarmaz.

```bash
redis-cli CONFIG SET maxmemory-policy noeviction
redis-cli CONFIG SET maxmemory 0
redis-cli CONFIG REWRITE
redis-cli --raw CONFIG GET maxmemory
redis-cli --raw CONFIG GET maxmemory-policy
```

`PING` yalnız oturumun yanıt alabildiğini gösterir. Uygulama ACL'siyle izin verilen bir test anahtarında yazma, okuma ve süre sonunu doğrulayın. [AOF ve RDB](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/) seçimini kabul edilebilir veri kaybına göre yapın. Yedekleri ayrı ortamda geri yükleyin.
