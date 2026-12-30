import { z } from 'astro/zod';

const text = z.string().trim().min(1);
// Terminal tables rely on leading spaces to align their column headers.
const output = z.string().regex(/\S/);
const step = z.object({
  question: text,
  hint: text,
  explanation: text,
});
const terminalStep = step.extend({
  acceptedCommands: z.array(z.string().max(512).regex(/^\S+( \S+)*$/)).min(1)
    .refine((values) => new Set(values).size === values.length, 'Aynı yanıt iki kez tanımlanmış.'),
});
const fieldValue = z.string().min(1).max(160).regex(/^\S(?:[^\r\n]*\S)?$/);
const configStep = step.extend({
  type: z.enum(['config', 'fix']),
  file: text,
  template: output,
  fields: z.array(z.object({
    label: text,
    answers: z.array(fieldValue).min(1),
    initial: fieldValue.optional(),
    hint: text,
  })).min(1),
  verification: text,
}).strict().refine(({ template, fields }) => template.split('{{}}').length === fields.length + 1,
  'Her alan için şablonda bir {{}} bulunmalı.')
  .refine(({ type, fields }) => fields.every(({ initial, answers }) =>
    type === 'fix' ? initial !== undefined && !answers.includes(initial) : initial === undefined),
  'Yalnız düzeltme adımlarında her alan hatalı bir başlangıç değeri içermeli.');
const decisionStep = step.extend({
  type: z.literal('decision'),
  choices: z.array(z.object({ text, feedback: text.optional() })).length(3),
  correct: z.int().min(0).max(2),
  verification: text,
}).strict().refine(({ choices, correct }) => new Set(choices.map((c) => c.text)).size === choices.length &&
  choices.every((c, i) => i === correct || c.feedback),
  'Seçenekler farklı olmalı ve yanlış kararların gerekçesi bulunmalı.');

const scenario = z.object({
  id: text,
  title: text,
  description: text,
  difficulty: z.enum(['Başlangıç', 'Orta', 'İleri']),
  category: text,
  relatedGuide: z.union([text, z.array(text).min(1)]).transform((value) => [value].flat()),
  host: text.optional(),
  os: text.optional(),
  previousStepCount: z.int().min(5).optional(),
  directory: text.default('~'),
  quiz: z.object({
    question: text,
    choices: z.array(text).length(3),
    correct: z.int().min(0).max(2),
    explanation: text,
  }),
  steps: z.array(z.discriminatedUnion('type', [
    terminalStep.extend({
      type: z.literal('command').optional(),
      expectedOutput: output,
      outputByCommand: z.record(text, output).optional(),
      table: z.boolean().optional(),
      verification: text,
    }).refine(({ acceptedCommands, outputByCommand }) =>
      Object.keys(outputByCommand ?? {}).every((key) => acceptedCommands.includes(key)),
      'Komuta özel çıktı için komut acceptedCommands içinde de bulunmalı.'),
    terminalStep.extend({ type: z.literal('answer'), ignoreCase: z.boolean().optional() }),
    configStep,
    decisionStep,
  ])).min(5).refine((steps) => {
    const firstCommand = steps.findIndex((s) => !s.type || s.type === 'command');
    return firstCommand >= 0 && steps.findIndex((s) => s.type === 'answer') > firstCommand;
  }, 'En az bir komut ve komuttan sonra bir çıktı sorusu bulunmalı.'),
  verification: text,
}).refine(({ previousStepCount, steps }) => previousStepCount === undefined || previousStepCount < steps.length,
  'Önceki adım sayısı yalnızca sonuna yeni adımlar eklenen senaryolarda kullanılabilir.');

export type Scenario = z.input<typeof scenario>;

const files = import.meta.glob('./scenarios/*.json', { eager: true, import: 'default' });
export const scenarios = Object.keys(files).sort().map((path) => {
  const result = scenario.safeParse(files[path]);
  if (!result.success) throw new Error(`${path}: ${result.error.message}`);
  return { ...result.data, path };
});

if (!scenarios.length || new Set(scenarios.map(({ id }) => id)).size !== scenarios.length) {
  throw new Error('En az bir senaryo olmalı ve her senaryonun id değeri benzersiz olmalı.');
}

// Keep the detailed category for search and lesson labels. New categories stand alone.
const groups: [string, string[]][] = [
  ['Linux ve sistem', ['Linux', 'systemd', 'Otomasyon']],
  ['Disk ve performans', ['Disk yönetimi', 'Performans']],
  ['Güvenlik ve erişim', ['Güvenlik', 'Güvenlik denetimi', 'SSH', 'UFW']],
  ['Docker ve Compose', ['Docker', 'Docker Compose']],
  ['Nginx, TLS ve trafik', ['Nginx', 'SSL/TLS', 'Trafik yönetimi']],
  ['Uygulama, CI/CD ve AI', ['Uygulama yayını', 'CI/CD', 'AI ile geliştirme']],
  ['İzleme ve olaylar', ['İzleme', 'Günlük yönetimi', 'Olay müdahalesi']],
];

// The home page can validate saved answer indices without downloading every lesson.
export const catalog = scenarios.map(({ id, path, title, category, difficulty, steps, previousStepCount }) => ({
  id, path, title, category, difficulty, previousStepCount,
  group: groups.find(([, members]) => members.includes(category))?.[0] ?? category,
  // Structured tasks restore their canonical solution from the lesson, never the user's input.
  counts: steps.map((step) => 'acceptedCommands' in step ? step.acceptedCommands.length : 1),
  ...(steps.some((step) => 'fields' in step) && { interactive: true }),
}));
export type CatalogItem = (typeof catalog)[number];
