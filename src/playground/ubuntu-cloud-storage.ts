import { fail, guard, noMatch, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';

// One data disk per guide. Provider capacity, filesystem size and mount state are distinct.
export function cloudDisk(provider: string, fs: ReturnType<typeof linuxFiles>, files: Map<string,string>) {
  const aws = provider === 'aws', google = provider === 'google';
  const dev = aws ? '/dev/nvme1n1' : google ? '/dev/disk/by-id/google-app-data-disk' : '/dev/sdb';
  const mount = aws ? '/data' : google ? '/srv/app' : '/mnt/data';
  const uuid = '29a11400-e219-411a-8ae5-c389e19447aa';
  const root = 'LABEL=cloudimg-rootfs / ext4 defaults 0 1';
  fs.fixture('/etc/fstab',root + '\n');
  let size = google ? 0 : 50, attached = aws ? 'ebs' : '', format = '', capacity = 0;
  let mounted = false, snapshot = 0, restored = 0;
  const visible = () => attached && attached !== 'iscsi';
  const missing = fail('Aygıt bulunamadı. Bağlantıyı ve lsblk çıktısını denetle.');
  const row = () => `${dev}  ${format}  ${capacity}G  1G  ${capacity-1}G  2%  ${mount}`;
  const rootRow = '/dev/root  ext4  30G  6G  24G  20%  /';
  const commands: Record<string, () => string | Output> = {
    'lsblk': () => 'NAME       SIZE TYPE MOUNTPOINTS\nroot        30G disk /' +
      (visible() ? '\n' + (aws ? 'nvme1n1' : 'sdb') + '       ' + size + 'G disk ' + (mounted ? mount : '') : ''),
    'sudo blkid': () => '/dev/root: LABEL="cloudimg-rootfs" TYPE="ext4"' +
      (format ? `\n${dev}: UUID="${uuid}" TYPE="${format}"` : ''),
    ['sudo blkid ' + dev]: () => format ? `${dev}: UUID="${uuid}" TYPE="${format}"` : fail('İmza bulunamadı.',2),
    ['sudo blkid -s UUID -o value ' + dev]: () => format ? uuid : fail('UUID bulunamadı.',2),
    ['ls -l ' + dev]: () => visible() ? dev + ' -> ../../sdb' : missing,
    'sudo mount -a': () => {
      const rows = (files.get('/etc/fstab') ?? '').split('\n').map(s => s.split('#')[0].trim().replace(/\s+/g,' ')).filter(Boolean);
      if (!rows.includes(root) || rows.length > 2) return guard('Kök kaydını koru ve yinelenen satırları kaldır.');
      if (rows.length === 1) return '';
      const options = aws || google ? 'defaults,noatime,nofail' : 'defaults,noatime,_netdev,nofail';
      if (!format || !rows.includes(`UUID=${uuid} ${mount} ${format} ${options} 0 2`))
        return guard('UUID, hedef, dosya sistemi ve seçenekleri örnekle karşılaştır.');
      return attachMount();
    },
    ['df -hT ' + mount]: () => !fs.entries.get(mount)?.dir ? fail('df: No such file or directory') :
      'Filesystem  Type  Size  Used  Avail  Use%  Mounted on\n' + (mounted ? row() : rootRow),
    'df -hT': () => 'Filesystem  Type  Size  Used  Avail  Use%  Mounted on\n' + rootRow + (mounted ? '\n' + row() : ''),
    ['df -hT | grep ' + mount]: () => mounted ? row() : noMatch,
    ['mount | grep ' + mount]: () => mounted ? dev + ' on ' + mount + ' type ' + format + ' (rw,noatime)' : noMatch,
    ['findmnt ' + mount]: () => mounted ? 'TARGET  SOURCE  FSTYPE\n' + mount + '  ' + dev + '  ' + format : noMatch,
    ['sudo mount ' + dev + ' ' + mount]: attachMount,
    ['sudo resize2fs ' + dev]: () => resize('ext4'),
    ['sudo xfs_growfs ' + mount]: () => resize('xfs'),
  };
  function attachMount() {
    if (!format || !fs.entries.get(mount)?.dir) return fail('mount: Dosya sistemi veya bağlama dizini eksik.');
    mounted = true;
    return '';
  }
  function resize(type: string) {
    if (format !== type || (type === 'xfs' && !mounted)) return guard('Dosya sistemi türünü ve bağlantıyı doğrula.');
    if (capacity === size) return 'Boyut değişmedi.';
    capacity = size;
    return type + ' · ' + capacity + ' GiB';
  }
  function grow(next: number) {
    if (!size || size >= next) return fail('Önce mevcut disk kapasitesini denetle.');
    size = next;
    return 'Disk kapasitesi ' + size + ' GiB. Dosya sistemini ayrıca kontrol et.';
  }
  for (const type of ['ext4','xfs']) commands['sudo mkfs.' + type + ' ' + dev] = () => {
    if (!visible()) return missing;
    if (format || mounted) return guard('Diskte imza var. Yeniden biçimlendirme reddedildi.');
    format = type;
    capacity = size;
    return 'Filesystem UUID: ' + uuid;
  };
  if (aws) Object.assign(commands,{
    'aws ec2 modify-volume --volume-id "$VOL" --size 100': () => grow(100),
    'aws ec2 create-snapshot --volume-id "$VOL" --description "prod-data-snapshot"': () => {
      if (snapshot) return guard('Örnek snapshot zaten alındı.');
      snapshot = size;
      return '{"SnapshotId":"snap-0123456789abcdef0","State":"pending"}';
    },
    'aws ec2 describe-snapshots --owner-ids self --output table': () => snapshot ?
      'snap-0123456789abcdef0  vol-0123456789abcdef0  completed  ' + snapshot + ' GiB' : '',
    "aws ec2 describe-snapshots --snapshot-ids \"$SNAP\" --query 'Snapshots[0].[VolumeId,State]' --output text":
      () => snapshot ? 'vol-0123456789abcdef0\tcompleted' : fail('InvalidSnapshot.NotFound'),
  });
  if (google) Object.assign(commands,{
    'gcloud compute disks create app-data-disk --size 100GB --zone europe-west1-b --type pd-balanced': () => {
      if (size) return fail('Disk already exists');
      size = 100;
      return 'app-data-disk  europe-west1-b  100  READY';
    },
    'gcloud compute instances attach-disk app-01 --zone europe-west1-b --disk app-data-disk --device-name app-data-disk': () => {
      if (!size || attached) return fail('Disk eksik veya zaten bağlı.');
      attached = 'google';
      return 'Updated [app-01].';
    },
    'gcloud compute disks resize app-data-disk --size 200GB --zone europe-west1-b': () => grow(200),
    'gcloud compute disks snapshot app-data-disk --zone europe-west1-b --snapshot-names app-data-disk-20260328': () => {
      if (!size || snapshot) return fail('Kaynak disk eksik veya snapshot adı kullanımda.');
      snapshot = size;
      return 'app-data-disk-20260328  READY';
    },
    'gcloud compute disks create app-data-disk-restore --source-snapshot app-data-disk-20260328 --zone europe-west1-b': () => {
      if (!snapshot || restored) return fail('Snapshot eksik veya hedef zaten var.');
      restored = snapshot;
      return 'app-data-disk-restore  ' + restored + '  READY';
    },
    'gcloud compute snapshots list': () => snapshot ? 'app-data-disk-20260328  app-data-disk  READY' : '',
    'gcloud compute disks list': () => (size ? 'app-data-disk  ' + size + '  READY' : '') +
      (restored ? '\napp-data-disk-restore  ' + restored + '  READY' : ''),
  });
  if (provider === 'oracle') {
    commands['oci bv volume update --volume-id "$VOLUME_ID" --size-in-gbs 100'] = () => grow(100);
    commands['oci compute volume-attachment list --compartment-id "$C" --instance-id "$INSTANCE_ID" --all'] =
      () => JSON.stringify({data:attached ? [{type:attached,'lifecycle-state':'ATTACHED'}] : []});
    for (const kind of ['paravirtualized','iscsi']) {
      commands['oci compute volume-attachment attach-' + kind + '-volume --instance-id "$INSTANCE_ID" --volume-id "$VOLUME_ID"'] = () => {
        if (attached) return fail('Volume already attached');
        attached = kind;
        return kind === 'iscsi' ? 'ATTACHED · iSCSI oturumu henüz açılmadı.' : 'ATTACHED';
      };
    }
    for (const op of ['sudo growpart /dev/sdb 1','sudo resize2fs /dev/sdb1','sudo pvresize /dev/sdb',
      'sudo lvextend -r -l +100%FREE /dev/mapper/vg0-data'])
      commands[op] = () => guard('Bu diskte bölüm veya LVM yok. lsblk ile katmanları doğrula.');
    commands['sudo chown deployer:deployer /mnt/data'] = () => {
      if (!mounted) return guard('Önce veri diskini bağla.');
      const entry = fs.entries.get(mount)!;
      entry.owner = entry.group = 'deployer';
      return '';
    };
  }
  return { commands, size: () => size };
}
