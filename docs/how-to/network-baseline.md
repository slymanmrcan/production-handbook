# Netplan ile ağ ve DNS ayarları

Bu örnek Ubuntu Server üzerinde Netplan, `systemd-networkd` ve `systemd-resolved` kullanır. Debian'da önce arayüzü hangi aracın yönettiğini belirleyin. Aynı arayüzü iki farklı araçtan yönetmeyin.

:::caution[Bağlantıyı koruyun]
Uzaktan çalışıyorsanız sağlayıcı konsolunu açıp oturum açabildiğinizi doğrulayın. Mevcut SSH oturumunu koruyun. `192.0.2.0/24` bir dokümantasyon ağıdır. Gerçek sunucuda sağlayıcının tahsis ettiği IP, ağ geçidi ve DNS adreslerini kullanın. DHCP zorunluysa statik IP adımını atlayın.
:::

## 1. Çalışan ayarları kaydedin

`ip -br link` arayüzü, `ip -br addr` adresi ve `ip route` paketlerin izleyeceği yolu gösterir.

```bash
ip -br link
ip -br addr
ip route
resolvectl status
ls -1 /etc/netplan
sudo cat /etc/netplan/90-dns.yaml
```

**Dene** içinde `ens18`, DHCP üzerinden `192.0.2.10/24` alır. Ağ geçidi ve DNS sunucusu `192.0.2.1` adresindedir. Örnekte tek YAML dosyası vardır. Gerçek sistemde dosya adını ve [Netplan'ın birleştirme sırasını](https://netplan.readthedocs.io/en/stable/netplan-generate/) kontrol edin. Eski bir YAML dosyasını aynı dizinde başka bir `.yaml` adıyla bırakmak ayarları değiştirebilir.

Yedek adı daha önce kullanılmamış olmalı. Kopya okunamıyorsa devam etmeyin.

```bash
sudo cp -n /etc/netplan/90-dns.yaml /root/90-dns.yaml.bak
sudo cat /root/90-dns.yaml.bak
```

## 2. Statik adresi hazırlayın

```bash
sudo nano /etc/netplan/90-dns.yaml
```

Dene editöründe dosyayı aşağıdaki örnekle değiştirin. Gerçekte diğer arayüz ve IPv6 ayarlarını koruyun. Dosya `root` sahipliğinde ve `600` izinli olmalı.

```yaml
network:
  version: 2
  ethernets:
    ens18:
      dhcp4: false
      addresses: [192.0.2.20/24]
      routes:
        - to: default
          via: 192.0.2.1
      nameservers:
        addresses: [192.0.2.53]
```

```bash
sudo chmod 600 /etc/netplan/90-dns.yaml
sudo netplan generate
ip -br addr show ens18
```

`generate` dosyayı denetler ve arka uç ayarlarını üretir. Adres hâlâ `.10` olmalıdır. Bir girintiyi bozup yeniden denediğinizde hata alırsınız. Dosyayı düzeltip denetimi yineleyin. Dene yalnızca başlangıçtaki DHCP yapısını ve yukarıdaki örneği tanır.

## 3. Değişikliği sınayın

```bash
sudo netplan try --timeout 120
```

Gerçek makinede süre dolmadan ikinci terminalde yeni adrese SSH ile bağlanın. Aşağıdaki adres, rota ve DNS kontrolleri geçerse ilk konsolda onaylayın. Onaydan sonra yeniden `apply` gerekmez. [Netplan uyarısına](https://netplan.readthedocs.io/en/stable/netplan-try/) göre zaman aşımı veya iptal sonrasında hem etkin durumu hem diskteki dosyayı ayrıca kontrol edin.

**Dene** onay verilmeden sürenin dolduğu dalı gösterir. IP tekrar `.10` olur, diskte statik adres kalır. Yalnızca bu sanal oturumda veya konsol erişimli, doğrulanmış bir test makinesinde doğrudan uygulama adımını deneyin. Gerçek SSH oturumunda başarısız bir denemenin ardından ayarı zorla uygulamayın.

```bash
ip -br addr show ens18
sudo netplan apply
```

## 4. Rota ve DNS doğrulaması

```bash
ip -br addr show ens18
ip route
ip route get 1.1.1.1
readlink -f /etc/resolv.conf
resolvectl dns ens18
resolvectl query example.com
getent hosts app.lab.internal
```

Yeni kaynak adresi `192.0.2.20`, varsayılan ağ geçidi `192.0.2.1` ve DNS sunucusu `192.0.2.53` olmalıdır. Bu örnekte yalnız yeni çözümleyici `app.lab.internal` kaydını bilir. `/etc/resolv.conf` bir bağlantıysa hedefini kontrol edin. Yönetilen dosyanın üzerine yazmayın.

Ağ politikanız izin veriyorsa genel bir ad için doğrudan DNS sorgusuyla karşılaştırın. İç adları haricî çözümleyicilere göndermeyin.

```bash
sudo apt install dnsutils
dig example.com @1.1.1.1 +short
```

Doğrudan sorgunun başarılı olması sistemin seçtiği DNS sunucusunu doğrulamaz. Bir IP adresine ping yanıtı gelmemesi de tek başına rota hatası kanıtı değildir. ICMP filtrelenebilir.

## 5. Geri dönüş

Konsoldan yedeği geri yükleyin. İlk satır hata verirse durun. Önceki adrese ve DNS'e döndüğünüzü kontrol edin.

```bash
sudo cp /root/90-dns.yaml.bak /etc/netplan/90-dns.yaml && sudo netplan generate && sudo netplan apply
ip -br addr show ens18
ip route
resolvectl dns ens18
```

Ayarlar ilk açılışta değişiyorsa [cloud-init ağ yönetimini](cloud-init.md) kontrol edin. Yapılandırmanın sahibi belli olana kadar yeniden başlatmayın.
