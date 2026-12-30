# MySQL ve MariaDB'de yavaş sorguları inceleyin

Sunucu motorunu ve sürümünü uygulamanın sürücüsüne göre seçin. MySQL'in yapılandırma kontrolü ve dosya yolları MariaDB'ye aynen taşınamaz. Yeni MariaDB konteyneri için [ayrı şablonu](../file-templates/mariadb.md) kullanın. Motor değiştirirken aynı veri dizinini iki imaja bağlamayın. Şema, karakter kümesi ve geri yüklemeyi boş ortamda sınayın.

## MySQL 8.4 üzerinde eşiği değiştirin

Dene'de MySQL servisi ve yalnız yerel yönetim için yetkili istemci oturumu hazır. İlk sütun günlük anahtarı, ikincisi saniye cinsinden eşiktir. Dene'de başlangıçta günlük kapalı ve eşik 10 saniye.

```bash
mysql -NBe 'SELECT @@global.slow_query_log, @@global.long_query_time;'
sudo cp -n /etc/mysql/mysql.conf.d/90-slow.cnf /etc/mysql/slow.before
sudo nano /etc/mysql/mysql.conf.d/90-slow.cnf
```

Aşağıdaki dosya, `mysql.conf.d` dizinini okuyan kurulum içindir. [Yavaş sorgu günlüğü](https://dev.mysql.com/doc/refman/8.4/en/slow-query-log.html) hassas sorgu metni içerebilir. Erişimi, disk bütçesini ve saklama süresini önceden sınırlayın.

```ini
[mysqld]
slow_query_log=ON
long_query_time=2
```

[`--validate-config`](https://dev.mysql.com/doc/refman/8.4/en/server-configuration-validation.html) her çalışma zamanı hatasını yakalamaz. Dene yalnız iki örnek dosyayı denetler. Gerçek sunucuda önce etkin `log_output` hedefini ve dosya izinlerini kontrol edin. Yeniden başlatma bağlantıları keser. Bakım penceresinde çalışın.

```bash
sudo mysqld --validate-config
mysql -NBe 'SELECT @@global.slow_query_log, @@global.long_query_time;'
sudo systemctl restart mysql
mysql -NBe 'SELECT @@global.slow_query_log, @@global.long_query_time;'
```

Yeni oturumda `1` ve `2.000000` beklenir. Bu sonuç kaydın diske yazıldığını kanıtlamaz. Yetkili bir test ortamında eşiği aşan bilinen bir isteğin kaydını da inceleyin. Günlüğü dışarı aktarmayın.

## Geri dönüş

```bash
sudo cp /etc/mysql/slow.before /etc/mysql/mysql.conf.d/90-slow.cnf
sudo mysqld --validate-config
sudo systemctl restart mysql
mysql -NBe 'SELECT @@global.slow_query_log, @@global.long_query_time;'
```

## Uygulama bağlantısını doğrulayın

Gerçek istemcide ayrı, yalnız sahibinin okuyabildiği bir seçenek dosyasını secret olarak sağlayın. `--defaults-extra-file` ilk seçenek olmalı. [İstemci seçeneklerini](https://dev.mysql.com/doc/refman/8.4/en/mysql-command-options.html) doğrulayın. Root parolasını komut satırına yazmayın.

```bash title="Uygulama ağındaki MySQL istemcisinde" frame="code"
mysql --defaults-extra-file=/run/secrets/mysql-client.cnf -h db -D app_production -NBe 'SELECT CURRENT_USER(), DATABASE(), 1;'
```

Kısıtlı uygulama hesabını ve hedef şemayı doğrulayın. Bağlanamıyorsanız sırasıyla servis DNS adını, ortak özel ağı, hesap kapsamını ve istemcinin TLS ayarını kontrol edin. `3306` portunu host üzerinde açmayın.
