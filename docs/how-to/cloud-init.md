# Cloud-init ile ilk açılış

Yeni bir sanal makine oluştururken sağlayıcıya verdiğiniz `user-data`, ilk açılışta kullanıcıları, paketleri ve sistem ayarlarını hazırlayabilir. Önce geçici bir makine kullanın. Sağlayıcının varsayılan hesabını ve kurtarma konsolunu, yeni erişim yolunu doğrulayana kadar koruyun.

## 1. İlk açılışı inceleyin

**Dene** oturumu ilk açılışı tamamlanmış bir Ubuntu 24.04 örneğidir. Süreler ve günlükler örnektir. Komutları sunucu konsolundan çalıştırın. İlk açılış betiğinin içinde kendi tamamlanmasını beklemeyin.

```bash
cloud-init status --long
echo $?
sudo cloud-init analyze blame
sudo journalctl -u cloud-init -u cloud-final --no-pager
sudo tail -n 100 /var/log/cloud-init-output.log
```

[Cloud-init durum komutu](https://docs.cloud-init.io/en/latest/reference/cli.html) güncel sürümlerde hatasız tamamlandığında `0`, çalışmayı durduran hatada `1`, kurtarılabilir hatalarda `2` döndürür. Eski imajlarda sürümü kontrol edin. `status: done` ile birlikte `errors` ve `recoverable_errors` alanlarını okuyun. `analyze blame` süreleri sıralar. En yavaş aşama tek başına hata kanıtı sayılmaz. Günlükleri paylaşmadan önce hassas bilgileri maskeleyin.

## 2. İlk açılış dosyasını hazırlayın

Aşağıdaki dosya örneğinde `ops` bir insan yöneticidir. Sağlayıcı imajına göre varsayılan kullanıcı değişir. `default` girdisini koruyun. Yer tutucuyu yalnız yetkilendirdiğiniz kişinin gerçek **açık** anahtarıyla değiştirin. Parola, özel anahtar veya erişim belirtecini `user-data` içine koymayın.

```yaml
#cloud-config
hostname: web-01
preserve_hostname: false
timezone: UTC
locale: C.UTF-8
package_update: true
package_upgrade: true
package_reboot_if_required: false
users:
  - default
  - name: ops
    groups: [sudo]
    shell: /bin/bash
    lock_passwd: true
    ssh_authorized_keys:
      - ssh-ed25519 PUBLIC_KEY_PLACEHOLDER
disable_root: true
ssh_pwauth: false
packages:
  - curl
  - git
  - jq
  - ufw
```

:::caution[Yönetici erişimini ayrıca doğrulayın]
`lock_passwd: true` yerel parolayı kilitler. `sudo` grubu üyeliği parola isteyen bir politikada tek başına yeterli olmaz. Sağlayıcı konsolundan kurumunuzun yönetici doğrulama yöntemini hazırlayın. Gerekliyse yerel parolayı güvenli konsolda etkileşimli olarak tanımlayın. Genel parolasız yönetici yetkisi vermeyin. CI hesabını ayrı tutun.
:::

[Cloud-init modüllerinde](https://docs.cloud-init.io/en/latest/reference/modules.html) `ssh_pwauth: false` SSH parola yöntemini kapatır. Etkin SSH ayarlarını ve diğer kimlik doğrulama yöntemlerini [SSH rehberiyle](../security/ssh.md) kontrol edin. UFW paketinin kurulması, kuralların etkinleştirildiği anlamına gelmez.

Gerçek dosyayı uyumlu bir test makinesinde `cloud-init schema --config-file user-data.yaml` ile denetleyin. Şema doğrulaması anahtarın kullanılabildiğini kanıtlamaz. Dosyayı sağlayıcıya yeni makine oluştururken verin. **Kendini dene** alıştırması daha küçük, bağımsız bir dosya kullanır. Dene oturumu bu YAML'ı çalıştırmaz.

## 3. Sonucu doğrulayın

```bash
hostnamectl --static
timedatectl
locale
id ops
sudo -l -U ops
systemctl status cloud-final --no-pager
systemctl --failed
```

Makine adı `web-01`, saat dilimi `UTC` ve `LANG` değeri `C.UTF-8` olmalıdır. `cloud-final` tek seferlik çalıştığından `active (exited)` normal olabilir. `sudo -l -U ops` bir yetki sorgusudur. Yeni bir SSH oturumunda `sudo -k && sudo -v` ile gerçek doğrulamayı ayrıca sınayın. Paket yükseltmesi servisleri yeniden başlatabilir. [Bakım ve yeniden başlatma kontrollerini](package-management.md) uygulayın.

## 4. Ağ yönetimi ve geri dönüş

`/etc/netplan` altındaki dosyaları kontrol edin. Sağlayıcı DHCP veya özel yönlendirme gerektiriyorsa ağ yönetimini kapatmayın. Yalnızca sorumluluğu devraldığınızda ve çalışan bir [Netplan yedeğiniz](network-baseline.md) olduğunda [cloud-init ağ ayarını](https://docs.cloud-init.io/en/latest/reference/network-config.html) inceleyin.

```bash
sudo nano /etc/cloud/cloud.cfg.d/99-disable-network-config.cfg
```

Bu isteğe bağlı dosya sonraki açılıştaki ağ üretimini etkiler.

```yaml
network: {config: disabled}
```

```bash
sudo cat /etc/cloud/cloud.cfg.d/99-disable-network-config.cfg
ip route
```

Kaydetmek etkin rotayı değiştirmez. Dene yeniden açılışı modellemez. Vazgeçerseniz dosyanın eski hâlini geri yükleyin. Yeni oluşturduysanız yalnız bu ek dosyayı kaldırın. Konsoldan ağ ve SSH erişimini tekrar doğrulayın.

İlk açılış başarısızsa günlükleri koruyun. Mevcut makinede kurulum adımlarını körlemesine tekrar çalıştırmayın. Düzeltilmiş dosyayla yeni bir test makinesi oluşturun. Kimlik, saat, ağ ve servis kontrolleri geçmeden trafiği taşımayın.
