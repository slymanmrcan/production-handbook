# Sistem, servis ve süreç komutları

**Dene** içinde `nginx` web trafiğini karşılar. `batch` ayrı bir arka plan işidir. Önce durumu okuyun. Kesinti ve öncelik denemelerini yalnız sanal oturumda yapın.

## Çalışıyor mu, açılışta başlayacak mı?

```bash
systemctl --failed
systemctl status nginx --no-pager -l
systemctl is-active nginx
systemctl is-enabled nginx
journalctl -u nginx -b -n 20 --no-pager
```

[systemctl](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html) ile `is-active` şimdiki durumu, `is-enabled` birimin etkinleştirme durumunu sorgular. `status` geçmişin yalnız bir kısmını gösterir. [journalctl](https://www.freedesktop.org/software/systemd/man/latest/journalctl.html) için `-b` bu açılışı, `-u` birimi, `-n` son kayıt sayısını seçer. `-p err` hata ve daha yüksek öncelikleri kapsar.

```bash
uptime
free -h
ps aux --sort=-%cpu | head
ps aux --sort=-%mem | head
```

`ps` içindeki CPU yüzdesi sürecin ömrü boyunca ortalamadır. Güncel eğilimi [aralıklı ölçümle](../../troubleshooting/performance.md) karşılaştırın. Komut satırları sır içerebilir. Çıktıyı olduğu gibi paylaşmayın.

## Başlatma, durdurma ve yeniden yükleme

Sanal `batch` servisini durdurun. `inactive` yanıtından hemen sonra çıkış kodunu okuyun. Açılış ayarı aynı kalmalı.

```bash
sudo systemctl stop batch
systemctl is-active batch
echo $?
systemctl is-enabled batch
sudo systemctl start batch
systemctl is-active batch
```

| İşlem | Etki |
| --- | --- |
| `enable`, `disable` | Açılış bağlantılarını değiştirir. `--now` ile çalışma durumunu da değiştirir. |
| `mask`, `unmask` | Başlatmayı engeller veya engeli kaldırır. Çalışan süreç ayrıca durdurulmadıkça sürebilir. |
| `reload` | Destekleyen servise kendi yapılandırmasını yeniden okutur. |
| `restart`, `reload-or-restart` | Bağlantılar kesilebilir. İkinci işlem yeniden yükleme desteklenmiyorsa servisi yeniden başlatabilir. |
| `daemon-reload` | systemd birimlerini ve bağımlılıklarını yeniden okur. Mevcut sürecin başlatma ayarları korunur. |

Nginx'te önce [yapılandırmayı sınayın](../../how-to/nginx.md). Başarısızsa son çalışan dosyaya dönüp testi yineleyin.

```bash
sudo nginx -t && sudo systemctl reload nginx
systemctl is-active nginx
journalctl -u nginx -b -n 5 --no-pager
journalctl -u nginx --since "1 hour ago" --no-pager
```

Gerçek olayda `journalctl -u nginx -f` ile yeni kayıtları izleyin. Bitirmek için Ctrl+C kullanın. Test başarısız olursa `&&` yeniden yüklemeyi engeller. İlk hatayı düzeltip testi yineleyin.

## Arka plan işinin CPU önceliği

Sanal makinede tek `batch` süreci var. Başlangıçta [Nice](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) değeri 0. Normal zamanlama altında sayıyı artırmak diğer işlere göre önceliği düşürür. CPU yüzdesine üst sınır koymaz.

```bash
systemctl cat batch
ps -C batch -o ni=
sudo cp -n /etc/systemd/system/batch.service.d/50-local.conf /etc/systemd/system/batch.before
sudo nano /etc/systemd/system/batch.service.d/50-local.conf
```

Kesitin tamamını değiştirin. Dağıtımla gelen asıl birimi koruyun.

```ini
[Service]
Nice=10
```

```bash
sudo systemd-analyze verify batch.service
sudo systemctl daemon-reload
systemctl show batch -p Nice
ps -C batch -o ni=
```

Yönetici yeni değeri okur, çalışan süreç hâlâ 0 gösterir. Dene başlangıç ve hedef dosyasını karşılaştırır. Gerçekte [verify](https://www.freedesktop.org/software/systemd/man/latest/systemd-analyze.html) ile birim ve bağımlılık hatalarını inceleyin. İşin güvenle durdurulabildiğini doğrulayın.

```bash
sudo systemctl restart batch
ps -C batch -o ni=
journalctl -u batch -b -n 5 --no-pager
```

Yeni süreçte 10 beklenir. Gerçek sunucuda işin bitiş süresini ve kuyruk yaşını da karşılaştırın.

## Geri alın

```bash
sudo cp /etc/systemd/system/batch.before /etc/systemd/system/batch.service.d/50-local.conf
sudo systemd-analyze verify batch.service
sudo systemctl daemon-reload
sudo systemctl restart batch
ps -C batch -o ni=
```

İlk değer geri gelmeli. Bir aşama başarısızsa durun. Dosyanın kaynağını gerçek sunucuda `systemctl show batch -p FragmentPath -p DropInPaths` ile bulun. Açılış gecikmesinde `systemd-analyze blame` ve `systemd-analyze critical-chain` çıktılarını birlikte inceleyin. Paralel başlayan birimlerin sürelerini toplamayın.

| Gerçek sistemde amaç | Kontrol |
| --- | --- |
| Çalışan süreci tanımak | `ps -p "$PID" -o pid,ppid,user,stat,comm` ile doğrulanmış sayısal PID'nin adını, sahibini ve üst sürecini kontrol edin. |
| Geçici öncelik değişikliği | `nice` yeni komuta, `renice` mevcut sürece uygulanır. Önceki değeri kaydedin. Önceliği geri yükseltmek ek yetki gerektirebilir. |
| Süreci durdurmak | Önce birimin kendi durdurma yolunu kullanın. Elle sinyal gerekiyorsa PID'yi ve sahibini yeniden doğrulayın. `SIGTERM` sonrasında kapanmayı bekleyin. `SIGKILL` uygulamaya temizlik süresi bırakmaz. |

SSH servisini durdurmak veya kurtarma hedefine geçmek uzak yönetimi kesebilir. [Erişim kurtarma planını](../../runbooks/ssh-lockout.md) hazır tutun.
