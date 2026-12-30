# Disk G/Ç gecikmesi

Raporların p95 süresi yedekleme sırasında yükseliyor. Denemeden önce rapor isteği hızını, yedekleme bitiş hedefini ve son başarılı yedeğin yaşını kaydedin. Çekirdek cihaz hatası veya salt okunur bağlama varsa yük testini durdurun ve depolama ekibini çağırın.

## Aygıtı ve okuyan işi eşleştirin

```bash
date -u
findmnt -n -o SOURCE -T /srv/reports
vmstat 1 3
systemctl is-active backup
cat readers.log
tail -n 1 io.tsv
```

**Dene** içinde `readers.log` olay anındaki örnek `pidstat` kesitidir. `io.tsv` iki yük profiline ait eğitim ölçümlerini gösterir. `r_await` okuma isteklerinin kuyrukta ve aygıtta geçirdiği ortalama süreyi kapsar. İlk örnek 88 ms. `vmstat` için son iki aralıktaki `b` ve `wa` değerlerini karşılaştırın.

Gerçek sistemde `sysstat` varsa aşağıdaki ölçümleri aynı yükte alın. `-y` açılıştan beri biriken ilk cihaz raporunu atlar.

```bash title="Gerçek aygıt ve süreç ölçümü" frame="code"
iostat -xz -y 1 3
sudo pidstat -d 1 3
```

[iostat](https://man7.org/linux/man-pages/man1/iostat.1.html) çıktısında kuyruk derinliğini, okuma ve yazma gecikmesini normal değerle karşılaştırın. Paralel çalışan cihazlarda `%util` tek başına kapasite sınırını belirlemez. LVM veya RAID altında fiziksel yolu depolama ekibiyle eşleştirin.

## Tek bir yedekleme işinde sınır deneyin

Sanal sunucuda cgroup v2 ve G/Ç denetleyicisi etkin. `/dev/vdb` doğrudan kullanılan aygıt. [IOReadBandwidthMax](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html) birim için bu aygıttan okuma hızını sınırlar. Bu değer örneğe özeldir.

```bash
cat /etc/systemd/system/backup.service.d/50-local.conf
```

Aşağıdaki kesit yalnız sanal ortam içindir. Üretimde yarım kalan işin nasıl kurtarılacağını bilmeden yedeklemeyi yeniden başlatmayın. Her adımda hatayı kontrol edin.

```bash
sudo cp -n /etc/systemd/system/backup.service.d/50-local.conf /etc/systemd/system/backup.before
sudo nano /etc/systemd/system/backup.service.d/50-local.conf
```

```ini
[Service]
IOReadBandwidthMax=/dev/vdb 20M
```

```bash
sudo systemd-analyze verify backup.service
sudo systemctl daemon-reload
sudo systemctl restart backup
```

## Sonucu doğrulayın

```bash
systemctl is-active backup
vmstat 1 3
cat io.tsv
```


## Geri dönüş provası

Aşağıdaki adımlar yalnız sanal oturumda ilk ayarı geri getirir. Gerçekte önce yedeğin bu olaya ait olduğunu ve yük altında geri dönmenin güvenli olduğunu doğrulayın. Her adımda hata varsa durun.

```bash
sudo cp /etc/systemd/system/backup.before /etc/systemd/system/backup.service.d/50-local.conf
sudo systemd-analyze verify backup.service
sudo systemctl daemon-reload
sudo systemctl restart backup
vmstat 1 3
cat io.tsv
```

Pilot örneğinde son ölçüm 9 ms, geri dönüşten sonra yeniden 88 ms olur. Bu süreler sabit eğitim verisidir. Gerçek denemede rapor p95'i iyileşirken yedekleme penceresi aşılıyorsa pilotu sonlandırın ve işleri farklı saatlere alın. Yedeğin kullanılabildiğini [geri yükleme provasıyla](../how-to/disaster-recovery-drill.md) doğrulayın.
