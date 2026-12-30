import { isConfigHeader, runnableLines } from './inline-lines';
import type { ubuntu } from './ubuntu';

export function setupInline(template: HTMLTemplateElement) {
  const available = new Set<string>(JSON.parse(template.dataset.commands!));
  const guide = template.dataset.guide!;
  const examples = JSON.parse(template.dataset.examples!);
  let session: Promise<ReturnType<typeof ubuntu>> | undefined;
  const history: string[] = [];
  const panels = new Map<HTMLElement, HTMLElement>();
  let editing: HTMLElement | undefined;

  function reset() {
    if (!confirm('Bu sayfadaki tüm kod bloklarının sanal dosyaları ve komut geçmişi sıfırlansın mı?')) return;
    for (const panel of panels.values()) panel.remove();
    panels.clear();
    session = editing = undefined;
    history.length = 0;
  }

  function attach(frame: HTMLElement, opener: HTMLButtonElement) {
    const panel = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const find = <T extends HTMLElement = HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
    const log = find('[role="log"]');
    const screen = find('.screen');
    const form = find<HTMLFormElement>('form');
    const input = find<HTMLInputElement | HTMLTextAreaElement>('form :is(input, textarea)');
    const prefix = find('.prefix');
    const edit = find('.edit');
    const area = find<HTMLTextAreaElement>('.edit textarea');
    let machine: ReturnType<typeof ubuntu> | undefined;
    let path = '', editorCommand = '';
    let cursor = history.length;
    let draft = '';

    function resizePrompt() {
      if (input instanceof HTMLTextAreaElement) input.rows = Math.min(8,input.value.split('\n').length);
    }

    function focus() {
      const field = path ? area : input;
      screen.scrollTop = screen.scrollHeight;
      field.focus({ preventScroll: true });
      field.scrollIntoView({ block: 'nearest' });
    }

    function print(text: string, style = '') {
      const result = document.createElement('div');
      result.className = 'result ' + style;
      if (text.includes('\n') && /\S[ \t]{2,}\S/.test(text)) result.classList.add('columns');
      result.textContent = text;
      log.append(result);
      if (result.scrollWidth > result.clientWidth) result.tabIndex = 0;
    }

    async function submit(event: SubmitEvent) {
      event.preventDefault();
      await ready;
      if (!machine || !panel.isConnected || panel.hidden) return;
      if (editing && editing !== panel) return showEditor();
      const commandText = input.value.trim();
      if (!commandText || path) return;
      const command = machine.expand(commandText);
      history.push(command);
      if (history.length > 100) history.shift();
      cursor = history.length;
      input.value = draft = '';
      resizePrompt();
      while (log.childElementCount >= 100) log.firstElementChild!.remove();
      const line = document.createElement('div');
      line.className = 'command';
      line.append(prefix.cloneNode(true), command);
      log.append(line);
      const result = machine.run(command);
      if (result.clear) log.replaceChildren();
      else if (result.edit) {
        path = result.edit;
        editorCommand = command;
        editing = panel;
        area.value = machine.files.get(path) ?? '';
        find('.filename').textContent = 'nano  ' + path;
        edit.hidden = false;
        screen.hidden = true;
      } else if (result.text) print(result.text, result.error ? 'error' : '');
      else print('✓ Çıkış kodu 0 · Çıktı yok', 'quiet');
      for (const p of panels.values()) p.querySelector('form .prefix')!.textContent = machine.prompt();
      focus();
    }

    function closeEditor(save: boolean) {
      if (!machine || !path) return;
      if (save) {
        const error = machine.save(path, area.value, editorCommand);
        if (error) { find('.filename').textContent = error.text; return; }
        print(path + ' kaydedildi.', 'quiet');
      } else if (area.value !== machine.files.get(path) && !confirm('Kaydedilmeyen düzenlemeler silinsin mi?')) return;
      editing = undefined;
      path = '';
      edit.hidden = true;
      screen.hidden = false;
      focus();
    }
    function hide() {
      panel.hidden = true;
      opener.focus({ preventScroll: true });
    }
    find('.close').addEventListener('click', hide);
    find('.reset').addEventListener('click', reset);
    find('.save').addEventListener('click', () => closeEditor(true));
    find('.cancel').addEventListener('click', () => closeEditor(false));
    panel.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') hide();
      if (path && (event.ctrlKey || event.metaKey) && event.key === 's') {
        event.preventDefault();
        closeEditor(true);
      }
    });
    form.addEventListener('submit', submit);
    input.addEventListener('input', resizePrompt);
    form.addEventListener('paste', event => {
      const text = event.clipboardData?.getData('text/plain').trim();
      if (!text || input.value || !text.includes('\n')) return;
      if (!isConfigHeader(text.split(/\r?\n/,1)[0]) && !/(?:&&|\\)[ \t]*\r?\n/.test(text)) return;
      // Preserve a single documented continuation. Never submit pasted text or run a batch.
      const { lines, actions } = runnableLines(text.split('\n'),available);
      if (lines.length !== 1 || actions.length !== 1 || actions[0].text.length > input.maxLength) return;
      event.preventDefault();
      input.value = actions[0].text;
      resizePrompt();
    });
    input.addEventListener('focus', () => { cursor = history.length; });
    form.addEventListener('keydown', event => {
      if (event.target !== input || event.isComposing) return;
      if (input instanceof HTMLTextAreaElement) {
        const lines = input.value.split('\n');
        if (event.key === 'Enter') {
          if (isConfigHeader(lines[0]) && lines.at(-1) !== 'EOF') return;
          event.preventDefault();
          form.requestSubmit();
          return;
        }
        if (lines.length > 1 && !event.ctrlKey && !event.metaKey) return;
      }
      if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      if (cursor === history.length) draft = input.value;
      cursor = Math.min(history.length, Math.max(0, cursor + (event.key === 'ArrowUp' ? -1 : 1)));
      input.value = history[cursor] ?? draft;
      resizePrompt();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    // Focus during the tap so touch keyboards can open while the simulator loads.
    frame.after(panel);
    panels.set(frame, panel);
    session ??= import('./ubuntu').then(({ ubuntu }) => ubuntu(guide, examples, available, template.dataset.auditScript));
    const loading = session;
    const ready = loading.then(value => {
      machine = value;
      prefix.textContent = value.prompt();
    }).catch(() => {
      if (session === loading) session = undefined;
      print('Terminal yüklenemedi. Yeniden dene.', 'error');
      form.hidden = true;
    });
    return { panel, focus, form };
  }

  function showEditor() {
    editing!.hidden = false;
    editing!.scrollIntoView({ block: 'nearest' });
    editing!.querySelector<HTMLTextAreaElement>('.edit textarea')!.focus({ preventScroll: true });
  }

  const frames = document.querySelectorAll<HTMLElement>('.sl-markdown-content .expressive-code figure.is-terminal');
  for (const frame of frames) {
    const code = frame.querySelector<HTMLElement>('pre[data-language="bash"], pre[data-language="sh"], pre[data-language="shell"]');
    const header = frame.querySelector<HTMLElement>('.header');
    if (!code || !header) continue;
    const rows = [...code.querySelectorAll<HTMLElement>('.ec-line')];
    const { actions } = runnableLines(rows.map(row => row.querySelector('.code')!.textContent!), available);
    if (!actions.length) continue;

    frame.classList.add('runnable');
    const title = header.querySelector('.title');
    if (title && !title.textContent?.trim()) title.textContent = 'Simülasyon';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'run-block';
    button.dataset.pagefindIgnore = '';
    button.textContent = 'Dene';
    button.title = 'Komutu kendin yaz';
    let terminal: ReturnType<typeof attach> | undefined;
    button.addEventListener('click', () => {
      if (editing) return showEditor();
      if (!terminal?.panel.isConnected || terminal.form.hidden) {
        terminal?.panel.remove();
        terminal = attach(frame, button);
      }
      terminal.panel.hidden = false;
      terminal.focus();
    });
    header.append(button);
  }

  const jump = document.querySelector<HTMLButtonElement>('#jump-command');
  const first = document.querySelector<HTMLButtonElement>('.runnable .run-block');
  if (jump && first) {
    jump.hidden = false;
    jump.addEventListener('click', () => {
      for (let el = first.closest('details'); el; el = el.parentElement?.closest('details') ?? null) el.open = true;
      first.scrollIntoView({ block: 'center' });
      first.focus({ preventScroll: true });
    });
  }
}
