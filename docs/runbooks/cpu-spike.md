# CPU kullanımında ani artış

İstek gecikmesi artarken sunucu yükü yükseliyor. Trafik, dağıtım ve zamanlanmış işleri aynı UTC aralığında karşılaştırın. Tanımadığınız süreç, başarılı giriş veya dış bağlantı varsa işlem durdurmadan [şüpheli sunucu](suspected-compromise.md) akışına geçin.

## Kullanımı ve beklemeyi ayırın

```bash
date -u
nproc
uptime
vmstat 1 3
ps -eo pid,ppid,cmd,%cpu,%mem --sort=-%cpu | head -10
pidstat -u 1 5
```

**Dene** içinde dört işlemci ve `sysstat` hazırdır. `ps` süreç ömrünün ortalamasını, `pidstat` aralık ölçümlerini gösterir. Çok iş parçacıklı süreçler %100'ü aşabilir. Komut satırlarını paylaşmadan önce gizli değerleri çıkarın.

`vmstat` son aralıklarında `r` yüksek, `id` düşükse çalışabilir işlerin sayısını CPU kapasitesiyle karşılaştırın. `b` ve `wa` artıyorsa [disk beklemesini](disk-io.md), `st` yükseliyorsa sanallaştırma katmanını araştırın. Yük ortalaması müdahaleden sonra gecikmeli değişir.

```bash
systemctl status export-worker --no-pager
cat /etc/systemd/system/export-worker.service.d/50-local.conf
systemctl show export-worker -p CPUQuotaPerSecUSec
tail -n 1 worker.tsv
```

Örnek yükte dört işçi %352 CPU kullanıyor. Kullanıcı isteği p95 değeri 920 ms, kuyruk yaşı 4 saniye. İş sahibiyle tekrar işleme riskini değerlendirin. Devam eden işi güvenli noktaya getirmeden yeniden başlatmayın.

## Pilot işçiyi sınırlayın

[CPUQuota=200%](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html) iki CPU süresine karşılık gelen toplam üst sınırdır. Belirli çekirdekleri ayırmaz. `WORKERS` uygulamanın kendi ayarıdır. Yalnız sanal pilotta ikisini birlikte uyguluyoruz. Gerçek ölçümde her değişkenin etkisini ayrı sınayın.

```bash
sudo cp -n /etc/systemd/system/export-worker.service.d/50-local.conf /etc/systemd/system/export-worker.before
sudo nano /etc/systemd/system/export-worker.service.d/50-local.conf
```

```ini
[Service]
CPUQuota=200%
Environment=WORKERS=2
```

```bash
sudo systemd-analyze verify export-worker.service
sudo systemctl daemon-reload
sudo systemctl restart export-worker
```

## Sonucu doğrulayın

```bash
systemctl is-active export-worker
systemctl show export-worker -p CPUQuotaPerSecUSec
cat worker.tsv
```


## Geri dönüş provası

Aşağıdaki adımlar yalnız sanal oturumda ilk ayarı geri getirir. Gerçekte önce yedeğin bu olaya ait olduğunu ve yük altında geri dönmenin güvenli olduğunu doğrulayın. Her adımda hata varsa durun.

```bash
sudo cp /etc/systemd/system/export-worker.before /etc/systemd/system/export-worker.service.d/50-local.conf
sudo systemd-analyze verify export-worker.service
sudo systemctl daemon-reload
sudo systemctl restart export-worker
systemctl show export-worker -p CPUQuotaPerSecUSec
cat worker.tsv
```

Eğitim kaydında p95 180 ms'ye inerken kuyruk yaşı 18 saniyeye çıkar. Geri dönüşte ilk ayar ve ölçüm görülür. Bu değerler hazır örneklerdir. Gerçekte eşit trafik altında tamamlanan iş sayısı, hata oranı, p95 ve en eski işin yaşını karşılaştırın. Kuyruk hedefi aşılıyorsa işi yoğun saatlerin dışına alın. Yük diğer düğümlere yayılıyorsa [olay yönetimini](incident-response.md) başlatın.
