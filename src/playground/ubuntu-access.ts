import { fail, guard, noMatch, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Action = () => string | Output;
type Files = ReturnType<typeof linuxFiles>;
const normalize = (s = '') => s.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#')).join('\n');

export function bastionSession(files: Map<string,string>, fs: Files) {
  const server = '/etc/ssh/sshd_config';
  const client = '/home/ops/.ssh/config';
  const policy = `Port 22
PermitRootLogin no
PasswordAuthentication no
AllowAgentForwarding no
X11Forwarding no
PermitTunnel no
AllowTcpForwarding no
Match User jumpops
    AllowTcpForwarding local
    PermitOpen 10.0.0.5:2222
    AllowStreamLocalForwarding no
    MaxSessions 0
`;
  const profiles = `Host jump
    HostName bastion.example.com
    User jumpops
    Port 22
    IdentityFile ~/.ssh/id_ed25519_jump
    IdentitiesOnly yes
    ForwardAgent no

Host db-lab
    HostName 10.0.0.5
    User ops
    Port 2222
    IdentityFile ~/.ssh/id_ed25519_ops
    IdentitiesOnly yes
    ForwardAgent no
    ProxyJump jump
`;
  files.set(server,policy);
  files.set(client,profiles);
  fs.entries.get(client)!.mode = 0o600;
  let allowed = false, targetAllowed = false;
  function check() {
    if (normalize(files.get(server)) !== normalize(policy))
      return guard('Örnekteki jumpops kısıtlarını ve tek PermitOpen hedefini koru.');
  }
  function action(raw: string,cmd: string): Action | undefined {
    if (cmd === "sshd -T -C user=jumpops,host=ops.example.com,addr=192.0.2.10 | grep -E '^(allowagentforwarding|allowtcpforwarding|permitopen|maxsessions|disableforwarding) '")
      return () => fs.actor(raw) !== 'root' ? fail('Permission denied') : check() ??
        'allowagentforwarding no\nallowtcpforwarding local\npermitopen 10.0.0.5:2222\nmaxsessions 0\ndisableforwarding no';
    const target = cmd === 'ufw insert 1 allow from 198.51.100.10 to any port 2222 proto tcp';
    if (target || cmd === 'ufw insert 1 allow from 192.0.2.10 to any port 22 proto tcp' || /^ufw status( verbose| numbered)?$/.test(cmd)) return () => {
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      if (cmd.startsWith('ufw insert')) {
        if (target ? targetAllowed : allowed) return 'Skipping inserting existing rule';
        if (target) targetAllowed = true;
        else allowed = true;
        return 'Rule inserted · ' + (target ? '203.0.113.20' : 'bastion.example.com');
      }
      const table = (host: string, rule: string) => '[Sanal sunucu · ' + host + ']\nStatus: active' +
        (cmd.endsWith('verbose') ? '\nDefault: deny (incoming), allow (outgoing)' : '') +
        (rule ? '\n' + (cmd.endsWith('numbered') ? '[ 1] ' : '') + rule : '');
      return table('bastion.example.com',allowed ? '22/tcp     ALLOW IN    192.0.2.10' : '') + '\n\n' +
        table('203.0.113.20',targetAllowed ? '2222/tcp   ALLOW IN    198.51.100.10' : '');
    };
    const direct = cmd === 'ssh -J jumpops@bastion.example.com -p 2222 ops@10.0.0.5';
    if (direct || cmd === 'ssh db-lab' || cmd === "ssh -G jump | grep -E '^(user|hostname|port|forwardagent) '" ||
      cmd === "ssh -G db-lab | grep -E '^(user|hostname|port|forwardagent|proxyjump) '") return () => {
      if (fs.actor(raw) !== 'ops') return fail('Permission denied (publickey).');
      const entry = fs.entries.get(client);
      if (!direct && (!entry || entry.owner !== 'ops' || (entry.mode & 0o022) || normalize(files.get(client)) !== normalize(profiles)))
        return guard('Hazır SSH istemci profillerini ve ~/.ssh/config izinlerini kontrol et.');
      if (cmd.startsWith('ssh -G')) return cmd.includes(' -G jump ') ?
        'user jumpops\nhostname bastion.example.com\nport 22\nforwardagent no' :
        'user ops\nhostname 10.0.0.5\nport 2222\nforwardagent no\nproxyjump jump';
      if (!allowed) return fail('ssh: connect to host bastion.example.com port 22: Connection timed out');
      return 'Simülasyon · jumpops@bastion.example.com → ops@10.0.0.5:2222\nConnection to 10.0.0.5 closed.';
    };
  }
  return {check,action};
}

export function sshguardSession(files: Map<string,string>,fs: Files,packages: Set<string>,running: Set<string>) {
  const path = '/etc/sshguard/sshguard.conf';
  const whitelist = '/etc/sshguard/whitelist';
  const helper = '/usr/lib/x86_64-linux-gnu/ssh_guard/sshg-fw-nft-sets';
  const config = 'BACKEND="' + helper + '"\nTHRESHOLD=30\nBLOCK_TIME=600\nWHITELIST_FILE="' + whitelist + '"\n';
  function install() {
    fs.fixture(path,config);
    fs.fixture(helper,'',0o755);
    if (files.get(whitelist) === '') files.set(whitelist,'203.0.113.10\n');
  }
  function check() {
    if (normalize(files.get(path)) !== normalize(config) || !((fs.entries.get(helper)?.mode ?? 0) & 0o111))
      return guard('Hazır nftables backend yolunu, çalıştırma iznini ve örnek eşikleri kontrol et.');
    if (normalize(files.get(whitelist)) !== '203.0.113.10')
      return guard('Bu örnekte yalnız yönetim adresini (203.0.113.10) whitelist dosyasına yaz.');
  }
  function action(raw: string,cmd: string): Action | undefined {
    if (cmd === 'systemctl cat sshguard') return () => packages.has('sshguard') ?
      '[Service]\nExecStart=/usr/sbin/sshguard -c ' + path : fail('No files found for sshguard.service.');
    if (cmd === 'ls /etc/sshguard 2>/dev/null') return fs.fileAction(raw,'ls /etc/sshguard');
    if (cmd === 'dpkg -L sshguard | grep sshg-fw') return () => packages.has('sshguard') ? helper : fail('sshguard is not installed');
    if (cmd === 'nft list tables | grep sshguard') return () => fs.actor(raw) !== 'root' ? fail('Permission denied') :
      running.has('sshguard') ? 'table ip sshguard\ntable ip6 sshguard' : noMatch;
    if (cmd === 'grep -Fx 203.0.113.10 ' + whitelist) return () => {
      const data = fs.fileAction(raw,'cat ' + whitelist)!();
      return typeof data !== 'string' ? data : data.split('\n').includes('203.0.113.10') ? '203.0.113.10' : noMatch;
    };
  }
  return {install,check,action};
}
