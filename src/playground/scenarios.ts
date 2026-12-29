import { z } from 'astro/zod';

const text = z.string().trim().min(1);
const step = z.object({
  question: text,
  acceptedCommands: z.array(text).min(1),
  hint: text,
  explanation: text,
});
const scenario = z.object({
  id: text,
  title: text,
  description: text,
  difficulty: text,
  category: text,
  relatedGuide: z.union([text, z.array(text).min(1)]).transform((value) => [value].flat()),
  directory: text.default('~'),
  quiz: z.object({
    question: text,
    choices: z.array(text).length(3),
    correct: z.int().min(0).max(2),
    explanation: text,
  }).optional(),
  steps: z.array(z.discriminatedUnion('type', [
    step.extend({
      type: z.literal('command').optional(),
      expectedOutput: text,
      outputByCommand: z.record(text, text).optional(),
      table: z.boolean().optional(),
      verification: text,
    }),
    step.extend({ type: z.literal('answer') }),
  ])).min(1),
  verification: text,
});

export type Scenario = z.infer<typeof scenario>;

const files = import.meta.glob('./scenarios/*.json', { eager: true, import: 'default' });
export const scenarios = Object.keys(files).sort().map((path) => {
  const result = scenario.safeParse(files[path]);
  if (!result.success) throw new Error(`${path}: ${result.error.message}`);
  return result.data;
});

if (!scenarios.length || new Set(scenarios.map(({ id }) => id)).size !== scenarios.length) {
  throw new Error('En az bir senaryo olmalı ve her senaryonun id değeri benzersiz olmalı.');
}
