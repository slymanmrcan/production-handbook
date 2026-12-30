import { parseDocument } from 'yaml';
import { fail, guard, noMatch, type Output } from './labs/common.ts';
import { sameConfig } from './labs/workshop.ts';
import { delivery } from './labs/delivery.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Action = () => string | Output;

// Only local fixtures are read. No Git remote, registry, scanner or shell is invoked.
export function deliverySession(guide: string, fs: ReturnType<typeof linuxFiles>, files: Map<string,string>, packages: Set<string>, running: Set<string>) {
  const build = delivery['how-to/dockerfile-doc'];
  const ci = delivery['how-to/cicd-deploy'];
  let image: { user: string; cmd: string[]; health: string[] } | undefined;
  let staged: string | undefined;
  if (guide === 'how-to/sonarqube') {
    fs.fixture('/home/ops/coverage/lcov.info','TN:\nSF:src/Cart.tsx\nDA:4,1\nDA:5,0\nend_of_record\n',0o644,'ops');
    fs.fixture('/home/ops/src/Cart.tsx','export function Cart({ empty }) {\n  // Example\n  if (empty)\n    return null;\n  return <div />;\n}\n',0o644,'ops');
  }
  return (raw: string, cmd: string): Action | undefined => {
    const read = (file: string) => fs.fileAction(raw,'cat ' + file)!();
    if (guide === 'how-to/dockerfile-doc') {
      const inspect = build.verify.find(([name]) => name === cmd);
      if (!inspect && cmd !== build.check && cmd !== build.apply[0]) return;
      return () => {
        if (!packages.has('docker-ce-cli')) return fail('docker: command not found',127);
        if (!running.has('docker')) return fail('Cannot connect to the Docker daemon');
        if (!fs.member(fs.actor(raw),'docker') && fs.actor(raw) !== 'root') return fail('Permission denied');
        if (inspect) {
          if (!image) return fail('Error: No such image: catalog:2.1.0');
          return inspect === build.verify[0] ? image.user + ' ' + JSON.stringify(image.cmd) : JSON.stringify(image.health);
        }
        if (!packages.has('docker-buildx-plugin')) return guard('Bu örnek için Buildx eklentisi gerekli.');
        const source = read(build.file);
        if (typeof source !== 'string') return source;
        if (source.trimEnd() !== build.target.trimEnd())
          return guard('Yalnız rehberdeki iki aşamalı Dockerfile destekleniyor. USER, EXPOSE, HEALTHCHECK ve CMD satırlarını karşılaştır.');
        if (cmd === build.check) return 'Simülasyon · Dosya eğitim örneğiyle eşleşiyor. BuildKit çalıştırılmadı.';
        // The exact training template above only accepts the JSON exec form.
        image = {
          user: source.match(/^USER (\S+)$/m)![1],
          cmd: JSON.parse(source.match(/^CMD (.+)$/m)![1]),
          health: ['CMD',...JSON.parse(source.match(/^HEALTHCHECK .* CMD (.+)$/m)![1])],
        };
        return 'Simülasyon · catalog:2.1.0 için örnekteki imaj bilgileri kaydedildi. Gerçek derleme yapılmadı.';
      };
    }
    if (guide === 'how-to/renovate' && (cmd === "jq -e '.automerge == false' renovate.json" ||
        cmd === "jq -r '.enabledManagers[]' renovate.json")) return () => {
      if (!packages.has('jq')) return fail('jq: command not found',127);
      const source = read('renovate.json');
      if (typeof source !== 'string') return source;
      if (!source.trim()) return cmd.startsWith('jq -e') ? fail('jq · Girdi yok (çıkış kodu 4).',4) : '';
      let data;
      try { data = JSON.parse(source); }
      catch { return fail('Simülasyon · renovate.json geçerli JSON içermiyor.',5); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return guard('Bu alıştırma tek bir JSON nesnesini destekler.');
      if (cmd.startsWith('jq -e')) return data.automerge === false ? 'true' : fail('false');
      if (!Array.isArray(data.enabledManagers) || !data.enabledManagers.every((v: unknown) => typeof v === 'string'))
        return guard('Bu örnekte enabledManagers bir ad listesi olmalı.');
      return data.enabledManagers.join('\n');
    };
    if (guide === 'how-to/sonarqube') {
      if (cmd === "grep -m 1 '^SF:' coverage/lcov.info") return () => {
        const report = read('coverage/lcov.info');
        return typeof report === 'string' ? report.match(/^SF:.*$/m)?.[0] ?? noMatch : report;
      };
      if (cmd === "grep -E '^sonar\\.(projectKey|qualitygate\\.)' sonar-project.properties" ||
          cmd === "grep '^sonar.qualitygate' sonar-project.properties") return () => {
        const config = read('sonar-project.properties');
        if (typeof config !== 'string') return config;
        const filter = cmd.startsWith('grep -E') ? /^sonar\.(projectKey|qualitygate\.)/ : /^sonar.qualitygate/;
        return config.split('\n').filter(line => filter.test(line)).join('\n') || noMatch;
      };
    }
    if (guide !== 'how-to/cicd-deploy') return;
    if (cmd === ci.check || cmd === ci.apply[0] || ci.verify.some(([name]) => name === cmd)) return () => {
      if (cmd === ci.check || cmd === ci.apply[0]) {
        const file = read(ci.file);
        if (typeof file !== 'string') return file;
        if (cmd === ci.check) {
          const doc = parseDocument(file);
          try {
            if (doc.errors.length || doc.warnings.length || !sameConfig(doc.toJS({maxAliasCount:0}),parseDocument(ci.target).toJS()))
              return guard('Bu örnek yalnız staging-deploy grubunu ve cancel-in-progress: false içeren örnek dosyayı denetler.');
          } catch { return guard('YAML başvuruları bu örnekte desteklenmiyor.'); }
          return 'Simülasyon · Örnek iş akışıyla eşleşti. Gerçek actionlint çalıştırılmadı.';
        }
        if (!packages.has('git')) return fail('git: command not found',127);
        // cat omits a trailing newline in terminal output. Git stores the complete file.
        if (fs.cwd() !== '/home/ops') return guard('Sanal Git deposunun köküne dön.');
        staged = files.get('/home/ops/' + ci.file);
        return '';
      }
      if (!packages.has('git')) return fail('git: command not found',127);
      if (cmd === ci.verify[0][0]) return staged === undefined || staged === ci.initial ? '' : ci.file;
      return (staged ?? ci.initial).split('\n').filter(line => line.includes('cancel-in-progress')).join('\n') || noMatch;
    };
  };
}
