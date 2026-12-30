import type { linuxFiles } from './ubuntu-files.ts';
import { fail, guard, noMatch, type Output } from './labs/common.ts';

// Initial values belong to the exercise machine. They are not Ubuntu defaults.
const settings = new Map<string, [number, number]>([
  ['fs.suid_dumpable', [2,2]], ['kernel.dmesg_restrict', [0,1]], ['kernel.yama.ptrace_scope', [1,3]],
  ['kernel.sysrq', [176,2147483647]], ['kernel.kptr_restrict', [1,2]], ['kernel.perf_event_paranoid', [3,4]],
  ['kernel.unprivileged_bpf_disabled', [2,2]], ['net.core.bpf_jit_harden', [0,2]], ['dev.tty.ldisc_autoload', [1,1]],
  ['net.ipv4.conf.all.forwarding', [1,1]], ['net.ipv6.conf.all.forwarding', [0,1]],
  ['net.ipv4.tcp_syncookies', [1,2]], ['net.ipv4.tcp_max_syn_backlog', [1024,2147483647]],
  ['net.ipv4.tcp_synack_retries', [5,127]], ['net.ipv4.tcp_keepalive_time', [7200,32767]],
  ['net.ipv4.icmp_ratelimit', [1000,2147483647]], ['vm.swappiness', [60,200]],
]);
for (const group of ['all','default']) {
  const prefix = 'net.ipv4.conf.' + group + '.';
  settings.set(prefix + 'rp_filter', [2,2]);
  settings.set(prefix + 'accept_source_route', [0,1]);
  settings.set(prefix + 'accept_redirects', [1,1]);
  settings.set(prefix + 'secure_redirects', [1,1]);
}

const proc = (key: string) => '/proc/sys/' + key.replaceAll('.', '/');

export function sysctlSession(files: Map<string,string>, fs: ReturnType<typeof linuxFiles>, packages: Set<string>) {
  for (const [key,[value]] of settings) fs.fixture(proc(key), value + '\n', 0o444);
  const keys = [...settings.keys()].sort();
  const value = (key: string) => files.get(proc(key))?.trim();
  const row = (key: string) => key + ' = ' + value(key);
  const missing = (key: string) => 'sysctl: cannot stat ' + proc(key) + ': No such file or directory';

  function set(key: string, input: string) {
    const rule = settings.get(key);
    if (!rule) return fail(missing(key));
    const n = Number(input);
    if (!/^\d+$/.test(input) || n > rule[1] || (key === 'net.ipv4.tcp_keepalive_time' && !n))
      return fail('sysctl: setting key "' + key + '": Invalid argument');
    if (!n && key === 'net.ipv4.conf.all.forwarding' && packages.has('docker-ce'))
      return guard('Bu Docker sunucusunda IPv4 yönlendirmesini açık tut.');
    if ((key === 'kernel.unprivileged_bpf_disabled' && value(key) === '1' && n !== 1) ||
        (key === 'kernel.yama.ptrace_scope' && value(key) === '3' && n !== 3))
      return fail('sysctl: setting key "' + key + '": Operation not permitted');
    files.set(proc(key), n + '\n');
    return row(key);
  }

  return function action(raw: string, cmd: string): (() => string | Output) | undefined {
    const read = cmd.match(/^sysctl (-n )?([\w.]+(?: [\w.]+)*)$/);
    const all = cmd.match(/^sysctl -a(?: \| grep -E (['"])(\w+(?:\|\w+)*)\1| > (~\/sysctl-backup-\d{8}\.conf))?$/);
    const write = cmd.match(/^sysctl (?:-w )?([\w.]+)=(\S+)$/);
    const load = cmd.match(/^sysctl (?:--system|-p(?: (\/etc\/(?:sysctl\.conf|sysctl\.d\/[\w.-]+\.conf)))?)$/);
    if (!read && !all && !write && !load) return;
    return () => {
      if (read) {
        const names = read[2].split(' ');
        const unknown = names.find(name => !settings.has(name));
        if (unknown) return fail(missing(unknown));
        return names.map(read[1] ? value : row).join('\n');
      }
      if (all) {
        const terms = all[2]?.split('|');
        const result = keys.filter(k => !terms || terms.some(t => k.includes(t))).map(row).join('\n');
        // The shell opens the redirect as the caller, even with sudo sysctl.
        if (all[3]) return fs.write(fs.home() + all[3].slice(1), fs.user(), result + '\n') ?? '';
        return result || noMatch;
      }
      if (fs.actor(raw) !== 'root') return fail('sysctl: permission denied');
      if (write) return set(write[1], write[2]);
      const system = cmd === 'sysctl --system';
      const paths = system ? [...files.keys()].filter(p => /^\/etc\/sysctl\.d\/[^/]+\.conf$/.test(p)).sort() : [];
      if (!system || files.has('/etc/sysctl.conf')) paths.push(load![1] ?? '/etc/sysctl.conf');
      const lines: string[] = [];
      let error = false;
      for (const path of paths) {
        const body = files.get(path);
        if (body === undefined) return fail('sysctl: cannot open "' + path + '": No such file or directory');
        if (system) lines.push('* Applying ' + path + ' ...');
        for (const line of body.split('\n').map(l => l.split(/[;#]/)[0].trim()).filter(Boolean)) {
          const pair = line.match(/^([\w.]+)\s*=\s*(\S+)$/);
          const result = pair ? set(pair[1], pair[2]) : fail('sysctl: invalid syntax: ' + line);
          if (typeof result !== 'string') error = true;
          lines.push(typeof result === 'string' ? result : result.text);
        }
      }
      return error ? fail(lines.join('\n')) : lines.join('\n');
    };
  };
}
