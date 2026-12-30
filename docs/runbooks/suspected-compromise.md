# Şüpheli Sunucu ve Yetkisiz Erişim

Ubuntu/Debian sunucusunda tanınmayan bir başarılı giriş, beklenmeyen root yetkisi, yeni SSH anahtarı, servis veya bağlantı gördüğünüzde bu runbook'u açın. Zamanı UTC olarak kaydedin ve olay boyunca aynı zaman aralığını kullanın.

:::caution[İlk karar]
Yetkisiz erişime veya devam eden veri aktarımına dair güçlü bulgu varsa, güvenilir bir yönetim konsolundan sunucunun giriş ve çıkış trafiğini izole edin. Yönetim erişimini konsol ya da kontrollü inceleme ağı üzerinden koruyun. Load balancer'dan çıkarmak tek başına ağ izolasyonu sağlamaz.

İlk incelemede süreç öldürme, restart, reboot, paket veya tarayıcı kurulumu, log temizliği ve bütünlük referansını yenileme işlemlerini erteleyin. Ağ izolasyonu mümkün değilse ve aktif zarar sürüyorsa, olay sorumlusu müdahalenin etkisini ve uçucu kanıt kaybını birlikte değerlendirmelidir.
:::

**Dene** içinde günlükler ve oturumlar eğitim verisidir. Şüpheli bir ana makinede çalıştırılan yerel komutların doğru sonuç vereceğini varsaymayın. Gerçek kimlik, dosya ve süreç kanıtı gerektiren örnekler ayrıca işaretlidir.

## 1. Giriş kayıtları ve yetkiler

Örnek son 48 saati kapsar. İlk şüpheli olay daha eskiyse aralığı genişletin.

```bash
date -u
hostname
who
sudo journalctl --utc -u ssh.service --since '48 hours ago' --no-pager
sudo journalctl --utc -t sudo --since '48 hours ago' --no-pager
```

- SSH logunda `Accepted` satırındaki kullanıcıyı, saati, kaynak IP'yi ve varsa anahtar parmak izini bilinen VPN, bastion ve deploy kayıtlarıyla karşılaştırın. Başarısız denemeler tarama veya parola tahmini sinyali verir. Başarılı girişin yetkili olup olmadığını envanter ve ayrı log kaynağıyla doğrulayın.
- İmaj SSH kayıtlarını dosyada tutuyorsa, mevcut `/var/log/auth.log` ve rotasyonlarını da kontrol edin. Log hiç yoksa veya zaman aralığında boşluk varsa kayıt kaynağını, retention'ı ve aynı aralıktaki sunucu dışı logları kontrol edin.
- Cloud konsolu, IAM, instance erişim araçları, CI deploy ve uygulama girişleri ayrı kayıtlar üretir. Şüpheli erişim SSH dışında başlamış olabilir.

```bash
getent group sudo
```

```bash title="Gerçek sunucuda yetkili hesap ve SSH ayarları" frame="code"
getent passwd | awk -F: '$3 == 0 {print $1, $6}'
sudo sshd -T | grep -E '^(authorizedkeysfile|authorizedkeyscommand|trustedusercakeys) '
```

UID 0 hesaplarını, yetkili kullanıcıları ve `sudoers` değişikliklerini onaylı envanterle karşılaştırın. SSH yapılandırmasında `Match` blokları varsa gerçek bağlantı bağlamıyla `sshd -T -C` kullanın. Şüpheli hesabın etkin `AuthorizedKeysFile` yolunda anahtarları parmak iziyle inceleyin. Örnek varsayılan yolu kullanır.

```bash title="Onaylı hesap ve anahtar yolu ile" frame="code"
sudo ssh-keygen -lf /home/deployer/.ssh/authorized_keys
```

## 2. CPU, Süreç ve Bağlantılar

```bash
uptime
vmstat 1 6
sudo ss -lntup
```

```bash title="Gerçek süreç ve bağlantı kayıtları" frame="code"
ps -eo pid,ppid,user,stat,etime,pcpu,comm --sort=-pcpu | head -n 20
ps -eo pid,ppid,stat,comm | awk 'NR == 1 || $3 ~ /^Z/'
sudo ss -Htnp state established
```

- `vmstat` ilk veri satırında CPU için açılıştan beri ortalamayı, sonraki satırlarda örnekleme aralıklarını gösterir. `us` ve `sy` CPU kullanımını, `wa` disk veya diğer I/O beklemesini, `st` sanallaştırma kaynaklı beklemeyi araştırmak için ayrıştırın. `ps` CPU yüzdesi süreç ömrü ortalamasıdır. Anlık kullanım için `top` ile birkaç yenileme izleyin.
- `Z` veya `<defunct>` bitmiş ve ebeveyni tarafından toplanmamış bir süreçtir. O anda CPU harcamaz. Birikiyorsa `PPID` üzerinden ilgili uygulamayı inceleyin. CPU sıçramasını backup, zamanlanmış işler, deploy ve trafik artışıyla karşılaştırın. Normal CPU seviyesinde de yetkisiz erişim sürebilir.
- `ss` çıktısındaki yerel ve karşı uçları PID ile eşleştirin. Bu anlık görünüm, bağlantının yönünü veya geçmişini tek başına vermez. Kısa ömürlü bağlantılar ve container ağları için mevcut ağ, proxy veya sağlayıcı akış kayıtlarına bakın.

Bir PID tanınmıyorsa örnekteki numarayı gerçek PID ile değiştirin. Sahibi, ebeveyni, dosya yolu ve cgroup bilgilerini kayıt altına alın. Bir süreç güncelleme sonrası da silinmiş bir dosyayı kullanmaya devam edebilir. Yol ve zaman bilgilerini deploy kaydıyla karşılaştırın.

```bash title="Gerçek süreç kimliğini doğruladıktan sonra" frame="code"
pid=1234
ps -p "$pid" -o pid,ppid,user,lstart,stat,comm
sudo readlink "/proc/$pid/exe"
sudo cat "/proc/$pid/cgroup"
systemctl status "$pid" --no-pager
```

Docker kullanılıyorsa çalışan ve durmuş container'ları bilinen Compose servisleri ve deploy edilmiş imajlarla karşılaştırın.

```bash
sudo docker ps -a --no-trunc --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
sudo docker stats --no-stream
```

## 3. Beklenmeyen Kalıcılık

```bash
systemctl list-unit-files --type=service --no-pager
sudo ls -la /etc/systemd/system
sudo ls -la /etc/cron.d
sudo ls -la /var/spool/cron/crontabs
echo $?
```

Sanal makinede son dizin yoktur. `ls` bu durumda 2 döner. Buradan zamanlanmış iş olmadığı sonucu çıkmaz. Gerçek sunucuda `systemctl list-timers --all --no-pager` ve `sudo crontab -u root -l` ile zamanlanmış işleri inceleyin.

Service ve timer listesini bilinen kurulumla karşılaştırın. Şüpheli unit için `systemctl cat UNIT` ile kaynak dosyayı ve drop-in'leri görün. Varsa şüpheli kullanıcının crontab'ını ve kullanıcı seviyesindeki systemd unit'lerini de kontrol edin. Eksik dizin, crontab veya log için komutun döndürdüğü durumu kaydedin. Önceden kurulmuş [AIDE](../security/fim.md) için güvenilir sunucu dışı referans kullanın.

## 4. Kanıt kopyalarını doğrulayın

Bu adımı **yalnız yalıtılmış inceleme ortamında** çalışın. Eğitimde iki kısa örnek dosya hazırdır. Gerçekte kaynak medyayı salt okunur koruyun. Adli kopyayı yetkili ekibin onaylı yöntemiyle alın. Basit `cp` bütün üst verileri ve gözetim zincirini korumaz.

```bash
umask 077
mkdir evidence
stat -c '%a' evidence
```

Dizin önceden varsa durun. Yeni olay için boş, erişimi kısıtlı bir hedef kullanın. Örnekte izin `700` olmalı.

```bash
cp ssh.log evidence/ssh.log
cp sudo.log evidence/sudo.log
sha256sum evidence/ssh.log evidence/sudo.log > evidence/SHA256SUMS
stat -c '%a' evidence/SHA256SUMS
```

```bash
sha256sum -c evidence/SHA256SUMS
echo $?
umask 022
```

İki dosya da doğrulanmalı. Dene yalnız bilinen iki eğitim kopyasının özetini tanır. Son komut sanal oturumun ilk maskesine döner. Eşleşme, dosyanın özet alındıktan sonra aynı kaldığına dair kanıttır. Kaynağın güvenilirliğini ayrıca denetleyin. Bağımsız özet kaydını, kimden kime teslim edildiğini ve UTC zamanını koruyun. Uyuşmazlıkta dosyaları değiştirmeden inceleme ekibine devredin.

## 5. İzolasyon ve kurtarma

1. Zaman aralığını, host kimliğini, komutları, çıktıları, hata mesajlarını ve yapılan müdahaleleri kaydedin. Kopyaları yetkisi sınırlı, sunucu dışı depoda saklayın. Şifreleri, token'ları ve tam logları genel kanallara göndermeyin. Bulut disk snapshot'ının kimliğini kaydedin. Disk snapshot'ı RAM'deki uçucu veriyi içermez.
2. Yerel kayıtları merkezi loglar, sağlayıcı denetim kayıtları ve bilinen deploy geçmişiyle karşılaştırın. Root yetkisine ulaşıldıysa yerel log ve araçlar değiştirilmiş olabilir. Tarama sonucu temiz görünse de bu olasılığı hesaba katın.
3. Root erişimi doğrulanırsa veya sistem bütünlüğünü güvenilir biçimde kuramıyorsanız, etkilenen sunucuyu izole tutun ve doğrulanmış imajdan yeniden kurun. İlk erişim yolunu kapatın. Etkilenmiş anahtarları, API token'larını ve diğer kimlik bilgilerini güvenilir bir sistemden iptal edip döndürün. Yedeğin olay öncesine ait sürümünü ve içeriğini doğrulayarak geri yükleyin.

[CISA olay müdahalesi kontrol listesi](https://www.cisa.gov/sites/default/files/2025-03/StopRansomware-Guide%20508.pdf) · [NIST olay müdahalesi önerileri](https://csrc.nist.gov/pubs/sp/800/61/r3/final)

## 6. Doğrulama

SSH ve sudo oturumlarını aynı host, UTC aralığı, kullanıcı ve süreç ilişkisiyle eşleştirin. PID tek başına yeterli değildir. Merkezi kopyayı salt okunur tutun. Beklenmeyen yönetici oturumu doğrulanırsa izolasyonu sürdürün ve olay sahibine zaman çizelgesiyle teslim edin. Tek anahtar değişikliği sistemin güvenilirliğini geri kazandırmaz.

Yeni veya kurtarılan sunucuyu trafiğe almadan önce SSH ve dinleyicileri doğrulayın.

```bash
sudo sshd -t
sudo ss -lntup
sudo journalctl --utc -u ssh.service --since '30 minutes ago' --no-pager
```

- Beklenen SSH hesabıyla test girişi yapın ve olayın merkezi loga doğru host ve saatle ulaştığını doğrulayın.
- Dinleyen portları, container'ları, systemd unit'lerini ve timer'ları onaylı envanterle karşılaştırın.
- Etkilenmiş kimlik bilgilerinin iptal edildiğini ve ilk erişim yolunun kapandığını doğrulayın. Trafiği kademeli açıp [üretime hazırlık kontrollerini](../checklists/prod-ready.md) tamamlayın.

Sinyal bilinen bir iş yüküyle örtüşüyorsa [CPU Spike](cpu-spike.md) rehberiyle devam edin. Düzenli izleme için [Güvenlik İzleme](../security/monitoring.md) ve [Merkezi Loglama](../how-to/centralized-logging.md) sayfalarına dönün.
