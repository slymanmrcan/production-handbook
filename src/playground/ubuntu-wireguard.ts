import { fail, guard, noMatch, type Output } from './labs/common.ts';
import { readings } from './ubuntu-outputs.ts';
import type { linuxFiles } from './ubuntu-files.ts';

export const wgUnit = 'wg-quick@wg0';
const dir = '/etc/wireguard', profile = dir + '/wg0.conf', key = dir + '/server.key';
const udp = "ufw allow 51820/udp comment 'WireGuard admin VPN'";
const ssh = "ufw allow in on wg0 to any port 2222 proto tcp comment 'SSH only via WireGuard'";
const login = 'ssh -p 2222 deployer@10.66.66.1';
const forward = 'ssh -p 2222 -N -L 3000:127.0.0.1:3000 deployer@10.66.66.1';
const verify = 'ssh -t -p 2222 deployer@10.66.66.1 sudo -v';
const socket = 'UNCONN 0      0      0.0.0.0:51820  0.0.0.0:*\nUNCONN 0      0         [::]:51820     [::]:*';
const address = 'wg0              UNKNOWN        10.66.66.1/24';
const management = '2222/tcp             ALLOW IN    203.0.113.10';
const pair = "bash -c 'set -Eeuo pipefail; umask 077; wg genkey | tee /etc/wireguard/server.key | wg pubkey > /etc/wireguard/server.pub; chmod 600 /etc/wireguard/server.key /etc/wireguard/server.pub'";

// These are markers, never WireGuard keys. The client and server share no real network.
const example = `[Interface]
Address = 10.66.66.1/24
ListenPort = 51820
PrivateKey = <SERVER_PRIVATE_KEY>

[Peer]
PublicKey = <CLIENT_PUBLIC_KEY>
AllowedIPs = 10.66.66.2/32`;

export function wireguardSession(files: Map<string,string>, fs: ReturnType<typeof linuxFiles>,
  packages: Set<string>, running: Set<string>, enabled: Set<string>) {
  fs.fixture(key,'<SERVER_PRIVATE_KEY>\n',0o600);
  fs.fixture(profile,example.replace('AllowedIPs =', '# AllowedIPs =') + '\n',0o600);
  fs.entries.get(dir)!.mode = 0o700;
  const rules = new Map([
    ['management',management],
    ['http','80/tcp               ALLOW IN    Anywhere'],
    ['https','443/tcp              ALLOW IN    Anywhere'],
  ]);
  let loaded = false, transfers = 0, verified = false;
  const active = () => running.has(wgUnit);
  const available = () => active() && rules.has(udp) && rules.has(ssh) &&
    running.has('ssh') && fs.member('deployer','sudo') && fs.keyAllowed('deployer');

  function check() {
    for (const path of [dir,key,profile]) {
      const entry = fs.entries.get(path);
      if (!entry || entry.owner !== 'root' || entry.group !== 'root' || entry.mode !== (path === dir ? 0o700 : 0o600))
        return guard(path + ' için root:root ve ' + (path === dir ? '700' : '600') + ' izinlerini kontrol et.');
    }
    const lines = (text: string) => text.split('\n').map(s => s.split('#')[0].trim().replace(/\s*=\s*/, '=')).filter(Boolean).join('\n');
    if (files.get(key)?.trim() !== '<SERVER_PRIVATE_KEY>' || lines(files.get(profile) ?? '') !== lines(example))
      return guard('wg0.conf için rehberdeki sunucu örneğini ve AllowedIPs satırını kontrol et. Gerçek anahtar girme.');
  }

  function control(op: string, now: boolean) {
    if (!rules.has('management') && ['stop','disable','mask','remove'].includes(op))
      return guard('Önce yönetim kuralını geri ekle: sudo ufw allow from 203.0.113.10 to any port 2222 proto tcp');
    if (op === 'stop' || (now && (op === 'disable' || op === 'mask'))) {
      verified = false;
      transfers = 0;
    }
    if (['restart','reload','reload-or-restart'].includes(op) || (!active() && (op === 'start' || (op === 'enable' && now)))) {
      const error = check();
      if (error) return error;
      loaded = true;
      if (op !== 'reload') transfers = 0;
      verified = false;
    }
  }

  function action(raw: string, cmd: string): (() => string | Output) | undefined {
    const root = () => fs.actor(raw) === 'root';
    if (cmd === pair) return () => {
      if (!packages.has('wireguard-tools')) return fail('wg: command not found');
      if (!root()) return fail('Permission denied');
      const folder = fs.entries.get(dir), secret = fs.entries.get(key);
      if (folder?.owner !== 'root' || folder.mode !== 0o700) return guard('Önce /etc/wireguard dizinini root ve 700 ile hazırla.');
      if (active() || fs.entries.has(dir + '/server.pub') || (secret &&
          (secret.owner !== 'root' || secret.mode !== 0o600 || files.get(key) !== '<SERVER_PRIVATE_KEY>\n')))
        return guard('Mevcut sunucu anahtarının üzerine yazma.');
      return fs.report(key,'<SERVER_PRIVATE_KEY>\n') ?? fs.report(dir + '/server.pub','<SERVER_PUBLIC_KEY>\n') ?? '';
    };
    if (raw === 'wg genkey | tee client.key | wg pubkey > client.pub') return () => {
      if (!packages.has('wireguard-tools')) return fail('wg: command not found');
      if (fs.cwd() !== fs.home() || fs.user() !== 'ops' || fs.fileAction(raw,'umask')!() !== '0077')
        return guard('Sanal istemcide ops olarak cd ~ ve umask 077 çalıştır.');
      const path = fs.home() + '/client.';
      if (fs.entries.has(path + 'key') || fs.entries.has(path + 'pub')) return guard('Mevcut istemci anahtarlarının üzerine yazma.');
      return fs.write(path + 'key',fs.user(),'<CLIENT_PRIVATE_KEY>\n') ??
        fs.write(path + 'pub',fs.user(),'<CLIENT_PUBLIC_KEY>\n') ?? '';
    };
    if (cmd === 'modprobe wireguard') return () => {
      if (!root()) return fail('modprobe: Operation not permitted');
      loaded = true;
      return '';
    };
    if (cmd === 'lsmod | grep wireguard') return () => loaded ? 'wireguard             106496  0' : noMatch;
    if (cmd === 'wg-quick strip wg0 > /dev/null') return () => {
      if (!packages.has('wireguard-tools')) return fail('wg-quick: command not found');
      if (!root()) return fail('wg-quick: Permission denied');
      return files.has(profile) ? '' : fail('wg-quick: ' + profile + ' does not exist');
    };
    if (cmd === 'wg show' || cmd === 'wg show wg0') return () => {
      if (!packages.has('wireguard-tools')) return fail('wg: command not found');
      if (!active()) return cmd === 'wg show' ? '' : fail('Unable to access interface: No such device');
      if (!root()) return fail('Unable to access interface: Operation not permitted');
      return 'interface: wg0\n  public key: <SERVER_PUBLIC_KEY>\n  private key: (hidden)\n  listening port: 51820\n\n' +
        'peer: <CLIENT_PUBLIC_KEY>\n  allowed ips: 10.66.66.2/32' + (transfers ?
          '\n  latest handshake: 1 second ago\n  transfer: ' + transfers * 240 + ' B received, ' + transfers * 176 + ' B sent' : '');
    };
    if (/^ip -br -4 addr show (?:dev )?wg0$/.test(cmd)) return () => active() ?
      address : fail('Device "wg0" does not exist.');
    if (cmd === 'ip -br a' || cmd === 'ip a' || cmd === 'ip route') return () => {
      if (!active()) return readings[cmd];
      return readings[cmd] + '\n' + (cmd === 'ip route' ? '10.66.66.0/24 dev wg0 proto kernel scope link src 10.66.66.1' :
        cmd === 'ip -br a' ? address : '3: wg0: <POINTOPOINT,NOARP,UP,LOWER_UP> mtu 1420 state UNKNOWN\n    inet 10.66.66.1/24 scope global wg0');
    };
    if (cmd === 'ss -Htnp state established') return () => readings[cmd].replace('10.0.1.20:22 ','10.0.1.20:2222 ');
    if (cmd === 'ip route get 10.66.66.2') return () => active() ?
      '10.66.66.2 dev wg0 src 10.66.66.1' : fail('RTNETLINK answers: Network is unreachable');
    if (cmd === "ss -ulnp | grep ':51820 '") return () => active() ? socket : noMatch;
    if (cmd === login || cmd === verify || cmd === forward) return () => {
      const timeout = fail('ssh: connect to host 10.66.66.1 port 2222: Connection timed out');
      if (!active() || !rules.has(udp)) return timeout;
      transfers++;
      if (!rules.has(ssh) || !running.has('ssh')) return timeout;
      if (!fs.keyAllowed('deployer')) return fail('deployer@10.66.66.1: Permission denied (publickey).');
      if (cmd === forward) return '[Sanal istemci] 127.0.0.1:3000 → 10.66.66.1:2222 → 127.0.0.1:3000\nSSH tüneli kapatıldı. Panel erişimi sınanmadı.';
      if (cmd === login) return '[Sanal istemci] Authenticated to 10.66.66.1 using "publickey".\nWelcome to Ubuntu 24.04 LTS';
      if (!available()) return fail('deployer is not in the sudoers file.');
      verified = true;
      return 'Connection to 10.66.66.1 closed.';
    };
    if (cmd === 'ufw delete <N>') return () => {
      if (!root()) return fail('ERROR: You need to be root to run this script');
      const index = [...rules.keys()].indexOf('management');
      return guard(index < 0 ? 'Eski yönetim kuralı zaten kaldırıldı.' :
        'sudo ufw status numbered ile 203.0.113.10 satırını doğrula. <N> yerine güncel numarayı yaz (' + (index+1) + ').');
    };
    const remove = cmd.match(/^ufw delete (\d+)$/);
    const restore = 'ufw allow from 203.0.113.10 to any port 2222 proto tcp';
    if (cmd === udp || cmd === ssh || cmd === restore || remove || /^ufw status(?: verbose| numbered)?$/.test(cmd)) return () => {
      if (!root()) return fail('ERROR: You need to be root to run this script');
      if (cmd.startsWith('ufw status')) {
        const header = cmd.endsWith('verbose') ? 'Status: active\nDefault: deny (incoming), allow (outgoing)' : 'Status: active';
        return header + '\n\n     To                   Action      From\n' +
          [...rules.values()].map((rule,i) => (cmd.endsWith('numbered') ? '[ ' + (i+1) + '] ' : '     ') + rule).join('\n');
      }
      if (remove) {
        const rule = [...rules.keys()][Number(remove[1])-1];
        if (!rule) return fail('ERROR: Could not find rule ' + remove[1]);
        if (rule !== 'management') return guard('Yalnız eski SSH kuralını kaldırabilirsin. Numaraları yeniden kontrol et.');
        if (!verified || !available() || !enabled.has(wgUnit) || check())
          return guard('Önce wg0 ayarlarını, açılışta etkinliği ve VPN üzerinden yeni SSH bağlantısında sudo -v sonucunu doğrula.');
        rules.delete(rule);
        verified = false;
        return 'Rule deleted';
      }
      const rule = cmd === restore ? 'management' : cmd;
      if (rules.has(rule)) return 'Skipping adding existing rule';
      rules.set(rule, cmd === udp ? '51820/udp            ALLOW IN    Anywhere  # WireGuard admin VPN' :
        cmd === ssh ? '2222/tcp on wg0      ALLOW IN    Anywhere  # SSH only via WireGuard' :
          management);
      return 'Rule added';
    };
  }
  return { action, control, active, socket };
}
