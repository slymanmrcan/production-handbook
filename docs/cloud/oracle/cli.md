# OCI CLI (Command Line Interface)

Bu örnekte bir operatör bilgisayarından OCI kaynaklarını yöneteceksiniz. **Dene** yalnız sanal bir profil ve örnek OCID değerleri kullanır. Gerçek anahtar, parola veya hesap bilgisi girmeyin.

## 1. Kurulum

Ubuntu veya Debian üzerinde Python sanal ortamı kullanın. [Oracle’ın manuel kurulum adımlarından](https://docs.oracle.com/en-us/iaas/Content/API/SDKDocs/climanualinst.htm) Python uyumluluğunu kontrol edin. `OCI_VERSION` için onayladığınız tam paket sürümünü seçin. Örnekte bu değişken hazırdır.

```bash
sudo apt update
sudo apt install -y python3-venv
python3 -m venv ~/.oci-cli
~/.oci-cli/bin/python -m pip install "oci-cli==${OCI_VERSION:?}"
export PATH="$HOME/.oci-cli/bin:$PATH"
oci --version
```

## 2. Kimlik doğrulama ve profil

İlk kurulumda [OCI yapılandırma sihirbazını](https://docs.oracle.com/en-us/iaas/Content/API/SDKDocs/cliinstall.htm) kullanın. Mevcut bir profili veya anahtarı ezmeyin. Sihirbaza kullanıcı ve tenancy OCID değerlerini, bölgeyi ve anahtar dizinini girin. Yeni anahtar çifti oluşturmayı seçin ve özel anahtarı parola ile koruyun.

```bash
oci setup config
chmod 600 ~/.oci/config ~/.oci/oci_api_key.pem
```

[API imzalama anahtarı](https://docs.oracle.com/en-us/iaas/Content/API/Concepts/apisigningkey.htm) PEM biçiminde en az 2048 bit RSA olmalı. Yalnız açık anahtarı OCI Console → API Keys bölümüne yükleyin. SSH erişimi için ayrı bir anahtar kullanın. Console'daki parmak izi ile `~/.oci/config` içindeki `fingerprint` alanını karşılaştırın. Dosya yollarını sihirbazdaki seçimlerinize uyarlayın.

```bash
stat -c '%a %n' ~/.oci/config ~/.oci/oci_api_key.pem
export OCI_CLI_PROFILE=DEFAULT
oci iam availability-domain list
```

İki dosya için de `600` bekleyin. Listeleme başarılıysa tenancy ve bölgeyi doğrulayın. Aşağıdaki örneklerde `C` hedef compartment OCID değeridir. Diğer kimlikleri aynı ortamın envanterinden alın.

## 3. OCI CLI Çalışma Modeli { #3-oci-cli-calisma-modeli }

Bu repo için kritik komut kalıpları:

- `--compartment-id`: Neredeyse her listeleme komutunda gerekir.
- `--all`: Sonuçlar sayfalı ise tüm sayfaları toplar.
- `--query`: Gereksiz JSON'u budar, okunabilir çıktı verir.
- `--output table`: İnsan okumasına uygun format.
- `--from-json file://...`: Uzun veya riskli payload'ları dosyadan okutmak için.
- `--wait-for-state`: Create/update işlemleri için bekleme.

Kısa örnek:

```bash
oci network subnet list \
  --compartment-id "$C" \
  --all \
  --output table \
  --query 'data[*].{Name:"display-name", State:"lifecycle-state", CIDR:"cidr-block"}'
```

> [!WARNING]
> `update` komutları çoğu OCI kaynak tipinde tam nesne üzerinden çalışır. Security list, route table ve NSG rule update ederken "sadece bir kural ekliyorum" diye düşünmeyin; mevcut kuralları ezme riski vardır. Production için JSON dosyası ile çalışın.

## 4. Günlük Operasyon Komutları { #4-gunluk-operasyon-komutlari }

### Kaynakları listeleme { #kaynaklari-listeleme }

```bash
oci iam compartment list --compartment-id "$TENANCY_OCID" --all
oci iam region-subscription list --tenancy-id "$TENANCY_OCID"
oci compute instance list --compartment-id "$C" --all
oci network vcn list --compartment-id "$C" --all
oci network subnet list --compartment-id "$C" --all
oci network security-list list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network nsg list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci bv volume list --compartment-id "$C" --all
oci network public-ip list --compartment-id "$C" --lifetime RESERVED --all
```

### Instance üzerinde temel işlemler

Bunlar ayrı seçeneklerdir. Bakım onayı olmadan çalıştırmayın. `RESET` ve `STOP` kesintiye ve kaydedilmemiş verinin kaybına yol açabilir. İşlemden sonra durumunu listeden tekrar kontrol edin.

```bash
oci compute instance action --instance-id "$INSTANCE_ID" --action RESET
oci compute instance action --instance-id "$INSTANCE_ID" --action SOFTRESET
oci compute instance action --instance-id "$INSTANCE_ID" --action STOP
oci compute instance action --instance-id "$INSTANCE_ID" --action START
```

### VCN ve firewall kuralları { #vcn-ve-firewall-kurallari }

Önce mevcut kuralları kaydedin. Tek HTTPS kuralı içeren örneği yalnız boş bir laboratuvar listesinde kullanın. Mevcut listede güncelleme tüm giriş kurallarının yerini alır.

```bash
oci network security-list get --security-list-id "$SECURITY_LIST_ID"
```

`ingress-443.json`

```json
[
  {
    "description": "HTTPS",
    "protocol": "6",
    "source": "0.0.0.0/0",
    "sourceType": "CIDR_BLOCK",
    "tcpOptions": {
      "destinationPortRange": {
        "min": 443,
        "max": 443
      }
    }
  }
]
```

Komut:

```bash
oci network security-list update \
  --security-list-id "$SECURITY_LIST_ID" \
  --ingress-security-rules file://ingress-443.json
```

Güncel listeyi tekrar okuyun. NSG kurallarını ayrıca kontrol edin.

```bash
oci network security-list get --security-list-id "$SECURITY_LIST_ID"
oci network nsg rules list --nsg-id "$NSG_ID" --all
```

### Reserved Public IP

Reserved Public IP, instance'a değil ilgili private IP'ye bağlanır. Bu sayede instance yeniden kurulduğunda ya da VNIC değiştiğinde IP'yi yeniden atayabilirsiniz.

Oluşturma:

```bash
oci network public-ip create \
  --compartment-id "$C" \
  --lifetime RESERVED \
  --display-name prod-web-01-ip
```

Mevcut private IP'ye bağlama:

```bash
oci network public-ip update \
  --public-ip-id "$PUBLIC_IP_ID" \
  --private-ip-id "$PRIVATE_IP_ID"
```

Durum kontrolü:

```bash
oci network public-ip get --public-ip-id "$PUBLIC_IP_ID"
```

## 5. JSON İçin Pratik Çalışma Modeli { #5-json-icin-pratik-calisma-modeli }

Uzun payload'ları komut satırına yazmayın. Dosya kullanın.

Sık kullanılan desen:

`payload.json` içinde tam giriş kuralı kümesini saklayın. **Dene** yalnız yukarıdaki HTTPS örneğini kabul eder. Gerçek ortamda hedefin yalnız edge sunuculara ait olduğunu ve mevcut izinlerin korunduğunu doğrulayın.

```bash
nano payload.json
oci network security-list get --security-list-id "$SECURITY_LIST_ID"
```

```bash
oci network security-list update \
  --security-list-id "$SECURITY_LIST_ID" \
  --ingress-security-rules file://payload.json
```

Bu yaklaşım şu durumlarda daha sağlamdır:

- birden fazla ingress/egress kural
- port aralıkları
- review edilmesi gereken değişiklikler
- CI/CD ile otomasyon

## 6. Verify Matrix

Aşağıdaki komutlar, CLI'nin ve bağlı oldukları OCI kaynaklarının çalışıp çalışmadığını kontrol etmek içindir:

```bash
oci --version
oci setup config --help
oci iam availability-domain list
oci iam region-subscription list --tenancy-id "$TENANCY_OCID"
oci compute instance list --compartment-id "$C" --all --output table
oci network public-ip list --compartment-id "$C" --lifetime RESERVED --all
```

Lokal config doğrulama:

```bash
test -f ~/.oci/config && echo ok
test -f ~/.oci/oci_api_key.pem && echo ok
stat -c '%a %n' ~/.oci/config ~/.oci/oci_api_key.pem
```

## 7. Sorun Çözme Notları { #7-sorun-cozme-notlari }

- `NotAuthenticated` alırsanız fingerprint, public key ve profile alanlarını kontrol edin.
- `Forbidden` alırsanız compartment veya tenancy seviyesinde yetki eksiktir.
- `BadRequest` alırsanız JSON payload alan adları genelde yanlıştır.
- Security list veya route table update ettikten sonra değişiklik anında görünmeyebilir; CLI ile get/list yaparak doğrulayın.

## 8. Pratik Kural

Bir kaynağı elle değiştirmeden önce şu üç soruyu sorun:

1. Bu kaynak hangi compartment'ta?
2. Bu değişiklik tam nesneyi mi güncelliyor?
3. Geri almak için hangi `get` veya `list` komutunu çalıştıracağım?
