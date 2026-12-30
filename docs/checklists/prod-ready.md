# Canlıya geçiş kontrol listesi { #go-no-go-decision-matrix }

Trafiği açmadan önce zorunlu kontrolleri tamamla, varsa riskleri onaya sun ve [yayın kararını](#karar) kaydet. Yayın sonrası [ilk 15 dakika kontrollerini](#post-deploy-15-dakika-kontrolu) uygula.

:::caution[Komutları kendi ortamına uyarla]
Açılı ayraçlı yer tutucuları kendi değerlerinle değiştir. `<staging-db>` boş ve yalıtılmış bir hedefe geri yüklenmiş test veritabanı konteyneridir. `<app-url>` için yalnız alan adını yaz. Servis durdurma ve geri yükleme senaryolarını test ortamında çalıştır.
:::

## Bağımlılık kesintisini dene

Önce **Dene** içinde sağlıklı başlangıç durumunu kaydet. Gerçek yayında [Day 1 listesindeki](app-launch.md) sürüm, çalışma zamanı ve port kontrolleri geçmeden ilerleme.

```bash
docker compose config --quiet
docker compose ps
curl -sS -o /dev/null -w '%{http_code}\n' https://shop.example.com/readyz
curl -fsS https://shop.example.com/readyz
```

Yalnızca **Dene** içinde örnek mağazanın veritabanını durdur. Önce ve sonra aynı hazır olma adresine istek gönder.

```bash
docker compose stop postgres
curl -sS -o /dev/null -w '%{http_code}\n' https://shop.example.com/readyz
curl -fsS https://shop.example.com/readyz
echo $?
```

Bu uygulama veritabanı yokken `503` döndürür. [curl](https://curl.se/docs/manpage.html) ile `-f` kullanıldığında çıkış kodu `22` olur. Bu aşamada karar **NO-GO**. Gerçek servisin hata kodunu kendi sözleşmesinden doğrula.

```bash
docker compose start postgres
docker compose ps
curl -sS -o /dev/null -w '%{http_code}\n' https://shop.example.com/readyz
curl -fsS https://shop.example.com/readyz
```

Geri dönüşte veritabanı hazır olana kadar bekle. `200` ile birlikte yanıt gövdesini ve bilinen bir kaydı doğrula. Zorunlu kontrollerden biri hâlâ belirsizse trafiği açma.

## Zorunlu kontroller { #blocker-kesin-engel }

Bu kontrollerden biri başarısızsa veya sonucu belirsizse kullanıcı trafiğini açma. `gzip -t` sıkıştırılmış dosyanın bütünlüğünü sınar. [Geri yükleme provasını](../how-to/disaster-recovery-drill.md) boş hedefte tamamla. [Düz SQL yüklemesinde](https://www.postgresql.org/docs/17/backup-dump.html) eksik uzantı yüzünden yarıda kalan yüklemenin tablolarını başarı kanıtı sayma.

| Kontrol | Doğrulama komutu | Beklenen Sonuç |
| :------ | :------------ | :------------- |
| **Veri güvenliği** | `docker inspect <container> --format '{{range .Mounts}}{{println .Type "->" .Destination}}{{end}}'`<br>`gitleaks git --redact` | Sır dosyalarının doğru dizine bağlandığını ve yalnız ilgili hesap tarafından okunabildiğini doğrula. Depo geçmişini değerleri yazdırmadan tara ([Gitleaks](../security/secrets.md#gitleaks)). |
| **Ağ erişimi** | `sudo ufw status verbose`<br>`sudo ss -tulpn` | Yalnız giriş proxy’si için 80 ve 443 dışarı açılmalı. SSH erişimini yönetim kaynağına veya [WireGuard](../security/wireguard.md) ağına sınırla. Veritabanı ve yönetim portlarını özel ağda veya loopback üzerinde tut. |
| **Yedek ve geri yükleme** | `sudo gzip -t /var/backups/db/<backup-name>.sql.gz`<br>`docker exec <staging-db> psql -U <db_user> -d <db_name> -c 'SELECT count(*) FROM <known_table>;'` | Geri yükleme hatasız tamamlanmalı. Sayım, yedek anındaki kayıtla eşleşmeli. Uygulamadan bilinen bir kaydı da oku. |
| **TLS yenileme** | `systemctl is-enabled certbot.timer`<br>`sudo certbot certificates` | Certbot kullanılıyorsa `systemctl is-active certbot.timer` ile etkinliğini de kontrol et. Sertifika süresi geçerli olmalı. |
| **Konteyner kullanıcısı** | `docker inspect <container> --format '{{.Config.User}}'` | Çıktı boş olmamalı ve `root` veya UID `0` olmamalı. |
| **Sağlık denetimi** | `docker inspect <container> --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}'`<br>`curl -fsS https://<app-url>/healthz` | Konteyner `healthy` olmalı. Dış isteğin durum kodunu ve gövdesini beklenen yanıtla karşılaştır. |
| **Çalışma zamanı güvenliği** | `docker inspect <container> --format '{{.HostConfig.ReadonlyRootfs}} {{json .HostConfig.SecurityOpt}} {{json .HostConfig.CapDrop}}'` | `no-new-privileges` ve `cap_drop: [ALL]` uygulanmalı. Salt okunur dosya sistemine uygun olmayan servislerin yazma ihtiyacını belgele. |
| **Geri dönüş** | `docker inspect <container> --format '{{.Config.Image}}'`<br>`docker image inspect --format '{{.Id}}' <previous-image>` | Çalışan sürümü kaydet. Önceki imajın kimliğini yayın kaydıyla karşılaştır. Önceki yapılandırma ve veritabanı şemasıyla birlikte dönüşü sına. |
| **Başarısız birimler** | `systemctl --failed` | Başarısız kritik birim kalmamalı. |

## Onay gerektiren riskler { #warning-riskli-gecis }

Yalnızca zorunlu kontroller tamamlandıysa ekip sorumlusu bu bölümdeki açık riskleri kabul edebilir. Sorumluyu kaydet ve eksikleri 24 saat içinde gider.

| Kontrol | Doğrulama komutu | Beklenen Sonuç |
| :------ | :------------ | :------------- |
| **İzleme** | `curl -fsS http://localhost:9090/-/ready`<br>`curl -fsS http://localhost:9093/-/ready` | Prometheus ve Alertmanager hazır olmalı. Test alarmının sorumluya ulaştığını doğrula. |
| **Günlükler** | `docker inspect <container> --format '{{.HostConfig.LogConfig.Type}} {{json .HostConfig.LogConfig.Config}}'`<br>`logrotate -d /etc/logrotate.conf` | Günlük sürücüsünü ve boyut sınırlarını doğrula. Host üzerinde logrotate kullanılıyorsa denetim geçmeli. |
| **Yük testi** | `wrk --latency -t2 -c50 -d30s https://<app-url>/healthz` | Yalnız izinli yük testi ortamında çalıştır. P99 gecikmesi ve hata oranı anlaşılmış sınırları aşmamalı. |
| **Bağımlılık kesintisi** | Yalıtılmış test ortamında kesinti provası ve `curl -fsS https://<app-url>/readyz` | Veritabanı yokken uygulama kapanmadan kontrollü hata yanıtı vermeli. |
| **Disk / Inode** | `df -h /`<br>`df -i /` | Disk ve inode kullanımı alarm eşiğinin altında kalmalı. |
| **İstek sınırları** | `curl -I https://<app-url>`<br>`sudo nginx -T \| rg 'limit_req\|limit_conn'` | Yapılandırma satırlarını ve yalıtılmış ortamda sınır aşıldığında verilen yanıtı doğrula ([Nginx Rate Limit & WAF](../recipes/nginx.md#waf)). |
| **İmaj taraması** | `trivy image <image:tag>` | Bilinen HIGH/CRITICAL açıklar yönetilmiş veya kabul edilmiş olmalı. ([Trivy](../security/trivy.md)) |

## İyileştirme alanları { #good-to-have-iyilestirme }

| Kontrol | Doğrulama komutu | Beklenen Sonuç |
| :------ | :------------ | :------------- |
| **CDN** | `curl -I https://<app-url>/assets/app.js` | Sağlayıcının önbellek başlıklarını ve geçerlilik süresini incele. Tek başına `Server` başlığı önbellek kanıtı sağlamaz. |
| **CI/CD** | `gh workflow list`<br>`gh run list --limit 5` | Dağıtım işini, commit kimliğini ve son çalışmanın sonucunu eşleştir. |
| **Kılavuzlar** | `rg -n --glob '!prod-ready.md' 'TODO\|TBD\|FIXME' docs/runbooks docs/how-to docs/checklists` | Kritik runbook/checklist sayfalarında açık TODO kalmamalı. |
| **Sürüm kaydı** | `git log --oneline -n 5` | Son commit kimliğini dağıtım kaydıyla eşleştir. |
| **Güvenlik denetimi** | `lynis audit system --quick`<br>`sudo auditctl -l` | Kritik bulguları incele. Sunucu ([Lynis](../security/lynis.md)), Docker CIS ([Docker Bench](../security/docker-bench.md)) ve değişiklik takibi ([auditd](../security/auditd.md)) doğrulanmış olmalı. |

---

## Yayından sonraki ilk 15 dakika { #post-deploy-15-dakika-kontrolu }

Bu kontrolleri yayından hemen sonra ve ilk 15 dakika içinde tekrarla. Hata oranı veya gecikme kabul sınırını aşarsa yayını durdur ve sınanmış geri dönüş planını uygula.

```bash
systemctl --failed
uptime
free -h
df -h
df -i
docker compose ps
curl -fsS https://shop.example.com/readyz
```

Ölçümleri yayın öncesi değerlerle karşılaştır. [Sunucu sağlık kontrolü](../scripts/library/health-check.md) başarılı olsa bile uygulama isteğindeki hatayı ayrı değerlendir.

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| **Canlı Trafik** | `curl -fsS https://<app-url>/healthz` | Uygulama erişilebilir kalmalı. |
| **Uygulama günlükleri** | `docker logs <container> --tail 100` | Tekrarlanan başlatma, şema veya yapılandırma hatası olmamalı. Ham günlükleri paylaşma. |
| **Proxy günlükleri** | `sudo tail -n 100 /var/log/nginx/access.log` | 5xx patlaması görünmemeli. |
| **Konteyner durumu** | `docker ps --format 'table {{.Names}}\t{{.Status}}'` | Ana servisler `Up` ve sağlıklı görünmeli. |
| **Sunucu yükü** | `uptime`<br>`free -h` | Yük ortalamasını ve kullanılabilir belleği yayın öncesi değerlerle karşılaştır. |

---

## Karar

Yayın kaydına UTC zamanını, imaj kimliğini, şema sürümünü, son başarılı [geri yükleme provasını](../scripts/library/restore.md), hata oranını ve geri dönüş sorumlusunu yaz. Açık her riske sorumlu ve kapanış zamanı ekle. Sırları ve ham yapılandırmayı kayda taşıma.

| Durum          | Karar               | İmza/Onay |
| :------------- | :------------------ | :-------- |
| Zorunlu kontrol eksik veya risk onaysız | **NO-GO** | Yayını durdur |
| Zorunlu kontroller geçti, kalan riskler onaylı | **GO with Risk** | Ekip sorumlusu |
| Zorunlu kontroller geçti, açık risk yok | **GO** | Yayın mühendisi |
