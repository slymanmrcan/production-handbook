# SonarQube ile kod analizini yayına bağlama

Bu akış, iç ağdaki **kurulu SonarQube Server** ve CI ortamındaki [SonarScanner CLI](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/scanners/sonarscanner) içindir. Örnek proje JavaScript kullanır. SonarQube kaynak kodu inceler. Üretilen Docker imajını ayrıca [Trivy](../security/trivy.md) ile değerlendirin.

## Dene ile raporu ve ayarları inceleyin

Sanal makinede `shop-web` için hazır bir LCOV kesiti var. Bu dosya eğitim verisidir. Aşağıdaki gerçek CI örneği ayrı bir proje olan `orders-web` içindir.

```bash
pwd
test -s coverage/lcov.info
grep -m 1 '^SF:' coverage/lcov.info
test -f src/Cart.tsx
cat sonar-project.properties
cp -n sonar-project.properties sonar.before
nano sonar-project.properties
```

`SF:` satırındaki yol, analiz kökünden erişilebilen bir dosyaya karşılık gelmeli. Raporun dolu olması bütün yolların eşleştiğini göstermez. Sanal dosyada beklemeyi açın ve süreyi saniye olarak belirleyin.

```properties
sonar.projectKey=shop-web
sonar.qualitygate.wait=true
sonar.qualitygate.timeout=300
```

```bash
grep -E '^sonar\.(projectKey|qualitygate\.)' sonar-project.properties
```

Hatalı bir anahtarla yeniden deneyin. `grep` başka satırlarla eşleşip başarılı olabilir. Üç değeri de okuyun. Önceki dosyaya dönüp sorguyu yineleyin. `wait=false` satırı yeniden görünmeli. Dene gerçek tarama yapmaz, kapsam yüzdesi veya yayın onayı üretmez.

```bash
cp sonar.before sonar-project.properties
grep -E '^sonar\.(projectKey|qualitygate\.)' sonar-project.properties
```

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

## React ve TypeScript için LCOV

Monorepo’da testleri ve CLI taramasını aynı uygulama kökünde çalıştırın. [Jest ayarlarına](https://jestjs.io/docs/configuration) aşağıdaki alanları ekleyin. Mevcut TSX dönüştürücülerinizi koruyun.

```js
module.exports = {
  collectCoverage: true,
  coverageDirectory: "coverage",
  coverageReporters: ["lcov"]
}
```

```bash title="Gerçek CI · Jest ile rapor üretimi" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
pwd
npm test -- --runInBand
test -s coverage/lcov.info
grep -m 1 '^SF:' coverage/lcov.info
```

Örneğin `SF:src/Cart.tsx` için `test -f src/Cart.tsx` başarılı olmalı. Web dizinindeyseniz rapor yolunun başına tekrar `web/` eklemeyin. JavaScript ve TypeScript için ortak anahtar `sonar.javascript.lcov.reportPaths`. Kaynak ve test yollarını çakıştırmayın.

## .NET için derleme ve kapsam

Kurulu [SonarScanner for .NET](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/scanners/dotnet/using) ve [dotnet-coverage](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/test-coverage/dotnet-test-coverage) kullanın. Bu örnekte yalnız bu işe ayrılmış güvenilir runner, tarayıcının [SonarQube.Analysis.xml](https://github.com/SonarSource/sonar-scanner-msbuild/blob/master/docs/SonarQube.Analysis.xml) dosyasını geçici ve salt okunur olarak sağlıyor. İç HTTPS adresi ve proje kapsamlı kimlik bilgisi bu korumalı dosyada bulunuyor. Erişimi iş kullanıcısıyla sınırlayın, dosyayı repoya veya CI çıktılarına koymayın. İş bitiminde geçici ortamı kaldırın.

```bash title="Gerçek CI · .NET analizi" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
dotnet sonarscanner begin /k:shop-api \
  /d:sonar.cs.vscoveragexml.reportsPaths=coverage.xml \
  /d:sonar.qualitygate.wait=true
dotnet build --no-incremental
dotnet-coverage collect "dotnet test --no-build" -f xml -o coverage.xml
test -s coverage.xml
dotnet sonarscanner end
```

Çözüm kökünde çalışın. .NET tarayıcısı kapsamı proje dosyalarından belirler. CLI örneğindeki `sonar.sources` ve `sonar.tests` ayarlarını buraya taşımayın. XML raporunu `end` öncesinde üretin. Doğru okuyucunun raporu açtığını ve sunucuda beklenen C# dosyalarına ölçüm geldiğini kontrol edin.

## Yeni kod ve arka plan görevleri

1. [Yeni kod](https://docs.sonarsource.com/sonarqube-server/user-guide/about-new-code) ölçümünü genel kapsamdan ayırın. Örneğin yeni kodda %80 kapsam ve sıfır yeni bulgu isteyen projede genel kapsam %91 olsa bile yeni kapsam %74 ise yayın bekler. [Küçük değişiklikler için varsayılan ayar](https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates) kapsam koşulunu 20’den az kapsanabilir yeni satırda atlar. Bu sayısal örnekte 26 kapsanabilir yeni satır olduğunu varsayıyoruz. Projenizde hangi koşulların gerçekten değerlendirildiğini sonuç ekranından doğrulayın.
2. Uyarıyı iş kuralıyla sınayın. Örneğin ağır veya hacimli paket kontrolünde aynı koşul iki kez yazılmışsa yalnız hacimli olan hafif paketi test edin. Önce testin hata verdiğini görün. Koşulu düzeltip testi ve analizi yeniden çalıştırın. Sırf sonucu düzeltmek için dosyayı kapsam dışına çıkarmayın.
3. CLI zaman aşımında `grep '^ceTaskId=' .scannerwork/report-task.txt` ile görevi bulup [Background Tasks](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/background-tasks) ekranıyla eşleştirin. `PENDING` kuyrukta bekler. `FAILED` durumunda işleme hatasını inceleyin. `SUCCESS` sonrasında ayrıca Quality Gate sonucunu kontrol edin.
4. CI iş süresini bekleme sınırıyla uyumlu tutun. GitHub Actions dağıtım işinde `needs: [tests, analysis]` kullanın. Yeniden çalıştırmada görev ID’si değişebilir. Commit ve proje aynı olmalı.

Tam `git rev-parse HEAD` çıktısını, proje anahtarını ve `ceTaskId` değerini aynı CI çalışmasında kaydedin. `SUCCESS` olarak biten görevde Quality Gate `ERROR` olabilir. Örneğin 42 kapsanabilir yeni satırda %66,7 kapsam, %80 sınırını karşılamaz. İlgili dalları sınayan testler ekleyin. Yeni commit ve yeni görev için LCOV aktarımını ve kapı sonucunu tekrar doğrulayın.

## CLI doğrulaması

Temiz bir CI çalışma dizininde proje anahtarını ve bekleme ayarlarını kontrol edin. Testler geçtikten sonra tarayıcıyı çalıştırın.

```bash title="Gerçek CI · SonarScanner" frame="code"
#!/usr/bin/env bash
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
