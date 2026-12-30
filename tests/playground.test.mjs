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
    ['aide-auditd', 3, "sudo ausearch -k ssh_config -ts today -i | grep -Eo ' (auid|uid)=[^ ]+'"],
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
  assert.deepEqual(checkFields(network, ['backend', '"true"']), [true, false]);
  assert.deepEqual(checkFields(network, ['Backend', 'true']), [false, true]);
  assert.deepEqual(checkFields(network, ['frontend', 'false']), [false, false]);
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
  const item = { counts: disk.steps.map((task) => task.acceptedCommands.length) };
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
  assert.equal(solution(step('docker-disk-cleanup', 4)), 'ALLOW_VOLUME_PRUNE=0\nDRY_RUN=1');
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
