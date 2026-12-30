# İzleme dosyaları ve Grafana veri kaynağı

[İzleme rehberindeki Compose dosyasını](../how-to/monitoring-stack.md) ve aynı rehberdeki sürümleri kullanın. Buradaki kesitler o projenin veri kaynağını ve alarm teslimini tamamlar. İkinci bir izleme projesi açmayın.

| `/opt/monitoring` altındaki dosya | Sınanacak davranış |
| --- | --- |
| `compose.yaml` | Prometheus 9090, Alertmanager 9093 ve Grafana 3001 yalnız host loopback adresinde. Node Exporter için host yayını yok. |
| `prometheus/prometheus.yml` | Hedef adresi `node-exporter:9100`. Alarm yönü `alertmanager:9093`. |
| `prometheus/rules.yml` | Kural dosyasının adı ve `rule_files` deseni uyumlu olmalı. |
| `alertmanager/alertmanager.yml` | Varsayılan deneme alıcısı bildirim göndermez. |
| `grafana/provisioning/datasources/prometheus.yml` | Grafana sunucusu Prometheus'a servis adıyla bağlanır. |
| `secrets/grafana_admin_password.txt` | Yalnız Grafana UID'si okuyabilmeli. İlk kurulum sonrası parola değişimini ayrıca yönetin. |

## Dene ile adresi düzeltin

Sanal proje çalışıyor. İlk URL Grafana konteynerinin kendisine gider. Hosttan yapılan hazır olma kontrolü buna rağmen başarılı olabilir.

```bash
curl -fsS -o /dev/null http://127.0.0.1:9090/-/ready
curl -fsS http://127.0.0.1:3001/api/health | jq -er '.database'
cat grafana/provisioning/datasources/prometheus.yml
cp -n grafana/provisioning/datasources/prometheus.yml datasource.before
nano grafana/provisioning/datasources/prometheus.yml
```

Yedeği provisioning dizininin dışında tutun. [Grafana](https://grafana.com/docs/grafana/latest/administration/provisioning/) başlangıçta bu dizini okur. Dene'de tek kaynağın aşağıdaki alanlarını değiştirin.

```yaml
apiVersion: 1
datasources:
  - name: Prometheus
    type: prometheus
    url: http://prometheus:9090
```

```bash
docker compose config --quiet
docker compose up -d --no-deps --force-recreate --wait grafana
docker compose exec -T grafana cat /etc/grafana/provisioning/datasources/prometheus.yml
curl -fsS http://127.0.0.1:3001/api/health | jq -er '.database'
```

Compose yapılandırma kontrolü bağlı dosyanın içeriğini sınamaz. Dene iki YAML örneğini karşılaştırır. Dosyanın bağlanması ve Grafana'nın kendi veritabanının sağlıklı görünmesi, Prometheus sorgusunun çalıştığını göstermez. Gerçek kurulumda kaynak testini yapıp Explore ekranında `up{job="node"}` sorgulayın. Son örnek zamanına bakın. Boş sonuç, sıfır ve bir farklı durumlardır.

Yalnız provada hatalı adrese dönün. Gerçekte son çalışan dosyayı geri alın.

```bash
cp datasource.before grafana/provisioning/datasources/prometheus.yml
docker compose config --quiet
docker compose up -d --no-deps --force-recreate --wait grafana
docker compose exec -T grafana cat /etc/grafana/provisioning/datasources/prometheus.yml
```

## Alarmı alıcıya ulaştırın

Önce rehberdeki test alıcısını ve alarm kurallarını doğrulayın. Ardından aşağıdaki [Alertmanager](https://prometheus.io/docs/alerting/latest/configuration/) kesitini yalnız yetkili test kanalıyla kullanın. `slack_webhook` secret dosyasını Alertmanager servisine bağlayın. URL içerdiği için dosyayı Git dışında, servis UID'sinde ve `0600` izniyle tutun.

```yaml
route:
  receiver: ops
  group_by: [alertname, instance]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h
receivers:
  - name: ops
    slack_configs:
      - api_url_file: /run/secrets/slack_webhook
        channel: "#ops-alerts"
        send_resolved: true
```

```bash title="Gerçek izleme projesinde, bildirim öncesi" frame="code"
set -Eeuo pipefail
docker compose config --quiet
docker compose run --rm --no-deps --entrypoint /bin/promtool prometheus check config /etc/prometheus/prometheus.yml
docker compose run --rm --no-deps --entrypoint /bin/amtool alertmanager check-config /etc/alertmanager/alertmanager.yml
docker compose up -d --wait
docker compose ps
```

Bağlı dosyalar tek başına değiştiyse ilgili servise ayrıca yeniden yükleme uygulayın. Test alarmının hem açılışını hem kapanışını alıcıda doğrulayın. Hata varsa eski alıcıyı geri yükleyin. Sessiz deneme alıcısıyla üretime çıkmayın.

## Kapsamı genişletirken

PostgreSQL için ayrı izleme rolü, Redis için sınırlı ACL ve Nginx için yalnız özel ağda erişilen durum konumu kullanın. Exporter'ları sırayla ekleyip hedef listesinde doğrulayın. Docker soketini veya host dosya sistemini geniş yetkilerle paylaşan toplayıcıları bu projeye varsayılan olarak eklemeyin. Grafana panosunun beklediği etiketlerle gerçek metrikleri eşleştirin.
