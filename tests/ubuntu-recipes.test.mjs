import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseDocument } from 'yaml';
import { sections } from '../src/navigation.mjs';
import { runnableLines } from '../src/playground/inline-lines.ts';
import { guideCommands, ubuntu } from '../src/playground/ubuntu.ts';
import { workshops } from '../src/playground/workshops.ts';

const pages = sections.flatMap(group => group.items)
  .filter(group => ['Uygulama reçeteleri','Dosya şablonları'].includes(group.label))
  .flatMap(group => group.items);
const source = slug => readFileSync(new URL('../docs/' + (slug === 'recipes' ? 'recipes/index' : slug) + '.md',import.meta.url),'utf8');
const blocks = slug => [...source(slug).matchAll(/^```([^\n]*)\n([\s\S]*?)^```/gm)];
const expectedErrors = {
  'recipes/dotnet': ['docker compose exec -T api dotnet MyApp.dll --healthcheck'],
  'file-templates/nginx-proxy-manager': Array(2).fill("docker compose config --format json | jq -er '.services.npm.ports[] | select(.target == 81) | .host_ip'"),
  'file-templates/env-example': Array(2).fill('docker compose exec -T app printenv DB_PASSWORD_FILE'),
  'file-templates/systemd': ['systemctl is-active inventory.timer','systemctl is-enabled inventory.timer'],
};

// Exercise the documents in order, including the actual text a reader pastes into nano.
for (const {slug} of pages) test(slug + ' runs all documented inline steps without scenario answers', () => {
  const body = source(slug);
  const {commands,examples} = guideCommands(slug,body,[{relatedGuide:slug,steps:[{
    acceptedCommands:body.split('\n'),expectedOutput:'canned',
  }]}]);
  assert.deepEqual(examples,{});
  const machine = ubuntu(slug,examples,commands);
  const parts = blocks(slug);
  const errors = [];
  let count = 0;
  for (const [i,[,meta,code]] of parts.entries()) {
    if (!/^(bash|sh|shell)\b/.test(meta)) continue;
    const syntax = spawnSync('bash',['-n'],{input:code,encoding:'utf8',env:{PATH:'/usr/bin:/bin'}});
    assert.equal(syntax.status,0,syntax.stderr);
    if (meta.includes('frame="code"')) {
      assert.match(meta,/title="/);
      continue;
    }
    const {lines,actions} = runnableLines(code.split('\n'),new Set(commands));
    assert.ok(lines.length);
    assert.deepEqual(lines,actions,code);
    for (const {text} of lines) {
      count++;
      assert.ok(machine.supports(text) && text.length <= 512,text);
      const result = machine.run(text);
      if (result.error) errors.push(text);
      if (result.edit) {
        assert.match(parts[i+1][1],/^(yaml|ini|text|nginx)$/);
        assert.equal(machine.save(result.edit,parts[i+1][2],text),undefined);
      }
    }
  }
  assert.ok(count > 0);
  assert.deepEqual(errors,expectedErrors[slug] ?? []);
});

test('complete Compose and Dockerfile examples retain deployment safeguards', () => {
  for (const {slug} of pages) for (const [,lang,code] of blocks(slug)) {
    if (lang === 'dockerfile') {
      assert.ok(code.match(/^FROM /gm).length >= 2,slug);
      assert.doesNotMatch(code,/:latest\b/);
      const runtime = code.slice(code.lastIndexOf('FROM '));
      assert.match(runtime,/^USER (\$APP_UID|101:101)$/m);
      assert.match(runtime,/^HEALTHCHECK CMD \[/m);
    }
    if (lang !== 'yaml') continue;
    const doc = parseDocument(code);
    assert.deepEqual(doc.errors,[],slug);
    const model = doc.toJS({maxAliasCount:0});
    // Router definitions and Compose override fragments are checked in the session tests.
    for (const service of Object.values(model.services ?? {})) {
      if (!service.user && code.trim() === workshops[slug]?.target) continue;
      assert.ok(service.build || /:v?\d+\.\d+/.test(service.image),slug);
      assert.ok(service.user && service.healthcheck?.test && service.cpus && service.mem_limit && service.pids_limit,slug);
      assert.deepEqual(service.cap_drop,['ALL']);
      assert.ok(service.security_opt.includes('no-new-privileges:true'));
      assert.ok(service.logging.options['max-size'] && service.logging.options['max-file']);
      for (const port of service.ports ?? []) {
        assert.equal(slug,'recipes/traefik');
        assert.ok(['80:8080','443:8443'].includes(port));
      }
      if (['file-templates/postgres','file-templates/mariadb','file-templates/redis'].includes(slug)) {
        assert.deepEqual(service.networks,['backend']);
        assert.equal(model.networks.backend.internal,true);
      }
    }
  }
});

function session(slug) {
  const machine = ubuntu(slug);
  const body = blocks(slug).filter(([,meta]) => meta === 'bash').map(([, ,code]) => code).join('\n');
  const line = prefix => {
    const cmd = body.split('\n').find(s => s.startsWith(prefix));
    assert.ok(cmd,prefix);
    return cmd;
  };
  const run = (cmd,error = false) => {
    assert.ok(machine.supports(cmd),cmd);
    const result = machine.run(cmd);
    assert.equal(!!result.error,error,cmd + ' · ' + result.text);
    return result.text;
  };
  const edit = (content = workshops[slug].target) => {
    const cmd = body.split('\n').find(s => /^(sudo )?nano /.test(s));
    const {edit} = machine.run(cmd);
    assert.ok(edit);
    assert.equal(machine.save(edit,content,cmd),undefined);
  };
  return {machine,run,edit,line,fail:cmd => run(cmd,true)};
}

test('Compose render never deploys, invalid or unrecognized models never pass', () => {
  const {machine,run,edit,line,fail} = session('recipes');
  const inspect = line('docker inspect');
  const up = line('docker compose up');
  const config = 'docker compose config --quiet';
  const old = run(inspect);
  edit();
  run(config);
  assert.match(run('docker compose config --images'),/:2\.4\.2$/);
  assert.equal(run(inspect),old);
  for (const bad of ['services: [','services: {}\nservices: {}',workshops.recipes.target + '\n    ports: ["8080:8080"]']) {
    edit(bad);
    fail(config);
    fail(up);
    assert.equal(run(inspect),old);
  }
  edit();
  run('sudo systemctl stop docker');
  run(config);
  fail(up);
  fail(inspect);
  run('sudo systemctl start docker');
  run(up);
  assert.match(run(inspect),/2\.4\.2 unless-stopped$/);
  assert.equal(machine.supports('docker compose up -d --build --wait'),false);
  assert.equal(machine.supports('docker compose logs api'),false);
  assert.equal(ubuntu('recipes').run(inspect).text,old);
});

test('loopback is the only acceptable panel binding and no live NPM request is simulated', () => {
  const slug = 'file-templates/nginx-proxy-manager';
  const {machine,run,edit,line,fail} = session(slug);
  const host = line('docker compose config --format json | jq -er');
  fail(host);
  assert.equal(run('echo $?'),'4');
  edit(workshops[slug].target.replace('127.0.0.1','0.0.0.0'));
  fail('docker compose config --quiet');
  fail(host);
  edit();
  assert.equal(run(host),'127.0.0.1');
  assert.equal(run(line('docker compose config --format json | jq -e ')),'true');
  assert.equal(machine.supports('docker compose port npm 81'),false);
  assert.equal(machine.supports('curl -I http://127.0.0.1:81/'),false);
});

test('Traefik labels and NPM ports can be reviewed without starting a container', () => {
  for (const slug of ['recipes/traefik','file-templates/nginx-proxy-manager']) {
    const {machine,run,edit,line,fail} = session(slug);
    const service = slug === 'recipes/traefik' ? 'stock' : 'npm';
    const read = line('docker compose config --format json | jq -er');
    const validate = line('docker compose config --format json | jq -e ');
    run('sudo systemctl stop docker');
    run(line('cp -n '));
    edit();
    assert.equal(run(read),service === 'stock' ? '8080' : '127.0.0.1');
    assert.equal(run(validate),'true');
    assert.equal(machine.supports('docker compose up -d --no-deps --wait ' + service),false);
    assert.ok(workshops[slug].apply.every(cmd => cmd.startsWith('docker compose config ')));
    run(line('cp ' + service + '.before'));
    if (service === 'stock') assert.equal(run(read),'8000');
    else assert.equal(fail(validate),'false');
    run('sudo apt-get remove -y jq');
    fail(read);
    assert.equal(run('echo $?'),'127');
  }
});

test('shell-free .NET checks read the deployed environment through Docker, including after rollback', () => {
  for (const slug of ['recipes/dotnet','file-templates/dotnet-backend']) {
    const {machine,run,edit,line,fail} = session(slug);
    const inspect = line("docker inspect -f '{{range");
    const probe = line('docker compose exec -T api');
    const up = line('docker compose up');
    const health = slug === 'recipes/dotnet' && line("docker inspect -f '{{if");
    const original = run(inspect);
    run(line('cp -n '));
    edit();
    assert.equal(run(line('docker compose config --format json')),health ? 'Production' : '0\n1');
    assert.equal(run(inspect),original);
    run(up);
    assert.equal(run(inspect),health ? 'ASPNETCORE_ENVIRONMENT=Production' : 'DOTNET_EnableDiagnostics=0\nDOTNET_gcServer=1');
    assert.equal(run(probe),'');
    assert.equal(run('echo $?'),'0');
    run('docker compose stop api');
    if (health) assert.equal(run(health),'exited');
    fail(probe);
    assert.equal(run('echo $?'),'1');
    run(line(health ? 'cp api.before' : 'cp runtime.before'));
    run(up);
    if (health) assert.equal(run(health),'healthy');
    assert.equal(run(inspect),original);
    assert.equal(machine.supports('docker compose exec api printenv'),false);
  }
});

test('NGINX reload requires checking the exact saved snippet and missing assets stay missing', () => {
  const {run,edit,fail,line} = session('recipes/react');
  const route = line('curl ');
  const reload = 'sudo systemctl reload nginx';
  const check = 'sudo nginx -t';
  assert.match(run('sudo ss -lntp'),/127\.0\.0\.1:8080/);
  run(check);
  edit();
  fail(reload);
  assert.equal(run(route),'404');
  run(check + ' && ' + reload);
  assert.equal(run(route),'200');
  assert.equal(run(route.replace('/orders/42','/assets/missing.js')),'404');
  edit('location / {');
  fail(check + ' && ' + reload);
  assert.equal(run(route),'200');
  run('sudo systemctl stop nginx');
  fail(route);
  assert.equal(run('echo $?'),'7');
});

test('a successful nginx check does not establish upstream availability', () => {
  const {run,edit,line} = session('file-templates/nginx');
  const report = line('curl ');
  assert.equal(run(report),'504');
  run('sudo systemctl stop app');
  edit();
  run('sudo nginx -t && sudo systemctl reload nginx');
  assert.equal(run(report),'502');
  run('sudo systemctl start app');
  assert.equal(run(report),'200');
});

test('database file checks never apply a stale revision', () => {
  for (const slug of ['recipes/postgres','file-templates/postgres','recipes/mysql','file-templates/mariadb']) {
    const {run,edit,fail,line} = session(slug);
    const pg = slug.endsWith('postgres');
    const read = pg ? line('sudo -u postgres psql -XAtc \'SHOW') : workshops[slug].verify[0][0];
    const check = line(pg ? "sudo -u postgres psql -XAtc 'SELECT " : slug.endsWith('mysql') ? 'sudo mysqld' : 'sudo my_print_defaults');
    const apply = line(pg ? "sudo -u postgres psql -XAtc 'SELECT pg_reload_conf" : 'sudo systemctl restart');
    const initial = run(read);
    if (pg) fail(read.replace('sudo -u postgres ',''));
    run(check);
    const target = slug === 'recipes/postgres' ? 'work_mem = 4MB\nlog_lock_waits = on' : workshops[slug].target;
    edit(target);
    fail(apply);
    assert.equal(run(read),initial);
    run(check);
    run(apply);
    assert.notEqual(run(read),initial);
    edit(target + '\nunknown=1');
    fail(check);
    fail(apply);
    assert.notEqual(run(read),initial);
  }
});

test('a PostgreSQL service reload cannot bypass the check, and an offline server can recover', () => {
  const {run,edit,fail,line} = session('file-templates/postgres');
  const read = line("sudo -u postgres psql -XAtc 'SHOW");
  const reload = 'sudo systemctl reload postgresql';
  edit();
  fail(reload);
  assert.equal(run(read),'-1');
  run(line("sudo -u postgres psql -XAtc 'SELECT error"));
  run('sudo chmod 600 ' + workshops['file-templates/postgres'].file);
  fail(reload);
  run('sudo chmod 644 ' + workshops['file-templates/postgres'].file);
  run(reload);
  assert.equal(run(read),'750ms');
  run('sudo systemctl stop postgresql');
  fail(read);
  edit('invalid');
  fail('sudo systemctl start postgresql');
  edit('log_min_duration_statement = -1');
  run('sudo systemctl start postgresql');
  assert.equal(run(read),'-1');
});

test('Redis restart restores only saved settings and AOF depends on recreation', () => {
  const {run,fail} = session('recipes/redis');
  const get = 'redis-cli --raw CONFIG GET maxmemory';
  run('redis-cli CONFIG SET maxmemory 256mb');
  run('sudo systemctl restart redis-server');
  assert.equal(run(get),'maxmemory\n0');
  run('redis-cli CONFIG SET maxmemory 256mb');
  run('redis-cli CONFIG REWRITE');
  run('sudo systemctl stop redis-server');
  fail('redis-cli PING');
  run('sudo systemctl start redis-server');
  assert.equal(run(get),'maxmemory\n268435456');
  const aof = session('file-templates/redis');
  const info = aof.line('docker compose exec');
  aof.edit();
  assert.match(aof.run(info),/^aof_enabled:0/);
  aof.run(aof.line('docker compose up'));
  assert.match(aof.run(info),/^aof_enabled:1/);
});

test('a readable secret, restrictive env file mode and loaded path are independent', () => {
  const {run,fail,line,edit,machine} = session('file-templates/env-example');
  const get = line('docker compose exec -T app printenv');
  const read = line('docker compose exec -T app test');
  const up = line('docker compose up');
  edit();
  fail(get);
  fail(up);
  run('chmod 600 .env.staging');
  run(up);
  assert.equal(run(get),'/run/secrets/db_password');
  run(read);
  run('sudo chmod 000 /etc/lab/db_password');
  fail(read);
  assert.equal(run(get),'/run/secrets/db_password');
  assert.equal(machine.supports('docker compose exec -T app printenv'),false);
});

test('Compose rendering cannot certify a mounted config or the service account’s read access', () => {
  for (const slug of ['file-templates/monitoring-stack','file-templates/redis']) {
    const {line,fail,edit,run} = session(slug);
    const up = line('docker compose up');
    const file = workshops[slug].file;
    edit('invalid: [');
    run('docker compose config --quiet');
    fail(up);
    edit();
    run('chmod 600 ' + file);
    run('docker compose config --quiet');
    fail(up);
    if (slug.endsWith('monitoring-stack')) fail(line('docker compose exec'));
    run('chmod 644 ' + file);
    run(up);
    run(line('docker compose exec'));
  }
});

test('timer edits require a fresh reload', () => {
  const timer = session('file-templates/systemd');
  const enable = timer.line('sudo systemctl enable');
  timer.fail(enable);
  timer.edit();
  timer.fail('sudo systemctl daemon-reload');
  timer.run(timer.line('sudo systemd-analyze'));
  timer.run('sudo systemctl daemon-reload');
  timer.edit('invalid');
  timer.fail(enable);
  timer.fail(timer.line('sudo systemd-analyze'));
});
