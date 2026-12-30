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

  function attach(frame: HTMLElement, machine: ReturnType<typeof ubuntu>, opener: HTMLButtonElement) {
    const panel = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const find = <T extends HTMLElement = HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
    const log = find('[role="log"]');
    const screen = find('.screen');
    const input = find<HTMLInputElement>('input');
    const prefix = find('.prefix');
    const edit = find('.edit');
    const area = find<HTMLTextAreaElement>('textarea');
    let path = '';
    let cursor = history.length;
    let draft = '';

    function focus() {
      const field = path ? area : input;
      screen.scrollTop = screen.scrollHeight;
      if (matchMedia('(pointer: fine)').matches) field.focus({ preventScroll: true });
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

    function run(command: string) {
      if (!command || path) return;
      command = machine.expand(command);
      history.push(command);
      if (history.length > 100) history.shift();
      cursor = history.length;
      input.value = draft = '';
      while (log.childElementCount >= 100) log.firstElementChild!.remove();
      const line = document.createElement('div');
      line.className = 'command';
      line.append(prefix.cloneNode(true), command);
      log.append(line);
      const result = machine.run(command);
      if (result.clear) log.replaceChildren();
      else if (result.edit) {
        path = result.edit;
        editing = panel;
        area.value = machine.files.get(path) ?? '';
        find('.filename').textContent = 'nano  ' + path;
        edit.hidden = false;
        screen.hidden = true;
      } else if (result.text) print(result.text, result.error ? 'error' : '');
      else print('✓ Çıkış kodu 0 · Çıktı yok', 'quiet');
      for (const p of panels.values()) p.querySelector('form .prefix')!.textContent = 'ops@' + machine.host() + ':~$';
      return !result.error && !result.edit;
    }

    function closeEditor(save: boolean) {
      if (save) {
        machine.files.set(path, area.value);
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
    find('form').addEventListener('submit', event => {
      event.preventDefault();
      if (editing && editing !== panel) return showEditor();
      run(input.value.trim());
      focus();
    });
    input.addEventListener('focus', () => { cursor = history.length; });
    input.addEventListener('keydown', event => {
      if (event.isComposing || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      if (cursor === history.length) draft = input.value;
      cursor = Math.min(history.length, Math.max(0, cursor + (event.key === 'ArrowUp' ? -1 : 1)));
      input.value = history[cursor] ?? draft;
      input.setSelectionRange(input.value.length, input.value.length);
    });
    prefix.textContent = 'ops@' + machine.host() + ':~$';
    frame.after(panel);
    panels.set(frame, panel);
    return { panel, run, focus };
  }

  function showEditor() {
    editing!.hidden = false;
    editing!.scrollIntoView({ block: 'nearest' });
    editing!.querySelector('textarea')!.focus({ preventScroll: true });
  }

  const frames = document.querySelectorAll<HTMLElement>('.sl-markdown-content .expressive-code figure.is-terminal');
  for (const frame of frames) {
    const code = frame.querySelector<HTMLElement>('pre[data-language="bash"], pre[data-language="sh"], pre[data-language="shell"]');
    const header = frame.querySelector<HTMLElement>('.header');
    if (!code || !header) continue;
    const source = [...code.querySelectorAll<HTMLElement>('.ec-line')].map(row => ({
      row, text: row.querySelector('.code')!.textContent!.trim().replace(/\s+#.*$/, ''),
    })).filter(({ text }) => text && !text.startsWith('#'));
    const lines: typeof source = [];
    for (const line of source) {
      const previous = lines.at(-1);
      if (previous?.text.endsWith('&&')) previous.text += ' ' + line.text;
      else lines.push(line);
    }
    // Stop at control flow or a heredoc. Never offer a partial command from a script.
    if (code.textContent?.trimStart().startsWith('#!')) continue;
    const stop = lines.findIndex(({ text }) =>
      /^(if |for |while |case |function |\w+\(\))|<<|(?:\\|&&|\|)$/.test(text));
    const actions = (stop < 0 ? lines : lines.slice(0, stop)).filter(({ text }) => available.has(text));
    if (!actions.length) continue;

    let terminal: ReturnType<typeof attach> | undefined;
    async function open(commands: string[], button: HTMLButtonElement) {
      if (editing) return showEditor();
      session ??= import('./ubuntu').then(({ ubuntu }) => ubuntu(guide, examples, available));
      let machine;
      try {
        machine = await session;
      } catch {
        session = undefined;
        button.title = 'Terminal yüklenemedi. Yeniden dene.';
        return;
      }
      if (editing) return showEditor();
      if (!terminal?.panel.isConnected) terminal = attach(frame, machine, button);
      terminal.panel.hidden = false;
      for (const command of commands) if (!terminal.run(command)) break;
      terminal.focus();
    }

    function control(commands: string[], label: string, iconOnly = false) {
      const button = document.createElement('button');
      button.className = iconOnly ? 'run-line' : 'run-block';
      button.type = 'button';
      button.dataset.pagefindIgnore = '';
      button.title = label;
      button.setAttribute('aria-label', label);
      if (!iconOnly) button.textContent = label;
      button.addEventListener('click', () => open(commands, button));
      return button;
    }

    const complete = actions.length === lines.length;
    frame.classList.add('runnable');
    const title = header.querySelector('.title');
    if (title && !title.textContent?.trim()) title.textContent = 'Simülasyon';
    const batch = complete && !actions.some(({ text }) => /^(sudo )?nano /.test(text) && actions.length > 1);
    const play = control(batch ? actions.map(a => a.text) : [actions[0].text],
      actions.length === 1 ? 'Çalıştır' : batch ? 'Tümünü çalıştır' : 'İlkini çalıştır');
    if (!complete) play.title = 'Çalıştır · ' + actions[0].text;
    header.append(play);
    if (lines.length > 1) {
      code.classList.add('line-controls');
      for (const { row, text } of actions) row.prepend(control([text], 'Çalıştır · ' + text, true));
    }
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
