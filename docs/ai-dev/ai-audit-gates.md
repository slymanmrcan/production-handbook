# AI Denetim Kapıları (Audit Gates) 🛡️

AI ile üretilen uygulama kodunu, altyapı ayarlarını ve betikleri yayına almadan önce otomatik kontrolleri çalıştırın. Sonuçları değişikliği inceleyen kişiyle birlikte değerlendirin.

---

## Kapı 1 — Güvenlik ve dış erişim

Bir kontrol başarısızsa birleştirmeyi ve yayını durdurun. Gerçek ortamda yayındaki dosyalar, profiller ve değişkenlerle `docker compose config --quiet` çalıştırın. Ardından [birleştirilmiş yapılandırmadan](https://docs.docker.com/reference/cli/docker/compose/config/) yalnızca gerekli alanları seçin. Ham çıktıyı günlüklere kaydetmeyin.

| Kontrol | Ne Aranır? | Doğrulama Komutu |
| :--- | :--- | :--- |
| **Gizli bilgiler** | Kod, imaj katmanları, derleme girdileri ve Git geçmişini inceleyin. Ham değerleri çıktıya yazdırmayın. | `gitleaks git --staged --redact` ve `gitleaks git --redact` |
| **Portlar** | Dışarıya yalnız giriş proxy'sinin 80 ve 443 portları açılabilir. İç servisleri özel ağda tutun. Gerekiyorsa yalnız `127.0.0.1` üzerinden yayımlayın. | `docker compose config --format json \| jq '.services \| map_values(.ports)'` |
| **Çalışma yetkisi** | Son imajda ve çalışan konteynerde kullanıcıyı doğrulayın. Root, `privileged: true` ve `network_mode: host` kullanmayın. | `docker compose config --format json \| jq '.services \| map_values({user,privileged,network_mode})'` ve `docker inspect -f '{{.Config.User}}' <container>` |
| **Güvenlik duvarı ve SSH** | SSH sözdizimini ve etkin değerleri ayrı kontrol edin. Yönetim erişimi kısıtlı olmalı. | `sudo sshd -t && sudo sshd -T` ve `sudo ufw status verbose` |
| **İndirilen dosyalar** | Uzak içeriği doğrudan kabuğa aktarmayın. Kaynak ve imzayı doğrulayın. Arama yalnızca inceleme başlangıcıdır. | `rg -l '(curl\|wget).*\x7c\s*(ba)?sh' .` |

---

### Engelleyici bulguyu deneyin

Dene içinde yalnız Git indeksinde bir eğitim işaretçisi vardır. İki işlemi bağladığınızda ilk hata ikinci işlemi durdurmalıdır.

```bash
gitleaks git --staged --redact && docker compose config --quiet
echo $?
gitleaks git --redact
```

İlk komutun kodu sıfırdan farklıdır. Geçmiş taraması başarılı olsa da karar **NO-GO** kalır. [Uygulama sözleşmesindeki](app-contracts.md) gibi dosyayı düzeltin, yeniden indekse ekleyin ve aynı denetimleri tekrarlayın. Dene gerçek bir Git deposunu taramaz.

## Kapı 2 — Yapılandırma ve sözdizimi

Her dosyayı hedef ortamın araç sürümüyle denetleyin.

| Dosya Türü | Zorunlu Doğrulama Komutu | Beklenen Sonuç |
| :--- | :--- | :--- |
| **Docker Compose** | `docker compose config --quiet` | Exit code `0`, uyarı/hata yok. |
| **Nginx Config** | `sudo nginx -t` (veya `docker exec <nginx> nginx -t`) | `syntax is ok` ve `test is successful`. |
| **SSH Config** | `sudo sshd -t` | Çıktısız başarı ve çıkış kodu `0`. |
| **Bash Script** | `bash -n script.sh && shellcheck script.sh` | Sözdizimi hatası veya kritik ShellCheck uyarısı yok. |
| **Systemd Unit** | `systemd-analyze verify /etc/systemd/system/<unit>.service` | Kritik hata yok. |

---

## Kapı 3 — Operasyonel Dayanıklılık Denetimi (Warning / Go-No-Go)

Normal çalışmanın yanında bağımlılık kesintisini ve geri dönüşü de sınayın.

- **Idempotency (Scriptler):** Script ikinci kez çalıştırıldığında hata vermeden, mevcut config'i bozmadan tamamlanıyor mu?
- **Rollback Planı:** Deploy veya migration bozulursa hedeflenen kurtarma süresinde geri dönüş prova edildi mi?
- **Kaynak & Log Sınırları:** `memory`, `cpus`, `pids_limit` ve `logging.options` (`max-size`, `max-file`) tanımlı mı?
- **Healthcheck & Timeout:** Reverse proxy timeout'ları ve container healthcheck süreleri gerçekçi mi?
- **Dependency Pinning:** `latest` yerine sabit imaj/paket sürümü kullanılmış mı?

---

## Kapı 4 — Yapay Zeka Halüsinasyon Kontrolleri

AI ile altyapı/sunucu kodu üretirken en sık görülen 5 halüsinasyon tipi:

1. **Var olmayan CLI flag'i / config direktifi:** Üretilen flag'i mutlaka `--help` veya `man` ile doğrula.
2. **Eski sürüm sözdizimi:** `docker-compose` (v1), `version: "3.8"` (artık gereksiz), deprecated Nginx `ssl on;` veya eski systemd direktifleri.
3. **Yanlış dosya yolu:** Ubuntu/Debian'da `/etc/ssh/sshd_config.d/`, `/etc/nginx/sites-available/`, `/etc/sysctl.d/` yollarının dağıtımla uyumlu olduğunu kontrol et.
4. **Sessizce çalışan ama güvenlik kıran "fix":** Hata alınca `chmod 777`, `chown -R root`, `iptables -F` veya `TLS verify skip` önerilerini doğrudan reddet.
5. **Eksik servis reload/restart:** Config yazılıp servis test edilmeden restart edilmesi (her zaman önce test, sonra reload).

---

## Hızlı Karar Özeti

- **Kapı 1 veya Kapı 2'de tek kırmızı varsa:** **NO-GO** — düzeltilmeden merge/deploy yapılmaz.
- **Kapı 1 & 2 yeşil, Kapı 3 tamamlandıysa:** [App Launch](../checklists/app-launch.md) ve [Go / No-Go Decision Matrix](../checklists/prod-ready.md) ile canlıya çıkış onayı verilir.
