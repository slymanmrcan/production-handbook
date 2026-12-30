import { createLab } from './lab.ts';
import { fail, guard, noMatch, type Output } from './labs/common.ts';
import { workshops } from './workshops.ts';
import { readings } from './ubuntu-outputs.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Files = ReturnType<typeof linuxFiles>;
type Action = () => string | Output;
const home = '/home/ops';
const log = 'logs/batch.log';
const sample = 'INFO start\nERROR input line 846\nINFO retry\nERROR task expired\n';
// GNU tar on Ubuntu 24.04, with only the four lines above. No shell, parser or arbitrary archive extraction.
const archive = atob('H4sIAAAAAAAAA+3QwQ2CQBCFYc5UMRXoLrBgA5p4kYQOUDdIJEBgSbR7QT1oAaiJ/3d5ybzDTKZqin65z93htKiawpuFGsVKTakTo1/zIYk9bUJtgsRE0TjXyoSBJ2qec94Nvcs7kU+s+kXb3SaV6QXOX2dZmklZt4OTqqytrKLYv/eddd312bu8P4u9tGVnj/63rwcAAAAAAAAAAAAAAACA/3UDNR7SJgAoAAA=');
const digest = '2d2aac12070d64050ec00eddf9c0551dd1812f8b31d36a157129376249924a7b';

function fileCommands(raw: string, cmd: string, files: Map<string,string>, fs: Files): Action | undefined {
  const read = (path: string) => fs.fileAction(raw,'cat ' + path)!();
  const local = (path: string) => fs.cwd() + '/' + path;
  if (cmd === "find logs -maxdepth 1 -type f -name '*.log' -print") return () => {
    const dir = local('logs');
    const listing = fs.fileAction(raw,'ls -a logs')!();
    if (typeof listing !== 'string') return listing;
    return [...files.keys()].filter(path => path.startsWith(dir + '/') && !path.slice(dir.length + 1).includes('/') &&
      path.endsWith('.log')).map(path => path.slice(fs.cwd().length + 1)).join('\n');
  };
  const search = cmd.match(/^grep -n (ERROR|PANIC) (logs\/(?:batch|missing)\.log)( > errors\.txt)?$/);
  if (search || cmd === "sed -n '2,3p' logs/batch.log") return () => {
    const file = search?.[2] ?? log;
    if (search?.[3]) {
      const error = fs.write(local('errors.txt'),fs.user(),'');
      if (error) return error;
    }
    const input = read(file);
    if (typeof input !== 'string') return fail(input.text.replace(/^cat:/,search ? 'grep:' : 'sed:'),2);
    const rows = input.split('\n');
    if (!search) return rows.slice(1,3).join('\n');
    const matches = rows.flatMap((row,i) => row.includes(search[1]) ? [i+1 + ':' + row] : []);
    if (!matches.length) return noMatch;
    const result = matches.join('\n');
    return search[3] ? fs.write(local('errors.txt'),fs.user(),result + '\n') ?? '' : result;
  };
  if (cmd === 'sha256sum ' + log || cmd === 'sha256sum restore/' + log) return () => {
    const path = cmd.slice('sha256sum '.length);
    const data = read(path);
    if (typeof data !== 'string') return data;
    return files.get(local(path)) === sample ? digest + '  ' + path : guard('Yalnız başlangıç günlüğünün özeti doğrulandı.');
  };
  if (cmd === 'tar -czf logs.tar.gz ' + log) return () => {
    const data = read(log);
    if (typeof data !== 'string') return data;
    if (files.get(local(log)) !== sample || fs.entries.get(local(log))?.mode !== 0o600)
      return guard('Yalnız ilk günlük ve 600 izniyle hazırlanan arşiv destekleniyor.');
    return fs.write(local('logs.tar.gz'),fs.actor(raw),archive) ?? '';
  };
  if (cmd === 'tar -tzf logs.tar.gz' || cmd === 'tar -xzf logs.tar.gz -C restore --keep-old-files') return () => {
    const data = read('logs.tar.gz');
    if (typeof data !== 'string' || data !== archive) return guard('Doğrulanmış örnek arşiv okunamadı.');
    if (cmd.startsWith('tar -t')) return log;
    const dest = local('restore/' + log);
    if (fs.entries.has(dest)) return fail('tar: logs/batch.log: Cannot open: File exists',2);
    const dir = fs.fileAction(raw,'mkdir -p restore/logs')!;
    if (!fs.entries.get(local('restore'))?.dir) return fail('tar: restore: Cannot open: No such directory',2);
    const result = dir();
    if (typeof result !== 'string') return result;
    const error = fs.write(dest,fs.actor(raw),sample);
    if (error) return error;
    fs.entries.get(dest)!.mode &= 0o600;
    return '';
  };
}

function errorRate(raw: string, path: string, fs: Files) {
  const input = fs.fileAction(raw,'cat ' + path)!();
  if (typeof input !== 'string') return fail(input.text.replace(/^cat:/,'awk:'),2);
  const [header,...rows] = input.trimEnd().split('\n');
  if (header !== 'time requests 5xx') return guard('Beklenen başlık: time requests 5xx');
  let requests = 0, errors = 0;
  for (const row of rows) {
    const fields = row.match(/^\d\d:\d\d\s+(\d+)\s+(\d+)$/);
    if (!fields || Number(fields[2]) > Number(fields[1])) return guard('Geçerli istek ve 5xx sayılarını kullanın.');
    requests += Number(fields[1]);
    errors += Number(fields[2]);
  }
  if (!Number.isSafeInteger(requests * 100)) return guard('Örnek veri sınırı aşıldı.');
  if (!requests) return fail('awk · İstek yok (çıkış kodu 2).',2);
  // Match Ubuntu awk's printf for exact ties (e.g. 3.125).
  return new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2,roundingMode:'halfEven'})
    .format(100 * errors / requests);
}

function lookupAction(raw: string, cmd: string, fs: Files, packages: Set<string>, running: Set<string>, local: boolean): Action | undefined {
  const name = local ? 'probe.lab.internal' : 'orders.example.com';
  const answer = '192.0.2.45';
  const lookup = cmd === 'getent hosts ' + name;
  if (!local && cmd === 'dig @10.0.1.1 +short orders.example.com A') return () =>
    packages.has('dnsutils') ? answer : fail('dig: command not found',127);
  const curl = "curl --noproxy '*' -fsS ";
  const url = 'https://' + name + '/healthz';
  if (!local && cmd === curl + '-o /dev/null --resolve ' + name + ':443:' + answer + ' ' + url)
    return () => ''; // Fixed training endpoint, independent of NSS and the local resolver.
  if (!lookup && cmd !== curl + (local ? 'http://' + name + ':4000/healthz' : '-o /dev/null ' + url)) return;
  return () => {
    const data = fs.fileAction(raw,'cat /etc/hosts')!();
    if (typeof data !== 'string') return data;
    const rows = data.split('\n').map(row => row.split('#')[0].trim().split(/\s+/)).filter(row => row.slice(1).includes(name));
    const address = rows[0]?.[0] ?? (!local && running.has('systemd-resolved') ? answer : undefined);
    if (!address) return lookup ? fail('getent · Eşleşme yok (çıkış kodu 2).',2) : fail('curl: (6) Could not resolve host: ' + name,6);
    if (rows.length > 1 || (rows.length && rows[0].length !== 2) ||
        !(local ? ['127.0.0.1'] : ['192.0.2.15',answer]).includes(address))
      return guard('Yalnız örnekteki tek IPv4 kaydı destekleniyor.');
    if (lookup) return address.padEnd(16) + name;
    if (!local) return address === answer ? '' : fail('curl: (7) Failed to connect to ' + name + ' port 443',7);
    return running.has('app') ? readings['curl -fsS http://127.0.0.1:4000/healthz'] :
      fail('curl: (7) Failed to connect to ' + name + ' port 4000',7);
  };
}

export function diagnosticSession(guide: string, files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  if (guide !== 'runbooks/disk-full' && guide !== 'reference' && !guide.startsWith('reference/commands/') &&
      guide !== 'troubleshooting' && !guide.startsWith('troubleshooting/')) return;
  const task = workshops[guide];
  const file = guide === 'reference/commands/file';
  const disk = guide === 'reference/commands/disk' || guide === 'runbooks/disk-full' ? createLab('runbooks/disk-full') : undefined;
  const network = guide === 'reference/commands/network';
  const dns = guide === 'troubleshooting/network';
  const batch = guide === 'reference/commands/system';
  const worker = guide === 'troubleshooting/common-issues';
  const reports = guide === 'troubleshooting/performance';
  const unit = batch ? 'batch' : worker ? 'worker' : reports ? 'reports' : '';
  const before = batch ? '[Service]\nNice=0' : worker ? '[Service]\nEnvironment=QUEUE_HOST=old.internal' :
    '[Service]\nEnvironment=DB_POOL_SIZE=32';
  if (file) {
    fs.fixture(home + '/' + log,sample,0o600,'ops');
    Object.assign(fs.entries.get(home + '/logs')!,{owner:'ops',group:'ops',mode:0o700});
  }
  if (network || disk) packages.add('lsof');
  if (disk) running.add('shipper');
  if (network) packages.add('netcat-openbsd');
  if (dns) files.set('/etc/hosts',files.get('/etc/hosts') + '192.0.2.15 orders.example.com\n');
  if (guide === 'troubleshooting') fs.fixture(home + '/red.tsv',task.prepare![0][1] + '\n',0o600,'ops');
  if (reports) {
    fs.fixture(home + '/pool.tsv',task.prepare![0][1] + '\n');
    fs.fixture(home + '/metrics.tsv',task.verify[0][1] + '\n');
  }
  if (unit) {
    running.add(unit);
    files.set(task.file,before + '\n');
  }
  let checked: string | undefined, loaded = before + '\n', usingTarget = false;
  function apply(name: string, op: string) {
    if (!unit || name !== unit) return;
    if (op === 'reload') return guard('Bu örnekte birim ayarı yeni süreç başladığında uygulanır.');
    if (loaded !== files.get(task.file)) return guard('Önce son kaydı doğrulayıp daemon-reload çalıştırın.');
    const next = loaded.trim() === task.target;
    if (reports && files.has(home + '/metrics.tsv')) {
      const error = fs.write(home + '/metrics.tsv','root',task.verify[0][next ? 2 : 1] + '\n',true);
      if (error) return error;
    }
    usingTarget = next;
  }

  function action(raw: string, cmd: string): Action | undefined {
    const root = fs.actor(raw) === 'root';
    if (cmd.startsWith('ufw ') && !root) return () => fail('ERROR: You need to be root to run this script');
    if (cmd === 'resolvectl status' && !running.has('systemd-resolved')) return () => guard('systemd-resolved çalışmıyor.');
    if (file) return fileCommands(raw,cmd,files,fs);
    if (guide === 'troubleshooting') {
      const awk = "awk 'NR>1 {n+=$2; e+=$3} END {if (!n) exit 2; printf \"%.2f\\n\", 100*e/n}' ";
      if (cmd === awk + 'red.tsv' || cmd === awk + 'after.tsv') return () => errorRate(raw,cmd.slice(awk.length),fs);
    }
    if (reports && cmd === "ps -eo stat,comm | grep '^D'") return () => noMatch;
    if (worker && /^curl -sS -o \/dev\/null -w '%\{http_code\}\\n' http:\/\/127\.0\.0\.1:4200\/(livez|readyz)$/.test(cmd))
      return () => !running.has(unit) ? fail('curl: (7) Failed to connect to 127.0.0.1 port 4200\n000',7) :
        cmd.endsWith('/livez') || usingTarget ? '200' : '503';
    if (unit) {
      if (cmd === 'systemctl cat ' + unit) return () => {
        const body = fs.fileAction(raw,'cat ' + task.file)!();
        if (typeof body !== 'string') return body;
        return '# /usr/lib/systemd/system/' + unit + '.service\n[Service]\nUser=app\nExecStart=/opt/' + unit +
          '\n\n# ' + task.file + '\n' + body.trimEnd();
      };
      if (cmd === 'systemd-analyze verify ' + unit + '.service') return () => {
        if (!root) return fail('Permission denied');
        const body = files.get(task.file);
        if (!body || ![before,task.target].includes(body.trim())) return guard('Yalnız başlangıç ve hedef kesiti destekleniyor.');
        checked = body;
        return 'Simülasyon · Örnek birim kesiti doğrulandı. Gerçek systemd-analyze çalıştırılmadı.';
      };
      if (cmd === 'systemctl daemon-reload') return () => {
        if (!root) return fail('Access denied');
        if (!checked || checked !== files.get(task.file)) return guard('Son kaydı systemd-analyze verify ile denetleyin.');
        loaded = checked;
        return '';
      };
      if (batch && cmd === 'systemctl show batch -p Nice') return () => loaded.trim().split('\n')[1];
      if (batch && cmd === 'ps -C batch -o ni=') return () =>
        running.has(unit) ? (usingTarget ? ' 10' : '  0') : fail('ps · Eşleşen süreç yok.');
    }
    if (disk) {
      if (['df -h','df -hT','df -i'].includes(cmd)) return () => {
        const logVolume = disk.run(cmd + ' /var/log');
        if (logVolume.error) return logVolume;
        return readings[cmd] + '\n' + logVolume.text.split('\n')[1];
      };
      if (cmd === 'lsblk' || cmd === 'lsblk -f' || cmd === 'df -ih')
        return () => guard('Bu provada /var/log için findmnt, df -h ve df -i kullanın.');
      if (cmd === 'findmnt -n -o SOURCE,FSTYPE -T /var/log') return () => '/dev/vdb1 ext4';
      if (cmd === 'du -xhd1 /var/log | sort -h') return () => root ?
        '12M\t/var/log/apt\n152M\t/var/log/journal\n5.8G\t/var/log/shipper\n' + disk.run('sudo du -xsh /var/log').text : fail('Permission denied');
      if (disk.commands.includes(raw) || /^sudo lsof \+L1 \| grep -F '\/var\/log\/'$/.test(raw))
        return () => {
          if (cmd.startsWith('lsof ') && !packages.has('lsof')) return fail('sudo: lsof: command not found');
          return disk.run(raw);
        };
    }
    if (network || dns) return lookupAction(raw,cmd,fs,packages,running,network);
  }
  return {action,apply, workerError: () => worker && !usingTarget ? task.prepare![0][1] : undefined};
}
