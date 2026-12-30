# Wazuh ile ajan bağlantısı, merkezi günlükler ve dosya bütünlüğü

Wazuh ajanları günlükleri ve dosya bütünlüğü olaylarını merkeze iletir. Bu uygulamada özel yönetim ağına kayıtlı bir Linux ajanı ve çalışan bir Wazuh yöneticisi kullanılır. Kontrol paneli ile yönetim servislerini internete açmayın.

## Ajanın bağlantısını doğrulayın

**Dene** terminalinde `017` numaralı sanal 5.x ajanının yönetici ve günlük ayarları hazırdır. Yalnızca `syscheck` bölümünü düzenleyin. CA bir yer tutucudur. Ajan ve merkez aynı eğitim verisini kullanır. Gerçek TLS bağlantısı veya olay teslimi yapılmaz.

```bash
sudo /var/ossec/bin/wazuh-agentd -V
```

Önce `sudo /var/ossec/bin/wazuh-agentd -V` ile sürümü kontrol edin. [4.x ajanlarında](https://documentation.wazuh.com/current/user-manual/reference/ossec-conf/client.html) mevcut `client/server/address` ve varsayılan 1514/TCP bağlantısını inceleyin. [5.x ajanları](https://documentation.wazuh.com/current/user-manual/reference/ossec-conf/agent.html) için yönetici API’si varsayılan olarak özel ağ üzerinden HTTPS ve 1517/TCP kullanır. Portu internete açmayın.

4.x üzerinde `sudo grep -E '<(address|port)>' /var/ossec/etc/ossec.conf` ile aday değerleri bulun. Birden çok sunucu varsa her adresi kendi `server` bloğu ve protokolüyle eşleştirin. Sürümünüzün şemasını koruyun. `getent hosts manager.lab.internal` ile özel DNS kaydını doğrulayın. DNS düzeldikten sonra ajan durumunu ve merkezde son olay zamanını yeniden kontrol edin. Kalıcı IP yazarak hatayı gizlemeyin. 5.x geçişinde eski `client` ayarlarını yeni `agent` ayarlarıyla karıştırmayın. Etkin `agent/manager/endpoint` değerini ve bağlantı günlüğünü birlikte kontrol edin.

Kayıtlı 5.x ajanında yönetici sertifikasındaki DNS adını, [uç nokta yolunu](https://documentation.wazuh.com/current/user-manual/wazuh-server-cluster/agent-connections.html) ve güvenilir `/var/ossec/etc/certs/root-ca.pem` dosyasını doğrulayın. Aşağıdaki alanları `/var/ossec/etc/ossec.conf` içindeki mevcut `agent` bölümünde düzenleyin. Kayıt ve kimlik ayarlarını koruyun.

```xml
<agent>
  <manager>
    <endpoint>manager.ops.internal:1517/wazuh-manager/</endpoint>
  </manager>
  <ssl>
    <verification_mode>full</verification_mode>
  </ssl>
</agent>
```

```bash
getent hosts manager.ops.internal
sudo test -s /var/ossec/etc/certs/root-ca.pem && echo OK
sudo /var/ossec/bin/wazuh-agentd -t
```

Beklenen özel IP, CA ve [yapılandırma testi](https://documentation.wazuh.com/current/user-manual/reference/daemons/wazuh-agentd.html) doğrulanırsa değişikliği bakım penceresinde `sudo systemctl restart wazuh-agent` ile uygulayın. TLS hatasında CA zinciriyle sertifikadaki adı kontrol edin. Doğrulamayı kapatmayın.

```bash
systemctl is-active wazuh-agent
sudo grep '^status=' /var/ossec/var/run/wazuh-agentd.state
```

Yerel hizmet `active` ve [ajan bağlantısı](https://documentation.wazuh.com/current/user-manual/reference/statistics-files/wazuh-agentd-state.html) `status='connected'` olmalı. Bağlantı yoksa `sudo journalctl -u wazuh-agent -n 20 --no-pager` çıktısını ve [iç DNS yanıtını](../runbooks/dns-issues.md) kontrol edin. Merkezde aynı ajan kimliği, adı ve güncel son bağlantı zamanı göründüğünde devam edin.

## Tek bir uygulama olayının teslimini izleyin

Her satırı ayrı bir JSON nesnesi olan uygulama günlüğü için [localfile](https://documentation.wazuh.com/current/user-manual/reference/ossec-conf/localfile.html) kaydını düzenleyin. Rotasyon sonrası güncel dosyanın yolunu ve ajanın okuma iznini inceleyin. Uygulama tarafından kullanılmayan bir etiket seçin. Kontrollü bir satır yazılmadan önce ve sonra `sudo stat -c '%n %s' /var/log/orders/audit.json /var/log/orders/audit.json.1` ile iki dosyayı karşılaştırın. Boyut farkı yazılan dosyayı gösterir. Teslimi ayrıca merkezde sınayın.

```xml
<localfile>
  <location>/var/log/orders/audit.json</location>
  <log_format>json</log_format>
  <label key="lab_source">orders</label>
</localfile>
```

```bash
sudo stat -c '%n %s %a %U:%G' /var/log/orders/audit.json
sudo /var/ossec/bin/wazuh-logcollector -t && sudo systemctl restart wazuh-agent
sudo grep -E '^(status|msg_count)=' /var/ossec/var/run/wazuh-agentd.state
```

Önce [logcollector ayarını](https://documentation.wazuh.com/current/user-manual/reference/daemons/wazuh-logcollector.html) sınayın. Uygulama üzerinden merkezi test kuralıyla eşleşen, hassas veri içermeyen tekil bir olay üretin. Merkezde ajan, `lab_source`, olay kimliği ve UTC zamanını karşılaştırın. `msg_count` tüm üretilen olayları sayar. 5.x sürümünde boş `msg_buffer` değerinden kuyruğun boş olduğu sonucu çıkarılamaz. Bağlantı sağlıklıysa kaynak, ayrıştırma, alarm kuralı ve arama zaman aralığını sırayla inceleyin.

## Test dizinini izleyin

Staging sunucusunda yalnız bu denemeye ayrılmış boş bir dizin kullanın. Kapsamı dar tutarak uygulama günlüklerinin sürekli değişmesinden doğan gürültüyü önleyin.

```bash
sudo install -d -o root -g root -m 0750 /srv/fim-demo
sudo nano /var/ossec/etc/ossec.conf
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

Dosya izinleri değiştiğinde içerik özeti sabit kalabilir. İzin ve sahiplik de izlenecekse mevcut `directories` tanımında `check_all="yes"` kullanın ve `report_changes="no"` değerini koruyun. Çakışan ayarları ve dizin kapsamını kontrol edin. Staging’de yalnız boş bir deneme dosyasının başlangıç modunu `sudo stat -c '%a %U:%G' /srv/orders/conf/probe.ini` ile kaydedin. Kontrollü izin değişikliği ve eski moda geri dönüş için merkezde iki olayı da doğrulayın.

## Olayları ilişkilendirin

Playground’da `events.ndjson`, aynı UTC günü için ekibin hazırladığı sadeleştirilmiş bir dışa aktarımdır. Her satırda `agent_id`, `utc`, `kind` ve `event_id` bulunur. Dosya olaylarında ayrıca `path` yer alır. Gerçek kayıtlarda alan eşlemesini ve saat dilimini doğrulayın.

```bash
jq -r 'select(.agent_id == "017") | select(.utc >= "12:00:00" and .utc < "12:10:00") | [.utc, .kind, .event_id, (.path // "-")] | @tsv' events.ndjson | sort
```

**Dene** terminalinde `mktemp` öncesi yalnız `demo-1` görünür. Dizin takibi etkinken her yeni dosya için `added` satırı ve tam yol eklenir. Bu örnek yalnızca dosya oluşturma olayını modeller. Diğer ajan ve saat `12:10:00` kaydı süzülür.

Birden çok güne yayılan incelemede tam zaman damgası kullanın. Oturum, yetki kullanımı ve FIM olaylarının yakınlığı inceleme yönü verir. Aktörü [audit kayıtları](auditd.md) ile doğrulayın. Ajan kimliğini, dosya yolunu ve zamanı değişiklik kaydıyla eşleştirin. Eşleşme yoksa kanıtları koruyup [şüpheli erişim prosedürünü](../runbooks/suspected-compromise.md) izleyin. Yerel bütünlük kontrolü için [AIDE](fim.md), merkezi araç seçimi için [güvenlik araçları](advanced-tools.md) rehberine bakın.
