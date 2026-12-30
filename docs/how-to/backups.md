# Yedekleme ve geri okuma

Sipariş veritabanı saat 10.00’da kaybolursa hangi kayda kadar dönebilirsiniz? Yedeğin zamanı, konumu, erişim yetkisi ve başarılı bir [geri yükleme tatbikatı](disaster-recovery-drill.md) bu sorunun yanıtını verir.

**3-2-1 planı** için canlı veriyi ve iki yedeği iki farklı ortamda tutun. En az bir kopyayı sunucu dışında, bağımsız erişimle saklayın. Kaynak sunucunun kaybıyla birlikte yedek hesabı ve kurtarma anahtarı da kaybolmamalı.

## Veritabanı çıktısını doğrulayın

[Veritabanı yedekleme betiği](../scripts/library/backup.md) PostgreSQL için düz SQL üretir. Çıktıyı sıkıştırır, `gzip -t` ile denetler ve ancak bundan sonra `/var/backups/db` altındaki nihai adına taşır. MySQL için araç, yetki ve tutarlılık adımları farklıdır. Dosyalar ve diğer veri kaynakları için ayrıca kapsam belirleyin.

**Dene** içinde iki satırlık bir tabloyu içeren sıkıştırılmış örnek hazırdır. Sadece bu örneğin baytları doğrulanır. Gerçek ortamda iş kaydından doğru adı bulun.

```bash
sudo ls /var/backups/db
sudo gzip -t /var/backups/db/db-2026-01-12_094800.sql.gz
echo $?
```

`gzip -t` başarılıysa sessizdir. SQL içeriğinin doğruluğunu ve güncelliğini ayrıca kontrol edin. Eksik veya bozuk bir çıktıyı sağlam kopyanın yerine koymayın.

## Restic ile ayrı kopya oluşturun

Dene için önceden başlatılmış, boş bir yerel test deposu ve temsili kimlik dosyaları bulunur. Gerçek parola girmeyin. Bu prova uzak erişim ya da silme korumasını sınamaz.

```bash
sudo apt-get update
sudo apt-get install -y restic jq
restic version
sudo stat -c '%U:%G %a %n' /etc/restic /etc/restic/repository /etc/restic/password
```

Dizin `root:root 700`, dosyalar `root:root 600` olmalı. Aşağıdaki komutlar bu örnek için yalnızca tamamlanmış tek bir dump içeren dizini okur. Yeni snapshot kimliğini kaydedin.

```bash
sudo restic --repository-file /etc/restic/repository --password-file /etc/restic/password backup -q --tag prod-daily /var/backups/db
sudo restic --repository-file /etc/restic/repository --password-file /etc/restic/password snapshots --json --tag prod-daily --latest 1 | jq -er '.[0].short_id'
```

Dene tek kopya için `8ab3c214` kimliğini kullanır. Gerçek ortamda yeni yedeğin tam kimliğini, kaynağını, yolunu ve zamanını iş kaydıyla eşleştirin. Eş zamanlı işler varken listedeki ilk satıra güvenmeyin.

## Boş bir hedefe geri yükleyin

[Depo kontrolünde](https://restic.readthedocs.io/en/stable/045_working_with_repos.html#checking-integrity-and-consistency) `--read-data` tüm veri paketlerini okur. `--read-data-subset=5%` rastgele bir örnek seçer. Birden fazla örnekleme tüm paketlerin denetlendiğini garanti etmez. Dene, tek kopyalı bellekteki veriyi karşılaştırır.

```bash
sudo restic --repository-file /etc/restic/repository --password-file /etc/restic/password check --read-data -q
echo $?
```

Yeni ve boş bir test dizini kullanın. Gerçek çalışmada dizin varsa durun ve başka bir hedef ayırın. [Geri yükleme](https://restic.readthedocs.io/en/stable/050_restore.html) sırasında canlı dosyaların üzerine yazmayın.

```bash
sudo mkdir /srv/dr-lab
sudo chmod 700 /srv/dr-lab
sudo ls -la /srv/dr-lab
sudo restic --repository-file /etc/restic/repository --password-file /etc/restic/password restore -q 8ab3c214 --target /srv/dr-lab
```

```bash
sudo cmp -s /var/backups/db/db-2026-01-12_094800.sql.gz /srv/dr-lab/var/backups/db/db-2026-01-12_094800.sql.gz
echo $?
```

`cmp -s` için `0` aynı içerik, `1` farklı içerik, `2` okuma veya erişim hatasıdır. Kaynak artık yoksa yedekleme sırasında ayrı ve güvenilir bir yerde saklanan SHA-256 kaydıyla karşılaştırın. Hata durumunda snapshot ve günlükleri koruyun. Ayrı bir boş hedefte önceki doğrulanmış kopyayı deneyin.

## Yalnız eklemeye izin veren uzak depo { #restic-append-only }

[Restic’in append-only modeli](https://restic.readthedocs.io/en/stable/060_forget.html#security-considerations-in-append-only-mode) depolama tarafında uygulanır. Kaynak hesaba eski yedekleri silme yetkisi vermeyin.

1. Ayrı bir yedek sunucusunda [rest-server](https://github.com/restic/rest-server) için `--append-only` kullanın. Özel ağ, TLS ve hesap başına yetkilendirme uygulayın. Depoyu güvenilir yönetim ortamında bir kez `restic init` ile hazırlayın.
2. `/etc/restic/repository` dosyasına hedefi, `/etc/restic/password` dosyasına depo parolasını güvenli bir kanaldan sağlayın. Taşıma kimliğini ayrı yönetin. Parolayı kasada yedekleyin. Mevcut parola dosyasının üzerine yeni parola üretmeyin. Git’e eklemeyin.
3. `forget` ve `prune` işlemlerini ayrı yönetim hesabında tutun. Politikayı önce `forget --dry-run` ile inceleyin. Son sağlıklı kopyaları korumak için `--keep-within` penceresini olay tespit süresine göre belirleyin. Depo nesnelerini rastgele yaşa göre silmeyin.
4. Aynı yetki modelindeki harcanabilir bir test deposunda silmenin reddedildiğini ve eski snapshot'ın hâlâ geri yüklenebildiğini doğrulayın. Üretimde silme denemesi yapmayın.

## Gerçek işi zamanlayın

Kütüphanedeki betiği `/usr/local/bin/backup-db.sh` olarak kurduğunuzu varsayın. [Tek bir zamanlayıcı](cron.md) seçin. Aşağıdaki sarmalayıcıyı root olarak çalıştırın. Önce depo erişimini sınayın. Başka bir yazar aynı dizini kullanıyorsa tüm işlem boyunca ortak kilit kullanın.

```bash title="Test sunucusunda dump ve uzak yedek" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
repo=(--repository-file /etc/restic/repository --password-file /etc/restic/password)
restic "${repo[@]}" snapshots --latest 1
/usr/local/bin/backup-db.sh
restic "${repo[@]}" backup --tag prod-daily /var/backups/db
restic "${repo[@]}" check --read-data-subset=5%
```

Başarısız çıkışı, gecikmiş görevi ve uzak kopyanın yaşını izleyin. İş bozulursa zamanlayıcıyı durdurun, önceki çalışan sürüme dönün ve bağımsız kopyanın geri yükleme testini yenileyin. Tam okuma ve uygulama testini ayrıca planlayın.
