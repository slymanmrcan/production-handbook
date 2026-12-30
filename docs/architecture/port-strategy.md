# Port dağılımı ve yalıtım

Bir portu ayırırken servis adını, sahibi olan ekibi, protokolü, dinleme adresini ve erişmesi gereken istemcileri kaydedin. Aynı sunucuda aynı adres ve protokol için çakışan eşleme tanımlamayın. Port numarasını değiştirmek erişimi kısıtlamaz.

## Önerilen aralıklar

| Aralık | Amaç | Örnek |
| --- | --- | --- |
| `3000–3999` | Arayüz | Yönetim paneli |
| `4000–4999` | Uygulama | HTTP API |
| `5000–5999` | Veri servisleri | PostgreSQL |
| `6000–6999` | İç araçlar | Tanılama |
| `8000–8999` | Operasyon | İzleme ve ölçüm |

Bunlar kurum içi planlama aralıklarıdır. Kullandığınız uygulamanın standart portu farklı olabilir. İnternete yalnızca giriş proxy’sinin `80/443` portlarını açın. SSH yönetim erişimini izinli kaynaklarla sınırlandırın.

## Sunucu ve konteyner portları

Proxy aynı Docker ağında çalışıyorsa uygulamaya servis adıyla ve konteyner portuyla ulaşır. Bu durumda host portu yayımlamanız gerekmez. Sunucuda çalışan Nginx için ise aşağıdaki örnekte istek `127.0.0.1:4000` üzerinden konteynerin `8080` portuna gider.

```yaml
ports:
  - "127.0.0.1:4000:8080"
```

[Docker port yayımlama belgesine](https://docs.docker.com/engine/network/port-publishing/) göre 28.0.0 öncesi sürümlerde aynı yerel ağdaki makineler loopback’e yayımlanan portlara erişebilir. Bu düzen için güncel ve en az 28.0.0 olan bir Engine kullanın. UFW durumunu tek başına kanıt saymayın.

## Eşlemeyi doğrulayın

**Dene** içinde `orders` örneği çalışıyor. Sürüm ve adresler örnektir. Önce işletim sistemi ve Docker tarafını karşılaştırın.

```bash
docker version --format '{{.Server.Version}}'
sudo ss -lntup
sudo ufw status verbose
ip route
docker compose ps
docker compose port web 8080
docker inspect -f '{{json .HostConfig.PortBindings}}' orders-db-1
curl -fsS http://127.0.0.1:4000/healthz
```

`web` için `127.0.0.1:4000`, veritabanı için boş eşleme beklenir. Gerçek sistemde Docker paket yönlendirmesi ayrı bir dinleyici olmadan da çalışabilir. Dışarıdaki yetkili bir istemciden iç portların erişilemediğini ayrıca doğrulayın.

## Çakışmayı ve geri dönüşü deneyin

Yalnız sanal oturumda aynı sabit host portunu üç kopyaya vermeyi deneyin.

```bash
docker compose up -d --scale web=3
docker compose ps
docker compose port web 8080
```

Dene çakışmayı algıladığında değişikliği uygulamaz. Gerçekte kısmen oluşturulmuş konteynerleri kontrol edin. Tek kopyaya ve önceki doğrulanmış eşlemeye dönün. Yatay ölçekleme gerekiyorsa [özel ağ ve giriş proxy’si](overview.md) kullanın. Geçici hata ayıklama izinlerini kaldırıp dış erişimi yeniden denetleyin.
