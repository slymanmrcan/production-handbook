import { fail, guard, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';
import { workshops } from './workshops.ts';

type Files = ReturnType<typeof linuxFiles>;
type Action = () => string | Output;
const dir = '/var/backups/db';
const dump = dir + '/db-2026-01-12_094800.sql.gz';
// gzip -n of the two-row SQL fixture. Only these bytes have a verified digest and restore result.
const sample = atob('H4sIAAAAAAAAA3MOcnUMcVUIcXTycVXIL0pJLSrWyExRyMwr0bTm8vQLdg0KUfD0C/GHyimEOfqEugYraBhq6ihoGAHVAABv4PwtQQAAAA==');
const digest = '7f547e13c5f9febcfaa08b9eed3febf1db559ab643aa9a02421739d471df582d';
const restic = 'restic --repository-file /etc/restic/repository --password-file /etc/restic/password ';
const denied = () => fail('Permission denied');

export function recoverySession(guide: string, files: Map<string,string>, fs: Files, packages: Set<string>, running: Set<string>) {
  const restoreIncident = guide === 'runbooks/backup-restore-fail';
  const libraryBackup = guide === 'scripts/library/backup';
  const checkTarget = restoreIncident || guide === 'scripts/library/restore';
  const backup = guide === 'how-to/backups', drill = guide === 'how-to/disaster-recovery-drill' || checkTarget;
  const timeshift = guide === 'how-to/snapshots', clone = guide === 'how-to/system-clone';
  if (!backup && !drill && !timeshift && !clone && !libraryBackup) return;
  const password = '/etc/restic/password', repo = '/etc/restic/repository';
  const scratch = '/srv/dr-lab';
  const manifest = '/root/db.sha256';
  const key = 'SIMULATION ONLY\n';
  const trusted = digest + '  ' + dump + '\n';
  let snapshot = '', passed = false, checksum = false, ready = false, restored = false;
  let targetChecked = !checkTarget;
  if (backup || drill || libraryBackup) {
    fs.fixture(dump,sample,0o600);
    fs.entries.get(dir)!.mode = guide.startsWith('scripts/') ? 0o700 : 0o750;
  }
  if (backup) {
    packages.delete('restic');
    fs.fixture(repo,'/srv/restic-lab\n',0o600);
    fs.fixture(password,key,0o600);
    fs.entries.get('/etc/restic')!.mode = 0o700;
  }
  if (drill || libraryBackup) fs.fixture(manifest,trusted,0o600);
  if (drill) {
    if (restoreIncident) fs.fixture(dir + '/bad.sql.gz','broken',0o600);
    fs.fixture('/home/ops/timeline.log','09:48 DATA_CUTOFF\n10:00 OUTAGE\n10:22 RESTORE_DONE\n10:34 ORDER_OK\n',0o644,'ops');
  }
  const device = '/dev/vdb1';
  let captured = false;
  let identified = false, capacity = false;
  const source = '/mnt/kaynak/etc/fstab', mount = '/mnt/yeni-disk', fstab = mount + '/etc/fstab';
  const archive = '/root/clone.tar.gz';
  const uuid = 'f2a8d371-b80f-44a1-a8fa-9ee734a78b15';
  const original = workshops['how-to/system-clone'].initial!;
  const expected = workshops['how-to/system-clone'].target;
  let member = '', reviewed = false, mounted = false;
  if (clone) {
    fs.fixture(source,original);
    fs.fileAction('sudo mkdir ' + mount,'mkdir ' + mount)!();
  }
  const targetDisk = fs.entries.get(mount);
  function action(raw: string, cmd: string): Action | undefined {
    const root = () => fs.actor(raw) === 'root';
    if ((backup || drill || libraryBackup) && (cmd === 'date' || cmd === 'date -u')) return () => 'Mon Jan 12 10:40:00 UTC 2026';
    if ((backup || drill || libraryBackup) && cmd === 'gzip -t ' + dump) return () => {
      if (!root()) return denied();
      if (!files.has(dump)) return fail(dump + ': No such file or directory');
      if (files.get(dump) !== sample) return guard('Yalnız örnek gzip dosyasının bütünlüğü doğrulanabilir.');
      passed = true;
      return '';
    };
    if (backup) {
      const copy = scratch + dump;
      if (cmd === 'cmp -s ' + dump + ' ' + copy) return () => {
        if (!root() || !files.has(copy) || !files.has(dump)) return fail('cmp · Okuma hatası (çıkış kodu 2).',2);
        return files.get(dump) === files.get(copy) ? '' : fail('cmp · İçerikler farklı (çıkış kodu 1).',1);
      };
      if (!cmd.startsWith(restic)) return;
      const op = cmd.slice(restic.length);
      if (!['backup -q --tag prod-daily /var/backups/db',"snapshots --json --tag prod-daily --latest 1 | jq -er '.[0].short_id'",
        'check --read-data -q','restore -q 8ab3c214 --target /srv/dr-lab'].includes(op)) return;
      return () => {
        if (!root()) return denied();
        for (const path of ['/etc/restic',repo,password]) {
          const entry = fs.entries.get(path);
          if (entry?.owner !== 'root' || entry.mode !== (path === '/etc/restic' ? 0o700 : 0o600))
            return guard('Depo dizini ve dosyalarının sahipliğini ve izinlerini denetle.');
        }
        if (files.get(repo) !== '/srv/restic-lab\n' || files.get(password) !== key)
          return guard('Yalnız hazır deneme deposu ve sanal parola dosyası desteklenir. Gerçek bilgi girme.');
        if (op.startsWith('snapshots')) {
          if (!packages.has('jq')) return fail('jq: command not found',127);
          return snapshot ? '8ab3c214' : fail('null');
        }
        if (op.startsWith('backup')) {
          if (!passed || files.get(dump) !== sample || [...files.keys()].some(path => path.startsWith(dir + '/') && path !== dump))
            return guard('Yalnız doğrulanmış örnek dump ile ilerle. Önce gzip -t çalıştır.');
          if (snapshot) return guard('Tek snapshot provası. İlk kopyayı kontrol et.');
          snapshot = files.get(dump)!;
          return '';
        }
        if (!snapshot) return guard('Bu provada önce bir snapshot oluştur.');
        if (op.startsWith('check')) return snapshot === sample ? '' : guard('Örnek kopya değişmiş.');
        const target = fs.entries.get(scratch);
        if (!target?.dir || target.owner !== 'root' || target.mode !== 0o700 ||
            [...fs.entries.keys()].some(path => path.startsWith(scratch + '/')))
          return guard('Ayrı, boş ve root sahipliğinde 0700 bir /srv/dr-lab dizini gerekli.');
        fs.fixture(copy,snapshot,0o600);
        return 'Simülasyon · ' + copy + ' geri yüklendi. İçeriğini cmp ile karşılaştır.';
      };
    }
    if (drill || libraryBackup) {
      if (restoreIncident && cmd === 'gzip -t ' + dir + '/bad.sql.gz') return () => {
        if (!root()) return denied();
        const path = dir + '/bad.sql.gz';
        if (files.get(path) !== 'broken') return guard('Yalnız bozuk başlangıç örneği destekleniyor.');
        return fail('gzip: ' + path + ': not in gzip format');
      };
      if (libraryBackup && cmd === 'sha256sum ' + dump) return () => {
        if (!root()) return denied();
        return files.get(dump) === sample ? trusted.trimEnd() : guard('Yalnız başlangıç arşivinin özeti doğrulandı.');
      };
      if (cmd === 'sha256sum -c ' + manifest) return () => {
        if (!root()) return denied();
        if (files.get(manifest) !== trusted) return guard('Bağımsız manifest değişmiş veya eksik.');
        if (!files.has(dump)) return fail(dump + ': FAILED open or read');
        if (files.get(dump) !== sample) return fail(dump + ': FAILED');
        checksum = true;
        return dump + ': OK';
      };
      if (libraryBackup) return;
      const probe = 'docker exec staging-db pg_isready -q -U drill -d drill_db';
      const restore = 'gzip -dc ' + dump + ' | docker exec -i staging-db psql -X -q -v ON_ERROR_STOP=1 -1 -f - -U drill -d drill_db';
      const query = "docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT count(*) FROM orders;'";
      const target = "docker exec staging-db psql -X -At -U drill -d drill_db -c 'SELECT current_database(), current_user, count(*) FROM pg_tables WHERE schemaname = $$public$$;'";
      if ([probe,restore,query].includes(cmd) || (checkTarget && cmd === target)) return () => {
        if (!packages.has('docker-ce-cli') || !running.has('docker')) return guard('Docker erişimini kontrol et.');
        // sudo on gzip does not grant access to the Docker socket on the right side of the pipe.
        const user = cmd === restore ? fs.user() : fs.actor(raw);
        if (user !== 'root' && !fs.member(user,'docker')) return denied();
        if (cmd === probe) { ready = true; return ''; }
        if (cmd === target) {
          targetChecked = !restored;
          return 'drill_db|drill|' + (restored ? '1' : '0');
        }
        if (cmd === query) return restored ? '2' : fail('ERROR:  relation "orders" does not exist');
        if (!root()) return denied();
        if (!targetChecked) return guard('Önce yalıtılmış test hedefini ve boş public şemasını kontrol edin.');
        if (!passed || !checksum || !ready || files.get(dump) !== sample || files.get(manifest) !== trusted)
          return guard('Önce gzip, bağımsız SHA-256 kaydı ve staging-db bağlantısını denetle.');
        if (restored) return fail('psql:<stdin>:1: ERROR:  relation "orders" already exists',3);
        restored = true;
        return '';
      };
    }
    if (timeshift) {
      if (cmd === 'lsblk -f' || cmd === 'lsblk -f ' + device) return () => {
        identified = true;
        return 'NAME FSTYPE UUID MOUNTPOINTS\n' +
          (cmd === 'lsblk -f' ? 'vda2 ext4 d3bd1fa3-8239-4e80-8f8b-de2ce51f5abe /\n' : '') +
          'vdb1 ext4 94a10011-83b8-48cf-b400-a0745522fa17 /mnt/snap';
      };
      if (cmd === 'df -Th /mnt/snap') return () => {
        capacity = true;
        return 'Filesystem     Type  Size  Used Avail Use% Mounted on\n/dev/vdb1      ext4  100G   1G    94G   2% /mnt/snap';
      };
      const list = 'timeshift --list --snapshot-device ' + device;
      if (cmd === list || cmd === 'timeshift --create --rsync --snapshot-device /dev/vdb1 --comments pre-change --tags O') return () => {
        if (!packages.has('timeshift')) return fail('timeshift: command not found',raw.startsWith('sudo ') ? 1 : 127);
        if (!root()) return denied();
        if (cmd === list) return captured ? 'Num  Name                 Tags  Description\n0 >  2026-01-12_09-14-08  O     pre-change' : fail('No snapshots found');
        if (!identified || !capacity) return guard('Önce lsblk ile hedefi ve df ile boş alanı incele.');
        if (captured) return guard('Bu provada tek kopya var. Gerçekte --create yeni bir görüntü daha oluşturur.');
        captured = true;
        return 'Simülasyon · Listeye bir RSYNC örneği eklendi. Gerçek disk kopyalanmadı.';
      };
    }
    if (clone) {
      if (cmd === 'findmnt -n -M ' + mount + ' -o SOURCE,FSTYPE') return () => {
        if (!targetDisk || fs.entries.get(mount) !== targetDisk) return guard('Hedef bağlantısı bulunamadı.');
        mounted = true;
        return '/dev/vdc2 ext4';
      };
      if (cmd === 'blkid -s UUID -o value /dev/vdc2') return () => {
        if (!root()) return denied();
        identified = true;
        return uuid;
      };
      if (cmd === 'tar -czf ' + archive + ' -C /mnt/kaynak etc/fstab') return () => {
        if (!root()) return denied();
        if (fs.entries.has(archive)) return guard('Mevcut arşivi koru. Prova için boş hedef kullan.');
        if (files.get(source) !== original) return guard('Yalnız hazır örneğin etc/fstab dosyası desteklenir.');
        member = original;
        reviewed = false;
        fs.fixture(archive,'SIMULATED TAR\n' + member,0o600);
        return '';
      };
      if (cmd === 'tar -tzf ' + archive || cmd === 'tar -xzf ' + archive + ' -C ' + mount + ' --keep-old-files') return () => {
        if (!root()) return denied();
        if (!member || files.get(archive) !== 'SIMULATED TAR\n' + member) return guard('Arşiv yok veya değişmiş.');
        if (cmd.startsWith('tar -t')) { reviewed = true; return 'etc/fstab'; }
        if (!reviewed || !mounted || !identified || fs.entries.get(mount) !== targetDisk) return guard('Önce arşivi, hedef bağlantısını ve UUID değerini doğrula.');
        if (fs.entries.has(fstab)) return fail('tar: etc/fstab: Cannot open: File exists',2);
        if ([...fs.entries.keys()].some(path => path.startsWith(mount + '/'))) return guard('Boş bir hedef gerekli.');
        fs.fixture(fstab,member);
        return '';
      };
      if (cmd === 'findmnt --verify --tab-file ' + fstab) return () => {
        const content = fs.fileAction(raw,'cat ' + fstab)!();
        if (typeof content !== 'string') return content;
        // Both disks are attached. A valid UUID can still refer to the source.
        if (![original.trim(),expected].includes(content.trim())) return guard('Yalnız iki bağlı diskin örnek kök satırları tanınır.');
        return 'Simülasyon · Kök kaydı çözümlenebiliyor. UUID değerini hedef aygıtla karşılaştır.';
      };
      if (cmd === 'grep -Fx "UUID=$(sudo blkid -s UUID -o value /dev/vdc2) / ext4 defaults 0 1" ' + fstab)
        return () => {
          if (!fs.member(fs.user(),'sudo') && fs.user() !== 'root') return denied();
          const data = fs.fileAction(raw,'cat ' + fstab)!();
          if (typeof data !== 'string') return data;
          return data.split('\n').includes(expected) ? expected : fail('grep · Eşleşme yok (çıkış kodu 1).');
        };
    }
  }
  return action;
}
