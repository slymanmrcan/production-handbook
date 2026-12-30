import { fail, guard, noMatch, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Action = () => string | Output;
const database = '/var/lib/aide/aide.db';
const scap = '/usr/share/xml/scap/ssg/content/ssg-ubuntu2404-ds.xml';
const profile = 'xccdf_org.ssgproject.content_profile_cis_level1_server';
const log = '/var/log/lynis.log';
const rkhunter = '/var/log/rkhunter.log';
export const scapPackages = ['openscap-scanner','libopenscap8','scap-security-guide'];

// The training machine stores only opaque baseline IDs in its virtual database files.
export function auditTools(guide: string, files: Map<string,string>, fs: ReturnType<typeof linuxFiles>,
  packages: Set<string>) {
  const baselines = new Map<string,Map<string,string>>();
  const snapshot = (paths: string[]) => new Map(paths.filter(p => files.has(p)).map(p => {
    const e = fs.entries.get(p)!;
    return [p,JSON.stringify([e.mode,e.owner,e.group,files.get(p)])];
  }));
  function installed(name: string) {
    if (name === 'aide') {
      fs.fixture('/var/lib/aide/.keep','',0o600);
      fs.fixture('/etc/cron.daily/aide','# Simulated daily check\n',0o755);
    }
    if (name === 'scap-security-guide') fs.fixture(scap,'SIMULATED DATASTREAM ' + profile + '\n');
    if (name === 'rkhunter') fs.fixture('/etc/default/rkhunter','APT_AUTOGEN=false\n');
    if (name === 'clamav-freshclam') fs.fixture('/var/lib/clamav/daily.cvd','SIMULATED SIGNATURES\n');
  }
  function aide(op: string) {
    const current = snapshot(['/etc/hosts','/etc/ssh/sshd_config','/etc/ssh/sshd_config.d/50-policy.conf']);
    const before = baselines.get(files.get(database) ?? '');
    if (op !== 'init' && !before) return fail('AIDE: geçerli bir aide.db bulunamadı.');
    const changes = [], lines = [];
    let code = 0;
    if (before) {
      for (const path of new Set([...current.keys(),...before.keys()])) {
        if (current.get(path) === before.get(path)) continue;
        const bit = !before.has(path) ? 1 : !current.has(path) ? 2 : 4;
        code |= bit;
        changes.push((bit === 1 ? 'Added' : bit === 2 ? 'Removed' : 'Changed') + ': ' + path);
      }
      lines.push(...(changes.length ? changes : ['AIDE found NO differences between database and filesystem.']));
    }
    if (op !== 'check') {
      const id = 'AIDE lab baseline ' + (baselines.size + 1) + '\n';
      const error = fs.report(database + '.new',id);
      if (error) return error;
      baselines.set(id,current);
      lines.push('New AIDE database written to ' + database + '.new');
    }
    return code ? {...fail(lines.join('\n')),exitCode:code} : lines.join('\n');
  }
  function action(raw: string,cmd: string): Action | undefined {
    const root = fs.actor(raw) === 'root';
    const denied = () => fail('Permission denied');
    const missing = () => fail(cmd.split(' ')[0] + ': command not found');
    if (guide === 'security/fim' && ['aide --version','aide --init','aide --update','aide --check','/etc/cron.daily/aide'].includes(cmd)) return () => {
      if (!packages.has('aide')) return missing();
      if (cmd === 'aide --version') return 'AIDE 0.0+lab';
      if (!root) return denied();
      if (cmd.startsWith('/')) {
        const result = fs.fileAction(raw,'test -x ' + cmd)!();
        if (typeof result !== 'string') return result;
        return aide('check');
      }
      return aide(cmd.slice(7));
    };
    if (guide === 'security/malware') {
      if (cmd === 'clamscan --version' || cmd === 'clamscan --recursive --infected /home') return () => {
        if (!packages.has('clamav')) return missing();
        const loaded = files.get('/var/lib/clamav/daily.cvd') === 'SIMULATED SIGNATURES\n';
        if (cmd.endsWith('--version')) return 'ClamAV 0.0+lab' + (loaded ? '/lab/Mon Jan 12 09:00:00 2026' : '');
        if (!root || !loaded) return {...fail(loaded ? 'Permission denied' : 'ClamAV: database not loaded'),exitCode:2};
        const count = [...files.keys()].filter(p => p.startsWith('/home/')).length;
        return '----------- SCAN SUMMARY -----------\nScanned files: ' + count + '\nInfected files: 0\nSimülasyon · Hazır temiz örnek.';
      };
      if (cmd === 'less ' + rkhunter) return fs.fileAction(raw,'cat ' + rkhunter);
      if (['rkhunter --config-check','rkhunter --propupd','rkhunter --check --sk'].includes(cmd)) return () => {
        if (!packages.has('rkhunter')) return missing();
        if (!root) return denied();
        if (cmd.endsWith('--config-check')) return 'Configuration check complete';
        const current = snapshot(['/usr/bin/passwd','/opt/app/start.sh']);
        if (cmd.endsWith('--propupd')) {
          baselines.set('rkhunter',current);
          return 'File properties database updated';
        }
        const baseline = baselines.get('rkhunter');
        if (!baseline) return guard('Bu örnekte henüz güvenilir referans yok.');
        const changed = [...baseline.keys()].filter(path => current.get(path) !== baseline.get(path));
        const text = ['Checking file properties', ...changed.map(path => 'Warning: ' + path + ' changed'), 'Warnings: ' + changed.length].join('\n');
        return fs.report(rkhunter,text + '\n') ?? (changed.length ? fail(text) : text);
      };
    }
    if (['security/lynis','security/advanced-tools','security/resource-limits'].includes(guide)) {
      if (/^lynis audit system(?: -Q| --verbose| --log-file=\/tmp\/lynis.log)?$/.test(cmd)) return () => {
        if (!packages.has('lynis')) return missing();
        if (!root) return denied();
        const path = cmd.includes('--log-file=') ? '/tmp/lynis.log' : log;
        const scanner = packages.has('clamav') || packages.has('rkhunter');
        const text = ['Lynis · Simülasyon',...(cmd.endsWith('--verbose') ? ['Checking services and file permissions'] : []),
          ...(scanner ? [] : ['Suggestion: Malware scanner not found']),
          'Hardening index : ' + (scanner ? 76 : 74),'warnings=0','suggestions=' + (scanner ? 0 : 1)].join('\n');
        return fs.report(path,text + '\n') ?? text + '\nLog file: ' + path;
      };
      if (cmd === "grep -E 'Hardening index|warnings|suggestions' /var/log/lynis.log >/dev/null") return () => {
        const data = fs.fileAction(raw,'cat ' + log)!();
        return typeof data !== 'string' ? data : /Hardening index|warnings|suggestions/.test(data) ? '' : noMatch;
      };
    }
    if (guide === 'security/compliance') {
      if (cmd === "apt-cache search openscap | rg 'openscap-scanner|scap-security-guide|libopenscap8'")
        return () => packages.has('ripgrep') ? scapPackages.join('\n') : fail('rg: command not found');
      if (cmd === 'oscap info ' + scap || cmd === 'oscap xccdf eval --profile ' + profile +
        ' --results-arf /var/log/openscap/results.xml --report /var/log/openscap/report.html ' + scap) return () => {
        if (!packages.has('openscap-scanner')) return missing();
        if (!packages.has('scap-security-guide') || files.get(scap) !== 'SIMULATED DATASTREAM ' + profile + '\n')
          return fail('OpenSCAP: data stream not found');
        if (cmd.startsWith('oscap info')) return 'Document type: Source Data Stream\nProfile: ' + profile;
        if (!root) return denied();
        const xml = '<results><result id="lab-1">pass</result><result id="lab-2">fail</result></results>\n';
        return fs.report('/var/log/openscap/results.xml',xml) ??
          fs.report('/var/log/openscap/report.html','<h1>Simülasyon</h1><p>lab-1 pass, lab-2 fail</p>\n') ??
          {...fail('lab-1: pass\nlab-2: fail\nSimülasyon · Rapor oluşturuldu. Çıkış kodu 2.'),exitCode:2};
      };
      if (cmd === "grep -E 'pass|fail' /var/log/openscap/results.xml") return () => {
        const data = fs.fileAction(raw,'cat /var/log/openscap/results.xml')!();
        return typeof data !== 'string' ? data : data.split('\n').filter(s => /pass|fail/.test(s)).join('\n') || noMatch;
      };
    }
  }
  return {action,installed};
}
