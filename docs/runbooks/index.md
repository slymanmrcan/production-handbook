# Olay müdahalesine başlangıç

Kullanıcı işlemi aksadığında veya güvenilir bir alarm geldiğinde ilk hedef etkiyi sınırlamaktır. Olay sorumlusunu, teknik müdahaleyi yapan kişiyi ve iletişim sorumlusunu belirleyin. UTC başlangıç saatini, etkilenen bölgeyi, sürümü ve işlem türünü kaydedin. İlgili otomatik dağıtımı duraklatın.

**Dene** her sayfada bağımsız bir eğitim ortamı açar. Adresler, PID'ler, saatler ve ölçümler örnektir. Komutları sırayla çalıştırın. Beklenen hata dışında bir adım başarısızsa durun. Düzenleyicideki örnekler yalnız belirtilen sanal dosyalar içindir. Gerçek ortamda yetkiyi, hedefi, etkiyi ve geri dönüş planını ayrıca doğrulayın.

## İlk kaydı alın

```bash
date -u
hostname
whoami
systemctl --failed
uptime
free -h
df -h
df -i
```

Örnekte `orders.service` hata durumunda. Aynı anda başka hizmetler de etkileniyorsa ortak disk, bağımlılık ve ağ yoluna bakın. Çalışan bir süreç de başarısız kullanıcı isteği üretebilir.

Yeni sanal oturumda `incident.txt` yoktur. Gerçekte her olay için erişimi kısıtlı, yeni bir dosya seçin. `>` mevcut dosyayı kısaltır. `umask` önceden var olan bir dosyanın izinlerini değiştirmez.

```bash
umask
umask 077
date -u > incident.txt
hostname >> incident.txt
systemctl --failed >> incident.txt
stat -c '%a %n' incident.txt
cat incident.txt
umask 022
```

Örnekte dosya izni `600` olmalı. Son komut eğitim oturumunun ilk maskesine döner. Gerçekte kendi ilk değerinizi kullanın. Kayıtları yetkili olay alanına aktarın. Parolaları, anahtarları ve müşteri verilerini ayıklayın.

## Hangi müdahale akışını açmalıyım?

| Belirti | İzlenecek yol |
| --- | --- |
| Kapsam geniş veya neden belirsiz | [Olay yönetimi](incident-response.md) |
| Beklenmeyen erişim ya da bütünlük kaybı | [Şüpheli sunucu](suspected-compromise.md) |
| Süreç başlamıyor veya hazır olmuyor | [Servis kesintisi](service-down.md) |
| Yeni sürüm ya da ayar hatalı | [Sürüm geri alma](deploy-rollback.md) · [Yapılandırma](config-deploy-fail.md) |
| Yönetim erişimi kesildi | [SSH kurtarma](ssh-lockout.md) |
| Yazma başarısız veya çok yavaş | [Disk alanı](disk-full.md) · [Inode](inode-full.md) · [G/Ç](disk-io.md) |
| Süreç kayboluyor veya yük artıyor | [OOM](oom-kill.md) · [CPU](cpu-spike.md) |
| TLS uyarısı | [Yenileme başarısız](tls-renewal.md) · [Geçersiz sertifika](cert-expired.md) |
| İstemciler farklı yanıtlar alıyor | [DNS](dns-issues.md) · [Ağ gecikmesi](network-latency.md) |
| Hedefler devreden çıktı veya trafik taştı | [Yük dengeleyici](lb-healthcheck.md) · [DDoS ve istek sınırı](ddos-rate-limit.md) |
| Sorgu başarısız, veri eski veya yedek açılamıyor | [Veritabanı](db-down.md) · [Replika](replication-lag.md) · [Geri yükleme](backup-restore-fail.md) |

## Kapatma ölçütleri

Değişiklikten önceki ve sonraki aynı kullanıcı yolunu [RED ve USE ölçümleriyle](../troubleshooting/index.md) karşılaştırın. Beklenen sürüm, sağlıklı bağımlılıklar, normal hata oranı ve gecikme, azalan kuyruk ve tutarlı iş kaydı arayın. Bir kaynağı düzeltirken başka bir hizmet bozulduysa trafiği artırmayın.

Veri kaybı, yetkisiz erişim, birden fazla bölgenin etkilenmesi veya güvenli geri dönüşün bulunmaması halinde hemen ilgili nöbetçi ekibi çağırın. Bir sonraki bilgilendirme zamanını ve kalıcı düzeltmenin sahibini kaydedin.
