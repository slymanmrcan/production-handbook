# Komut indeksi

Bir uyarı aldığınızda önce doğru sunucuya bağlı olduğunuzu ve olayın saatini doğrulayın. **Dene** her sayfada ayrı bir Ubuntu oturumu açar. Adresler, PID'ler ve yük değerleri eğitim örneğine aittir. Gerçek sistemde kendi servis adınızı ve ölçüm aralığınızı kullanın.

## İlk dakika

```bash
date -u
hostname
whoami
uptime
systemctl --failed
```

Saati izleme ekranındaki saat dilimiyle eşleştirin. `--failed` yalnız şu anda hata durumundaki birimleri listeler. Geçmiş bir çökme veya istek hatası burada görünmeyebilir.

```bash
free -h
df -h
df -i
sudo ss -lntup
```

Bellekte `available` sütununa, diskte etkilenen yolun dosya sistemine bakın. Boş alan varken inode'lar tükenebilir. Dinleyicinin IP adresini ve sürecini [port planıyla](../architecture/port-strategy.md) karşılaştırın.

## Hangi komutla devam etmeli?

| Belirti | İlk ayrım | Başvuru |
| --- | --- | --- |
| Servis çalışmıyor | Süreç durmuş mu, birim hataya mı düşmüş? | [Sistem ve servis](commands/system.md) |
| HTTPS isteği başarısız | İsim çözülüyor mu, TCP bağlantısı kuruluyor mu? | [Ağ ve port](commands/network.md) |
| Günlük dizini dolu | Disk alanı, inode ve açık dosyalar ne gösteriyor? | [Disk ve kaynak](commands/disk.md) |
| Dağıtımın etkisi görünmüyor | İstenen ayar ile çalışan konteyner aynı mı? | [Docker](commands/docker.md) |
| Bir dosya okunamıyor | Üst dizinlere geçilebiliyor mu, servis hesabı okuyabiliyor mu? | [Dosya işlemleri](commands/file.md) |

## Kullanıcı yolunu doğrulayın

Sanal sunucuda Nginx, uygulamaya `127.0.0.1:4000` üzerinden ulaşır. Yerel denetim dışarıdan DNS ve TLS erişimini kapsamaz.

```bash
systemctl is-active app
curl -fsS http://127.0.0.1:4000/healthz
echo $?
journalctl -u app -b -n 20 --no-pager
```

`echo $?` hemen önceki komutun çıkış kodunu gösterir. Sıfır döndüğünde bile yanıt gövdesini ve bir kullanıcı işlemini kontrol edin. [Sistem mimarisi](../architecture/overview.md) üzerinden bağımlılıkları izleyin.

Olay sırasında ilk bulguları UTC zamanı ve sürümle kaydedin. Günlüklerden kimlik bilgilerini ve kişisel verileri çıkarın. Bir değişiklik yaptıysanız aynı ölçümü tekrarlayın. Etki artarsa değişikliği geri alın ve [arıza teşhisi](../troubleshooting/index.md) akışını izleyin.
