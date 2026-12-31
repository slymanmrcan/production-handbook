// Count the same rendered shell blocks and runnable rows as the guide UI.
import { readFileSync, readdirSync } from 'node:fs';
import { parse } from 'parse5';
import { sections } from '../src/navigation.mjs';
import { ubuntu } from '../src/playground/ubuntu.ts';
import { runnableLines } from '../src/playground/inline-lines.ts';

function* nodes(node, tag) {
  if (node.tagName === tag) yield node;
  for (const child of node.childNodes ?? []) yield* nodes(child, tag);
}
const attr = (node, key) => node.attrs?.find(a => a.name === key)?.value;
const text = node => node.value ?? (node.childNodes ?? []).map(text).join('');
// Exact command names only. Ignore printed output, config directives and placeholder snippets.
const tools = new Set((
  'apt apt-get apt-cache apt-mark dpkg adduser useradd usermod passwd chage deluser su id getent hostnamectl ' +
  'systemctl journalctl systemd-analyze docker dockerd nginx ssh sshd ufw curl wget git chmod chown chgrp stat ' +
  'install mkdir ls cat cp mv cd find rm tar grep rg sed echo bash shellcheck test ps top htop du df ss ip ' +
  'aa-status aa-enforce aa-complain apparmor_parser auditctl augenrules ausearch aureport fail2ban-client falco cscli crowdsec ' +
  'aide lynis oscap clamscan rkhunter gitleaks findmnt cpulimit systemd-cgtop gcc ld osqueryi mktemp ' +
  'unattended-upgrade unattended-upgrades apt-config iptables nft wg wg-quick snap getfacl setfacl chronyc sysctl dig openssl jq trivy aws oci gcloud psql redis-cli mysql certbot mount'
).split(' '));
// Filter by sidebar group label, including nested groups.
const selected = new Set(process.argv.filter(arg => arg.startsWith('--section=')).map(arg => arg.slice(10)));
const requested = new Set(), matched = new Set();
function collect(items, include = false) {
  for (const item of items) {
    if (item.items) {
      if (selected.has(item.label)) matched.add(item.label);
      collect(item.items,include || selected.has(item.label));
    } else if (include && item.slug !== 'index') requested.add(item.slug);
  }
}
if (selected.size) {
  collect(sections);
  const unknown = [...selected].filter(label => !matched.has(label));
  if (unknown.length) throw new Error('Bölüm bulunamadı: ' + unknown.join(', '));
}
const missing = new Map();
let full = 0, partial = 0, none = 0, supported = 0;
for (const file of readdirSync('dist', { recursive: true })) {
  if (!file.endsWith('/index.html') || file.startsWith('android/')) continue;
  const doc = parse(readFileSync('dist/' + file, 'utf8'));
  const template = [...nodes(doc, 'template')].find(el => attr(el, 'id') === 'inline-terminal');
  if (!template) continue;
  const available = new Set(JSON.parse(attr(template, 'data-commands')));
  const guide = attr(template, 'data-guide');
  if (selected.size && !requested.delete(guide)) continue;
  if (process.argv.includes('--security') && guide !== 'security' && !guide.startsWith('security/')) continue;
  const machine = process.argv.includes('--check') ? ubuntu(guide, JSON.parse(attr(template, 'data-examples')), available, attr(template, 'data-audit-script')) : null;
  for (const figure of nodes(doc, 'figure')) {
    if (!attr(figure, 'class')?.split(' ').includes('is-terminal')) continue;
    const pre = [...nodes(figure, 'pre')].find(p => ['bash','sh','shell'].includes(attr(p, 'data-language')));
    if (!pre) continue;
    const rows = [...nodes(pre, 'div')].filter(e => attr(e, 'class')?.split(' ').includes('code')).map(text);
    const { lines, actions } = runnableLines(rows, available);
    if (process.argv.includes('--strict') && (!actions.length || actions.length !== lines.length)) {
      console.error(guide + ' · ' + lines.filter(line => !actions.includes(line)).map(line => line.text).join(' / '));
      process.exitCode = 1;
    }
    supported += actions.length;
    if (!actions.length) none++;
    else if (actions.length === lines.length) full++;
    else partial++;
    if (machine) for (const { text: command } of actions) {
      // A modeled error is a valid result. Unhandled inputs and exceptions are failures.
      if (!machine.supports(command)) throw new Error(guide + ' · ' + command);
      const result = machine.run(command);
      if (typeof result.text !== 'string') throw new Error(guide + ' · ' + command);
    }
    if (process.argv.includes('--missing')) for (const line of lines) {
      if (actions.includes(line)) continue;
      const tool = line.text.replace(/^sudo /, '').split(' ')[0];
      if (!tools.has(tool)) continue;
      const guides = missing.get(line.text) ?? new Set();
      guides.add(guide);
      missing.set(line.text,guides);
    }
  }
}
if (requested.size) throw new Error('Derlenmiş rehber veya terminal eksik: ' + [...requested].join(', '));
for (const [command,guides] of [...missing].sort(([a],[b]) => a.localeCompare(b))) {
  console.log([...guides].join(', '), '·', command);
}
console.log({ total: full + partial + none, full, partial, none, supported });
if (process.argv.includes('--strict') && !full) throw new Error('Terminal bloğu bulunamadı.');
