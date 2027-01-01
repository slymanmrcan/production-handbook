# Oracle Cloud Network (VCN)

OCI'de sunucunun internete çıkması veya dışarıdan erişilebilir olması sadece Linux firewall'a bağlı değildir. En az üç katman birlikte çalışır:

1. OCI network yapısı
2. OCI firewall kuralları
3. Instance üzerindeki Linux firewall

Bu sayfa, bu katmanların ne yaptığını ve production için nasıl düşünmeniz gerektiğini anlatır.

## 1. Temel Model

Bir instance için genel akış şu şekildedir:

- Instance bir `VCN` içinde çalışır.
- Instance bir `Subnet` içine atanır.
- Subnet bir `Route Table` kullanır.
- Public subnet için `Internet Gateway` gerekir.
- Inbound trafik `Security List` veya `NSG` ile izin alır.
- Instance içinde UFW/firewalld/iptables bir ikinci filtre görevi görür.

Basit bir kural:

- Route table "paket nereye gidecek?" sorusunu yanıtlar.
- Security list / NSG "hangi paket izinli?" sorusunu yanıtlar.
- UFW "sunucunun içinde hangi port açık?" sorusunu yanıtlar.

## 2. VCN ve Subnet Seçimi

### Public subnet

Sunucuya doğrudan SSH ile girecekseniz veya web servisi yayınlayacaksanız public subnet kullanırsınız.

Gerekenler:

- Instance'a public IP atanmış olmalı
- Subnet route table'da `0.0.0.0/0 -> Internet Gateway` olmalı
- Ingress kurallarında ilgili portlar açık olmalı

### Private subnet

Veritabanı, queue, internal worker veya sadece bastion arkasında tutulacak sunucular için kullanılır.

Gerekenler:

- Public IP olmamalı
- İnternete çıkış gerekiyorsa NAT benzeri bir çıkış modeli oluşturulmalıdır
- Inbound trafik sadece gerekli iç kaynaklardan gelmeli

> [!NOTE]
> Bu repo'da varsayılan pratik model: public subnet üzerinde az sayıda entry node, private subnet üzerinde veri ve internal servisler.

## 3. Route Table ve Internet Gateway

Route table, subnet içindeki paketlerin dış ağa nasıl çıkacağını belirler. En kritik kural:

```text
Destination: 0.0.0.0/0
Target Type: Internet Gateway
```

Bu kural yoksa sunucu `apt update`, `curl`, `docker pull` gibi dış isteklerde sorun yaşayabilir.

### Kontrol etmeniz gerekenler

1. Internet Gateway `Available` durumda mı?
2. Route table ilgili subnet'e bağlı mı?
3. Route table'da `0.0.0.0/0` kuralı var mı?
4. Instance public subnet'te mi?

Listeleme komutları:

```bash
oci network internet-gateway list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network route-table list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network route-table get --rt-id "$ROUTE_TABLE_ID"
```

## 4. Security List ve NSG Mantığı { #4-security-list-ve-nsg-mantigi }

OCI'de iki farklı network policy katmanı kullanabilirsiniz:

- `Security List`: Subnet seviyesinde çalışır
- `NSG` (Network Security Group): Daha ince hedefleme için VNIC/instance seviyesinde çalışır

Pratik fark:

- Security list bir subnet içindeki tüm instance'ları etkiler.
- NSG sadece bağlandığı kaynakları etkiler.

Genel tavsiye:

- Küçük ve net bir kurulumda security list yeterlidir.
- Aynı subnet içinde farklı roller varsa NSG kullanın.

### Hangi portlar gerekir?

Örnek bir web sunucusu için minimum set:

| Amaç | Protokol | Port | Not |
| :--- | :--- | :--- | :--- |
| SSH | TCP | 22 veya custom | Sadece yönetim IP'lerine açmak daha iyidir |
| HTTP | TCP | 80 | Reverse proxy veya web server |
| HTTPS | TCP | 443 | TLS sonlandırma |

### Stateless / stateful

Mümkün olduğunda stateful kuralları tercih edin. Stateless kural kullanırsanız dönüş trafiği için ek kural gerekebilir.

### Listeleme komutları { #listeleme-komutlari }

```bash
oci network security-list list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network security-list get --security-list-id "$SECURITY_LIST_ID"
oci network nsg list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network nsg rules list --nsg-id "$NSG_ID" --all
```

## 5. Reserved Public IP

Reserved Public IP, instance tekrar oluşturulduğunda ya da VNIC değiştiğinde sabit kalan IP modelidir. DNS, firewall allowlist ve dış sistem entegrasyonları için daha uygundur.

Doğru düşünme şekli:

- Public IP instance'a değil private IP'ye bağlanır.
- Instance yeniden kurulduğunda yeni private IP'ye aynı reserved IP tekrar atanabilir.
- Bu, "kalıcı endpoint" ihtiyacı için kullanılır.

### Kullanım modeli

1. Reserved IP oluştur.
2. Instance'ın VNIC'ine bağlı private IP'yi bul.
3. Reserved IP'yi o private IP'ye ata.
4. Gerektiğinde başka private IP'ye taşı.

Mevcut adresleri listeleyin. **Dene** içinde başlangıçta adres yoktur. Yeni adresi oluşturduktan sonra `PUBLIC_IP_ID` değerini örnek çıktıdan alın.

```bash
oci network public-ip list --compartment-id "$C" --lifetime RESERVED --all
```

CLI ile oluşturma:

```bash
oci network public-ip create \
  --compartment-id "$C" \
  --lifetime RESERVED \
  --display-name prod-web-01-ip
```

Bağlama / taşıma:

```bash
oci network public-ip update \
  --public-ip-id "$PUBLIC_IP_ID" \
  --private-ip-id "$PRIVATE_IP_ID"
```

`ASSIGNED` durumunu ve hedef IP kimliğini doğrulayın.

```bash
oci network public-ip get --public-ip-id "$PUBLIC_IP_ID"
```

## 6. SSH ve Uzak Erişim Prensipleri

SSH erişimi için üç ayrı şey doğru olmalı:

- OCI security list / NSG'de SSH portu açık olmalı
- Instance üzerinde UFW/iptables izin vermeli
- Doğru key pair ile bağlanıyor olmalısınız

Tavsiye edilen model:

- SSH portunu 22'de tutun
- Gerekirse sadece kendi admin IP'nize izin verin
- Root login kapalı olsun
- Non-root sudo kullanıcısı ile girin

Kontrol komutları:

```bash
ip addr
ip route
sudo ufw status verbose
ss -tlnp
```

## 7. Sorun Giderme

### `apt update` / `curl` çalışmıyor { #apt-update-curl-calismiyor }

Kontrol sırası:

1. Route table'da `0.0.0.0/0 -> Internet Gateway` var mı?
2. Instance public subnet'te mi?
3. Security list / NSG outbound kuralları engel mi?
4. DNS çalışıyor mu?

Hızlı test:

```bash
getent hosts github.com
curl -I https://example.com
```

### SSH bağlanmıyor { #ssh-baglanmiyor }

Kontrol sırası:

1. Reserved/public IP doğru mu?
2. Security list / NSG'de port açık mı?
3. Instance içinde UFW portu açık mı?
4. Yanlış subnet'te misiniz?

### IP değişti

Eğer kalıcı endpoint gerekiyorsa reserved public IP kullanın. Ephemeral public IP'ye güvenmeyin.

## 8. Verify Matrix

Alt ağın kullandığı [rota tablosunda](https://docs.oracle.com/en-us/iaas/tools/oci-cli/latest/oci_cli_docs/cmdref/network/route-table/get.html) önce ağ geçidi kimliğini eşleştirin. Aşağıdaki filtreyi `route.jq` olarak kaydedin.

```text
.data["route-rules"][]
| select(.["network-entity-id"] == $id)
| .destination
```

```bash
oci network route-table get --rt-id "$ROUTE_TABLE_ID" | jq -r --arg id "$IG_ID" -f route.jq
oci network internet-gateway get --ig-id "$IG_ID" | jq -r '.data | .["lifecycle-state"], .["is-enabled"]'
```

`0.0.0.0/0` doğru hedefe gitse bile `AVAILABLE` durumundaki geçit devre dışı olabilir. Aynı geçidi kullanan diğer rotaları ve alt ağları çıkarın. Etkinleştirme onayından sonra özel ağ sınırlarını da sınayın.

Bu komutlar network mimarisini doğrulamak için kullanılır:

```bash
oci network vcn list --compartment-id "$C" --all
oci network subnet list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network route-table list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network internet-gateway list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network security-list list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network nsg list --compartment-id "$C" --vcn-id "$VCN_ID" --all
oci network public-ip list --compartment-id "$C" --lifetime RESERVED --all
```

Instance içinde:

```bash
ip addr show
ip route show
sudo ufw status verbose
curl -I https://github.com
```

## 9. Minimum Production Check

Bir sunucuyu production'a açmadan önce şu üç şey tam olmalı:

- Public subnet ise route table + gateway doğru olmalı
- Security list veya NSG gerekli portları açmalı
- Linux firewall sadece gerekli portları kabul etmeli
