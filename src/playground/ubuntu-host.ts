import { fail, guard, type Output } from './labs/common.ts';
import { readings } from './ubuntu-outputs.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Files = ReturnType<typeof linuxFiles>;
type Action = () => string | Output;
const lines = (body = '') => body.split('\n').map(line => line.split('#')[0].trim().replace(/\s+/g,' ')).filter(Boolean);

export function tempMount(files: Map<string,string>, fs: Files, packages: Set<string>) {
  const path = '/etc/fstab';
  const original = 'rw,nosuid,nodev,relatime,size=1G';
  const target = 'rw,nosuid,nodev,noexec,relatime,size=1G';
  const row = (options: string) => 'tmpfs /tmp tmpfs ' + options + ' 0 0';
  fs.fixture(path,row(original) + '\n');
  let active = original, verified = '';
  return (raw: string,cmd: string): Action | undefined => {
    if (cmd === 'findmnt /tmp' || cmd === 'findmnt -no OPTIONS /tmp') return () =>
      cmd.includes('OPTIONS') ? active : 'TARGET SOURCE FSTYPE OPTIONS\n/tmp   tmpfs  tmpfs  ' + active;
    if (cmd === "mount | rg ' /tmp | /var/tmp '") return () => packages.has('ripgrep') ?
      'tmpfs on /tmp type tmpfs (' + active + ')\n/dev/vdb1 on /var/tmp type ext4 (rw,nosuid,nodev,noexec,relatime)' : fail('rg: command not found');
    if (!['findmnt --verify','mount -a','mount -o remount /tmp','mount -o remount,exec /tmp','mount -o remount,noexec,nosuid,nodev /tmp'].includes(cmd)) return;
    return () => {
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      if (cmd === 'mount -o remount,exec /tmp') {
        active = original;
        return 'Simülasyon · /tmp için noexec kaldırıldı. İşlemden sonra noexec,nosuid,nodev seçeneklerini geri yükle.';
      }
      if (cmd.includes('remount,noexec')) { active = target; return ''; }
      const content = files.get(path) ?? '';
      const entry = lines(content).join('\n');
      if (entry !== row(target) && entry !== row(original))
        return guard('fstab için yalnızca örnekteki tek tmpfs kaydını kullan.');
      if (cmd === 'findmnt --verify') {
        verified = content;
        return 'Success, no errors or warnings detected';
      }
      if (content !== verified) return guard('Önce sudo findmnt --verify ile son kaydı doğrula.');
      // mount -a skips an already mounted filesystem.
      if (cmd === 'mount -a') return '';
      if (entry !== row(target)) return guard('Örnekte noexec, nosuid ve nodev seçeneklerini koru.');
      if (!files.get(path + '.bak')) return guard('Önce /etc/fstab yedeğini kontrol et.');
      active = target;
      return '';
    };
  };
}

export function compilerTools(files: Map<string,string>, fs: Files) {
  const script = '/home/ops/lock_compilers.sh';
  const marker = '# Simülasyon · gcc ve ld izinlerini compiler grubuyla sınırlar.\n';
  fs.fixture(script,marker,0o600,'ops');
  const binaries = ['/usr/bin/gcc','/usr/bin/ld'];
  for (const path of binaries) fs.fixture(path,'',0o755);
  return (raw: string,cmd: string): Action | undefined => {
    if (cmd === './lock_compilers.sh') return () => {
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      if (fs.cwd() !== '/home/ops' || files.get(script) !== marker || !(fs.entries.get(script)!.mode & 0o111))
        return guard('Yalnız hazır lock_compilers.sh örneğini çalıştırabilirsin. Dizin ve çalıştırma iznini kontrol et.');
      if (!fs.groups.has('compiler')) fs.accounts(raw,'groupadd compiler','web-01')!();
      for (const path of binaries) {
        const entry = fs.entries.get(path);
        if (entry) { entry.group = 'compiler'; entry.mode = 0o750; }
      }
      return 'Simülasyon · gcc ve ld için root:compiler 750';
    };
    if (cmd === 'gcc --version' || cmd === 'ld --version') return () => {
      const path = '/usr/bin/' + cmd.split(' ')[0];
      const result = fs.fileAction(raw,'test -x ' + path)!();
      return typeof result === 'string' ? readings[cmd] : fail(path + ': Permission denied');
    };
  };
}

export function limitsSession(files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  const dropIn = '/etc/systemd/system/myapp.service.d/50-limits.conf';
  const slice = '/etc/systemd/system/user-.slice.d/50-limit.conf';
  const limits = '/etc/security/limits.conf';
  const outgoing = new Set<string>();
  let deny = false;
  fs.fixture(limits,'# deploy\n');
  let loaded = '', checked = '', cpu = 92, sliceLoaded = false, limited = false;
  const state = () => JSON.stringify([files.get(dropIn),files.get(slice)]);
  const valid = (path: string,header: string,expected: string[]) => {
    const [section,...entries] = lines(files.get(path));
    return section === header && entries.sort().join('\n') === expected.sort().join('\n');
  };
  function reload() {
    if (files.has(dropIn) && checked !== files.get(dropIn)) return guard('Önce sudo systemd-analyze verify myapp.service çalıştır.');
    if (files.has(slice) && !valid(slice,'[Slice]',['CPUQuota=80%','MemoryMax=80%']))
      return guard('50-limit.conf dosyasındaki [Slice] değerlerini kontrol et.');
    loaded = state();
    limited = files.has(dropIn);
    sliceLoaded = files.has(slice);
  }
  function action(raw: string,cmd: string): Action | undefined {
    if (cmd === 'dpkg-reconfigure -plow unattended-upgrades') return () => {
      if (fs.actor(raw) !== 'root') return fail('dpkg-reconfigure must be run as root');
      if (!packages.has('unattended-upgrades')) return fail('unattended-upgrades is not installed');
      return fs.write('/etc/apt/apt.conf.d/20auto-upgrades','root',
        'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n') ??
        'Simülasyon · Otomatik güvenlik güncellemeleri için Evet seçildi.';
    };
    const allow = cmd.match(/^ufw allow out (80\/tcp|443\/tcp|53)$/);
    if (allow || cmd === 'ufw default deny outgoing' || cmd === 'ufw status verbose' || cmd === 'ufw status numbered') return () => {
      if (fs.actor(raw) !== 'root') return fail('ERROR: You need to be root to run this script');
      if (allow) {
        if (outgoing.has(allow[1])) return 'Skipping adding existing rule';
        outgoing.add(allow[1]);
        return 'Rule added';
      }
      if (cmd === 'ufw default deny outgoing') {
        if (outgoing.size !== 3) return guard('Önce örnekteki HTTP, HTTPS ve DNS çıkış izinlerini ekle.');
        deny = true;
        return 'Default outgoing policy changed to deny';
      }
      const status = deny ? readings[cmd].replace('allow (outgoing)','deny (outgoing)') : readings[cmd];
      const first = status.split('\n').filter(line => line.includes('ALLOW IN')).length + 1;
      return [status,...[...outgoing].map((p,i) => (cmd.endsWith('numbered') ? '[ ' + (i+first) + '] ' : '') +
        p.padEnd(27) + 'ALLOW OUT   Anywhere')].join('\n');
    };
    if (cmd === 'systemd-analyze verify myapp.service') return () => {
      if (!valid(dropIn,'[Service]',['CPUQuota=80%','MemoryMax=1G','MemorySwapMax=0','TasksMax=100']))
        return guard('Örnek [Service] bölümünü ve dört limit değerini kontrol et.');
      checked = files.get(dropIn)!;
      return '';
    };
    if (cmd === 'systemctl show myapp.service -p CPUQuotaPerSecUSec -p MemoryMax -p MemoryHigh -p TasksMax')
      return () => limited ?
        'CPUQuotaPerSecUSec=800ms\nMemoryMax=1073741824\nMemoryHigh=infinity\nTasksMax=100' :
        'CPUQuotaPerSecUSec=infinity\nMemoryMax=infinity\nMemoryHigh=infinity\nTasksMax=4096';
    if (cmd === 'systemd-cgtop') return () => ['Control Group                       Tasks   %CPU   Memory',
      ...(running.has('myapp') ? ['system.slice/myapp.service            12    8.0   128.0M'] : []),
      'user.slice/user-1000.slice              5    1.2    32.0M'].join('\n');
    if (cmd === 'systemctl show user-1000.slice -p CPUQuotaPerSecUSec')
      return () => 'CPUQuotaPerSecUSec=' + (sliceLoaded ? '800ms' : 'infinity');
    if (raw === "sudo -u deploy bash -lc 'ulimit -u && ulimit -n'") return () => {
      const rows = lines(files.get(limits)).sort();
      if (!rows.length) return '4096\n1024';
      if (rows.join('\n') !== ['deploy hard as 2000000','deploy hard nproc 50','deploy soft nofile 4096','deploy hard nofile 8192'].sort().join('\n'))
        return guard('limits.conf için örnekteki dört deploy satırını kullan.');
      return '50\n4096';
    };
    if (cmd === 'cpulimit -p 1234 -l 50' || cmd === 'cpulimit -e python3 -l 30') return () => {
      if (!packages.has('cpulimit')) return fail('cpulimit: command not found');
      if (fs.actor(raw) !== 'root') return fail('Operation not permitted');
      cpu = cmd.endsWith('50') ? 50 : 30;
      return 'Process 1234 found · Simülasyon';
    };
    if (cmd === 'ps -eo pid,ppid,cmd,%cpu,%mem --sort=-%cpu | head') return () =>
      'PID  PPID CMD          %CPU %MEM\n1234    1 python3       ' + cpu + '.0  2.3';
  }
  return {action,reload,apply:() => loaded === state() ? undefined : guard('Önce yapılandırmayı doğrula ve daemon-reload çalıştır.')};
}

export function firstBoot(fs: Files, running: Set<string>) {
  const journal = 'Jan 12 09:00:02 web-01 cloud-init[605]: Running module users-groups\n' +
    'Jan 12 09:00:12 web-01 systemd[1]: Finished cloud-final.service';
  fs.fixture('/etc/cloud/cloud.cfg.d/05_logging.cfg','# Cloud-init logging\n');
  fs.fixture('/var/log/cloud-init-output.log','Cloud-init running modules:final\nCloud-init finished at 09:00:12 UTC. Datasource DataSourceNoCloud.\n',0o600);
  return (raw: string, cmd: string): Action | undefined => {
    if (cmd === 'timedatectl' || cmd === 'timedatectl status') return () =>
      'Time zone: UTC (UTC, +0000)\nNTP service: ' + (running.has('systemd-timesyncd') ? 'active' : 'inactive');
    if (cmd === 'cloud-init status --wait') return () => 'status: done';
    if (cmd === 'cloud-init analyze blame') return () =>
      fs.actor(raw) === 'root' ? '-- Boot Record 01 --\n     08.50000s (modules-final/config-package-update-upgrade-install)\n     00.15000s (init-network/config-users-groups)' :
        fail('/var/log/cloud-init.log: Permission denied');
    if (cmd === 'journalctl -u cloud-init -u cloud-final --no-pager') return () =>
      fs.actor(raw) === 'root' || fs.member(fs.actor(raw),'adm') ? journal : fail('No journal files were opened due to insufficient permissions.');
  };
}

export function chronySession(files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  const path = '/etc/chrony/conf.d/nts.conf';
  const source = 'server time.cloudflare.com iburst nts';
  let nts = false;
  function apply() {
    const config = lines(files.get(path));
    if (config.length > 1 || config.length && config[0] !== source)
      return guard('Bu örnekte yalnız rehberdeki NTS kaynağı destekleniyor.');
    nts = config.length === 1;
    running.delete('systemd-timesyncd');
  }
  function action(raw: string, cmd: string): Action | undefined {
    if (!/^chronyc (tracking|sources -v|authdata)$/.test(cmd)) return;
    return () => {
      if (!packages.has('chrony')) return fail('chronyc: command not found',127);
      if (!running.has('chrony')) return fail('506 Cannot talk to daemon');
      const host = nts ? 'time.cloudflare.com' : 'ntp.ubuntu.com';
      if (cmd === 'chronyc tracking') return 'Stratum         : 3\nLeap status     : Normal';
      if (cmd === 'chronyc sources -v') return 'MS Name/IP address         Stratum Poll Reach LastRx\n^* ' + host.padEnd(24) + '      2   6   377     24';
      return 'Name/IP address             Mode KeyID Type KLen\n' + host.padEnd(28) + (nts ? 'NTS      1   15  256' : '-        0    0    0');
    };
  }
  return {apply,action,install:() => fs.fixture('/etc/chrony/conf.d/nts.conf','',0o644)};
}
