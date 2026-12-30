import { parseDocument } from 'yaml';
import { sameConfig } from './labs/workshop.ts';
import { fail, guard, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Files = ReturnType<typeof linuxFiles>;
type Action = () => string | Output;

// The inline VM uses one Netplan file. The separate DNS workshop keeps its own state.
export function netplanSession(files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  const path = '/etc/netplan/90-dns.yaml';
  const dhcp = {dhcp4:true};
  const fixed = {dhcp4:false, addresses:['192.0.2.20/24'], routes:[{to:'default',via:'192.0.2.1'}],
    nameservers:{addresses:['192.0.2.53']}};
  const config = (ens18: object) => ({network:{version:2,ethernets:{ens18}}});
  fs.entries.get(path)!.mode = 0o600;
  let applied = false;
  const address = () => applied ? '192.0.2.20' : '192.0.2.10';
  const resolver = () => applied ? '192.0.2.53' : '192.0.2.1';
  const route = () => 'default via 192.0.2.1 dev ens18 proto ' + (applied ? 'static' : 'dhcp') +
    '\n192.0.2.0/24 dev ens18 proto kernel scope link src ' + address();
  const link = 'ens18            UP             ';
  return (raw: string, cmd: string): Action | undefined => {
    if (cmd === 'ip -br link') return () => 'lo               UNKNOWN        00:00:00:00:00:00\n' + link + '02:00:00:00:00:18';
    if (/^ip -br (?:-4 )?(?:a|addr)(?: show ens18)?$/.test(cmd)) return () =>
      (cmd.endsWith('ens18') ? '' : 'lo               UNKNOWN        127.0.0.1/8\n') + link + address() + '/24';
    if (cmd === 'ip a') return () => '1: lo: <LOOPBACK,UP>\n    inet 127.0.0.1/8\n2: ens18: <BROADCAST,UP>\n    inet ' + address() + '/24';
    if (cmd === 'ip route') return route;
    if (cmd === 'ip route get 1.1.1.1') return () => '1.1.1.1 via 192.0.2.1 dev ens18 src ' + address();
    if (cmd === 'readlink -f /etc/resolv.conf') return () => '/run/systemd/resolve/stub-resolv.conf';
    if (['resolvectl status','resolvectl dns ens18','resolvectl query example.com','getent hosts app.lab.internal'].includes(cmd)) return () => {
      if (!running.has('systemd-resolved')) return fail('systemd-resolved.service is not active');
      if (cmd.startsWith('getent')) return applied ? '192.0.2.45 app.lab.internal' : fail('getent · çıkış kodu 2',2);
      if (cmd.includes('query')) return 'example.com: 192.0.2.80 -- link: ens18';
      return 'Link 2 (ens18)' + (cmd.endsWith('status') ? '\n    DNS Servers: ' : ': ') + resolver();
    };
    if (cmd === 'dig example.com @1.1.1.1 +short') return () =>
      packages.has('dnsutils') ? '192.0.2.80' : fail('dig: command not found',127);
    if (cmd === 'ls -1 /etc/netplan') return () => [...files.keys()].filter(p => p.startsWith('/etc/netplan/'))
      .map(p => p.slice('/etc/netplan/'.length)).sort().join('\n');
    if (!/^netplan (?:generate|try(?: --timeout 120)?|apply)$/.test(cmd)) return;
    return () => {
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      if ([...files.keys()].some(p => p !== path && /^\/etc\/netplan\/[^/]+\.yaml$/.test(p)))
        return guard('Örnekte yalnız 90-dns.yaml destekleniyor. Diğer YAML dosyalarını kontrol et.');
      const source = files.get(path);
      if (!source) return fail(path + ': Dosya yok veya boş.');
      const doc = parseDocument(source);
      const issue = doc.errors[0] ?? doc.warnings[0];
      if (issue) return fail(path + ': ' + issue.message);
      let model;
      try { model = doc.toJS({maxAliasCount:0}); }
      catch { return guard('Bu örnekte YAML başvuruları desteklenmiyor.'); }
      const useStatic = sameConfig(model,config(fixed));
      if (!useStatic && !sameConfig(model,config(dhcp))) return guard('Yalnız rehberdeki ens18 DHCP ve statik IPv4 örnekleri destekleniyor.');
      if (cmd === 'netplan generate') return '';
      if (cmd.startsWith('netplan try')) return guard('Sanal konsolda onay verilmedi. Süre doldu, önceki ağ ayarları geri yüklendi. Diskteki YAML dosyasını kontrol et.');
      applied = useStatic;
      return '';
    };
  };
}

export function portChecks(fs: Files, packages: Set<string>, running: Set<string>, ufw: (cmd: string) => Output) {
  return (raw: string, cmd: string): Action | undefined => {
    const lsof = cmd.match(/^lsof -iTCP(:443)? -sTCP:LISTEN -nP$/);
    if (lsof) return () => {
      if (!packages.has('lsof')) return fail('lsof: command not found',raw.startsWith('sudo ') ? 1 : 127);
      if (fs.actor(raw) !== 'root') return fail('Simülasyon · Diğer kullanıcıların süreçlerini görmek için sudo kullan.');
      const rows = [
        ['sshd',863,'*:22'], ['nginx',1138,'*:80'], ['nginx',1138,'*:443'], ['portal',3342,'127.0.0.1:4000'],
      ].filter(([name,,bind]) => (!lsof[1] || bind === '*:443') &&
        running.has(name === 'sshd' ? 'ssh' : name === 'portal' ? 'app' : String(name)));
      return rows.length ? ['COMMAND PID NAME',...rows.map(row => row.join(' ') + ' (LISTEN)')].join('\n') : fail('lsof · çıkış kodu 1');
    };
    if (cmd === 'ps -fp 1138') return () => running.has('nginx') ?
      'UID        PID  PPID  C STIME TTY          TIME CMD\nroot      1138     1  0 09:00 ?        00:00:00 nginx: master process /usr/sbin/nginx' : fail('ps · çıkış kodu 1');
    const tcp = cmd.match(/^nc -zv (127\.0\.0\.1|192\.0\.2\.20) 443$/);
    if (!tcp && cmd !== 'curl -fsS https://app.example.com/healthz') return;
    return () => {
      if (tcp && !packages.has('netcat-openbsd')) return fail('nc: command not found',127);
      const remote = tcp?.[1] !== '127.0.0.1';
      const rules = ufw('sudo ufw status verbose').text;
      if (remote && rules.startsWith('Status: active') && !rules.includes('443/tcp'))
        return fail(tcp ? 'nc: connect to 192.0.2.20 port 443 (tcp) timed out' : 'curl: (28) Connection timed out',tcp ? 1 : 28);
      if (!running.has('nginx')) return fail(tcp ? 'nc: connect to ' + tcp[1] + ' port 443 (tcp) failed: Connection refused' :
        'curl: (7) Failed to connect to app.example.com port 443',tcp ? 1 : 7);
      if (tcp) return 'Connection to ' + tcp[1] + ' 443 port [tcp/https] succeeded!';
      return running.has('app') ? '{"status":"healthy"}' : fail('curl: (22) The requested URL returned error: 502',22);
    };
  };
}
