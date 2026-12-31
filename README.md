# Sunucu Kurulum El Kitabı

Ubuntu ve Debian sunucularını ilk SSH bağlantısından HTTPS yayınına kadar hazırlayın. Komutları tarayıcıda deneyin, arıza teşhisini çalışın ve öğrendiklerinizi uygulamalı sınavlarda sınayın.

## 📖 Dokümantasyon

**Canlı Site:** [https://slymanmrcan.github.io/production-handbook/](https://slymanmrcan.github.io/production-handbook/)

## İlk deneme

1. [Ana sayfada](https://slymanmrcan.github.io/production-handbook/) **Kendini dene** alanına `swapon` yazın. Swap terminalinde `free -h` ile başlayın.
2. Bir rehberde **Dene** ile kod bloğunu, **Adım adım** ile ilgili dersi açın. Ana sayfadaki **İlerlemeyi taşı** seçeneği ders kayıtlarını bir JSON dosyasıyla başka tarayıcıya aktarır.
3. **Sunucuyu HTTPS ile yayına al** sınavında SSH, UFW, Docker Compose, Nginx ve TLS kontrollerini tamamlayın. **Rastgele arızayı çöz** sınavında iki bulgu toplayın, doğru müdahaleyi seçin ve servisin düzeldiğini doğrulayın.

Sanal terminal tarayıcıda çalışır. Gerçek sunucuya veya bulut hesabına bağlanmaz. Gerçek anahtar ya da parola girmeyin. Sınav denemeleri ve sanal dosyalar sayfa yenilendiğinde silinir.

## 🎯 Özellikler

- **Etkileşimli rehberler** — 157 rehberde sanal terminal, 184 senaryo ve 1.105 adım. AWS, Google Cloud ve Oracle Cloud örnekleri oturum ve kaynak durumunu takip eder.
- **Net Kurulum Akışı (Day 0 → Day 1 → Day 2):** Sıfırdan canlıya tek yol haritası ve doğrulama kapıları.
- **Güvenlik Odaklı:** Zorunlu baseline (SSH, UFW, Fail2Ban, Docker Gateway) + 15 katmanlı derin savunma.
- **AI-Based Development Katmanı:** AI destekli kodlama yaparken altyapı bağlamı, uygulama-sunucu kontratları, denetim kapıları ve hazır `AGENTS.md` şablonları.
- **Otomasyon & Operasyon:** Idempotent Bash script kütüphanesi, üretim reçeteleri, runbook'lar ve troubleshooting rehberleri.

## 🚀 Hızlı Başlangıç

```bash
# Repoyu klonla
git clone https://github.com/slymanmrcan/production-handbook.git
cd production-handbook

# Kurulum (Node.js 24 önerilir)
npm ci

# Yerel önizleme
npm run dev

# Senaryo ve terminal testleri
npm test

# Üretim derlemesi, bağlantı ve komut kapsamı
npm run build
npm run test:inline

# Yalıtılmış Ubuntu ve Debian testleri (Docker gerekir)
npm run test:linux
```

Yerel rehber `http://localhost:4321/production-handbook/` adresinde açılır. İçerik, navigasyon ve yayın ayrıntıları için [Geliştirme rehberine](DEVELOPMENT.md) bakın.

## 📝 Katkıda Bulunma

1. Fork edin
2. Feature branch oluşturun (`git checkout -b feature/amazing-feature`)
3. Değişiklikleri `AGENTS.md` kurallarına uygun şekilde commit edin
4. Push edin (`git push origin feature/amazing-feature`)
5. Pull Request açın

## 📄 Lisans

Proje kodu, Bash betikleri ve yapılandırma örnekleri [MIT](LICENSE) lisanslıdır. Özgün rehberler ve eğitim metinleri [CC BY 4.0](LICENSE-DOCS.md) kapsamındadır. Üçüncü taraf içeriklerin kendi lisansları geçerlidir.

## 🔗 Bağlantılar

- [Canlı Dokümantasyon](https://slymanmrcan.github.io/production-handbook/)
- [GitHub Repository](https://github.com/slymanmrcan/production-handbook)
