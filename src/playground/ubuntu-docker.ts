import { parseDocument, stringify } from 'yaml';
import { fail, guard, noMatch, type Output } from './labs/common.ts';
import { sameConfig } from './labs/workshop.ts';
import { readings } from './ubuntu-outputs.ts';
import { containerReport } from './ubuntu-reports.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Worker = { pids: number; published: boolean };
type Container = { id: string; running: boolean; image: string; logs: string[]; pids?: number; options: Record<string,string>; worker?: Worker };
type Action = () => string | Output;
const daemon = '/etc/docker/daemon.json';
const source = '/etc/apt/sources.list.d/docker.list';
const keyDir = '/etc/apt/keyrings/';
const trainingKey = 'SIMULATED DOCKER PUBLIC KEY\n';
export const dockerPackages = ['docker-ce','docker-ce-cli','containerd.io','docker-buildx-plugin','docker-compose-plugin'];
export const rootlessPackages = ['uidmap','dbus-user-session','slirp4netns','docker-ce-rootless-extras'];
const ranges = ['/etc/subuid','/etc/subgid'];
const userRange = 'ops:200000:65536\n';

const workerImage = 'reports:1.4.2';
const workerLogs = { 'max-size': '10m', 'max-file': '3' };

// Local training images include a health probe.
const shopImages = { proxy:'shop-proxy:1.2', api:'shop-api:1.4', postgres:'shop-db:16.4' };
export function trainingService(image: string, user = '1001:1001') {
  return {
    image, user, cap_drop:['ALL'], security_opt:['no-new-privileges:true'], cpus:'0.5', mem_limit:'512m', pids_limit:100,
    healthcheck:{test:['CMD','/app/healthcheck']}, logging:{driver:'json-file',options:{...workerLogs}},
  };
}
function shopCompose() {
  const service = (name: keyof typeof shopImages, networks: string[]) => ({
    ...trainingService(shopImages[name],name === 'postgres' ? '999:999' : undefined), networks,
  });
  return stringify({name:'shop',services:{
    proxy:{...service('proxy',['frontend']),ports:['0.0.0.0:80:8080','0.0.0.0:443:8443']},
    api:{...service('api',['frontend','backend']),expose:['8080']},
    postgres:{...service('postgres',['backend']),expose:['5432']},
  },networks:{frontend:{},backend:{internal:true}}});
}

function workerCompose({ pids, published }: Worker) {
  return `name: worker
services:
  worker:
    image: ${workerImage}
    container_name: report-worker
    user: "1001:1001"
    read_only: true
    tmpfs: [/tmp]
    privileged: false
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    cpus: "0.5"
    mem_limit: 512m
    pids_limit: ${pids}
    ${published ? 'ports: ["127.0.0.1:9105:9105"]' : 'expose: ["9105"]'}
    logging:
      driver: json-file
      options: ${JSON.stringify(workerLogs)}
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://127.0.0.1:9105/health"]
      interval: 30s
      timeout: 5s
      retries: 3
`;
}

export function dockerSession(guide: string, files: Map<string,string>, fs: ReturnType<typeof linuxFiles>,
  packages: Set<string>, running: Set<string>, variables: Map<string,string>, auditScript?: string) {
  const security = guide === 'security/docker';
  const bench = '/opt/security-tools/docker-bench-security/docker-bench-security.sh';
  const marker = '# Simülasyon · Docker Bench v1.6.1\n';
  if (guide === 'security/apparmor') fs.fixture(bench,marker,0o755);
  if (security) {
    fs.fixture(daemon,'{}\n');
    for (const path of ranges) fs.fixture(path,userRange);
  }
  // Only a newly created container takes a snapshot of the validated Compose settings.
  let worker = ['security/docker','security/resource-limits','ai-dev/app-contracts'].includes(guide) ?
    { pids: guide === 'security/docker' ? 200 : 100, published: false } : undefined;
  const orders = guide === 'how-to/docker-compose' || guide === 'reference/commands/docker';
  let webPids = 100;
  const shop = guide === 'security/docker-gateway';
  const maintenance = guide === 'security/falco';
  const cowrie = guide === 'security/cowrie-analysis' || guide === 'security/tarpit';
  const main = cowrie ? 'cowrie' : worker ? 'worker' : shop || guide === 'how-to/docker' ? 'api' : 'web';
  const services = shop ? ['postgres','api','proxy'] : worker || maintenance || cowrie ? [main] : ['db',main];
  const network = cowrie ? 'cowrie_default' : worker ? 'worker_default' : 'orders_default';
  const projectNetworks = shop ? ['shop_frontend','shop_backend'] : [network];
  const member = (service: string, net: string) => shop ?
    (net === 'shop_frontend' && service !== 'postgres') || (net === 'shop_backend' && service !== 'proxy') : net === network;
  const project = (cowrie ? '/mnt/block/cowrie' : fs.cwd()) + '/compose.yaml';
  const initial = cowrie ? stringify({name:'cowrie',services:{cowrie:{...trainingService('cowrie-lab:1.0'),
    ports:['127.0.0.1:2223:2222'],volumes:['./var:/app/var']}}}) :
    shop ? shopCompose() : worker ? workerCompose(worker) : maintenance ?
    stringify({services:{web:{...trainingService('orders-web:1.4'),container_name:'web-maint-1',ports:['127.0.0.1:4000:8080']}}}) :
    orders ? stringify({name:'orders',services:{
      web:{...trainingService('orders-web:1.4'),ports:['127.0.0.1:4000:8080'],depends_on:{db:{condition:'service_healthy'}}},
      db:{...trainingService('orders-db:16','999:999'),volumes:['pgdata:/var/lib/postgresql/data']},
    },volumes:{pgdata:{}}}) :
    'services:\n  ' + main + ':\n    image: orders-' + main + ':1.4\n' +
    '    ports: ["127.0.0.1:4000:8080"]\n    depends_on: [db]\n' +
    '  db:\n    image: postgres:16\n    volumes: [pgdata:/var/lib/postgresql/data]\nvolumes:\n  pgdata: {}\n';
  fs.fixture(project, initial, 0o644, fs.user());
  function storage() {
    return { containers: new Map<string,Container>(), images: new Set<string>(),
      networks: new Set(['bridge','host','none']), volumes: new Set<string>() };
  }
  let nextId = 1, root = '/var/lib/docker', live = false, options: Record<string,string> = {};
  const stores = new Map([[root,storage()]]);
  let { containers, images, networks, volumes } = stores.get(root)!;
  let userStore: ReturnType<typeof storage> | undefined;
  let userActive = false, linger = false;
  const userSocket = 'unix:///run/user/1000/docker.sock';
  const usingUserStore = () => containers === userStore?.containers;
  const dataRoot = () => usingUserStore() ? '/home/ops/.local/share/docker' : root;
  let indexed = '', remap = false;
  const nameOf = (service: string) => cowrie ? 'cowrie-cowrie-1' : worker ? 'report-worker' : maintenance && service === 'web' ? 'web-maint-1' :
    (shop ? 'shop-' : 'orders-') + service + '-1';
  const imageOf = (service: string) => cowrie ? 'cowrie-lab:1.0' : shop ? shopImages[service as keyof typeof shopImages] :
    worker ? workerImage : service === 'db' ? (orders ? 'orders-db:16' : 'postgres:16') : 'orders-' + main + ':1.4';
  function ports(service: string, c: Container) {
    if (shop) {
      const edge = service === 'proxy';
      const bindings = edge ? {'8080/tcp':[{HostIp:'0.0.0.0',HostPort:'80'}],'8443/tcp':[{HostIp:'0.0.0.0',HostPort:'443'}]} : {};
      return {port:'',address:'',bindings,display:edge ? '0.0.0.0:80->8080/tcp, 0.0.0.0:443->8443/tcp' :
        service === 'api' ? '8080/tcp' : '5432/tcp'};
    }
    const port = cowrie ? '2222/tcp' : c.worker ? '9105/tcp' : service === 'db' ? '5432/tcp' : '8080/tcp';
    const hostPort = cowrie ? '2223' : c.worker ? (c.worker.published ? '9105' : '') : service === 'db' ? '' : '4000';
    const address = hostPort ? '127.0.0.1:' + hostPort : '';
    return { port, address, display: address ? address + '->' + port : port,
      bindings: hostPort ? { [port]: [{HostIp:'127.0.0.1',HostPort:hostPort}] } : {} };
  }
  const status = (c: Container) => c.running ? 'Up 1 minute (healthy)' : 'Exited (0)';
  const log = (service: string) => cowrie ? 'Cowrie lab ready on port 2222' : worker ? 'Report worker ready on port 9105' :
    service === 'db' || service === 'postgres' ? 'database system is ready to accept connections' : 'Listening on http://0.0.0.0:8080';
  function create(service: string) {
    for (const net of projectNetworks) if (member(service,net)) networks.add(net);
    if (service === 'db') volumes.add('orders_pgdata');
    const image = imageOf(service);
    images.add(image);
    containers.set(service, { id: (nextId++).toString(16).padStart(12,'0'), running:true, image, logs:[log(service)],
      options: worker || shop || maintenance || cowrie || orders ? workerLogs : options, worker,
      pids: orders ? (service === 'web' ? webPids : 100) : undefined });
  }
  function config() {
    try {
      const value = JSON.parse(files.get(daemon) ?? '{}');
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const keys = ['data-root', 'log-driver', 'log-opts', 'live-restore', 'no-new-privileges', 'icc'];
      if (security) keys.push('userns-remap','userland-proxy');
      if (Object.keys(value).some(key => !keys.includes(key))) return;
      if ('userns-remap' in value && value['userns-remap'] !== 'default') return;
      if ('userland-proxy' in value && typeof value['userland-proxy'] !== 'boolean') return;
      if (['live-restore', 'no-new-privileges', 'icc'].some(key => key in value && typeof value[key] !== 'boolean')) return;
      if ('data-root' in value && (typeof value['data-root'] !== 'string' || !value['data-root'].startsWith('/'))) return;
      if ('log-driver' in value && value['log-driver'] !== 'json-file') return;
      const opts = value['log-opts'];
      if (opts !== undefined && (!opts || typeof opts !== 'object' || Array.isArray(opts) ||
          Object.entries(opts).some(([key, v]) => typeof v !== 'string' ||
            !(key === 'max-file' ? /^[1-9]\d*$/.test(v) : key === 'max-size' && /^[1-9]\d*[kmg]?$/.test(v))))) return;
      return value;
    } catch { return; }
  }
  function load() {
    const value = config();
    if (!value) return false;
    const mapped = value['userns-remap'] === 'default';
    if (mapped) {
      const mappedRanges = userRange + 'dockremap:100000:65536\n';
      if (ranges.some(path => ![userRange,mappedRanges].includes(files.get(path) ?? ''))) return false;
      for (const path of ranges) files.set(path,mappedRanges);
    }
    remap = mapped;
    root = value['data-root'] ?? '/var/lib/docker';
    if (remap) root += '/100000.100000';
    if (!stores.has(root)) stores.set(root,storage());
    ({ containers, images, networks, volumes } = stores.get(root)!);
    options = value['log-opts'] ?? {};
    live = value['live-restore'] ?? false;
    return true;
  }
  if (running.has('docker')) {
    load();
    for (const service of services) create(service);
  }
  function repository(ext: string) {
    return 'deb [arch=amd64 signed-by=' + keyDir + 'docker.' + ext + '] https://download.docker.com/linux/ubuntu noble stable';
  }
  function updateIndex() {
    indexed = '';
    const line = files.get(source)?.trim();
    if (!line) return '';
    const ext = ['asc','gpg'].find(x => repository(x) === line);
    if (!ext) return fail('E: Malformed entry 1 in list file ' + source);
    const key = keyDir + 'docker.' + ext;
    if (files.get(key) !== trainingKey || !(fs.entries.get(key)!.mode & 4))
      return fail('W: GPG error: https://download.docker.com/linux/ubuntu noble InRelease\nE: The repository is not signed.');
    indexed = line;
    return '\nHit:4 https://download.docker.com/linux/ubuntu noble InRelease';
  }
  function setup(raw: string, cmd: string): Action | undefined {
    if (security && cmd === 'dockerd-rootless-setuptool.sh install') return () => {
      if (fs.actor(raw) !== 'ops') return guard('Kurulumu ops hesabında sudo kullanmadan çalıştır.');
      const missing = rootlessPackages.filter(name => !packages.has(name));
      if (missing.length) return guard('Eksik paketler: ' + missing.join(', '));
      if (running.has('docker')) return guard('Sistem Docker servisi çalışıyor. Rootless alıştırması için rehberdeki sanal geçiş adımını izle.');
      if (ranges.some(path => !files.get(path)?.startsWith(userRange))) return guard('ops için subuid ve subgid aralıklarını kontrol et.');
      userStore ??= storage();
      userActive = true;
      return 'Simülasyon · Installed docker.service for ops\nCurrent context is now "rootless"';
    };
    if (security && /^systemctl --user (enable --now|is-active|is-enabled|stop|start) docker$/.test(cmd)) return () => {
      if (fs.actor(raw) !== 'ops' || !userStore) return fail('Unit docker.service could not be found.');
      if (cmd.includes('is-enabled')) return 'enabled';
      if (cmd.includes('is-active')) return userActive ? 'active' : fail('inactive');
      userActive = !cmd.includes(' stop ');
      if (!userActive) for (const c of userStore.containers.values()) c.running = false;
      return '';
    };
    if (security && cmd === 'loginctl enable-linger "$USER"') return () => {
      if (fs.actor(raw) !== 'root' || fs.user() !== 'ops') return fail('Access denied');
      linger = true;
      return '';
    };
    if (security && cmd === 'loginctl show-user "$USER" -p Linger') return () =>
      'Linger=' + (fs.user() === 'ops' && linger ? 'yes' : 'no');
    if (security && raw === 'export DOCKER_HOST="unix:///run/user/$(id -u)/docker.sock"') return () => {
      if (fs.user() !== 'ops') return guard('Bu örnekte ops hesabının kullanıcı soketini kullan.');
      variables.set('DOCKER_HOST',userSocket);
      return '';
    };
    if (security && cmd === 'jq . /etc/docker/daemon.json > /dev/null') return () => {
      const body = fs.fileAction(raw,'cat ' + daemon)!();
      if (typeof body !== 'string') return body;
      try { JSON.parse(body); return ''; } catch { return fail('jq: invalid JSON'); }
    };
    if (security && cmd === 'grep dockremap /etc/subuid /etc/subgid') return () => {
      const rows = [];
      for (const path of ranges) {
        const data = fs.fileAction(raw,'cat ' + path)!();
        if (typeof data !== 'string') return data;
        for (const row of data.split('\n')) if (row.includes('dockremap')) rows.push(path + ':' + row);
      }
      return rows.join('\n') || noMatch;
    };
    if (security && cmd === "ps -eo user,uid,pid,comm | grep -E 'report-worker|dockerd'") return () => {
      const rows = running.has('docker') ? ['root        0   912 dockerd'] : [];
      const uid = remap ? 101001 : 1001;
      if (containers.get('worker')?.running && (live || running.has('docker')))
        rows.push(uid + '   ' + uid + '  2481 report-worker');
      if (userActive) {
        rows.push('ops      1000  2912 dockerd');
        if (userStore?.containers.get('worker')?.running) rows.push('201000   201000  3481 report-worker');
      }
      return rows.join('\n') || noMatch;
    };
    const asc = 'curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o ' + keyDir + 'docker.asc';
    const gpg = 'curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o ' + keyDir + 'docker.gpg';
    if (cmd === asc || cmd === gpg) return () => {
      if (!packages.has('curl')) return fail('curl: command not found');
      if (!packages.has('ca-certificates')) return fail('curl: (60) SSL certificate problem');
      if (cmd === gpg && !packages.has('gnupg')) return fail('gpg: command not found');
      return fs.write(keyDir + (cmd === asc ? 'docker.asc' : 'docker.gpg'), cmd === gpg ? 'root' : fs.actor(raw), trainingKey) ?? '';
    };
    const repo = raw.match(/^echo "deb \[arch=\$\(dpkg --print-architecture\) signed-by=\/etc\/apt\/keyrings\/docker\.(asc|gpg)\] https:\/\/download\.docker\.com\/linux\/ubuntu \$\(\. \/etc\/os-release && echo "\$VERSION_CODENAME"\) stable" \| sudo tee \/etc\/apt\/sources\.list\.d\/docker\.list > \/dev\/null$/);
    if (repo) return () => fs.write(source, 'root', repository(repo[1]) + '\n') ?? '';
    if (cmd === 'dockerd --validate --config-file=' + daemon) return () => {
      if (!packages.has('docker-ce')) return fail('dockerd: command not found');
      return files.has(daemon) && config() ? 'configuration OK' : fail('unable to configure the Docker daemon with file ' + daemon + ': invalid configuration');
    };
  }
  // Parse only the guide's project. Never apply arbitrary YAML.
  function validate(raw: string) {
    if (!underProject() || !files.has(project)) return 'no configuration file provided: not found';
    try {
      if (files.get(project.replace('compose.yaml','compose.override.yaml'))?.trim())
        return 'Simülasyon ek compose.override.yaml ayarlarını desteklemiyor.';
      const read = fs.fileAction(raw, 'cat ' + project)!();
      if (typeof read !== 'string') return read.text;
      if (!worker && !orders && files.get(project) === initial) return '';
      const doc = parseDocument(read);
      if (doc.errors.length || doc.warnings.length) return 'yaml: ' + (doc.errors[0] ?? doc.warnings[0]).message;
      const model = doc.toJS({ maxAliasCount: 0 });
      if (!model?.services || typeof model.services !== 'object') return 'services must be a mapping';
      if (worker) {
        const service = model.services.worker;
        const pids = service?.pids_limit;
        if (!Number.isSafeInteger(pids) || pids < 1)
          return 'Simülasyon · worker.pids_limit pozitif bir tam sayı olmalı.';
        const next = { pids, published: Object.hasOwn(service,'ports') };
        if (!sameConfig(model, parseDocument(workerCompose(next)).toJS()))
          return 'Simülasyon · Yalnız pids_limit ve 9105 eşlemesini değiştir. Portu sadece 127.0.0.1 üzerinde yayımla.';
        worker = next;
      } else if (orders) {
        const pids = model.services.web?.pids_limit;
        if (!Number.isSafeInteger(pids) || pids < 1 || pids > 1024)
          return 'Simülasyon · web.pids_limit için 1–1024 arasında bir tam sayı seç.';
        const expected = parseDocument(initial).toJS();
        expected.services.web.pids_limit = pids;
        if (!sameConfig(model,expected)) return 'Simülasyon · orders projesinde yalnız web.pids_limit değiştirilebilir.';
        webPids = pids;
      } else if (!sameConfig(model, parseDocument(initial).toJS()))
        return 'Simülasyon yalnız ' + (shop ? 'shop' : cowrie ? 'cowrie' : 'orders') + ' projesinin örnek servislerini destekliyor.';
      return '';
    } catch { return 'yaml: invalid compose.yaml'; }
  }
  function underProject() {
    const dir = project.slice(0, project.lastIndexOf('/'));
    return fs.cwd() === dir || fs.cwd().startsWith(dir + '/');
  }
  function compose(cmd: string): Action | undefined {
    const args = cmd.slice('docker compose '.length);
    if (['config','config --quiet','config -q','config --services'].includes(args))
      return () => args === 'config' ? (worker || shop || cowrie || orders ? '' : 'name: orders\n') + files.get(project) :
        args.endsWith('--services') ? [...services].reverse().join('\n') : '';
    if (cowrie && ['exec -T cowrie id','port cowrie 2222'].includes(args)) return () => {
      if (!containers.get('cowrie')?.running) return fail('service "cowrie" is not running');
      return args.startsWith('exec') ? 'uid=1001(cowrie) gid=1001(cowrie)' : '127.0.0.1:2223';
    };
    if (services.includes('web') && args === 'port web 8080') return () => {
      const web = containers.get('web');
      return web?.running ? ports('web',web).address : fail('service "web" is not running');
    };
    if (shop && args === 'port postgres 5432') return () => containers.get('postgres')?.running ?
      fail('no public port 5432/tcp published for shop-postgres-1') : fail('service "postgres" is not running');
    const lookup = shop && args.match(/^exec (proxy|api) getent hosts (api|postgres)$/);
    if (lookup) return () => {
      const [,from,to] = lookup;
      if (!containers.get(from)?.running) return fail('service "' + from + '" is not running');
      const net = projectNetworks.find(n => member(from,n) && member(to,n));
      if (!net || !containers.get(to)?.running) return fail('getent · Eşleşme yok (çıkış kodu 2).',2);
      return addressOf(to,net) + '    ' + to;
    };
    const ps = args.match(/^ps( -a| --all| --services| -q)?(?: ([\w-]+))?$/);
    if (ps) return () => {
      const [,flag,service] = ps;
      if (service && !services.includes(service)) return fail('no such service: ' + service);
      const rows = [...containers].filter(([s,c]) => (!service || service === s) && (c.running || flag === ' -a' || flag === ' --all'));
      if (flag === ' --services' || flag === ' -q') return rows.map(([s,c]) => flag === ' -q' ? c.id : s).join('\n');
      return ['NAME            IMAGE             SERVICE    STATUS                   PORTS', ...rows.map(([s,c]) =>
        nameOf(s).padEnd(16) + c.image.padEnd(18) + s.padEnd(11) + status(c).padEnd(25) + (c.running ? ports(s,c).display : ''))].join('\n');
    };
    if (/^down(?: -v| --volumes| --remove-orphans| --rmi all)?$/.test(args)) return () => {
      const lines = [...containers.keys()].map(s => ' ✔ Container ' + nameOf(s) + ' Removed');
      containers.clear();
      for (const net of projectNetworks) if (networks.delete(net)) lines.push(' ✔ Network ' + net + ' Removed');
      if (services.includes('db') && (args.endsWith(' -v') || args.endsWith('--volumes')) && volumes.delete('orders_pgdata')) lines.push(' ✔ Volume orders_pgdata Removed');
      if (args.endsWith('--rmi all')) for (const s of services) if (images.delete(imageOf(s))) lines.push(' ✔ Image ' + imageOf(s) + ' Removed');
      return lines.join('\n');
    };
    const change = args.match(/^(up -d(?: --(?:no-deps|wait|build|force-recreate|scale web=3))*|start|stop|restart|pull)((?: \w[\w-]*)*)$/);
    if (change) return () => {
      const [,op,names] = change;
      const targets = names ? names.trim().split(' ') : [...services];
      for (const s of targets) if (!services.includes(s)) return fail('no such service: ' + s);
      if (!services.includes('web') && op.includes('--scale')) return fail('no such service: web');
      if (op.includes('--scale')) return fail('Error response from daemon: Bind for 127.0.0.1:4000 failed: port is already allocated');
      if (services.includes('db') && op.startsWith('up') && targets.includes(main) && !targets.includes('db') && !op.includes('--no-deps')) targets.unshift('db');
      if (!op.startsWith('up') && op !== 'pull') {
        for (const s of targets) if (!containers.has(s)) return fail('service "' + s + '" has no container to ' + op);
      }
      const lines = [];
      for (const s of targets) {
        if (op === 'pull') { images.add(imageOf(s)); lines.push(' ✔ ' + s + ' Pulled'); continue; }
        const c = containers.get(s);
        let state = 'Started';
        const changed = !sameConfig(c?.worker,worker) || (orders && s === 'web' && c?.pids !== webPids);
        if (!c || op.includes('--force-recreate') || (op.startsWith('up') && changed)) {
          create(s);
          if (c) state = 'Recreated';
        } else if (op === 'stop') { c.running = false; state = 'Stopped'; }
        else if (op === 'restart' || !c.running) { c.running = true; c.logs.push(log(s)); }
        else state = 'Running';
        lines.push(' ✔ Container ' + nameOf(s) + ' ' + (op.includes('--wait') ? 'Healthy' : state));
      }
      return lines.join('\n');
    };
    const logs = args.match(/^logs(?: (?:-f|--tail[= ]\d+|[a-z][\w-]*))*$/);
    if (logs) return () => {
      const service = args.replace(/ --tail[= ]\d+| -f/g,'').slice(5);
      if (service && !services.includes(service)) return fail('no such service: ' + service);
      const tail = Number(args.match(/--tail[= ](\d+)/)?.[1] ?? Infinity);
      return [...containers].filter(([s]) => !service || service === s).flatMap(([s,c]) =>
        (tail ? c.logs.slice(-tail) : []).map(line => (worker ? nameOf(s) : s + '-1') + '  | ' + line)).join('\n');
    };
    if (args === 'top') return () => [...containers].filter(([,c]) => c.running).map(([s]) =>
      nameOf(s) + '\nUID    PID   CMD\n' + (s === 'db' || s === 'postgres' ? '999    2421  postgres' :
        '1001   ' + (s === 'proxy' ? 2423 : 2422) + '  /app/' + s)).join('\n');
    const exec = args.match(/^exec (web|api|db|worker|proxy|postgres) (env|ping db|nc -zv db 5432|getent hosts db|id)$/);
    if (exec) return () => {
      const [,s,what] = exec;
      if (!services.includes(s)) return fail('no such service: ' + s);
      if (!containers.get(s)?.running) return fail('service "' + s + '" is not running');
      if (what === 'env') return 'HOSTNAME=' + containers.get(s)!.id + '\nPATH=/usr/local/bin:/usr/bin:/bin';
      if (what === 'id') return s === 'db' || s === 'postgres' ? 'uid=999(postgres) gid=999(postgres)' : 'uid=1001(app) gid=1001(app)';
      if (!containers.get('db')?.running) return fail('db: Name or service not known');
      if (what === 'ping db') return 'PING db (172.18.0.2): 56 data bytes\n64 bytes from 172.18.0.2: seq=0 ttl=64 time=0.105 ms';
      return what === 'getent hosts db' ? '172.18.0.2 db' : 'db (172.18.0.2:5432) open';
    };
  }

  function addressOf(service: string, net: string) {
    if (shop) return (net === 'shop_backend' ? '172.19.0.' : '172.18.0.') + (service === 'api' ? '3' : '2');
    return service === 'db' || worker ? '172.18.0.2' : '172.18.0.3';
  }
  function endpoints(net: string) {
    return [...containers].filter(([s,c]) => c.running && member(s,net));
  }
  function attached(service: string, c: Container) {
    return Object.fromEntries(projectNetworks.filter(net => member(service,net))
      .map(net => [net,{IPAddress:c.running ? addressOf(service,net) : ''}]));
  }

  function findContainer(target: string) {
    return [...containers].find(([s,c]) => nameOf(s) === target || c.id === target ||
      (c.running && target === '"$(docker compose ps -q ' + s + ')"'));
  }

  // Accept only literal field selectors. Never execute Go templates or jq programs.
  function inspect(cmd: string): Action | undefined {
    const direct = cmd.match(/^docker inspect (?:(?:-f|--format) ('[^']+'|"\$(?:BEFORE|AFTER|PORT)_FMT") )?([\w.-]+|"\$\(docker compose ps -q (?:db|web|api|worker|postgres|proxy)\)")$/);
    const trailing = worker ? cmd.match(/^docker inspect ([\w.-]+) (?:-f|--format) ('[^']+')$/) : undefined;
    const limits = worker && cmd === 'docker inspect report-worker | jq -r -f limits.jq';
    const target = direct?.[2] ?? trailing?.[1] ?? (limits ? 'report-worker' : undefined);
    if (!target) return;
    const template = direct?.[1] ?? trailing?.[2];
    const variable = template?.startsWith('"$') ? template.slice(2,-1) : undefined;
    const valid = (format: string) => format.startsWith('{{') && format.endsWith('}}') &&
      format.slice(2,-2).split('}} {{').every(key =>
        /^(?:json \.HostConfig\.(?:LogConfig|PortBindings)|\.State\.(?:Running|Status))$/.test(key) ||
        (orders && (key === '.HostConfig.PidsLimit' || key === '.Config.Image')) ||
        (worker && /^(?:\.Config\.User|\.HostConfig\.(?:NetworkMode|Privileged|ReadonlyRootfs|NanoCpus|Memory|PidsLimit)|json \.HostConfig\.(?:CapDrop|SecurityOpt))$/.test(key)));
    if (variable && !(variable === 'PORT_FMT' ? shop : worker)) return;
    if (template && !variable && !valid(template.slice(1,-1))) return;
    return () => {
      const pair = findContainer(target);
      if (!pair) return fail('Error: No such object: ' + target);
      const [s,c] = pair;
      const state = { Status:c.running ? 'running' : 'exited', Running:c.running };
      const config = { Image:c.image, ...(c.worker && { User:'1001:1001' }) };
      const host = { ...(orders && {PidsLimit:c.pids ?? null}), LogConfig:{Type:'json-file', Config:c.options}, PortBindings:ports(s,c).bindings,
        ...(c.worker && { NetworkMode:network, Privileged:false, ReadonlyRootfs:true, CapDrop:['ALL'],
          SecurityOpt:['no-new-privileges:true'], NanoCpus:500000000, Memory:536870912, PidsLimit:c.worker.pids }) };
      if (limits) {
        if (!packages.has('jq')) return fail('jq: command not found');
        const filter = fs.fileAction('cat limits.jq','cat limits.jq')!();
        if (typeof filter !== 'string') return fail(filter.text.replace(/^cat:/,'jq:'));
        if (!/^\s*\.\[0\]\.HostConfig\s*\|\s*\[\s*\.NanoCpus\s*,\s*\.Memory\s*,\s*\.PidsLimit\s*\]\s*\|\s*@tsv\s*$/.test(filter))
          return fail('Simülasyon · limits.jq için rehberdeki üç alanı aynı sırayla seç.');
        return [host.NanoCpus,host.Memory,host.PidsLimit].join('\t');
      }
      const data = { Id:c.id, Name:'/' + nameOf(s), State:state, Config:config, HostConfig:host,
        NetworkSettings:{Networks:attached(s,c)} };
      if (!template) return JSON.stringify([data],null,2);
      const format = variable ? variables.get(variable) : template.slice(1,-1);
      if (!format || !valid(format)) return fail('Simülasyon · ' + variable + ' için rehberdeki şablonu tanımla.');
      return format.replace(/\{\{(json )?\.(\w+)\.(\w+)\}\}/g, (_, json, group, key) => {
        const value = Reflect.get(Reflect.get(data,group),key);
        return json ? JSON.stringify(value) : String(value);
      });
    };
  }

  function engine(cmd: string): Action | undefined {
    if (cmd.startsWith('docker run ')) return containerReport(guide,cmd,fs);
    if (security && cmd === 'docker_security_check.sh') return () => {
      if (!containers.get('worker')?.running) return '[docker-audit] Çalışan container yok.';
      return ['Root olarak çalışan container\'lar','report-worker: user=1001:1001','Privileged container kontrolü',
        'Docker socket mount kontrolü','Limit ve host network kontrolü','Kontrol tamamlandı'].map(l => '[docker-audit] ' + l).join('\n');
    };
    if (security && (cmd === 'docker pull randomuser/nginx-super' || cmd === 'docker pull bitnami/nginx'))
      return () => guard('Bu alıştırmada etiketsiz imaj çekilmez. Yayıncıyı doğrula ve sürümü sabitle.');
    if (maintenance && cmd === 'docker exec web-maint-1 dpkg --version') return () => {
      const c = containers.get('web');
      if (!c) return fail('Error response from daemon: No such container: web-maint-1');
      if (!c.running) return fail('Error response from daemon: container ' + c.id + ' is not running');
      return 'Debian dpkg package management program version 1.22.6 (amd64).';
    };
    if (shop && cmd === 'docker network inspect -f "$NET_FMT" shop_frontend shop_backend') return () => {
      if (variables.get('NET_FMT') !== '{{.Name}} internal={{.Internal}}{{range .Containers}} {{.Name}}{{end}}')
        return fail('Simülasyon · Önce rehberdeki NET_FMT şablonunu tanımla.');
      for (const net of projectNetworks) if (!networks.has(net)) return fail('Error: No such network: ' + net);
      return projectNetworks.map(net => [net,'internal=' + (net === 'shop_backend'),...endpoints(net).map(([s]) => nameOf(s))].join(' ')).join('\n');
    };
    if (['docker version','docker --version','docker compose version'].includes(cmd)) return () =>
      usingUserStore() ? readings[cmd].replace('default','rootless') : readings[cmd];
    if (cmd === "docker version --format '{{.Server.Version}}'") return () => '28.1.1';
    if (cmd === "docker info --format '{{.DockerRootDir}}'") return dataRoot;
    if (worker && cmd === "docker info --format '{{.SecurityOptions}}'")
      return () => '[name=apparmor name=seccomp,profile=builtin name=cgroupns' +
        (usingUserStore() ? ' name=rootless' : remap ? ' name=userns' : '') + ']';
    if (worker && cmd === "docker exec report-worker grep -E '^(Uid|NoNewPrivs|Seccomp):' /proc/1/status") return () => {
      const c = containers.get('worker');
      if (!c) return fail('Error response from daemon: No such container: report-worker');
      if (!c.running) return fail('Error response from daemon: container ' + c.id + ' is not running');
      return 'Uid:\t1001\t1001\t1001\t1001\nNoNewPrivs:\t1\nSeccomp:\t2';
    };
    if (cmd === 'docker info | grep "Docker Root Dir"') return () => ' Docker Root Dir: ' + dataRoot();
    if (cmd === "docker info | grep -E 'Logging Driver|Live Restore Enabled'")
      return () => ' Logging Driver: json-file\n Live Restore Enabled: ' + (!usingUserStore() && live);
    if (guide === 'security/apparmor' && cmd === "docker ps -q | xargs -r docker inspect --format '{{.Name}} -> {{.AppArmorProfile}}'")
      return () => [...containers].filter(([,c]) => c.running).map(([s]) => '/' + nameOf(s) + ' -> docker-default').join('\n');
    if (cmd.startsWith('docker compose ')) return compose(cmd);
    const ps = cmd.match(/^docker ps( -a)?( -q)?(?: --no-trunc)?(?: --format 'table (\{\{\.(?:Names|Image|Status|Ports)\}\}(?:\\t\{\{\.(?:Names|Image|Status|Ports)\}\})*)')?$/);
    if (ps) return () => {
      const rows = [...containers].filter(([,c]) => c.running || ps[1]);
      if (ps[2]) return rows.map(([,c]) => c.id).join('\n');
      const keys = ps[3]?.split('\\t').map(k => k.slice(3,-2)) ?? ['Container ID','Image','Status','Ports','Names'];
      const table = [keys.map(k => k.toUpperCase()), ...rows.map(([s,c]) => {
        const data: Record<string,string> = { 'Container ID':c.id, Image:c.image, Status:status(c), Ports:c.running ? ports(s,c).display : '', Names:nameOf(s) };
        return keys.map(k => data[k]);
      })];
      const widths = keys.map((_,i) => Math.max(...table.map(row => row[i].length)));
      return table.map(row => row.map((v,i) => v.padEnd(widths[i])).join('   ').trimEnd()).join('\n');
    };
    if (cmd === 'docker container prune -f') return () => {
      const deleted = [];
      for (const [s,c] of containers) if (!c.running) { containers.delete(s); deleted.push(c.id); }
      return deleted.length ? 'Deleted Containers:\n' + deleted.join('\n') : 'Total reclaimed space: 0B';
    };
    if (cmd === 'docker network ls') return () => ['NETWORK ID     NAME              DRIVER    SCOPE',
      ...[...networks].map((n,i) => (i+1).toString(16).padStart(12,'0') + '   ' + n.padEnd(18) +
        (n === 'none' ? 'null' : n === 'host' ? 'host' : 'bridge').padEnd(10) + 'local')].join('\n');
    if (cmd === 'docker volume ls -q') return () => [...volumes].join('\n');
    if (cmd === 'docker volume ls') return () => ['DRIVER    VOLUME NAME', ...[...volumes].map(v => 'local     ' + v)].join('\n');
    const detail = cmd.match(/^docker inspect ([\w.-]+) \| grep -A (?:10 Health|20 Networks)$/);
    if (detail) return () => {
      const pair = findContainer(detail[1]);
      if (!pair) return fail('Error: No such object: ' + detail[1]);
      const [service,c] = pair;
      return JSON.stringify(cmd.endsWith('Health') ? { Health:{Status:c.running ? 'healthy' : 'unhealthy'} } :
        { Networks:attached(service,c) },null,2);
    };
    if (cmd.startsWith('docker inspect ')) return inspect(cmd);
    const resource = cmd.match(/^docker (network|volume) (create|inspect|rm) ([\w.-]+)$/);
    if (resource) return () => {
      const [,kind,op,n] = resource;
      const net = kind === 'network', names = net ? networks : volumes;
      if (op === 'create') {
        if (net && names.has(n)) return fail('Error response from daemon: network with name ' + n + ' already exists');
        if (net && shop && projectNetworks.includes(n)) return fail('Simülasyon · shop ağlarını docker compose up -d ile oluştur.');
        names.add(n);
        return net ? names.size.toString(16).padStart(12,'0') : n;
      }
      if (!names.has(n)) return fail('Error response from daemon: ' + kind + ' ' + n + ' not found');
      if (op === 'rm') {
        if (['bridge','host','none'].includes(n) || (net && [...containers.keys()].some(s => member(s,n))) || (n === 'orders_pgdata' && containers.has('db')))
          return fail('Error response from daemon: ' + kind + ' is in use');
        names.delete(n);
        return n;
      }
      return JSON.stringify([{ Name:n, Driver:net ? (n === 'host' ? 'host' : n === 'none' ? 'null' : 'bridge') : 'local',
        ...(net ? { Internal:shop && n === 'shop_backend', Containers:Object.fromEntries(endpoints(n).map(([s,c]) => [c.id,{Name:nameOf(s)}])) }
          : { Mountpoint:dataRoot() + '/volumes/' + n + '/_data' }) }],null,2);
    };
    if (/^docker (?:stats(?: --no-stream| \$\(docker compose ps -q\))?)$/.test(cmd)) return () =>
      ['CONTAINER ID   NAME            CPU %    MEM USAGE / LIMIT', ...[...containers].filter(([,c]) => c.running)
        .map(([s,c]) => c.id + '   ' + nameOf(s).padEnd(16) + (s === 'db' ? '0.32%    112MiB / 1GiB' : '0.11%    48MiB / 512MiB'))].join('\n');
    if (cmd === 'docker system df' || cmd === 'docker system df -v') return () => {
      const active = [...containers.values()].filter(c => c.running).length;
      const rows = ['TYPE            TOTAL     ACTIVE', 'Images          ' + images.size + '         ' + containers.size,
        'Containers      ' + containers.size + '         ' + active, 'Local Volumes   ' + volumes.size + '         ' + Number(containers.has('db'))];
      if (cmd.endsWith(' -v')) rows.push('', 'CONTAINER ID   IMAGE           STATUS', ...[...containers.values()].map(c => c.id + '   ' + c.image.padEnd(16) + status(c)));
      return rows.join('\n');
    };
    if (['docker images','docker image ls'].includes(cmd)) return () => ['REPOSITORY        TAG',
      ...[...images].map(image => image.split(':')[0].padEnd(18) + image.split(':')[1])].join('\n');
    const pull = cmd.match(/^docker pull (postgres:(?:15|16)-alpine|mariadb:11\.4|nginx:(?:1\.28\.0-)?alpine)$/);
    if (pull) return () => {
      const known = images.has(pull[1]);
      images.add(pull[1]);
      return 'Status: ' + (known ? 'Image is up to date for ' : 'Downloaded newer image for ') + pull[1];
    };
    const port = worker && cmd.match(/^docker port ([\w.-]+) (\d{1,5})(?:\/tcp)?$/);
    if (port) return () => {
      const pair = findContainer(port[1]);
      if (!pair) return fail('Error response from daemon: No such container: ' + port[1]);
      const mapping = ports(...pair);
      if (!pair[1].running || !mapping.address || mapping.port !== port[2] + '/tcp')
        return fail("Error: No public port '" + port[2] + "/tcp' published for " + port[1]);
      return mapping.address;
    };
    const item = cmd.match(/^docker (start|stop|restart|rm(?: -f)?|logs(?: --tail \d+)?|port) ([\w.-]+|"\$\(docker compose ps -q (?:db|web|api|worker)\)")$/);
    if (item) return () => {
      const [,op,target] = item;
      const pair = findContainer(target);
      if (!pair) return fail('Error response from daemon: No such container: ' + target);
      const [s,c] = pair;
      if (op.startsWith('logs')) {
        const n = Number(op.split(' ')[2] ?? Infinity);
        return n ? c.logs.slice(-n).join('\n') : '';
      }
      if (op === 'port') {
        const mapping = ports(s,c);
        if (shop && s === 'proxy' && c.running) return '8080/tcp -> 0.0.0.0:80\n8443/tcp -> 0.0.0.0:443';
        return c.running && mapping.address ? mapping.port + ' -> ' + mapping.address : '';
      }
      if (op.startsWith('rm')) {
        if (c.running && op !== 'rm -f') return fail('Error response from daemon: container is running');
        containers.delete(s);
      } else {
        if (op === 'restart' || (op === 'start' && !c.running)) c.logs.push(log(s));
        c.running = op !== 'stop';
      }
      return nameOf(s);
    };
  }
  function action(raw: string, cmd: string): Action | undefined {
    if (guide === 'security/apparmor' && raw === 'test -x ' + bench +
        ' && (cd /opt/security-tools/docker-bench-security && sudo ./docker-bench-security.sh -c check_5_1)') return () => {
      const check = fs.fileAction(raw,'test -x ' + bench)!();
      if (typeof check !== 'string') return check;
      if (files.get(bench) !== marker || fs.entries.get(bench)?.owner !== 'root') return guard('Docker Bench örneği değişmiş.');
      if (fs.user() !== 'root' && !fs.member(fs.user(),'sudo')) return fail('Permission denied');
      if (!running.has('docker') || !packages.has('docker-ce-cli')) return fail('Cannot connect to the Docker daemon');
      return [...containers].filter(([,c]) => c.running).map(([s]) => '[PASS] 5.1 · ' + nameOf(s) + ' · docker-default').join('\n') ||
        '[INFO] 5.1 · Çalışan container yok.';
    };
    const step = engine(cmd);
    if (!step) return setup(raw,cmd);
    return () => {
      if (cmd === 'docker_security_check.sh') {
        const path = '/usr/local/bin/' + cmd;
        const check = fs.fileAction(raw,'test -x ' + path)!();
        if (typeof check !== 'string') return check;
        const content = fs.fileAction(raw,'cat ' + path)!();
        if (typeof content !== 'string') return content;
        // Expressive Code can insert another newline for an empty display row.
        const normalize = (s: string) => s.trim().replace(/\r/g,'').replace(/\n+/g,'\n');
        if (!auditScript || normalize(content) !== normalize(auditScript))
          return guard('Yalnız rehberdeki docker_security_check.sh içeriği desteklenir.');
      }
      if (!packages.has('docker-ce-cli')) return fail('docker: command not found');
      const compose = cmd.startsWith('docker compose ');
      if (cmd === 'docker compose version' && !packages.has('docker-compose-plugin')) return fail("docker: 'compose' is not a docker command.");
      if (cmd === 'docker --version' || cmd === 'docker compose version') return step();
      if (compose || cmd.includes('$(docker compose ps -q')) {
        if (!packages.has('docker-compose-plugin')) return fail("docker: 'compose' is not a docker command.");
        const error = validate(raw);
        if (error) return fail(error);
        if (cmd.startsWith('docker compose config')) return step();
      }
      const actor = fs.actor(raw);
      if (security && actor === 'ops' && (userStore || variables.get('DOCKER_HOST') === userSocket)) {
        if (!userStore || !userActive) return fail('Cannot connect to the Docker daemon at ' + userSocket);
        // A CLI call targets one daemon. Host service operations always use the system store.
        ({ containers, images, networks, volumes } = userStore);
        try { return step(); }
        finally { ({ containers, images, networks, volumes } = stores.get(root)!); }
      }
      if (actor !== 'root' && !fs.member(actor,'docker')) return fail('permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock');
      if (!running.has('docker')) return fail('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?');
      return step();
    };
  }
  function stop() {
    if (!live) for (const c of containers.values()) c.running = false;
  }
  return { action, load, stop, updateIndex, available: () => !!indexed && indexed === files.get(source)?.trim(),
    serving: (name: string) => !!containers.get(name)?.running && (live || running.has('docker')),
    online: () => !!containers.get(main)?.running && (live || running.has('docker')) };
}
