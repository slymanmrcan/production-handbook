import { fail, guard, noMatch, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Files = ReturnType<typeof linuxFiles>;
type Action = () => string | Output;

export function secretsSession(files: Map<string,string>, fs: Files, packages: Set<string>) {
  const home = '/home/ops';
  const sample = home + '/settings.example';
  const marker = 'API_KEY=<LAB_FINDING>';
  const hook = '.git/hooks/pre-commit';
  fs.fixture(home + '/.env.example','DB_HOST=localhost\nDB_USER=app\nDB_PASSWORD=\nJWT_SECRET=\nAPI_KEY=\n',0o644,'ops');
  fs.fixture(home + '/.env','DB_PASSWORD_FILE=/run/secrets/db_password\n',0o600,'ops');
  fs.fixture(home + '/' + hook,'# Simülasyon · Gitleaks\n',0o700,'ops');
  fs.fixture(sample,marker + '\n',0o600,'ops');
  fs.fixture('/etc/myapp/env','DB_PASSWORD_FILE=/run/secrets/db_password\n',0o600);
  let staged = true;
  return (raw: string,cmd: string): Action | undefined => {
    if (cmd === 'gitleaks version') return () => '8.24.2';
    if (cmd === 'test -x ' + hook + ' && echo "OK: pre-commit hook executable"') return () => {
      const result = fs.fileAction(raw,'test -x ' + hook)!();
      return typeof result === 'string' ? 'OK: pre-commit hook executable' : result;
    };
    if (cmd === 'echo -e ".env\\n.env.*\\n!.env.example" >> .gitignore') return () =>
      fs.write(fs.cwd() + '/.gitignore',fs.user(),'.env\n.env.*\n!.env.example\n',true) ?? '';
    if (!['git add settings.example','gitleaks git --staged --redact','gitleaks git --redact --verbose','gitleaks git --redact',
      'gitleaks git --redact --report-format json --report-path /tmp/gitleaks-report.json'].includes(cmd)) return;
    return () => {
      if (fs.cwd() !== home || fs.actor(raw) !== 'ops') return fail('Simülasyon · ops olarak örnek repo dizinine dön.');
      if (!packages.has('git')) return fail('git: command not found');
      if (cmd === 'git add settings.example') {
        const content = fs.fileAction(raw,'cat settings.example')!();
        if (typeof content !== 'string') return content;
        if (!['API_KEY=',marker].includes(content.trim())) return guard('Yalnız örnek işaretçiyi veya boş API_KEY= satırını kullan.');
        staged = content.trim() === marker;
        return '';
      }
      if (cmd.includes('--staged') && staged) return fail('settings.example:1  lab-marker  REDACTED\n1 leak found');
      if (cmd.endsWith('gitleaks-report.json')) {
        const report = '/tmp/gitleaks-report.json';
        if (files.has(report)) return guard('Eski raporu önce ayrı bir ada taşı.');
        if (fs.fileAction(raw,'umask')!() !== '0077') return guard('Önce umask 077 çalıştır.');
        const error = fs.write(report,'ops','[]\n');
        if (error) return error;
      }
      return 'Simülasyon · ' + (cmd.includes('--staged') ? 'staged' : 'history') + ' · no leaks found';
    };
  };
}

export function benchSession(files: Map<string,string>,fs: Files,packages: Set<string>,running: Set<string>) {
  const dir = '/opt/security-tools/docker-bench-security';
  const bin = dir + '/docker-bench-security.sh';
  const clone = 'git clone --depth 1 --branch v1.6.1 https://github.com/docker/docker-bench-security.git ' + dir;
  const tag = 'git -C ' + dir + ' describe --tags --exact-match';
  const marker = '# Simülasyon · Docker Bench v1.6.1\n';
  const daemon = '/etc/docker/daemon.json';
  fs.fixture(daemon,'{"live-restore":false}\n');
  return (raw: string,cmd: string): Action | undefined => {
    const run = cmd.match(/^\.\/docker-bench-security\.sh( -c check_2,check_5)? -l (\/var\/log\/docker-bench\/(?:report|runtime|verify)\.log)( > \/dev\/null)?$/);
    const grep = cmd === "grep -E '^\\[(PASS|WARN)\\]|Score:' /var/log/docker-bench/verify.log | tail -n 25";
    const json = cmd === 'jq . /etc/docker/daemon.json > /dev/null && echo "OK: daemon.json valid"';
    if (!run && !grep && !json && cmd !== clone && cmd !== tag) return;
    return () => {
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      if (grep) {
        const data = files.get('/var/log/docker-bench/verify.log');
        return data?.split('\n').filter(s => /^\[(PASS|WARN)\]|Score:/.test(s)).slice(-25).join('\n') || noMatch;
      }
      if (json) {
        if (!packages.has('jq')) return fail('jq: command not found');
        try { JSON.parse(files.get(daemon) ?? ''); return 'OK: daemon.json valid'; }
        catch { return fail('jq: invalid or missing daemon.json'); }
      }
      if (cmd === clone || cmd === tag) {
        if (!packages.has('git')) return fail('git: command not found');
        if (cmd === tag) return files.get(bin) === marker ? 'v1.6.1' : fail('fatal: örnek sürüm doğrulanamadı');
        if (!fs.entries.get('/opt/security-tools')?.dir) return guard('Önce araç dizinini oluştur.');
        if (fs.entries.has(dir)) return fail('fatal: destination path already exists');
        fs.fixture(bin,marker,0o755);
        return 'Simülasyon · Docker Bench v1.6.1';
      }
      if (!run || fs.cwd() !== dir || files.get(bin) !== marker || !((fs.entries.get(bin)?.mode ?? 0) & 0o111))
        return guard('Örnek sürümü, dizini ve çalıştırma iznini kontrol et.');
      if (!running.has('docker') || !packages.has('docker-ce-cli')) return fail('Cannot connect to the Docker daemon');
      const checks = run[1] ? ['check_2','check_5'] : ['all'];
      const text = ['Docker Bench · Simülasyon · ' + checks.join(', '),'[PASS] Docker daemon available',
        '[WARN] Review container resource limits','Score: 0'].join('\n');
      return fs.report(run[2],text + '\n') ?? fs.report(run[2] + '.json',JSON.stringify({checks,score:0}) + '\n') ??
        (run[3] ? '' : text);
    };
  };
}
