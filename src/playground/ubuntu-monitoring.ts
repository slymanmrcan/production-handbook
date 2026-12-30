import { parseDocument } from 'yaml';
import { fail, guard, noMatch, type Output } from './labs/common.ts';
import { sameConfig } from './labs/workshop.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Action = () => string | Output;
type Files = ReturnType<typeof linuxFiles>;
export const bouncer = 'crowdsec-firewall-bouncer';
export const falcoUnit = 'falco-modern-bpf';

// Only compare the documented fixtures. Neither YAML nor CLI arguments are executed.
function matches(text: string | undefined, expected: unknown) {
  if (!text) return false;
  try {
    const doc = parseDocument(text);
    return !doc.errors.length && !doc.warnings.length && sameConfig(doc.toJS({maxAliasCount:0}),expected);
  } catch { return false; }
}

export function crowdsecSession(files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  const key = '/etc/apt/keyrings/crowdsec.gpg', source = '/etc/apt/sources.list.d/crowdsec.list';
  const repo = 'https://packagecloud.io/crowdsec/crowdsec';
  const line = 'deb [signed-by=' + key + '] ' + repo + '/any any main';
  const asc = 'SIMULATED CROWDSEC ASC\n', marker = 'SIMULATED CROWDSEC PUBLIC KEY\n';
  // The guide also supports starting directly at package installation.
  fs.fixture(key,marker);
  fs.fixture(source,line + '\n');
  let keydir = '', next = 1, reviewed = false, indexed = true;
  const signed = () => files.get(key) === marker && fs.entries.get(key)?.owner === 'root' &&
    fs.entries.get(key)?.mode === 0o644 && files.get(source)?.trim() === line;
  function updateIndex() {
    indexed = signed();
    if (!files.get(source)?.trim()) return '';
    return indexed ? '\nHit:4 ' + repo + '/any any InRelease' : fail('E: CrowdSec · signed-by, depo satırı veya anahtar izinleri geçersiz.');
  }
  const log = '/var/log/nginx/access.log';
  const config = '/etc/crowdsec/config.yaml';
  const defaults = 'crowdsec_service:\n  acquisition_path: /etc/crowdsec/acquis.yaml\n  acquisition_dir: /etc/crowdsec/acquis.d\n';
  const nginx = '/etc/crowdsec/acquis.d/nginx.yaml';
  const ssh = '/etc/crowdsec/acquis.d/ssh.yaml';
  const whitelist = '/etc/crowdsec/parsers/s02-enrich/my-whitelist.yaml';
  const sample = 'Jan 12 09:00:00 web-01 sshd[1173]: Accepted publickey for ops from 192.0.2.8 port 51231 ssh2';
  fs.fixture(log,'',0o640);
  fs.fixture(config,defaults,0o640);
  fs.fixture('/home/ops/ssh.log',sample + '\n',0o600,'ops');
  fs.fixture('/etc/crowdsec/acquis.yaml','');
  fs.fixture(whitelist,'');
  const collections = new Set<string>();
  const decisions = new Map([[918,{ip:'198.51.100.17',origin:'crowdsec'}],[919,{ip:'198.51.100.24',origin:'cscli'}]]);
  const snapshot = () => JSON.stringify([[...files].filter(([path]) => path.startsWith('/etc/crowdsec/')),[...collections]]);
  let checked = snapshot(), reading = false, parsing = false, read = 0, parsed = 0, journal = false;

  function check() {
    if (files.get(config) !== defaults)
      return guard('Bu terminal /etc/crowdsec/config.yaml için hazır kaynak ayarlarını bekliyor.');
    if (files.get(nginx)?.trim() && !matches(files.get(nginx),{filenames:[log],labels:{type:'nginx'}}))
      return guard('nginx.yaml içinde access.log yolunu ve nginx etiketini kontrol et.');
    if (files.get(ssh)?.trim() && !matches(files.get(ssh),{source:'journalctl',journalctl_filter:['_SYSTEMD_UNIT=ssh.service'],labels:{type:'syslog'}}))
      return guard('ssh.yaml için ssh.service filtresini ve syslog etiketini kontrol et.');
    if (files.get(whitelist)?.trim() && !matches(files.get(whitelist),{name:'my-custom-whitelist',description:'Guvenli IP listem',
      whitelist:{reason:'Ofis/Ev IP',ip:['192.168.1.5','203.0.113.55']}}))
      return guard('Bu terminal yalnızca rehberdeki örnek istisna dosyasını tanır.');
    if ([...files].some(([p,v]) => p.startsWith('/etc/crowdsec/') && ![config,nginx,ssh,whitelist].includes(p) && v.trim()))
      return guard('Bu örnekte yalnız nginx.yaml, ssh.yaml ve my-whitelist.yaml desteklenir.');
    checked = snapshot();
    return '';
  }
  function apply() {
    if (checked !== snapshot()) return guard('Önce sudo crowdsec -c /etc/crowdsec/config.yaml -t çalıştır.');
    reading = !!files.get(nginx)?.trim();
    parsing = collections.has('nginx');
    journal = !!files.get(ssh)?.trim();
    read = parsed = 0;
  }
  function nft(cmd: string) {
    if (!running.has(bouncer)) return fail('Error: No such file or directory (table ip crowdsec)');
    const parts = [], rules = [];
    for (const {origin,ip} of decisions.values()) {
      const set = 'crowdsec-blacklists-' + origin;
      const counter = '  counter ' + set + ' { packets 0 bytes 0 }';
      if (cmd.endsWith(' ' + set)) return 'table ip crowdsec {\n' + counter + '\n}';
      parts.push(counter,'  set ' + set + ' { type ipv4_addr; flags timeout; elements = { ' + ip + ' } }');
      rules.push('    ip saddr @' + set + ' counter name "' + set + '" drop');
    }
    const chain = ['  chain crowdsec-chain-input {','    type filter hook input priority -10; policy accept;',...rules,'  }'];
    return ['table ip crowdsec {',...(cmd.includes('list table') ? parts : []),...chain,'}'].join('\n');
  }
  function action(raw: string, cmd: string): Action | undefined {
    if (raw === 'keydir=$(mktemp -d)') return () => {
      let path;
      do { path = '/tmp/tmp.crowdsec' + next++; } while (fs.entries.has(path));
      const result = fs.fileAction(raw,'install -d -m 0700 ' + path)!();
      if (typeof result !== 'string') return result;
      keydir = path;
      reviewed = false;
      return '';
    };
    if (raw === 'echo "$keydir"') return () => keydir;
    const download = raw === 'curl -fsSL ' + repo + '/gpgkey -o "$keydir/crowdsec.asc"';
    const fingerprint = raw === 'gpg --show-keys --fingerprint "$keydir/crowdsec.asc"';
    const convert = raw === 'gpg --batch --yes --dearmor -o "$keydir/crowdsec.gpg" "$keydir/crowdsec.asc"';
    const copy = cmd === 'install -m 0644 "$keydir/crowdsec.gpg" ' + key;
    if (download || fingerprint || convert || copy) return () => {
      const dir = fs.entries.get(keydir);
      if (!dir?.dir || dir.owner !== fs.user() || dir.mode !== 0o700) return guard('Önce keydir=$(mktemp -d) ile özel dizin oluştur.');
      const input = keydir + '/crowdsec.asc', output = keydir + '/crowdsec.gpg';
      if (download) {
        reviewed = false;
        if (!packages.has('ca-certificates')) return fail('curl: certificate verification failed');
        return fs.write(input,fs.user(),asc) ?? '';
      }
      if (copy) {
        if (fs.actor(raw) !== 'root') return fail('install: Permission denied');
        if (!reviewed || files.get(output) !== marker) return guard('Önce örnek anahtarı incele ve dönüştür.');
        const result = fs.fileAction(raw,'install -m 0644 ' + output + ' ' + key)!();
        if (typeof result === 'string') indexed = false;
        return result;
      }
      if (!packages.has('gnupg')) return fail('gpg: command not found');
      if (fs.fileAction(raw,'cat ' + input)!() !== asc.trim()) return fail('gpg: no valid OpenPGP data found.');
      if (fingerprint) {
        reviewed = true;
        return 'Simülasyon · CrowdSec · Parmak izi yerine eğitim etiketi: CROWDSEC-LAB';
      }
      if (!reviewed) return guard('Önce anahtarın parmak izini incele.');
      return fs.write(output,fs.user(),marker) ?? '';
    };
    if (cmd === 'curl -I http://127.0.0.1/') return () => {
      if (!running.has('nginx')) return fail('curl: (7) Failed to connect to 127.0.0.1 port 80');
      const error = fs.write(log,'root','127.0.0.1 - - [12/Jan/2026:09:14:08 +0000] "HEAD / HTTP/1.1" 200 0 "-" "curl"\n',true);
      if (error) return error;
      if (running.has('crowdsec') && reading) { read++; if (parsing) parsed++; }
      return 'HTTP/1.1 200 OK\nServer: nginx';
    };
    const install = cmd.match(/^cscli collections install crowdsecurity\/(sshd|nginx)$/);
    const list = cmd.match(/^cscli (alerts|decisions) list(?: --ip (198\.51\.100\.(?:17|24)))?$/);
    const grep = cmd === "grep -Rn 'nginx' /etc/crowdsec/acquis.yaml /etc/crowdsec/acquis.d/";
    const firewall = ['nft list table ip crowdsec','nft list chain ip crowdsec crowdsec-chain-input',
      'nft list counter ip crowdsec crowdsec-blacklists-cscli'].includes(cmd);
    if (!install && !list && !grep && !firewall && !['crowdsec -c /etc/crowdsec/config.yaml -t','cscli collections list',
      'cscli parsers list','cscli explain --file ssh.log --type syslog','cscli metrics','cscli metrics show acquisition',
      'cscli bouncers list','cscli decisions delete --id 918'].includes(cmd)) return;
    return () => {
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      if (firewall) return nft(cmd);
      if (!packages.has('crowdsec')) return fail(cmd.split(' ')[0] + ': command not found');
      if (grep) return (files.get(nginx) ?? '').split('\n').flatMap((line,i) =>
        line.includes('nginx') ? [nginx + ':' + (i+1) + ':' + line] : []).join('\n') || noMatch;
      if (cmd.startsWith('crowdsec ')) return check();
      if (install) {
        const present = collections.has(install[1]);
        collections.add(install[1]);
        return 'crowdsecurity/' + install[1] + (present ? ' already installed' : ' installed');
      }
      if (cmd === 'cscli collections list' || cmd === 'cscli parsers list')
        return ['NAME  STATUS',...[...collections].map(name => 'crowdsecurity/' + name +
          (cmd.includes('parsers') ? '-logs' : '') + '  enabled')].join('\n');
      if (cmd.startsWith('cscli explain')) {
        const text = fs.fileAction(raw,'cat ssh.log')!();
        if (typeof text !== 'string') return text;
        if (text.trim() !== sample) return guard('Yalnız hazır ssh.log örneği desteklenir.');
        return 'line: ' + sample + '\n' + (collections.has('sshd') ? '✔ crowdsecurity/sshd-logs' : 'unparsed');
      }
      if (!running.has('crowdsec')) return fail('crowdsec: connection refused');
      if (cmd.startsWith('cscli metrics')) return ['Acquisition Metrics','Source  Lines read  Lines parsed',
        ...(reading ? ['file:' + log + '  ' + read + '  ' + parsed] : []),
        ...(journal ? ['journalctl:_SYSTEMD_UNIT=ssh.service  0  0'] : [])].join('\n');
      if (cmd === 'cscli bouncers list') return ['Name  Last API pull',
        ...(packages.has(bouncer + '-nftables') ? [bouncer + (running.has(bouncer) ? '  just now' : '  offline')] : [])].join('\n');
      if (list?.[1] === 'alerts') return 'ID   Source   Scenario' + (list[2] === '198.51.100.24' ? '' : '\n781  198.51.100.17  crowdsecurity/ssh-bf');
      if (list) return ['ID   Source   Scope:Value   Action',...[...decisions].filter(([,d]) => !list[2] || d.ip === list[2])
        .map(([id,d]) => id + '  ' + d.origin + '  Ip:' + d.ip + '  ban')].join('\n');
      if (cmd === 'cscli decisions delete --id 918')
        return decisions.delete(918) ? '1 decision deleted' : fail('No decision with ID 918');
      return fail('cscli: unsupported command');
    };
  }
  return {action,apply,updateIndex,available:() => indexed && signed()};
}

export function falcoSession(files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>, events: string[]) {
  const local = '/etc/falco/config.d/local.yaml';
  const base = '/etc/falco/falco.yaml';
  const rules = '/etc/falco/falco_rules.yaml';
  const custom = '/etc/falco/falco_rules.local.yaml';
  const rule = 'Handbook Package Manager in Container';
  const repo = '/etc/apt/sources.list.d/falcosecurity.list';
  const key = 'signed-by=/usr/share/keyrings/falco-archive-keyring.gpg';
  const validate = 'falco --validate ' + rules + ' --validate ' + custom;
  const dry = 'falco -c ' + base + ' --dry-run';
  const journal = "journalctl -u falco-modern-bpf --since '2 minutes ago' -o cat --no-pager";
  const filter = ` | jq -Rr 'fromjson? | select(.rule == "${rule}") | [.time, .priority, .output_fields["container.name"], .output_fields["proc.name"]] | @tsv'`;
  const config = 'rules_files:\n  - ' + rules + '\n  - ' + custom + '\n  - /etc/falco/rules.d\n' +
    'config_files: [/etc/falco/config.d]\nwatch_config_files: false\nengine: {kind: modern_ebpf}\nstdout_output: {enabled: true}\n';
  const builtin = '# Simülasyon · paket kuralları ve makroları hazır.\n';
  const example = `- rule: ${rule}
  desc: Detect package managers in containers
  condition: spawned_process and container and proc.name in (apt, apt-get, dpkg, apk, yum, dnf, pip, pip3)
  output: Package manager (container=%container.name process=%proc.name)
  priority: WARNING
`;
  fs.fixture(repo,'deb [' + key + '] https://download.falco.org/packages/deb stable main\n');
  fs.fixture(base,config);
  fs.fixture(rules,builtin);
  fs.fixture(custom,example);
  files.set(local,'json_output: false\npriority: warning\n');
  const snapshot = () => JSON.stringify([...files].filter(([path]) => path.startsWith('/etc/falco/')));
  let checked = snapshot(), candidate = false, json = false;
  function check(startup: boolean) {
    if (files.get(rules) !== builtin || !matches(files.get(custom),parseDocument(example).toJS()))
      return guard('Yalnız hazır paket kuralları ve örnek paket yöneticisi kuralı desteklenir.');
    if (!startup) return 'Ok';
    if (files.get(base) !== config || [...files.keys()].some(p => p.startsWith('/etc/falco/') && ![base,local,rules,custom].includes(p)))
      return guard('Bu örnekte yalnız config.d/local.yaml ayarlarını değiştir.');
    const content = files.get(local);
    for (const json_output of [true,false]) {
      const options = {json_output,priority:'warning'};
      if (matches(content,options) || matches(content,{...options,json_include_output_property:true,log_stderr:true,log_syslog:true})) {
        candidate = json_output;
        checked = snapshot();
        return 'Configuration OK';
      }
    }
    return guard('local.yaml için json_output boolean olmalı. Rehberdeki priority: warning değerini koru.');
  }
  function apply() {
    if (checked !== snapshot()) return guard('Önce sudo ' + dry + ' çalıştır.');
    json = candidate;
  }
  function event() {
    if (!running.has(falcoUnit)) return;
    const time = new Date().toISOString();
    events.push(json ? JSON.stringify({time,rule,priority:'Warning',output_fields:{'container.name':'web-maint-1','proc.name':'dpkg'}}) :
      time + ' Warning ' + rule + ' (container=web-maint-1 process=dpkg)');
  }
  function action(raw: string, cmd: string): Action | undefined {
    if (cmd === "grep -q '" + key + "' " + repo + ' && echo "OK: signed-by"') return () => {
      const data = fs.fileAction(raw,'cat ' + repo)!();
      if (typeof data !== 'string') return data;
      return data.includes(key) ? 'OK: signed-by' : noMatch;
    };
    if (cmd === "grep -E '^(json_output|priority):' " + local) return () => {
      const data = fs.fileAction(raw,'cat ' + local)!();
      if (typeof data !== 'string') return data;
      return data.split('\n').filter(line => /^(json_output|priority):/.test(line)).join('\n') || noMatch;
    };
    if (cmd === journal || cmd === journal + filter) return () => {
      if (fs.actor(raw) !== 'root' && !fs.member(fs.actor(raw),'adm')) return fail('Permission denied');
      if (cmd !== journal && !packages.has('jq')) return fail('jq: command not found');
      const since = Date.now() - 120000;
      const rows = [];
      for (const line of events) {
        if (line.startsWith('{')) {
          const item = JSON.parse(line);
          if (Date.parse(item.time) < since || item.rule !== rule) continue;
          rows.push(cmd === journal ? line : [item.time,item.priority,item.output_fields['container.name'],item.output_fields['proc.name']].join('\t'));
        } else if (cmd === journal && Date.parse(line.split(' ')[0]) >= since) rows.push(line);
      }
      return rows.join('\n');
    };
    if ([validate,dry,'falco --version'].includes(cmd)) return () => {
      if (!packages.has('falco')) return fail('falco: command not found');
      if (cmd === 'falco --version') return 'Falco version: 0.0.0+lab';
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      return check(cmd === dry);
    };
  }
  return {action,apply,event};
}
