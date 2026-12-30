# SonarQube ile kod analizini yayına bağlama

Bu akış, iç ağdaki **kurulu SonarQube Server** ve CI ortamındaki [SonarScanner CLI](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/scanners/sonarscanner) içindir. Örnek proje JavaScript kullanır. SonarQube kaynak kodu inceler. Üretilen Docker imajını ayrıca [Trivy](../security/trivy.md) ile değerlendirin.

## Analiz kapsamını belirleyin

1. SonarQube projesinin anahtarını ve atanmış Quality Gate koşullarını kontrol edin. Örnekte proje anahtarı `orders-web`, kaynak dizini `src` ve test dizini `tests`.
2. Güvenilir CI işine `SONAR_HOST_URL` olarak iç HTTPS adresini, `SONAR_TOKEN` olarak yalnız bu projede analiz yetkisi bulunan gizli değişkeni verin. Token’ı repoya, komut satırına veya loga yazmayın. Güvenilmeyen PR koduna bu değişkeni aktarmayın.
3. Aşağıdaki `sonar-project.properties` dosyasını uygulamanın kökünde kullanın. Kapsam ölçümü için önce test işinin aynı commit’ten `coverage/lcov.info` ürettiğini doğrulayın.

```properties
sonar.projectKey=orders-web
sonar.sources=src
sonar.tests=tests
sonar.javascript.lcov.reportPaths=coverage/lcov.info
sonar.qualitygate.wait=true
sonar.qualitygate.timeout=300
```

[Quality Gate bekleme ayarı](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/analysis-parameters/parameters-not-settable-in-ui) analiz sonucunu CI işine taşır. Örnekte tarayıcı sunucunun raporu işlemesini en fazla 300 saniye bekler. [Kapsam raporunu](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/test-coverage/javascript-typescript-test-coverage) test aracı üretir.

## Doğrulama

Temiz bir CI çalışma dizininde proje anahtarını ve bekleme ayarlarını kontrol edin. Testler geçtikten sonra tarayıcıyı çalıştırın.

```bash
set -Eeuo pipefail
test -n "$SONAR_HOST_URL"
test -n "$SONAR_TOKEN"
test -s coverage/lcov.info
git rev-parse HEAD
grep -E '^sonar\.(projectKey|qualitygate\.)' sonar-project.properties
sonar-scanner
```

| Gözlem | Yayın kararı |
| --- | --- |
| İlgili commit için Quality Gate geçti ve tarayıcı başarılı çıktı | [CI/CD hattındaki](cicd-deploy.md) diğer kontrollerle devam edin. |
| Quality Gate başarısız | SonarQube’da başarısız koşulu ve yeni kod bulgularını inceleyin. Düzeltme sonrası yeniden analiz edin. |
| Zaman aşımı, bağlantı hatası veya sonuç eksik | Yayını bekletin. Projenin arka plan görevini ve CI bağlantısını kontrol edin. |

Dağıtım işini analiz işinin başarılı olmasına bağlayın. `continue-on-error` veya `|| true` ile hatayı yutmayın. Önceki commit’e ait başarılı sonuç yeni sürüm için geçerli olmaz.
