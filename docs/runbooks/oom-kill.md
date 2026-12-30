# Bellek baskısı ve OOM sonlandırması

İşçi süreci kayboluyor veya sürekli yeniden başlıyor. Yeni işleri yavaşlatın ve yarıda kalan işlerin yeniden denenebilir olduğunu doğrulayın. İşletim sisteminin, hizmetin veya konteynerin hangi sınırı uyguladığını bulun. Bir OOM kaydı tek başına bellek sızıntısı kanıtı değildir.

## Sonlandırma kanıtını bulun

```bash
date -u
free -h
swapon --show
vmstat 1 3
sudo journalctl -k -b --no-pager | grep 'Killed process'
```

**Dene** seçilmiş bir çekirdek kaydını gösterir. `render` hizmeti kendi cgroup sınırına ulaşıyor. Sunucuda hâlâ bellek bulunabilir. Gerçekte olayın aynı açılışta olduğunu doğrulayın. Eşleşme yoksa erişim hatalarını, önceki açılışı, kullanıcı alanındaki bellek yöneticisini ve konteyner olaylarını inceleyin.

```bash
systemctl is-active render
systemctl show render -p MemoryCurrent -p MemoryMax
grep '^oom_kill ' /sys/fs/cgroup/system.slice/render.service/memory.events
cat /etc/systemd/system/render.service.d/50-local.conf
```

[Cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) için gerçek yolu `systemctl show render -p ControlGroup --value` ile bulun. `memory.events` sayaçları alt grupları da kapsayabilir. Başlangıç değerini, süreç grubu kimliğini ve gözlem süresini kaydedin.

## Sınırı koruyarak eşzamanlılığı azaltın

Sanal uygulamada dört işçi var. Bir işçi yaklaşık 180 MiB kullanabiliyor. Ortak bellek, ek süreçler ve önbellek nedeniyle toplamı ayrıca ölçün. [MemoryMax](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html) örnekte 512 MiB. Sınırı kaldırmadan iki işçiyi deneyin.

Yalnız provada işleri güvenli noktada durdurun. Her doğrulama başarısızlığında işlemi kesin.

```bash
sudo cp -n /etc/systemd/system/render.service.d/50-local.conf /etc/systemd/system/render.before
sudo nano /etc/systemd/system/render.service.d/50-local.conf
```

```ini
[Service]
Environment=WORKERS=2
MemoryMax=512M
```

```bash
sudo systemd-analyze verify render.service
sudo systemctl daemon-reload
sudo systemctl restart render
```

## Sonucu doğrulayın

```bash
systemctl is-active render
systemctl show render -p MemoryCurrent -p MemoryMax
grep '^oom_kill ' /sys/fs/cgroup/system.slice/render.service/memory.events
sudo journalctl -k -b --no-pager | grep 'Killed process'
```

Eğitimde yeni grubun sayacı 0, eski sonlandırma hâlâ günlükte. Gerçekte yeniden başlatma sayacı her zaman sıfırlamaz. Aynı grubun sayacında artış, belleğin yük bittikten sonra geri düşüp düşmediği, iş başarısı ve kuyruk yaşı önemlidir.

## Geri dönüş ve devir

İş teslim süresi bozulursa yükü başka sağlıklı işçilere aktarın. Önceki çalışan kesiti güvenli kapasitede geri yükleyip doğrulama sırasını tekrar edin. Aynı yükte dört işçiye dönmek arızayı tekrarlayabilir. Devam eden büyümede sürüm, yük ve zaman serisini uygulama ekibine verin. [Servis kesintisi](service-down.md) veya [geri alma](deploy-rollback.md) akışını başlatın.
