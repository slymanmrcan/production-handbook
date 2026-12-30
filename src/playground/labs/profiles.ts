import type { Workshop } from './workshop.ts';

export function service(name: string, options: string, task: Pick<Workshop, 'title' | 'intro' | 'verify' | 'prepare' | 'packages'>): Workshop {
  const unit = name + '.service';
  const dir = '/etc/systemd/system/' + unit + '.d';
  return {
    ...task,
    prepare: [...task.prepare ?? [], ['sudo install -d -m 0755 ' + dir, '']],
    file: dir + '/50-local.conf',
    target: '[Service]\n' + options,
    check: 'sudo systemd-analyze verify ' + unit,
    apply: ['sudo systemctl daemon-reload', 'sudo systemctl restart ' + unit],
  };
}

export function compose(name: string, options: string, task: Pick<Workshop, 'title' | 'intro' | 'verify' | 'prepare'>, networks = ''): Workshop {
  return {
    ...task,
    intro: task.intro + ' Ana compose.yaml hazır. Yalnız override dosyasını yaz.',
    file: 'compose.override.yaml',
    target: 'services:\n  ' + name + ':\n' + options.split('\n').map(row => '    ' + row).join('\n') + networks,
    check: 'docker compose config --quiet',
    apply: ['docker compose up -d --no-deps --wait ' + name],
    result: 'Container lab-' + name + '-1 Healthy',
  };
}

export function nginx(name: string, task: Pick<Workshop, 'title' | 'intro' | 'initial' | 'target' | 'verify' | 'prepare'>): Workshop {
  return {
    ...task,
    file: '/etc/nginx/snippets/' + name + '.conf',
    check: 'sudo nginx -t',
    apply: ['sudo systemctl reload nginx'],
  };
}

export function script(name: string, body: string, task: Pick<Workshop, 'title' | 'intro' | 'verify' | 'prepare' | 'packages' | 'result'>): Workshop {
  return {
    ...task,
    file: name + '.sh',
    initial: '#!/usr/bin/env bash\nset -Eeuo pipefail\n',
    target: '#!/usr/bin/env bash\nset -Eeuo pipefail\n' + body,
    check: 'bash -n ' + name + '.sh',
    apply: ['chmod 700 ' + name + '.sh', './' + name + '.sh'],
  };
}
