import {test} from 'node:test';
import assert from 'node:assert/strict';
import { launchExam, incidentExam } from '../src/playground/labs/exams.ts';
import { prepareLab } from '../src/playground/lab.ts';

test('launch requires an inspected host, working local service and a freshly tested proxy before HTTPS', () => {
  const lab = prepareLab(launchExam());
  const run = text => {
    const r = lab.run(text);
    assert.ok(!r.error,text + ': ' + r.text); return r;
  };
  const reject = text => assert.ok(lab.run(text).error,text);
  const done = () => lab.goals().every(g => g.done);
  const check = 'sudo nginx -t', reload = 'sudo systemctl reload nginx';
  const probe = 'curl -fsS https://app.example.com/healthz';
  const find = pattern => lab.commands.find(cmd => pattern.test(cmd));
  reject(probe);
  reject(reload);
  reject('sudo ufw enable');
  reject(find(/certbot --nginx/));
  reject(find(/up -d/));
  run(find(/sshd -T/));
  run('sudo sshd -t');
  run('sudo ufw default deny incoming');
  reject('sudo ufw enable');
  run(find(/ufw allow from/));
  run('sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable');
  run('sudo apt update');
  run(find(/apt install/));
  reject(find(/up -d/));
  run(find(/config --quiet/));
  run(find(/up -d/));
  assert.match(run(find(/compose .* ps$/)).text,/127.0.0.1:4000/);
  run(find(/^curl .*127/));
  reject(check);
  const edit = run(find(/^sudo nano/)).edit;
  const correct = lab.files.get(edit).replace('4001','4000');
  lab.files.set(edit,correct);
  run(check);
  lab.files.set(edit,correct + 'bad');
  reject(reload);
  reject(check);
  lab.files.set(edit,correct);
  reject(reload);
  run(check + ' && ' + reload);
  reject(find(/certbot --nginx/));
  run(find(/^dig/));
  run(find(/certbot --nginx/));
  assert.equal(done(),false);
  run(probe);
  assert.ok(done());
  lab.files.set(edit,'');
  assert.equal(done(),false);
  assert.ok(launchExam().goals().every(g => !g.done));
});

for (const [index,[name,diagnose,extra,repair]] of [
  ['DNS','getent hosts app.example.com','dig @1.1.1.1 +short app.example.com','sudo resolvectl flush-caches'],
  ['TLS','sudo certbot certificates','sudo certbot renew --cert-name app.example.com --dry-run','sudo certbot renew --cert-name app.example.com'],
  ['Docker','sudo docker compose ps -a','curl -fsS http://127.0.0.1:4000/healthz','sudo docker compose start api'],
  ['Disk','df -h /var/log','sudo journalctl --disk-usage','sudo journalctl --vacuum-time=7d'],
  ['Nginx','systemctl is-active nginx','sudo nginx -t','sudo systemctl start nginx'],
].entries()) test(name + ' requires evidence, the matching repair and two fresh probes', () => {
  const lab = prepareLab(incidentExam(index));
  const done = () => lab.goals().every(g => g.done);
  const probe = 'curl -fsS https://app.example.com/healthz';
  for (const cmd of [probe,diagnose,extra,repair]) assert.ok(lab.commands.includes(cmd));
  assert.ok(lab.run(repair).error);
  assert.ok(lab.run(probe).error);
  const before = lab.run(diagnose).text;
  assert.ok(lab.run(repair).error);
  lab.run(extra);
  assert.ok(lab.run(index ? 'sudo resolvectl flush-caches' : 'sudo systemctl start nginx').error);
  assert.ok(!lab.run(repair).error);
  if (name === 'TLS') {
    assert.ok(lab.run('sudo systemctl reload nginx').error);
    assert.ok(lab.run(probe).error);
    assert.ok(!lab.run('sudo nginx -t && sudo systemctl reload nginx').error);
  }
  assert.equal(done(),false);
  assert.notEqual(lab.run(diagnose).text,before);
  assert.equal(done(),false);
  assert.ok(lab.run(probe).text.includes(name));
  assert.ok(done());
});
