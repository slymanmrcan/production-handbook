import { commandOutput, matchAnswer } from '../exercise.ts';
import type { Scenario } from '../scenarios';
import { fail, goal, guard, type Output } from './common.ts';

const report = '~/bulgu.txt';

// Keep compound probes intact. Only a complete, recognized command can produce evidence.
export function createInspection(scenario: Scenario, labels: string[]) {
  const probes = scenario.steps.filter(step => 'expectedOutput' in step).slice(0, labels.length);
  const answer = scenario.steps.filter(step => step.type === 'answer').at(-1)!;
  const commands = [...probes.map(step => step.acceptedCommands[0]), 'nano ' + report, 'cat ' + report, 'clear'];
  const files = new Map([[report, '']]);
  const seen = new Set<number>();
  let last = -1;

  function goals() {
    const tasks = probes.map((step, i) => goal(labels[i], seen.has(i),
      step.question + '\n' + step.hint + '\n' + commands[i]));
    const finding = files.get(report)!.trim();
    tasks.push(goal('Bulgu', !/[\r\n]/.test(finding) && !!matchAnswer(answer, finding),
      'nano ' + report + '\n' + answer.question + '\n' + answer.hint));
    return tasks;
  }

  function run(input: string): Output {
    const previous = last;
    last = -1;
    const command = input.trim();
    if (command === 'help') return { text: commands.join('\n') };
    if (command === 'clear') return { text: '', clear: true };
    if (command === 'nano ' + report || command === 'nano /home/ops/bulgu.txt') return { text: '', edit: report };
    if (command === 'cat ' + report || command === 'cat /home/ops/bulgu.txt') return { text: files.get(report)! };
    for (const [i, step] of probes.entries()) {
      const matched = matchAnswer(step, command);
      if (!matched) continue;
      if (commands[i] === 'echo $?' && previous !== i - 1)
        return guard('Çıkış kodunu almak için önce ' + commands[i - 1] + ' çalıştır ve hemen ardından echo $? yaz.');
      if (scenario.id === 'db-backup-run') {
        if (i === 2 && (!seen.has(0) || !seen.has(1))) return guard('Önce betiğin sözdizimini ve hedef veritabanını denetle.');
        if (i === 3 && !seen.has(2)) return fail('stat: Yedek henüz oluşturulmadı.');
      }
      if (scenario.id === 'restore-scratch') {
        if (i === 2 && seen.has(3)) return { text: '1' };
        if (i === 3 && (seen.has(3) || !seen.has(0) || !seen.has(1) || !seen.has(2)))
          return guard('Önce betiği, hedef hesabı ve restore_test veritabanının boş olduğunu doğrula. Dolu hedefe tekrar yükleme.');
        if (i === 4 && !seen.has(3)) return fail('ERROR: relation "public.orders" does not exist');
      }
      if (scenario.id === 'loki-smoke' && (i === 2 || i === 4) && !seen.has(1))
        return guard('Önce logger ile deneme kaydını oluştur.');
      last = i;
      seen.add(i);
      return { text: commandOutput(step, matched), table: step.table };
    }
    return fail('Bu incelemede komut tanımlı değil. Desteklenen örnekler için help yaz.');
  }
  return {
    title: scenario.title, intro: scenario.description, question: answer.question, explanation: answer.explanation,
    caption: scenario.os ?? 'Ubuntu 24.04 LTS',
    prefix: `ops@${scenario.host ?? 'web-01'}:${scenario.directory ?? '~'}`,
    files, commands, goals, run,
  };
}
