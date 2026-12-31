import { fail, guard, noMatch, type Output } from './labs/common.ts';
import type { linuxFiles } from './ubuntu-files.ts';
import { cloudDisk } from './ubuntu-cloud-storage.ts';
import { readings } from './ubuntu-outputs.ts';

type Actions = Record<string, () => string | Output>;
type Files = ReturnType<typeof linuxFiles>;
const json = (data: unknown) => JSON.stringify(data,null,2);
const notInstalled = (name: string) => fail(name + ': command not found',127);

function awsLab(page: string, fs: Files, packages: Set<string>, vars: Map<string,string>, size: () => number) {
  const cli = page === 'cli';
  let installed = !cli, zip = false, signature = false, verified = false, extracted = false;
  let token = false;
  const profiles = new Set<string>(), signedIn = new Set<string>(), queries = new Set<string>();
  const profile = () => vars.get('AWS_PROFILE') ?? 'default';
  const instance = 'i-0123456789abcdef0', vol = 'vol-0123456789abcdef0';
  const sg = 'sg-0123456789abcdef0';
  const missing = fail('Unable to locate credentials. SSO profilini, oturumu ve AWS_PROFILE değerini doğrula.');
  const identity = () => json({UserId:'lab:ops',Account:'123456789012',Arn:'arn:aws:sts::123456789012:assumed-role/Reader/ops'});
  const config = (name: string) => 'NAME     VALUE\nprofile  ' + name + '\nregion   ' +
    (profiles.has(name) ? 'eu-central-1' : '<not set>') + '\nsource   ' + (signedIn.has(name) ? 'sso' : '<not set>');
  const instanceRow = () => 'InstanceId           State    PublicIP      PrivateIP\n' + instance + '  running  203.0.113.20  10.0.1.20';
  const volume = () => `VolumeId               Size  State\n${vol}  ${size()}    in-use`;
  const groups = () => sg + '  SSH 203.0.113.10/32  HTTP/HTTPS 0.0.0.0/0';
  const commands: Actions = {
    'aws --version': () => 'aws-cli/2.x Linux/x86_64 · simülasyon',
    'command -v aws': () => installed ? '/usr/local/bin/aws' : fail('aws bulunamadı'),
    'aws configure list-profiles': () => [...profiles].join('\n'),
    'aws configure list': () => config(profile()),
    'aws configure list --profile prod': () => config('prod'),
    'aws sts get-caller-identity': identity,
    'aws sts get-caller-identity --profile prod': identity,
    'aws s3 ls s3://handbook-lab-backups/': () => '                           PRE daily/',
    'aws ec2 describe-instances --output table': instanceRow,
    'aws ec2 describe-instances --region eu-central-1': () => json({Reservations:[{Instances:[{InstanceId:instance,State:{Name:'running'}}]}]}),
    "aws ec2 describe-instances --query 'Reservations[*].Instances[*].{ID:InstanceId,State:State.Name,PublicIP:PublicIpAddress,PrivateIP:PrivateIpAddress}' --output table": instanceRow,
    "aws ec2 describe-instances --filters \"Name=instance-state-name,Values=running\" --query 'Reservations[*].Instances[*].{Name:Tags[?Key==`Name`].Value | [0],ID:InstanceId,IP:PublicIpAddress,State:State.Name}' --output table":
      () => 'Name    ID                   IP            State\nweb-01  ' + instance + '  203.0.113.20  running',
    'aws ec2 describe-security-groups --output table': groups,
    'aws ec2 describe-volumes --output json': () => json({Volumes:[{VolumeId:vol,Size:size(),State:'in-use'}]}),
    'aws ec2 describe-volumes --output table': volume,
    'aws ec2 describe-snapshots --owner-ids self --output table': () => 'snap-0123456789abcdef0  ' + vol + '  completed',
    'aws ec2 describe-volumes --volume-ids "$VOL" --output table': volume,
    'aws ec2 describe-volumes --filters Name=status,Values=in-use --output table': volume,
    'aws ec2 describe-addresses --output table': () => 'PublicIp      InstanceId\n203.0.113.20  ' + instance,
    'aws ec2 describe-vpcs --output table': () => 'vpc-lab  10.0.0.0/16  available',
    'aws ec2 describe-subnets --output table': () => 'subnet-edge  10.0.1.0/24  vpc-lab',
    'aws ec2 describe-route-tables --output table': () => 'rtb-edge  subnet-edge  0.0.0.0/0  igw-lab',
    'aws ec2 describe-internet-gateways --output table': () => 'igw-lab  vpc-lab  available',
    'aws ec2 describe-network-acls --output table': () => 'acl-edge  subnet-edge  vpc-lab',
  };
  commands['aws ec2 describe-instances --profile prod --region eu-central-1'] = commands['aws ec2 describe-instances --region eu-central-1'];
  if (cli) {
    commands['curl -fsS https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip -o awscliv2.zip'] = () => {
      zip = true; verified = false; return '';
    };
    commands['curl -fsS https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip.sig -o awscliv2.sig'] = () => {
      signature = true; verified = false; return '';
    };
    commands['gpg --verify awscliv2.sig awscliv2.zip'] = () => {
      if (!zip || !signature || !packages.has('gnupg')) return fail('İmza, arşiv veya GPG eksik.');
      verified = true;
      return 'Simülasyon · Örnek imza eşleşti.';
    };
    commands['unzip awscliv2.zip'] = () => {
      if (!packages.has('unzip')) return notInstalled('unzip');
      if (!verified) return guard('Önce arşiv imzasını doğrula.');
      extracted = true; return 'extracting: aws/install';
    };
    commands['sudo ./aws/install'] = () => {
      if (!extracted) return guard('Doğrulanmış arşivi aç.');
      installed = true; return '/usr/local/bin/aws --version';
    };
    for (const name of ['dev','staging','prod']) {
      commands['aws configure sso --profile ' + name] = () => {
        profiles.add(name); signedIn.delete(name);
        return 'Simülasyon · ' + name + ' profili hazır. Oturum aç.';
      };
      commands['aws sso login --profile ' + name] = () => {
        if (!profiles.has(name)) return fail('The config profile could not be found');
        signedIn.add(name); return 'Simülasyon · ' + name + ' oturumu açıldı.';
      };
    }
    for (const setting of ['region eu-central-1','output json']) commands['aws configure set ' + setting + ' --profile prod'] =
      () => profiles.has('prod') ? '' : guard('Önce prod SSO profilini yapılandır.');
    commands["compgen -e | grep '^AWS_'"] = () => [...vars.keys()].filter(k => k.startsWith('AWS_')).join('\n') || noMatch;
    commands['aws sso logout'] = () => { signedIn.clear(); return ''; };
  } else if (page === 'ec2') {
    fs.fixture('/home/ops/aws-prod.pem','SIMULATION\n',0o644,'ops');
    commands['ssh -i aws-prod.pem ubuntu@203.0.113.20'] = () =>
      fs.entries.get('/home/ops/aws-prod.pem')?.mode === 0o400 ? 'Simülasyon · Ubuntu 24.04 LTS · web-01' : fail('Bad permissions or missing key.');
    commands['cloud-init status --long'] = () => 'status: done\nextended_status: done\ndetail: DataSourceEc2';
    commands['TOKEN=$(curl -X PUT -H "X-aws-ec2-metadata-token-ttl-seconds: 60" -s http://169.254.169.254/latest/api/token)'] =
      () => { token = true; return ''; };
    commands['curl -H "X-aws-ec2-metadata-token: $TOKEN" -s http://169.254.169.254/latest/meta-data/instance-id'] =
      () => token ? instance : fail('IMDSv2 · 401 Unauthorized');
  }
  for (const [name,query,call,output] of [
    ['GROUP_QUERY','Reservations[].Instances[].SecurityGroups[].GroupId','describe-instances --instance-ids "$INSTANCE_ID"',sg],
    ['ENI_QUERY','NetworkInterfaces[].[NetworkInterfaceId,Attachment.InstanceId]','describe-network-interfaces --filters "Name=group-id,Values=$SG_ID"','eni-edge\t' + instance + '\neni-worker\ti-00000000000000001'],
    ['MAPPING_QUERY','Reservations[0].Instances[0].BlockDeviceMappings[].[DeviceName,Ebs.VolumeId,Ebs.DeleteOnTermination]','describe-instances --instance-ids "$INSTANCE_ID"','/dev/sdf\t' + vol + '\tFalse'],
  ]) {
    commands[name + "='" + query + "'"] = () => { queries.add(name); return ''; };
    commands['aws ec2 ' + call + ' --query "$' + name + '" --output text'] = () => queries.has(name) ? output : fail(name + ' tanımlı değil.');
  }
  return {commands, check(raw:string) {
    if (!raw.startsWith('aws ')) return;
    if (!installed) return notInstalled('aws');
    if (cli && !/^aws (configure |sso |--version)/.test(raw) && !signedIn.has(raw.includes('--profile prod') ? 'prod' : profile())) return missing;
  }};
}

function googleLab(page: string, packages: Set<string>, files: Map<string,string>, fs: Files) {
  const cli = page === 'cli';
  let loggedIn = !cli, project = !cli, indexed = false;
  let state = page === 'compute' ? '' : 'RUNNING', metadata = false, tagged = page !== 'networking';
  let reserved = cli, active = false;
  const rules = new Map<string,string>(), ufw = new Set<string>();
  const repo = 'deb [signed-by=/usr/share/keyrings/cloud.google.gpg] https://packages.cloud.google.com/apt cloud-sdk main';
  const source = '/etc/apt/sources.list.d/google-cloud-sdk.list', key = '/usr/share/keyrings/cloud.google.gpg';
  const hasRepo = () => files.get(source)?.trim() === repo && files.get(key) === 'SIMULATED-KEY';
  const list = () => 'NAME    STATUS      ZONE' + (state ? '\napp-01  ' + state + '  europe-west1-b' : '');
  const addresses = () => 'NAME           ADDRESS       STATUS    REGION' + (reserved ? '\napp-public-ip  203.0.113.31  RESERVED  europe-west1' : '');
  const commands: Actions = {
    'gcloud --version': () => 'Google Cloud SDK · simülasyon',
    'gcloud auth login': () => { loggedIn = true; return 'Simülasyon · ops@example.com'; },
    'gcloud auth revoke': () => { loggedIn = false; return 'Revoked credentials.'; },
    'gcloud auth list': () => loggedIn ? 'ACTIVE  ACCOUNT\n*       ops@example.com' : 'No credentialed accounts.',
    'gcloud config set project handbook-lab': () => {
      if (!loggedIn) return guard('Önce sanal hesabı doğrula.');
      project = true; return 'Updated property [core/project].';
    },
    'gcloud config list': () => '[core]\naccount = ' + (loggedIn ? 'ops@example.com' : '(unset)') + '\nproject = ' + (project ? 'handbook-lab' : '(unset)'),
    'gcloud compute instances list': list,
    'gcloud compute instances list --format="table(name,status,zone)"': list,
    'gcloud compute zones list': () => 'europe-west1-b  europe-west1  UP',
    'gcloud compute regions list': () => 'europe-west1  UP',
    'gcloud compute disks list --format="table(name,sizeGb,zone)"': () => 'app-01  30  europe-west1-b',
    'gcloud compute addresses list': addresses,
    'gcloud compute addresses list --format="table(name,address,status,region)"': addresses,
    'gcloud compute addresses create app-public-ip --region europe-west1': () => {
      if (reserved) return fail('Address already exists');
      reserved = true; return 'Created [app-public-ip].';
    },
    'gcloud compute firewall-rules list': () => 'NAME  ALLOW  SOURCE  TARGET_TAGS\n' + [...rules].map(([n,r]) => n + '  ' + r + '  app-server').join('\n'),
    'gcloud compute instances add-tags app-01 --zone europe-west1-b --tags app-server': () => {
      if (!state) return fail('Instance not found');
      tagged = true; return 'Updated [app-01].';
    },
    "gcloud compute instances describe app-01 --zone europe-west1-b --format='get(tags.items)'": () => tagged ? 'app-server' : '',
    'gcloud compute ssh app-01 --zone europe-west1-b': () => state === 'RUNNING' && tagged && rules.has('allow-admin-ssh') ?
      'Simülasyon · app-01 bağlantısı açıldı.' : fail('SSH · Instance durumunu, etiketi ve yönetim iznini denetle.'),
    'gcloud compute instances create app-01 --zone europe-west1-b --machine-type e2-medium --image-family debian-12 --image-project debian-cloud --boot-disk-size 30GB --tags app-server': () => {
      if (state) return fail('Instance already exists');
      state = 'RUNNING'; tagged = true; return list();
    },
    'gcloud compute instances add-metadata app-01 --zone europe-west1-b --metadata-from-file startup-script=./startup.sh': () => {
      if (!state) return fail('Instance not found');
      metadata = true; return 'Updated [app-01].';
    },
    'gcloud compute instances get-serial-port-output app-01 --zone europe-west1-b': () =>
      state ? 'app-01: ' + state + (metadata ? '\nstartup-script configured' : '') : fail('Instance not found'),
  };
  for (const [name,ports,cidr] of [['allow-admin-ssh','tcp:22','203.0.113.10/32'],['allow-app','tcp:80,tcp:443','0.0.0.0/0']]) {
    if (page !== 'networking') rules.set(name,ports + '  ' + cidr);
    commands[`gcloud compute firewall-rules create ${name} --network default --allow ${ports} --source-ranges ${cidr} --target-tags app-server`] = () => {
      if (rules.has(name)) return fail('Firewall rule already exists');
      rules.set(name,ports + '  ' + cidr);
      return 'Created [' + name + '].';
    };
  }
  for (const op of ['stop','start','reset']) commands['gcloud compute instances ' + op + ' app-01 --zone europe-west1-b'] = () => {
    if (state !== (op === 'start' ? 'TERMINATED' : 'RUNNING')) return fail('Instance durumu bu işleme uygun değil.');
    state = op === 'stop' ? 'TERMINATED' : 'RUNNING';
    return list();
  };
  if (cli) {
    commands['echo "' + repo + '" | sudo tee ' + source] = () => {
      fs.fixture(source,''); files.set(source,repo + '\n'); indexed = false; return repo;
    };
    commands['curl -fsSL https://packages.cloud.google.com/apt/doc/apt-key.gpg | sudo gpg --dearmor -o ' + key] = () => {
      if (!packages.has('gnupg')) return notInstalled('gpg');
      fs.fixture(key,'SIMULATED-KEY'); indexed = false; return '';
    };
    commands['sudo apt update'] = () => {
      indexed = hasRepo();
      if (files.has(source) && !indexed) return fail('E: Depo kaydını ve imza anahtarını doğrula.');
      return (indexed ? 'Hit: packages.cloud.google.com cloud-sdk InRelease\n' : '') + 'Reading package lists... Done';
    };
    commands['sudo apt install -y google-cloud-cli'] = () => {
      if (!indexed || !hasRepo()) return fail('E: Unable to locate package google-cloud-cli');
      packages.add('google-cloud-cli'); return 'Setting up google-cloud-cli';
    };
  }
  if (page === 'compute') {
    for (const rule of ['default deny incoming','allow from 203.0.113.10 to any port 22 proto tcp','allow 80/tcp','allow 443/tcp']) {
      commands['sudo ufw ' + rule] = () => {
        if (state !== 'RUNNING') return guard('Önce app-01 makinesini başlat.');
        ufw.add(rule); return 'Rule updated';
      };
    }
    commands['sudo ufw enable'] = () => {
      if (!ufw.has('allow from 203.0.113.10 to any port 22 proto tcp') || state !== 'RUNNING') return guard('Önce yönetim erişimini doğrula.');
      active = true; return 'Firewall is active and enabled on system startup';
    };
    commands['sudo ufw status verbose'] = () => active ? 'Status: active\n' + [...ufw].join('\n') : 'Status: inactive';
  }
  return {commands, check(raw:string) {
    if (!raw.startsWith('gcloud ')) return;
    if (cli && !packages.has('google-cloud-cli')) return notInstalled('gcloud');
    if (raw.startsWith('gcloud compute ') && (!loggedIn || !project)) return fail('Etkin hesabı ve projeyi doğrula.');
  }};
}

function oracleLab(page: string, fs: Files, files: Map<string,string>, packages: Set<string>, vars: Map<string,string>, size: () => number) {
  const cli = page === 'cli';
  const config = '/home/ops/.oci/config', pem = '/home/ops/.oci/oci_api_key.pem';
  let venv = false, installed = !cli, configured = !cli, inspected = false;
  let instance = 'RUNNING', ip = '', https = false;
  const publicIp = () => ({id:'ocid1.publicip.lab','ip-address':'203.0.113.32','lifecycle-state':ip,'private-ip-id':ip === 'ASSIGNED' ? 'ocid1.privateip.lab' : null});
  const machine = () => ({'display-name':'web-01','lifecycle-state':instance});
  const rule = {description:'HTTPS',protocol:'6',source:'0.0.0.0/0',sourceType:'CIDR_BLOCK',tcpOptions:{destinationPortRange:{min:443,max:443}}};
  const ingress = () => ({'ingress-security-rules':https ? [rule] : []});
  const route = {'route-rules':[{destination:'0.0.0.0/0','network-entity-id':'ocid1.internetgateway.lab'}]};
  const volume = () => ({id:'ocid1.volume.lab','size-in-gbs':size(),'lifecycle-state':'AVAILABLE'});
  const list = (data:unknown) => json({data:[data]});
  const commands: Actions = {
    'oci --version': () => '3.x · simülasyon',
    'oci setup config --help': () => 'Usage: oci setup config [OPTIONS]',
    'oci iam availability-domain list': () => list({name:'LAB:EU-FRANKFURT-1-AD-1'}),
    'oci iam compartment list --compartment-id "$TENANCY_OCID" --all': () => list({name:'lab',id:'ocid1.compartment.lab'}),
    'oci iam region-subscription list --tenancy-id "$TENANCY_OCID"': () => list({'region-name':'eu-frankfurt-1',status:'READY'}),
    'oci compute instance list --compartment-id "$C" --all': () => list(machine()),
    'oci compute instance list --compartment-id "$C" --all --output table': () => 'web-01  ' + instance,
    'oci bv volume list --compartment-id "$C" --all': () => list(volume()),
    'oci bv volume get --volume-id "$VOLUME_ID"': () => json({data:volume()}),
    'oci network vcn list --compartment-id "$C" --all': () => list({'display-name':'lab','cidr-block':'10.0.0.0/16'}),
    'oci network subnet list --compartment-id "$C" --all': () => list({'display-name':'edge','cidr-block':'10.0.1.0/24','lifecycle-state':'AVAILABLE'}),
    'oci network subnet list --compartment-id "$C" --all --output table --query \'data[*].{Name:"display-name", State:"lifecycle-state", CIDR:"cidr-block"}\'': () => 'Name  State      CIDR\nedge  AVAILABLE  10.0.1.0/24',
    'oci network internet-gateway list --compartment-id "$C" --vcn-id "$VCN_ID" --all': () => list({id:'ocid1.internetgateway.lab','is-enabled':true,'lifecycle-state':'AVAILABLE'}),
    'oci network route-table list --compartment-id "$C" --vcn-id "$VCN_ID" --all': () => list(route),
    'oci network route-table get --rt-id "$ROUTE_TABLE_ID"': () => json({data:route}),
    'oci network route-table get --rt-id "$ROUTE_TABLE_ID" | jq -r --arg id "$IG_ID" -f route.jq': () => '0.0.0.0/0',
    'oci network internet-gateway get --ig-id "$IG_ID" | jq -r \'.data | .["lifecycle-state"], .["is-enabled"]\'': () => 'AVAILABLE\ntrue',
    'oci network security-list list --compartment-id "$C" --vcn-id "$VCN_ID" --all': () => list(ingress()),
    'oci network security-list get --security-list-id "$SECURITY_LIST_ID"': () => {
      inspected = true; return json({data:ingress()});
    },
    'oci network nsg list --compartment-id "$C" --vcn-id "$VCN_ID" --all': () => list({'display-name':'admin',id:'ocid1.nsg.lab'}),
    'oci network nsg rules list --nsg-id "$NSG_ID" --all': () => list({direction:'INGRESS',source:'203.0.113.10/32',protocol:'6','tcp-options':{'destination-port-range':{min:22,max:22}}}),
    'oci network public-ip list --compartment-id "$C" --lifetime RESERVED --all': () => json({data:ip ? [publicIp()] : []}),
    'oci network public-ip get --public-ip-id "$PUBLIC_IP_ID"': () => ip ? json({data:publicIp()}) : fail('NotAuthorizedOrNotFound'),
    'oci network public-ip create --compartment-id "$C" --lifetime RESERVED --display-name prod-web-01-ip': () => {
      if (ip) return guard('Bu örnekte ayrılmış adres zaten var.');
      ip = 'AVAILABLE'; return json({data:publicIp()});
    },
    'oci network public-ip update --public-ip-id "$PUBLIC_IP_ID" --private-ip-id "$PRIVATE_IP_ID"': () => {
      if (!ip) return fail('NotAuthorizedOrNotFound');
      ip = 'ASSIGNED'; return json({data:publicIp()});
    },
  };
  commands['oci network subnet list --compartment-id "$C" --vcn-id "$VCN_ID" --all'] = commands['oci network subnet list --compartment-id "$C" --all'];
  if (page === 'overview') {
    const path = '/home/ops/.ssh/id_ed25519';
    commands['ssh-keygen -t ed25519 -a 100 -C "oci-prod"'] = () => {
      if (fs.entries.has(path)) return guard('Mevcut SSH anahtarının üzerine yazılamaz.');
      fs.fixture(path,'SIMULATION\n',0o600,'ops');
      fs.fixture(path + '.pub','SIMULATION-PUBLIC\n',0o644,'ops');
      return 'Simülasyon · SSH anahtarı hazır. Gerçek anahtar üretilmedi.';
    };
    commands['ssh-keygen -lf ~/.ssh/id_ed25519.pub'] = () =>
      fs.entries.has(path + '.pub') ? '256 SHA256:SIMULATION oci-prod (ED25519)' : fail('No such file or directory');
  }
  for (const op of ['RESET','SOFTRESET','STOP','START']) commands['oci compute instance action --instance-id "$INSTANCE_ID" --action ' + op] = () => {
    if (instance !== (op === 'START' ? 'STOPPED' : 'RUNNING')) return fail('IncorrectState');
    instance = op === 'STOP' ? 'STOPPED' : 'RUNNING';
    return json({data:machine()});
  };
  if (cli) {
    commands['python3 -m venv ~/.oci-cli'] = () => {
      if (!packages.has('python3-venv')) return fail('python3-venv gerekli.');
      venv = true; return '';
    };
    commands['~/.oci-cli/bin/python -m pip install "oci-cli==${OCI_VERSION:?}"'] = () => {
      if (!venv) return fail('Sanal ortam bulunamadı.');
      installed = true; return 'Simülasyon · oci-cli kuruldu.';
    };
    commands['oci setup config'] = () => {
      if (configured) return guard('Mevcut profil korunuyor.');
      fs.fixture(config,'[DEFAULT]\nregion=eu-frankfurt-1\n',0o600,'ops');
      fs.fixture(pem,'SIMULATION\n',0o600,'ops');
      configured = true; return 'Simülasyon · DEFAULT profili hazır. Örnek açık anahtar kayıtlı.';
    };
    commands['chmod 600 ~/.oci/config ~/.oci/oci_api_key.pem'] = () => {
      if (!fs.entries.has(config) || !fs.entries.has(pem)) return fail('Dosya bulunamadı.');
      fs.entries.get(config)!.mode = fs.entries.get(pem)!.mode = 0o600;
      return '';
    };
    commands["stat -c '%a %n' ~/.oci/config ~/.oci/oci_api_key.pem"] = () =>
      fs.entries.has(config) && fs.entries.has(pem) ? [config,pem].map(p => fs.entries.get(p)!.mode.toString(8) + ' ' + p).join('\n') : fail('Dosya bulunamadı.');
    for (const p of [config,pem]) commands['test -f ' + p.replace('/home/ops','~') + ' && echo ok'] = () =>
      fs.entries.has(p) ? 'ok' : fail('Dosya bulunamadı.');
    fs.fixture('/home/ops/ingress-443.json',json([rule]),0o600,'ops');
    for (const file of ['ingress-443.json','payload.json']) {
      commands['oci network security-list update --security-list-id "$SECURITY_LIST_ID" --ingress-security-rules file://' + file] = () => {
        if (!inspected) return guard('Önce geçerli kuralları oku.');
        const content = files.get(fs.cwd() + '/' + file);
        try {
          if (!content || JSON.stringify(JSON.parse(content)) !== JSON.stringify([rule]))
            return guard('Yalnız rehberdeki HTTPS kuralı ve alan sırası desteklenir.');
        } catch { return fail('Geçersiz JSON.'); }
        inspected = false; https = true; return json({data:ingress()});
      };
    }
  }
  return {commands, check(raw:string) {
    if (!raw.startsWith('oci ')) return;
    if (!installed || (cli && !vars.get('PATH')?.includes('/home/ops/.oci-cli/bin'))) return notInstalled('oci');
    if (!/^oci (setup |--version)/.test(raw) && (!configured || (cli && (!fs.entries.has(config) || !fs.entries.has(pem))) ||
      (vars.get('OCI_CLI_PROFILE') ?? 'DEFAULT') !== 'DEFAULT')) return fail('OCI profili veya anahtar eksik.');
  }};
}

function sharedLab(page:string, fs:Files) {
  const commands: Actions = {};
  if (page === 'iam-guardrails') {
    commands['rg -il --hidden "AKIA|BEGIN .* PRIVATE KEY|secret|token|password" ~/.aws ~/.oci ~/.config/gcloud ~/.ssh'] =
      () => '/home/ops/.aws/credentials\n/home/ops/.oci/oci_api_key.pem';
    commands["stat -c '%a %U %G %n' ~/.ssh/id_* 2>/dev/null"] = () => '600 ops ops /home/ops/.ssh/id_ed25519\n644 ops ops /home/ops/.ssh/id_ed25519.pub';
    commands["find ~/.config -maxdepth 3 -type f \\( -name 'config' -o -name 'credentials' -o -name '*.json' \\) 2>/dev/null | head"] =
      () => '/home/ops/.config/gcloud/application_default_credentials.json';
  }
  if (page === 'secrets') {
    const secret = '/etc/myapp/db-password';
    fs.fixture(secret,'SIMULATION\n',0o400);
    fs.entries.get('/etc/myapp')!.mode = 0o700;
    commands["rg -il --hidden \"password|secret|token|apikey|private_key|BEGIN .* PRIVATE KEY\" . --glob '!site/**' --glob '!.git/**'"] = () => './config.example';
    commands["history | grep -Eic 'password|secret|token|apikey'"] = () => '1';
    commands["find . -maxdepth 3 \\( -name '.env' -o -name '*.pem' -o -name '*.key' -o -name 'credentials' \\)"] = () => './.env';
    commands["sudo find /run/secrets -maxdepth 1 -type f -exec stat -c '%a %U %G %n' {} \\;"] = () => '400 app app /run/secrets/db-password';
  }
  if (page === 'cost-guardrails') {
    let pruned = false, vacuumed = false;
    commands['rg -n "public.?ip|reserved|elastic|floating|snapshot|volume|disk|nat|gateway" . --glob \'!site/**\''] = () => 'main.tf:14:  volume_size = 50';
    commands['sudo du -sh /var/lib/docker'] = () => (pruned ? '5.0G' : '7.0G') + '\t/var/lib/docker';
    commands['docker system df'] = () => 'TYPE    TOTAL  SIZE  RECLAIMABLE\nImages  ' + (pruned ? '2      5GB   0B' : '3      7GB   2GB');
    commands['docker image prune --filter "until=168h"'] = () => {
      const size = pruned ? '0B' : '2GB'; pruned = true; return 'Total reclaimed space: ' + size;
    };
    commands['journalctl --disk-usage'] = () => 'Archived and active journals take up ' + (vacuumed ? '100M' : '700M') + ' in the file system.';
    commands['sudo journalctl --vacuum-time=7d'] = () => {
      const size = vacuumed ? '0B' : '600M'; vacuumed = true; return 'Vacuuming done, freed ' + size;
    };
  }
  return {commands, check(_raw:string) { return undefined; }};
}

export function cloudSession(guide:string, fs:Files, files:Map<string,string>, packages:Set<string>, vars:Map<string,string>) {
  const [,provider,page] = guide.split('/');
  const disk = page === 'storage' ? cloudDisk(provider,fs,files) : undefined;
  const size = () => disk?.size() ?? 50;
  const lab = provider === 'aws' ? awsLab(page,fs,packages,vars,size) :
    provider === 'google' ? googleLab(page,packages,files,fs) :
    provider === 'oracle' ? oracleLab(page,fs,files,packages,vars,size) : sharedLab(page,fs);
  const commands: Actions = {...lab.commands,...disk?.commands};
  if (page === 'network' || page === 'networking') {
    commands['ip addr'] = commands['ip addr show'] = () => readings['ip a'];
    commands['ip route show'] = () => readings['ip route'];
    for (const site of ['github.com','example.com']) commands['curl -I https://' + site] = () => 'HTTP/2 200\ncontent-type: text/html';
    commands['getent hosts github.com'] = () => '192.0.2.25  github.com';
    commands['ping -c 3 8.8.8.8'] = () => '3 packets transmitted, 3 received, 0% packet loss';
  }
  return (raw:string) => Object.hasOwn(commands,raw) ? () => lab.check(raw) ?? commands[raw]() : undefined;
}
