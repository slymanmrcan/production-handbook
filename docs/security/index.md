# Sunucu Güvenliği (Hardening)

Bu bölüm tek bir ürün ya da tek bir ayar seti değil. Amaç, güvenliği bir operasyon modeli olarak kurmak: önce erişimi kapat, sonra host'u sertleştir, sonra değişikliği ve anomaliyi ölç, en son compliance ve fleet tooling katmanına geç.

:::caution[Sunucuda yetkisiz erişimden şüpheleniyorsanız]
İlk kontroller, kanıt koruma ve izolasyon için [Şüpheli Sunucu ve Yetkisiz Erişim](../runbooks/suspected-compromise.md) rehberinden başlayın.
:::

## Bu Sayfa Ne Zaman Kullanılır

- Yeni bir host production'a çıkmadan önce
- Bir servis internete açılmadan önce
- SSH, firewall, 2FA veya brute-force koruması tasarlanırken
- Dosya bütünlüğü, malware taraması veya host drift incelemesi yapılırken
- Denetim, uyumluluk veya merkezi güvenlik operasyonu istenirken

## Operasyon Modeli

**Dene** ile sanal sunucudaki dinleyicileri, güvenlik duvarını ve servis durumlarını karşılaştırın. Örnekte web portları proxy’ye, `4000` ise yalnızca loopback’e aittir. Her rehberin terminali bağımsızdır. Aynı sayfadaki komutlar ve dosya değişiklikleri `Sıfırla` düğmesine kadar paylaşılır.

```bash
sudo ss -lntup
sudo ufw status verbose
systemctl is-active ssh
systemctl --failed
```

Güvenliği şu sırayla düşün:

1. Erişim yüzeyini daralt.
2. Host varsayılanlarını sertleştir.
3. Değişikliği ve drifti ölç.
4. Fleet veya compliance ihtiyacı varsa merkezi araçlara geç.
5. Incident oluşursa runbook'a dön.

## Varsayılan Yol Haritası

### Aşama 1: Giriş Noktasını Kapat

1. [Temel OS Kurulumu](../how-to/base-os.md)
2. [Kullanıcı Yönetimi](../how-to/user-management.md)
3. [SSH Hardening](ssh.md)
4. [WireGuard VPN (Admin Erişimi)](wireguard.md)
5. [Firewall (UFW)](firewall.md)
6. [Otomatik Güvenlik Güncellemeleri](updates.md)

### Aşama 2: Host Hardening

6. [Kernel Parametreleri](sysctl.md) ve [AppArmor (MAC)](apparmor.md)
7. [2FA](2fa.md)
8. [Fail2ban](fail2ban.md) veya [CrowdSec](crowdsec.md)
9. [/tmp Hardening](tmp-hardening.md)
10. [Dosya Bütünlüğü (AIDE)](fim.md) ve [auditd ile Değişiklik Takibi](auditd.md)
11. [Kaynak Kısıtlamaları](resource-limits.md)

### Aşama 3: Uygulama ve Container Katmanı

12. [Şifreler, Secret Yönetimi ve Gitleaks](secrets.md)
13. [Docker Hardening](docker.md), [Docker Bench (CIS)](docker-bench.md) ve [Falco (Runtime)](falco.md)
14. [Gereksiz Servisleri Temizle](services.md)
15. [Monitoring](monitoring.md)

### Aşama 4: Sürekli Doğrulama

16. [Lynis](lynis.md)
17. [Bastion Host](bastion.md)
18. [Uyumluluk (OpenSCAP)](compliance.md)
19. [İleri Seviye Güvenlik Araçları](advanced-tools.md)

## Karar Ağacı

| Durum | İlk Durak | Neden |
| :---- | :-------- | :---- |
| Tek host'un dışarı açılması gerekiyor | `ssh.md`, `firewall.md`, `2fa.md` | Erişim yüzeyi önce kapanmalı |
| Brute-force veya bot trafiği artıyor | `fail2ban.md` veya `crowdsec.md` | Otomatik engelleme gerekir |
| Beklenmeyen giriş, süreç, bağlantı veya yetki var | [Şüpheli Sunucu](../runbooks/suspected-compromise.md) | Giriş kayıtlarını, süreçleri ve ağ trafiğini aynı zaman aralığında inceleyin |
| Planlı değişiklik sonrası dosya farkı var | [Dosya Bütünlüğü](fim.md) | Farkı bilinen referans ve değişiklik kaydıyla karşılaştırın |
| Compliance raporu isteniyor | `compliance.md` | Denetçi odaklı çıktı gerekir |
| Çok sayıda sunucu var | `advanced-tools.md` | Merkezi görünürlük gerekir |

## Araç Seçimi

Örnek planda SonarQube kurulu. Öncelik puanları kalan çalışmaları sıralar. Bu yedi aracı birlikte çalışmak için sayfanın başında **Pratik yap** menüsünü açın. **Sadece bu rehberdekiler** seçiliyken **Yapılandırma alıştırmaları** filtresini işaretleyin.

| Araç | Görevi | Öncelik | Doğrulama |
| :--- | :--- | :--- | :--- |
| [Trivy](trivy.md) | Docker imajındaki bilinen açıkları bulur. | 5/5 | Yayın adayının raporu ve tarama çıkış kodu |
| [CrowdSec](crowdsec.md) | Erişim günlüklerini analiz eder. Engelleme kararını bouncer uygular. | 5/5 | Okunan satırlar, etkin karar ve güvenlik duvarı kaydı |
| [Falco](falco.md) | Çalışan konteynerlerde şüpheli davranışları algılar. | 5/5 | Kural, konteyner ve olay zamanı |
| [Netdata](../how-to/netdata.md) | Kaynak kullanımının olağan seyrini öğrenir ve sapmaları gösterir. | 4/5 | Anomali oranı ve aynı anda değişen metrikler |
| [SonarQube](../how-to/sonarqube.md) | Kaynak kodu statik olarak analiz eder. | Kurulu | İlgili commit için Quality Gate sonucu |
| [Renovate](../how-to/renovate.md) | Bağımlılık güncellemeleri için pull request açar. | 4/5 | Sürüm farkı, kilit dosyası ve CI sonucu |
| [Wazuh](wazuh.md) | Ajanlardan gelen günlükleri ve dosya değişikliklerini merkezde toplar. | 3/5 | Doğru ajandan gelen dosya bütünlüğü olayı |

### Diğer güvenlik ihtiyaçları

| İhtiyaç | En Mantıklı Başlangıç | Not |
| :------ | :-------------------- | :-- |
| Tek sunucuda brute-force engelleme | [Fail2ban](fail2ban.md) | Basit, anlaşılır, hızlı |
| Hafif SSH odaklı koruma | [SSHGuard](sshguard.md) | Küçük yüzey, düşük kaynak kullanımı |
| Hızlı host audit'i | [Lynis](lynis.md) | En iyi ilk kontrol |
| Docker CIS konfigürasyon denetimi | [Docker Bench](docker-bench.md) | Lynis'in Docker karşılığı |
| Host ve container zorunlu erişim kontrolü (MAC) | [AppArmor](apparmor.md) | `docker-default` profili ve CIS 5.1 karşılığı |
| Gerçek zamanlı dosya/komut değişikliği kaydı | [auditd](auditd.md) | Kim, ne zaman değiştirdi (AIDE'yi tamamlar) |
| SSH & admin panellerini internetten gizleme | [WireGuard VPN](wireguard.md) | SSH'ı yalnızca `wg0` üzerinden açar |
| Git repo secret sızıntısı önleme | [Gitleaks](secrets.md#gitleaks) | Pre-commit + CI gate |
| Denetçi raporu | [OpenSCAP](compliance.md) | Uyumluluk odaklı |
| Fleet görünürlüğü | [Advanced Tools](advanced-tools.md) | Agent ve central logging gerekir |

## Bu Bölüm Ne Değildir

- Tek seferlik "checklist" değildir.
- Güvenliği tek araçla çözmez.
- Runbook yerine geçmez.
- Compliance raporu yerine geçmez.

## Handbook İçindeki Yeri

- [How-to](../how-to/index.md) host'u ayağa kaldırır.
- Bu sayfa host'u sertleştirir ve ölçer.
- [Troubleshooting](../troubleshooting/index.md) bozulunca triage eder.
- [Runbooks](../runbooks/index.md) incident geldiğinde uygulanır.
- [Cloud Guardrails](../cloud/shared/index.md) fleet ve platform seviyesinde kontrol ekler.

:::tip[Nereden Başlamalı?]
Eğer nereden başlayacağını bilmiyorsan önce [SSH Hardening](ssh.md), [Firewall (UFW)](firewall.md), [Otomatik Güncellemeler](updates.md) ve [Lynis](lynis.md) sırasını uygula. Bu dördü en yüksek başlangıç değerini verir.
:::
