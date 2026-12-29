import { z } from 'astro/zod';

const text = z.string().trim().min(1);
// Terminal tables rely on leading spaces to align their column headers.
const output = z.string().regex(/\S/);
const step = z.object({
  question: text,
  acceptedCommands: z.array(z.string().max(512).regex(/^\S+( \S+)*$/)).min(1)
    .refine((values) => new Set(values).size === values.length, 'Aynı yanıt iki kez tanımlanmış.'),
  hint: text,
  explanation: text,
});
const scenario = z.object({
  id: text,
  title: text,
  description: text,
  difficulty: z.enum(['Başlangıç', 'Orta', 'İleri']),
  category: text,
  relatedGuide: z.union([text, z.array(text).min(1)]).transform((value) => [value].flat()),
  host: text.optional(),
  os: text.optional(),
  directory: text.default('~'),
  quiz: z.object({
    question: text,
    choices: z.array(text).length(3),
    correct: z.int().min(0).max(2),
    explanation: text,
  }),
  steps: z.array(z.discriminatedUnion('type', [
    step.extend({
      type: z.literal('command').optional(),
      expectedOutput: output,
      outputByCommand: z.record(text, output).optional(),
      table: z.boolean().optional(),
      verification: text,
    }).refine(({ acceptedCommands, outputByCommand }) =>
      Object.keys(outputByCommand ?? {}).every((key) => acceptedCommands.includes(key)),
      'Komuta özel çıktı için komut acceptedCommands içinde de bulunmalı.'),
    step.extend({ type: z.literal('answer'), ignoreCase: z.boolean().optional() }),
  ])).min(5).refine((steps) => steps[0]?.type !== 'answer' && steps.some((step) => step.type === 'answer'),
    'İlk adım bir komut olmalı ve en az bir çıktı sorusu bulunmalı.'),
  verification: text,
});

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
export const catalog = scenarios.map(({ id, path, title, category, difficulty, steps }) => ({
  id, path, title, category, difficulty,
  group: groups.find(([, members]) => members.includes(category))?.[0] ?? category,
  counts: steps.map((step) => step.acceptedCommands.length),
}));
export type CatalogItem = (typeof catalog)[number];
