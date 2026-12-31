// Build only the test dependencies as root. Handbook snippets run without host mounts or network.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const targets = ['ubuntu:22.04', 'ubuntu:24.04', 'debian:12'];
const selected = process.argv[2];
if (selected && !targets.includes(selected)) throw new Error('Bilinmeyen test imajı');

const scripts = ['audit','backup','bootstrap','health-check','maintenance','restore'].map(name => {
  const md = readFileSync('docs/scripts/library/' + name + '.md','utf8');
  const blocks = [...md.matchAll(/^```bash title="[^"]+\.sh" frame="code"\n(#!\/usr\/bin\/env bash\nset -Eeuo pipefail\n[\s\S]*?)^```/gm)];
  if (blocks.length !== 1) throw new Error(name + ': ana betik bulunamadı');
  return `cat >${name}.sh <<'END_SCRIPT'
${blocks[0][1]}END_SCRIPT
bash -n ${name}.sh`;
}).join('\n');

const checks = `set -Eeuo pipefail
cd /tmp
umask 077
${scripts}
expect() {
  local status=0
  local expected=$1 pattern=$2
  shift 2
  "$@" >result 2>&1 || status=$?
  if [[ $status != "$expected" ]] || ! grep -Fq "$pattern" result; then
    cat result >&2
    echo "Beklenen $expected ($pattern), alınan $status" >&2
    exit 1
  fi
}
expect 1 'root required' bash audit.sh
expect 1 'root olarak' bash bootstrap.sh
expect 1 'root required' bash maintenance.sh
expect 1 'invalid maintenance mode' env ALLOW_VOLUME_PRUNE=1 bash maintenance.sh
expect 1 'Root sahipliğinde' bash backup.sh
expect 1 'Kullanım' bash restore.sh ../db.sql.gz abc
expect 1 'Root sahipliğinde' bash restore.sh db-2026-01-12_120000.sql.gz "$(printf '%064d' 0)"
expect 2 'invalid percentage' env DISK_WARN_PERCENT=101 bash health-check.sh
expect 2 'invalid load factor' env LOAD_WARN_FACTOR=0 bash health-check.sh
# A real read of /proc, df and ss in a container without systemd or public listeners.
if [[ $(df -Pi / | awk 'NR==2 {print $5}') == - ]]; then
  # Some overlay filesystems have no inode accounting. Exercise the fail-closed
  # path first, then repeat the same probe against the private tmpfs.
  expect 2 'missing inodes' bash health-check.sh
  sed 's|df -Pi / |df -Pi /tmp |' health-check.sh >tmpfs-check.sh
  expect 1 'no TCP listener on 443' bash tmpfs-check.sh
  echo 'Overlay inode bilgisi vermedi. İkinci ölçüm /tmp üzerinde yapıldı.'
else
  expect 1 'no TCP listener on 443' bash health-check.sh
fi
grep -Eq '^memory [0-9]+%' result
grep -Eq '^inodes [0-9]+%' result
grep -Eq '^disk [0-9]+%' result
grep -Fq 'ssh.service inactive' result
echo '6 betik, yetki ve girdi denetimleri, Linux kaynak ve dinleyici kontrolleri geçti.'
${readFileSync('tests/linux-postgres.sh','utf8')}`;

for (const target of selected ? [selected] : targets) {
  console.log(target);
  const image = execFileSync('docker',['build','-q','-'],{
    encoding:'utf8', stdio:['pipe','pipe','inherit'],
    input:`FROM ${target} AS tools
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends iproute2 procps systemd postgresql
FROM tools
USER postgres
HEALTHCHECK CMD test -r /proc/loadavg
`,
  }).trim();
  execFileSync('docker',['run','--rm','-i','--network=none','--read-only','--tmpfs=/tmp:noexec,nosuid,nodev,size=128m',
    '--tmpfs=/var/run/postgresql:noexec,nosuid,nodev,size=2m,mode=1777',
    '--cap-drop=ALL','--security-opt=no-new-privileges:true','--cpus=1','--memory=256m','--pids-limit=64',
    '--log-opt=max-size=1m','--log-opt=max-file=2',image,'bash','-s'],{ input:checks, stdio:['pipe','inherit','inherit'] });
}
