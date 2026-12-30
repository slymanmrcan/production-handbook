import { parseDocument, stringify } from 'yaml';
import { fail, guard, noMatch, type Output } from './labs/common.ts';
import { sameConfig } from './labs/workshop.ts';
import { workshops } from './workshops.ts';
import { trainingService } from './ubuntu-docker.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Action = () => string | Output;
const home = '/home/ops/';
const dbPath = '/etc/postgresql/16/main/conf.d/90-memory.conf';
const proxy = '/etc/nginx/snippets/';
const query = 'docker compose config --format json | jq ';
const status = "curl -sS -o /dev/null -w '%{http_code}\\n' ";
const inspect = "docker inspect -f '{{.Config.Image}} {{.HostConfig.RestartPolicy.Name}}' lab-web-1";
const logs = "docker inspect -f '{{json .HostConfig.LogConfig}}' lab-api-1";
const probe = 'docker compose exec -T api dotnet MyApp.dll --healthcheck';
const source = 'docker compose exec -T grafana cat /etc/grafana/provisioning/datasources/prometheus.yml';
const persistence = "docker compose exec -T redis redis-cli INFO persistence | grep -E '^aof_(enabled|last_write_status):'";
const envPath = 'docker compose exec -T app printenv DB_PASSWORD_FILE';
const readSecret = 'docker compose exec -T app test -r /run/secrets/db_password';
const projects: Record<string, string> = {
  recipes: 'web', 'recipes/dotnet': 'api', 'recipes/traefik': 'stock',
  'file-templates/docker-compose': 'api', 'file-templates/dotnet-backend': 'api',
  'file-templates/nginx-proxy-manager': 'npm', 'file-templates/redis': 'redis',
  'file-templates/env-example': 'app', 'file-templates/monitoring-stack': 'grafana',
};

// Only the two documented revisions are modeled. Never interpret an arbitrary Compose file or shell command.
function matches(file: string, value: string, expected: string) {
  if (!file.endsWith('.yaml') && !file.endsWith('.yml')) return value.trim() === expected.trim();
  try {
    const doc = parseDocument(value);
    return !doc.errors.length && !doc.warnings.length && sameConfig(doc.toJS({maxAliasCount:0}),parseDocument(expected).toJS());
  } catch { return false; }
}

export function recipeSession(guide: string, files: Map<string,string>, fs: ReturnType<typeof linuxFiles>, packages: Set<string>, running: Set<string>) {
  if (guide !== 'recipes' && !guide.startsWith('recipes/') && !guide.startsWith('file-templates/')) return;
  const task = workshops[guide];
  const service = projects[guide];
  const pg = guide === 'recipes/postgres', duration = guide === 'file-templates/postgres';
  const cache = guide === 'recipes/redis', timer = guide === 'file-templates/systemd';
  const unit = pg || duration ? 'postgresql' : cache ? 'redis-server' : guide === 'recipes/mysql' ? 'mysql' :
    guide === 'file-templates/mariadb' ? 'mariadb' : '';
  if (unit) running.add(unit);
  const path = pg ? dbPath : task ? (task.file.startsWith('/') ? '' : home) + task.file : '';
  const target = pg ? 'work_mem = 4MB\nlog_lock_waits = on' : task?.target ?? '';
  const initial: Record<string,string> = {
    recipes: target.replace('2.4.2','2.4.1').replace('unless-stopped','"no"'),
    'recipes/dotnet': target.replace('Production','Staging'),
    'recipes/traefik': target.replace('8080','8000'),
    'recipes/react': 'location / {\n  try_files $uri =404;\n}',
    'recipes/mysql': '[mysqld]\nslow_query_log=OFF\nlong_query_time=10',
    'file-templates/mariadb': '[mysqld]\ncharacter-set-server=utf8mb3\ncollation-server=utf8mb3_general_ci',
    'file-templates/docker-compose': target.replace('10m','20m'),
    'file-templates/dotnet-backend': target.replace('"0"','"1"').replace('gcServer: "1"','gcServer: "0"'),
    'file-templates/nginx-proxy-manager': 'services:\n  npm: {}',
  };
  const before = initial[guide] ?? files.get(path)?.trimEnd() ?? '';
  if (initial[guide]) files.set(path,before + '\n');
  const base = home + 'compose.yaml';
  const secret = '/etc/lab/db_password';
  const mounted = service === 'grafana' || service === 'redis';
  if (service === 'app') fs.fixture(secret,'',0o600,'app');
  const model = service && stringify({name:'lab',services:{[service]:{
    ...trainingService('lab-' + service + ':1.0',mounted || service === 'app' ? '997:997' : undefined),
    ...(service === 'npm' && {ports:['80:80','443:443']}),
    ...(service === 'app' && {env_file:['.env.staging'],secrets:['db_password']}),
    ...(service === 'api' && guide !== 'file-templates/docker-compose' && {healthcheck:{test:['CMD','dotnet','MyApp.dll','--healthcheck']}}),
    ...(service === 'grafana' && {volumes:['./grafana/provisioning:/etc/grafana/provisioning:ro']}),
    ...(service === 'redis' && {volumes:['./redis/redis.conf:/etc/redis/redis.conf:ro']}),
  }},...(service === 'app' && {secrets:{db_password:{file:secret}}})});
  if (model) fs.fixture(base,model,0o644,'ops');
  const nginx = path.startsWith(proxy);
  const invalid = () => guard('Yalnız başlangıç dosyası ve rehberdeki kesit destekleniyor. Son kaydı kontrol edin.');
  const checkFirst = () => guard('Son değişikliği uygulamadan önce dosyayı yeniden denetleyin.');
  const changed = () => matches(path,files.get(path) ?? '',target);
  const valid = () => files.has(path) && (changed() || matches(path,files.get(path)!,before));
  let checked: string | undefined, active = false, online = true;
  let memory = 0, policy = 'noeviction', saved = {memory,policy};
  let loaded = '', scheduled = false;

  function check() {
    if (!valid()) return invalid();
    if (unit === 'postgresql') {
      const readable = fs.fileAction('sudo -u postgres test -r ' + path,'test -r ' + path)!();
      if (typeof readable !== 'string') return guard('postgres hesabı ayar dosyasını okuyamıyor.');
    }
    checked = files.get(path);
  }
  function checkNginx(raw: string) {
    if (nginx) return fs.actor(raw) === 'root' ? check() : fail('nginx: Permission denied');
  }
  function apply(name: string, op: string) {
    if (name !== unit && !(nginx && name === 'nginx')) return;
    if (op === 'reload' && name !== 'nginx' && name !== 'postgresql')
      return guard('Bu örnekte yeniden başlatma gerekli.');
    if (cache) {
      ({memory,policy} = saved);
      return;
    }
    // pg_file_settings cannot be queried until the database is online.
    const offlineDatabase = name === 'postgresql' && !running.has(name);
    if (!offlineDatabase && (checked === undefined || checked !== files.get(path))) return checkFirst();
    if (name === 'postgresql') {
      const problem = check();
      if (problem) return problem;
    }
    active = changed();
  }

  function action(raw: string, cmd: string): Action | undefined {
    const actor = () => fs.actor(raw);
    const root = () => actor() === 'root';
    if (nginx) {
      const order = status + 'http://127.0.0.1:8080/orders/42';
      const asset = status + 'http://127.0.0.1:8080/assets/missing.js';
      const redirect = "curl -sS -o /dev/null -w '%{redirect_url}\\n' https://app.example.com/dashboard";
      if ((guide === 'recipes/react' && [order,asset].includes(cmd)) || (guide === 'recipes/nginx' && cmd === redirect) ||
          (guide === 'file-templates/nginx' && cmd === status + 'https://reports.example.com/annual')) return () => {
        if (!running.has('nginx')) return fail('curl · Nginx bağlantısı kurulamadı.',7);
        if (guide !== 'recipes/react' && !running.has('app')) return cmd === redirect ? '' : '502';
        if (cmd === redirect) return (active ? 'https' : 'http') + '://app.example.com/login';
        if (cmd === asset) return '404';
        if (cmd === order) return active ? '200' : '404';
        return active ? '200' : '504';
      };
    }
    if (pg || duration) {
      const view = duration ? 'SHOW log_min_duration_statement;' : 'SHOW work_mem; SHOW log_lock_waits;';
      const errors = 'SELECT ' + (duration ? 'error' : 'sourcefile, sourceline, error') + ' FROM pg_file_settings WHERE error IS NOT NULL;';
      const sql = cmd.match(/^psql -XAtc '([^']+)'$/)?.[1];
      if (sql && [view,errors,'SELECT pg_reload_conf();','SELECT 1;'].includes(sql)) return () => {
        if (actor() !== 'postgres') return guard('Bu alıştırmada postgres hesabıyla yerel bağlantı kullanın.');
        if (!running.has(unit)) return guard('PostgreSQL servisi çalışmıyor.');
        if (sql === 'SELECT 1;') return '1';
        if (sql === view) return duration ? (active ? '750ms' : '-1') : (active ? '4MB\non' : '64MB\noff');
        if (sql === errors) return check() ?? '';
        return apply(unit,'reload') ?? 't';
      };
    }
    if (unit === 'mysql' || unit === 'mariadb') {
      const mysql = unit === 'mysql';
      const options = mysql ? 'mysqld --validate-config' : 'my_print_defaults --defaults-file=' + path + ' mysqld';
      if (cmd === options) return () => {
        if (!root()) return fail('Permission denied');
        return check() ?? (mysql ? '' : (changed() ? target : before).split('\n').slice(1).map(s => '--' + s).join('\n'));
      };
      if (raw === task.verify[0][0]) return () => {
        if (!running.has(unit)) return guard('Yerel veritabanı çalışmıyor.');
        if (mysql) return active ? '1\t2.000000' : '0\t10.000000';
        return active ? 'utf8mb4\tutf8mb4_unicode_ci' : 'utf8mb3\tutf8mb3_general_ci';
      };
    }
    if (cache && /^redis-cli (PING|--raw CONFIG GET maxmemory(-policy)?|CONFIG REWRITE|CONFIG SET maxmemory (0|256mb)|CONFIG SET maxmemory-policy (noeviction|allkeys-lru))$/.test(cmd)) return () => {
      if (!running.has(unit)) return guard('Yerel Redis servisi çalışmıyor.');
      if (cmd === 'redis-cli PING') return 'PONG';
      if (cmd.endsWith('GET maxmemory')) return 'maxmemory\n' + memory;
      if (cmd.endsWith('GET maxmemory-policy')) return 'maxmemory-policy\n' + policy;
      if (cmd.endsWith('REWRITE')) saved = {memory,policy};
      else if (cmd.includes('maxmemory-policy')) policy = cmd.split(' ').at(-1)!;
      else memory = cmd.endsWith('256mb') ? 268435456 : 0;
      return 'OK';
    };
    if (timer) {
      if (cmd === 'systemd-analyze verify ' + path) return () => {
        if (!root()) return fail('Permission denied');
        if (!changed()) return invalid();
        return check() ?? 'Simülasyon · Zamanlayıcı örnekle eşleşti. Gerçek systemd-analyze çalıştırılmadı.';
      };
      if (cmd === 'systemctl daemon-reload') return () => {
        if (!root()) return fail('Access denied');
        if (!checked || checked !== files.get(path)) return checkFirst();
        loaded = checked;
        return '';
      };
      if (/^systemctl (enable|disable) --now inventory\.timer$/.test(cmd)) return () => {
        if (!root()) return fail('Access denied');
        if (cmd.includes('enable') && (!loaded || loaded !== files.get(path))) return guard('Son dosyayı denetleyip daemon-reload çalıştırın.');
        scheduled = cmd.includes('enable');
        return 'Simülasyon · inventory.timer ' + (scheduled ? 'etkinleştirildi.' : 'devre dışı bırakıldı.');
      };
      if (cmd === 'systemctl is-active inventory.timer') return () => scheduled ? 'active' : fail('inactive',3);
      if (cmd === 'systemctl is-enabled inventory.timer') return () => scheduled ? 'enabled' : fail('disabled');
    }
    if (!service) return;
    if (service === 'grafana') {
      if (cmd === 'curl -fsS -o /dev/null http://127.0.0.1:9090/-/ready')
        return () => running.has('docker') ? '' : fail('curl · Prometheus bağlantısı kurulamadı.',7);
      if (cmd === "curl -fsS http://127.0.0.1:3001/api/health | jq -er '.database'")
        return () => !packages.has('jq') ? fail('jq: command not found',127) : online && running.has('docker') ? 'ok' : fail('curl · Grafana bağlantısı kurulamadı.',4);
    }
    if (service === 'redis' && cmd === "grep '^append' redis/redis.conf") return () => {
      const data = fs.fileAction(raw,'cat redis/redis.conf')!();
      if (typeof data !== 'string') return data;
      return data.split('\n').filter(row => row.startsWith('append')).join('\n') || noMatch;
    };
    return compose(raw,cmd);
  }

  const render = new Map<string,Action>();
  const live = new Map<string,Action>();
  // Project only fields from the validated override, never the whole environment.
  const override = () => parseDocument(files.get(path)!).toJS({maxAliasCount:0}).services[service];
  if (guide === 'recipes') {
    const image = (updated: boolean) => parseDocument(updated ? target : before).toJS().services.web.image;
    render.set('docker compose config --images',() => override().image);
    live.set(inspect,() => image(active) + (active ? ' unless-stopped' : ' no'));
  }
  if (guide === 'recipes/traefik') {
    render.set(query + '-er \'.services.stock.labels["traefik.http.services.stock.loadbalancer.server.port"]\'',() => override().labels['traefik.http.services.stock.loadbalancer.server.port']);
    render.set(query + "-e '(.services.stock.ports // []) | length == 0'",() => 'true');
  }
  if (service === 'npm') {
    render.set(query + "-er '.services.npm.ports[] | select(.target == 81) | .host_ip'",
      () => changed() ? '127.0.0.1' : fail('jq · Sonuç yok (çıkış kodu 4).',4));
    render.set(query + '-e \'[.services.npm.ports[] | select(.target == 81) | [.host_ip, (.published | tostring), .protocol]] == [["127.0.0.1", "81", "tcp"]]\'',
      () => changed() ? 'true' : fail('false'));
  }
  if (guide === 'recipes/dotnet' || guide === 'file-templates/dotnet-backend') {
    live.set(task.verify[0][0],() => {
      const env = parseDocument(active ? target : before).toJS().services.api.environment;
      return guide === 'recipes/dotnet' ? 'ASPNETCORE_ENVIRONMENT=' + env.ASPNETCORE_ENVIRONMENT :
        'DOTNET_EnableDiagnostics=' + env.DOTNET_EnableDiagnostics + '\nDOTNET_gcServer=' + env.DOTNET_gcServer;
    });
    live.set(probe,() => '');
    if (guide === 'recipes/dotnet') {
      render.set(query + "-er '.services.api.environment.ASPNETCORE_ENVIRONMENT'",() => override().environment.ASPNETCORE_ENVIRONMENT);
      live.set("docker inspect -f '{{if .State.Running}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' lab-api-1",
        () => online ? 'healthy' : 'exited');
    } else {
      render.set(query + "-er '.services.api.environment | .DOTNET_EnableDiagnostics, .DOTNET_gcServer'",
        () => [override().environment.DOTNET_EnableDiagnostics,override().environment.DOTNET_gcServer].join('\n'));
    }
  }
  if (guide === 'file-templates/docker-compose')
    live.set(logs,() => JSON.stringify({Type:'json-file',Config:{'max-file':'3','max-size':active ? '10m' : '20m'}}));
  if (service === 'app') {
    live.set(envPath,() => active ? '/run/secrets/db_password' : fail('printenv · Değişken tanımlı değil (çıkış kodu 1).'));
    live.set(readSecret,() => fs.fileAction('sudo -u app test -r ' + secret,'test -r ' + secret)!());
  }
  if (service === 'grafana') live.set(source,() => files.get(path)!.trimEnd());
  if (service === 'redis') live.set(persistence,() => 'aof_enabled:' + Number(active) + '\naof_last_write_status:ok');
  const config = 'docker compose config --quiet';
  const up = service === 'app' ? task.apply[1] : task?.apply[0];
  const stop = 'docker compose stop ' + service;
  const renderOnly = service === 'npm' || service === 'stock';

  function compose(raw: string, cmd: string): Action | undefined {
    const renderModel = cmd === config || render.has(cmd);
    if (!renderModel && !live.has(cmd) && (renderOnly || ![up,stop].includes(cmd))) return;
    return () => {
      if (!packages.has('docker-ce-cli')) return fail('docker: command not found',127);
      if (cmd.startsWith('docker compose ') && !packages.has('docker-compose-plugin')) return guard('Compose eklentisi gerekli.');
      if (cmd.includes('| jq ') && !packages.has('jq')) return fail('jq: command not found',127);
      if (cmd.startsWith('docker compose ') && fs.cwd() !== home.slice(0,-1)) return guard('Önce cd ~ ile örnek proje dizinine dönün.');
      const actor = fs.actor(raw);
      if (!renderModel) {
        if (!running.has('docker')) return fail('Cannot connect to the Docker daemon');
        if (actor !== 'root' && !fs.member(actor,'docker')) return fail('Permission denied');
      }
      if (cmd.startsWith('docker compose ')) {
        const read = fs.fileAction(raw,'cat compose.yaml')!();
        if (typeof read !== 'string') return read;
        if (read.trimEnd() !== model.trimEnd() || (task.file !== 'compose.override.yaml' && files.get(home + 'compose.override.yaml')?.trim()))
          return guard('Bu örnek yalnız hazır ana Compose dosyasını destekliyor.');
        // Compose parses override and env files. Mounted configuration is checked only when applying.
        if (task.file === 'compose.override.yaml' || service === 'app') {
          const data = fs.fileAction(raw,'cat ' + task.file)!();
          if (typeof data !== 'string') return data;
          if (!valid()) return invalid();
        }
      }
      if (renderModel) return render.get(cmd)?.() ?? '';
      if (cmd === stop) {
        online = false;
        return 'Simülasyon · ' + service + ' durduruldu.';
      }
      if (mounted && (cmd === up || cmd === source)) {
        // Bind mounts expose the file to the container UID, not the host operator.
        const entry = fs.entries.get(path);
        if (!entry || entry.dir || !fs.can(entry,'app',4)) return guard('Servis hesabı bağlı dosyayı okuyamıyor.');
      }
      if (cmd === up) {
        if (service === 'app' && !files.has(secret)) return guard('Bağlanacak parola dosyası bulunamadı.');
        if (!valid()) return invalid();
        if (service === 'app' && fs.entries.get(path)?.mode !== 0o600) return guard('Önce chmod 600 .env.staging çalıştırın.');
        active = changed();
        online = true;
        return 'Simülasyon · ' + service + ' için örnek ayarlar uygulandı. Gerçek konteyner başlatılmadı.';
      }
      if (!online && cmd.startsWith('docker compose exec ')) return guard(service + ' çalışmıyor.');
      return live.get(cmd)!();
    };
  }
  return {action,apply,checkNginx};
}
