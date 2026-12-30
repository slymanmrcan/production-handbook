import { fail, guard, noMatch, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Files = ReturnType<typeof linuxFiles>;
type Action = () => string | Output;

export function appArmorSession(files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  const profile = '/etc/apparmor.d/opt.portal.bin.portal';
  const local = '/etc/apparmor.d/local/opt.portal.bin.portal';
  const source = '/opt/portal/bin/portal {\n  #include <local/opt.portal.bin.portal>\n}\n';
  const nginx = '/etc/apparmor.d/usr.sbin.nginx';
  const sample = '# Simülasyon · /usr/sbin/nginx\n';
  fs.fixture(profile, source);
  fs.fixture(nginx, sample);
  const denial = 'Jan 12 09:12:00 web-01 kernel: audit: apparmor="DENIED" operation="open" profile="/opt/portal/bin/portal" name="/srv/theme/main.css" requested_mask="r" denied_mask="r"';
  let checked: string | undefined, allowed = false, complain = false;
  function status() {
    const profiles = ['/opt/portal/bin/portal', 'docker-default'];
    if (!complain) profiles.push('/usr/sbin/nginx');
    return ['apparmor module is loaded.', '3 profiles are loaded.',
      profiles.length + ' profiles are in enforce mode.', ...profiles.map(p => '   ' + p),
      complain ? '1 profiles are in complain mode.\n   /usr/sbin/nginx' : '0 profiles are in complain mode.'].join('\n');
  }

  return function action(raw: string, cmd: string): Action | undefined {
    if (cmd === 'aa-enabled && echo "OK: AppArmor enabled"') return () =>
      packages.has('apparmor') ? 'Yes\nOK: AppArmor enabled' : fail('aa-enabled: command not found');
    if (cmd === 'ausearch -m AVC -ts recent 2>/dev/null || true') return () =>
      packages.has('auditd') && fs.actor(raw) === 'root' ? 'type=AVC msg=audit(1768209120.000:283): ' + denial.split('audit: ')[1] : '';
    if (cmd === 'curl -I https://portal.example.com/theme/main.css') return () => {
      if (!running.has('nginx')) return fail('curl: (7) Failed to connect to portal.example.com port 443');
      if (!running.has('app')) return 'HTTP/2 502';
      return allowed ? 'HTTP/2 200\ncontent-type: text/css' : 'HTTP/2 403';
    };
    if (cmd === 'journalctl -k --since "1 hour ago" | grep -i \'apparmor="DENIED"\'' ||
        cmd === "journalctl -k -g 'main.css' -n 1 --no-pager") return () =>
      fs.actor(raw) === 'root' || fs.member(fs.actor(raw),'adm') ? denial : fail('Permission denied');
    if (cmd === 'aa-enforce ' + nginx || cmd === 'aa-complain ' + nginx || cmd === 'aa-logprof') return () => {
      if (!packages.has('apparmor-utils')) return fail(cmd.split(' ')[0] + ': command not found');
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      if (!packages.has('apparmor') || !running.has('apparmor')) return guard('Önce AppArmor servisini kontrol et.');
      if (cmd === 'aa-logprof') return allowed ? 'Simülasyon · Yeni öneri yok.' :
        'Simülasyon · /opt/portal/bin/portal için öneri: /srv/theme/main.css r,\nProfil değiştirilmedi. Yerel kuralı incele ve doğrula.';
      if (files.get(nginx) !== sample) return guard('Örnek Nginx profili eksik veya değiştirilmiş.');
      complain = cmd.startsWith('aa-complain');
      return 'Setting /usr/sbin/nginx to ' + (complain ? 'complain' : 'enforce') + ' mode.';
    };
    const parser = cmd === 'apparmor_parser -Q ' + profile || cmd === 'apparmor_parser -r ' + profile;
    if (!parser && !['aa-status','aa-status | head -n 15',"aa-status | grep -w 'docker-default'",'aa-status | grep portal'].includes(cmd)) return;
    return () => {
      if (!packages.has('apparmor')) return fail(cmd.split(' ')[0] + ': command not found');
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      if (!parser) {
        if (cmd.includes('grep')) return status().split('\n').find(row => row.includes(cmd.includes('portal') ? 'portal' : 'docker-default')) ?? noMatch;
        return status();
      }
      const rule = files.get(local);
      if (files.get(profile) !== source || rule === undefined) return guard('Örnekteki ana profil ve yerel ek gerekli.');
      if (rule.trim() && rule.trim() !== '/srv/theme/main.css r,') return guard('Yalnızca /srv/theme/main.css için okuma kuralı destekleniyor.');
      if (cmd.includes(' -Q ')) checked = rule;
      else {
        if (rule !== checked) return guard('Önce güncel profili apparmor_parser -Q ile denetle.');
        allowed = !!rule.trim();
      }
      return '';
    };
  };
}

type Watch = { path: string; key: string; rule: string };
type Event = { path: string; key: string; id: number; text: string };

export function auditSession(files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  const rulesFile = '/etc/audit/audit.rules';
  let watches: Watch[] = [];
  const events: Event[] = [];
  let next = 284;

  function changed(path: string, actor: string, tool: string) {
    if (!running.has('auditd')) return;
    for (const watch of watches) {
      if (watch.rule.includes(' -p x ')) continue;
      if (path !== watch.path && !(watch.path.endsWith('/') && path.startsWith(watch.path))) continue;
      const id = next++;
      const stamp = 'msg=audit(01/12/2026 09:14:08.000:' + id + ')';
      const text = 'type=SYSCALL ' + stamp + ' success=yes auid=ops uid=' + actor + ' exe=/usr/bin/' + tool + ' key=' + watch.key +
        '\ntype=PATH ' + stamp + ' name=' + path;
      events.push({ path, key: watch.key, id, text });
      if (events.length > 100) events.shift();
    }
  }

  function load(check: boolean) {
    const paths = [...files.keys()].filter(p => /^\/etc\/audit\/rules\.d\/[^/]+\.rules$/.test(p)).sort();
    const lines = paths.flatMap(p => files.get(p)!.split('\n')).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    const controls = ['-D','-b 8192','-f 1'];
    const rules = lines.filter(line => !controls.includes(line));
    const body = [...controls.filter(line => lines.includes(line)),...rules].join('\n');
    const same = body === (files.get(rulesFile) ?? '');
    if (check) return same ? '/sbin/augenrules: No change' : fail('/sbin/augenrules: Rules have changed and should be updated');
    const nextRules: Watch[] = [];
    for (const rule of new Set(rules)) {
      const match = rule.match(/^-w (\/[\w./-]+) -p (?:wa|rwxa|x) -k ([\w-]{1,31})$/);
      if (!match) return guard('Bu örnekte -w YOL -p İZİN -k ANAHTAR biçimini ve wa, rwxa veya x izinlerini kullan.');
      if (!fs.entries.has(match[1].replace(/\/$/, ''))) return fail('Error sending add rule data request (No such file or directory): ' + match[1]);
      nextRules.push({ path: match[1], key: match[2], rule });
    }
    const error = fs.write(rulesFile, 'root', body);
    if (error) return error;
    watches = nextRules;
    return same ? '/sbin/augenrules: No change' : '';
  }

  function action(raw: string, cmd: string): Action | undefined {
    const rules = cmd.match(/^auditctl -l(?: \| grep (?:-E '([\w|]+)'|(\w+)))?$/);
    const search = cmd.match(/^ausearch (?:-k ([\w-]+)|-a (\d+))(?: (?:--start|-ts) (?:today|recent))?(?: -f (\/[\w./-]+))? -i(?: \| (?:tail -n 15|grep -E 'type=\(SYSCALL\|PATH\)'))?$/);
    const report = cmd.match(/^aureport(?: -([kf]))? --summary$/);
    if (cmd === "grep -E '^(max_log_file|num_logs|max_log_file_action)' /etc/audit/auditd.conf") return () => {
      const text = fs.fileAction(raw,'cat /etc/audit/auditd.conf')!();
      if (typeof text !== 'string') return text;
      return text.split('\n').filter(line => /^(max_log_file|num_logs)/.test(line)).join('\n') || noMatch;
    };
    if (!rules && !search && !report && !['augenrules --load','augenrules --check','aureport -au --failed'].includes(cmd)) return;
    return () => {
      if (!packages.has('auditd')) return fail(cmd.split(' ')[0] + ': command not found');
      if (fs.actor(raw) !== 'root') return fail('You must be root to run this program.');
      if (cmd === 'aureport -au --failed') return 'Failed Authentication Report\n<no events of interest were found>';
      if (rules) {
        const terms = (rules[1] ?? rules[2])?.split('|');
        const rows = watches.map(w => w.rule).filter(l => !terms || terms.some(t => l.includes(t)));
        return rows.join('\n') || (terms ? noMatch : 'No rules');
      }
      if (search) {
        const rows = events.filter(e => (search[1] ? e.key === search[1] : e.id === Number(search[2])) && (!search[3] || search[3] === e.path));
        const output = rows.map(e => e.text).join('\n');
        if (!output) return fail('<no matches>');
        return cmd.endsWith('tail -n 15') ? output.split('\n').slice(-15).join('\n') : output;
      }
      if (report) {
        if (!report[1]) return 'Summary Report\nNumber of events: ' + events.length;
        const counts = new Map<string,number>();
        for (const event of events) {
          const field = report[1] === 'k' ? event.key : event.path;
          counts.set(field, (counts.get(field) ?? 0) + 1);
        }
        return (report[1] === 'k' ? 'Key' : 'File') + ' Summary Report\n' +
          ([...counts].map(([name,total]) => total + '  ' + name).join('\n') || '<no events of interest were found>');
      }
      return load(cmd.endsWith('--check'));
    };
  }
  return { action, changed };
}

// No TOTP material is generated or checked. Only the pilot host's policy is modeled.
export function twoFactorSession(files: Map<string,string>, fs: Files, packages: Set<string>) {
  const main = '/etc/ssh/sshd_config', dir = main + '.d/';
  const pam = '/etc/pam.d/sshd', token = '/home/ops/.google_authenticator';
  const auth = 'auth required pam_google_authenticator.so';
  const initial = '@include common-auth\n@include common-account\n@include common-session\n';
  const base = 'Include /etc/ssh/sshd_config.d/*.conf\nPort 22\nPermitRootLogin no\nPasswordAuthentication no\nUsePAM yes\nKbdInteractiveAuthentication no\nAuthenticationMethods publickey\n';
  files.set(main, base);
  fs.fixture(pam, initial);
  const marker = '# Simülasyon kaydı. Gizli veri içermez.\n';
  fs.fixture(token, marker, 0o600, 'ops');
  let tested = '', active = 'publickey';
  const paths = () => [...files.keys()].filter(p => p.startsWith(dir) && p.endsWith('.conf')).sort();
  const snapshot = () => JSON.stringify([files.get(main), files.get(pam), paths().map(p => [p,files.get(p)])]);

  function settings() {
    if (files.get(main) !== base) return;
    const options = new Map<string,string>();
    for (const path of paths()) {
      for (const line of files.get(path)!.split('\n').map(l => l.split('#')[0].trim().toLowerCase()).filter(Boolean)) {
        const entry = line.match(/^(usepam|kbdinteractiveauthentication|passwordauthentication|pubkeyauthentication|authenticationmethods)\s+(\S+)$/);
        if (!entry || !(entry[1] === 'authenticationmethods' ?
          /^publickey(?:,keyboard-interactive(?::pam)?)?$/.test(entry[2]) : /^(yes|no)$/.test(entry[2]))) return;
        if (!options.has(entry[1])) options.set(entry[1],entry[2]);
      }
    }
    const methods = options.get('authenticationmethods') ?? 'publickey';
    const keyboard = options.get('kbdinteractiveauthentication') ?? 'no';
    if (options.get('pubkeyauthentication') === 'no' || (methods.includes(',') && keyboard !== 'yes')) return;
    return { methods, keyboard, pam: options.get('usepam') ?? 'yes', password: options.get('passwordauthentication') ?? 'no' };
  }

  function action(raw: string, cmd: string): Action | undefined {
    if (cmd === 'google-authenticator') return () => {
      if (!packages.has('libpam-google-authenticator')) return fail('google-authenticator: command not found');
      if (fs.actor(raw) !== 'ops') return guard('Kaydı ops olarak sudo kullanmadan oluştur.');
      const entry = fs.entries.get(token);
      if (entry && (entry.owner !== 'ops' || entry.mode !== 0o600 || files.get(token) !== marker))
        return guard('Değiştirilmiş kayıt üzerine yazılmadı. Dosya sahibini ve 600 iznini kontrol et.');
      fs.fixture(token,marker,0o600,'ops');
      return 'Simülasyon · ops için TOTP kaydı hazır. Gerçek anahtar veya doğrulama kodu üretilmedi.';
    };
    if (cmd === 'grep pam_google_authenticator.so /etc/pam.d/sshd') return () =>
      files.get(pam)?.split('\n').filter(l => l.includes('pam_google_authenticator.so')).join('\n') || noMatch;
    if (cmd === 'ssh -o BatchMode=yes ops@web-01 whoami' || cmd === 'ssh ops@web-01 whoami') return () => {
      if (!fs.keyAllowed('ops')) return fail('ops@web-01: Permission denied (publickey).');
      if (active !== 'publickey') return cmd.includes('BatchMode=yes') ?
        fail('ops@web-01: Permission denied (keyboard-interactive).') :
        guard('İkinci faktör gerekli. Bu alıştırmada gerçek kod girmeyin.');
      return 'ops';
    };
    if (cmd !== 'sshd -t' && cmd !== "sshd -T | grep '^authenticationmethods '" &&
        cmd !== "sshd -T -C user=ops,host=bastion.internal,addr=10.0.0.2 | grep -E '^(usepam|kbdinteractiveauthentication|passwordauthentication|authenticationmethods) '") return;
    return () => {
      if (fs.actor(raw) !== 'root') return fail('sshd: no hostkeys available -- exiting.');
      const data = settings();
      if (!data) return guard('SSH ayarı geçersiz veya bu örnekte desteklenmiyor. Ana dosyayı ve ek dosyaları kontrol et.');
      if (cmd === 'sshd -t') { tested = snapshot(); return ''; }
      const methods = 'authenticationmethods ' + data.methods;
      return cmd.includes(' -C ') ? 'usepam ' + data.pam + '\nkbdinteractiveauthentication ' + data.keyboard +
        '\npasswordauthentication ' + data.password + '\n' + methods : methods;
    };
  }

  function apply() {
    if (snapshot() !== tested) return guard('Son değişiklikten sonra sudo sshd -t çalıştır.');
    const data = settings()!;
    if (data.password !== 'no' || data.pam !== 'yes') return guard('PasswordAuthentication no ve UsePAM yes ayarlarını koru.');
    if (data.methods !== 'publickey') {
      const entry = fs.entries.get(token);
      if (!packages.has('libpam-google-authenticator') || files.get(pam)?.trim() !== initial.replace('@include common-auth', auth).trim())
        return guard('PAM paketini ve SSH için zorunlu ikinci faktör satırını kontrol et. Hesap ve oturum ayarlarını koru.');
      if (!entry || entry.owner !== 'ops' || entry.mode !== 0o600 || files.get(token) !== marker)
        return guard('Sanal kayıt dosyasının sahibi ops ve izni 600 olmalı.');
    } else if (files.get(pam)?.trim() !== initial.trim() || data.keyboard !== 'no') {
      return guard('İkinci faktör ayarları eksik. Geri dönüş için iki dosyayı birlikte eski haline getir.');
    }
    active = data.methods;
  }
  return { action, apply };
}
