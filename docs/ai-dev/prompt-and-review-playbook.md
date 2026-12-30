# AI ile Altyapı & Ops Çalışma Rehberi 🛠️

AI'ı yalnızca uygulama kodu yazarken değil; sunucu konfigürasyonu hazırlarken, log analizi yaparken ve arıza teşhis ederken (troubleshooting) doğru kullanmak hız kazandırır. Yanlış kullanmak ise zaman kaybı ve güvenlik açığı üretir.

---

## 1. AI'a Bilgi Verirken (Redaction & Sinyal Kuralları)

Örneğin dört yerel olayda iki adet 504 yanıtı yaklaşık 30 saniyede oluştuysa bunu gözlem olarak kaydedin. Eşleşen proxy süresi bir hipotez oluşturur. Bağımlılık süreleriyle hipotezi sınayın. `jq -r '.status' events.jsonl | sort | uniq -c` ile örnek sayısını denetleyin. Ham kimlik ve müşteri alanlarını paylaşmayın.

### Asla Paylaşılmayacaklar
- Private SSH key'ler, TLS private key'ler (`.key`, `.pem`)
- Gerçek veritabanı şifreleri, API token'ları, `.env` değerleri
- Kişisel müşteri verisi (PII) içeren ham veritabanı dump'ları veya request payload'ları

### Paylaşılması Gereken Yüksek Sinyalli Çıktılar
"Sunucu çalışmıyor" veya "Nginx hata veriyor" demek yerine aşağıdaki yapılandırılmış çıktıları (hassas alanları maskeleyerek) verin:

| Problem Türü | AI'a Verilecek Komut Çıktısı |
| :--- | :--- |
| **Port / Bağlantı Hatası** | `ss -lntup`, `ufw status verbose`, ilgili Nginx server block |
| **Container Çöküyor / Healthy Değil** | `docker ps -a`, `docker logs <container> --tail 100`, `docker inspect <container> --format '{{.State.Status}}'` |
| **Sistem Yavaş / OOM / Disk** | `uptime`, `free -h`, `df -h`, `df -i`, `dmesg -T \| grep -i oom \| tail -n 20` |
| **Servis Başlamıyor** | `systemctl status <service> --no-pager`, `journalctl -u <service> -n 50 --no-pager` |
| **TLS / Reverse Proxy** | `nginx -t`, `curl -fsS https://<domain>/healthz`, `certbot certificates` |

---

## 2. Etkili Çalışma Desenleri

### Desen A — Konfigürasyon Üretme
AI'dan config isterken 4 şeyi birlikte isteyin:
1. Hedef ortam (Ubuntu 24.04, Nginx, Docker Compose v2)
2. Kısıtlar ([infra-context.md](infra-context.md) kuralları: non-root, `127.0.0.1`, log limiti)
3. Doğrulama komutu (`sudo nginx -t`, `docker compose config --quiet`)
4. Geri alma adımı (önce yedek al, hata olursa geri dön)

### Desen B — Runbook ile Arıza Teşhisi
Bir olay anında önce ilgili [Runbook](../runbooks/index.md) sayfasındaki ilk 3 teşhis komutunu çalıştırıp çıktısını AI'a verin; AI'dan **kök neden hipotezi + salt-okunur doğrulama komutu** isteyin. Yazma/silme/restart içeren komutları doğrulama yapmadan uygulamayın.

### Desen C — PR / Config İncelemesi (Second Pair of Eyes)
Kendi yazdığınız veya başka bir AI oturumunun ürettiği `Dockerfile` / `docker-compose.yml` / Nginx config'i için [AI Denetim Kapıları](ai-audit-gates.md) maddelerine göre denetim yaptırın:
- *"Bu `docker-compose.yml` dosyasını UFW bypass, non-root, resource limit, secret yönetimi ve graceful shutdown açısından denetle; sadece gerçek riskleri listele."*

---

## 3. Değişikliği doğrulayın ve gerektiğinde geri alın

Dene içinde Nginx'in ana dosyasını yedekleyin. Gerçek sunucuda değişecek dosyaları belirleyin ve içerikleri gizli kalacak biçimde yeni bir yedek adı seçin. `cp -n` mevcut yedeği güncellemez.

```bash
sudo cp -n /etc/nginx/nginx.conf /root/nginx.conf.before
sudo cat /root/nginx.conf.before
sudo nano /etc/nginx/nginx.conf
```

Yalnız sanal dosyada `events` sözcüğünü bozup kaydedin. Dene sadece başlangıç dosyasını tanır ve değişen yapılandırmayı doğrulanmış saymaz. Gerçek [Nginx](https://nginx.org/en/docs/control.html) sözdizimi ve dosya erişimi denetimlerini kendi ortamında yapar.

```bash
sudo nginx -t && sudo systemctl reload nginx
systemctl is-active nginx
```

Test başarısız olursa yükleme yapılmaz. Önceki servis hâlâ çalışabilir. Başlangıç dosyasını geri yükleyip aynı denetimi yeniden çalıştırın.

```bash
sudo cp /root/nginx.conf.before /etc/nginx/nginx.conf && sudo nginx -t && sudo systemctl reload nginx
systemctl is-active nginx
curl -fsS http://127.0.0.1/healthz
```

Son istekte örnek sunucu `ok` döndürür. Gerçekte ayrıca dış HTTPS adresini ve uygulamanın hazır olma yanıtını doğrulayın.

> **Kural:** SSH (`sshd_config`) veya Firewall (`ufw`) değişikliğinde mevcut SSH oturumunu kapatmadan **ikinci bir terminalden** bağlantıyı test etmeden işlemi bitmiş saymayın. (Acil durum: [SSH Lockout Runbook](../runbooks/ssh-lockout.md))
