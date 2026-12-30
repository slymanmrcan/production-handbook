# Canlıya geçiş kontrol listesi { #go-no-go-decision-matrix }

Trafiği açmadan önce zorunlu kontrolleri tamamla, varsa riskleri onaya sun ve [yayın kararını](#karar) kaydet. Yayın sonrası [ilk 15 dakika kontrollerini](#post-deploy-15-dakika-kontrolu) uygula.

:::caution[Komutları kendi ortamına uyarla]
Açılı ayraçlı yer tutucuları kendi değerlerinle değiştir. `<staging-db>` boş ve yalıtılmış bir hedefe geri yüklenmiş test veritabanı konteyneridir. `<app-url>` için yalnız alan adını yaz. Servis durdurma ve geri yükleme senaryolarını test ortamında çalıştır.
:::

## Bağımlılık kesintisini dene

Yalnızca **Dene** içinde örnek mağazanın veritabanını durdur. Önce ve sonra aynı hazır olma adresine istek gönder.

```bash
curl -fsS https://shop.example.com/readyz
docker compose stop postgres
curl -fsS https://shop.example.com/readyz
docker compose start postgres
docker compose ps
curl -fsS https://shop.example.com/readyz
```

Bu uygulama veritabanı yokken `503` döndürür. Geri dönüşte veritabanı hazır olana kadar bekle. Son istek başarılı olmadan yayına devam etme. Gerçek servisin hata kodunu kendi sözleşmesinden doğrula.

## Zorunlu kontroller { #blocker-kesin-engel }

Bu kontrollerden biri başarısızsa veya sonucu belirsizse kullanıcı trafiğini açma. `gzip -t` sıkıştırılmış dosyanın bütünlüğünü sınar. [Geri yükleme provasını](../how-to/disaster-recovery-drill.md) boş hedefte tamamla. Eksik uzantı yüzünden yarıda kalan yüklemenin tablolarını başarı kanıtı sayma.

| Kontrol | Doğrulama komutu | Beklenen Sonuç |
| :------ | :------------ | :------------- |
| **Data Security** | `docker inspect <container> --format '{{range .Mounts}}{{println .Type "->" .Destination}}{{end}}'`<br>`gitleaks git --redact` | Secret'ler file/volume mount olarak görünmeli; ortam ayarlarını değerleri yazdırmadan kaynağında incele ve repo geçmişinde sızıntı olmamalı ([Gitleaks](../security/secrets.md#gitleaks)). |
| **Firewall** | `sudo ufw status verbose`<br>`sudo ss -tulpn` | Sadece 80/443/SSH (tercihen yalnızca [WireGuard](../security/wireguard.md) üzerinden) açık olmalı; DB ve admin portları localhost veya internal network ile sınırlı kalmalı. |
| **Yedek ve geri yükleme** | `gzip -t /var/backups/db/<latest>.sql.gz`<br>`docker exec <staging-db> psql -U <db_user> -d <db_name> -c 'SELECT count(*) FROM <known_table>;'` | Geri yükleme hatasız tamamlanmalı. Sayım, yedek anındaki kayıtla eşleşmeli. Uygulamadan bilinen bir kaydı da oku. |
| **SSL** | `systemctl is-enabled certbot.timer`<br>`certbot certificates` | Certbot kullanılıyorsa `systemctl is-active certbot.timer` ile etkinliğini de kontrol et. Sertifika süresi geçerli olmalı. |
| **Non-Root** | `docker inspect <container> --format '{{.Config.User}}'` | Çıktı boş olmamalı ve `root` veya UID `0` olmamalı. |
| **Health Endpoint** | `docker inspect <container> --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}'`<br>`curl -fsS https://<app-url>/healthz` | Container `healthy` olmalı ve dış health endpoint başarılı dönmeli. |
| **Runtime Hardening** | `docker inspect <container> --format '{{.HostConfig.ReadonlyRootfs}} {{json .HostConfig.SecurityOpt}} {{json .HostConfig.CapDrop}}'` | En azından riskli servislerde read-only rootfs, `no-new-privileges` ve capability düşürme görünmeli. |
| **Geri dönüş** | `docker inspect <container> --format '{{.Config.Image}}'`<br>`docker image inspect --format '{{.Id}}' <previous-image>` | Çalışan sürümü kaydet. Önceki imajın kimliğini yayın kaydıyla karşılaştır. Önceki yapılandırma ve veritabanı şemasıyla birlikte dönüşü sına. |
| **Failed Units** | `systemctl --failed` | Kritik servis tarafında failed unit görünmemeli. |

## Onay gerektiren riskler { #warning-riskli-gecis }

Yalnızca zorunlu kontroller tamamlandıysa ekip sorumlusu bu bölümdeki açık riskleri kabul edebilir. Sorumluyu kaydet ve eksikleri 24 saat içinde gider.

| Kontrol | Doğrulama komutu | Beklenen Sonuç |
| :------ | :------------ | :------------- |
| **Monitoring** | `curl -fsS http://localhost:9090/-/ready`<br>`curl -fsS http://localhost:9093/-/ready` | Prometheus ve Alertmanager hazır dönmeli; alarm yolu sessiz olmamalı. |
| **Logs** | `docker inspect <container> --format '{{.HostConfig.LogConfig.Type}} {{json .HostConfig.LogConfig.Config}}'`<br>`logrotate -d /etc/logrotate.conf` | Log driver ve rotate ayarı görünmeli; logrotate dry-run hata vermemeli. |
| **Performance** | `wrk --latency -t2 -c50 -d30s https://<app-url>/healthz` | Hedef yükte P99 latency hedefi karşılanmalı; hata oranı kabul edilebilir seviyede kalmalı. |
| **Fallbacks** | Yalıtılmış test ortamında kesinti provası ve `curl -fsS https://<app-url>/readyz` | Staging ortamında DB yokken kullanıcıya kontrollü hata/bakım cevabı dönmeli; uygulama crash olmamalı. |
| **Disk / Inode** | `df -h /`<br>`df -i /` | Disk ve inode kullanımı alarm eşiğinin altında kalmalı. |
| **Rate Limit / Abuse Guard** | `curl -I https://<app-url>`<br>`nginx -T \| rg 'limit_req\|limit_conn'` | Public girişte temel abuse/rate-limit ve gerekiyorsa WAF katmanı görünmeli ([Nginx Rate Limit & WAF](../recipes/nginx.md#waf)). |
| **Image Scan** | `trivy image <image:tag>` | Bilinen HIGH/CRITICAL açıklar yönetilmiş veya kabul edilmiş olmalı. ([Trivy](../security/trivy.md)) |

## İyileştirme alanları { #good-to-have-iyilestirme }

| Kontrol | Doğrulama komutu | Beklenen Sonuç |
| :------ | :------------ | :------------- |
| **CDN** | `curl -I https://<app-url>/assets/app.js` | `server`, `cf-cache-status`, `x-cache` gibi CDN/cache header'ları görünmeli. |
| **CI/CD** | `gh workflow list`<br>`gh run list --limit 5` | Deploy pipeline tanımlı olmalı ve son koşuların durumu görülebilmeli. |
| **Docs** | `rg -n 'TODO\|TBD\|FIXME' docs/runbooks docs/how-to docs/checklists` | Kritik runbook/checklist sayfalarında açık TODO kalmamalı. |
| **Change Record** | `git log --oneline -n 5` | Release'e giren commit seti izlenebilir olmalı. |
| **Security Baseline** | `lynis audit system --quick`<br>`sudo auditctl -l \| head` | Ağır kritik bulgu görünmemeli; host ([Lynis](../security/lynis.md)), Docker CIS ([Docker Bench](../security/docker-bench.md)) ve değişiklik takibi ([auditd](../security/auditd.md)) doğrulanmış olmalı. |

---

## Yayından sonraki ilk 15 dakika { #post-deploy-15-dakika-kontrolu }

Bu kontrolleri yayından hemen sonra ve ilk 15 dakika içinde tekrarla. Hata oranı veya gecikme kabul sınırını aşarsa yayını durdur ve sınanmış geri dönüş planını uygula.

| Kontrol | Komut | Beklenen Sonuç |
| :------ | :---- | :------------- |
| **Canlı Trafik** | `curl -fsS https://<app-url>/healthz` | Uygulama erişilebilir kalmalı. |
| **App Logs** | `docker logs <container> --tail 100` | Crash loop, migration hatası veya secret/config hatası görünmemeli. |
| **Proxy Logs** | `sudo tail -n 100 /var/log/nginx/access.log` | 5xx patlaması görünmemeli. |
| **Container Durumu** | `docker ps --format 'table {{.Names}}\t{{.Status}}'` | Ana servisler `Up` ve sağlıklı görünmeli. |
| **Host Load** | `uptime`<br>`free -h` | Anormal load veya bellek baskısı görünmemeli. |

---

## Karar

| Durum          | Karar               | İmza/Onay |
| :------------- | :------------------ | :-------- |
| Zorunlu kontrol eksik veya risk onaysız | **NO-GO** | Yayını durdur |
| Zorunlu kontroller geçti, kalan riskler onaylı | **GO with Risk** | Ekip sorumlusu |
| Zorunlu kontroller geçti, açık risk yok | **GO** | Yayın mühendisi |
