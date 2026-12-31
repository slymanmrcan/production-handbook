import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ubuntu } from '../src/playground/ubuntu.ts';
import { commandLines } from '../src/playground/inline-lines.ts';

function session(guide) {
  const machine = ubuntu('cloud/' + guide,{'aws unknown':'fake success'});
  const blocks = [...readFileSync('docs/cloud/' + guide + '.md','utf8').matchAll(/^```bash\n([\s\S]*?)^```/gm)]
    .map(m => commandLines(m[1].split('\n')).map(line => line.text));
  const run = command => {
    const r = machine.run(command);
    assert.ok(!r.error,command + ' · ' + r.text);
    return r.text;
  };
  const rejected = command => assert.equal(machine.run(command).error,true,command);
  return {machine,run,rejected,block:i => blocks[i].map(run),line:prefix => {
    const cmd = blocks.flat().find(s => s.startsWith(prefix));
    assert.ok(cmd,prefix); return cmd;
  }};
}

test('AWS requires an archive, signature, SSO session and selected profile', () => {
  const {run,rejected,block} = session('aws/cli');
  rejected('aws --version');
  rejected('sudo ./aws/install');
  rejected('gpg --verify awscliv2.sig awscliv2.zip && unzip awscliv2.zip && sudo ./aws/install');
  block(0);
  assert.match(run('aws --version'),/aws-cli/);
  rejected('aws sso login --profile prod');
  run('aws configure sso --profile prod');
  run('aws sso login --profile prod');
  rejected('aws sts get-caller-identity');
  run('export AWS_PROFILE=prod');
  assert.match(run('aws sts get-caller-identity'),/Reader/);
  run('export AWS_PROFILE=dev');
  rejected('aws sts get-caller-identity');
  run('aws sso logout');
  rejected('aws sts get-caller-identity --profile prod');
  rejected('aws unknown');
  rejected('aws ec2 describe-instances --output table ; whoami');
});

test('EC2 key permissions, metadata token and network query variables are session-local', () => {
  const {line,run,rejected} = session('aws/ec2');
  rejected(line('ssh -i'));
  run(line('chmod'));
  run(line('ssh -i'));
  rejected(line('curl -H'));
  run(line('TOKEN='));
  assert.match(run(line('curl -H')),/^i-/);
  const net = session('aws/networking');
  const eni = net.line('aws ec2 describe-network-interfaces');
  net.rejected(eni);
  net.run(net.line('ENI_QUERY'));
  assert.match(net.run(eni),/eni-worker/);
});

test('Google CLI requires a signed repository, refreshed index, login and project', () => {
  const {line,run,rejected} = session('google/cli');
  rejected('gcloud auth login');
  run(line('echo "deb'));
  rejected('sudo apt update');
  run(line('curl -fsSL'));
  rejected('sudo apt install -y google-cloud-cli');
  run('sudo apt update');
  run('sudo apt install -y google-cloud-cli');
  rejected('gcloud compute instances list');
  run('gcloud auth login');
  rejected('gcloud compute instances list');
  run('gcloud config set project handbook-lab');
  assert.match(run('gcloud compute instances list'),/RUNNING/);
  run('gcloud auth revoke');
  rejected('gcloud compute instances list');
});

test('Google VM tracks lifecycle, restricted SSH source, target tags and address reservation', () => {
  const {line,run,rejected} = session('google/compute');
  rejected(line('gcloud compute ssh'));
  run(line('gcloud compute instances create'));
  run(line('gcloud compute ssh'));
  rejected('sudo ufw enable');
  run(line('sudo ufw allow from'));
  run('sudo ufw enable');
  assert.match(run('sudo ufw status verbose'),/203\.0\.113\.10/);
  run(line('gcloud compute instances stop'));
  rejected(line('gcloud compute ssh'));
  run(line('gcloud compute instances start'));
  run(line('gcloud compute ssh'));
  const net = session('google/networking');
  net.rejected(line('gcloud compute ssh'));
  net.run(net.line('gcloud compute firewall-rules create allow-admin'));
  net.rejected(line('gcloud compute ssh'));
  net.run(net.line('gcloud compute instances add-tags'));
  net.run(line('gcloud compute ssh'));
  assert.doesNotMatch(net.run('gcloud compute firewall-rules list'),/0\.0\.0\.0/);
  net.run(net.line('gcloud compute addresses create'));
  assert.match(net.run('gcloud compute addresses list'),/RESERVED/);
});

test('OCI setup and security list edits require real steps within the virtual session', () => {
  const {line,machine,block,run,rejected} = session('oracle/cli');
  rejected('oci setup config');
  block(0);
  rejected('oci iam availability-domain list');
  block(1);
  block(2);
  const get = line('oci network security-list get');
  const update = line('oci network security-list update');
  rejected(update);
  assert.doesNotMatch(run(get),/443/);
  run(update);
  assert.match(run(get),/443/);
  const payload = update.replace('ingress-443','payload');
  rejected(payload);
  const edit = machine.run('nano payload.json').edit;
  assert.ok(edit);
  machine.save(edit,'[]','nano payload.json');
  rejected(payload);
  machine.save(edit,run('cat ingress-443.json'),'nano payload.json');
  run(payload);
  run(line('oci compute instance action').replace('RESET','STOP'));
  rejected(line('oci compute instance action'));
  assert.match(run(line('oci compute instance list')),/STOPPED/);
  run('export OCI_CLI_PROFILE=missing');
  rejected('oci iam availability-domain list');
});

test('OCI reserved address is allocated before association and never leaks into another session', () => {
  const {line,run,rejected} = session('oracle/network');
  const update = line('oci network public-ip update'), get = line('oci network public-ip get');
  rejected(update);
  run(line('oci network public-ip create'));
  assert.match(run(get),/AVAILABLE/);
  run(update);
  assert.match(run(get),/ASSIGNED/);
  session('oracle/network').rejected(get);
});

for (const [provider,dev,dir,initial,next] of [
  ['aws','/dev/nvme1n1','/data',50,100],['google','/dev/disk/by-id/google-app-data-disk','/srv/app',100,200],
  ['oracle','/dev/sdb','/mnt/data',50,100],
]) test(provider + ' separates attachment, formatting, fstab, device and filesystem capacity', () => {
  const {machine,line,run,rejected} = session(provider + '/storage');
  const mkfs = 'sudo mkfs.ext4 ' + dev;
  if (provider !== 'aws') rejected(mkfs);
  if (provider === 'google') {
    rejected(line('gcloud compute disks create app-data-disk-restore'));
    run(line('gcloud compute disks create'));
    run(line('gcloud compute instances attach'));
  }
  if (provider === 'oracle') run(line('oci compute volume-attachment attach-para'));
  run(mkfs);
  rejected(mkfs);
  run('sudo mkdir -p ' + dir);
  const edit = 'sudo nano /etc/fstab';
  const path = machine.run(edit).edit;
  const root = machine.files.get(path);
  const entry = 'UUID=bad ' + dir + ' ext4 defaults,noatime,' + (provider === 'oracle' ? '_netdev,' : '') + 'nofail 0 2\n';
  machine.save(path,root + entry,edit);
  rejected('sudo mount -a');
  const uuid = run('sudo blkid ' + dev).match(/UUID="([^"]+)"/)[1];
  machine.save(path,root + entry.replace('bad',uuid),edit);
  run('sudo mount -a');
  run(line({aws:'aws ec2 modify-volume',google:'gcloud compute disks resize',oracle:'oci bv volume update'}[provider]));
  assert.ok(run('lsblk').includes(next + 'G'));
  assert.ok(run('df -hT ' + dir).includes(initial + 'G'));
  run('sudo resize2fs ' + dev);
  assert.ok(run('df -hT ' + dir).includes(next + 'G'));
  if (provider === 'google') {
    run(line('gcloud compute disks snapshot'));
    run(line('gcloud compute disks create app-data-disk-restore'));
    assert.match(run('gcloud compute disks list'),/restore  200/);
  }
});

test('cloud hygiene reads names only and repeated cleanup reclaims nothing twice', () => {
  for (const guide of ['shared/iam-guardrails','shared/secrets']) {
    const {line,run} = session(guide);
    const match = line('rg ');
    assert.match(match,/^rg -il --hidden /);
    assert.doesNotMatch(run(match),/[:=]/);
  }
  const {run,line} = session('shared/cost-guardrails');
  assert.match(run(line('docker image prune')),/2GB/);
  assert.match(run(line('docker image prune')),/0B/);
  assert.match(run('docker system df'),/5GB/);
});
