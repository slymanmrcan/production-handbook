import { parseDocument } from 'yaml';
import { fail, guard, type Output } from './labs/common.ts';
import { sameConfig } from './labs/workshop.ts';
import type { linuxFiles } from './ubuntu-files.ts';

const key = '/usr/share/keyrings/trivy.gpg';
const source = '/etc/apt/sources.list.d/trivy.list';
const repo = 'https://aquasecurity.github.io/trivy-repo/deb';
const line = 'deb [signed-by=' + key + '] ' + repo + ' generic main';
const marker = 'SIMULATED TRIVY PUBLIC KEY\n';
export const trivyVersion = '0.0.0+lab';

// Fixed teaching data only. No network, image parsing, host access or vulnerability database.
const findings = [
  { PkgName:'cart-codec', InstalledVersion:'2.4.1', FixedVersion:'2.4.3', Severity:'HIGH' },
  { PkgName:'cart-render', InstalledVersion:'1.0.0', FixedVersion:'1.1.0', Severity:'CRITICAL' },
  { PkgName:'cart-utils', InstalledVersion:'3.0.0', FixedVersion:'', Severity:'HIGH' },
  { PkgName:'cart-log', InstalledVersion:'1.2.0', FixedVersion:'1.2.1', Severity:'MEDIUM' },
];
const original = 'SIMULATED ARCHIVE orders:4.8.3';
const fixed = 'SIMULATED ARCHIVE orders:4.8.4';
const componentFilter = '.components[] | select(.name == "cart-codec") | select((.purl // "") | startswith("pkg:npm/")) | .version';

export function trivySession(files: Map<string,string>, fs: ReturnType<typeof linuxFiles>, packages: Set<string>) {
  fs.fixture('/home/ops/ci/orders.tar',original,0o600,'ops');
  fs.fixture('/home/ops/ci/orders-fixed.tar',fixed,0o600,'ops');
  let indexed = false;
  const signed = () => files.get(key) === marker && !!((fs.entries.get(key)?.mode ?? 0) & 4);
  function updateIndex() {
    indexed = false;
    const value = files.get(source)?.trim();
    if (!value) return '';
    if (value !== line) return fail('E: Malformed entry 1 in list file ' + source);
    if (!signed()) return fail('W: GPG error: ' + repo + ' generic InRelease\nE: The repository is not signed.');
    indexed = true;
    return '\nHit:4 ' + repo + ' generic InRelease';
  }

  function read(raw: string, name: string) {
    return fs.fileAction(raw,'cat ' + name)!();
  }
  function write(raw: string, name: string, data: unknown) {
    return fs.write(fs.cwd().replace(/\/$/,'') + '/' + name,fs.actor(raw),JSON.stringify(data,null,2) + '\n');
  }
  function archive(raw: string, input: string, output: string) {
    const config = read(raw,'trivy.yaml');
    if (typeof config !== 'string') return config;
    const image = read(raw,input);
    if (typeof image !== 'string') return image;
    if (image !== original && image !== fixed) return fail('FATAL: invalid image archive: ' + input);
    let policy;
    try {
      const doc = parseDocument(config);
      if (doc.errors.length || doc.warnings.length) return fail('FATAL: invalid trivy.yaml');
      policy = doc.toJS({ maxAliasCount: 0 });
    } catch { return fail('FATAL: invalid trivy.yaml'); }
    const code = policy?.['exit-code'], ignore = policy?.vulnerability?.['ignore-unfixed'];
    if (![0,1,2].includes(code) || typeof ignore !== 'boolean' ||
        !sameConfig(policy,{ scan:{scanners:['vuln']}, severity:['HIGH','CRITICAL'],
          vulnerability:{'ignore-unfixed':ignore}, 'exit-code':code }))
      return guard('trivy.yaml için rehberdeki tarama politikasını kullan. exit-code 0, 1 veya 2 olabilir.');
    const rows = image === fixed ? [] : findings.filter(f => f.Severity !== 'MEDIUM' && (!ignore || f.FixedVersion));
    const error = write(raw,output,{ ArtifactName:input, ArtifactType:'container_image',
      Results:[{ Target:'app/package-lock.json', Type:'node-pkg', Vulnerabilities:rows }] });
    if (error) return error;
    return result('Simülasyon · ' + input + ' → ' + output + ' · ' + rows.length + ' bulgu',rows.length ? code : 0);
  }
  function result(text: string, code: number): Output {
    return { text:text + '\nexit=' + code, exitCode:code, error:code !== 0 };
  }

  function query(raw: string, cmd: string, name: string) {
    const body = read(raw,name);
    if (typeof body !== 'string') return fail(body.text.replace(/^cat:/,'jq:'));
    try {
      const data = JSON.parse(body);
      if (cmd.startsWith("jq -r '.ArtifactName'")) return String(data.ArtifactName ?? 'null');
      if (cmd.startsWith("jq '[.Results")) {
        let count = 0;
        if (!Array.isArray(data.Results)) return fail('jq: Results dizisi eksik.');
        for (const row of data.Results) {
          if (row.Vulnerabilities == null) continue;
          if (!Array.isArray(row.Vulnerabilities)) return fail('jq: Vulnerabilities bir dizi olmalı.');
          count += row.Vulnerabilities.length;
        }
        return String(count);
      }
      if (cmd.startsWith("jq -e '.Results")) return Array.isArray(data.Results) &&
        data.Results.some((r: {Type?: string}) => r?.Type === 'node-pkg') ? 'true' : fail('false');
      if (cmd.startsWith("jq -e '.bomFormat")) return data.bomFormat === 'CycloneDX' && data.components?.length > 0 ?
        'true' : fail('false');
      if (cmd.includes('-f component.jq')) {
        const filter = read(raw,'component.jq');
        if (typeof filter !== 'string') return filter;
        if (filter.trim().replace(/\s+/g,' ') !== componentFilter) return guard('component.jq için örnekteki npm filtresini kullan.');
        const versions = data.components.filter((c: {name:string; purl?:string}) =>
          c.name === 'cart-codec' && c.purl?.startsWith('pkg:npm/')).map((c: {version:string}) => c.version);
        return versions.length ? versions.join('\n') : { ...fail('jq · Eşleşme yok (çıkış kodu 4).'), exitCode:4 };
      }
      return data.components.map((c: {name:string; version:string}) => c.name + '\t' + c.version).join('\n');
    } catch { return fail('jq: ' + name + ' · JSON veya rapor yapısı geçersiz.'); }
  }

  function action(raw: string, cmd: string): (() => string | Output) | undefined {
    if (cmd === 'wget -qO - ' + repo + '/public.key | gpg --dearmor | sudo tee ' + key + ' > /dev/null') return () => {
      if (!packages.has('wget')) return fail('wget: command not found');
      if (!packages.has('gnupg')) return fail('gpg: command not found');
      if (!packages.has('ca-certificates')) return fail('wget: certificate verification failed');
      return fs.write(key,'root',marker) ?? '';
    };
    if (cmd === "grep -q 'signed-by=" + key + "' " + source + ' && echo "OK: signed-by"') return () => {
      const value = read(raw,source);
      if (typeof value !== 'string') return value;
      return value.includes('signed-by=' + key) ? 'OK: signed-by' : fail('grep · Eşleşme yok (çıkış kodu 1).');
    };
    const report = cmd.match(/^jq (?:-r '\.ArtifactName' |'\[\.Results\[\]\.Vulnerabilities\[\]\?\] \| length' )(report|gate)\.json$/);
    if (report || cmd === `jq -e '.Results | type == "array" and length > 0 and any(.[]; .Type == "node-pkg")' gate.json`)
      return () => query(raw,cmd,(report?.[1] ?? 'gate') + '.json');
    if (cmd === `jq -e '.bomFormat == "CycloneDX" and (.components | length > 0)' sbom.cdx.json` ||
        cmd === "jq -r '.components[] | [.name, .version] | @tsv' sbom.cdx.json" ||
        cmd === 'jq -er -f component.jq sbom.cdx.json') return () => query(raw,cmd,'sbom.cdx.json');
    const input = cmd.match(/^trivy image --config trivy.yaml --input (orders(?:-fixed)?\.tar) --format json --output (report|gate)\.json$/);
    const inventory = cmd === 'trivy image --format cyclonedx --output sbom.cdx.json my-app:1.4.2';
    const tag = cmd.match(/^trivy image(?: --exit-code ([012]))?(?: --severity (HIGH,CRITICAL|HIGH|CRITICAL))?( --ignore-unfixed)? (my-app:1\.4\.2|alpine:3\.20)$/);
    if (!input && !inventory && !tag && cmd !== 'trivy --version') return;
    return () => {
      if (!packages.has('trivy')) return { ...fail('trivy: command not found'), exitCode:127 };
      if (cmd === 'trivy --version') return 'Version: ' + trivyVersion + '\nSimülasyon · Örnek veri';
      if (input) return archive(raw,input[1],input[2] + '.json');
      if (files.get(fs.cwd() + '/trivy.yaml')?.trim())
        return guard('Bu örnekte etiket ve SBOM komutlarını trivy.yaml bulunmayan bir dizinde çalıştır.');
      if (inventory) {
        const components = findings.map(f => ({ type:'library', name:f.PkgName, version:f.InstalledVersion,
          purl:'pkg:npm/' + f.PkgName + '@' + f.InstalledVersion }));
        return write(raw,'sbom.cdx.json',{bomFormat:'CycloneDX',specVersion:'1.6',version:1,components}) ?? '';
      }
      const [,code,severity,ignore,image] = tag!;
      const rows = image === 'alpine:3.20' ? [] : findings.filter(f =>
        (!severity || severity.split(',').includes(f.Severity)) && (!ignore || f.FixedVersion));
      return result(['Simülasyon · ' + image + ' · Total: ' + rows.length, ...rows.map(f =>
        [f.PkgName,f.Severity,f.InstalledVersion,f.FixedVersion || '-'].join('  '))].join('\n'),rows.length ? Number(code ?? 0) : 0);
    };
  }
  return { action, updateIndex, available: () => indexed && signed() && files.get(source)?.trim() === line };
}
