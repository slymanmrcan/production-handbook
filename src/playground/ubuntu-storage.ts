import { fail, guard, type Output } from './labs/common.ts';
import { readings } from './ubuntu-outputs.ts';
import type { linuxFiles } from './ubuntu-files.ts';

type Action = () => string | Output;
const uuid = '18162ed0-2038-4afb-afde-284cf205c658';
const root = 'UUID=d3bd1fa3-8239-4e80-8f8b-de2ce51f5abe / ext4 defaults 0 1';
const entry = 'UUID=' + uuid + ' /srv/app ext4 defaults,nodev,nosuid 0 2';
const lv = '/dev/vg_data/lv_app';

export function storageSession(files: Map<string,string>, fs: ReturnType<typeof linuxFiles>, packages: Set<string>) {
  fs.fixture('/etc/fstab', root + '\n');
  let gpt = false, partition = false, pv = false, vg = false, formatted = false, mounted = false;
  let size = 0;
  const free = () => '<' + (80 - size) + '.00g';
  const directory = () => fs.entries.get('/srv/app')?.dir;
  function rows() {
    return (files.get('/etc/fstab') ?? '').split('\n').map(line =>
      line.split('#')[0].trim().replace(/\s+/g,' ')).filter(Boolean);
  }
  function valid() {
    const lines = rows();
    return lines.includes(root) && (lines.length === 1 ||
      (lines.length === 2 && lines.includes(entry) && formatted && directory()));
  }
  function disk() {
    const lines = ['sdb               80G             disk'];
    if (partition) lines.push('└─sdb1            80G ' + (pv ? 'LVM2_member ' : '            ') + 'part');
    if (size) lines.push('  └─vg_data-lv_app ' + size + 'G ' + (formatted ? 'ext4        ' : '            ') + 'lvm  ' + (mounted ? '/srv/app' : ''));
    return lines.join('\n');
  }
  function usage(type: boolean) {
    return '/dev/mapper/vg_data-lv_app ' + (type ? 'ext4 ' : '') +
      (size - 1) + 'G  24K  ' + (size === 50 ? '46G' : '65G') + '  1% /srv/app';
  }
  return (raw: string, cmd: string): Action | undefined => {
    if (['lsblk','lsblk /dev/sdb','lsblk -o NAME,SIZE,FSTYPE,TYPE,MOUNTPOINTS'].includes(cmd))
      return () => 'NAME             SIZE FSTYPE      TYPE MOUNTPOINTS\n' +
        (cmd.endsWith('/dev/sdb') ? '' : 'vda               60G             disk\n├─vda1           512M vfat        part /boot/efi\n└─vda2          59.5G ext4        part /\n') + disk();
    if (cmd === 'lsblk -f') return () => readings[cmd] + '\nsdb' + (partition ? '\n└─sdb1 ' + (pv ? 'LVM2_member' : '') : '') +
      (size ? '\n  └─vg_data-lv_app ' + (formatted ? 'ext4  ' + uuid : '') + (mounted ? ' /srv/app' : '') : '');
    if (cmd === 'findmnt /srv/app') return () => mounted ?
      'TARGET   SOURCE                      FSTYPE OPTIONS\n/srv/app /dev/mapper/vg_data-lv_app ext4   rw,nosuid,nodev' : fail('findmnt · çıkış kodu 1');
    if (cmd === 'df -hT /srv/app') return () => {
      if (!directory()) return fail('df: /srv/app: No such file or directory');
      return mounted ? 'Filesystem                 Type Size Used Avail Use% Mounted on\n' + usage(true) : readings['df -Th /'];
    };
    if (cmd === 'df -hT' || cmd === 'df -h') return () => readings[cmd] + (mounted ? '\n' + usage(cmd.endsWith('T')) : '');
    const create = 'parted /dev/sdb --script ';
    const extend = 'lvextend -L +20G -r ' + lv;
    if (![create + 'mklabel gpt',create + 'mkpart primary 1MiB 100%','partprobe /dev/sdb','pvs','vgs','lvs',
      'pvcreate /dev/sdb1','vgcreate vg_data /dev/sdb1','lvcreate -n lv_app -L 50G vg_data','mkfs.ext4 ' + lv,
      'blkid','blkid ' + lv,'findmnt --verify --quiet','mount /srv/app','umount /srv/app',extend].includes(cmd)) return;
    return () => {
      const tool = cmd.split(' ')[0];
      if (fs.actor(raw) !== 'root') return fail(tool + ': Permission denied');
      if (['parted','partprobe'].includes(tool) && !packages.has('parted')) return fail(tool + ': command not found');
      if (/^(pv|vg|lv)/.test(tool) && !packages.has('lvm2')) return fail(tool + ': command not found');
      if (tool === 'parted') {
        if (partition) return guard('Diskte bölüm var. Bölüm tablosunu yeniden yazma.');
        if (cmd.endsWith('gpt')) gpt = true;
        else if (!gpt) return fail('Error: /dev/sdb: unrecognised disk label');
        else partition = true;
        return '';
      }
      if (tool === 'partprobe') return '';
      if (cmd === 'pvs') return pv ? '  PV         VG       Fmt  PSize   PFree\n  /dev/sdb1  ' +
        (vg ? 'vg_data  ' : '         ') + 'lvm2 <80.00g ' + free() : '';
      if (cmd === 'vgs') return vg ? '  VG       #PV #LV VSize   VFree\n  vg_data    1   ' + (size ? 1 : 0) + ' <80.00g ' + free() : '';
      if (cmd === 'lvs') return size ? '  LV     VG      LSize\n  lv_app vg_data ' + size + '.00g' : '';
      if (tool === 'pvcreate') {
        if (!partition) return fail('No device found for /dev/sdb1.');
        if (pv) return guard('Fiziksel birim zaten var.');
        pv = true;
        return 'Physical volume "/dev/sdb1" successfully created.';
      }
      if (tool === 'vgcreate') {
        if (!partition) return fail('No device found for /dev/sdb1.');
        if (vg) return fail('Volume group "vg_data" already exists');
        pv = vg = true;
        return 'Volume group "vg_data" successfully created';
      }
      if (tool === 'lvcreate') {
        if (!vg) return fail('Volume group "vg_data" not found');
        if (size) return fail('Logical volume "lv_app" already exists');
        size = 50;
        return 'Logical volume "lv_app" created.';
      }
      if (tool === 'mkfs.ext4') {
        if (!size) return fail(lv + ': No such file or directory');
        if (formatted) return guard('Bu birimde zaten ext4 var. Yeniden biçimlendirme veriyi siler.');
        formatted = true;
        return 'Filesystem UUID: ' + uuid;
      }
      if (tool === 'blkid') {
        const id = lv + ': UUID="' + uuid + '" TYPE="ext4"';
        if (cmd === 'blkid') return readings.blkid + (formatted ? '\n' + id : '');
        return formatted ? id : fail('blkid · çıkış kodu 2',2);
      }
      if (tool === 'findmnt') return valid() ? '' : fail('/etc/fstab · Kök kaydını, UUID değerini, dizini ve yinelenen satırları kontrol et.');
      if (tool === 'mount') {
        if (mounted) return fail('mount: /srv/app: already mounted');
        if (!valid() || !rows().includes(entry)) return fail('mount: /srv/app: /etc/fstab kaydını ve UUID değerini kontrol et.');
        mounted = true;
        return '';
      }
      if (tool === 'umount') {
        if (!mounted) return fail('umount: /srv/app: not mounted.');
        mounted = false;
        return '';
      }
      if (!size) return fail('Logical volume not found');
      if (!formatted || !mounted) return guard('Örnekte önce ext4 dosya sistemini /srv/app altında doğrula.');
      if (size + 20 >= 80) return fail('Insufficient free space in volume group "vg_data".');
      size += 20;
      return 'Size of logical volume vg_data/lv_app changed from 50.00 GiB to 70.00 GiB.\nLogical volume vg_data/lv_app successfully resized.';
    };
  };
}
