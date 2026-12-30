import { parseDocument } from 'yaml';
import { fail, goal, guard, type Lab } from './common.ts';

const path = '/home/ops/compose.override.yaml';
const example = `services:
  backend:
    networks: [frontend_net, backend_net]
    depends_on:
      db:
        condition: service_healthy
  db:
    networks: [backend_net]
networks:
  backend_net:
    internal: true`;

// Validate only this override. Images, health checks, limits and secrets live in the base file.
function checkOverride(source: string) {
  if (!source.trim()) return 'Override dosyası boş.';
  let doc;
  try {
    const yaml = parseDocument(source);
    const issue = yaml.errors[0] ?? yaml.warnings[0];
    if (issue) return `YAML · Satır ${issue.linePos?.[0]?.line ?? '?'} · ${issue.message.split('\n')[0]}`;
    doc = yaml.toJS({ maxAliasCount: 0 });
  } catch {
    return 'Bu alıştırmada YAML takma adları kullanmadan doğrudan değer yaz.';
  }
  const only = (value: unknown, ...keys: string[]) => !!value && typeof value === 'object' &&
    !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
  if (!only(doc, 'services', 'networks') || !only(doc.services, 'backend', 'db'))
    return 'Bu dosyada yalnız services (backend, db) ve networks bölümlerini tanımla.';
  const { backend, db } = doc.services;
  if (!only(db, 'networks') || !only(backend, 'networks', 'depends_on'))
    return 'Port yayımlama. db için yalnız networks, backend için networks ve depends_on kullan.';
  if (!only(doc.networks, 'backend_net') || !only(doc.networks.backend_net, 'internal') ||
      doc.networks.backend_net.internal !== true)
    return 'networks altında backend_net ağını internal: true ile tanımla.';
  if (!Array.isArray(db.networks) || db.networks.length !== 1 || db.networks[0] !== 'backend_net')
    return 'db yalnızca backend_net ağına bağlı olmalı.';
  if (!Array.isArray(backend.networks) || backend.networks.length !== 2 ||
      !backend.networks.includes('backend_net') || !backend.networks.includes('frontend_net'))
    return 'backend hem frontend_net hem backend_net ağına bağlı olmalı.';
  if (!only(backend.depends_on, 'db') || !only(backend.depends_on.db, 'condition') ||
      backend.depends_on.db.condition !== 'service_healthy')
    return 'backend altında depends_on ile db sağlık kontrolünü bekle.';
  return '';
}

export function composeLab(): Lab {
  const files = new Map([[path, '']]);
  const config = () => files.get(path)!;
  let checked = '', running = '', healthy = false, resolved = false, privateDB = false;
  const ports = `docker inspect -f '{{json .HostConfig.PortBindings}}' "$(docker compose ps -q db)"`;
  return {
    title: 'Compose ile veritabanını özel ağa al',
    intro: 'Ana compose.yaml hazır. Boş override dosyasını yaz. db yalnız iç ağda kalsın. backend iki ağa bağlansın ve db sağlıklı olana kadar beklesin. İpucu örnek YAML’ı gösterir.',
    files,
    help: `docker compose config --quiet
docker compose up -d --wait
docker compose ps
docker compose exec backend getent hosts db
${ports}`,
    goals: () => [
      goal('YAML denetimi', !!checked && checked === config(), `nano compose.override.yaml\n${example}\n\ndocker compose config --quiet`),
      goal('Başlat', !!running && running === config(), 'docker compose up -d --wait ile servisleri başlat.'),
      goal('Sağlık', healthy, 'docker compose ps ile iki servisin de healthy olduğunu doğrula.'),
      goal('DNS', resolved, 'docker compose exec backend getent hosts db ile veritabanı adını çöz.'),
      goal('Portlar', privateDB, `Host port eşlemesinin boş olduğunu doğrula.\n${ports}`),
    ],
    run(command) {
      const cmd = command.replace(/^sudo /, '');
      if (/^docker compose config( -q| --quiet)?$/.test(cmd)) {
        const error = checkOverride(config());
        if (error) return guard(error);
        checked = config();
        return cmd.endsWith('config') ? '# Birleşik yapılandırmadan ağ ve bağımlılık kesiti\n' + example : '';
      }
      if (/^docker compose up -d( --wait)?$/.test(cmd)) {
        if (!checked || checked !== config()) return guard('Önce kaydettiğin son sürümü docker compose config --quiet ile denetle.');
        if (running === checked) return 'Container ops-db-1 Running\nContainer ops-backend-1 Running';
        running = checked;
        healthy = resolved = privateDB = false;
        return 'Container ops-db-1 Healthy\nContainer ops-backend-1 Started';
      }
      if (cmd === 'docker compose ps') {
        healthy = !!running;
        return 'NAME           SERVICE   STATUS           PORTS' + (running ?
          '\nops-db-1       db        Up (healthy)     5432/tcp\nops-backend-1  backend   Up (healthy)     5000/tcp' : '');
      }
      if (cmd === 'docker compose exec backend getent hosts db') {
        if (!running) return fail('service "backend" is not running');
        resolved = true;
        return '172.21.0.2    db';
      }
      if (cmd === ports || cmd === "docker inspect -f '{{json .HostConfig.PortBindings}}' ops-db-1") {
        if (!running) return fail('No such container: ops-db-1');
        privateDB = true;
        return '{}';
      }
    },
  };
}
