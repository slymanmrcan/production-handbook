import type { createLab } from './lab.ts';
import { fail, guard, type Output } from './labs/common.ts';
import { workshops } from './workshops.ts';
import { readings } from './ubuntu-outputs.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Files = ReturnType<typeof linuxFiles>;
type Action = () => string | Output;
const home = '/home/ops/';
const evidence = [
  ['ssh.log','sample=ssh event=Accepted\n','7e6be35c9599044bf5a699ad56808ad24ec2d97dddca8c3a0b3880727cc4b985'],
  ['sudo.log','sample=sudo event=session\n','1d7bec74453665d41b5c8fe7984c9637ad5c2284952e4d42f6d2beaadae0770c'],
];

function evidenceAction(raw: string, cmd: string, fs: Files, files: Map<string,string>): Action | undefined {
  const path = 'evidence/SHA256SUMS';
  const check = cmd === 'sha256sum -c ' + path;
  if (!check && cmd !== 'sha256sum evidence/ssh.log evidence/sudo.log > ' + path) return;
  return () => {
    if (fs.cwd() !== '/home/ops') return guard('Örnek günlükler ops ev dizinindedir.');
    const manifest = evidence.map(([name,,hash]) => hash + '  evidence/' + name + '\n').join('');
    const read = (file: string) => fs.fileAction(raw,'cat ' + file)!();
    if (check && (typeof read(path) !== 'string' || files.get(home + path) !== manifest))
      return guard('Örnek özet dosyası değişmiş, eksik veya okunamıyor.');
    const rows = [];
    for (const [name,data] of evidence) {
      const file = 'evidence/' + name;
      if (typeof read(file) !== 'string') return fail('sha256sum: ' + file + ': dosya okunamadı');
      if (files.get(home + file) !== data) return check ? fail(file + ': FAILED') : guard('Yalnız başlangıç kopyalarının özeti doğrulandı.');
      rows.push(file + ': OK');
    }
    return check ? rows.join('\n') : fs.write(home + path,fs.user(),manifest) ?? '';
  };
}

export function runbookSession(guide: string, lab: ReturnType<typeof createLab>, fs: Files, packages: Set<string>, running: Set<string>) {
  if (guide !== 'runbooks' && !guide.startsWith('runbooks/')) return;
  const slug = guide.split('/')[1];
  const {files} = lab;
  const task = workshops[guide];
  const unit = task?.file.match(/^\/etc\/systemd\/system\/([\w-]+)\.service\.d\//)?.[1];
  const nginx = task?.file.startsWith('/etc/nginx/snippets/');
  const cert = slug === 'cert-expired';
  const dns = slug === 'dns-issues';
  const config = slug === 'config-deploy-fail';
  const ssh = slug === 'ssh-lockout';
  const rollback = slug === 'deploy-rollback';
  const key = home + '.ssh/authorized_keys';
  const originalKey = files.get(key);
  const env = home + '.env.staging';
  const initial: Record<string,string> = {
    preview:'Environment=PREVIEW_CACHE_MAX_FILES=65000',
    backup:'# No local overrides',
    render:'Environment=WORKERS=4\nMemoryMax=512M',
    'export-worker':'Environment=WORKERS=4',
    exporter:'Environment=PG_POOL_MAX=82',
  };
  if (unit) {
    running.add(unit);
    if (initial[unit]) files.set(task.file,'[Service]\n' + initial[unit] + '\n');
  }
  if (guide === 'runbooks') running.add('orders');
  if (unit === 'export-worker' || unit === 'backup') packages.add('sysstat');
  if (ssh) fs.entries.get(key)!.mode = 0o664;
  if (dns) packages.add('dnsutils');
  if (slug === 'suspected-compromise') {
    for (const [name,data] of evidence) fs.fixture(home + name,data,0o600,'ops');
  }
  if (config) {
    fs.entries.get(env)!.mode = 0o600;
    fs.fixture(home + 'validation.log',task.prepare![0][1] + '\n');
    fs.fixture(home + '.env.example','DB_HOST=\nDB_PASSWORD_FILE=\n');
  }
  if (nginx && !task.initial) files.set(task.file,'# No local overrides\n');
  const before = unit || nginx ? files.get(task.file)! : '';
  const body = () => files.get(task.file);
  let checked: string | undefined, loaded = before, applied = false;
  // A larger cache limit cannot bring back previously evicted files.
  let pruned = false;
  const cpu = unit === 'export-worker', io = unit === 'backup';
  const history = cpu ? 'worker.tsv' : io ? 'io.tsv' : slug === 'ddos-rate-limit' ? 'replay.tsv' :
    slug === 'network-latency' ? 'latency.tsv' : '';
  const measurement = (changed: boolean) => {
    const value = task.verify[cpu ? 1 : 0][changed ? 2 : 1]!;
    if (io) return 'vdb r_await_ms=' + value.split(' ').at(-1);
    if (slug === 'network-latency') return 'time_starttransfer=' + value;
    return value;
  };
  if (history) fs.fixture(home + history,measurement(false) + '\n');
  if (slug === 'incident-response') fs.fixture(home + 'traffic.log',task.prepare![0][1] + '\n');
  if (slug === 'network-latency') fs.fixture(home + 'upstream.log',task.prepare![0][1] + '\n');
  if (slug === 'lb-healthcheck') fs.fixture('/var/log/nginx/access.log',task.prepare![0][1] + '\n',0o640);
  if (io) fs.fixture(home + 'readers.log',task.prepare![1][1] + '\n');
  if (slug === 'tls-renewal') fs.fixture('/var/www/acme/.well-known/acme-challenge/probe','web-01-probe\n');

  // Only the two known revisions may be applied. Editing never updates a running process.
  function checkNginx(raw: string) {
    if (!nginx && !cert) return;
    if (fs.actor(raw) !== 'root') return fail('Permission denied');
    if (cert) {
      if (!files.has('/etc/nginx/snippets/shop-tls.conf')) return guard('TLS kesiti eksik.');
      const result = lab.run('sudo nginx -t');
      return result.error ? result : undefined;
    }
    const saved = body();
    if (!saved || (saved !== before && saved.trim() !== task.target)) return guard('Yalnız rehberdeki iki Nginx kesiti destekleniyor.');
    checked = saved;
  }

  function apply(name: string, op: string) {
    if (cert && name === 'nginx') {
      if (!files.has('/etc/nginx/snippets/shop-tls.conf')) return guard('TLS kesiti eksik.');
      const result = lab.run('sudo systemctl reload nginx');
      return result.error ? result : undefined;
    }
    if (name !== unit && !(name === 'nginx' && nginx)) return;
    if (op === 'reload' && unit) return guard('Bu birim yeni süreç başlatıldığında ayarları uygular.');
    const revision = nginx ? checked : loaded;
    if (revision === undefined || revision !== body()) return guard('Son kaydı denetleyip yapılandırmayı yeniden yükleyin.');
    const next = revision.trim() === task.target;
    if (unit === 'orders' && !next) return fail('Job for orders.service failed.');
    if (history) {
      const error = fs.write(home + history,'root',measurement(next) + '\n',true);
      if (error) return error;
    }
    if (unit === 'preview' && next) pruned = true;
    applied = next;
  }

  let replica = false, paused = false, resumed = false;
  function action(raw: string, cmd: string): Action | undefined {
    const root = fs.actor(raw) === 'root';
    if (cmd.startsWith('ufw ') && !root) return () => fail('Permission denied');
    if ((unit === 'exporter' || slug === 'lb-healthcheck') && cmd === 'curl -fsS http://127.0.0.1:4000/healthz')
      return () => fail('curl: (7) Failed to connect to 127.0.0.1 port 4000',7);
    if (slug === 'suspected-compromise') return evidenceAction(raw,cmd,fs,files);
    if (ssh) {
      if (cmd === 'ufw status verbose') return () => guard('Bu provada sağlayıcı kuralları ve UFW çıktısı modellenmiyor.');
      if (raw === 'ssh -p 2222 ops@web-01' && (!fs.keyAllowed('ops') || files.get(key) !== originalKey))
        return () => fail('ops@web-01: Permission denied (publickey).',255);
      if (lab.commands.includes(raw) && raw !== 'clear') return () => {
        const result = lab.run(raw);
        if (!result.error && /^(chmod|ls|stat) /.test(cmd)) return fs.fileAction(raw,cmd)!();
        return result;
      };
    }
    if (rollback && lab.commands.includes(raw)) return () => {
      if (raw.includes('docker ') && (!running.has('docker') || !packages.has('docker-ce-cli') ||
          !root && !fs.member(fs.actor(raw),'docker'))) return guard('Docker erişimini denetleyin.');
      if (raw.includes('docker compose ') && !packages.has('docker-compose-plugin')) return fail('Compose eklentisi eksik.');
      if (raw.startsWith('curl ') && !running.has('docker')) return fail('curl: (7) Failed to connect to 127.0.0.1 port 4300',7);
      return lab.run(raw);
    };
    if (dns && ['resolvectl status','ip -br a','ip route'].includes(cmd)) return () => {
      if (cmd === 'resolvectl status' && !running.has('systemd-resolved')) return guard('Sanal yerel çözümleyici durdu.');
      const output = readings[cmd].replaceAll('ens3','ens18');
      return cmd === 'resolvectl status' ? output.replaceAll('10.0.1.1','192.0.2.53') : output;
    };
    if (dns && (lab.commands.includes(raw) || raw === 'sudo resolvectl flush-caches')) return () => {
      if (cmd.startsWith('dig ') && !packages.has('dnsutils')) return fail('dig: command not found',127);
      if (!running.has('systemd-resolved') && !cmd.includes('--resolve') && !/^(dig |sleep )/.test(cmd))
        return guard('Sanal yerel çözümleyici durdu.');
      return lab.run(raw);
    };
    if (cert) {
      if (cmd === 'date -u' || cmd === 'date') return () => 'Tue May 12 10:00:00 UTC 2026';
      if (lab.commands.includes(raw) && /^(curl |openssl |sudo grep )/.test(raw)) return () =>
        !running.has('nginx') && !cmd.startsWith('grep ') ? guard('Önce HTTPS dinleyicisini kontrol edin.') : lab.run(raw);
    }
    if (config) {
      if (cmd === task.prepare![1][0]) return () => {
        const data = fs.fileAction(raw,'cat .env.example')!();
        return typeof data === 'string' ? data.split('\n').map(row => row.split('=')[0]).join('\n') : data;
      };
      if (cmd === task.check || cmd === task.apply[1]) return () => {
        if (!running.has('docker') || !packages.has('docker-ce-cli') || !packages.has('docker-compose-plugin') ||
            !root && !fs.member(fs.actor(raw),'docker')) return guard('Docker erişimini denetleyin.');
        const saved = files.get(env);
        const entry = fs.entries.get(env);
        if (fs.cwd() !== '/home/ops' || !saved || !entry || entry.mode !== 0o600 || !fs.can(entry,fs.actor(raw),4))
          return guard('Staging dizinini, dosya sahibini ve 600 iznini denetleyin.');
        if (saved.trim() !== task.target) return guard('Staging sözleşmesindeki iki dosya ayarını kontrol edin.');
        if (cmd === task.check) { checked = saved; return ''; }
        if (checked !== saved) return guard('Önce son kaydı config --quiet ile denetleyin.');
        applied = true;
        return 'Simülasyon · Staging API yeni ayarla başlatıldı.';
      };
      if (cmd === task.verify[0][0]) return () => applied && running.has('docker') ?
        task.verify[0][2] : fail('curl: (7) Failed to connect to 127.0.0.1 port 4300',7);
    }
    if (nginx && slug !== 'network-latency') {
      const probe = task.verify.find(([request]) => request === cmd && cmd.startsWith('curl '));
      if (probe) return () => {
        if (!running.has('nginx')) return fail('curl: (7) Failed to connect',7);
        if (slug === 'lb-healthcheck' && applied && !running.has('app')) return 'HTTP/1.1 502 Bad Gateway';
        if (slug === 'tls-renewal' && applied) {
          const file = '/var/www/acme/.well-known/acme-challenge/probe';
          if (files.get(file) !== 'web-01-probe\n') return guard('Sanal doğrulama dosyası değişmiş veya eksik.');
        }
        return probe[applied ? 2 : 1] ?? fail('curl: (22) The requested URL returned error: 404',22);
      };
    }
    if (unit) {
      if (cmd === task.check.slice(5)) return () => {
        if (!root) return fail('Permission denied');
        const saved = body();
        if (!saved || (saved !== before && saved.trim() !== task.target))
          return guard('Yalnız başlangıç ve hedef kesiti doğrulanabilir.');
        checked = saved;
        return 'Simülasyon · Örnek birim kesiti doğrulandı.';
      };
      if (cmd === 'systemctl daemon-reload') return () => {
        if (!root) return fail('Access denied');
        if (checked === undefined || checked !== body()) return guard('Önce son birim kaydını systemd-analyze verify ile denetleyin.');
        loaded = checked;
        return '';
      };
      if (cpu && cmd === task.verify[0][0]) return () => task.verify[0][loaded.trim() === task.target ? 2 : 1]!;
      if (cpu && cmd.startsWith('pidstat ') && !packages.has('sysstat')) return () => fail('pidstat: command not found',127);
      if (cpu && applied && running.has(unit) && /^(pidstat |ps |top\b|vmstat |uptime$)/.test(cmd))
        return () => guard('Pilot için doğrulanmış örnekler worker.tsv içinde. Yeni bir canlı ölçüm yapılamıyor.');
      if (unit === 'preview') {
        if (cmd === 'df -h /srv/previews') return () => 'Filesystem Size Used Avail Use% Mounted on\n' + task.prepare![0][1];
        if (cmd === 'du --inodes -xd1 /srv/previews') return () => !root ? fail('Permission denied') :
          pruned ? '5001 /srv/previews/cache\n5536 /srv/previews' : task.prepare![1][1];
        if (cmd === 'df -i /srv/previews') return () => 'Filesystem Inodes IUsed IFree IUse% Mounted on\n' + task.verify[0][pruned ? 2 : 1];
      }
      if (io && cmd === task.prepare![0][0]) return () => task.prepare![0][1];
      if (unit === 'render') {
        if (cmd === task.prepare![0][0].slice(5)) return () => root ? task.prepare![0][1] : fail('Permission denied');
        const probe = task.verify.find(([request]) => request === cmd);
        if (probe) return () => running.has(unit) ? probe[applied ? 2 : 1]! : guard('Çalışan render grubu yok.');
      }
      if (unit === 'exporter') {
        if (cmd === task.prepare![0][0]) return () => {
          const rows = task.prepare![0][1].split('\n');
          if (!running.has(unit)) rows.shift();
          else if (applied) rows[0] = 'exporter|' + task.verify[1][2];
          return rows.join('\n');
        };
        if (cmd === task.verify[1][0]) return () => running.has(unit) ? task.verify[1][applied ? 2 : 1]! : '0';
        if (cmd === task.verify[0][0]) return () => !running.has('app') ? fail('curl: (7) Failed to connect',7) :
          applied ? task.verify[0][2] : fail('curl: (22) The requested URL returned error: 503',22);
      }
    }
    if (slug === 'replication-lag') {
      if (cmd === "psql -XAtc 'SELECT pg_is_in_recovery();'") return () => { replica = true; return 't'; };
      if (cmd === task.prepare![0][0]) return () => { paused = !resumed; return paused ? 'paused' : 'not paused'; };
      if (cmd === task.verify[0][0]) return () => task.verify[0][resumed ? 2 : 1]!;
      if (cmd === "psql -XAt -v ON_ERROR_STOP=1 -c 'SELECT pg_wal_replay_resume();'") return () => {
        if (!replica || !paused || resumed) return guard('Yalnız onaylı ve duraklatılmış eğitim replikasında devam edin.');
        resumed = true;
        return '';
      };
    }
  }
  return { action, apply, checkNginx, applied: () => applied,
    apiOnline: () => running.has('docker') && (rollback || (config && applied)) };
}
