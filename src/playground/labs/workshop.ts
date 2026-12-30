import { parseDocument } from 'yaml';
import { commandKey } from '../exercise.ts';
import { fail, goal, guard, type Lab } from './common.ts';

export type Workshop = {
  title: string;
  intro: string;
  packages?: string;
  prepare?: [command: string, output: string][];
  file: string;
  initial?: string;
  target: string;
  check: string;
  apply: string[];
  result?: string;
  verify: [command: string, before: string | null, after: string][];
};

// Compare the complete document. Keep scalar types, list order and all keys, including unexpected keys.
export function sameConfig(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([k, v]) => Object.hasOwn(b, k) && sameConfig(v, Reflect.get(b, k)));
}

// Only independent systemd settings may move. ExecStart resets and repeated directives stay ordered.
function settings(file: string, text: string) {
  const rows = text.split('\n').map(row => row.trim()).filter(Boolean);
  if (file.startsWith('/etc/systemd/') && rows[0] === '[Service]' && !rows.slice(1).some(row => row.startsWith('['))) {
    const items = rows.slice(1).filter(row => !row.startsWith('#')).map(row => row.replace(/\s*=\s*/, '='));
    if (new Set(items.map(row => row.split('=')[0])).size === items.length) items.sort();
    return [rows[0], ...items];
  }
  if (file.startsWith('/etc/ssh/') || file.endsWith('.ssh/config'))
    return rows.filter(row => !row.startsWith('#')).map(row => row.replace(/\s+/g, ' '));
  return rows;
}

function problem(task: Workshop, body: string) {
  if (!body.trim()) return 'Dosya boş. İpucundaki ayarları yaz.';
  if (task.file.startsWith('/etc/cron.d/') && !body.endsWith('\n'))
    return 'Cron satırının sonunda Enter ile yeni satıra geç.';
  if (task.target.startsWith('#') && body.split('\n')[0] !== task.target.split('\n')[0])
    return 'İlk satırı koru.\n' + task.target.split('\n')[0];
  if (/\.(ya?ml|json)$/.test(task.file)) {
    try {
      const read = (text: string) => {
        const doc = parseDocument(text, { version: '1.2' });
        const issue = doc.errors[0] ?? doc.warnings[0];
        if (issue) throw new Error('Satır ' + (issue.linePos?.[0]?.line ?? '?') + ' · ' + issue.message.split('\n')[0]);
        if (task.file.endsWith('.json')) return JSON.parse(text);
        return doc.toJS({ maxAliasCount: 0 });
      };
      if (!sameConfig(read(body), read(task.target))) return 'Anahtarları, değer türlerini ve iç içe alanları kontrol et. Yalnız istenen ayarları kullan.';
    } catch (error) {
      return 'Dosya okunamadı. ' + (error instanceof Error ? error.message.slice(0, 170) : 'Yazımı kontrol et.');
    }
  } else {
    const rows = settings(task.file, body);
    const expected = settings(task.file, task.target);
    const i = expected.findIndex((line, index) => rows[index] !== line);
    if (i >= 0) return 'Eksik veya hatalı ayar var. Beklenen satırı ve sırasını kontrol et.\n' + expected[i];
    if (rows.length !== expected.length) return 'Dosyanın sonunda bu görevde beklenmeyen satırlar var.';
  }
  return '';
}

export function workshop(task: Workshop): Lab {
  const home = '/home/ops/';
  const file = task.file.startsWith('/') ? task.file : home + task.file;
  const editor = file.startsWith(home) ? 'nano ' + file.slice(home.length) : 'sudo nano ' + file;
  const files = new Map([[file, task.initial ?? '']]);
  const config = () => files.get(file)!;
  const setup: [string, string][] = [];
  if (task.packages) {
    setup.push(['sudo apt-get update', 'Reading package lists... Done'],
      ['sudo apt-get install ' + task.packages, 'Setting up ' + task.packages + ' ...']);
  }
  setup.push(...(task.prepare ?? []));
  const steps = setup.map(([cmd]) => cmd);
  const checks = task.verify.map(([cmd]) => cmd);
  const expected = [...steps, task.check, ...task.apply, ...checks];
  // systemctl lets users omit .service on a unit, including before show options.
  const key = (cmd: string) => commandKey(cmd.replace(/^((?:sudo )?systemctl \S+ (?:--\S+ )?[\w@-]+)\.service(?= |$)/, '$1'));
  const commands = new Map(expected.map(cmd => [key(cmd), cmd]));
  const pkg = task.packages?.split(' ')[0];
  const installed = pkg && 'dpkg -s ' + pkg;
  let prepared = 0, checked = '', applied = '', stage = 0;
  const verified = new Set<string>();
  const tested = () => !!checked && checked === config();
  const active = () => !!applied && applied === config();
  return {
    title: task.title,
    intro: task.intro,
    fileHint: task.target,
    files,
    help: [...expected, ...(installed ? [installed] : [])].join('\n'),
    goals: () => [
      ...steps.map((cmd, i) => goal(task.packages && i < 2 ? ['Paket dizini', 'Kurulum'][i] :
        steps.length === 1 ? 'Hazırlık' : 'Hazırlık ' + (i + 1), prepared > i, cmd)),
      goal('Dosya', !problem(task, config()), editor + '\n' + task.target),
      goal('Denetle', tested(), task.check),
      ...task.apply.map((cmd, i) => goal(cmd.startsWith('chmod ') ? 'İzin' : cmd === 'sudo systemctl daemon-reload' ?
        'Birimi yükle' : cmd.startsWith('./') ? 'Çalıştır' : i === task.apply.length - 1 ? 'Uygula' : 'Adım ' + (i + 1),
        active() || (tested() && stage > i), cmd)),
      ...checks.map((cmd, i) => goal(i ? 'Sonuç' : 'Doğrula', active() && verified.has(cmd), cmd)),
    ],
    run(input) {
      if (installed && input === installed) {
        return prepared >= 2 ? 'Package: ' + pkg + '\nStatus: install ok installed' : fail('dpkg-query: ' + pkg + ' kurulu değil.');
      }
      const alias = input.replace(/^sudo apt (update|install)\b/, 'sudo apt-get $1')
        .replace(/^sudo apt-get install -y /, 'sudo apt-get install ')
        .replace(/^docker compose config -q$/, 'docker compose config --quiet');
      const cmd = commands.get(key(alias));
      if (!cmd) return;
      const index = steps.indexOf(cmd);
      if (index >= 0) {
        if (index > prepared) return guard('Önce şu komutu tamamla.\n' + steps[prepared]);
        if (index === prepared) prepared++;
        return setup[index][1];
      }
      const probe = task.verify.find(([name]) => name === cmd);
      if (probe) {
        if (!applied) return probe[1] ?? fail('Henüz hazır değil (çıkış kodu 1).');
        if (active()) verified.add(cmd);
        return probe[2];
      }
      if (prepared < steps.length) return guard('Önce hazırlığı tamamla.\n' + steps[prepared]);
      if (cmd === task.check) {
        const error = problem(task, config());
        if (error) return guard(error);
        if (checked !== config()) stage = 0;
        checked = config();
        if (cmd === 'sudo nginx -t') return 'nginx: configuration file /etc/nginx/nginx.conf test is successful';
        if (cmd === 'sudo sshd -t' || cmd.startsWith('bash -n ') || cmd === 'docker compose config --quiet') return '';
        return '✓ Simülasyon · Dosya ve görev ayarları doğrulandı.';
      }
      if (!tested()) return guard('Son kaydı denetlemeden uygulama.\n' + task.check);
      const action = task.apply.indexOf(cmd);
      if (action > stage) return guard('Önce şu adımı tamamla.\n' + task.apply[stage]);
      if (active()) return 'Simülasyon · Bu sürüm zaten uygulandı.';
      stage = action + 1;
      if (stage < task.apply.length) return '✓ Simülasyon · Adım tamamlandı.';
      applied = checked;
      verified.clear();
      return task.result ?? '✓ Simülasyon · Değişiklik uygulandı. Şimdi sonucu doğrula.';
    },
  };
}
