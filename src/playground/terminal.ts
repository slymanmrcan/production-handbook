import type { CatalogItem, Scenario } from './scenarios';

const lessons = import.meta.glob<Scenario>('./scenarios/*.json', { import: 'default' });

type Step = Scenario['steps'][number];
type Progress = { index: number; answers: number[]; choice?: number };

function readProgress({ counts }: CatalogItem, raw: string | null): Progress {
  if (raw) {
    try {
      const { index, answers, choice } = JSON.parse(raw);
      // An extra answer means the learner solved the step but hasn't advanced yet.
      if (Number.isInteger(index) && index >= 0 && index <= counts.length &&
          Array.isArray(answers) && (answers.length === index || answers.length === index + 1) &&
          answers.every((n, i) => Number.isInteger(n) && n >= 0 && n < counts[i])) {
        const validChoice = index === counts.length && Number.isInteger(choice) && choice >= 0 && choice < 3;
        return { index, answers, choice: validChoice ? choice : undefined };
      }
    } catch {
      // An invalid or incomplete record must not prevent opening the playground.
    }
  }
  return { index: 0, answers: [] };
}

// Only combine short options that take no argument and can be reordered for this tool.
const unorderedFlags = new Map([
  ['df', 'hiT'], ['du', 'xsh'], ['ls', 'ladAt1'], ['ss', 'Hlntup'],
  ['grep', 'EinFowHc'], ['curl', 'fsSIG'], ['uname', 'rm'], ['id', 'unG'],
  ['sort', 'nr'], ['gzip', 'dc'], ['mtr', 'rwn'], ['sar', 'dp'], ['jq', 'cr'],
]);

function commandKey(value: string) {
  // Preserve quoted whitespace and pipes. Keep expansions, escapes and nested quotes literal.
  const words = value.match(/(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s|'"\\])+|[|'"\\]/g) ?? [];
  for (let i = 0; i < words.length; i++) {
    const literal = words[i].match(/^(--[\w-]+=)?(['"])([^'"$!\\`]+)\2$/);
    if (literal) {
      const [, option = '', , text] = literal;
      words[i] = option + (/^[\w./:%+-]+$/.test(text) ? text : `'${text}'`);
    }
  }
  const start = words[0] === 'sudo' ? 1 : 0;
  const allowed = unorderedFlags.get(words[start]);
  if (allowed) {
    const flags: string[] = [];
    let end = start + 1;
    for (; end < words.length; end++) {
      const word = words[end];
      if (!/^-[a-zA-Z1]+$/.test(word) || ![...word.slice(1)].every((flag) => allowed.includes(flag))) break;
      flags.push(...word.slice(1));
    }
    if (flags.length) words.splice(start + 1, end - start - 1, '-' + flags.sort().join(''));
  }
  return words.join(' ');
}

function matchAnswer(step: Step, value: string) {
  if (step.type === 'answer') {
    const normalized = value.trim().replace(/\s+/g, ' ').toLowerCase();
    return step.acceptedCommands.find((answer) => answer.toLowerCase() === normalized);
  }
  // Return a known command so outputByCommand and saved v1 answer indices stay valid.
  if (step.acceptedCommands.includes(value)) return value;
  const key = commandKey(value);
  return step.acceptedCommands.find((command) => commandKey(command) === key);
}

export function setupPlayground(dialog: HTMLDialogElement) {
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const open = document.querySelector<HTMLButtonElement>('.practice[aria-controls="playground"]')!;
  const launcher = open.parentElement!;
  const resume = launcher.querySelector<HTMLButtonElement>('#resume');
  const expand = find('#expand');
  const lesson = find('.lesson');
  const actions = find('.actions');
  const catalog = find('#catalog');
  const results = find('#scenarios');
  const search = find<HTMLInputElement>('#search');
  const category = find<HTMLSelectElement>('#category-filter');
  const level = find<HTMLSelectElement>('#level-filter');
  const related = dialog.querySelector<HTMLInputElement>('#related');
  const scenarios: CatalogItem[] = JSON.parse(dialog.dataset.catalog!);
  const guideIds: string[] = JSON.parse(dialog.dataset.related!);
  const guideItems = scenarios.filter((item) => guideIds.includes(item.id));
  const loadStatus = find('#load-status');
  const segments = find('#segments');
  const summary = find('#summary');
  const screen = find('#screen');
  const transcript = find('#transcript');
  const prompt = find('#prompt');
  const prefix = find('.prefix');
  const input = find<HTMLInputElement>('#prompt input');
  const hint = find<HTMLButtonElement>('#hint');
  const answer = find<HTMLButtonElement>('#answer');
  const insert = find<HTMLButtonElement>('#insert-command');
  const feedback = find('#feedback');
  const next = find<HTMLButtonElement>('#next');

  let scenario: Scenario;
  let progress: Progress;
  let step: Step;
  const history: string[] = [];
  let cursor = 0;
  let draft = '';

  const namespace = 'production-handbook:playground:v1:';
  const home = open.classList.contains('home');
  let sequence = home ? scenarios : guideItems;
  const warning = find('#storage-warning');
  const session = new Map<string, string>();
  function read(key: string) {
    try {
      if (warning.hidden) {
        const value = localStorage.getItem(namespace + key);
        // Retain other lessons if a later write hits the storage quota.
        if (value === null) session.delete(key);
        else session.set(key, value);
        return value;
      }
    } catch {
      warning.hidden = false;
    }
    return session.get(key) ?? null;
  }

  function write(key: string, value: string | null) {
    if (value === null) session.delete(key);
    else session.set(key, value);
    if (!warning.hidden) return;
    try {
      if (value === null) localStorage.removeItem(namespace + key);
      else localStorage.setItem(namespace + key, value);
    } catch {
      warning.hidden = false;
    }
  }

  function save() {
    write('last', scenario.id);
    write('last-guide', home ? null : location.pathname);
    write('scenario:' + scenario.id, progress.answers.length ? JSON.stringify(progress) : null);
    updateLearning();
  }

  function updateLearning() {
    if (!resume) return;
    const completed = launcher.querySelector<HTMLDetailsElement>('#completed')!;
    const rows = completed.querySelector('ul')!;
    const template = completed.querySelector('template')!;
    rows.replaceChildren();
    const results = scenarios.map((item) => {
      const solved = readProgress(item, read('scenario:' + item.id)).answers.length;
      const total = item.counts.length;
      if (solved === total) {
        const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
        row.dataset.completed = item.id;
        row.append(item.title);
        rows.append(row);
      }
      return { item, solved, total };
    });
    const solved = results.reduce((sum, row) => sum + row.solved, 0);
    const total = results.reduce((sum, row) => sum + row.total, 0);
    const pending = results.filter((row) => row.solved < row.total);
    const bar = launcher.querySelector<HTMLProgressElement>('#overall')!;
    bar.max = total;
    bar.value = solved;
    completed.hidden = results.length === pending.length;
    const percent = 100 * solved / total;
    launcher.querySelector('#percent')!.textContent = `%${percent.toLocaleString('tr', { maximumFractionDigits: 1 })}`;
    launcher.querySelector('#totals')!.textContent =
      `${results.length - pending.length} / ${results.length} senaryo tamamlandı · ${solved} / ${total} adım`;

    const last = read('last');
    const recent = pending.find(({ item }) => item.id === last);
    const target = recent?.solved ? recent : pending.find((row) => row.solved > 0) ?? recent ?? pending[0];
    resume.parentElement!.hidden = !solved || !target;
    if (target) {
      resume.value = target.item.id;
      launcher.querySelector('#resume-title')!.textContent = target.item.title;
    }
  }

  // Keep table columns aligned and indicate overflow even with hidden system scrollbars.
  function updateTables() {
    if (!screen.clientWidth) return;
    for (const table of transcript.querySelectorAll<HTMLElement>('pre.table')) {
      const overflow = table.scrollWidth > table.clientWidth;
      table.classList.toggle('scrollable', overflow);
      table.tabIndex = overflow ? 0 : -1;
    }
  }
  new ResizeObserver(updateTables).observe(screen);

  function focusInput() {
    input.focus({ preventScroll: true });
    screen.scrollTop = screen.scrollHeight;
    input.scrollIntoView({ block: 'nearest' });
  }

  function message(kind = '', text = '') {
    feedback.dataset.kind = kind;
    feedback.textContent = text;
    insert.hidden = kind !== 'answer' || step.type === 'answer';
    hint.setAttribute('aria-expanded', String(kind === 'hint'));
    answer.setAttribute('aria-expanded', String(kind === 'answer'));
  }

  function setPrefix(task: Step) {
    const interpretation = task.type === 'answer';
    prefix.textContent = interpretation ? 'Yanıt' : `ops@web-01:${scenario.directory ?? '~'}`;
    prefix.classList.toggle('interpretation', interpretation);
  }

  function appendEntry(task: Step, value: string, correct?: string) {
    const log = transcript.lastElementChild!;
    const line = document.createElement('div');
    line.className = correct ? 'accepted' : 'rejected';
    line.append(prefix.cloneNode(true), value);
    log.append(line);
    if (task.type !== 'answer') {
      history.push(value);
      cursor = history.length;
      if (!correct) return;
      const output = document.createElement('pre');
      output.textContent = task.outputByCommand?.[correct] ?? task.expectedOutput;
      if (task.table) output.className = 'table';
      log.append(output);
    }
  }

  function showSuccess() {
    prompt.hidden = true;
    hint.disabled = answer.disabled = true;
    next.disabled = false;
    message('success', `Doğru! ${step.explanation}`);
    updateTables();
    screen.scrollTop = screen.scrollHeight;
  }

  function showStep() {
    const { index } = progress;
    const finished = index === scenario.steps.length;
    const stage = finished && scenario.quiz ? '#test-stage' : index === 0 ? '#try-stage' : '#solve-stage';
    dialog.querySelector('.stages [aria-current]')?.removeAttribute('aria-current');
    find(stage).setAttribute('aria-current', 'step');
    find('#test-stage').hidden = !scenario.quiz;
    find('#counter').textContent = `Adım ${Math.min(index + 1, scenario.steps.length)} / ${scenario.steps.length}`;
    Array.from(segments.children).forEach((bar, position) => {
      bar.classList.toggle('active', position <= index);
    });
    if (finished) return finish();
    step = scenario.steps[index];
    const interpretation = step.type === 'answer';
    find('#question').textContent = step.question;
    setPrefix(step);
    input.placeholder = interpretation ? 'Yanıtını yaz…' : 'Komutunu yaz…';
    input.setAttribute('aria-label', interpretation ? 'Yanıt' : 'Komut');
    cursor = history.length;
    input.value = '';
    prompt.hidden = false;
    hint.disabled = answer.disabled = false;
    next.disabled = true;
    find('#next span').textContent = index === scenario.steps.length - 1 ? 'Özeti gör' : 'Sonraki adım';
    message();
    transcript.append(document.createElement('div'));
    const solved = step.acceptedCommands[progress.answers[index]];
    if (solved) {
      appendEntry(step, solved, solved);
      showSuccess();
    }
    lesson.scrollTop = 0;
    screen.scrollTop = screen.scrollHeight;
  }

  function start(item: CatalogItem, reset = false) {
    progress = readProgress(item, reset ? null : read('scenario:' + scenario.id));
    save();
    history.length = 0;
    transcript.replaceChildren();
    find('#category').textContent = scenario.category;
    find('#difficulty').textContent = scenario.difficulty;
    find('#scenario-title').textContent = scenario.title;
    find('#description').textContent = scenario.description;
    const guide = [scenario.relatedGuide].flat()[0];
    find<HTMLAnchorElement>('#guide').href = `${import.meta.env.BASE_URL}${guide}/`;
    segments.replaceChildren(...scenario.steps.map(() => document.createElement('span')));
    summary.hidden = true;
    find('#exercise').hidden = false;
    // Rebuild the simulated session from known JSON entries, never from raw input.
    for (let i = 0; i < progress.index; i++) {
      const task = scenario.steps[i];
      const accepted = task.acceptedCommands[progress.answers[i]];
      transcript.append(document.createElement('div'));
      setPrefix(task);
      appendEntry(task, accepted, accepted);
    }
    showStep();
    updateTables();
  }

  function showQuiz() {
    const { quiz } = scenario;
    find('#quiz').hidden = !quiz;
    if (!quiz) return;
    find('#quiz-question').textContent = quiz.question;
    const result = find('#quiz-feedback');
    const buttons = quiz.choices.map((text, i) => {
      const button = document.createElement('button');
      button.textContent = text;
      button.addEventListener('click', () => {
        progress.choice = i;
        save();
        showResult();
      });
      return button;
    });
    const showResult = () => {
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(progress.choice === i)));
      const correct = progress.choice === quiz.correct;
      result.dataset.kind = correct ? 'success' : 'error';
      result.textContent = progress.choice === undefined ? '' :
        correct ? `Doğru! ${quiz.explanation}` : 'Bu seçenek doğru değil. Tekrar dene.';
    };
    find('#choices').replaceChildren(...buttons);
    showResult();
  }

  function finish() {
    find('#exercise').hidden = true;
    summary.hidden = false;
    const list = find('#summary ul');
    list.replaceChildren();
    for (const task of scenario.steps) {
      if (task.type === 'answer') continue;
      const item = document.createElement('li');
      item.textContent = task.verification;
      list.append(item);
    }
    showQuiz();
    find('#verification').textContent = scenario.verification;
    next.disabled = false;
    find('#next span').textContent = following() ? 'Sonraki senaryo' : 'Bitir';
    lesson.scrollTop = 0;
    find('#summary h4').focus();
  }

  prompt.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value || prompt.hidden) return;
    const correct = matchAnswer(step, value);
    appendEntry(step, value, correct);
    input.value = '';

    if (!correct) {
      const reason = step.type === 'answer' ? 'Çıktıya tekrar bak.' : 'Bu adımda farklı bir komut bekleniyor.';
      message('error', `${reason} ${step.hint}`);
      feedback.scrollIntoView({ block: 'nearest' });
      focusInput();
      return;
    }
    progress.answers[progress.index] = step.acceptedCommands.indexOf(correct);
    save();
    showSuccess();
    feedback.scrollIntoView({ block: 'nearest' });
    next.focus();
  });

  input.addEventListener('keydown', (event) => {
    if (step.type === 'answer' || event.isComposing || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    if (cursor === history.length) draft = input.value;
    cursor = Math.min(history.length, Math.max(0, cursor + (event.key === 'ArrowUp' ? -1 : 1)));
    input.value = history[cursor] ?? draft;
    input.setSelectionRange(input.value.length, input.value.length);
  });

  screen.addEventListener('click', (event) => {
    if (!prompt.hidden && (event.target === screen || event.target === prompt)) focusInput();
  });
  hint.addEventListener('click', () => {
    if (feedback.dataset.kind === 'hint') message();
    else message('hint', step.hint);
    feedback.scrollIntoView({ block: 'nearest' });
  });
  answer.addEventListener('click', () => {
    if (feedback.dataset.kind === 'answer') message();
    else message('answer', step.acceptedCommands[0]);
    (insert.hidden ? feedback : insert).scrollIntoView({ block: 'nearest' });
  });
  insert.addEventListener('click', () => {
    input.value = step.acceptedCommands[0];
    message();
    focusInput();
  });
  find('#retry').addEventListener('click', () => {
    progress.answers.length = progress.index;
    save();
    transcript.lastElementChild?.remove();
    showStep();
    focusInput();
  });
  next.addEventListener('click', () => {
    if (!summary.hidden) {
      const item = following();
      if (item) load(item);
      else dialog.close();
      return;
    }
    progress.index++;
    save();
    showStep();
    if (summary.hidden && !prompt.hidden) focusInput();
  });

  function following() {
    return sequence[sequence.findIndex(({ id }) => id === scenario.id) + 1];
  }

  function showLesson() {
    catalog.hidden = true;
    lesson.hidden = actions.hidden = false;
    updateTables();
    screen.scrollTop = screen.scrollHeight;
    if (!summary.hidden) find('#summary h4').focus();
    else if (prompt.hidden) next.focus();
    else if (matchMedia('(pointer: fine)').matches) focusInput();
    else find('#playground-title').focus();
  }

  let request = 0;
  async function load(item: CatalogItem, order = sequence) {
    const current = ++request;
    catalog.hidden = lesson.hidden = actions.hidden = true;
    loadStatus.textContent = 'Senaryo yükleniyor…';
    loadStatus.hidden = false;
    let data: Scenario;
    try {
      data = await lessons[item.path]();
    } catch {
      if (request !== current) return;
      browse();
      loadStatus.textContent = 'Senaryo yüklenemedi. Bağlantını kontrol edip tekrar seç veya sayfayı yenile.';
      loadStatus.hidden = false;
      return;
    }
    if (request !== current) return;
    loadStatus.hidden = true;
    sequence = order;
    scenario = data;
    start(item);
    showLesson();
  }

  function normalize(value: string) {
    return value.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD').replace(/\p{M}/gu, '');
  }
  function filter() {
    const terms = normalize(search.value.trim()).split(/\s+/);
    const matches = (related?.checked ? guideItems : scenarios).filter((item) =>
      (!category.value || item.group === category.value) &&
      (!level.value || item.difficulty === level.value) &&
      terms.every((term) => normalize(`${item.title} ${item.category} ${item.id}`).includes(term))
    );
    find('#matches').textContent = matches.length ? `${matches.length} senaryo` : 'Eşleşme bulunamadı';
    results.replaceChildren(...matches.map((item) => {
      const button = document.createElement('button');
      button.value = item.id;
      if (item.id === scenario?.id) button.setAttribute('aria-current', 'true');
      const title = document.createElement('strong');
      title.textContent = item.title;
      const meta = document.createElement('small');
      const solved = readProgress(item, read('scenario:' + item.id)).answers.length;
      const total = item.counts.length;
      const status = solved === total ? '✓ Tamamlandı' : solved ? `${solved}/${total} adım` : `${total} adım`;
      meta.textContent = `${item.category} · ${item.difficulty} · ${status}`;
      button.append(title, meta);
      button.addEventListener('click', () => load(item, matches));
      return button;
    }));
  }
  function browse() {
    lesson.hidden = actions.hidden = loadStatus.hidden = true;
    catalog.hidden = false;
    find('#back').hidden = !scenario;
    filter();
    catalog.scrollTop = 0;
    if (matchMedia('(pointer: fine)').matches) search.focus();
    else find('#playground-title').focus();
  }
  find('#browse').addEventListener('click', browse);
  find('#back').addEventListener('click', showLesson);
  catalog.addEventListener('input', filter);
  find('#clear-filters').addEventListener('click', () => {
    search.value = category.value = level.value = '';
    if (related) related.checked = false;
    filter();
    search.focus();
  });
  find('#reset').addEventListener('click', () => {
    if (!confirm(`“${scenario.title}” ilerlemesi sıfırlansın mı? Diğer senaryolar korunacak.`)) return;
    start(sequence.find(({ id }) => id === scenario.id)!, true);
    focusInput();
  });
  expand.addEventListener('click', () => {
    const expanded = dialog.classList.toggle('expanded');
    expand.setAttribute('aria-pressed', String(expanded));
    expand.title = expanded ? 'Daralt' : 'Genişlet';
    expand.setAttribute('aria-label', expand.title);
  });
  find('#close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
      dialog.close();
    }
  });
  let refresh = false;
  dialog.addEventListener('close', () => { request++; });
  function launch(target?: string) {
    dialog.showModal();
    if (!target && guideItems.length > 1) {
      if (related) related.checked = true;
      search.value = category.value = level.value = '';
      if (refresh && scenario) start(sequence.find(({ id }) => id === scenario.id)!);
      refresh = false;
      return browse();
    }
    if (scenario && !refresh && (target ? target === scenario.id : home || guideIds.includes(scenario.id))) {
      return showLesson();
    }
    refresh = false;
    const initial = home ? scenarios : guideItems;
    const id = target ?? (home || read('last-guide') === location.pathname ? read('last') : null);
    load(initial.find((item) => item.id === id) ?? initial[0], initial);
  }
  open.addEventListener('click', () => launch());
  resume?.addEventListener('click', () => launch(resume.value));
  window.addEventListener('storage', (event) => {
    if (event.key && !event.key.startsWith(namespace)) return;
    refresh = true;
    updateLearning();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      refresh = true;
      updateLearning();
    }
  });
  updateLearning();
  launcher.hidden = false;
}
