import type { CatalogItem, Scenario } from './scenarios';

export type Step = Scenario['steps'][number];
export type TerminalStep = Extract<Step, { acceptedCommands: string[] }>;
export type ConfigStep = Extract<Step, { type: 'config' | 'fix' }>;
export type Progress = { index: number; answers: number[]; choice?: number; stepCount?: number };

export function readProgress({ counts, previousStepCount }: CatalogItem, raw: string | null): Progress {
  if (raw) {
    try {
      const { index, answers, choice, stepCount } = JSON.parse(raw);
      // An extra answer means the learner solved the step but hasn't advanced yet.
      if (Number.isInteger(index) && index >= 0 && index <= counts.length &&
          Array.isArray(answers) && (answers.length === index || answers.length === index + 1) &&
          answers.every((n, i) => Number.isInteger(n) && n >= 0 && n < counts[i])) {
        // Keep the earlier quiz selection when a graduate opts into the added steps.
        const validChoice = index >= (previousStepCount ?? counts.length) &&
          Number.isInteger(choice) && choice >= 0 && choice < 3;
        return { index, answers, choice: validChoice ? choice : undefined,
          ...(stepCount === counts.length && { stepCount }) };
      }
    } catch {
      // An invalid or incomplete record must not prevent opening the playground.
    }
  }
  return { index: 0, answers: [] };
}

export function progressTotal(item: CatalogItem, progress: Progress) {
  // v1 also saved the final answer before the learner clicked through to the summary.
  return !progress.stepCount && progress.answers.length === item.previousStepCount
    ? item.previousStepCount : item.counts.length;
}

export function lessonStatus(item: CatalogItem, raw: string | null) {
  const progress = readProgress(item, raw);
  const solved = progress.answers.length;
  const total = progressTotal(item, progress);
  // The final answer counts even if the learner hasn't opened the summary.
  const status = solved === total ? 'completed' : solved ? 'started' : 'new';
  return { item, solved, total, status };
}

// Only combine short options that take no argument and can be reordered for this tool.
const unorderedFlags = new Map([
  ['df', 'hiT'], ['du', 'xsh'], ['ls', 'ladAt1'], ['ss', 'Hlntup'],
  ['grep', 'EinFowHc'], ['curl', 'fsSIG'], ['uname', 'rm'], ['id', 'unG'],
  ['sort', 'nr'], ['gzip', 'dc'], ['mtr', 'rwn'], ['sar', 'dp'], ['jq', 'cr'],
]);

function normalizeFlags(words: string[], start: number) {
  if (words[start] === 'sudo') start++;
  // Only handle the simple "docker [container|compose] exec NAME COMMAND" form.
  if (words[start] === 'docker') {
    const exec = start + (['container', 'compose'].includes(words[start + 1]) ? 2 : 1);
    if (words[exec] !== 'exec' || !/^[\w][\w.-]*$/.test(words[exec + 1] ?? '')) return;
    start = exec + 2;
  }
  const tool = words[start];
  const allowed = unorderedFlags.get(tool);
  if (!allowed) return;
  // GNU df also accepts a trailing option group after a single absolute path.
  if (tool === 'df' && words[start + 1]?.startsWith('/') && /^-[hiT]+$/.test(words[start + 2] ?? '')) {
    [words[start + 1], words[start + 2]] = [words[start + 2], words[start + 1]];
  }
  const flags: string[] = [];
  let end = start + 1;
  for (; end < words.length; end++) {
    const word = tool === 'df' && words[end] === '--human-readable' ? '-h' : words[end];
    if (!/^-[a-zA-Z1]+$/.test(word) || ![...word.slice(1)].every((flag) => allowed.includes(flag))) break;
    flags.push(...word.slice(1));
  }
  if (!flags.length || (tool === 'ls' && flags.includes('a') && flags.includes('A'))) return;
  const combined = tool === 'df' ? [...new Set(flags)] : flags;
  words.splice(start + 1, end - start - 1, '-' + combined.sort().join(''));
}

export function commandKey(value: string) {
  // Keep quotes and escapes intact. A descriptor must touch its redirection (2> vs 2 >).
  const words = value.match(/\d*(?:>>|<<|>&|<&|<>|>\||[<>])|&&|\|\||\|&|&>>?|[|;&]|(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s|;&<>'"\\])+|['"\\]/g) ?? [];
  for (let i = 0; i < words.length; i++) {
    const literal = words[i].match(/^((?:--[\w-]+|[a-zA-Z_]\w*)=)?(['"])([^'"$!\\\x60]+)\2$/);
    if (literal) {
      const [, prefix = '', , text] = literal;
      words[i] = prefix + (/^[\w./:%+-]+$/.test(text) ? text : "'" + text + "'");
    }
  }
  // Work backwards so collapsing flags never moves an unprocessed operator.
  for (let i = words.length - 1; i >= 0; i--) {
    if (i === 0 || ['|', '&&', '||', ';'].includes(words[i - 1])) normalizeFlags(words, i);
  }
  return JSON.stringify(words);
}

function foldText(value: string) {
  return value.normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase('tr').replaceAll('ı', 'i');
}

export function matchAnswer(step: TerminalStep, value: string) {
  // Always return the original entry for outputByCommand and v1 answer indices.
  const input = value.trim();
  if (step.acceptedCommands.includes(input)) return input;
  if (step.type === 'answer') {
    if (!step.ignoreCase) return;
    const normalized = foldText(input);
    return step.acceptedCommands.find((answer) => foldText(answer) === normalized);
  }
  if (/[\r\n]/.test(input)) return;
  const key = commandKey(input);
  return step.acceptedCommands.find((command) => commandKey(command) === key);
}

// Each blank is a literal fragment, not a shell command. Keep case, quotes and inner spaces.
export function checkFields(step: ConfigStep, values: string[]) {
  return step.fields.map((field, i) => field.answers.includes(values[i]?.trim()));
}

export function commandOutput(step: Exclude<TerminalStep, { type: 'answer' }>, command: string) {
  return step.outputByCommand?.[command] ?? step.expectedOutput;
}

export function solution(step: Step, answerIndex = 0) {
  if ('acceptedCommands' in step) return step.acceptedCommands[answerIndex];
  if (step.type === 'decision') return step.choices[step.correct].text;
  let i = 0;
  return step.template.replaceAll('{{}}', () => step.fields[i++].answers[0]);
}
