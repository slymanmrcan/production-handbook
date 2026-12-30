# Bash başlangıç dosyaları, alias ve PATH

Bir kısayolun dosyada kayıtlı olması, açık terminalin onu yüklediği anlamına gelmez. **Dene** içinde bir alias ekleyip hem dosyayı hem etkin oturumu ayrı ayrı kontrol edeceksiniz.

## Bash hangi dosyaları okur? {#konfigurasyon-dosyalari}

```bash
echo $0
echo $BASH_VERSION
echo $HOME
```

`-bash` genellikle oturum açma kabuğunu gösterir. Bash sürümü ve kullanıcı dizini makineye göre değişir. [Bash başlangıç sırasına](https://manpages.debian.org/bookworm/bash/bash.1.en.html) göre olağan etkileşimli oturumlarda şu kurallar geçerlidir.

| Oturum | Okunan dosyalar |
| --- | --- |
| Oturum açma kabuğu | Önce `/etc/profile`, ardından sırasıyla `~/.bash_profile`, `~/.bash_login` ve `~/.profile` arasından ilk okunabilen dosya |
| Oturum açma kabuğu olmayan etkileşimli Bash | Kullanıcının `~/.bashrc` dosyası. Dağıtıma göre sistem düzeyinde ek dosyalar olabilir. |
| Betik veya systemd servisi | Etkileşimli kabuğun alias ve ortam ayarlarına güvenmeyin. Gereken değerleri betik veya servis yapılandırmasında açıkça tanımlayın. |

### Dağıtım farkları {#ubuntu-centos-farklari}

Ubuntu'da `~/.profile`, başka imajlarda `~/.bash_profile` içinden `~/.bashrc` yüklenebilir. Dağıtım adına bakarak karar vermeyin. Yeni bir `~/.bash_profile` oluşturmak var olan `~/.profile` dosyasının okunmasını engelleyebilir. Aşağıdaki kesit, oturum açma dosyasından çağrı örneğidir. Bunu `.bashrc` içine koymak özyinelemeye yol açar.

```text
if [ -n "$BASH_VERSION" ] && [ -f "$HOME/.bashrc" ]; then
    . "$HOME/.bashrc"
fi
```

## Kısayolu kaydedin ve yükleyin {#alias-tanimlama}

```bash
alias ll
type diskinfo
cp -n ~/.bashrc ~/.bashrc.before
cat ~/.bashrc.before
nano ~/.bashrc
```

İlk denemede `diskinfo` bulunmamalı. Yedek adını daha önce kullandıysanız güncel bir kopya alın. Mevcut `ll` satırını koruyarak dosyanın sonuna şu satırı ekleyin.

```text
alias diskinfo='df -h'
```

```bash
cat ~/.bashrc
bash -n ~/.bashrc
type diskinfo
```

`bash -n` gerçek Bash'te yalnız sözdizimini denetler. Sıradaki `source` dosyadaki komutları **açık kabukta** çalıştırır. Önce içeriği okuyun. Güvenmediğiniz dosyaları yüklemeyin.

```bash
source ~/.bashrc
alias diskinfo
type diskinfo
diskinfo
```

Artık `diskinfo` disk kullanım tablosunu göstermeli. Kapanış tırnağını silip kaydedin. Denetim hata vermeli ve önceden yüklenmiş kısayol çalışmaya devam etmelidir. Tırnağı düzeltin ve denetleyin.

Dene yalnız basit tırnaklı alias tanımlarını ve desteklenen `export` satırlarını işler. Dosyayı gerçek Bash'e göndermez. Burada yalnız `diskinfo='df -h'` kısayolu doğrudan çalıştırılabilir. Diğer tanımları `type` ile okuyabilirsiniz.

### Oturumda başka kısayollar deneyin

```bash
alias ports='sudo ss -lntup'
alias gs='git status'
alias dps='docker ps'
type ports
type gs
type dps
alias
```

Bunlar yalnız açık oturumda tanımlanır. Alias, Docker soketine veya yönetici yetkisine erişim sağlamaz. Parametreyi belirli bir konuma geçirmek istiyorsanız Bash fonksiyonu kullanın. Aşağıdaki dosya örneği yalnız gerçek Bash içindir.

```text
show_service_status() {
    systemctl status --no-pager -- "$1"
}
```

## PATH sırasını inceleyin {#path-yonetimi}

```bash
echo $PATH
echo $PATH | tr ':' '\n'
export OLD_PATH=$PATH
export PATH=$PATH:$HOME/.local/bin
echo $PATH
```

Haricî bir komut için ilk uygun dizin önceliklidir. Yalnız güvendiğiniz dizinleri ekleyin. Başkalarının yazabildiği dizinleri ve geçerli dizini (`.`) arama yoluna eklemeyin. Aynı `export` satırını tekrar çalıştırmak yinelenen girdiler oluşturabilir. Dene değişken değerini izler, gerçek dosya sisteminde komut aramaz.

## Ortam değişkenleri {#ortam-degiskenleri}

```bash
export EDITOR=nano
export VISUAL=nano
export HISTSIZE=10000
echo $EDITOR
echo $VISUAL
echo $HISTSIZE
```

`export` değeri yeni alt süreçlere geçirir. Gerçek üretim ortamında tüm `env` veya `printenv` çıktısını paylaşmak gizli bilgi sızdırabilir. Yalnız gerekli anahtarı kontrol edin.

## Komut istemini özelleştirin {#prompt-ozellestirme}

`PS1` istem metnini belirler. Örneğin aşağıdaki satır kullanıcıyı, makineyi ve dizini gösterir. Renk kodları gibi görünmeyen bölümleri `\[` ve `\]` arasına alın.

```text
PS1='\[\e[32m\]\u@\h\[\e[0m\]:\w\$ '
```

Örnek görünüm aşağıdadır. Dene kendi istemini kullanır.

```text
ops@web-01:~$
```

## Geri dönüş ve doğrulama

Dene içinde önce kaydettiğiniz `OLD_PATH` değerini kontrol edin. Değer boşsa PATH'i değiştirmeyin. Gerçek makinede bu arada dosyaya başka ayarlar eklendiyse yalnız kendi satırınızı kaldırın.

```bash
echo $OLD_PATH
export PATH=$OLD_PATH
cp ~/.bashrc.before ~/.bashrc
bash -n ~/.bashrc
unalias diskinfo
alias ll
type diskinfo
```

Yedeği geri yüklemek açık oturumdaki alias'ı silmez. `unalias` sonrasında `ll` kalmalı, `diskinfo` artık bulunmamalıdır. Gerçek makinede ikinci bir terminal açarak sonucu tekrar kontrol edin.
