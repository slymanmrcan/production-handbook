// The lab owns only these in-memory fixtures. No command is passed to a shell.
type Goal = { label: string; done: boolean; hint: string };
export type Output = { text: string; error?: boolean; exitCode?: number; edit?: string; clear?: boolean; table?: boolean };
export type Lab = {
  title: string;
  intro: string;
  help: string;
  fileHint?: string;
  files: Map<string, string>;
  goals: () => Goal[];
  run: (command: string) => string | Output | undefined;
};

export const fail = (text: string, exitCode?: number): Output =>
  exitCode === undefined ? { text, error: true } : { text, error: true, exitCode };
export const guard = (text: string) => fail('Simülasyon durdurdu · ' + text);
export const noMatch = fail('grep · Eşleşme yok (çıkış kodu 1).');
export const goal = (label: string, done: boolean, hint: string) => ({ label, done, hint });
