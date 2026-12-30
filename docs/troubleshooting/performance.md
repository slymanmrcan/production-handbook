# Performans analizi

Raporlar yavaşladı. CPU, bellek ve disk ölçümlerini aynı zaman aralığındaki istek hızı, hata oranı ve p95 ile karşılaştırın. **Dene** içinde sunucu değerleri ve iki yük testi örneği eğitim verisidir. Gerçek bir yük testi çalışmaz.

## CPU kuyruğunu ve bekleyen işleri ayırın

```bash
nproc
uptime
vmstat 1 3
ps aux --sort=-%cpu | head
```

[Linux yük ortalaması](https://man7.org/linux/man-pages/man5/proc_loadavg.5.html) 1, 5 ve 15 dakika için çalışabilir ve kesilemeyen uykudaki işleri kapsar. Kullanılabilir işlemci sayısı, CPU kotası ve normal trafikle birlikte değerlendirin.

[vmstat](https://man7.org/linux/man-pages/man8/vmstat.8.html) ilk rapordaki hızları açılıştan beri geçen süreye göre hesaplar. Süreç ve bellek değerleri anlıktır. Sonraki iki satır birer saniyelik aralıkları gösterir.

| Sinyal | Karşılaştırma |
| --- | --- |
| `r` sürekli yüksek, `id` düşük | Çalışan ve CPU bekleyen işleri çekirdek kapasitesiyle karşılaştırın. [CPU artışı](../runbooks/cpu-spike.md) akışına geçin. |
| `b` veya `wa` artıyor | Blok cihazı ve uzak dosya sistemi gecikmelerini inceleyin. |
| `st` artıyor | Sanal makinenin alamadığı CPU süresini sağlayıcı metrikleriyle eşleştirin. |

[ps](https://man7.org/linux/man-pages/man1/ps.1.html) süreç ömrü boyunca ortalama CPU oranı gösterir. Gerçek makinede `sysstat` kuruluysa `mpstat -P ALL 1 3` ile çekirdekleri, `pidstat -u 1 3` ile süreçleri birkaç aralık boyunca ölçün.

## Bellek ve OOM

```bash
free -h
swapon --show
ps aux --sort=-%mem | head
vmstat 1 3
```

`available` düşerken `si` ve `so` sürekli yükseliyorsa süreçlerin RSS eğilimine bakın. Bir miktar swap kullanımı tek başına baskı kanıtı sayılmaz. Konteyner bellek sınırına sunucuda boş bellek varken de ulaşılabilir.

Aşağıdaki arama gerçek makinenin çekirdek günlüğünü gerektirir. Önce günlüğe erişebildiğinizi ve olayın bu açılışta yaşandığını doğrulayın.

```bash title="Gerçek sunucuda çekirdek kayıtları" frame="code"
sudo journalctl -k -b --no-pager | grep -Ei 'oom|out of memory|killed process'
```

`grep` için 1 eşleşme bulunmadığını gösterir. Eksik kayıtları ve varsa cgroup v2 kapsamındaki `memory.events` sayaçlarını inceleyin. [OOM müdahalesinde](../runbooks/oom-kill.md) sonlandırılan süreçle en çok büyüyen süreci ayırın.

## Disk alanı ve G/Ç beklemesi

```bash
df -h
df -i
ps -eo stat,comm | grep '^D'
echo $?
```

Eğitim örneğinde `D` durumundaki süreç bulunmaz, `grep` 1 döner. Tek örnek kısa beklemeleri kaçırır. `D` kesilemeyen beklemedir. Uzun sürüyorsa depolama, sürücü ve NFS kayıtlarına bakın. Zorla sonlandırma bekleme nedenini ortadan kaldırmaz.

| Gerçek sistemde bulgu | Nasıl ilerlenir? |
| --- | --- |
| Blok veya inode kalmadı | [Disk alanı](../runbooks/disk-full.md) ile [inode tükenmesini](../runbooks/inode-full.md) ayrı değerlendirin. |
| Cihazda bekleme var | `sysstat` ile `iostat -xz -y 1 3` çalıştırın. `-y` ilk toplu raporu atlar. `await` ve kuyruk derinliğini olağan yükle kıyaslayın. |
| Yazma hızı arttı | Yetkili oturumda araç ve çekirdek desteği varsa `sudo iotop -oPa` ile yazan süreçleri bulun. [Disk G/Ç](../runbooks/disk-io.md) akışını izleyin. |

[iostat](https://man7.org/linux/man-pages/man1/iostat.1.html) içindeki `%util` paralel çalışan SSD ve RAID cihazlarında tek başına kapasite sınırını göstermez.

## Sunucu sakinse bağlantı havuzunu inceleyin

Bu provada `pool.tsv` ilk ölçümün sabit kaydıdır. `metrics.tsv` her sanal başlatmada o ayara ait eğitim örneğini alır. Duran serviste son kayıt eski kalır.

```bash
systemctl is-active reports
systemctl cat reports
cat pool.tsv
tail -n 1 metrics.tsv
```

İlk örnekte 32 bağlantı da kullanımda, 19 iş bekliyor. Gerçekte önce yavaş sorguları, kilitleri ve tüm kopyaların toplam bağlantı bütçesini inceleyin. Havuzu küçültmek beklemeyi artırabilir. Buradaki 8 değeri yalnız bu deney içindir.

**Yalnız Dene içinde** tek ayarı değiştirin. Herhangi bir adım başarısızsa devam etmeyin.

```bash
sudo cp -n /etc/systemd/system/reports.service.d/50-local.conf /etc/systemd/system/reports.before
sudo nano /etc/systemd/system/reports.service.d/50-local.conf
```

```ini
[Service]
Environment=DB_POOL_SIZE=8
```

```bash
sudo systemd-analyze verify reports.service
sudo systemctl daemon-reload
tail -n 1 metrics.tsv
sudo systemctl restart reports
systemctl is-active reports
cat metrics.tsv
```

[daemon-reload](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html) sonrasında henüz yeni ölçüm yoktur. Yeni süreçle gelen örnekte p95 1900 ms'den 240 ms'ye, bekleyen sayısı 19'dan 1'e iner. Bu iki değer havuz boyutundan hesaplanmaz. Üretimde benzer yük, hata oranı ve tamamlanan iş sayısıyla bağımsız ölçüm yapın.

## Geri alın ve karşılaştırın

```bash
sudo cp /etc/systemd/system/reports.before /etc/systemd/system/reports.service.d/50-local.conf
sudo systemd-analyze verify reports.service
sudo systemctl daemon-reload
sudo systemctl restart reports
systemctl is-active reports
systemctl cat reports
tail -n 1 metrics.tsv
```

Provada ilk ayar ve ilk ölçüm yeniden görünmeli. Gerçekte hata, gecikme veya kuyruk yaşı artarsa denemeyi durdurup önceki güvenli ayarı geri alın. Sürekli yeniden başlatmak yerine [olay kaydına](index.md) karşılaştırılabilir ölçümleri ekleyin.
