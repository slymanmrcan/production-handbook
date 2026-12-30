import type { Workshop } from './workshop.ts';
import { script } from './profiles.ts';

// All CLI sessions use pre-authorized sandbox identities. The shell never contacts a provider.
const aws = 'aws sts get-caller-identity --query Account --output text';
const project = 'gcloud config get-value project';
const identity: [string, string] = [aws, '123456789012'];
const sandbox: [string, string] = [project, 'handbook-lab'];
const oci: [string, string] = ['oci iam region-subscription list --tenancy-id "$TENANCY_OCID" | jq -r \'.data[0]."region-name"\'', 'eu-frankfurt-1'];

export const cloud = {
  'cloud/shared/iam-guardrails': {
    title: 'Salt okunur envanter politikası oluştur',
    intro: 'İzole AWS hesabında yalnız ec2:DescribeInstances izni içeren InventoryRead politikasını yaz ve oluştur. Rol veya kullanıcıya bağlama.',
    prepare: [identity], file: 'inventory.json',
    target: '{\n  "Version": "2012-10-17",\n  "Statement": [{"Effect":"Allow","Action":"ec2:DescribeInstances","Resource":"*"}]\n}',
    check: 'jq -e . inventory.json', apply: ['aws iam create-policy --policy-name InventoryRead --policy-document file://inventory.json'],
    verify: [['aws iam get-policy --policy-arn arn:aws:iam::123456789012:policy/InventoryRead --query Policy.AttachmentCount', null, '0']],
  },
  'cloud/aws/cli': {
    title: 'AWS CLI için ayrı bir bölge profili kur',
    intro: 'Yetkili lab-reader kimliği hazır. Boş AWS ayar dosyasında eu-central-1 ve JSON çıktısı tanımla. Profili açık kabukta etkinleştir.',
    file: '.aws/config', target: '[profile lab-reader]\nregion = eu-central-1\noutput = json',
    check: 'aws configure list-profiles', apply: ['export AWS_PROFILE=lab-reader'],
    verify: [['aws configure get region', null, 'eu-central-1'], ['aws sts get-caller-identity --query Arn --output text', null, 'arn:aws:sts::123456789012:assumed-role/InventoryReader/ops']],
  },
  'cloud/aws/concepts': script('ownership', 'aws ec2 create-tags --resources "$INSTANCE_ID" --tags Key=Environment,Value=lab Key=Owner,Value=ops', {
    title: 'AWS test kaynağına ortam ve sahip etiketi koy',
    intro: 'Doğru hesapta INSTANCE_ID ile seçilmiş eğitim VM’sine Environment=lab ve Owner=ops etiketlerini ekleyen bir betik kur.',
    prepare: [identity],
    verify: [['aws ec2 describe-tags --filters "Name=resource-id,Values=$INSTANCE_ID" --query "Tags[].[Key,Value]" --output text', '', 'Environment  lab\nOwner  ops']],
  }),
  'cloud/aws/ec2': {
    title: 'EC2 başlatma şablonunda IMDSv2 zorunluluğu',
    intro: 'Test hesabında yeni lab-web şablonunu oluştur. MetadataOptions altında HttpTokens değerini required yap. Makine başlatma.',
    prepare: [identity], file: 'template.json', target: '{"MetadataOptions":{"HttpTokens":"required"}}',
    check: "jq -e '.MetadataOptions.HttpTokens == \"required\"' template.json",
    apply: ['aws ec2 create-launch-template --launch-template-name lab-web --launch-template-data file://template.json'],
    verify: [['aws ec2 describe-launch-template-versions --launch-template-name lab-web --query "LaunchTemplateVersions[0].LaunchTemplateData.MetadataOptions.HttpTokens" --output text', null, 'required']],
  },
  'cloud/aws/networking': {
    title: 'Edge grubuna özel HTTPS kuralı ekle',
    intro: 'SG_ID yalnız test ağının edge grubunu gösteriyor. 10.20.0.0/24 için TCP 443 izni ekle. Uygulama ve veri portlarını kapalı tut.',
    prepare: [identity], file: 'https.json',
    target: '[{"IpProtocol":"tcp","FromPort":443,"ToPort":443,"IpRanges":[{"CidrIp":"10.20.0.0/24"}]}]',
    check: 'jq -e . https.json', apply: ['aws ec2 authorize-security-group-ingress --group-id "$SG_ID" --ip-permissions file://https.json'],
    verify: [['aws ec2 describe-security-groups --group-ids "$SG_ID" --query "SecurityGroups[0].IpPermissions" --output json', '[]', '[{"IpProtocol":"tcp","FromPort":443,"ToPort":443,"IpRanges":[{"CidrIp":"10.20.0.0/24"}]}]']],
  },
  'cloud/aws/storage': script('snapshot', 'aws ec2 create-snapshot --volume-id "$VOL" --description lab-copy --query SnapshotId --output text > snapshot.id', {
    title: 'EBS kopyası oluştur ve hazır olmasını bekle',
    intro: 'VOL yazmaya kapatılmış eğitim diskini gösteriyor. lab-copy açıklamasıyla snapshot alıp kimliğini snapshot.id dosyasına yaz. Bekleme sanal saati ilerletir.',
    prepare: [identity],
    verify: [['aws ec2 wait snapshot-completed --snapshot-ids "$(head -1 snapshot.id)"', null, ''],
      ['aws ec2 describe-snapshots --snapshot-ids "$(head -1 snapshot.id)" --query "Snapshots[0].State" --output text', null, 'completed']],
  }),
  'cloud/google/overview': script('location', 'gcloud config set compute/region europe-west1\ngcloud config set compute/zone europe-west1-b', {
    title: 'Test projesi için varsayılan konumu ayarla',
    intro: 'handbook-lab projesinde Compute Engine bölgesini europe-west1, zonu europe-west1-b yap. VM oluşturma.',
    prepare: [sandbox], verify: [['gcloud config get-value compute/region', '(unset)', 'europe-west1'], ['gcloud config get-value compute/zone', '(unset)', 'europe-west1-b']],
  }),
  'cloud/google/cli': script('profile', 'gcloud config configurations create training\ngcloud config set project handbook-lab', {
    title: 'gcloud için eğitim profili oluştur',
    intro: 'Yeni training yapılandırmasını oluşturup varsayılan proje olarak handbook-lab seç. Mevcut default profilini koru.',
    prepare: [['gcloud config configurations list --format="value(name)"', 'default']],
    verify: [['gcloud config configurations list --filter=is_active:true --format="value(name)"', 'default', 'training'], [project, '(unset)', 'handbook-lab']],
  }),
  'cloud/google/networking': script('edge-tag', 'gcloud compute instances add-tags edge-02 --zone europe-west1-b --tags public-edge', {
    title: 'İkinci edge makinesini HTTPS kuralına dahil et',
    intro: 'Yalnız TCP 443 açan onaylı kural public-edge etiketini seçiyor. europe-west1-b içindeki edge-02 için mevcut etiketleri koruyarak bu etiketi ekle.',
    prepare: [sandbox], verify: [["gcloud compute instances describe edge-02 --zone europe-west1-b --format='value(tags.items)'", 'monitor', 'monitor;public-edge']],
  }),
  'cloud/google/storage': script('disk-copy', 'gcloud compute snapshots create lab-copy --source-disk app-data --source-disk-zone europe-west1-b', {
    title: 'Persistent Disk için geri dönüş noktası kur',
    intro: 'Yazması durmuş app-data eğitim diski europe-west1-b içinde. lab-copy snapshot’ını oluştur ve hazır olduğunu doğrula.',
    prepare: [sandbox], verify: [["gcloud compute snapshots describe lab-copy --format='value(status)'", null, 'READY']],
  }),
  'cloud/google/compute': script('vm-label', 'gcloud compute instances add-labels worker-01 --zone europe-west1-b --labels owner=ops', {
    title: 'Compute Engine işçisini envantere al',
    intro: 'europe-west1-b içindeki worker-01 makinesine owner=ops etiketi ekle. Ağ etiketlerini değiştirme.',
    prepare: [sandbox], verify: [["gcloud compute instances describe worker-01 --zone europe-west1-b --format='value(labels.owner)'", '', 'ops']],
  }),
  'cloud/oracle/overview': script('region', 'export OCI_CLI_REGION=eu-frankfurt-1\noci iam region-subscription list --tenancy-id "$TENANCY_OCID" > regions.json', {
    title: 'OCI oturumunu Frankfurt bölgesine sınırla',
    intro: 'Yetkili test oturumu hazır. Betik içinde OCI_CLI_REGION seç, TENANCY_OCID ile bölge aboneliklerini regions.json dosyasına kaydet.',
    verify: [['jq -r \'.data[0]."region-name"\' regions.json', null, 'eu-frankfurt-1']],
  }),
  'cloud/oracle/cli': {
    title: 'OCI CLI için laboratuvar profilini seç',
    intro: 'LAB kimliği ve anahtar izinleri hazır. ~/.oci/oci_cli_rc içine OCI_CLI_SETTINGS altında default_profile = LAB yaz. Bu oturumda dosya yolunu etkinleştir.',
    file: '.oci/oci_cli_rc', target: '[OCI_CLI_SETTINGS]\ndefault_profile = LAB',
    check: "grep -Fx 'default_profile = LAB' ~/.oci/oci_cli_rc",
    apply: ['chmod 600 ~/.oci/oci_cli_rc', 'export OCI_CLI_RC_FILE="$HOME/.oci/oci_cli_rc"'],
    verify: [["stat -c '%a' ~/.oci/oci_cli_rc", null, '600'], [oci[0], null, oci[1]]],
  },
  'cloud/oracle/network': script('vcn-label', 'oci network vcn update --vcn-id "$VCN_ID" --display-name lab-private', {
    title: 'Özel VCN adını envanterle eşleştir',
    intro: 'Frankfurt’taki VCN_ID test ağına ait. Görünen adını lab-private olarak güncelle. Ağ rotalarını koru.',
    prepare: [oci], verify: [['oci network vcn get --vcn-id "$VCN_ID" | jq -r \'.data."display-name"\'', 'vcn-01', 'lab-private']],
  }),
  'cloud/oracle/storage': script('backup-volume', 'oci bv backup create --volume-id "$VOLUME_ID" --display-name lab-copy --wait-for-state AVAILABLE > backup.json', {
    title: 'OCI Block Volume için yedek oluştur',
    intro: 'VOLUME_ID durgun test diskini gösteriyor. lab-copy yedeğini oluştur, AVAILABLE durumuna kadar bekle ve sonucu backup.json dosyasına kaydet.',
    prepare: [oci], verify: [['jq -r \'.data."lifecycle-state"\' backup.json', null, 'AVAILABLE']],
  }),
  'cloud/shared': script('inventory', 'umask 077\naws ec2 describe-instances --region eu-central-1 --query "Reservations[].Instances[].InstanceId" --output json > inventory.json', {
    title: 'Bulut envanteri için sınırlı çıktı oluştur',
    intro: 'Test hesabında eu-central-1 makinelerinin yalnız kimliklerini listele. JSON dosyasını 077 maskesiyle oluştur. jq kur ve sayıyı doğrula.',
    packages: 'jq', prepare: [identity],
    verify: [['jq length inventory.json', null, '3'], ["stat -c '%a' inventory.json", null, '600']],
  }),
  'cloud/shared/cost-guardrails': script('budget', "jq -e '.spent >= (.limit * 0.8)' budget.json > warning.txt", {
    title: 'Bütçe uyarısı için eşik belirle',
    intro: 'Yerel bütçe dosyasındaki kullanım %80 veya üzerindeyse true yazan bir denetim kur. Deneme verisinde harcama 85, limit 100. Kaynak silme.',
    packages: 'jq', verify: [["grep -x true warning.txt", null, 'true']],
  }),
  'cloud/shared/secrets': {
    title: 'Rapor işini yeni gizli değer sürümüne taşı',
    intro: 'Yetkili test işçisi, sürüm numarasını ortam dosyasından okuyor. billing-db sürüm 8 etkinse numarayı değiştir. Gizli değeri okuma ve eski sürümü kapatma.',
    prepare: [["gcloud secrets versions describe 8 --secret=billing-db --format='value(state)'", 'ENABLED']],
    file: '/etc/nightly-report/version.env', initial: 'DB_SECRET_VERSION=7\n', target: 'DB_SECRET_VERSION=8',
    check: 'grep -Fx DB_SECRET_VERSION=8 /etc/nightly-report/version.env', apply: ['sudo systemctl restart nightly-report.service'],
    verify: [['journalctl -u nightly-report -n 1 -o cat --no-pager', 'version=7 status=ok', 'version=8 status=ok']],
  },
} satisfies Record<string, Workshop>;
