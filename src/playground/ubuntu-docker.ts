import { parseDocument } from 'yaml';
import { fail, type Output } from './labs/common.ts';
import { readings } from './ubuntu-outputs.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Container = { id: string; running: boolean; image: string; logs: string[]; options: Record<string,string> };
type Action = () => string | Output;
const daemon = '/etc/docker/daemon.json';
const source = '/etc/apt/sources.list.d/docker.list';
const keyDir = '/etc/apt/keyrings/';
const trainingKey = 'SIMULATED DOCKER PUBLIC KEY\n';
export const dockerPackages = ['docker-ce','docker-ce-cli','containerd.io','docker-buildx-plugin','docker-compose-plugin'];

export function dockerSession(guide: string, files: Map<string,string>, fs: ReturnType<typeof linuxFiles>,
  packages: Set<string>, running: Set<string>) {
  const main = guide === 'how-to/docker' ? 'api' : 'web';
  const project = fs.cwd() + '/compose.yaml';
  const initial = 'services:\n  ' + main + ':\n    image: orders-' + main + ':1.4\n' +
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
  let indexed = '';
  const nameOf = (service: string) => 'orders-' + service + '-1';
  const imageOf = (service: string) => service === 'db' ? 'postgres:16' : 'orders-' + main + ':1.4';
  const portOf = (service: string) => service === 'db' ? '5432/tcp' : '127.0.0.1:4000->8080/tcp';
  const status = (c: Container) => c.running ? 'Up 1 minute (healthy)' : 'Exited (0)';
  const log = (service: string) => service === 'db' ? 'database system is ready to accept connections' : 'Listening on http://0.0.0.0:8080';
  function create(service: string) {
    networks.add('orders_default');
    if (service === 'db') volumes.add('orders_pgdata');
    const image = imageOf(service);
    images.add(image);
    containers.set(service, { id: (nextId++).toString(16).padStart(12,'0'), running:true, image, logs:[log(service)], options });
  }
  function config() {
    try {
      const value = JSON.parse(files.get(daemon) ?? '{}');
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      if (Object.keys(value).some(key => !['data-root', 'log-driver', 'log-opts', 'live-restore', 'no-new-privileges', 'icc'].includes(key))) return;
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
    root = value['data-root'] ?? '/var/lib/docker';
    if (!stores.has(root)) stores.set(root,storage());
    ({ containers, images, networks, volumes } = stores.get(root)!);
    options = value['log-opts'] ?? {};
    live = value['live-restore'] ?? false;
    return true;
  }
  if (running.has('docker')) {
    load();
    create('db');
    create(main);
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
  // Only the example two-service project is modeled. Never apply arbitrary YAML.
  function validate() {
    if (!underProject() || !files.has(project)) return 'no configuration file provided: not found';
    try {
      if (files.get(project) === initial && !files.get(project.replace('compose.yaml','compose.override.yaml'))?.trim()) return '';
      const doc = parseDocument(files.get(project)!);
      if (doc.errors.length || doc.warnings.length) return 'yaml: ' + (doc.errors[0] ?? doc.warnings[0]).message;
      const model = doc.toJS({ maxAliasCount: 0 });
      if (!model?.services || typeof model.services !== 'object') return 'services must be a mapping';
      if (JSON.stringify(model) !== JSON.stringify(parseDocument(initial).toJS()) ||
          files.get(project.replace('compose.yaml','compose.override.yaml'))?.trim())
        return 'Simülasyon yalnız orders projesinin örnek servislerini destekliyor.';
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
      return () => args === 'config' ? 'name: orders\n' + files.get(project) : args.endsWith('--services') ? main + '\ndb' : '';
    const ps = args.match(/^ps( -a| --all| --services| -q)?(?: ([\w-]+))?$/);
    if (ps) return () => {
      const [,flag,service] = ps;
      if (service && ![main,'db'].includes(service)) return fail('no such service: ' + service);
      const rows = [...containers].filter(([s,c]) => (!service || service === s) && (c.running || flag === ' -a' || flag === ' --all'));
      if (flag === ' --services' || flag === ' -q') return rows.map(([s,c]) => flag === ' -q' ? c.id : s).join('\n');
      return ['NAME            IMAGE             SERVICE    STATUS                   PORTS', ...rows.map(([s,c]) =>
        nameOf(s).padEnd(16) + c.image.padEnd(18) + s.padEnd(11) + status(c).padEnd(25) + (c.running ? portOf(s) : ''))].join('\n');
    };
    if (/^down(?: -v| --volumes| --remove-orphans| --rmi all)?$/.test(args)) return () => {
      const lines = [...containers.keys()].map(s => ' ✔ Container ' + nameOf(s) + ' Removed');
      containers.clear();
      if (networks.delete('orders_default')) lines.push(' ✔ Network orders_default Removed');
      if ((args.endsWith(' -v') || args.endsWith('--volumes')) && volumes.delete('orders_pgdata')) lines.push(' ✔ Volume orders_pgdata Removed');
      if (args.endsWith('--rmi all')) for (const s of [main,'db']) if (images.delete(imageOf(s))) lines.push(' ✔ Image ' + imageOf(s) + ' Removed');
      return lines.join('\n');
    };
    const change = args.match(/^(up -d(?: --(?:no-deps|wait|build|force-recreate|scale web=3))*|start|stop|restart|pull)((?: \w[\w-]*)*)$/);
    if (change) return () => {
      const [,op,names] = change;
      const targets = names ? names.trim().split(' ') : ['db',main];
      for (const s of targets) if (![main,'db'].includes(s)) return fail('no such service: ' + s);
      if (op.includes('--scale')) return fail('Error response from daemon: Bind for 127.0.0.1:4000 failed: port is already allocated');
      if (op.startsWith('up') && targets.includes(main) && !targets.includes('db') && !op.includes('--no-deps')) targets.unshift('db');
      if (!op.startsWith('up') && op !== 'pull') {
        for (const s of targets) if (!containers.has(s)) return fail('service "' + s + '" has no container to ' + op);
      }
      const lines = [];
      for (const s of targets) {
        if (op === 'pull') { images.add(imageOf(s)); lines.push(' ✔ ' + s + ' Pulled'); continue; }
        const c = containers.get(s);
        let state = 'Started';
        if (!c || op.includes('--force-recreate')) create(s);
        else if (op === 'stop') { c.running = false; state = 'Stopped'; }
        else if (op === 'restart' || !c.running) { c.running = true; c.logs.push(log(s)); }
        else state = 'Running';
        lines.push(' ✔ Container ' + nameOf(s) + ' ' + (op.includes('--wait') ? 'Healthy' : state));
      }
      return lines.join('\n');
    };
    const logs = args.match(/^logs(?: (?:-f|--tail[= ]\d+|[a-z][\w-]*))*$/);
    if (logs) return () => {
      const service = args.replace(/ --tail[= ]\d+| -f/g,'').slice(5);
      if (service && ![main,'db'].includes(service)) return fail('no such service: ' + service);
      const tail = Number(args.match(/--tail[= ](\d+)/)?.[1] ?? Infinity);
      return [...containers].filter(([s]) => !service || service === s).flatMap(([s,c]) =>
        (tail ? c.logs.slice(-tail) : []).map(line => s + '-1  | ' + line)).join('\n');
    };
    if (args === 'top') return () => [...containers].filter(([,c]) => c.running).map(([s]) =>
      nameOf(s) + '\nUID    PID   CMD\n' + (s === 'db' ? '999    2421  postgres' : '1001   2422  /app/' + s)).join('\n');
    const exec = args.match(/^exec (web|api|db) (env|ping db|nc -zv db 5432|getent hosts db|id)$/);
    if (exec) return () => {
      const [,s,what] = exec;
      if (!containers.get(s)?.running) return fail('service "' + s + '" is not running');
      if (what === 'env') return 'HOSTNAME=' + containers.get(s)!.id + '\nPATH=/usr/local/bin:/usr/bin:/bin';
      if (what === 'id') return s === 'db' ? 'uid=999(postgres) gid=999(postgres)' : 'uid=1001(app) gid=1001(app)';
      if (!containers.get('db')?.running) return fail('db: Name or service not known');
      if (what === 'ping db') return 'PING db (172.18.0.2): 56 data bytes\n64 bytes from 172.18.0.2: seq=0 ttl=64 time=0.105 ms';
      return what === 'getent hosts db' ? '172.18.0.2 db' : 'db (172.18.0.2:5432) open';
    };
  }

  function engine(cmd: string): Action | undefined {
    if (['docker version','docker --version','docker compose version'].includes(cmd)) return () => readings[cmd];
    if (cmd === "docker version --format '{{.Server.Version}}'") return () => '28.1.1';
    if (cmd === "docker info --format '{{.DockerRootDir}}'") return () => root;
    if (cmd === 'docker info | grep "Docker Root Dir"') return () => ' Docker Root Dir: ' + root;
    if (cmd === "docker info | grep -E 'Logging Driver|Live Restore Enabled'")
      return () => ' Logging Driver: json-file\n Live Restore Enabled: ' + live;
    if (cmd.startsWith('docker compose ')) return compose(cmd);
    const ps = cmd.match(/^docker ps( -a)?( -q)?(?: --no-trunc)?(?: --format 'table (\{\{\.(?:Names|Image|Status|Ports)\}\}(?:\\t\{\{\.(?:Names|Image|Status|Ports)\}\})*)')?$/);
    if (ps) return () => {
      const rows = [...containers].filter(([,c]) => c.running || ps[1]);
      if (ps[2]) return rows.map(([,c]) => c.id).join('\n');
      const keys = ps[3]?.split('\\t').map(k => k.slice(3,-2)) ?? ['Container ID','Image','Status','Ports','Names'];
      const table = [keys.map(k => k.toUpperCase()), ...rows.map(([s,c]) => {
        const data: Record<string,string> = { 'Container ID':c.id, Image:c.image, Status:status(c), Ports:c.running ? portOf(s) : '', Names:nameOf(s) };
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
    if (cmd === 'docker volume ls') return () => ['DRIVER    VOLUME NAME', ...[...volumes].map(v => 'local     ' + v)].join('\n');
    const detail = cmd.match(/^docker inspect ([\w.-]+) \| grep -A (?:10 Health|20 Networks)$/);
    if (detail) return () => {
      const pair = [...containers].find(([s,c]) => nameOf(s) === detail[1] || c.id === detail[1]);
      if (!pair) return fail('Error: No such object: ' + detail[1]);
      const [service,c] = pair;
      return JSON.stringify(cmd.endsWith('Health') ? { Health:{Status:c.running ? 'healthy' : 'unhealthy'} } :
        { Networks:{orders_default:{IPAddress:c.running ? service === 'db' ? '172.18.0.2' : '172.18.0.3' : ''}} },null,2);
    };
    const resource = cmd.match(/^docker (network|volume) (create|inspect|rm) ([\w.-]+)$/);
    if (resource) return () => {
      const [,kind,op,n] = resource;
      const net = kind === 'network', names = net ? networks : volumes;
      if (op === 'create') {
        if (net && names.has(n)) return fail('Error response from daemon: network with name ' + n + ' already exists');
        names.add(n);
        return net ? names.size.toString(16).padStart(12,'0') : n;
      }
      if (!names.has(n)) return fail('Error response from daemon: ' + kind + ' ' + n + ' not found');
      if (op === 'rm') {
        if (['bridge','host','none'].includes(n) || (n === 'orders_default' && containers.size) || (n === 'orders_pgdata' && containers.has('db')))
          return fail('Error response from daemon: ' + kind + ' is in use');
        names.delete(n);
        return n;
      }
      return JSON.stringify([{ Name:n, Driver:net ? (n === 'host' ? 'host' : n === 'none' ? 'null' : 'bridge') : 'local',
        ...(net ? { Containers:n === 'orders_default' ? Object.fromEntries([...containers].filter(([,c]) => c.running).map(([s,c]) => [c.id,{Name:nameOf(s)}])) : {} }
          : { Mountpoint:root + '/volumes/' + n + '/_data' }) }],null,2);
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
    const pull = cmd.match(/^docker pull (postgres:(?:15|16)-alpine|mariadb:11\.4|nginx:alpine)$/);
    if (pull) return () => {
      const known = images.has(pull[1]);
      images.add(pull[1]);
      return 'Status: ' + (known ? 'Image is up to date for ' : 'Downloaded newer image for ') + pull[1];
    };
    const item = cmd.match(/^docker (start|stop|restart|rm(?: -f)?|logs(?: --tail \d+)?|port|inspect(?: -f '(?:\{\{json \.HostConfig\.(?:LogConfig|PortBindings)\}\}|\{\{\.State\.(?:Status|Running)\}\})')?) ([\w.-]+|"\$\(docker compose ps -q (?:db|web|api)\)")$/);
    if (item) return () => {
      const [,op,target] = item;
      const pair = [...containers].find(([s,c]) => nameOf(s) === target || c.id === target || (c.running && target === '"$(docker compose ps -q ' + s + ')"'));
      if (!pair) return fail('Error response from daemon: No such container: ' + target);
      const [s,c] = pair;
      if (op.startsWith('logs')) {
        const n = Number(op.split(' ')[2] ?? Infinity);
        return n ? c.logs.slice(-n).join('\n') : '';
      }
      if (op.startsWith('inspect')) {
        const bindings = s === 'db' ? {} : { '8080/tcp': [{HostIp:'127.0.0.1',HostPort:'4000'}] };
        const logConfig = { Type:'json-file', Config:c.options };
        const state = { Status:c.running ? 'running' : 'exited', Running:c.running };
        if (op.includes('LogConfig')) return JSON.stringify(logConfig);
        if (op.includes('PortBindings')) return JSON.stringify(bindings);
        if (op.includes('.State.')) return op.includes('Running') ? String(c.running) : state.Status;
        return JSON.stringify([{ Id:c.id, Name:'/' + nameOf(s), State:state, Config:{Image:c.image}, HostConfig:{ LogConfig:logConfig, PortBindings:bindings } }],null,2);
      }
      if (op === 'port') return c.running && s !== 'db' ? '8080/tcp -> 127.0.0.1:4000' : '';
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
    const step = engine(cmd);
    if (!step) return setup(raw,cmd);
    return () => {
      if (!packages.has('docker-ce-cli')) return fail('docker: command not found');
      const compose = cmd.startsWith('docker compose ');
      if (cmd === 'docker compose version' && !packages.has('docker-compose-plugin')) return fail("docker: 'compose' is not a docker command.");
      if (cmd === 'docker --version' || cmd === 'docker compose version') return step();
      if (compose || cmd.includes('$(docker compose ps -q')) {
        if (!packages.has('docker-compose-plugin')) return fail("docker: 'compose' is not a docker command.");
        const error = validate();
        if (error) return fail(error);
        if (cmd.startsWith('docker compose config')) return step();
      }
      const actor = fs.actor(raw);
      if (actor !== 'root' && !fs.member(actor,'docker')) return fail('permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock');
      if (!running.has('docker')) return fail('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?');
      return step();
    };
  }
  function stop() {
    if (!live) for (const c of containers.values()) c.running = false;
  }
  return { action, load, stop, updateIndex, available: () => !!indexed && indexed === files.get(source)?.trim(),
    online: () => !!containers.get(main)?.running && (live || running.has('docker')) };
}
