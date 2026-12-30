import { fail, guard, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';
import { readings } from './ubuntu-outputs.ts';
import { workshops } from './workshops.ts';

type Action = () => string | Output;
const home = '/home/ops/';
const rootDisk = readings['df -h'].split('\n').filter((line,i) => !i || line.endsWith(' /')).join('\n');
const release = 'reviewed release\n';
const manifest = '036fb2667e6be52debc8e1e48c8428e450f51b27c7ba89c7fe68de0a9ac4f2c6  release.txt\n';

// Model only the reviewed training files. Never evaluate editor contents as shell input.
export function scriptSession(guide: string, files: Map<string,string>, fs: ReturnType<typeof linuxFiles>,
  packages: Set<string>, running: Set<string>, hostname: () => string) {
  if (guide !== 'scripts' && !guide.startsWith('scripts/')) return;
  const task = workshops[guide];
  const exercise = ['scripts','scripts/bash-guide','scripts/conventions'].includes(guide);
  if (guide === 'scripts/library/bootstrap' || guide === 'scripts/library/audit') {
    packages.add('fail2ban');
    running.add('fail2ban');
  }
  if (guide === 'scripts/bash-guide') {
    fs.fixture(home + 'daily report.txt','one\ntwo\nthree\n',0o600,'ops');
    fs.fixture(home + 'batch.log','INFO start\nERROR timeout\nINFO retry\nERROR unavailable\n',0o600,'ops');
  }
  if (guide === 'scripts/safety') {
    fs.fixture('/run/secrets/db_password','SIMULATION ONLY\n',0o600,'app');
    fs.fixture(home + 'release.txt',release,0o600,'ops');
    fs.fixture(home + 'SHA256SUMS',manifest,0o444);
  }
  const maintenance = '/usr/local/bin/maintenance.sh';
  const installed = '# Simülasyon · İncelenmiş bakım betiği\n';
  if (guide === 'scripts/library/maintenance') fs.fixture(maintenance,installed,0o750);
  const inHome = () => fs.cwd() === '/home/ops' && fs.user() === 'ops';
  const goHome = () => guard('Bu alıştırmada ops hesabıyla ev dizinine dönün.');
  function countInput() {
    const path = home + 'daily report.txt';
    const entry = fs.entries.get(path);
    if (!entry || !files.has(path)) return fail('daily report.txt: No such file or directory');
    if (!fs.can(entry,fs.user(),4)) return fail('daily report.txt: Permission denied');
    return String(files.get(path)!.split('\n').length - 1);
  }
  let checked = '', loaded = '';
  return (raw: string, cmd: string): Action | undefined => {
    const file = (line: string) => fs.fileAction(raw,line)!();
    if (cmd === 'ufw status verbose') return () => fs.actor(raw) === 'root' ?
      readings[cmd] : guard('UFW durumunu sudo ile denetleyin.');
    if (cmd === 'df -h /') return () => rootDisk;
    if (exercise && raw === cmd && (cmd === task.check || cmd === './' + task.file)) return () => {
      if (!inHome()) return goHome();
      const path = home + task.file;
      const mode = fs.entries.get(path);
      if (!mode) return fail(task.file + ': No such file or directory',127);
      if (cmd.startsWith('./') && !fs.can(mode,fs.user(),1)) return fail('bash: ' + cmd + ': Permission denied',126);
      const content = file('cat ' + task.file);
      if (typeof content !== 'string') return content;
      if (content.trimEnd() !== task.target.trimEnd())
        return guard('Yalnız sayfadaki tam örnek doğrulandı. Dosyanın içeriğini kontrol edin.');
      if (cmd === task.check) return '';
      if (guide === 'scripts') return fs.write(home + 'report.txt',fs.user(),hostname() + '\n' + rootDisk + '\n') ?? '';
      if (guide === 'scripts/bash-guide') {
        const count = countInput();
        return typeof count === 'string' ? fs.write(home + 'count.txt',fs.user(),count + '\n') ?? '' : count;
      }
      // The child mask applies to new entries only and must not leak into the parent shell.
      const previous = file('umask') as string;
      file('umask 077');
      try {
        const result = file('mkdir -p reports');
        if (typeof result !== 'string') return result;
        return fs.write(home + 'reports/status',fs.user(),'ready\n') ?? '';
      } finally {
        file('umask ' + previous);
      }
    };
    if (guide === 'scripts/bash-guide') {
      if (raw === 'wc -l < "daily report.txt"') return () => inHome() ? countInput() : goHome();
      const grep = cmd.match(/^grep -(c|n) '\^(ERROR|FATAL) ' batch\.log$/);
      if (grep) return () => {
        const log = file('cat batch.log');
        if (typeof log !== 'string') return log;
        const hits = log.split('\n').flatMap((line,i) => line.startsWith(grep[2] + ' ') ? [i+1 + ':' + line] : []);
        const output = grep[1] === 'c' ? String(hits.length) : hits.join('\n');
        return hits.length ? output : fail(output,1);
      };
    }
    if (guide === 'scripts/safety' && cmd === 'sha256sum -c SHA256SUMS') return () => {
      if (!inHome()) return goHome();
      for (const name of ['SHA256SUMS','release.txt']) {
        const read = file('cat ' + name);
        if (typeof read !== 'string') return read;
      }
      if (files.get(home + 'SHA256SUMS') !== manifest) return guard('Bağımsız kayıt değişmiş.');
      const data = files.get(home + 'release.txt');
      if (data === release) return 'release.txt: OK';
      if (data === 'changed\n') return fail('release.txt: FAILED\nsha256sum: WARNING: 1 computed checksum did NOT match');
      return guard('Yalnız iki örnek dosyanın özeti doğrulandı.');
    };
    if (guide === 'scripts/execution') {
      if ([task.check,...task.apply].includes(raw)) return () => {
        const unit = file('cat ' + task.file);
        if (typeof unit !== 'string') return unit;
        const entry = fs.entries.get(task.file)!;
        if (entry.owner !== 'root' || (entry.mode & 0o022) || unit.trimEnd() !== task.target.trimEnd())
          return guard('Örnek birimin içeriğini, sahibini ve yazma izinlerini denetleyin.');
        if (raw === task.check) {
          checked = unit;
          return 'Simülasyon · Örnek birimle eşleşti. systemd-analyze çalıştırılmadı.';
        }
        if (checked !== unit) return guard('Önce son birimi doğrulayın.');
        if (raw === task.apply[0]) { loaded = unit; return ''; }
        if (loaded !== unit) return guard('Önce daemon-reload ile doğrulanan birimi yükleyin.');
        return 'Simülasyon · Tek seferlik görev tamamlandı. Gerçek rapor üretilmedi.';
      };
      if (cmd === 'systemctl is-active report-run.service') return () => loaded ? fail('inactive',3) : guard('Birim henüz yüklenmedi.');
    }
    if (guide === 'scripts/library/maintenance' &&
        cmd === 'ALLOW_VOLUME_PRUNE=0 DRY_RUN=1 ' + maintenance) return () => {
      if (fs.actor(raw) !== 'root') return fail('[maintenance.sh] root required');
      const entry = fs.entries.get(maintenance);
      if (files.get(maintenance) !== installed || entry?.owner !== 'root' || entry.mode !== 0o750)
        return guard('Örnek bakım dosyası veya izinleri değişmiş.');
      if (!packages.has('docker-ce-cli') || !running.has('docker')) return guard('Docker erişimini kontrol edin.');
      return ['[maintenance.sh] [dry-run] docker builder prune --filter until=168h --force',
        '[maintenance.sh] docker volume prune skipped','[maintenance.sh] [dry-run] apt-get clean',
        '[maintenance.sh] df -P / 32%','[maintenance.sh] df -Pi / 5%'].join('\n');
    };
  };
}
