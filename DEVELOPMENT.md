# Geliştirme Rehberi (Repository Development Guide)

Bu dosya, **Sunucu Kurulum El Kitabı** reposunun kendisini geliştirmek, bakımını yapmak ve yeni doküman/tasarım eklemek için teknik referanstır.

> **AI Agent'lar için:** Önce [`AGENTS.md`](AGENTS.md) dosyasındaki temel kuralları okuyun; build, versiyon sınırları, CSS bileşenleri ve CI/CD detayları için bu dosyayı referans alın.

---

## 1. Ortam

CI Node.js 24 kullanır. Kurulum için Node.js en az `22.23.4` olmalıdır. Astro ve Starlight sürümleri [`package-lock.json`](package-lock.json) ile kilitlenir.

## 2. Yerel geliştirme

```bash
npm ci
npm run dev
npm test
npm run build
npm run test:inline
npm run test:linux
npm run preview
```

Geliştirme sunucusu rehberi `http://localhost:4321/production-handbook/` adresinde açar. `npm run build` statik çıktıyı üretir ve dahili bağlantıları, başlık bağlantılarını ve yan menü kapsamını kontrol eder. Yayınlanmış aramayı yerelde denemek için derlemeden sonra `npm run preview` kullanın.

---

## 3. Hedef Altyapı Versiyon Matrisi (İçerik Standartları)

Dokümanlarda, reçetelerde ve şablonlarda tutarlılık için aşağıdaki hedef sürümler baz alınır:

| Katman | Hedef / Minimum Sürüm | Yasaklı / Eski Desenler |
| :--- | :--- | :--- |
| **OS** | Ubuntu `24.04 LTS` / `22.04 LTS`, Debian `12` | Ubuntu 18.04/20.04, deprecated `ifconfig`/`apt-key` |
| **Container** | Docker Engine + **Compose v2** (`docker compose`) | `docker-compose` (v1), `:latest` imaj etiketleri |
| **Networking** | UFW + Docker Gateway (`expose` veya `127.0.0.1:P:P`) | Çıplak `ports: ["PORT:PORT"]` (UFW'yi bypass eder) |
| **Reverse Proxy** | Nginx (TLS 1.2/1.3) veya Traefik v3 | HTTP-only prod config, `nginx -t` olmadan restart |
| **Database / Cache** | PostgreSQL `16`, MariaDB `11`, Redis `7` | Public bind (`0.0.0.0`) |
| **Runtime** | .NET `8` / `9`, Node `20` / `22 LTS` | Root user ile çalışan container |
| **Bash Scripts** | `set -Eeuo pipefail`, idempotent | `curl ... \| sh` |

---

## 4. Dizin Sınırları & Dokunulmaması Gerekenler

- **`docs/`**: Yalnızca canlı sitede yayınlanacak son kullanıcı dokümanları bulunur. Repo-içi geliştirme dosyaları (`AGENTS.md`, `DEVELOPMENT.md`, `requirements.txt`) **repo kökünde** tutulur.
- [`src/navigation.mjs`](src/navigation.mjs) tüm sayfalarda görünen bölüm ağacını ve okuma sırasını tanımlar. Yeni rehberleri ilgili bölüme ekleyin.
- **`docs/android/`**: Ayrı ve korunan Android yayınlama dokümantasyonudur. Silinmez, bozulmaz ve İngilizce olarak korunur.
- **`dist/`**: `npm run build` statik çıktısıdır. Kaynak dosyalar üzerinden güncellenir.
- **`engine-readme.md`**: İç ticari/SaaS planıdır (`.gitignore` içinde). Public dokümanlara taşınmaz.
- **`docs/ai-dev/`**: Altyapı standartları, port stratejisi veya güvenlik baseline'ı değiştiğinde `infra-context.md`, `app-contracts.md` ve `context-templates.md` aynı değişiklikte güncellenmelidir.

---

## 5. Dil, Ton & Sayfa Şablonu

- **Dil Politikası:**
  - Ana dokümantasyon: **Türkçe** (teknik terimler, CLI komutları, dosya yolları ve config anahtarları İngilizce).
  - `docs/android/`: **İngilizce**.
- **Ton:** Senior SRE seviyesinde, doğrudan, gereksiz giriş/dolgu cümlesi olmadan aksiyon odaklı.
- **Zorunlu Doğrulama Adımı:** Her kurulum/konfigürasyon rehberi somut bir **Doğrulama (Verify)** bölümü içermelidir (`sshd -t`, `nginx -t`, `ss -tulpn`, `docker compose ps`, `curl -I` vb.).

---

## 6. Markdown ve site tasarımı

- Rehberleri `docs/` içinde tutun. Starlight sayfa başlığını frontmatter içindeki `title` alanından veya belgenin ilk H1 başlığından alır.
- Aynı klasördeki sayfaları `[Bağlantı](sayfa.md)` biçiminde bağlayın. Bölüme bağlantı verirken mevcut Markdown dosya yoluna `#başlık` ekleyin.
- Uyarılar için Starlight’ın `:::note`, `:::tip` ve `:::caution` kutularını kullanın. Katlanabilir içerik için `<details>`, sekmeler için MDX içinde `Tabs` ve `TabItem` kullanın.
- Diyagramları `mermaid` kod bloğu olarak yazın. Diyagram çizici tarayıcıda ihtiyaç olduğunda yüklenir.
- Stiller [`src/handbook.css`](src/handbook.css), üst ve yan menü bileşenleri [`src/components/`](src/components/) altındadır.

### Linux Command Playground

**Kendini dene**

Rehberde **Komutlara git** ilk desteklenen Bash örneğine odaklanır. **Dene** düğmesi kod bloğunun altında boş bir komut satırı açar. Komutu kendiniz yazıp **Enter** veya **↵** ile gönderin. `\` veya `&&` ile devam eden destekli tek bir komutu boş alana yapıştırdığınızda satırlar birleştirilir. Örnekler otomatik çalışmaz. Terminali kapatıp açtığınızda o bloktaki taslak korunur. Kopyala düğmesi terminal bloklarında yorum satırlarını atlar.

[Kod blokları](src/playground/inline.ts) aynı sayfada bir [Ubuntu simülasyonunu](src/playground/ubuntu.ts) paylaşır. Komutları, dosyaları ve geçmişi yalnızca tarayıcı belleğinde tutar. Girdiler bir kabuğa veya sunucuya iletilmez. Çıktıyı kapatmak oturumu korur. **Sıfırla** veya sayfayı yenilemek o sayfadaki tüm komut bloklarını temizler. Komut satırında `help` örnekleri listeler, `clear` yalnızca açık bloğun çıktısını siler. Yukarı ve aşağı oklar geçmişte gezinir.

[auditd](docs/security/auditd.md) ve [sysctl](docs/security/sysctl.mdx) sayfalarında `EOF` ile biten yapılandırma örneklerini ilk satırdan son satıra kadar tek seferde yapıştırabilirsiniz. **Enter** yalnızca sanal dosyayı yazar. `sudo augenrules --load` veya `sudo sysctl --system` ile etkin durumu değiştirin. [Satır ayrıştırıcı](src/playground/inline-lines.ts) yalnızca bu iki hedefin başlıklarını tanır. Gövdeyi komutlara ayırmaz.

Değişen çıktılar için komutun etkisini ve hata durumlarını [ubuntu.ts](src/playground/ubuntu.ts) içinde tanımlayın. Sabit örnekler için [ubuntu-outputs.ts](src/playground/ubuntu-outputs.ts) dosyasını kullanın. Derleme, rehberle eşleşen senaryolardan yalnızca tek bir sonucu olan komut örneklerini alır. Tanımsız komutlara başarı döndürmeyin. [Testlerde](tests/ubuntu.test.mjs) işlem öncesi ve sonrasını, yanlış sırayı ve yeni oturumu sınayın.

**Kod bloklarındaki Ubuntu oturumu**

[Dosya ve hesap işlemleri](src/playground/ubuntu-files.ts) dizinleri, sahipliği, izinleri, ACL kayıtlarını ve oturum kullanıcısını aynı bellekte tutar. `nano` değişiklikleri kaydedilince diğer bloklardan okunabilir. [Paket ve servis işlemleri](src/playground/ubuntu.ts) kurulum, etkinleştirme ve çalışma durumlarını ayrı izler. [Docker modeli](src/playground/ubuntu-docker.ts) bu kayıtlardan istemciyi, Compose eklentisini ve daemon durumunu kontrol eder. Simülasyon örnek bir Ubuntu 24.04 makinesini temsil eder. Canlı paket deposu, gerçek anahtar doğrulaması, sınırsız Bash ve interaktif konteyner kabuğu yoktur.

- İlk kurulum, paket yönetimi ve kullanıcı yönetimi rehberleri, `sudo` yazılmayan yönetim adımları için sanal `root` konsolunda başlar. Diğerlerinde ilk kullanıcı `ops` olur. İstemde kullanıcıyı ve dizini kontrol edin. Hesap veya grup değişiklikleri simülasyona hemen yansır.
- Docker kurulumunda önce `sudo docker version` deneyin. Anahtar, depo kaydı, dizin güncellemesi ve paket kurulumundan sonra aynı komutu yineleyin. Bu sayfadaki `ops` sanal Docker erişimine önceden yetkilidir. `orders-api-1` ancak Compose projesi başlatıldıktan sonra incelenebilir.
- Compose rehberinde örnek `orders` projesi çalışır durumdadır. `docker compose stop web`, `docker compose ps -a`, `docker compose start web` ve `docker compose down` sırasını deneyin. Son adımın ardından `start` ile `up -d` arasındaki farkı görün. `down -v` sanal veriyi de kaldırır. Yalnızca örnek projenin yapılandırması modellenir.
- [Docker güvenliği](docs/security/docker.md) sayfasında `report-worker` çalışır. `nano compose.yaml` ile PID sınırını ve 9105 portunun eşlemesini değiştirin. `docker compose config -q` son kaydı denetler. `docker compose restart worker` önceki ayarları korur. `docker compose up -d worker` sonrasında `docker compose ps -q worker` ve `docker port report-worker 9105` ile yeni kimliği ve eşlemeyi kontrol edin. Simülatör yalnızca örnekteki `inspect` alanlarını ve `limits.jq` filtresini okur.
- [Docker Gateway](docs/security/docker-gateway.md) örneğinde `shop` ağlarının üyeliklerini `docker network inspect` ve servis adı çözümlemesiyle karşılaştırın. `docker compose stop postgres` sonrası `curl -fsS https://shop.example.com/readyz` komutu `503` verir. `docker compose start postgres` ile yanıt düzelir. İki durumda da PostgreSQL portu host üzerinde yayımlanmaz.

[Çekirdek ayarları](src/playground/ubuntu-sysctl.ts) çalışan değerleri sanal `/proc/sys` dosyalarından okur. [Güvenlik örnekleri](src/playground/ubuntu-security.ts) ikinci faktör politikası, AppArmor ve auditd için kaydedilen dosyalar ile yüklenen ayarları ayrı tutar. Gerçek kimlik bilgileri kullanılmaz.

- [WireGuard](src/playground/ubuntu-wireguard.ts) örneğinde `sudo wg show wg0` ile ilk bağlantı öncesini ve sonrasını karşılaştırın. El sıkışması, SSH erişimi ve `sudo` doğrulaması ayrı izlenir. Eski yönetim kuralını kaldırmadan önce `sudo ufw status numbered` ile doğru satırı bulun. Anahtar alanları yalnızca yer tutucudur.
- [Trivy](src/playground/ubuntu-trivy.ts) örneği sanal APT dizinini ve iki hazır arşivi kullanır. [Rehberdeki politikayla](docs/security/trivy.md) `~/ci` altında `orders.tar` ve `orders-fixed.tar` için taramadan hemen sonra `echo $?` sırasıyla `2` ve `0` vermelidir. `jq` yalnızca desteklenen sorguları sanal dosyalarda çalıştırır. Gerçek bir imaj, dosya sistemi veya registry taranmaz.
- [CrowdSec ve Falco](src/playground/ubuntu-monitoring.ts) yalnızca örnek yapılandırmaları tanır. [CrowdSec](docs/security/crowdsec.md) kaynağını yükleyip `curl -I http://127.0.0.1/` ile yeni bir kayıt üretin. `sudo cscli metrics show acquisition` çıktısında okuma ile ayrıştırmayı karşılaştırın. Bouncer kurulunca sanal kararlar nftables tablosunda görünür.
- [Falco](docs/security/falco.md) için `json_output` değişikliğini `--dry-run` ile doğrulayın. Servisi yeniden başlatın. `docker exec web-maint-1 dpkg --version` çalışınca yerel JSON olayını rehberdeki `journalctl` ve `jq` sorgusuyla okuyun. Konteyner durduğunda yeni olay eklenmemeli.

- [AIDE ve yerel denetimler](src/playground/ubuntu-audits.ts) için `sudo aide --update` sonrasında etkin referansı değiştirmeden kontrolü yineleyin. OpenSCAP örneğinde `2` döndüğünde raporlar okunabilmelidir. [Gitleaks ve Docker Bench](src/playground/ubuntu-reports.ts) yalnızca sanal depo ve raporları kullanır. Git geçmişi temizliği ve zorla gönderim bellekteki örnek kopyayla sınırlıdır. OpenSSL ve TOTP örnekleri gerçek parola veya anahtar üretmez.
- [Bastion ve SSHGuard](src/playground/ubuntu-access.ts) örneklerinde erişim kuralı ile servis durumunu ayrı sınayın. [Host ayarlarında](src/playground/ubuntu-host.ts) dosyayı doğrulamadan önce ve sonra değiştirmeyi deneyin. `findmnt /tmp` etkin seçenekleri, `cat /etc/fstab` kaydedilen seçenekleri gösterir.
- [Cowrie ve Wazuh](src/playground/ubuntu-events.ts) yalnızca rehberlerdeki örnek olayları ve sabit `jq` sorgularını destekler. Wazuh için `sudo mktemp /srv/fim-demo/probe.XXXXXX` çıktısını izleme etkinleşmeden önce ve sonra olay listesiyle karşılaştırın. Bu akışları `node --test tests/ubuntu-security.test.mjs` ile sınayın.

Derlemeden sonra `node scripts/inline-coverage.mjs --check` ile ekrandaki kabuk bloklarını sayın. Güvenlik ana sayfasını ve alt rehberlerini incelemek için `--security` ekleyin. Komut satırları arayüzle [aynı kurallarla](src/playground/inline-lines.ts) birleştirilir. Tüm satırları desteklenen blok tam, yalnızca bazı satırları desteklenen blok kısmi sayılır. Önkoşul ve yetki hataları desteklenen sonuçlardır. Denetim desteklenen her satırı rehber sırasıyla simüle eder. `--missing` seçeneği sık kullanılan komut ailelerindeki desteklenmeyen satırları rehberleriyle listeler. Bazıları betik gövdelerindedir veya yer tutucu içerir.

Bölüm bazında ölçüm için derlemeden sonra `node scripts/inline-coverage.mjs --check --section=Başlangıç --section="Temel sistem" --section="AI ile geliştirme"` çalıştırın. Bu sayım yalnız terminal olarak gösterilen kabuk bloklarını kapsar. Tablo ve paragraf içindeki gerçek ortam komutlarını, dosya örneklerini veya bağımsız görevleri kapsamaz.

**Çıktısı bilinmeyen bir komutu eklerken** önce hedef dağıtımın ve aracın sürümünü, gereken yetkiyi ve başlangıç durumunu belirleyin. Resmî kılavuzdaki davranışı veya yalıtılmış test makinesindeki anonimleştirilmiş çıktıyı kaynak alın. Gerçek anahtar, adres ya da müşteri verisi kullanmayın. Sonucu doğrulayamıyorsanız komutu gerçek ortam denetimi olarak açıklayın ve simülatöre başarı metni eklemeyin.

- Komutları `bash`, örnek çıktıları `text`, dosya içeriğini uygun dil bloğunda gösterin. Değişken süreleri, adresleri, UUID ve PID değerlerini örnek olarak belirtin.
- Yalnız değişmeyen ölçümleri [örnek çıktılara](src/playground/ubuntu-outputs.ts) ekleyin. Paket, izin, dosya veya servis değişikliğinden etkilenen yanıtı oturumun güncel durumundan üretin. Kayıt, doğrulama ve uygulamayı ayırın.
- [Temel sistem testlerinde](tests/ubuntu-foundations.test.mjs) olduğu gibi eksik önkoşulu, hatalı değişikliği, başarılı sonucu ve geri dönüşü ayrı ayrı sınayın. Sessiz başarıyı, eşleşme bulunmamasını ve desteklenmeyen girdiyi ayırın. Kapsam denetimi tek başına çıktının doğru olduğunu kanıtlamaz.

Davranışları karşılaştırmak için Ubuntu 24.04 [chmod](https://manpages.ubuntu.com/manpages/noble/man1/chmod.1.html), [acl](https://manpages.ubuntu.com/manpages/noble/man5/acl.5.html), [usermod](https://manpages.ubuntu.com/manpages/noble/man8/usermod.8.html), [apt-get](https://manpages.ubuntu.com/manpages/noble/man8/apt-get.8.html), [apt-mark](https://manpages.ubuntu.com/manpages/noble/man8/apt-mark.8.html), [systemctl](https://manpages.ubuntu.com/manpages/noble/man1/systemctl.1.html) ve Docker [kurulum](https://docs.docker.com/engine/install/ubuntu/), [start](https://docs.docker.com/reference/cli/docker/compose/start/), [up](https://docs.docker.com/reference/cli/docker/compose/up/) ve [down](https://docs.docker.com/reference/cli/docker/compose/down/) belgelerine bakın.


Ana sayfadaki **Kendini dene** bağlantıları rehber başlığının altındaki bağımsız alıştırmayı açar. Arama, öne çıkanlar dahil tüm alıştırmalarda rehber adını, görev başlığını, komutları ve dosya yollarını tarar. Rehber veya görevle eşleşen sonuçlar önce gelir. **Adım adım** aynı panelde dersleri gösterir. Paneli kapatıp açtığınızda veya dersle alıştırma arasında geçiş yaptığınızda taslağınız korunur. **Baştan başla** alıştırmayı temizler. Sağdaki içindekiler listesi yerinde kalır.

Her Türkçe rehberin bir sanal terminali vardır. Kullanıcı komutları kendisi yazabilir. [Arayüz](src/playground/lab-ui.ts) **Komutlar**, `help`, **İpucu** ve tek eşleşmede `Tab` ile tamamlama için aynı listeyi kullanır. **İpucu** sıradaki hedefi gösterir. Altı çizili bir komutu seçmek giriş alanını doldurur. Göndermek için `Enter` gerekir. Editör açıkken ipucu düz metin olarak gösterilir. Dosya örneği içindeki komutlar seçilemez.

- **Dosya düzenleme, kurulum ve doğrulama** için [görev listesine](src/playground/workshops.ts) bağlı konu dosyasında rehber yolunu tanımlayın. [Görev modeli](src/playground/labs/workshop.ts) paketleri, hazırlık adımlarını, sanal dosyayı, denetim ve uygulama komutlarını, önceki ve sonraki çıktıları içerir. [Ortak örneklerde](src/playground/labs/profiles.ts) systemd, Compose, Nginx ve Bash görevleri bulunur. Her denetim ve uygulama adımına ayrı komut verin.
- **Özel durumlar** için [lab.ts](src/playground/lab.ts) içindeki `featuredLabs` listesine rehber yolunu, ana sayfa grubunu, kısa etiketi ve oturumu oluşturan fonksiyonu ekleyin. Örneğin sanal saat veya birden fazla dosya gerektiren alıştırmalarda komutların etkisini ayrı ayrı modelleyin.

Ana sayfada **Kendini dene** bölümünde önce `swapon` ile Swap alıştırmasını bulun. Ardından `export-worker` arayıp **CPU Spike** terminalini açın. **İpucu** içindeki ilk komutu seçin. `Enter` öncesinde hedef sayısının değişmediğini doğrulayın. Süreci bulup ayar dizinini oluşturun. Önce hatalı bir CPU sınırı yazın ve denetimin bunu reddettiğini görün. Sınırı düzeltip denetleyin, birimi yükleyin ve işçiyi yeniden başlatın. Son ölçümde kuyruk yaşını ve CPU kotasını kontrol edin. [Görev testleri](tests/workshop.test.mjs) her rehberin tek terminali olduğunu, denetimden sonra değişen ayarların uygulanamadığını ve eski ölçümlerin görevi tamamlamadığını sınar.

Başarılı akışı, hatalı sıralamayı ve düzeltmeleri [testlere](tests/lab.test.mjs) ekleyip `npm test` çalıştırın. `npm run build` ana sayfa bağlantılarını ve ilgili rehberdeki terminal bileşenlerini denetler. Tarayıcıda swap alıştırmasını açıp `free -h` çıktısını etkinleştirme öncesi ve sonrasında karşılaştırın. `sudo nano /etc/fstab` ile satır ekleyin, **Kaydet ve çık** düğmesine basın ve `cat /etc/fstab` ile dosyayı okuyun. `sudo findmnt --verify` ile denetleyin. Editörde bir taslak bırakıp **Adım adım** moduna geçin. Geri döndüğünüzde taslağınızın korunduğunu doğrulayın. Paneldeyken `Esc` ile kapatın. Rehberin kaydırılabildiğini ve geniş ekranda içindekiler listesinin görünür kaldığını kontrol edin.

Docker alıştırmasında `docker inspect -f '{{json .HostConfig.LogConfig}}' orders-api-1` çıktısını daemon ayarını yükledikten sonra ve API konteynerini yeniden oluşturduktan sonra karşılaştırın. İlkinde eski ayarları, ikincisinde `10m` ve `3` sınırlarını görmelisiniz. Disk alıştırmasında `df -h /var/log` ile kullanımın düştüğünü, `sudo du -xsh /var/log` ile dizin boyutunun aynı kaldığını kontrol edin.

Compose alıştırmasında temel servisler hazırdır. `nano compose.override.yaml` ile yalnız ağları ve sağlık bağımlılığını yazın. `docker compose config --quiet` ile YAML'ı ve alıştırmanın kurallarını denetleyin. Önce hatalı bir girinti, ardından **İpucu** içindeki örneği deneyin. Doğrulama sonrası dosyayı değiştirirseniz `docker compose up -d --wait` tekrar denetim istemeli. Cron ve DNS alıştırmalarındaki `sleep` komutları gerçek bekleme yapmadan sanal saati ilerletir.

**Bulut komutları ve sınavlar**

[Bulut simülasyonu](src/playground/ubuntu-cloud.ts) belgelenen komutları hesap, oturum, ağ ve VM durumuyla eşleştirir. [Disk modeli](src/playground/ubuntu-cloud-storage.ts) sağlayıcı kapasitesini, bağlantıyı, dosya sistemini ve mount durumunu ayrı izler. Sayfalar bağımsızdır. Örnek adresler ve kimlikler sabittir. API çağrısı, gerçek anahtar üretimi veya ücretli işlem yapılmaz. `node --test tests/ubuntu-cloud.test.mjs` ile olumlu ve olumsuz akışları sınayın.

Ana sayfadaki iki [uygulamalı sınav](src/playground/labs/exams.ts) aynı sanal terminal bileşenini kullanır. Kurulum sınavı anahtar erişimi, Docker deposu, DNS ve incelenmiş bir Compose dosyası bulunan Ubuntu makinesinde başlar. Sanal Nginx taslağındaki portu düzelttikten sonra `sudo nginx -t` çalıştırın. Dosyayı tekrar değiştirince yüklemenin engellendiğini kontrol edin. Arıza sınavı DNS, sertifika, durmuş konteyner, dolu disk veya Nginx hizmeti arasından seçim yapar. Aynı bulgu tek başına müdahale izni vermez. Beş arızayı da `node --test tests/exams.test.mjs` ile tekrarlanabilir biçimde sınayın.

**İlerleme aktarımı**

Ana sayfadaki **İlerlemeyi taşı** yalnız bilinen senaryo kimliklerini, adım ve cevap indekslerini, varsa mini test seçimini, adım sayısını ve son ders kimliğini aktarır. Dosya biçimi `production-handbook:progress:1`, üst sınır 512 KiB. Sanal dosyalar, sınavlar, komut geçmişi ve serbest metin aktarılmaz. Dosyanın tamamı doğrulandıktan sonra kullanıcının onayıyla daha ileri kayıtlar birleştirilir. Eşit adımda yerel cevaplar korunur. Eksik mini test seçimi aynı konumdaki kayıttan tamamlanabilir. `node --test tests/progress-transfer.test.mjs` ile eski ders uzunluğunu ve hatalı dosya reddini doğrulayın.

**Mevcut dersleri genişletme**

Yayımlanmış bir dersin `id` değerini ve adım sırasını koruyun. Yeni adımları sona ekleyin. İlk genişletmede `previousStepCount` alanına yayımlanan eski adım sayısını yazın. Eski kayıtlar yanıtları sayısal konumlarıyla sakladığı için alternatifleri silmeyin veya yeniden sıralamayın. Ek komutları listenin sonuna koyun.

Önceki sürümü tamamlayanlar kendi adım sayılarıyla tamamlandı durumunu ve mini test seçimlerini korur. Özetteki düğme yeni adımları başlatır. Yeni veya yarım derslerde tüm adımlar geçerlidir. Aynı derse ikinci kez adım eklemeden önce birden fazla eski uzunluğun nasıl korunacağını test edin.

1. [`src/playground/scenarios/`](src/playground/scenarios/) içinde mevcut bir JSON dosyasını kopyalayın. Benzersiz bir `id` verin. Dosya adı sıralaması senaryo menüsünü ve ana sayfadaki başlangıç senaryosunu belirler.
2. `relatedGuide` alanına [navigasyondaki](src/navigation.mjs) rehber slug’ını veya bir slug listesi yazın. **Adım adım** birden fazla senaryo varsa rehbere göre süzülmüş listeyi açar. Filtre menüsü [scenarios.ts](src/playground/scenarios.ts) içindeki grupları kullanır. Arama ve ders başlığı özgün kategoriyi korur. Terminal varsayılan olarak `web-01` üzerinde Ubuntu 24.04 LTS ve `~` dizinini gösterir. Gerektiğinde `host`, `os` ve `directory` alanlarını belirtin.
3. En az beş adım yazın. Her adımda `question`, `hint` ve `explanation` bulunur. Çıktı yorumlama dışındaki adımlara özette görünecek kazanımı `verification` olarak ekleyin. Komutlarda (`type` belirtilmez veya `command` olur) ve çıktı sorularında kabul edilen girdileri `acceptedCommands` içine yazın. **Cevabı göster** ilk yanıtı kullanır. **Komut satırına aktar** bu örneği göndermeden giriş alanına yerleştirir. Komutlarda `expectedOutput` terminal çıktısını verir. Gerektiğinde `outputByCommand` ile komuta özgü çıktı, `table: true` ile sütunlu görünüm tanımlayın.
4. Her senaryoda en az bir komut çalıştırıp ardından `"type": "answer"` ile çıktı yorumlatın. Teknik adlar, yollar ve değişkenler varsayılan olarak birebir eşleşir. Yalnızca harf büyüklüğünün anlamı değiştirmediği sözel yanıtlarda `"ignoreCase": true` ekleyin. Böylece `İşlemci` ile `işlemci` aynı kabul edilir. Senaryonun en üstündeki `verification` alanına gerçek ortamda sonucun nasıl doğrulanacağını ekleyin.
5. **Öğren** ilk rehbere gider. **Dene** ilk adımı, **Senaryo çöz** kalan adımları kapsar. Özette **Kendini test et** için zorunlu `quiz` nesnesine `question`, üç seçenekli `choices`, doğru seçeneğin sıfırdan başlayan `correct` indeksi ve `explanation` ekleyin.
6. `npm run build` şemayı, navigasyondaki her rehberin en az bir senaryosu olduğunu ve ilgili senaryoların o sayfada seçilebildiğini kontrol eder. Ana sayfa ve Android bölümü bu kapsamın dışındadır. `npm run preview` ile doğru ve yanlış yanıtları, ↑/↓ geçmişini ve özeti kontrol edin. Bir çıktı sorusunda sayfayı yenileyip ders panelini tekrar açın. Çıktının korunduğunu ve **İlerlemeyi sıfırla** işleminin yalnızca seçili senaryoyu başa aldığını doğrulayın.

#### Yapılandırma alıştırmaları

[Compose örneği](src/playground/scenarios/510-compose-private-backend.json) üç adım türünü de gösterir. Alıştırmayı rehberdeki somut bir karara bağlayın. Dosyanın gerekli satırlarını gösterip değişikliğin sonucunu bir komut ve çıktı sorusuyla doğrulatın.

| `type` | Yazım kuralları |
| --- | --- |
| `config` | `file` dosya adıdır. `template` içindeki her `{{}}` bir giriş alanı açar. Aynı sırayla `fields` dizisine erişilebilir `label`, geçerli tek satırlık `answers` ve alana özel `hint` ekleyin. |
| `fix` | Aynı şablonda her alan için hatalı bir `initial` değeri verin. Kullanıcı **Tekrar dene** ile ilk hâle dönebilir. |
| `decision` | `choices` üç farklı `text` nesnesi içerir. Her yanlış seçeneğe sonucunu açıklayan `feedback` ekleyin. `correct` sıfırdan başlayan doğru seçenek indeksidir. Sonraki adım için doğru seçim gerekir. |

Alanlarda yalnızca baştaki ve sondaki boşluklar yok sayılır. Tırnaklar, harf büyüklüğü ve iç boşluklar korunur. Tüm alanlar doğru olunca adım tamamlanır. **Cevabı göster** örnek çözümü gösterir, ilerleme kazandırmaz. Bu üç türde ilerleme kaydına yalnızca tamamlanan adım için `0` yazılır. Yenilemede örnek çözüm JSON’dan yüklenir. Tam dosya ayrıştırma veya gerçek hizmet üzerinde işlem yapılmaz.

#### Komut eşleştirme ve ilerleme

[Eşleştirici](src/playground/exercise.ts), basit sabit metinlerde tek ve çift tırnakları eşdeğer kabul eder. `unorderedFlags` listesindeki bağımsız kısa seçenekleri komut başında, boru sonrasında ve basit `docker exec` çağrılarında karşılaştırır. Örneğin `df -Th` ve `df -h -T` aynı çıktıyı verir. `sudo` önekini yalnızca aynı hedefi ve aynı çıktıyı veren yetkili oturumlarda açıkça tanımlayın. Yeni alternatifleri `acceptedCommands` sonuna ekleyerek kayıtlı yanıt indekslerini koruyun.

`npm test`, [Playground testlerini](tests/playground.test.mjs) Node ile çalıştırır. Her senaryonun kayıtlı yanıtlarını, eşdeğer komutların çıktı tutarlılığını, hatalı girdileri ve eski ilerleme kayıtlarını denetler. Bu testler gerçek sunucu komutlarını çalıştırmaz.

Ana sayfadaki ilerleme yüzdesi doğru yanıtlanan adımların tüm senaryolardaki adımlara oranıdır. Son adım doğru yanıtlanınca senaryo tamamlanır. İsteğe bağlı mini test yüzdeyi etkilemez. **Kaldığın yerden devam et** yarım kalan bir senaryoyu, yoksa sıradaki senaryoyu açar.

**Tüm senaryolar** kataloğu açar. İlk doğru yanıttan itibaren **Yarım kalanlar**, son doğru yanıttan itibaren **Tamamlananlar** kısayolu görünür. Katalogdaki ilerleme filtresi arama, kategori, seviye ve rehber filtreleriyle birlikte çalışır. **Sonraki senaryo** seçim anındaki liste sırasını izler.

Özetteki **Adım adım çözüm** bölümü komut ve çıktı sorularında kaydedilen yanıt indeksini, yapılandırma ve karar adımlarında örnek çözümü kullanır. Disk senaryosunun ilk adımında `df -hT` kullanın. Senaryoyu tamamlayıp sayfayı yenileyin. **Tamamlananlar** üzerinden özeti açın ve ilk adımın tablosunda `Type` sütununu doğrulayın. İki senaryoyu yarım bırakıp bitmiş bir senaryonun mini testini yeniden yanıtlayın. **Kaldığın yerden devam et** en son çalıştığınız yarım senaryoyu açmalı.

Simülasyon komutları çalıştırmaz ve girdileri sunucuya göndermez. `localStorage` içindeki `production-handbook:playground:v1:` anahtarları son senaryoyu, rehber yolunu, adımı ve yanıtların sayısal indekslerini tutar. Terminal geçmişi JSON’daki geçerli yanıtlardan yeniden oluşturulur. Adım veya yanıt sıralaması değişip eski kayıtlar geçersiz hale gelirse ilgili senaryoya yeni bir `id` verin.

---

## 7. CI/CD ve yayın

[GitHub Actions akışı](.github/workflows/build.yml), pull request’lerde ve `main` dalında kilitli bağımlılıkları kurar. `npm test` sonrasında üretim derlemesini çalıştırır. `npm run test:inline` her terminal bloğunda tüm komutların simülasyonda tanınmasını zorunlu kılar. Bir betiğin tamamını çalıştırılabilir tek komut olarak sunmayın. Dosya içeriklerinde `frame="code"` kullanın.

`npm run test:linux` için Docker gerekir. Ubuntu 22.04, Ubuntu 24.04 ve Debian 12 üzerinde altı Bash betiğinin söz dizimi, yetki ve girdi kontrolleri ile sistem sağlık ölçümleri sınanır. İmaj hazırlığında paketler indirilir. Deneme sırasında ağ, host dizinleri ve Docker soketi bağlanmaz. Betikler yetkisiz kullanıcıyla çalışır. Kök inode sayısı raporlanmıyorsa hata yolu ve ayrı bir geçici dosya sistemi sınanır. [PostgreSQL testi](tests/linux-postgres.sh) betiklerden alınan veritabanı komutlarını tek kullanımlık yerel kümede çalıştırır. Tam yetkili bootstrap, canlı SSH değişikliği, bakım temizliği ve gerçek Docker dağıtımı bu testin dışındadır.

`main` derlemesinin doğrulanmış `dist/` çıktısı GitHub Pages’e yayınlanır.

İlk Starlight yayınından önce repoda **Settings → Pages → Build and deployment → Source → GitHub Actions** seçili olmalıdır. Yayın yolu [`astro.config.mjs`](astro.config.mjs) içindeki `/production-handbook` taban adresini kullanır.

---

## 8. Değişiklik Öncesi Kontrol Listesi

- [ ] Yeni dosya doğru rol dizinine mi eklendi? (`how-to/` vs `recipes/` vs `file-templates/` ayrımı)
- [ ] [`src/navigation.mjs`](src/navigation.mjs) içinde doğru bölüme eklendi mi?
- [ ] Güvenlik standartlarına (Docker Gateway, non-root, pinlenmiş imaj, secret izole) uyuyor mu?
- [ ] Altyapı/port/güvenlik kuralı değiştiyse `docs/ai-dev/` güncellendi mi?
- [ ] `npm test` ve `npm run build` hatasız geçti mi?
