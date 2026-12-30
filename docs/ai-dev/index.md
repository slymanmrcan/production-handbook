# AI ile geliştirme

Önce uygulamanın hangi ağdan istek alacağını, kimin çalıştıracağını ve hangi veriye erişebileceğini yazın. Ardından üretilen yapılandırmayı hem dosya üzerinde hem çalışan sistemde sınayın.

## İncelemede nelere bakılır?

| İncelenecek öneri | Production Riski | Bu Handbook'taki Standart |
| :--- | :--- | :--- |
| Gereksiz host portları | Docker yönlendirmesi UFW giriş kurallarından önce uygulanabilir. | [Özel ağlar ve loopback](../security/docker-gateway.md) |
| Değişken imaj etiketi veya root kullanıcısı | Aynı yapı farklı imajlar üretebilir. Gereksiz yetkiler ihlalin etkisini artırabilir. | Sürümü sabitleyin ve yetkisiz kullanıcıyla çalıştırın. |
| `.env` içine secret gömme veya repo'ya commit | Credential sızıntısı. | File-based secrets / izole runtime env. |
| Healthcheck, log limiti ve CPU/RAM limiti yok | Memory leak veya sonsuz log host'u kilitler. | Zorunlu `/healthz`, `json-file` rotate, `limits`. |
| `chmod 777` veya `ufw disable` ile hızlı çözüm | Güvenlik katmanlarının sessizce çökmesi. | En az yetki prensibi + doğrulanabilir config. |

---

## Bu Bölümdeki Belgeler

1. **[Altyapı Bağlamı (AI Ne Bilsin?)](infra-context.md)**  
   AI ile kodlama yaparken sunucunun topolojisi, port aralıkları, ağ izolasyonu, TLS ve loglama kurallarının tek sayfalık özeti.
2. **[Uygulama-Sunucu Kontratı](app-contracts.md)**  
   AI'ın ürettiği `.NET`, `React`, `Node/Python`, `PostgreSQL` ve `Redis` servislerinin bu sunucuda sorunsuz çalışması için uyması gereken teknik sözleşme.
3. **[AI Denetim Kapıları (Audit Gates)](ai-audit-gates.md)**  
   AI üretimi kod, Dockerfile, `docker-compose.yml`, Nginx config veya bash script canlıya çıkmadan önce geçmesi gereken zorunlu kontrol listesi.
4. **[Hazır Context / Rule Şablonları](context-templates.md)**  
   Yeni bir yazılım reposundaki `AGENTS.md` veya proje kurallarına kopyalanıp yapıştırılabilecek hazır altyapı bağlam blokları.
5. **[AI ile Altyapı & Ops Çalışma Rehberi](prompt-and-review-playbook.md)**  
   Konfigürasyon yazdırırken, log okuturken veya arıza çözerken AI'a hangi çıktıları nasıl verip sonuçları nasıl doğrulayacağınız.

---

## Çalışma Prensibi (3 Kural)

**Dene** içinde örnek mağazanın servislerini ve ağ sınırını doğrulayın.

```bash
docker compose config -q
docker compose config --services
docker compose exec proxy getent hosts api
docker compose exec proxy getent hosts postgres
docker compose exec api getent hosts postgres
```

Proxy API'yi bulmalı, PostgreSQL adını çözememelidir. API ise PostgreSQL'e ait adresi görebilmelidir. İsim çözümleme tek başına bağlantı veya kimlik doğrulama kanıtı sağlamaz. Gerçek ağ üyeliklerini ve portları [Docker Gateway](../security/docker-gateway.md) rehberiyle karşılaştırın. Beklenmeyen erişimde yayını durdurun ve son onaylı ağ tanımına dönün.

1. **Bağlamı Baştan Ver:** AI'a kod veya konfigürasyon yazdırmadan önce projenin deploy edileceği sunucu kontratını ([infra-context.md](infra-context.md)) proje kurallarına ekle.
2. **Güvenme, Doğrula:** AI'ın ürettiği her infra çıktısı (`sshd_config`, `nginx.conf`, `docker-compose.yml`, `Dockerfile`, `.sh`) mutlaka sentaks ve güvenlik kontrolünden ([ai-audit-gates.md](ai-audit-gates.md)) geçer.
3. **Sırrı Paylaşma, Yapıyı Paylaş:** Prompt veya context içine gerçek şifre, private key, token veya müşteri verisi konmaz; sadece şema, config yapısı ve anonimleştirilmiş log verilir.
