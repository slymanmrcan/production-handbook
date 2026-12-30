import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkFields, commandKey, commandOutput, lessonStatus, matchAnswer, readProgress, solution } from '../src/playground/exercise.ts';

const directory = new URL('../src/playground/scenarios/', import.meta.url);
const lessons = readdirSync(directory).filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(new URL(name, directory), 'utf8')));

function step(id, number) {
  return lessons.find((lesson) => lesson.id === id).steps[number - 1];
}

test('each listed answer resolves to itself and equivalent commands give the same output', () => {
  for (const { id, steps } of lessons) {
    for (const [i, task] of steps.entries()) {
      if (!task.acceptedCommands) continue;
      const outputs = new Map();
      for (const answer of task.acceptedCommands) {
        const label = [id, i + 1, answer].join(' ');
        assert.equal(matchAnswer(task, answer), answer, label);
        if (task.type === 'answer') {
          if (task.ignoreCase) assert.ok(matchAnswer(task, answer.toLocaleUpperCase('tr')), label);
          continue;
        }
        const key = commandKey(answer);
        const output = task.outputByCommand?.[answer] ?? task.expectedOutput;
        if (outputs.has(key)) assert.equal(outputs.get(key), output, label);
        outputs.set(key, output);
        assert.equal(matchAnswer(task, answer + ' && echo extra'), undefined, label);
      }
    }
  }
});

test('recommended commands avoid legacy tools, floating image tags and piping downloads to a shell', () => {
  for (const { id, steps } of lessons) {
    for (const task of steps) {
      if (!task.acceptedCommands || task.type === 'answer') continue;
      for (const command of task.acceptedCommands) {
        assert.doesNotMatch(command, /(?:^|\s)(?:docker-compose|apt-key|ifconfig)(?:\s|$)/, id);
        assert.doesNotMatch(command, /:latest\b|\bcurl\b[^|]*\|\s*(?:sudo\s+)?(?:ba)?sh\b/, id);
      }
    }
  }
});

test('quiz choices are distinct and the length bias is visible in CI', (t) => {
  let longest = 0;
  for (const { id, quiz } of lessons) {
    const choices = quiz.choices.map((choice) => choice.trim());
    assert.equal(new Set(choices).size, 3, id);
    const length = choices[quiz.correct].length;
    if (choices.filter((choice) => choice.length >= length).length === 1) longest++;
  }
  t.diagnostic('Correct choice is uniquely longest in ' + longest + ' of ' + lessons.length + ' quizzes.');
});

test('paths, file names, environment variables and identifiers preserve case', () => {
  for (const [id, number, value] of [
    ['disk-full', 2, '/VAR'],
    ['bash-preflight', 4, '"$INPUT"'],
    ['react-spa-assets', 3, '/assets/app-b3t82.js'],
    ['config-env-drift', 4, 'db_password_file'],
    ['compose-release-rollback', 3, 'IMAGE_TAG=V2.8.0'],
  ]) assert.equal(matchAnswer(step(id, number), value), undefined, value);
});

test('Turkish prose accepts capitalization, decomposed letters and extra spaces', () => {
  assert.equal(matchAnswer(step('docker-resource-budget', 4), 'İşlemci'), 'işlemci');
  assert.equal(matchAnswer(step('docker-resource-budget', 4), 'ISLEMCI'), 'islemci');
  assert.equal(matchAnswer(step('tls-expiry', 5), 'I\u0307ki'), 'iki');
  assert.equal(matchAnswer(step('service-down', 5), ' ÇALIŞTIRMA   İZNİ '), 'çalıştırma izni');
  assert.equal(matchAnswer(step('service-readiness', 5), 'İş kuyruğu'), 'iş kuyruğu');
  assert.equal(matchAnswer(step('lynis-index-trend', 5), 'no-go'), 'No-Go');
});

test('short flags normalize independently in pipelines and simple docker exec calls', () => {
  for (const [id, number, input] of [
    ['ssh-publickey', 1, 'sudo ss -pt -nl|grep "sshd"'],
    ['aide-auditd', 3, "sudo ausearch -k ssh_config -ts today -f /etc/ssh/sshd_config.d/50-policy.conf -i|grep -E 'type=(SYSCALL|PATH)'"],
    ['nginx-site-enable', 4, "curl -Is http://status.example.com/healthz|grep -E -i '^HTTP|^Location:'"],
    ['nginx-traffic-limit', 1, "awk '{print $7}' access.log | sort | uniq -c | sort -n -r"],
    ['docker-health-probe', 3, 'docker exec billing curl -sSf http://127.0.0.1:8080/health'],
    ['compose-release-rollback', 4, 'IMAGE_TAG="v2.8.0" docker compose config --images'],
    ['clock-baseline', 3, 'sudo timedatectl set-timezone UTC&&date +%Z'],
    ['package-install', 5, 'sudo apt-get install -y tree > /dev/null && command -v tree'],
  ]) assert.ok(matchAnswer(step(id, number), input), input);
});

test('shell operators, quoted whitespace, expansions, operands and order-sensitive flags remain distinct', () => {
  for (const [a, b] of [
    ['ls -aA', 'ls -Aa'],
    ['echo "$PATH"', "echo '$PATH'"],
    ["echo 'a | b'", 'echo a | b'],
    ['a || b', 'a | | b'],
    ['a && b', 'a ; b'],
    ['a 2>/dev/null', 'a 2 >/dev/null'],
    ['a > file', 'a >> file'],
    ['a | b', 'a |& b'],
    ['echo "a  b"', 'echo "a b"'],
    ['docker exec billing curl -fsS /health', 'docker exec other curl -fsS /health'],
  ]) assert.notEqual(commandKey(a), commandKey(b), a);
  assert.equal(matchAnswer(step('postgres-start', 1), 'stat -c %a %U secrets/db_password.txt'), undefined);
  assert.equal(matchAnswer(step('disk-full', 1), 'df\n-h'), undefined);
  assert.equal(matchAnswer(step('postgres-start', 2), 'docker compose config -q ; docker compose up -d --wait db'), undefined);
});

test('privilege changes require an explicit scenario alternative', () => {
  assert.equal(matchAnswer(step('host-inventory', 1), 'sudo whoami'), undefined);
  assert.equal(matchAnswer(step('cron-report-proof', 2), 'sudo crontab -l'), undefined);
  assert.equal(matchAnswer(step('ssh-publickey', 1), 'ss -lntp | grep sshd'), undefined);
  assert.ok(matchAnswer(step('disk-io-wait', 4), 'sudo pidstat -d 1 1 | grep Average'));
  assert.ok(matchAnswer(step('disk-full', 4), 'sudo du -xhd1 /var | sort -h'));
  assert.ok(matchAnswer(step('compose-health', 1), 'sudo docker compose ps'));
  assert.ok(matchAnswer(step('sysctl-forwarding', 2), '/usr/sbin/sysctl net.ipv4.conf.all.forwarding'));
  for (const { id, steps } of lessons) {
    for (const task of steps) {
      if (!task.acceptedCommands?.[0].startsWith('journalctl -u ')) continue;
      assert.ok(matchAnswer(task, 'sudo ' + task.acceptedCommands[0]), id);
    }
  }
});

test('every configuration exercise is solvable and rejects empty or unchanged fields', () => {
  for (const task of lessons.flatMap((s) => s.steps).filter((s) => s.fields)) {
    const expected = task.fields.map((f) => f.answers[0]);
    assert.ok(checkFields(task, expected).every(Boolean));
    assert.ok(checkFields(task, []).every((valid) => !valid));
    assert.ok(checkFields(task, task.fields.map((f) => f.initial ?? '')).every((valid) => !valid));
    assert.doesNotMatch(solution(task), /\{\{\}\}/);
    for (const [i, field] of task.fields.entries()) {
      for (const value of field.answers) {
        assert.ok(checkFields(task, expected.with(i, ' ' + value + ' ')).every(Boolean));
      }
      assert.equal(checkFields(task, expected.with(i, expected[i] + ' extra'))[i], false);
    }
  }
});

test('configuration matching preserves syntax and identifies the incorrect field', () => {
  const network = step('compose-private-backend', 1);
  assert.deepEqual(checkFields(network, ['"true"', 'backend']), [false, true]);
  assert.deepEqual(checkFields(network, ['true', 'Backend']), [true, false]);
  assert.deepEqual(checkFields(network, ['false', 'frontend']), [false, false]);
  const proxy = step('nginx-upstream-config', 2);
  assert.match(solution(proxy), /Host \$host;/);
  assert.deepEqual(checkFields(proxy, ['http://127.0.0.1:3000', '$HOST']), [true, false]);
  assert.equal(solution(step('nginx-upstream-config', 1)), 'http://127.0.0.1:3000');
  assert.equal(solution(step('dockerfile-runtime', 4)), step('dockerfile-runtime', 4).acceptedCommands[0]);
});

test('structured steps restore one known solution without storing field values or failed choices', () => {
  const item = { counts: [1, 1, 1, 2, 2, 1] };
  const progress = { index: 2, answers: [0, 0, 0] };
  const saved = readProgress(item, JSON.stringify(progress));
  assert.deepEqual(saved.answers, progress.answers);
  assert.equal(saved.index, 2);
  for (const invalid of [1, 'backend', ['backend', 'true']]) {
    const record = { ...progress, answers: [0, 0, invalid] };
    assert.deepEqual(readProgress(item, JSON.stringify(record)), { index: 0, answers: [] });
  }
});

test('v1 progress from 46fb067 still resolves the last saved alternative of each revised lesson', () => {
  // One finished record per changed lesson. Every smaller index must also remain valid.
  const records = {
    'disk-full': [2, 1, 3, 11, 1],
    'service-down': [4, 2, 13, 3, 7],
    'compose-health': [5, 0, 4, 0, 0],
    'ssh-publickey': [6, 0, 11, 4, 5],
    'ufw-https': [0, 1, 5, 0, 3],
    'nginx-502': [0, 5, 1, 5, 4],
    'tls-expiry': [2, 0, 3, 4, 5],
    'cpu-ram': [1, 7, 0, 5, 2],
    'bootstrap-handover': [2, 2, 1, 2, 2],
    'ssh-totp': [1, 1, 1, 1, 0],
    'aide-auditd': [1, 1, 1, 1, 1],
    'wazuh-agent-delivery': [1, 2, 1, 1, 0],
    'docker-image-pull': [1, 1, 1, 2, 1],
    'trivy-release-gate': [1, 2, 1, 1, 2, 1],
    'npm-admin-network': [1, 2, 1, 1, 1],
    'actions-deploy-review': [2, 1, 1, 2, 1],
    'deployer-boundary': [2, 1, 1, 1, 1, 1],
    'postgres-start': [3, 3, 2, 1, 6],
    'restic-offsite': [1, 1, 1, 2, 3],
    'logrotate-reopen': [1, 1, 1, 1, 2],
    'postgres-locks': [1, 1, 1, 0, 3],
    'ssh-key-forced-command': [1, 0, 2, 1, 1, 1],
    'compose-private-backend': [0, 0, 0, 1, 1, 0],
    'dockerfile-build-secrets': [1, 0, 0, 0, 1, 4],
    'compose-file-secrets': [0, 0, 0, 2, 1, 0],
    'compose-health-race': [0, 0, 0, 1, 1, 0],
    'docker-daemon-json': [0, 0, 0, 1, 1, 0],
    'docker-privilege-audit': [1, 0, 0, 0, 1, 0],
    'docker-disk-cleanup': [1, 0, 0, 0, 3, 0],
    'falco-warning-output': [2, 0, 1, 2, 0, 0],
    'sonarqube-quality-gate': [1, 0, 2, 0, 0],
    'renovate-dependency-review': [0, 0, 1, 1, 0, 0],
  };
  for (const [id, answers] of Object.entries(records)) {
    const lesson = lessons.find((item) => item.id === id);
    const counts = lesson.steps.map((s) => s.acceptedCommands?.length ?? 1);
    assert.equal(lesson.previousStepCount ?? counts.length, answers.length, id);
    const record = { index: answers.length, answers, choice: 2 };
    const item = { counts, previousStepCount: lesson.previousStepCount };
    assert.deepEqual(readProgress(item, JSON.stringify(record)), record, id);
    assert.equal(lessonStatus(item, JSON.stringify(record)).status, 'completed', id);
  }
});

test('Compose edits retain a single services mapping and its related configuration', () => {
  for (const [id, expected] of [
    ['compose-private-backend', ['postgres', 'proxy', 'api']],
    ['compose-file-secrets', ['db']],
    ['compose-health-race', ['db', 'api']],
    ['docker-privilege-audit', ['worker']],
  ]) {
    const { steps } = lessons.find((lesson) => lesson.id === id);
    const yaml = steps.filter((s) => s.file === 'compose.yaml').map(solution).join('\n');
    assert.equal(yaml.match(/^services:$/gm)?.length, 1, id);
    const services = yaml.split('services:\n')[1].split(/\n\S/)[0];
    assert.deepEqual([...services.matchAll(/^  (\w+):$/gm)].map((m) => m[1]), expected, id);
  }
});

test('operations labs require verification before accepting release or recovery', () => {
  const gate = step('trivy-release-gate', 5).expectedOutput.split('\n').slice(2).join('\n').split('empty_targets')[0].trim();
  assert.ok(readFileSync(new URL('../docs/security/trivy.md', import.meta.url), 'utf8').includes(gate));
  assert.match(gate, /\.ArtifactName == \$ref/);
  assert.match(gate, /\.Type == "node-pkg"/);
  assert.equal(solution(step('bootstrap-handover', 5)), 'BEKLET');
  for (const [id, number, evidence] of [
    ['restic-offsite', 5, /pipefail.*restic check.*tee/],
    ['docker-daemon-json', 4, /length == 1.*&& sudo dockerd --validate/],
    ['falco-warning-output', 3, /falco_rules\.local\.yaml && sudo falco .*--dry-run/],
    ['sonarqube-quality-gate', 3, /git rev-parse HEAD.*ceTaskId/],
    ['renovate-dependency-review', 4, /git diff .*package\.json package-lock\.json && cat checks\.tsv/],
  ]) {
    for (const command of step(id, number).acceptedCommands) assert.match(command, evidence, id);
  }
});

test('alternate commands select the intended output and table layout', () => {
  const disk = step('disk-full', 1);
  for (const input of ['df -T -h', 'df -Th', 'df -T --human-readable', 'df -hhT']) {
    assert.match(disk.outputByCommand[matchAnswer(disk, input)], /Type\s+Size/);
  }
  assert.equal(matchAnswer(step('disk-full', 3), 'df /var -ih'), 'df -ih /var');
  const swap = step('swapfile-boot', 2);
  const key = matchAnswer(swap, '/usr/sbin/swapon --show=NAME,TYPE,SIZE,USED --noheadings');
  assert.match(swap.outputByCommand[key], /^\/swapfile/);
  for (const number of [2, 5]) assert.equal(step('ufw-management', number).table, true);
});

test('incident lessons preserve filtered output, column order and header names', () => {
  const sockets = step('docker-ufw-bypass', 2);
  assert.match(sockets.outputByCommand[matchAnswer(sockets, 'sudo ss -ntlp | grep :5432')], /^LISTEN/);
  const volume = step('lvm-online-resize', 6);
  assert.doesNotMatch(volume.expectedOutput, /ext4/);
  assert.match(volume.outputByCommand[matchAnswer(volume, 'df -hT /srv/data')], /ext4/);
  const permissions = step('ssh-key-forced-command', 3);
  const format = 'sudo stat -c "%a %U:%G" /home/deployer/.ssh/authorized_keys';
  assert.equal(permissions.outputByCommand[matchAnswer(permissions, format)], '600 deployer:deployer');
  assert.equal(matchAnswer(step('nginx-proxy-headers', 4), 'x-forwarded-proto'), 'X-Forwarded-Proto');
  assert.equal(matchAnswer(step('docker-embedded-dns', 6), 'APP_BACKEND'), undefined);
});

test('v1 restores a solved step, a pending step and a completed quiz', () => {
  const disk = lessons.find((lesson) => lesson.id === 'disk-full');
  const item = { counts: disk.steps.map((task) => task.acceptedCommands?.length ?? 1), previousStepCount: disk.previousStepCount };
  const solved = readProgress(item, '{"index":2,"answers":[2,1,3]}');
  assert.deepEqual(solved.answers.map((n, i) => disk.steps[i].acceptedCommands[n]), ['df -hT', '/var/', 'df -hi /var']);
  assert.equal(solved.index, 2);
  assert.deepEqual(readProgress(item, '{"index":1,"answers":[0],"choice":0}'), { index: 1, answers: [0], choice: undefined });
  for (const choice of [0, 1, 2, -1, 3, '1']) {
    const done = { index: 5, answers: [0, 0, 0, 0, 0], choice };
    const restored = readProgress(item, JSON.stringify(done));
    assert.deepEqual(restored.answers, done.answers);
    assert.equal(restored.choice, [0, 1, 2].includes(choice) ? choice : undefined);
  }
});

test('corrupt or out-of-range v1 progress is discarded', () => {
  for (const raw of [null, '{', 'null', '{}', '{"index":-1,"answers":[]}', '{"index":2,"answers":[0]}',
    '{"index":0,"answers":[2]}', '{"index":0,"answers":["1"]}', '{"index":1,"answers":[0,0]}']) {
    assert.deepEqual(readProgress({ counts: [2] }, raw), { index: 0, answers: [] });
  }
});

test('extended lessons distinguish old graduates from new learners at the same step', () => {
  const extended = lessons.filter((lesson) => lesson.previousStepCount);
  assert.ok(extended.length);
  for (const { id, steps, previousStepCount: cutoff, quiz } of extended) {
    const counts = steps.map((s) => s.acceptedCommands?.length ?? 1);
    const item = { counts, previousStepCount: cutoff };
    const answers = counts.slice(0, cutoff).map((n) => n - 1);
    assert.ok(cutoff < counts.length, id);
    for (const index of [cutoff - 1, cutoff]) {
      const old = JSON.stringify({ index, answers });
      assert.deepEqual(lessonStatus(item, old), { item, solved: cutoff, total: cutoff, status: 'completed' }, id);
      const current = JSON.stringify({ index, answers, stepCount: counts.length });
      assert.deepEqual(lessonStatus(item, current), { item, solved: cutoff, total: counts.length, status: 'started' }, id);
    }
    const partial = JSON.stringify({ index: cutoff - 1, answers: answers.slice(0, -1) });
    assert.equal(lessonStatus(item, partial).status, 'started', id);
    const resumed = { index: cutoff, answers, choice: quiz.correct, stepCount: counts.length };
    assert.deepEqual(readProgress(item, JSON.stringify(resumed)), resumed, id);
    for (const step of steps.slice(cutoff)) {
      resumed.answers.push(0);
      resumed.index++;
      assert.deepEqual(readProgress(item, JSON.stringify(resumed)), resumed, id);
    }
    assert.equal(lessonStatus(item, JSON.stringify(resumed)).status, 'completed', id);
  }
});

test('command hints leave the complete solution to the reveal button', () => {
  for (const { id, steps } of lessons) {
    for (const [i, s] of steps.entries()) {
      if (s.type === 'answer' || !s.acceptedCommands) continue;
      assert.ok(!s.acceptedCommands.some((command) => s.hint.includes(command)), id + ' step ' + (i + 1));
    }
  }
});

test('operational choices keep the critical verification steps in the lesson', () => {
  for (const [id, evidence] of [
    ['nginx-502', 'sudo nginx -t && sudo systemctl reload nginx && curl -fsSI'],
    ['nginx-upload-limit', 'sudo nginx -t && sudo systemctl reload nginx && cat boundary.tsv'],
    ['apparmor-denial', 'sudo apparmor_parser -Q /etc/apparmor.d/opt.portal.bin.portal && sudo apparmor_parser -r'],
    ['postgres-locks', 'SELECT pid, pg_blocking_pids(pid)'],
    ['grafana-datasource', 'up{job="node-exporter"}'],
    ['loki-smoke', '{job="systemd-journal",host="web-01"} |= "prova-052"'],
    ['docker-privilege-audit', '.[0].HostConfig | [.NanoCpus, .Memory, .PidsLimit]'],
  ]) {
    const lesson = lessons.find((l) => l.id === id);
    const additions = lesson.steps.slice(lesson.previousStepCount);
    assert.ok(additions.some((s) => solution(s).includes(evidence)), id);
  }
});

test('catalog status counts correct answers, including the last step before the summary', () => {
  const item = { counts: [2, 1] };
  for (const [record, status, solved] of [
    [null, 'new', 0],
    [{ index: 0, answers: [] }, 'new', 0],
    [{ index: 1, answers: [3] }, 'new', 0],
    [{ index: 0, answers: [1] }, 'started', 1],
    [{ index: 1, answers: [1] }, 'started', 1],
    [{ index: 1, answers: [1, 0] }, 'completed', 2],
    [{ index: 2, answers: [1, 0], choice: 0 }, 'completed', 2],
  ]) {
    assert.deepEqual(lessonStatus(item, record && JSON.stringify(record)), { item, status, solved, total: 2 });
  }
});

test('step review restores the selected alternative and its output, including tables', () => {
  for (const { steps } of lessons) {
    for (const task of steps) {
      if (!task.acceptedCommands) {
        assert.equal(solution(task, 0), solution(task));
        continue;
      }
      for (const [index, answer] of task.acceptedCommands.entries()) {
        assert.equal(solution(task, index), answer);
        if (task.type !== 'answer') {
          assert.equal(commandOutput(task, answer), task.outputByCommand?.[answer] ?? task.expectedOutput);
        }
      }
    }
  }
  const disk = step('disk-full', 1);
  assert.match(commandOutput(disk, solution(disk, 2)), /Type\s+Size/);
  assert.doesNotMatch(commandOutput(disk, solution(disk)), /Type\s+Size/);
});

test('Docker exercises retain log limits, isolate password paths and preview maintenance', () => {
  const daemon = JSON.parse(solution(step('docker-daemon-json', 2)));
  assert.deepEqual(daemon['log-opts'], { 'max-size': '10m', 'max-file': '3' });
  assert.equal(daemon['live-restore'], true);
  const file = step('compose-file-secrets', 5);
  for (const command of file.acceptedCommands) {
    assert.ok(command.endsWith("grep '^POSTGRES_PASSWORD_FILE='"));
    assert.equal(commandOutput(file, command), 'POSTGRES_PASSWORD_FILE=/run/secrets/db_password');
  }
  assert.equal(solution(step('docker-disk-cleanup', 4)), 'sudo ALLOW_VOLUME_PRUNE=0 DRY_RUN=1 /usr/local/bin/maintenance.sh');
});

test('tool workshops link back to their guides and teach the documented configuration', () => {
  for (const id of [
    'trivy-archive-policy', 'crowdsec-nginx-source', 'falco-warning-output', 'netdata-anomaly-rate',
    'sonarqube-quality-gate', 'renovate-dependency-review', 'wazuh-fim-delivery',
  ]) {
    const lesson = lessons.find((item) => item.id === id);
    assert.ok(lesson.relatedGuide.includes('security'), id);
    const guide = new URL('../docs/' + lesson.relatedGuide[0] + '.md', import.meta.url);
    const settings = lesson.steps.findLast((task) => task.fields);
    assert.ok(readFileSync(guide, 'utf8').includes(solution(settings)), id);
  }
});

test('monitoring and CI exercises reject public access, content diffs and bypassed checks', () => {
  assert.deepEqual(checkFields(step('netdata-anomaly-rate', 1), ['0.0.0.0:19999', 'yes']), [false, true]);
  assert.deepEqual(checkFields(step('wazuh-fim-delivery', 2), ['yes', 'yes']), [true, false]);
  assert.deepEqual(checkFields(step('sonarqube-quality-gate', 2), ['false', '300']), [false, true]);
  assert.deepEqual(checkFields(step('trivy-archive-policy', 1), ['true', '0']), [false, false]);
  const policy = JSON.parse(solution(step('renovate-dependency-review', 2)));
  assert.equal(policy.automerge, false);
  assert.deepEqual(policy.packageRules[0].matchUpdateTypes, ['minor', 'patch']);
});

test('multi-step lab configurations assemble into the examples in their guides', () => {
  for (const [id, file] of [
    ['trivy-registry-target', 'scan.yaml'],
    ['crowdsec-ssh-journal', '/etc/crowdsec/acquis.d/ssh.yaml'],
    ['crowdsec-alert-profile', '/etc/crowdsec/profiles.yaml'],
    ['falco-custom-rule', '/etc/falco/falco_rules.local.yaml'],
    ['falco-central-delivery', '/etc/falco/config.d/relay.yaml'],
    ['netdata-ssh-tunnel', '~/.ssh/config'],
    ['netdata-iowait-alarm', '/etc/netdata/health.d/orders.conf'],
    ['sonarqube-dotnet-coverage', 'ci/analysis.sh'],
  ]) {
    const lesson = lessons.find((item) => item.id === id);
    const parts = lesson.steps.filter((task) => task.file === file);
    assert.ok(parts.length >= 2, id);
    const guide = new URL('../docs/' + lesson.relatedGuide[0] + '.md', import.meta.url);
    assert.ok(readFileSync(guide, 'utf8').includes(parts.map((task) => solution(task)).join('\n')), id);
  }
});

test('release and incident labs keep the approval, TLS and rollback boundaries', () => {
  assert.deepEqual(checkFields(step('trivy-ci-fail-closed', 3), ['true', '0']), [false, false]);
  assert.match(solution(step('trivy-ci-fail-closed', 4)), /any\(\.\[\]; \.Type == "node-pkg"\)/);
  assert.equal(solution(step('trivy-ci-fail-closed', 5)), 'needs: scan\nenvironment: production');
  assert.equal(matchAnswer(step('netdata-ssh-tunnel', 7), `test -z "$(ss -H -lnt 'sport = :29999')" && echo CLOSED`), undefined);
  assert.deepEqual(step('crowdsec-false-ban', 6).acceptedCommands, ['sudo cscli decisions delete --id 918']);
  for (const mode of ['none', 'certificate']) {
    assert.deepEqual(checkFields(step('wazuh-agent-tls', 5), [mode]), [false]);
  }
  assert.match(solution(step('wazuh-fim-permissions', 4)), /report_changes="no"/);
});

test('Renovate policy edits retain the earlier restrictions and the patch group', () => {
  for (const [id, number] of [
    ['renovate-manager-discovery', 3],
    ['renovate-maintenance-window', 4],
    ['renovate-nuget-policy', 4],
  ]) {
    const before = JSON.parse(solution(step(id, number - 1)));
    const after = JSON.parse(solution(step(id, number)));
    assert.equal(after.automerge, false, id);
    assert.partialDeepStrictEqual(after, before, id);
  }
  const policy = JSON.parse(solution(step('renovate-nuget-policy', 4)));
  assert.equal(policy.separateMinorPatch, true);
  assert.equal(policy.dependencyDashboard, true);
  const [patch, major] = policy.packageRules;
  assert.deepEqual(patch.matchUpdateTypes, ['patch']);
  assert.equal(patch.groupName, 'billing-fixes');
  assert.deepEqual(major.matchUpdateTypes, ['major']);
  assert.equal(major.dependencyDashboardApproval, true);
});

test('the required PR check evaluates every job and verifies the full revision', () => {
  const id = 'renovate-pr-evidence';
  const gate = solution(step(id, 6));
  assert.ok(gate.includes('needs: [build, test, trivy]'));
  assert.ok(gate.includes('if: always()'));
  for (const job of ['build', 'test', 'trivy']) {
    assert.ok(gate.includes('test "${{ needs.' + job + '.result }}" = success'), job);
  }
  assert.match(step(id, 1).expectedOutput, /^[a-f0-9]{40}$/);
  for (const command of step(id, 7).acceptedCommands) {
    assert.ok(command.includes('.revision == $sha and .pr_gate == "success"'));
    assert.doesNotMatch(command, /--short/);
  }
});
