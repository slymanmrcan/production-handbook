# Renovate ile bağımlılık güncellemelerini inceleme

Renovate, paket tanımlarını ve kilit dosyalarını okuyarak güncelleme önerileri oluşturur. Örnekte bir npm uygulamasında küçük geliştirme bağımlılıkları gruplanır. Ana sürüm geçişleri ayrı incelenir. Birleştirme kararı ekipte kalır.

## Dene ile yerel politikayı sınayın

Sanal depodaki `renovate.json` başlangıçta yalnız npm kullanır. Dosyadaki alanları denetleyeceğiz. Dene, Renovate çalıştırmaz ve güncelleme PR’ı açmaz.

```bash
cat renovate.json
cp -n renovate.json renovate.before
jq -e '.automerge == false' renovate.json
echo $?
jq -r '.enabledManagers[]' renovate.json
nano renovate.json
```

Sanal dosyaya aşağıdaki kısa örneği kaydedin.

```json
{
  "automerge": false,
  "enabledManagers": ["npm", "nuget", "dockerfile"]
}
```

```bash
jq -e '.automerge == false' renovate.json
echo $?
jq -r '.enabledManagers[]' renovate.json
```

[`jq -e`](https://jqlang.org/manual/) karşılaştırmanın sonucu `true` olduğunda `0`, `false` olduğunda `1` döndürür. Yalnız Dene içinde `automerge` alanını kaldırıp tekrar deneyin. Kod `1` olmalı. Bu kontrol dosyada açıkça `false` yazılmasını arar. Devralınan kuralları veya botun etkin ayarlarını değerlendirmez.

```bash
cp renovate.before renovate.json
jq -r '.enabledManagers[]' renovate.json
```

Geri dönüşte yalnız `npm` görünmeli. Gerçekte beklenmeyen bir öneride birleştirmeyi durdurun, önceki yapılandırmayı incelemeden geçirerek geri alın ve pilot keşfi yineleyin.

## Bir pilot repo seçin

[Renovate kurulumunda](https://docs.renovatebot.com/getting-started/installing-onboarding/) uygulamaya yalnızca pilot repoyu tanımlayın. Kurum içi bir bot çalışıyorsa yöneticinin izin listesine aynı repoyu ekleyin. Botun açtığı ilk yapılandırma PR’ını inceleyin. Dağıtım anahtarlarını ve üretim sırlarını bota vermeyin.

Repo kökündeki `renovate.json` için örnek [paket kuralları](https://docs.renovatebot.com/configuration-options/#packagerules) aşağıdadır.

```json
{
  "$schema": "https://docs.renovatebot.com/renovate-schema.json",
  "extends": ["config:recommended"],
  "automerge": false,
  "prConcurrentLimit": 3,
  "packageRules": [
    {
      "matchManagers": ["npm"],
      "matchDepTypes": ["devDependencies"],
      "matchUpdateTypes": ["minor", "patch"],
      "groupName": "npm geliştirme bağımlılıkları"
    }
  ]
}
```

`prConcurrentLimit` normal güncelleme PR’larının aynı anda açık kalabileceği sayıyı sınırlar. Kural yalnızca belirtilen eşleşmeleri gruplar. Örneğin `2.3.1 → 2.3.2` bir yama, `2.3.1 → 3.0.0` bir ana sürüm değişikliğidir. Diğer kuralları ve devralınan ayarları ilk PR’da ayrıca kontrol edin.

## npm, NuGet ve Dockerfile keşfi

Yalnız bu üç yöneticiyi kullanan pilot için aşağıdaki alternatif `renovate.json` örneği uygulanabilir. [enabledManagers](https://docs.renovatebot.com/configuration-options/#enabledmanagers) dışındaki yöneticiler çalışmaz. Mevcut deponuzun diğer yöneticilerini istemeden devre dışı bırakmayın.

```json
{
  "enabledManagers": ["npm", "nuget", "dockerfile"],
  "automerge": false,
  "timezone": "Europe/Istanbul",
  "schedule": ["* 1-3 * * 1"],
  "updateNotScheduled": false,
  "dependencyDashboard": true,
  "separateMinorPatch": true,
  "packageRules": [
    {
      "matchDatasources": ["docker"],
      "pinDigests": true
    },
    {
      "matchManagers": ["nuget"],
      "matchPackageNames": ["Billing.Core", "Billing.Json"],
      "matchUpdateTypes": ["patch"],
      "groupName": "billing-fixes"
    },
    {
      "matchManagers": ["nuget"],
      "matchUpdateTypes": ["major"],
      "dependencyDashboardApproval": true
    }
  ]
}
```

- [Yerel keşif](https://docs.renovatebot.com/modules/platform/local/) için güvenilir bir çalışma kopyasında `renovate --platform=local --dry-run=extract` çalıştırın. Bu deneysel modda `fileCount` ve `depCount` değerlerini inceleyin. Dal açılmaz. `dockerfile` dosyayı okur, `docker` [imaj veri kaynağıdır](https://docs.renovatebot.com/presets-docker/).
- [Bakım aralığı](https://docs.renovatebot.com/configuration-options/#schedule) pazartesi İstanbul saatiyle 01.00 dahil, 04.00 hariçtir. Dakika alanı `*` kalır. Runner bu aralıkta çalışmalı. `updateNotScheduled: false` mevcut normal dalların yenilenmesini de sınırlar. Acil güvenlik düzeltmeleri için ayrı süreci kontrol edin.
- [NuGet](https://docs.renovatebot.com/modules/manager/nuget/) yamaları yalnız listelenen paketler için gruplanır. Minor önerileri ayrıdır. [Dashboard onayı](https://docs.renovatebot.com/key-concepts/pull-requests/) major önerisinin açılması içindir. Birleştirme için PR incelemesi ve CI hâlâ gerekir.

## PR kanıtını doğrulayın

Yeniden oluşturulmuş bir PR’ın güvenilir CI çalışma dizininde `git rev-parse HEAD` ile son commit’i alın. Korumalı dalın zorunlu kontrollerinin aynı SHA üzerinde çalıştığını doğrulayın. Platform birleştirme denemesi yapıyorsa o denemenin SHA’sını kullanın. Kısa SHA önekleri tek başına yeterli değildir. Dockerfile değiştiyse `git diff origin/main...HEAD -- api/Dockerfile` ile registry, sürüm, taban imaj varyantı ve tam digest farkını inceleyin. `digest` mevcut sabitlemenin yenilenmesidir. Yeni imajı derleyip test edin ve o çıktıyı tarayın.

npm için `git diff origin/main...HEAD -- package.json package-lock.json` ile doğrudan ve geçişli sürümleri, kaynak adresini ve bütünlük alanlarını kontrol edin. Onaylı paketleri gizli üretim bilgileri bulunmayan izole CI ortamında `npm ci && npm test && npm run build` ile sınayın. Major güncellemede testler geçse bile derleme eski bir seçenek yüzünden durabilir. Geçiş rehberine göre yapılandırmayı ayrı PR’da düzeltin ve son commit’in tüm kontrollerini tekrarlayın.

GitHub Actions’ta yalnız `pr-gate` [zorunlu kontrol](https://docs.github.com/en/enterprise-cloud@latest/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks) ise önkoşullardan biri atlandığında da sonucu denetleyin. Aşağıdaki işi `jobs` altına ekleyin. İş kod indirmez. `always()` yalnız sonuçları toplayan iş içindir. Dağıtım işi varsayılan başarı koşuluyla çalışmalı.

```yaml
pr-gate:
  needs: [build, test, trivy]
  if: always()
  runs-on: ubuntu-24.04
  permissions: {}
  steps:
    - name: Verify job results
      shell: bash
      run: |
        set -Eeuo pipefail
        test "${{ needs.build.result }}" = success
        test "${{ needs.test.result }}" = success
        test "${{ needs.trivy.result }}" = success
```

Deneme PR’ında taramayı başarısız ve atlanmış durumlarda ayrı ayrı sınayın. İki durumda da `pr-gate` başarısız olmalı. Yeni commit’te üç iş de başarılı olduğunda kontrolün geçtiğini doğrulayın.

NuGet uygulamasında proje ve kilit farkını inceledikten sonra [kilitli geri yükleme](https://learn.microsoft.com/nuget/consume-packages/package-references-in-project-files) uygulayın.

```bash title="Gerçek CI · NuGet doğrulaması" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
git diff origin/main...HEAD -- api/src/Billing.csproj api/src/packages.lock.json api/tests/packages.lock.json
dotnet restore api/Billing.sln --locked-mode && dotnet test api/Billing.sln --no-restore
```

Kilit uyuşmazsa PR’ı durdurun. Yetkili ortamda kilit dosyasını yeniden üretip yeni commit üzerinde kontrolleri tekrarlayın.

## Doğrulama

Botla aynı sürümdeki Renovate CLI kurulu ortamda [yapılandırma doğrulayıcısını](https://docs.renovatebot.com/config-validation/) çalıştırın. Dosya adı açıkça verildiğinde `--no-global` repo düzeyindeki kuralları seçer. `--strict` geçiş gerektiren ayarları da bildirir.

```bash title="Gerçek CI · Renovate CLI" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
renovate-config-validator --strict --no-global renovate.json
jq -e '.automerge == false' renovate.json
```

İki kontrolün de çıkış kodu `0` olmalı. İlk npm pilotunda ayrıca `jq -e '.prConcurrentLimit == 3' renovate.json` kontrolünü çalıştırın. İlk güncelleme PR’ında güvenilir hedef dalı güncel olan temiz bir CI çalışma dizini kullanın.

```bash title="Gerçek CI · PR değişiklikleri" frame="code"
#!/usr/bin/env bash
set -Eeuo pipefail
git diff --stat origin/main...HEAD
git diff origin/main...HEAD -- package.json package-lock.json
```

Beklenmeyen paket kaynağı, yeni kurulum betiği veya ana sürüm değişikliği görürseniz birleştirmeden önce nedenini araştırın. Değişikliği inceledikten sonra üretim sırlarına erişemeyen geçici CI ortamında `npm ci`, `npm test` ve `npm run build` adımlarını çalıştırın. [SonarQube](sonarqube.md) sonucunu ve imaj üreten uygulamalarda [Trivy](../security/trivy.md) raporunu aynı commit ile eşleştirin.
