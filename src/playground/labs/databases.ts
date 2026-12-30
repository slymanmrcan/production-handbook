import { fail, goal, guard, type Lab } from './common.ts';

export function postgresLab(): Lab {
  const path = '/etc/postgresql/16/main/conf.d/90-memory.conf';
  const initial = 'work_mem = 64MB\nlog_lock_waits = off\n';
  const files = new Map([[path, initial]]);
  const config = () => files.get(path)!;
  const sql = 'sudo -u postgres psql -XAtc';
  const show = `${sql} 'SHOW work_mem; SHOW log_lock_waits;'`;
  const check = `${sql} 'SELECT sourcefile, sourceline, error FROM pg_file_settings WHERE error IS NOT NULL;'`;
  const reload = `${sql} 'SELECT pg_reload_conf();'`;
  let tested = '', loaded = initial;
  let verified = false, ready = false;
  function checkFile() {
    const rows = config().split('\n').map(line => line.split('#')[0].trim()).filter(Boolean);
    if (rows.length !== 2 || !rows.some(line => /^work_mem\s*=\s*('4MB'|4MB)$/.test(line)) ||
        !rows.some(line => /^log_lock_waits\s*=\s*('on'|on|true)$/.test(line)))
      return 'Bu dosyada yalnız work_mem = 4MB ve log_lock_waits = on bekleniyor. Her ayarı ayrı bir satıra yaz.';
    return '';
  }
  return {
    title: 'PostgreSQL çalışma belleğini ayarla',
    intro: 'Bu PostgreSQL 16 sunucusunda yük testiyle belirlenen work_mem değeri 4MB. Kilit bekleme kayıtlarını aç. Servisi durdurmadan ayarları yükleyip yeni bağlantıda doğrula.',
    files,
    help: `${show}
${check}
${reload}
sudo -u postgres pg_isready
${sql} 'SELECT 1;'`,
    goals: () => [
      goal('Ayarlar', !checkFile(), `sudo nano ${path}\nwork_mem = 4MB\nlog_lock_waits = on`),
      goal('Denetle', !!tested && tested === config(), `Dosya hatası var mı kontrol et. Başarıda satır dönmez.\n${check}`),
      goal('Yükle', loaded !== initial && loaded === config(), reload),
      goal('Yeni oturum', verified, show),
      goal('Sorgu', ready, `${sql} 'SELECT 1;'`),
    ],
    run(command) {
      const cmd = command.replace(/^sudo -u postgres /, '');
      if (cmd === 'pg_isready') return '/var/run/postgresql:5432 - accepting connections';
      const query = cmd.match(/^psql -XAtc (['"])([^'"]+)\1$/)?.[2].toLowerCase().replace(/;$/, '');
      if (!query) return;
      const updated = loaded !== initial;
      if (query === 'show work_mem; show log_lock_waits') {
        verified = updated;
        return updated ? '4MB\non' : '64MB\noff';
      }
      if (query === 'show work_mem') return updated ? '4MB' : '64MB';
      if (query === 'show log_lock_waits') return updated ? 'on' : 'off';
      if (query === 'select sourcefile, sourceline, error from pg_file_settings where error is not null') {
        if (!command.startsWith('sudo -u postgres ')) return fail('ERROR: permission denied for view pg_file_settings');
        const error = config() === initial ? '' : checkFile();
        if (error) return guard(error);
        tested = config();
        return '';
      }
      if (query === 'select pg_reload_conf()') {
        if (!command.startsWith('sudo -u postgres ')) return fail('ERROR: permission denied for function pg_reload_conf');
        if (!tested || tested !== config()) return guard('Önce son kaydı pg_file_settings ile denetle.');
        loaded = tested;
        verified = ready = false;
        return 't';
      }
      if (query === 'select 1') { ready = updated; return '1'; }
    },
  };
}

export function redisLab(): Lab {
  let memory = 0, policy = 'noeviction';
  let saved = false, verified = false, persistence = false;
  const configured = () => memory === 268435456 && policy === 'allkeys-lru';
  return {
    title: 'Redis önbelleğine bellek sınırı koy',
    intro: 'Yalnız önbellek olarak kullanılan yerel Redis 7 için sınır 256 MiB. allkeys-lru uygula, ayarları kalıcı yap ve AOF durumunu doğrula. Yetkili oturum ve yazılabilir redis.conf hazır.',
    files: new Map(),
    help: `redis-cli PING
redis-cli INFO memory
redis-cli CONFIG SET maxmemory 256mb
redis-cli CONFIG SET maxmemory-policy allkeys-lru
redis-cli CONFIG REWRITE
redis-cli CONFIG GET maxmemory maxmemory-policy
redis-cli INFO persistence`,
    goals: () => [
      goal('Bellek', memory === 268435456, 'redis-cli INFO memory ile mevcut kullanımı kontrol et.\nredis-cli CONFIG SET maxmemory 256mb'),
      goal('Politika', policy === 'allkeys-lru', 'redis-cli CONFIG SET maxmemory-policy allkeys-lru'),
      goal('Kalıcı ayar', saved, 'redis-cli CONFIG REWRITE ile değerleri bu örneğin yazılabilir ayar dosyasına kaydet.'),
      goal('Denetle', verified, 'redis-cli CONFIG GET maxmemory maxmemory-policy ile etkin değerleri kontrol et.'),
      goal('AOF', persistence, 'redis-cli INFO persistence ile aof_enabled ve aof_last_write_status alanlarını kontrol et.'),
    ],
    run(command) {
      if (!command.startsWith('redis-cli ')) return;
      const cmd = command.slice(10).toLowerCase();
      if (cmd === 'ping') return 'PONG';
      if (cmd === 'info memory') {
        verified = saved;
        return `used_memory_human:128.00M\nmaxmemory:${memory}\nmaxmemory_human:${memory ? '256.00M' : '0B'}\nmaxmemory_policy:${policy}`;
      }
      if (cmd === 'info persistence' || command === "redis-cli INFO persistence | grep -E 'aof_enabled|aof_last_write_status'") {
        persistence = saved;
        return 'aof_enabled:1\naof_last_write_status:ok';
      }
      if (cmd === 'config get maxmemory maxmemory-policy') {
        verified = saved;
        return `maxmemory\n${memory}\nmaxmemory-policy\n${policy}`;
      }
      if (cmd === 'config get maxmemory') return 'maxmemory\n' + memory;
      if (cmd === 'config get maxmemory-policy') return 'maxmemory-policy\n' + policy;
      if (cmd === 'config rewrite') {
        if (!configured()) return guard('Önce iki çalışma zamanı ayarını da tamamla.');
        saved = true;
        return 'OK';
      }
      if (cmd.startsWith('config set ')) {
        if (/^config set maxmemory (256mb|268435456)$/.test(cmd)) memory = 268435456;
        else if (cmd === 'config set maxmemory-policy allkeys-lru') policy = 'allkeys-lru';
        else return guard('Yalnız onaylı önbellek sınırı ve çıkarma politikası değiştirilebilir.');
        return 'OK';
      }
      if (/^flush(all|db)/.test(cmd)) return guard('Önbelleği silmeden bellek sınırını ve çıkarma politikasını ayarla.');
    },
  };
}
