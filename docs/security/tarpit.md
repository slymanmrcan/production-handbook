# Honeypot ve Tarpit

Bu araçları gözlem amacıyla ayrılmış bir laboratuvar sunucusunda kullanın. Üretim sunucusunda yetkisiz erişim şüphesi varsa [Şüpheli Sunucu ve Yetkisiz Erişim](../runbooks/suspected-compromise.md) rehberini açın.

| Araç | Gözlem |
| :--- | :----- |
| Cowrie | Taklit SSH/Telnet oturumlarından giriş ve komut olaylarını kaydeder |
| Endlessh | SSH banner'ını yavaş gönderir ve bağlantı olaylarını kaydeder |

## Laboratuvarı Ayırın

- Ayrı bir VM ve ağ kullanın. Yönetim erişimini sınırlayın. Üretim ağına, yönetim portlarına, kimlik bilgilerine ve Docker socket'ine erişimi engelleyin.
- Laboratuvarın çıkış trafiğini gereken hedeflerle sınırlandırın. Örnek ve log dosyalarını özel depoda, kısıtlı izinlerle saklayın.
- Kurulum için proje belgelerinden sabit sürüm seçin. [Cowrie kurulum belgeleri](https://docs.cowrie.org/en/latest/INSTALL.html) · [Endlessh proje belgeleri](https://github.com/skeeto/endlessh)

## Doğrulama

**Dene** terminalinde Cowrie yalnız `127.0.0.1:2223` üzerinde dinler. Durum ve port eşlemesini okuyun. Yalnızca simülasyonda `docker compose stop cowrie` yazıp ilk sorguyu tekrarlayın. SSH dinleyicisi kalırken `2223` kaybolur. `docker compose start cowrie` ile örneği geri açın.

```bash
sudo ss -lntp
sudo ufw status verbose
cd /mnt/block/cowrie
docker compose ps
docker compose port cowrie 2222
```

Laboratuvarda yalnızca amaçlanan yönetim ve gözlem portlarının dinlediğini, üretim ağına bağlantı kuralı bulunmadığını ve test olaylarının yerel loga ulaştığını doğrulayın. Container kullanıyorsanız port eşlemelerini `docker compose ps` ile ayrıca kontrol edin. Cowrie olaylarının işlenmesi için [Cowrie Log Analizi](cowrie-analysis.md) rehberini kullanın.
