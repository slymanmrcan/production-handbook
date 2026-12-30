import { parseDocument } from 'yaml';
import { fail, guard, type Output } from './labs/common.ts';
import { sameConfig } from './labs/workshop.ts';
import { workshops } from './workshops.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Files = ReturnType<typeof linuxFiles>;
type Action = () => string | Output;
const refused = (port: number) => fail('curl: (7) Failed to connect to 127.0.0.1 port ' + port + ': Connection refused',7);
const missingJq = () => fail('jq: command not found',127);
const rows = (text = '') => text.split('\n').map(line => line.trim()).filter(Boolean).join('\n');

export function observabilitySession(guide: string, files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  const agent = guide === 'how-to/netdata', exporter = guide === 'how-to/monitoring';
  const stack = guide === 'how-to/monitoring-stack', logging = guide === 'how-to/centralized-logging';
  const rotate = guide === 'how-to/logrotate';
  if (!agent && !exporter && !stack && !logging && !rotate) return;
  const task = workshops[guide];
  const node = 'prometheus-node-exporter';
  const args = '/etc/default/' + node;
  const bind = 'ARGS="--web.listen-address=127.0.0.1:9100"';
  const netdata = '/etc/netdata/netdata.conf';
  const web = '[web]\n    bind to = 127.0.0.1:19999\n\n[ml]\n    enabled = ';
  const prom = '/home/ops/prometheus/prometheus.yml';
  const pending: string[] = [], journal: string[] = [], delivered: string[] = [];
  let ml = false, alarm = false, checked = '', target = false, exporterUp = true;
  let health = 'unknown';
  let forwarding = false;
  const rule = '/etc/logrotate.d/app', log = '/var/log/app/app.log';
  const policy = `/var/log/app/app.log {
    daily
    rotate 14
    compress
    delaycompress
    create 0640 app adm
    postrotate
        systemctl reload app.service
    endscript
}
`;
  let reloadChecked = false, rotated = false;
  if (rotate) {
    packages.add('logrotate');
    files.set(rule,policy.replace('14','2'));
    fs.fixture(log,'before rotation\n',0o640,'app');
    fs.entries.get(log)!.group = 'adm';
  }
  if (logging) running.add('alloy');

  function install(pkg: string) {
    // Provisioned loopback-only defaults in the training VM.
    if (exporter && pkg === node) fs.fixture(args,bind + '\n');
    if (agent && pkg === 'netdata') fs.fixture(netdata,web + 'no\n');
  }
  function loadHealth() {
    const config = rows(files.get(task.file));
    if (config && config !== rows(task.target)) return guard('Yalnız rehberdeki orders_io_wait kuralı desteklenir.');
    alarm = !!config;
  }
  function apply(unit: string, op: string) {
    if (agent && unit === 'netdata') {
      if (op === 'reload') return guard('netdata.conf için restart, alarm kuralı için reload-health kullan.');
      const config = rows(files.get(netdata));
      if (![rows(web + 'yes'),rows(web + 'no')].includes(config)) return guard('Örnekte bind to = 127.0.0.1:19999 ve enabled = yes veya no beklenir.');
      const error = loadHealth();
      if (error) return error;
      ml = config === rows(web + 'yes');
    }
    if (exporter && unit === node && (op === 'reload' || files.get(args)?.trim() !== bind))
      return guard('Loopback ayarını doğrula ve servisi yeniden başlat.');
    if (logging && unit === 'alloy') {
      const access = fs.fileAction('sudo -u alloy alloy validate','test -r ' + task.file)!();
      if (typeof access !== 'string') return access;
      if (!checked || checked !== files.get(task.file)) return guard('Önce Alloy servis hesabıyla son yapılandırmayı doğrula.');
      forwarding = rows(checked) === rows(task.target);
    }
  }

  function action(raw: string, cmd: string): Action | undefined {
    const root = () => fs.actor(raw) === 'root';
    if (exporter || agent) {
      const port = agent ? 19999 : 9100;
      const up = () => running.has(agent ? 'netdata' : node);
      if (cmd === "ss -H -lnt 'sport = :" + port + "'") return () =>
        up() ? 'LISTEN 0      4096   127.0.0.1:' + port + '  0.0.0.0:*' : '';
      if (exporter && cmd === "curl -fsS http://127.0.0.1:9100/metrics | grep '^node_memory_MemTotal_bytes '")
        return () => up() ? 'node_memory_MemTotal_bytes 8.267812864e+09' : fail(refused(port).text,1);
      if (agent && cmd === 'netdatacli reload-health') return () => {
        if (!packages.has('netdata')) return fail('netdatacli: command not found',127);
        if (!root() || !up()) return guard('Netdata çalışmalı. Kuralı sudo ile yükle.');
        return loadHealth() ?? 'Simülasyon · Etkin alarm kuralları güncellendi.';
      };
      if (agent && cmd === `curl -fsS 'http://127.0.0.1:19999/api/v1/alarms?all' | jq -er '.alarms["system.cpu.orders_io_wait"].status'`)
        return () => !packages.has('jq') ? missingJq() : !up() ? fail(refused(port).text,4) : alarm ? 'CRITICAL' : fail('null');
      if (agent && cmd === "curl -fsS 'http://127.0.0.1:19999/api/v1/data?chart=anomaly_detection.anomaly_rate&after=-300&points=1&group=average&format=json' | jq -e '.data[0][1] | numbers'")
        return () => !packages.has('jq') ? missingJq() : !up() ? fail(refused(port).text,4) :
          ml ? '8.5' : fail('Simülasyon · Sayısal anomali örneği yok (jq çıkış kodu 4).',4);
    }
    if (stack) {
      if ([task.check,task.apply[0],'docker compose stop node-exporter','docker compose start node-exporter'].includes(cmd)) return () => {
        if (!packages.has('docker-ce-cli') || !packages.has('docker-compose-plugin') || !running.has('docker'))
          return guard('Docker ve Compose erişimini kontrol et.');
        if (!root() && !fs.member(fs.actor(raw),'docker')) return fail('permission denied while trying to connect to the Docker daemon socket');
        if (fs.cwd() !== '/home/ops') return guard('Örnek proje için cd ~ ile dön.');
        const content = files.get(prom);
        if (cmd === task.check) {
          if (content === undefined) return fail(prom + ': No such file or directory');
          try {
            const doc = parseDocument(content);
            const data = doc.toJS({maxAliasCount:0});
            if (doc.errors.length || doc.warnings.length || ![task.initial!,task.target].some(yaml => sameConfig(data,parseDocument(yaml).toJS())))
              return guard('Örnekte yalnız başlangıç dosyası ve rehberdeki node görevi desteklenir.');
          } catch { return guard('Prometheus YAML dosyasını kontrol et.'); }
          checked = content;
          return 'Simülasyon · Örnek YAML denetlendi. Gerçek promtool çalıştırılmadı.';
        }
        if (cmd === task.apply[0]) {
          if (!checked || checked !== content) return guard('Son dosyayı promtool ile denetle.');
          target = !!parseDocument(checked).get('scrape_configs');
          if (!target) health = 'unknown';
        } else exporterUp = cmd.includes(' start ');
        return 'Simülasyon · ' + cmd;
      };
      if (cmd === 'sleep 16') return () => { if (target && running.has('docker')) health = exporterUp ? 'up' : 'down'; return ''; };
      if (cmd === "curl -fsS http://127.0.0.1:9090/api/v1/targets | jq -er '.data.activeTargets[] | select(.labels.job == \"node\") | .scrapeUrl, .health'")
        return () => !packages.has('jq') ? missingJq() : !running.has('docker') ? fail(refused(9090).text,4) :
          target ? 'http://node-exporter:9100/metrics\n' + health : fail('Simülasyon · node hedefi yok (jq çıkış kodu 4).',4);
      if (cmd === "curl -fsS http://127.0.0.1:3001/api/health | jq -er '.database'")
        return () => !packages.has('jq') ? missingJq() : running.has('docker') ? 'ok' : fail(refused(3001).text,4);
      if (['curl -fsS -o /dev/null http://127.0.0.1:9090/-/ready','curl -fsS -o /dev/null http://127.0.0.1:9093/-/ready'].includes(cmd))
        return () => running.has('docker') ? '' : refused(cmd.includes(':9090') ? 9090 : 9093);
    }
    if (logging) {
      if (cmd === 'alloy validate ' + task.file) return () => {
        const data = fs.fileAction(raw,'cat ' + task.file)!();
        if (typeof data !== 'string') return data;
        if (![rows(task.initial),rows(task.target)].includes(rows(data))) return guard('Yalnız hazır alıcı ve rehberdeki journal kaynağı desteklenir.');
        if (fs.actor(raw) === 'alloy') checked = files.get(task.file)!;
        return '';
      };
      if (cmd === 'curl -fsS -o /dev/null http://127.0.0.1:3100/ready') return () => running.has('docker') ? '' : refused(3100);
      if (cmd === 'curl -fsS -o /dev/null http://127.0.0.1:12345/-/ready') return () => running.has('alloy') ? '' : refused(12345);
      const marker = cmd.match(/^logger -t handbook-log-test (prova-\d{3})$/);
      if (marker) return () => {
        if (!running.has('systemd-journald')) return guard('Journal servisi kapalı.');
        if (journal.length >= 100) return guard('Bu provada en fazla 100 kayıt oluşturabilirsin.');
        journal.push(marker[1]);
        return '';
      };
      if (cmd === 'journalctl -t handbook-log-test -n 5 -o cat --no-pager') return () =>
        root() || fs.member(fs.actor(raw),'adm') ? journal.slice(-5).join('\n') : fail('Permission denied');
      if (cmd === 'sleep 5') return () => {
        if (forwarding && running.has('alloy')) pending.push(...journal.slice(delivered.length + pending.length));
        if (running.has('docker') && running.has('alloy')) delivered.push(...pending.splice(0));
        return '';
      };
      if (cmd === `curl -fsSG http://127.0.0.1:3100/loki/api/v1/query_range --data-urlencode 'query={job="systemd-journal"} |= "prova-"' | jq -er '.data.result[].values[][1]'`)
        return () => !packages.has('jq') ? missingJq() : !running.has('docker') ? fail(refused(3100).text,4) :
          delivered.length ? [...delivered].reverse().join('\n') : fail('Simülasyon · Eşleşen kayıt yok (jq çıkış kodu 4).',4);
    }
    if (rotate) {
      if (cmd === 'systemctl show app.service -p CanReload --value') return () => { reloadChecked = true; return 'yes'; };
      if (cmd === 'logrotate -d ' + rule || cmd === 'logrotate -f ' + rule) return () => {
        if (!packages.has('logrotate')) return fail('logrotate: command not found',127);
        if (!root()) return fail('Permission denied');
        const saved = files.get(rule), owner = fs.entries.get(rule);
        if (!saved || owner?.owner !== 'root' || (owner.mode & 0o022) || ![rows(policy), rows(policy.replace('14','2'))].includes(rows(saved)))
          return guard('Kuralı rehberle karşılaştır. Dosya root sahipliğinde olmalı, grup ve diğerleri yazamamalı.');
        if (!files.has(log)) return fail(log + ': No such file or directory');
        if (cmd.includes(' -d ')) {
          checked = saved;
          return 'Simülasyon · debug özeti\nreading config file ' + rule + '\nconsidering log ' + log;
        }
        if (rows(saved) !== rows(policy)) return guard('Prova için arşiv sayısını 14 yap.');
        if (!reloadChecked || checked !== saved || !running.has('app')) return guard('Çalışan app servisini, CanReload ve son kuralı -d ile kontrol et.');
        if (rotated || fs.entries.has(log + '.1')) return guard('Tek rotasyonluk prova. Mevcut arşivi koru.');
        const error = fs.fileAction(raw,'mv ' + log + ' ' + log + '.1')!();
        if (typeof error !== 'string') return error;
        fs.fixture(log,'',0o640,'app');
        fs.entries.get(log)!.group = 'adm';
        rotated = true;
        return '';
      };
      if (cmd === 'curl -fsS http://127.0.0.1:4000/healthz') return () => {
        if (!running.has('app')) return refused(4000);
        return fs.write(log,'app','GET /healthz 200\n',true) ?? '{"status":"healthy"}';
      };
    }
  }
  return {action,apply,install};
}
