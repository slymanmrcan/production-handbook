import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sections } from '../src/navigation.mjs';
import { guideCommands, ubuntu } from '../src/playground/ubuntu.ts';
import { runnableLines } from '../src/playground/inline-lines.ts';

const source = guide => readFileSync(new URL('../docs/' + guide + (guide.includes('/') ? '' : '/index') + '.md',import.meta.url),'utf8');

function session(guide) {
  const body = source(guide);
  const {commands} = guideCommands(guide,body,[]);
  const machine = ubuntu(guide,{},commands);
  function run(cmd, error = false) {
    assert.ok(machine.supports(cmd),cmd);
    const result = machine.run(cmd);
    assert.equal(!!result.error,error,cmd + ' · ' + result.text);
    return result.text;
  }
  function edit(cmd,change) {
    const {edit} = machine.run(cmd);
    assert.ok(edit,cmd);
    assert.equal(machine.save(edit,change(machine.files.get(edit) ?? ''),cmd),undefined);
  }
  return {body,machine,run,edit,fails:cmd => run(cmd,true)};
}


test('all publishing guides expose their interactive commands without canned scenario answers', () => {
  function visit({slug,items}) {
    if (items) return items.forEach(visit);
    const {body,machine} = session(slug);
    const {commands,examples} = guideCommands(slug,body,[]);
    assert.deepEqual(Object.keys(examples),[],slug);
    const blocks = [...body.matchAll(/^```(?:bash|shell|sh)\n([\s\S]*?)^```/gm)];
    assert.ok(blocks.length,slug);
    for (const [,block] of blocks) {
      const {lines,actions} = runnableLines(block.split('\n'),new Set(commands));
      assert.deepEqual(actions,lines,slug + ' · ' + block);
      for (const {text} of actions) {
        assert.ok(text.length <= 512 && machine.supports(text),text);
        assert.equal(typeof machine.run(text).text,'string',text);
      }
    }
    for (const [,block] of body.matchAll(/^```bash .*frame="code".*\n([\s\S]*?)^```/gm)) {
      const check = spawnSync('bash',['-n'],{input:block,encoding:'utf8',env:{PATH:'/usr/bin:/bin'}});
      assert.equal(check.status,0,slug + ' · ' + check.stderr);
    }
    for (const [,block] of body.matchAll(/^```ya?ml.*\n([\s\S]*?)^```/gm))
      assert.deepEqual(parseDocument(block).errors,[],slug);
  }
  visit(sections[1].items.find(s => s.label === 'Docker ve yayınlama'));
});

test('shop separates network reachability, host ports and gateway failures', () => {
  const {run,fails} = session('architecture/overview');
  run('docker compose exec api getent hosts postgres');
  fails('docker compose exec proxy getent hosts postgres');
  assert.equal(run('echo $?'),'2');
  fails('docker compose port postgres 5432');
  const url = 'curl -fsS https://shop.example.com/readyz';
  run('docker compose stop api');
  assert.match(fails(url),/502/);
  run('docker compose start api');
  assert.equal(JSON.parse(run(url)).ready,true);
  const ports = session('architecture/port-strategy');
  assert.match(ports.fails('docker compose up -d --scale web=3'),/allocated/);
  assert.equal(ports.run('docker compose port web 8080'),'127.0.0.1:4000');
  ports.run('docker compose stop web');
  ports.fails('docker compose port web 8080');
  ports.fails('curl -fsS http://127.0.0.1:4000/healthz');
});

test('Compose applies a changed process limit on recreation and retains it on parser errors', () => {
  const {run,edit,fails} = session('how-to/docker-compose');
  const limit = "docker inspect -f '{{.HostConfig.PidsLimit}}' orders-web-1";
  const id = 'docker compose ps -q web';
  const apply = 'docker compose config --quiet && docker compose up -d --no-deps --wait web';
  const before = run(id);
  run('cp -n compose.yaml compose.before.yaml');
  edit('nano compose.yaml',file => file.replace('pids_limit: 100','pids_limit: 150'));
  run('docker compose config --quiet');
  run('docker compose restart web');
  assert.equal(run(limit),'100');
  assert.equal(run(id),before);
  run(apply);
  const after = run(id);
  assert.notEqual(after,before);
  assert.equal(run(limit),'150');
  run(apply);
  assert.equal(run(id),after);
  edit('nano compose.yaml',file => file.replace('pids_limit: 150','pids_limit: 150\n    pids_limit: 120'));
  fails(apply);
  assert.equal(run(limit),'150');
  run('cp compose.before.yaml compose.yaml');
  run(apply);
  assert.equal(run(limit),'100');
});

test('a failed Dockerfile exercise preserves the last accepted image metadata', () => {
  const {body,run,edit,fails} = session('how-to/dockerfile-doc');
  const inspect = "docker image inspect -f '{{.Config.User}} {{json .Config.Cmd}}' catalog:2.1.0";
  const build = 'docker build -t catalog:2.1.0 .';
  fails(inspect);
  fails(build);
  edit('nano Dockerfile',file => file + body.match(/```dockerfile\n([\s\S]*?)```/)[1]);
  assert.match(run('docker build --check .'),/BuildKit çalıştırılmadı/);
  assert.match(run(build),/Simülasyon/);
  const result = run(inspect);
  assert.equal(result,'node ["node","server.js"]');
  const health = run("docker image inspect -f '{{json .Config.Healthcheck.Test}}' catalog:2.1.0");
  assert.deepEqual(JSON.parse(health),['CMD','node','healthcheck.js']);
  edit('nano Dockerfile',file => file.replace('USER node','USER root'));
  fails(build);
  assert.equal(run(inspect),result);
  run('sudo systemctl stop docker');
  fails(inspect);
});

test('Nginx site link changes need a fresh check and a reload in either direction', () => {
  const {run,fails,edit} = session('how-to/nginx');
  const link = 'sudo ln -s /etc/nginx/sites-available/status.conf /etc/nginx/sites-enabled/status.conf';
  const http = 'curl -I http://status.example.com/healthz';
  const reload = 'sudo nginx -t && sudo systemctl reload nginx';
  fails(link);
  run('grep server_name /etc/nginx/sites-available/status.conf');
  run('sudo nginx -t');
  run(link);
  fails('sudo systemctl reload nginx');
  assert.match(run(http),/404/);
  run(reload);
  assert.match(run(http),/308/);
  assert.equal(run('curl -fsS https://status.example.com/healthz'),'ok');
  const site = '/etc/nginx/sites-available/status.conf';
  const approved = run('cat ' + site);
  edit('sudo nano ' + site,() => 'server {');
  fails(reload);
  assert.match(run(http),/308/);
  edit('sudo nano ' + site,() => approved + '\n');
  run('sudo rm /etc/nginx/sites-enabled/status.conf');
  assert.match(run(http),/308/);
  run(reload);
  assert.match(run(http),/404/);
});

test('proxy keeps the last valid upstream and distinguishes HTTP and connection errors', () => {
  const {run,fails,edit} = session('how-to/reverse-proxy');
  const url = 'curl -fsSI https://portal.example.com/healthz';
  const nano = 'sudo nano /etc/nginx/snippets/portal.conf';
  const reload = 'sudo nginx -t && sudo systemctl reload nginx';
  edit(nano,file => file.replace('3000','3001'));
  run('sudo nginx -t');
  assert.match(fails(url),/502/);
  assert.equal(run('echo $?'),'22');
  run(reload);
  assert.match(run(url),/200/);
  edit(nano,file => file.replace(';',''));
  fails(reload);
  assert.match(run(url),/200/);
  run('sudo systemctl stop app');
  assert.match(fails(url),/502/);
  run('sudo systemctl stop nginx');
  fails(url);
  assert.equal(run('echo $?'),'7');
});

test('the renewal exercise requires a reachable challenge and a rehearsal before scheduling', () => {
  const {run,fails} = session('how-to/tls');
  const enable = 'sudo systemctl enable --now certbot.timer';
  const dry = 'sudo certbot renew --cert-name docs.example.com --dry-run';
  fails('systemctl status certbot.timer');
  assert.equal(run('echo $?'),'3');
  fails(enable);
  run('dig +short CAA docs.example.com');
  fails(dry);
  run('curl -fsS http://docs.example.com/.well-known/acme-challenge/probe');
  run('sudo systemctl stop nginx');
  fails(dry);
  run('sudo systemctl start nginx');
  run(dry);
  run(enable);
  assert.match(run('systemctl list-timers certbot.timer'),/certbot.service/);
  run('sudo systemctl disable --now certbot.timer');
  fails('systemctl is-active certbot.timer');
});

test('systemd distinguishes saved, verified, loaded, enabled and running state', () => {
  const {body,run,fails,edit} = session('how-to/systemd-service');
  const path = '/etc/systemd/system/app.service';
  const show = 'systemctl show -p MainPID -p Restart -p NRestarts app';
  const verify = 'systemd-analyze verify ' + path;
  const reload = 'sudo systemctl daemon-reload';
  run('sudo cp -n ' + path + ' /root/app.service.before');
  run(verify);
  edit('sudo nano ' + path,() => body.match(/```ini\n([\s\S]*?)```/)[1]);
  fails(reload);
  run(verify);
  assert.match(run(show),/Restart=no/);
  run(reload);
  assert.match(run(show),/MainPID=0\nRestart=on-failure/);
  run('sudo systemctl enable app');
  fails('systemctl is-active app');
  run('sudo systemctl start app');
  run('curl -fsS http://127.0.0.1:8080/healthz');
  fails('sudo systemctl reload app');
  run('sudo systemctl disable --now app');
  run('sudo cp /root/app.service.before ' + path);
  run(verify + ' && ' + reload);
  assert.match(run(show),/MainPID=0\nRestart=no/);
});

test('cron checks the task, permissions and service before advancing the training clock', () => {
  const {body,run,fails,edit} = session('how-to/cron');
  const path = '/etc/cron.d/app-backup';
  const task = body.match(/^0 3 .*backup-db\.sh.*$/m)[0];
  const next = 'sleep 120';
  fails('crontab -l');
  run('sudo cp -n ' + path + ' /root/app-backup.before');
  edit('sudo nano ' + path,() => task);
  assert.match(fails(next),/Enter/);
  edit('sudo nano ' + path,() => task + '\n');
  run('sudo chmod 666 ' + path);
  fails(next);
  run('sudo chmod 644 ' + path);
  run('sudo systemctl stop cron');
  fails(next);
  run('sudo systemctl start cron');
  assert.match(run('date -u'),/02:59/);
  run(next);
  assert.match(run('date -u'),/03:01/);
  const journal = 'sudo journalctl -u cron -n 1 --no-pager';
  const previous = run(journal);
  assert.match(previous,/CMD/);
  assert.match(run('sudo tail -n 2 /var/log/backup.log'),/backup complete/);
  run('sudo cp /root/app-backup.before ' + path);
  fails(next);
  assert.equal(run(journal),previous);
});

test('only git add updates the staged workflow, including restoration of the original bytes', () => {
  const {run,body,edit,fails} = session('how-to/cicd-deploy');
  const file = '.github/workflows/staging.yml';
  const diff = 'git diff --cached --name-only';
  const show = 'git show :' + file + ' | grep cancel-in-progress';
  const policy = body.match(/```yaml\n([\s\S]*?)```/)[1];
  run('cp -n ' + file + ' staging.before');
  fails('actionlint ' + file);
  edit('nano ' + file,text => text.replace('jobs:',policy + 'jobs:'));
  assert.match(run('actionlint ' + file),/Simülasyon/);
  assert.equal(run(diff),'');
  fails(show);
  run('git add -- ' + file);
  assert.equal(run(diff),file);
  run('cp staging.before ' + file);
  assert.match(run(show),/false/);
  run('git add -- ' + file);
  assert.equal(run(diff),'');
  run('sudo useradd --system --create-home --home-dir /home/deployer --shell /bin/bash deployer');
  assert.equal(run('id -nG deployer'),'deployer');
});

test('SonarQube exercises read the local LCOV and properties without inventing scan results', () => {
  const {run,body,edit,fails,machine} = session('how-to/sonarqube');
  const grep = "grep -E '^sonar\\.(projectKey|qualitygate\\.)' sonar-project.properties";
  assert.equal(run("grep -m 1 '^SF:' coverage/lcov.info"),'SF:src/Cart.tsx');
  run('test -f src/Cart.tsx');
  edit('nano sonar-project.properties',() => body.match(/```properties\n([\s\S]*?)```/)[1]);
  assert.match(run(grep),/wait=true\nsonar.qualitygate.timeout=300/);
  edit('nano coverage/lcov.info',() => 'TN:\n');
  fails("grep -m 1 '^SF:' coverage/lcov.info");
  assert.equal(machine.supports('sonar-scanner > analysis.log'),false);
});

test('Renovate policy checks distinguish missing fields, parse errors and rollback', () => {
  const {run,body,edit,fails,machine} = session('how-to/renovate');
  const policy = "jq -e '.automerge == false' renovate.json";
  const list = "jq -r '.enabledManagers[]' renovate.json";
  run('cp -n renovate.json renovate.before');
  edit('nano renovate.json',() => body.match(/```json\n([\s\S]*?)```/)[1]);
  assert.equal(run(policy),'true');
  assert.equal(run(list),'npm\nnuget\ndockerfile');
  edit('nano renovate.json',() => '{}');
  assert.equal(fails(policy),'false');
  assert.equal(run('echo $?'),'1');
  edit('nano renovate.json',() => '');
  fails(policy);
  assert.equal(run('echo $?'),'4');
  edit('nano renovate.json',() => '{');
  fails(policy);
  assert.equal(run('echo $?'),'5');
  run('cp renovate.before renovate.json');
  assert.equal(run(list),'npm');
  assert.equal(machine.supports('renovate --platform=local --dry-run=extract > discovery.log'),false);
});

test('documented deployment script validates tags, locks before use and checks rollback health', t => {
  const script = source('how-to/cicd-deploy').match(/^```bash title="\/usr\/local\/sbin\/deploy-app.sh".*\n([\s\S]*?)^```/m)[1];
  // Exercise the actual control flow in a disposable directory with no daemon, registry or SSH.
  const stub = `
flock() { [[ "$MODE" != locked ]]; }
sleep() { :; }
docker() {
  case "$1 $2" in
    'compose config') [[ "$MODE" != config ]] ;;
    'compose pull') [[ "$MODE" != pull ]] ;;
    'compose up')
      echo "$IMAGE_TAG" >> attempts
      [[ "$MODE" != up || "$IMAGE_TAG" == v1.0.0 ]] ;;
    'compose ps') echo local-container ;;
    'inspect --format')
      if [[ "$MODE" == unhealthy ]]; then echo unhealthy; else echo healthy; fi ;;
    *) exit 64 ;;
  esac
}
curl() {
  if [[ "$MODE" == redirect && "$IMAGE_TAG" == v2.0.0 ]]; then echo 302; else echo 200; fi
}
`;
  assert.ok(script.includes('APP_DIR="/opt/myapp"'));
  function deploy(mode,tag = 'v2.0.0',previous = 'v1.0.0',args = []) {
    const cwd = mkdtempSync(join(tmpdir(),'handbook-deploy-'));
    t.after(() => rmSync(cwd,{recursive:true,force:true}));
    const state = join(cwd,'.last-good-release');
    writeFileSync(state,previous + '\n');
    writeFileSync(join(cwd,'attempts'),'');
    const result = spawnSync('bash',['--noprofile','--norc','-s','--',...args],{
      input:stub + script.replace('APP_DIR="/opt/myapp"','APP_DIR="$PWD"'),cwd,
      env:{PATH:'/usr/bin:/bin',SSH_ORIGINAL_COMMAND:tag,MODE:mode},encoding:'utf8',timeout:5000,
    });
    assert.equal(result.status,mode === 'success' ? 0 : 1,result.stderr);
    assert.equal(readFileSync(state,'utf8').trim(),mode === 'success' ? tag : previous);
    assert.equal(readFileSync(join(cwd,'attempts'),'utf8'),
      mode === 'success' ? tag + '\n' : ['up','redirect','unhealthy'].includes(mode) ? tag + '\n' + previous + '\n' : '');
    return result.stderr;
  }
  deploy('invalid','latest');
  deploy('invalid','v2.0.0','broken');
  deploy('invalid','v2.0.0','v1.0.0',['extra']);
  for (const mode of ['locked','config','pull']) deploy(mode);
  for (const mode of ['up','redirect']) assert.match(deploy(mode),/yeniden sağlıklı/);
  assert.match(deploy('unhealthy'),/KRİTİK/);
  deploy('success');
});
