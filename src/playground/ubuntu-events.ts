import { fail, guard, noMatch, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Files = ReturnType<typeof linuxFiles>;
type Action = () => string | Output;

export function cowrieSession(files: Map<string,string>, fs: Files, packages: Set<string>, variables: Map<string,string>) {
  const dir = '/mnt/block/cowrie/var';
  const log = dir + '/log/cowrie/cowrie.json';
  const events = ['cowrie.login.failed','cowrie.login.success','cowrie.session.closed'].map((eventid,i) => ({
    timestamp:'2026-01-12T09:14:0' + i + 'Z',eventid,src_ip:'192.0.2.41',username:'demo',session:'lab-017',
  }));
  const source = events.map(row => JSON.stringify(row)).join('\n') + '\n';
  fs.fixture(log,source,0o640,'cowrie');
  fs.entries.get(log)!.group = 'adm';
  const report = '/home/ops/.local/state/cowrie';
  fs.fixture(report + '/report.html','<table>' + events.map(e =>
    '<tr><td>' + e.timestamp + '</td><td>' + e.eventid + '</td><td>' + e.src_ip + '</td></tr>').join('') + '</table>\n',0o600,'ops');
  for (const path of ['/home/ops/.local','/home/ops/.local/state',report])
    Object.assign(fs.entries.get(path)!,{owner:'ops',group:'ops',mode:0o700});
  const login = `tail -n 100 "$log_file" | jq -c 'select(.eventid == "cowrie.login.success" or .eventid == "cowrie.login.failed") | {timestamp, eventid, src_ip, username, session}'`;
  const count = `jq -r '.eventid // empty' "$log_file" | sort | uniq -c | sort -rn`;
  const session = `jq -c --arg session 'lab-017' 'select(.session == $session) | {timestamp, eventid, src_ip}' "$log_file"`;
  return (raw: string,cmd: string): Action | undefined => {
    if (raw === 'log_file=' + log) return () => { variables.set('log_file',log); return ''; };
    if (cmd === 'du -sh ' + dir) return () => files.has(log) ? '16K\t' + dir : fail('Log dosyası bulunamadı.');
    if (cmd === 'ufw status verbose' || cmd === 'ufw status numbered') return () => fs.actor(raw) === 'root' ?
      'Status: active\nDefault: deny (incoming), deny (outgoing)\n22/tcp  ALLOW IN  203.0.113.10' : fail('Permission denied');
    if (![login,count,session].includes(cmd)) return;
    return () => {
      if (!packages.has('jq')) return fail('jq: command not found');
      if (variables.get('log_file') !== log) return guard('Önce log_file değişkenini tanımla.');
      const value = fs.fileAction(raw,'cat ' + log)!();
      if (typeof value !== 'string') return value;
      if (value !== source.trimEnd()) return guard('Bu örnekte yalnız hazır ve ayıklanmış olaylar okunur.');
      if (cmd === count) return events.map(e => '      1 ' + e.eventid).sort().reverse().join('\n');
      if (cmd === login) return events.filter(e => e.eventid.startsWith('cowrie.login.')).map(e => JSON.stringify(e)).join('\n');
      return events.filter(e => e.session === 'lab-017').map(({timestamp,eventid,src_ip}) => JSON.stringify({timestamp,eventid,src_ip})).join('\n');
    };
  };
}

export function wazuhSession(files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  const config = '/var/ossec/etc/ossec.conf';
  const ca = '/var/ossec/etc/certs/root-ca.pem';
  const state = '/var/ossec/var/run/wazuh-agentd.state';
  const log = '/var/ossec/logs/ossec.log';
  const dir = '/srv/fim-demo';
  const exportPath = '/home/ops/events.ndjson';
  const watch = '<directories realtime="yes" report_changes="no">/srv/fim-demo</directories>';
  const initial = `<ossec_config>
  <agent>
    <manager><endpoint>manager.ops.internal:1517/wazuh-manager/</endpoint></manager>
    <ssl><verification_mode>full</verification_mode></ssl>
  </agent>
  <localfile>
    <location>/var/log/orders/audit.json</location>
    <log_format>json</log_format>
    <label key="lab_source">orders</label>
  </localfile>
  <syscheck>
  </syscheck>
</ossec_config>
`;
  const normalize = (s: string) => s.trim().replace(/>\s+</g,'><');
  const cert = 'SIMULATED ROOT CA\n';
  const events = [
    {agent_id:'017',utc:'12:00:01',kind:'session',event_id:'demo-1',path:''},
    {agent_id:'018',utc:'12:01:03',kind:'session',event_id:'demo-2',path:''},
    {agent_id:'017',utc:'12:10:00',kind:'session',event_id:'demo-3',path:''},
  ];
  const exportData = () => events.map(row => JSON.stringify({...row,path:row.path || undefined})).join('\n') + '\n';
  const query = `jq -r 'select(.agent_id == "017") | select(.utc >= "12:00:00" and .utc < "12:10:00") | [.utc, .kind, .event_id, (.path // "-")] | @tsv' events.ndjson | sort`;
  let checked = initial, active = initial, sequence = 0, messages = 0;
  const status = () => "status='connected'\nmsg_count='" + messages + "'\n";
  files.set(config,initial);
  fs.entries.get(config)!.mode = 0o600;
  fs.fixture(ca,cert,0o600);
  fs.fixture('/var/log/orders/audit.json','{"event_id":"orders-01"}\n',0o640);
  fs.fixture(state,status(),0o600);
  fs.fixture(log,'',0o600);
  fs.fixture(exportPath,exportData(),0o600,'ops');
  const watching = (s: string) => s.includes(watch);
  function validate() {
    const content = files.get(config) ?? '';
    if (files.get(ca) !== cert) return guard('Örnek CA dosyası yok veya değişmiş.');
    if (![initial,initial.replace('</syscheck>',watch + '</syscheck>')].some(s => normalize(s) === normalize(content)))
      return guard('Hazır agent ve localfile ayarlarını koru. syscheck içinde yalnız örnekteki dizin satırını kullan.');
    if (watching(content) && !fs.entries.get(dir)?.dir) return guard('Önce /srv/fim-demo dizinini oluştur.');
  }
  function apply() {
    if (checked !== files.get(config)) return guard('Son değişikliği wazuh-syscheckd -t ile denetle.');
    const error = validate();
    if (error) return error;
    active = checked;
    files.set(log,watching(active) ? '6016: Monitoring directory /srv/fim-demo\n6012: Real-time monitoring started\n' : '');
    files.set(state,status());
  }
  function action(raw: string,cmd: string): Action | undefined {
    if (cmd === 'getent hosts manager.ops.internal') return () => '10.0.0.8  manager.ops.internal';
    if (cmd === 'date -u') return () => 'Mon Jan 12 12:04:00 UTC 2026';
    if (cmd === query) return () => {
      if (!packages.has('jq')) return fail('jq: command not found');
      const data = fs.fileAction(raw,'cat events.ndjson')!();
      if (typeof data !== 'string') return data;
      if (data !== exportData().trimEnd()) return guard('Yalnız örnek dışa aktarım desteklenir.');
      return events.filter(e => e.agent_id === '017' && e.utc >= '12:00:00' && e.utc < '12:10:00')
        .map(e => [e.utc,e.kind,e.event_id,e.path || '-'].join('\t')).sort().join('\n');
    };
    if (cmd === 'test -s ' + ca + ' && echo OK') return () => {
      const result = fs.fileAction(raw,'test -s ' + ca)!();
      return typeof result === 'string' ? 'OK' : result;
    };
    const test = cmd.match(/^\/var\/ossec\/bin\/wazuh-(agentd|logcollector|syscheckd) -t$/);
    if (!test && !['/var/ossec/bin/wazuh-agentd -V',"grep '^status=' " + state,"grep -E '^(status|msg_count)=' " + state,
      "grep -E '6016|6012' " + log + ' | tail -n 10','mktemp /srv/fim-demo/probe.XXXXXX'].includes(cmd)) return;
    return () => {
      if (fs.actor(raw) !== 'root') return fail('Permission denied');
      if (cmd.endsWith(' -V')) return 'Wazuh agent 5.x · Simülasyon';
      if (test) {
        const error = validate();
        if (error) return error;
        const content = files.get(config)!;
        if (test[1] === 'syscheckd' || watching(content) === watching(active)) checked = content;
        return '';
      }
      if (cmd.endsWith('tail -n 10')) return files.get(log)?.split('\n').filter(s => /6016|6012/.test(s)).slice(-10).join('\n') || noMatch;
      if (cmd.endsWith(state)) {
        if (!running.has('wazuh-agent')) return fail('Ajan durdu. Güncel bağlantı bilgisi yok.');
        return files.get(state)?.split('\n').filter(s => s.startsWith('status=') || (cmd.includes('msg_count') && s.startsWith('msg_count='))).join('\n') || noMatch;
      }
      let path: string;
      do { path = dir + '/probe.' + String(++sequence).padStart(6,'0'); } while (fs.entries.has(path));
      const error = fs.report(path,'');
      if (error) return error;
      if (watching(active) && running.has('wazuh-agent')) {
        messages++;
        files.set(state,status());
        events.push({agent_id:'017',utc:'12:04:00',kind:'added',event_id:'fim-' + sequence,path});
        files.set(exportPath,exportData());
      }
      return path;
    };
  }
  return {action,apply};
}
