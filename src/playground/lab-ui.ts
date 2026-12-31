import { createLab, prepareLab } from './lab';
import { launchExam, incidentExam } from './labs/exams';
import { updateTables } from './terminal';

export function setupLab(panel: HTMLElement) {
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  let guide = panel.dataset.guide!;
  const start = () => guide === 'exam-launch' ? prepareLab(launchExam()) :
    guide === 'exam-incident' ? prepareLab(incidentExam()) : createLab(guide);
  const screen = find('#lab-screen');
  const prompt = find('#lab-prompt');
  const log = find('#lab-log');
  const prefix = find('#lab-prompt .prefix');
  const input = find<HTMLInputElement>('input');
  const editor = find('#lab-editor');
  const area = find<HTMLTextAreaElement>('textarea');
  const caption = find('#lab-caption');
  const tip = find('#lab-tip');
  const help = find('#lab-help');
  const hint = find('#lab-hint');
  const history: string[] = [];
  let lab = start();
  let cursor = 0;
  let draft = '';
  let path = '';
  let writePending = false;
  let saved = '';

  function focus() {
    if (panel.hidden) return;
    const field = path ? area : input;
    field.focus({ preventScroll: true });
    if (!path) screen.scrollTop = screen.scrollHeight;
    field.scrollIntoView({ block: 'nearest' });
  }

  new ResizeObserver(() => {
    updateTables(screen);
    if (document.activeElement === input) screen.scrollTop = screen.scrollHeight;
  }).observe(screen);

  function print(text: string, kind = '') {
    const output = document.createElement('pre');
    output.textContent = text;
    output.className = kind;
    log.append(output);
    if (kind === 'table') updateTables(screen);
  }

  function insertCommand(command: string) {
    input.value = command;
    cursor = history.length;
    showHint();
    focus();
    const placeholder = command.indexOf('NUMARA');
    input.setSelectionRange(placeholder < 0 ? command.length : placeholder, command.length);
  }

  function commandButton(command: string) {
    const button = document.createElement('button');
    button.textContent = command;
    button.title = 'Komut satırına aktar';
    button.addEventListener('click', () => insertCommand(command));
    return button;
  }

  function showHint(button?: HTMLElement) {
    const active = button?.getAttribute('aria-expanded') === 'false' ? button : null;
    tip.setAttribute('aria-expanded', String(active === tip));
    help.setAttribute('aria-expanded', String(active === help));
    hint.hidden = !active;
    hint.replaceChildren();
    hint.classList.toggle('commands', active === help);
    if (active === tip) {
      const text = path && lab.fileHint ? lab.fileHint :
        lab.goals().find(task => !task.done)?.hint ?? 'Tüm hedefleri tamamladın.';
      if (path) hint.textContent = text;
      else hint.append(...lab.hintParts(text).map(part =>
        lab.commands.includes(part) ? commandButton(part) : part));
    } else if (active === help) {
      if (path) hint.textContent = 'Ctrl+O → Enter   Kaydet\nCtrl+X           Çık\nCtrl+S / ⌘S      Kaydet ve çık';
      else hint.append('Komut satırına aktarmak için bir örnek seç.', ...lab.commands.map(commandButton));
    }
    const interactive = !!hint.querySelector('button');
    hint.setAttribute('role', interactive ? 'group' : 'status');
    hint.scrollTop = 0;
    if (active) {
      hint.scrollIntoView({ block: 'nearest' });
      if (interactive || active === help) hint.focus({ preventScroll: true });
    }
  }

  function updateGoals() {
    const goals = lab.goals();
    const count = goals.filter(task => task.done).length;
    const label = find('#lab-count');
    const finished = count === goals.length;
    if (finished && !label.classList.contains('done')) {
      print('✓ Tüm hedefleri tamamladın. Denemeye devam edebilirsin.', 'info');
    }
    label.textContent = finished ? 'Tamamlandı' : `${count}/${goals.length} hedef`;
    label.classList.toggle('done', finished);
    const current = goals.find(task => !task.done);
    find('#lab-goals').replaceChildren(...goals.map(task => {
      const item = document.createElement('li');
      item.textContent = task.label;
      item.classList.toggle('done', task.done);
      if (task === current) item.setAttribute('aria-current', 'step');
      item.setAttribute('aria-label', `${task.label}, ${task.done ? 'tamamlandı' : 'bekliyor'}`);
      return item;
    }));
  }

  function updatePosition() {
    if (writePending) return;
    const line = area.value.slice(0, area.selectionStart).split('\n').length;
    const dirty = area.value !== lab.files.get(path);
    if (dirty) saved = '';
    find('#lab-position').textContent = `Satır ${line}${dirty ? ' •' : ''}${saved}`;
  }

  function displayFile(file = '') {
    path = file;
    writePending = false;
    saved = '';
    screen.hidden = find('#lab-keys').hidden = !!path;
    editor.hidden = !path;
    help.textContent = path ? 'Kısayollar' : 'Komutlar';
    caption.textContent = path ? 'nano  ' + path : 'Ubuntu 22.04 LTS';
    area.value = lab.files.get(path) ?? '';
    area.setSelectionRange(0, 0);
    area.scrollTop = area.scrollLeft = 0;
    updatePosition();
    updateGoals();
    focus();
  }

  function save(close: boolean) {
    writePending = false;
    lab.files.set(path, area.value);
    showHint();
    if (close) {
      print(path + ' kaydedildi.', 'info');
      displayFile();
    } else {
      saved = ' • Kaydedildi';
      updatePosition();
      updateGoals();
    }
  }

  function cancel() {
    if (area.value !== lab.files.get(path) && !confirm('Kaydedilmeyen düzenlemeler silinsin mi?')) return;
    showHint();
    displayFile();
  }

  function reset() {
    find('#lab-title').textContent = lab.title;
    find('#lab-intro').textContent = lab.intro;
    find('#lab-reset').textContent = guide === 'exam-incident' ? 'Yeni arıza seç' : 'Baştan başla';
    history.length = cursor = 0;
    input.value = draft = '';
    log.replaceChildren();
    print('Komutları görmek için help yaz. Ekranı clear ile temizleyebilirsin.', 'info');
    showHint();
    displayFile();
  }

  prompt.addEventListener('submit', event => {
    event.preventDefault();
    const command = input.value.trim();
    if (!command || path) return;
    input.value = draft = '';
    showHint();
    while (log.childElementCount >= 300) log.firstElementChild!.remove();
    history.push(command);
    if (history.length > 100) history.shift();
    cursor = history.length;
    const line = document.createElement('div');
    line.className = 'command';
    line.append(prefix.cloneNode(true), command);
    log.append(line);
    const result = lab.run(command);
    if (result.clear) log.replaceChildren();
    if (result.edit) return displayFile(result.edit);
    if (result.text) print(result.text, result.error ? 'error' : result.table ? 'table' : '');
    updateGoals();
    focus();
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Tab' && !event.shiftKey && input.value && input.selectionStart === input.value.length) {
      const matches = lab.commands.filter(command => command.startsWith(input.value));
      // A second Tab must still move keyboard focus out of the prompt.
      if (matches.length === 1 && matches[0] !== input.value) {
        event.preventDefault();
        insertCommand(matches[0]);
      }
      return;
    }
    if (event.ctrlKey && event.key === 'l') {
      event.preventDefault();
      log.replaceChildren();
    }
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    if (cursor === history.length) draft = input.value;
    cursor = Math.min(history.length, Math.max(0, cursor + (event.key === 'ArrowUp' ? -1 : 1)));
    input.value = history[cursor] ?? draft;
    input.setSelectionRange(input.value.length, input.value.length);
  });
  screen.addEventListener('click', () => {
    if (window.getSelection()?.isCollapsed && document.activeElement !== input) focus();
  });
  area.addEventListener('selectionchange', updatePosition);
  area.addEventListener('input', updatePosition);
  area.addEventListener('keydown', event => {
    if (writePending) {
      writePending = false;
      if (event.key === 'Enter') {
        event.preventDefault();
        return save(false);
      }
      updatePosition();
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 's') {
      event.preventDefault();
      return save(true);
    }
    if (event.ctrlKey && event.key === 'o') {
      event.preventDefault();
      writePending = true;
      find('#lab-position').textContent = 'Kaydetmek için Enter';
    } else if (event.ctrlKey && event.key === 'x') {
      event.preventDefault();
      cancel();
    }
  });
  find('#lab-save').addEventListener('click', () => save(true));
  find('#lab-cancel').addEventListener('click', cancel);
  find('#lab-reset').addEventListener('click', () => {
    if (!confirm('Sanal dosyalar ve komut geçmişi sıfırlansın mı?')) return;
    lab = start();
    reset();
  });
  tip.addEventListener('click', () => showHint(tip));
  help.addEventListener('click', () => showHint(help));

  reset();
  return (next: string) => {
    if (next !== guide) {
      guide = next;
      lab = start();
      reset();
    }
    focus();
  };
}
