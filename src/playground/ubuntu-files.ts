import { fail, type Output } from './labs/common.ts';
import { readings } from './ubuntu-outputs.ts';

type Account = { uid: number; home: string; shell: string; groups: Set<string>; locked: boolean; expired: boolean };
type Entry = {
  dir: boolean; owner: string; group: string; mode: number;
  acl?: Map<string,number>; defaults?: Map<string,number>; defaultMode?: number;
};
type Action = () => string | Output;
const parent = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
const leaf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const under = (path: string, dir: string) => path === dir || path.startsWith(dir === '/' ? '/' : dir + '/');
const pathWord = /^(?:~\/|\$HOME\/|\/)?[\w.][\w./-]*$|^[/~]$/;
const bits = ['---','--x','-w-','-wx','r--','r-x','rw-','rwx'];
function permissions(entry: Entry) {
  let result = entry.dir ? 'd' : '-';
  for (const shift of [6, 3, 0]) {
    const rwx = bits[(entry.mode >> shift) & 7];
    const special = shift === 0 ? 't' : 's';
    result += entry.mode & (0o1000 << (shift / 3)) ?
      rwx.slice(0, 2) + (rwx.endsWith('x') ? special : special.toUpperCase()) : rwx;
  }
  return result;
}

function chmod(mode: number, change: string, mask: number) {
  if (/^[0-7]{3,4}$/.test(change)) return parseInt(change, 8);
  for (const clause of change.split(',')) {
    const [, who, op, flags] = clause.match(/^([ugoa]*)([-+=])([rwxst]*)$/)!;
    const classes = !who || who.includes('a') ? 'ugo' : who;
    for (const [index, name] of ['o', 'g', 'u'].entries()) {
      if (!classes.includes(name)) continue;
      const special = 0o1000 << index;
      const allowed = ((7 << (index * 3)) & (who ? 0o777 : ~mask)) | special;
      const add = (Number(flags.includes('r')) * 4 + Number(flags.includes('w')) * 2 + Number(flags.includes('x'))) << (index * 3);
      const set = (add | (flags.includes(index ? 's' : 't') ? special : 0)) & allowed;
      if (op === '=') mode &= ~allowed;
      mode = op === '-' ? mode & ~set : mode | set;
    }
  }
  return mode;
}

export function linuxFiles(guide: string, files: Map<string, string>) {
  const users = new Map<string, Account>();
  const groups = new Map([['adm', 4], ['sudo', 27], ['releases', 1100], ['developers', 1101]]);
  const entries = new Map<string, Entry>();
  let uid = 1001, systemId = 998, gid = 1102, mask = 0o022;
  function account(name: string, id: number, extra: string[] = [], shell = '/bin/bash', home = '/home/' + name) {
    groups.set(name, id);
    users.set(name, { uid: id, home, shell, groups: new Set(extra), locked: shell.endsWith('nologin'), expired: false });
  }
  account('root', 0, [], '/bin/bash', '/root');
  account('ops', 1000, guide === 'how-to/cloud-init' ? ['sudo'] : ['adm', 'sudo', 'releases']);
  if (guide === 'recipes/postgres' || guide === 'file-templates/postgres') account('postgres', 996, [], '/usr/sbin/nologin', '/var/lib/postgresql');
  account('www-data', 33, [], '/usr/sbin/nologin', '/var/www');
  account('app', 997, [], '/usr/sbin/nologin', '/opt/app');
  const deployerKey = guide === 'security/wireguard' || guide === 'security/auditd';
  if (deployerKey) account('deployer',uid++,['sudo']);
  if (guide === 'security/resource-limits') account('deploy',uid++);
  if (guide === 'security/cowrie-analysis' || guide === 'security/tarpit') account('cowrie',uid++,[],'/usr/sbin/nologin','/var/lib/cowrie');
  if (guide === 'how-to/centralized-logging') account('alloy',996,['adm'],'/usr/sbin/nologin','/var/lib/alloy');
  if (guide === 'how-to/user-management') account('opc', uid++);
  // These chapters begin at the provisioning console and include unprefixed admin commands.
  let user = ['how-to/base-os','how-to/user-management','how-to/package-management'].includes(guide) ? 'root' : 'ops';
  const home = () => users.get(user)!.home;
  let cwd = home();
  const logins: string[] = [], denied: string[] = [];
  const sessions: { user: string; cwd: string }[] = [];
  const member = (name: string, group: string) => name === group || !!users.get(name)?.groups.has(group);
  function resolve(word: string) {
    const path = word.replace(/^(~|\$HOME)(?=\/|$)/, home());
    const parts = path.startsWith('/') ? [] : cwd.split('/').filter(Boolean);
    for (const part of path.split('/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    return '/' + parts.join('/');
  }
  function seed(path: string, mode: number, owner = 'root', content?: string, group = owner) {
    if (path !== '/' && !entries.has(parent(path))) seed(parent(path), 0o755);
    entries.set(path, { owner, group, mode, dir: content === undefined });
    if (content !== undefined) files.set(path, content);
  }
  for (const dir of ['/etc/apt/sources.list.d','/etc/ssh','/etc/systemd/system','/etc/cron.d','/etc/docker',
    '/mnt/blockvolume','/opt/app','/srv','/shared','/usr/local/bin','/usr/local/sbin','/var/www/html','/var/log','/var/backups','/home'])
    seed(dir, 0o755);
  seed('/tmp', 0o1777);
  for (const [name, info] of users) if (info.uid >= 1000 || !info.uid) seed(info.home, info.uid ? 0o750 : 0o700, name);
  if (guide === 'security/trivy') {
    seed('/usr/share/keyrings',0o755);
    seed('/home/ops/ci',0o700,'ops');
  }
  if (guide === 'security/ssh') seed('/etc/systemd/system/ssh.socket.d',0o755);
  if (guide === 'security/auditd') {
    for (const dir of ['/etc/sudoers.d','/etc/ssh/sshd_config.d','/etc/cron.daily','/etc/cron.hourly',
      '/etc/cron.weekly','/etc/cron.monthly','/var/spool/cron/crontabs']) seed(dir,0o755);
    for (const name of ['passwd','group','shadow','gshadow','sudoers','crontab']) seed('/etc/' + name,0o600,'root','');
    seed('/usr/bin/dockerd',0o755,'root','');
  }
  if (['security/auditd','scripts/library/audit','checklists/server-first-setup'].includes(guide))
    seed('/var/run/docker.sock',0o660,'root','','docker');
  for (const [path, content] of files) seed(path, 0o644, path.startsWith('/home/ops/') ? 'ops' : 'root', content);
  function fixture(path: string, content: string, mode = 0o644, owner = 'root') {
    if (!entries.has(path)) seed(path, mode, owner, content);
  }
  fixture('/etc/os-release', readings['cat /etc/os-release'] + '\n');
  fixture('/etc/hosts', '127.0.0.1 localhost\n127.0.1.1 web-01\n');
  fixture('/etc/ssh/sshd_config', 'Port 22\nPermitRootLogin no\n');
  fixture('/usr/bin/passwd', '', 0o4755);
  fixture('/opt/app/start.sh', '#!/bin/sh\nexec /opt/app/portal\n', guide === 'how-to/file-permissions' ? 0o640 : 0o755);
  fixture('/var/www/html/index.html', '<h1>Welcome to nginx!</h1>\n');
  fixture('/var/log/myapp.log', 'Jan 12 09:00:11 web-01 app: Started\n');
  fixture('/var/log/auth.log', '', 0o640);
  for (const name of deployerKey ? ['root','ops','deployer'] : ['root','ops']) {
    const dir = users.get(name)!.home + '/.ssh';
    seed(dir, 0o700, name);
    fixture(dir + '/authorized_keys', 'ssh-ed25519 SIMULATED-PUBLIC-KEY ops@web-01\n', 0o600, name);
  }
  fixture('/home/ops/.bashrc', '', 0o644, 'ops');
  for (const file of ['dosya.txt','file.txt','file','config.txt','secret.txt','secret.key','public.txt','source.txt','script.sh'])
    fixture('/home/ops/' + file, file === 'script.sh' ? '#!/bin/bash\n' : '', 0o644, 'ops');
  for (const dir of ['private_dir','docker-data','docker-volumes','docker-volumes/app']) seed('/home/ops/' + dir, 0o755, 'ops');
  if (guide === 'how-to/file-permissions') {
    fixture('/home/ops/.ssh/id_rsa', '', 0o600, 'ops');
    fixture('/home/ops/.ssh/id_rsa.pub', '', 0o644, 'ops');
  }
  function can(entry: Entry, actor: string, bit: number) {
    if (actor === 'root') return bit !== 1 || entry.dir || !!(entry.mode & 0o111);
    if (actor === entry.owner) return !!(entry.mode & (bit << 6));
    const mask = (entry.mode >> 3) & 7;
    const named = entry.acl?.get('user:' + actor);
    if (named !== undefined) return !!(named & mask & bit);
    let granted = member(actor,entry.group) ? entry.acl?.get('group:') ?? mask : undefined;
    for (const [name,perm] of entry.acl ?? []) {
      if (name.startsWith('group:') && member(actor,name.slice(6))) granted = (granted ?? 0) | perm;
    }
    return !!((granted === undefined ? entry.mode : granted & mask) & bit);
  }
  function aclAction(raw: string, cmd: string): Action | undefined {
    const match = cmd.match(/^(getfacl|setfacl(?: -R| -d)? (?:-b|-x [ug]:[\w.-]+|-m [ug]:[\w.-]+:[rwx-]+)) (\S+)$/);
    if (!match || !pathWord.test(match[2])) return;
    return () => {
      const [,op,word] = match;
      const path = resolve(word), who = actor(raw), entry = entries.get(path);
      const error = access(path,who);
      if (error || !entry) return fail(word + ': ' + (error || 'No such file or directory'));
      if (op === 'getfacl') {
        const lines = ['# file: ' + word, '# owner: ' + entry.owner, '# group: ' + entry.group];
        const render = (prefix: string, acl: Map<string,number> | undefined, mode: number) => {
          const values = new Map([['user:',(mode >> 6) & 7],['group:',(mode >> 3) & 7],['other:',mode & 7]]);
          for (const [key,value] of acl ?? []) values.set(key,value);
          if (acl) values.set('mask:',(mode >> 3) & 7);
          for (const type of ['user','group','mask','other']) {
            for (const [key,value] of values) if (key.startsWith(type + ':')) lines.push(prefix + key + ':' + bits[value]);
          }
        };
        render('',entry.acl,entry.mode);
        if (entry.defaults) render('default:',entry.defaults,entry.defaultMode!);
        return lines.join('\n');
      }
      const defaults = op.includes(' -d ');
      if (defaults && !entry.dir) return fail('setfacl: ' + word + ': Only directories can have default ACLs');
      const [type,name,perms] = op.split(' ').at(-1)!.split(':');
      if (name && !(type === 'u' ? users : groups).has(name)) return fail('setfacl: invalid user or group: ' + name);
      const key = (type === 'u' ? 'user:' : 'group:') + name;
      for (const [p,e] of entries) {
        if (p !== path && !(op.includes(' -R ') && under(p,path))) continue;
        if (who !== 'root' && e.owner !== who) return fail('setfacl: ' + p + ': Operation not permitted');
        const mode = defaults ? e.defaultMode ?? e.mode : e.mode;
        const acl = (defaults ? e.defaults : e.acl) ?? new Map([['group:',(mode >> 3) & 7]]);
        if (op.endsWith(' -b')) {
          e.mode = (mode & ~0o070) | (acl.get('group:')! << 3);
          delete e.acl;
          continue;
        }
        if (!perms) acl.delete(key);
        else acl.set(key, (perms.includes('r') ? 4 : 0) | (perms.includes('w') ? 2 : 0) | (perms.includes('x') ? 1 : 0));
        const union = [...acl.values()].reduce((a,b) => a | b,0);
        const next = (mode & ~0o070) | (union << 3);
        if (defaults) { e.defaults = acl; e.defaultMode = next; }
        else { e.acl = acl; e.mode = next; }
      }
      return '';
    };
  }

  function access(path: string, actor: string) {
    for (let dir = parent(path); ; dir = parent(dir)) {
      const e = entries.get(dir);
      if (!e) return 'No such file or directory';
      if (!e.dir) return 'Not a directory';
      if (!can(e, actor, 1)) return 'Permission denied';
      if (dir === '/') return '';
    }
  }
  function create(path: string, actor: string, dir: boolean, mode?: number) {
    const base = entries.get(parent(path))!;
    const inherit = base.mode & 0o2000;
    const perm = mode ?? ((dir ? 0o777 : 0o666) & (base.defaultMode ?? ~mask));
    seed(path, perm | (dir ? inherit : 0), actor, dir ? undefined : '', inherit ? base.group : actor);
    if (base.defaults) {
      const entry = entries.get(path)!;
      entry.acl = new Map(base.defaults);
      if (dir) { entry.defaults = new Map(base.defaults); entry.defaultMode = base.defaultMode; }
    }
  }
  function write(path: string, actor: string, data: string, append = false, check = false) {
    if (under(path, '/proc/sys')) return fail(path + ': Bu simülasyonda çekirdek ayarları için sysctl kullan.');
    const entry = entries.get(path);
    const error = access(path, actor);
    if (error) return fail(path + ': ' + error);
    if (path === '/etc/passwd' || path === '/etc/group') return fail('Hesapları değiştirmek için kullanıcı ve grup komutlarını kullan.');
    if (entry?.dir) return fail(path + ': Is a directory');
    if (!can(entry ?? entries.get(parent(path))!, actor, 2)) return fail(path + ': Permission denied');
    if (check) return;
    const content = (append ? files.get(path) ?? '' : '') + data;
    if (new TextEncoder().encode(content).length > 65536) return fail('Sanal dosya sınırı 64 KiB.');
    if (!entry) create(path, actor, false);
    files.set(path, content);
  }
  function remove(path: string) {
    entries.delete(path);
    files.delete(path);
  }
  function report(path: string, content: string) {
    const e = entries.get(path);
    if (e && (e.owner !== 'root' || e.dir)) return fail(path + ': Güvenli bir rapor yolu seç.');
    const error = write(path,'root',content);
    if (!error) entries.get(path)!.mode = 0o600;
    return error;
  }
  function actor(raw: string) {
    return raw.startsWith('sudo ') ? raw.match(/^sudo -u ([\w.-]+) /)?.[1] ?? 'root' : user;
  }
  // A saved sshd_config takes effect on reload. Authorized keys are read on each login.
  let loadedSsh = files.get('/etc/ssh/sshd_config') ?? '';
  function keyAllowed(name: string) {
    const info = users.get(name);
    if (!info || name === 'root' || info.shell.endsWith('nologin') || info.expired) return false;
    const dir = info.home + '/.ssh', key = dir + '/authorized_keys';
    const allow = loadedSsh.split('\n').map(line => line.split('#')[0].trim())
      .filter(line => line.startsWith('AllowUsers ')).flatMap(line => line.split(/ +/).slice(1));
    return (!allow.length || allow.includes(name)) && !!files.get(key)?.match(/^ssh-(ed25519|rsa) \S+/m) && [info.home,dir,key].every(path => {
      const e = entries.get(path);
      return e && [name,'root'].includes(e.owner) && !(e.mode & 0o022);
    });
  }
  function accounts(raw: string, cmd: string, host: string): Action | undefined {
    const sudo = cmd.match(/^-l(?: -U ([\w.-]+))?$/);
    if (sudo && raw.startsWith('sudo ')) return () => {
      const name = sudo[1] ?? user;
      if (!users.has(name)) return fail('sudo: unknown user ' + name);
      return name === 'root' || member(name, 'sudo') ? 'User ' + name + ' may run the following commands on ' + host + ':\n    (ALL : ALL) ALL' :
        fail('User ' + name + ' is not allowed to run sudo on ' + host + '.');
    };
    if (cmd === 'cat /etc/passwd' || cmd === 'cat /etc/group') return accounts(raw, 'getent ' + leaf(cmd), host);
    if (cmd === 'last' || cmd === 'lastb') return () => {
      if (cmd === 'lastb' && actor(raw) !== 'root') return fail('lastb: cannot open /var/log/btmp: Permission denied');
      return (cmd === 'last' ? logins : denied).slice().reverse().join('\n');
    };
    if (cmd === 'whoami') return () => actor(raw);
    if (cmd === 'exit') return () => {
      const previous = sessions.pop();
      if (!previous) return fail('Bu simülasyonda ana oturum açık kalır.');
      ({ user, cwd } = previous);
      return 'logout';
    };
    const query = cmd.match(/^(id(?: -(?:nG|Gn|u|g|un|gn|G))?|groups|getent (?:passwd|group)|passwd -S)(?: ([a-z_][\w.-]*))?$/);
    if (query) return () => {
      const [, op, target] = query;
      const name = target ?? actor(raw);
      if (op.startsWith('getent')) {
        const group = op === 'getent group';
        const names = target ? [name] : [...(group ? groups : users).keys()];
        if (target && !(group ? groups : users).has(name)) return fail('getent: ' + name + ' · çıkış kodu 2',2);
        return names.map(n => {
          if (group) return n + ':x:' + groups.get(n) + ':' + [...users].filter(([,u]) => u.groups.has(n)).map(([k]) => k).join(',');
          const u = users.get(n)!;
          return [n,'x',u.uid,groups.get(n),'',u.home,u.shell].join(':');
        }).join('\n');
      }
      const info = users.get(name);
      if (!info) return fail(op.split(' ')[0] + ": '" + name + "': no such user");
      const all = [name, ...info.groups];
      const ids = all.map(n => groups.get(n) + '(' + n + ')');
      switch (op) {
        case 'passwd -S': return name + (info.locked ? ' L ' : ' P ') + (info.expired ? '01/01/1970' : '01/12/2026') + ' 0 99999 7 -1';
        case 'groups': return (target ? name + ' : ' : '') + all.join(' ');
        case 'id -nG': case 'id -Gn': return all.join(' ');
        case 'id -G': return all.map(n => groups.get(n)).join(' ');
        case 'id -un': case 'id -gn': return name;
        case 'id -u': return String(info.uid);
        case 'id -g': return String(groups.get(name));
        default: return 'uid=' + info.uid + '(' + name + ') gid=' + ids[0] + ' groups=' + ids.join(',');
      }
    };
    const login = cmd.match(/^su - ([\w.-]+)$/) ?? cmd.match(/^ssh ([\w.-]+)@(?:SUNUCU_IP|sunucu)$/);
    if (login) return () => {
      const name = login[1], info = users.get(name);
      if (!info) return fail(cmd.startsWith('ssh ') ? name + '@sunucu: Permission denied (publickey).' : 'su: user ' + name + ' does not exist');
      if (cmd.startsWith('ssh ')) {
        if (!keyAllowed(name)) {
          denied.push(name.padEnd(12) + 'ssh:notty   203.0.113.10    Mon Jan 12 09:14');
          return fail(name + '@sunucu: Permission denied (publickey).');
        }
      } else if (actor(raw) !== 'root' && (info.locked || user !== name)) return fail('su: Authentication failure');
      if (info.shell.endsWith('nologin')) return fail('This account is currently not available.');
      if (info.expired) return fail('You are required to change your password immediately.');
      if (!entries.has(info.home)) return fail(info.home + ': No such file or directory');
      if (cmd.startsWith('ssh ')) logins.push(name.padEnd(12) + 'pts/1       203.0.113.10    Mon Jan 12 09:14');
      sessions.push({ user, cwd });
      user = name;
      cwd = home();
      return cmd.startsWith('ssh ') ? 'Welcome to Ubuntu 24.04.2 LTS' : '';
    };
    const admin = cmd.match(/^(adduser|groupadd|addgroup|useradd(?: -m| -r -U -M -s \/usr\/sbin\/nologin| --system --create-home --home-dir \/home\/deployer --shell \/bin\/bash)?|deluser(?: --remove-home)?|userdel(?: -r)?|passwd -[lu]|usermod (?:-[LU]|-s \/(?:usr\/sbin\/nologin|bin\/bash)|-aG [\w.,-]+)|chage -d 0) ([a-z_][\w.-]{0,31}|\$USER)$/);
    if (!admin) return;
    return () => {
      const [, op, target] = admin;
      const name = target === '$USER' ? user : target;
      const info = users.get(name);
      if (actor(raw) !== 'root') return fail(op.split(' ')[0] + ': Permission denied.');
      if (op === 'groupadd' || op === 'addgroup') {
        if (groups.has(name)) return fail("groupadd: group '" + name + "' already exists");
        while ([...groups.values()].includes(gid)) gid++;
        groups.set(name, gid++);
        return '';
      }
      if (op.startsWith('useradd') || op === 'adduser') {
        if (info || groups.has(name)) return fail("fatal: The user or group '" + name + "' already exists.");
        const dir = '/home/' + name;
        const system = op.includes(' -r ') || op.includes('--system');
        while ([...groups.values()].includes(systemId)) systemId--;
        while ([...groups.values()].includes(uid)) uid++;
        account(name, system ? systemId-- : uid++, [], op.includes('nologin') ? '/usr/sbin/nologin' : '/bin/bash');
        if (op !== 'adduser') users.get(name)!.locked = true;
        if ((op === 'adduser' || op.includes('-m') || op.includes('--create-home')) && !entries.has(dir)) seed(dir, 0o750, name);
        return op === 'adduser' ? "info: Adding user '" + name + "' ...\ninfo: Creating home directory '" + dir + "' ..." : '';
      }
      if (!info) return fail(op.split(' ')[0] + ": user '" + name + "' does not exist");
      if (op.startsWith('deluser') || op.startsWith('userdel')) {
        if (['root','ops','www-data','app'].includes(name) || name === user || sessions.some(s => s.user === name)) return fail('userdel: account in use');
        if (op.includes(' -')) for (const path of entries.keys()) if (under(path, info.home)) remove(path);
        users.delete(name);
        groups.delete(name);
        for (const u of users.values()) u.groups.delete(name);
      } else if (op.startsWith('usermod -aG')) {
        const names = op.slice(12).split(',');
        for (const group of names) if (!groups.has(group)) return fail("usermod: group '" + group + "' does not exist");
        for (const group of names) if (group !== name) info.groups.add(group);
      } else if (op.startsWith('usermod -s')) info.shell = op.split(' ')[2];
      else if (op === 'chage -d 0') info.expired = true;
      else {
        info.locked = /-[Ll]$/.test(op);
        if (op.startsWith('passwd')) return 'passwd: password changed.';
      }
      return '';
    };
  }

  function fileAction(raw: string, cmd: string): Action | undefined {
    const as = () => actor(raw);
    if (cmd.startsWith('getfacl ') || cmd.startsWith('setfacl ')) return aclAction(raw,cmd);
    if (cmd === 'ls -ld $(dirname dosya.txt)') return fileAction(raw,'ls -ld .');
    if (cmd === 'pwd') return () => cwd;
    const tree = cmd.match(/^tree(?: -L ([1-9]))?(?: (\S+))?$/);
    if (tree && pathWord.test(tree[2] ?? '.')) return () => {
      const word = tree[2] ?? '.', path = resolve(word), entry = entries.get(path);
      if (!entry?.dir || access(path,as())) return fail(word + ' [error opening dir]');
      const lines = [word];
      let dirs = 0, count = 0;
      function visit(directory: string, prefix: string, depth: number) {
        const dir = entries.get(directory)!;
        if (!can(dir,as(),4) || !can(dir,as(),1)) { lines.push(prefix + '[error opening dir]'); return; }
        const children = [...entries.keys()].filter(p => p !== directory && parent(p) === directory && !leaf(p).startsWith('.')).sort();
        for (const [index,p] of children.entries()) {
          const last = index === children.length - 1;
          lines.push(prefix + (last ? '└── ' : '├── ') + leaf(p));
          if (entries.get(p)!.dir) {
            dirs++;
            if (depth > 1) visit(p,prefix + (last ? '    ' : '│   '),depth-1);
          } else count++;
        }
      }
      visit(path,'',Number(tree[1] ?? 32));
      return lines.join('\n') + '\n\n' + dirs + (dirs === 1 ? ' directory' : ' directories') + ', ' + count + (count === 1 ? ' file' : ' files');
    };
    const cd = cmd.match(/^cd(?: (\S+))?$/);
    if (cd && pathWord.test(cd[1] ?? '~')) return () => {
      const path = resolve(cd[1] ?? '~'), entry = entries.get(path);
      const error = access(path, as()) || (!entry ? 'No such file or directory' : !entry.dir ? 'Not a directory' :
        !can(entry, as(), 1) ? 'Permission denied' : '');
      if (error) return fail('bash: cd: ' + path + ': ' + error);
      cwd = path;
      return '';
    };
    const umask = cmd.match(/^umask(?: (-S|0?[0-7]{3}))?$/);
    if (umask) return () => {
      if (!umask[1]) return mask.toString(8).padStart(4, '0');
      if (umask[1] === '-S') return ['u','g','o'].map((c,i) => c + '=' + bits[(~mask >> (6-3*i)) & 7].replaceAll('-','')).join(',');
      mask = parseInt(umask[1], 8);
      return '';
    };
    // Literal, single-quoted configuration lines only. No printf or shell evaluation.
    const config = raw.match(/^printf '%s\\n' ((?:'[\w: ,.-]+' )+)\| sudo tee (\S+) > \/dev\/null$/);
    if (config && ((guide === 'security/2fa' && config[2] === '/etc/ssh/sshd_config.d/50-2fa.conf') ||
        (guide === 'security/falco' && config[2] === '/etc/falco/config.d/local.yaml'))) return () => {
      const data = [...config[1].matchAll(/'([^']+)'/g)].map(m => m[1]).join('\n');
      return write(config[2],'root',data + '\n') ?? '';
    };
    const redirect = cmd.match(/^echo (?:'([^']*)'|"([^"$\x60\\]*)"|([\w.:-]+)) (>>?|[|] (?:sudo )?tee(?: -a)?) (\S+)( > \/dev\/null)?$/);
    if (redirect && pathWord.test(redirect[5])) return () => {
      const [, a,b,c,op,word,quiet] = redirect;
      const value = a ?? b ?? c;
      const error = write(resolve(word), op.includes('sudo') ? 'root' : user, value + '\n', op === '>>' || op.endsWith('-a'));
      return error ?? (op.includes('tee') && !quiet ? value : '');
    };
    const find = cmd.match(/^find (\S+) -type ([fd]) -exec chmod ([0-7]{3,4}) \{\} \\;$/);
    if (find && pathWord.test(find[1])) return () => {
      const path = resolve(find[1]);
      if (!entries.has(path)) return fail('find: ' + path + ': No such file or directory');
      for (const [file, entry] of entries) if (under(file, path) && entry.dir === (find[2] === 'd')) {
        if (access(file, as()) || (as() !== 'root' && entry.owner !== as())) return fail('chmod: ' + file + ': Operation not permitted');
        entry.mode = parseInt(find[3], 8);
      }
      return '';
    };
    const install = cmd.match(/^install ((?:-d |-m [0-7]{3,4} |-[og] [\w.-]+ )+)(\S+)(?: (\S+))?$/);
    if (install && pathWord.test(install[2]) && (!install[3] || pathWord.test(install[3]))) return () => {
      const [, opts, first, second] = install;
      const dir = opts.includes('-d ');
      if (dir === !!second) return fail('install: invalid operands');
      const owner = opts.match(/-o (\S+)/)?.[1] ?? as(), group = opts.match(/-g (\S+)/)?.[1] ?? as();
      if (!users.has(owner) || !groups.has(group)) return fail('install: invalid user or group');
      if (as() !== 'root' && (owner !== as() || !member(as(), group))) return fail('install: Operation not permitted');
      const path = resolve(second ?? first);
      const mode = parseInt(opts.match(/-m (\S+)/)?.[1] ?? '755', 8);
      if (dir) {
        const existing = entries.get(path);
        if (existing && as() !== 'root' && existing.owner !== as()) return fail('install: Operation not permitted');
        const error = mkdir(path, as(), true);
        if (error) return error;
      } else {
        const source = resolve(first);
        if (!files.has(source)) return fail("install: cannot stat '" + first + "': No such file or directory");
        if (access(source, as()) || !can(entries.get(source)!, as(), 4)) return fail('install: Permission denied');
        const error = write(path, as(), files.get(source)!);
        if (error) return error;
      }
      Object.assign(entries.get(path)!, { owner, group, mode });
      return '';
    };
    const copy = cmd.match(/^(cp|mv)( -n)? (\S+) (\S+)$/);
    if (copy && pathWord.test(copy[3]) && pathWord.test(copy[4])) return () => {
      const [, op, noClobber, from, to] = copy;
      const src = resolve(from), source = entries.get(src);
      if (!source) return fail(op + ": cannot stat '" + from + "': No such file or directory");
      if (source.dir) return fail(op + ': ' + from + ': Is a directory');
      if (access(src, as()) || !can(source, as(), 4) || (op === 'mv' && !canRemove(src, as()))) return fail(op + ': Permission denied');
      let dest = resolve(to);
      if (entries.get(dest)?.dir) dest = resolve(dest + '/' + leaf(src));
      else if (to.endsWith('/')) return fail(op + ': ' + to + ': Not a directory');
      if (dest === src) return fail(op + ': same file');
      const exists = entries.has(dest);
      if (exists && noClobber) return '';
      const error = write(dest, as(), files.get(src)!);
      if (error) return error;
      if (op === 'mv') { entries.set(dest, source); remove(src); }
      else if (!exists) entries.get(dest)!.mode = source.mode & ~mask & 0o777;
      return '';
    };
    const match = cmd.match(/^(ls(?: -[alhnd]+)?|stat(?: -c (?:'[%aAunUgGs :.-]+'|"[%aAunUgGs :.-]+"|%[aAunUgGs]))?|namei -l|head (?:-1|-n \d+)|tail -n \d+|wc -l|nano|cat|touch|mkdir(?: -p)?|rm(?: -f)?|rmdir|test -[dfersxw]|chmod(?: -R)? (?:[0-7]{3,4}|[ugoa]*[+=-][rwxst]+(?:,[ugoa]*[+=-][rwxst]+)*)|ch(?:own|grp)(?: -R)? [\w.:\x24-]+)(?: (.+))?$/);
    if (!match) return;
    const [, op, operands] = match;
    const tool = op.split(' ')[0];
    const words = operands?.split(' ') ?? (tool === 'ls' ? ['.'] : []);
    if (!words.length || !words.every(word => pathWord.test(word)) || (tool === 'nano' && words.length !== 1)) return;
    const format = op.slice(8).replace(/['"]/g, '');
    if (tool === 'stat' && format.replace(/%[aAunUgGs]/g, '').includes('%')) return;
    return () => {
      const who = as(), lines: string[] = [];
      for (const word of words) {
        const path = resolve(word);
        const e = entries.get(path);
        if (tool === 'mkdir') {
          const error = mkdir(path, who, op.endsWith(' -p'));
          if (error) return error;
          continue;
        }
        const err = access(path, who);
        if (err) return fail(tool + ': ' + word + ': ' + err,tool === 'ls' ? 2 : undefined);
        if (tool === 'nano') {
          if (e && !can(e, who, 4)) return fail('nano: ' + word + ': Permission denied');
          return write(path, who, '', false, true) ?? { text: '', edit: path };
        }
        if (tool === 'touch') {
          if (e && (who === e.owner || can(e, who, 2))) continue;
          const error = write(path, who, '', true);
          if (error) return error;
          continue;
        }
        if (!e && op === 'rm -f') continue;
        if (!e) return fail(tool + ": '" + word + "': No such file or directory",tool === 'ls' ? 2 : undefined);
        const content = files.get(path) ?? '';
        const size = e.dir ? 4096 : new TextEncoder().encode(content).length;
        if (tool === 'test') {
          const checks: Record<string,boolean> = { f: !e.dir, d: e.dir, e: true, s: size > 0, x: can(e, who, 1), r: can(e, who, 4), w: can(e, who, 2) };
          if (!checks[op.at(-1)!]) return fail('test · çıkış kodu 1');
        } else if (tool === 'rm' || tool === 'rmdir') {
          if (e.dir !== (tool === 'rmdir')) return fail(tool + ': ' + word + (e.dir ? ': Is a directory' : ': Not a directory'));
          if (!canRemove(path, who)) return fail(tool + ': ' + word + ': Permission denied');
          if (e.dir && [...entries.keys()].some(p => parent(p) === path)) return fail('rmdir: Directory not empty');
          remove(path);
        } else if (tool.startsWith('ch')) {
          const arg = op.split(' ').at(-1)!.replaceAll('$USER', user);
          let [owner,group] = (tool === 'chgrp' ? ':' + arg : arg).split(':');
          if (/^\d+$/.test(owner)) owner = [...users].find(([,u]) => u.uid === +owner)?.[0] ?? owner;
          if (/^\d+$/.test(group)) group = [...groups].find(([,id]) => id === +group)?.[0] ?? group;
          if (tool !== 'chmod' && ((owner && !users.has(owner)) || (group && !groups.has(group)))) return fail(tool + ": invalid user or group: '" + arg + "'");
          for (const [target, entry] of entries) {
            if (target !== path && !(op.includes(' -R ') && under(target,path))) continue;
            if (who !== 'root' && (entry.owner !== who || (tool !== 'chmod' && ((owner && owner !== who) || (group && !member(who,group))))))
              return fail(tool + ": changing permissions of '" + target + "': Operation not permitted");
            if (tool === 'chmod') entry.mode = chmod(entry.mode, arg, mask);
            else { if (owner) entry.owner = owner; if (group) entry.group = group; }
          }
        } else if (tool === 'ls') {
          const flags = op.slice(4);
          const list = e.dir && !flags.includes('d');
          if (list && (!can(e,who,4) || !can(e,who,1))) return fail('ls: ' + word + ': Permission denied',2);
          const children = list ? [...entries.keys()].filter(p => p !== path && parent(p) === path && (flags.includes('a') || !leaf(p).startsWith('.'))).sort() : [path];
          const rows = children.map(p => ({ p, name: list ? leaf(p) : word }));
          if (list && flags.includes('a')) rows.unshift({p:path,name:'.'}, {p:parent(path),name:'..'});
          if (!/[ln]/.test(flags)) lines.push(rows.map(r => r.name).join('  '));
          else for (const {p,name} of rows) {
            const child = entries.get(p)!;
            const length = child.dir ? 4096 : new TextEncoder().encode(files.get(p) ?? '').length;
            const owner = flags.includes('n') ? users.get(child.owner)?.uid : child.owner;
            const group = flags.includes('n') ? groups.get(child.group) : child.group;
            const display = flags.includes('h') && length >= 1024 ? (length / 1024).toFixed(1) + 'K' : length;
            lines.push([permissions(child) + (child.acl || child.defaults ? '+' : ''),child.dir ? 2 : 1,owner,group,display,'Jan 12 09:14',name].join(' '));
          }
        } else if (tool === 'stat') {
          const values: Record<string,string|number> = { a:e.mode.toString(8), A:permissions(e), n:word, s:size, U:e.owner, G:e.group,
            u:users.get(e.owner)?.uid ?? e.owner, g:groups.get(e.group) ?? e.group };
          lines.push((format || '  File: %n\n  Size: %s\nAccess: (%a/%A)  Uid: (%u/%U)   Gid: (%g/%G)').replace(/%(.)/g, (_, key) => String(values[key])));
        } else if (tool === 'namei') {
          lines.push('f: ' + word);
          const chain = [path];
          while (chain[0] !== '/') chain.unshift(parent(chain[0]));
          for (const p of chain) {
            const item = entries.get(p)!;
            lines.push([permissions(item),item.owner,item.group,leaf(p) || '/'].join(' '));
          }
        } else {
          if (e.dir || !can(e,who,4)) return fail(tool + ': ' + word + (e.dir ? ': Is a directory' : ': Permission denied'));
          const rows = content.replace(/\n$/, '').split('\n');
          const count = Number(op.match(/\d+$/)?.[0]);
          if (tool === 'wc') lines.push((content.match(/\n/g)?.length ?? 0) + ' ' + word);
          else lines.push((tool === 'head' ? rows.slice(0,count) : tool === 'tail' ? rows.slice(-count) : rows).join('\n'));
        }
      }
      return lines.join('\n');
    };
  }

  function mkdir(path: string, who: string, parents: boolean): Output | undefined {
    const existing = entries.get(path);
    if (existing && access(path,who)) return fail('mkdir: ' + path + ': Permission denied');
    if (existing) return parents && existing.dir ? undefined : fail("mkdir: cannot create directory '" + path + "': File exists");
    const missing = [path];
    while (parents && !entries.has(parent(missing[0]))) missing.unshift(parent(missing[0]));
    for (const p of missing) {
      const error = access(p,who);
      if (error || !can(entries.get(parent(p))!,who,2)) return fail('mkdir: ' + p + ': ' + (error || 'Permission denied'));
      create(p,who,true);
    }
  }
  function canRemove(path: string, who: string) {
    if (under(path, '/proc/sys')) return false;
    const base = entries.get(parent(path))!;
    return can(base,who,2) && (!(base.mode & 0o1000) || who === 'root' || base.owner === who || entries.get(path)?.owner === who);
  }
  return {
    accounts, fileAction, actor, member, can, keyAllowed, write, report, users, groups, entries, fixture,
    loadSsh(config: string) { loadedSsh = config; },
    user: () => user, cwd: () => cwd, home,
    prompt(host: string) {
      return user + '@' + host + ':' + (under(cwd,home()) ? '~' + cwd.slice(home().length) : cwd) + (user === 'root' ? '#' : '$');
    },
  };
}
