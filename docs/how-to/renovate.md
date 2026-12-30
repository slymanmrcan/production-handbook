# Renovate ile bağımlılık güncellemelerini inceleme

Renovate, paket tanımlarını ve kilit dosyalarını okuyarak güncelleme önerileri oluşturur. Örnekte bir npm uygulamasında küçük geliştirme bağımlılıkları gruplanır. Ana sürüm geçişleri ayrı incelenir. Birleştirme kararı ekipte kalır.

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

## Doğrulama

Botla aynı sürümdeki Renovate CLI kurulu ortamda [yapılandırma doğrulayıcısını](https://docs.renovatebot.com/config-validation/) çalıştırın. Dosya adı açıkça verildiğinde `--no-global` repo düzeyindeki kuralları seçer. `--strict` geçiş gerektiren ayarları da bildirir.

```bash
renovate-config-validator --strict --no-global renovate.json
jq -e '.automerge == false and .prConcurrentLimit == 3' renovate.json
```

İki kontrolün de çıkış kodu `0` olmalı. İlk güncelleme PR’ında güvenilir hedef dalı güncel olan temiz bir CI çalışma dizini kullanın.

```bash
git diff --stat origin/main...HEAD
git diff origin/main...HEAD -- package.json package-lock.json
```

Beklenmeyen paket kaynağı, yeni kurulum betiği veya ana sürüm değişikliği görürseniz birleştirmeden önce nedenini araştırın. Değişikliği inceledikten sonra üretim sırlarına erişemeyen geçici CI ortamında `npm ci`, `npm test` ve `npm run build` adımlarını çalıştırın. [SonarQube](sonarqube.md) sonucunu ve imaj üreten uygulamalarda [Trivy](../security/trivy.md) raporunu aynı commit ile eşleştirin.
