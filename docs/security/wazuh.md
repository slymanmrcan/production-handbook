# Wazuh ile merkezi dosya bütünlüğü takibi

Wazuh ajanları günlükleri ve dosya bütünlüğü olaylarını merkeze iletir. Bu uygulamada özel yönetim ağına kayıtlı bir Linux ajanı ve çalışan bir Wazuh yöneticisi kullanılır. Kontrol paneli ile yönetim servislerini internete açmayın.

## Ajanın bağlantısını doğrulayın

```bash
systemctl is-active wazuh-agent
sudo grep '^status=' /var/ossec/var/run/wazuh-agentd.state
```

Yerel hizmet `active` ve [ajan bağlantısı](https://documentation.wazuh.com/current/user-manual/reference/statistics-files/wazuh-agentd-state.html) `status='connected'` olmalı. Bağlantı yoksa `sudo journalctl -u wazuh-agent -n 20 --no-pager` çıktısını ve [iç DNS yanıtını](../runbooks/dns-issues.md) kontrol edin. Merkezde doğru ajan adı ve güncel son bağlantı zamanı göründüğünde devam edin.

## Test dizinini izleyin

Staging sunucusunda yalnız bu denemeye ayrılmış boş bir dizin kullanın. Kapsamı dar tutarak uygulama günlüklerinin sürekli değişmesinden doğan gürültüyü önleyin.

```bash
sudo install -d -o root -g root -m 0750 /srv/fim-demo
sudoedit /var/ossec/etc/ossec.conf
```

Etkin `<syscheck>` bloğuna aşağıdaki satırı ekleyin. [Gerçek zamanlı takip](https://documentation.wazuh.com/current/user-manual/capabilities/file-integrity/basic-settings.html) Linux’ta dizin düzeyinde çalışır. [`report_changes`](https://documentation.wazuh.com/current/user-manual/reference/ossec-conf/syscheck.html) kapalıyken bu tanım metin farklarını rapora eklemez.

```xml
<directories realtime="yes" report_changes="no">/srv/fim-demo</directories>
```

[Ajandaki yapılandırma testini](https://documentation.wazuh.com/current/user-manual/reference/daemons/wazuh-syscheckd.html) çalıştırın. Yalnızca başarılı olursa ajanı yeniden başlatın.

```bash
sudo /var/ossec/bin/wazuh-syscheckd -t && sudo systemctl restart wazuh-agent
sudo grep -E '6016|6012' /var/ossec/logs/ossec.log | tail -n 10
```

Son başlatma zamanından sonraki kayıtlarda `6016` ile dizini, `6012` ile ilk taramanın bittiğini ve gerçek zamanlı izlemenin başladığını doğrulayın.

## Doğrulama

Ajan bağlantısını yeniden kontrol edin. Benzersiz ve gizli veri içermeyen bir test dosyası oluşturun.

```bash
date -u
sudo mktemp /srv/fim-demo/probe.XXXXXX
```

1. Merkezde dosya bütünlüğü olaylarını ajan ve dönen **tam dosya yolu** ile süzün. Oluşturma olayını UTC zamanıyla karşılaştırın.
2. Yalnızca bu denemede oluşturduğunuz dosyaya `printf 'kontrol\n' | sudo tee -a /srv/fim-demo/probe.XXXXXX >/dev/null` ile bir satır ekleyin. `XXXXXX` yerine üretilen son eki kullanın.
3. Merkezde aynı ajan ve yol için değişiklik olayını bulun. İçeriğin rapora eklenmediğini kontrol edin. Olay yoksa ajan bağlantısını, etkin dizin tanımını, merkezdeki zaman aralığını ve alarm filtrelerini sırayla inceleyin.

Beklenmeyen bir üretim değişikliği için dosya yolunu ve zamanı değişiklik kaydıyla eşleştirin. Eşleşme yoksa [şüpheli erişim prosedürünü](../runbooks/suspected-compromise.md) izleyin. Yerel bütünlük kontrolü için [AIDE](fim.md), merkezi araç seçimi için [güvenlik araçları](advanced-tools.md) rehberine bakın.
