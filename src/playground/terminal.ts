import {
  checkFields, commandOutput, lessonStatus, matchAnswer, progressTotal, readProgress, solution,
  type ConfigStep, type Progress, type Step, type TerminalStep,
} from './exercise';
import type { CatalogItem, Scenario } from './scenarios';
import { exportProgress, importProgress, maxBackupSize } from './progress-transfer';

const lessons = import.meta.glob<Scenario>('./scenarios/*.json', { import: 'default' });

export function normalizeSearch(value: string) {
  return value.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD').replace(/\p{M}/gu, '');
}

// Keep table columns aligned and indicate overflow even with hidden system scrollbars.
export function updateTables(screen: HTMLElement) {
  if (!screen.clientWidth) return;
  for (const table of screen.querySelectorAll<HTMLElement>('pre.table')) {
    const overflow = table.scrollWidth > table.clientWidth;
    table.classList.toggle('scrollable', overflow);
    table.tabIndex = overflow ? 0 : -1;
  }
}

export function setupPlayground(panel: HTMLElement) {
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const open = document.querySelector<HTMLButtonElement>('.practice[aria-controls]')!;
  const launcher = open.parentElement!;
  const resume = launcher.querySelector<HTMLButtonElement>('#resume');
  const lab = panel.querySelector<HTMLElement>('#lab');
  const labButton = panel.querySelector<HTMLButtonElement>('#start-lab');
  const lesson = find('.lesson');
  const actions = find('.actions');
  const catalog = find('#catalog');
  const results = find('#scenarios');
  const search = find<HTMLInputElement>('#search');
  const category = find<HTMLSelectElement>('#category-filter');
  const level = find<HTMLSelectElement>('#level-filter');
  const statusFilter = find<HTMLSelectElement>('#status-filter');
  const related = panel.querySelector<HTMLInputElement>('#related');
  const interactive = find<HTMLInputElement>('#interactive');
  const scenarios: CatalogItem[] = JSON.parse(panel.dataset.catalog!);
  const guideIds: string[] = JSON.parse(panel.dataset.related!);
  const guideItems = scenarios.filter((item) => guideIds.includes(item.id));
  const loadStatus = find('#load-status');
  const segments = find('#segments');
  const summary = find('#summary');
  const config = find<HTMLFormElement>('#config');
  const fields = find('#config-fields');
  const checkConfig = find<HTMLButtonElement>('#check-config');
  const decision = find('#decision');
  const options = find('#options');
  const terminal = find('.terminal');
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
  let totalSteps: number;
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
    // Revisiting a finished lesson or changing its quiz must not displace an active one.
    if (progress.answers.length < totalSteps) {
      write('last', scenario.id);
      write('last-guide', home ? null : location.pathname);
    }
    write('scenario:' + scenario.id, progress.answers.length ? JSON.stringify(progress) : null);
    updateLearning();
  }

  function savedStatus(item: CatalogItem) {
    return lessonStatus(item, read('scenario:' + item.id));
  }

  function updateLearning() {
    if (!resume) return;
    const rows = scenarios.map(savedStatus);
    const solved = rows.reduce((sum, row) => sum + row.solved, 0);
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    const pending = rows.filter((row) => row.status !== 'completed');
    const bar = launcher.querySelector<HTMLProgressElement>('#overall')!;
    bar.max = total;
    bar.value = solved;
    launcher.querySelector<HTMLButtonElement>('.shortcuts [value="completed"]')!.hidden = rows.length === pending.length;
    launcher.querySelector<HTMLButtonElement>('.shortcuts [value="started"]')!.hidden = !pending.some((row) => row.solved > 0);
    const percent = 100 * solved / total;
    launcher.querySelector('#percent')!.textContent = `%${percent.toLocaleString('tr', { maximumFractionDigits: 1 })}`;
    launcher.querySelector('#totals')!.textContent =
      `${rows.length - pending.length} / ${rows.length} senaryo tamamlandı · ${solved} / ${total} adım`;

    const last = read('last');
    const recent = pending.find(({ item }) => item.id === last);
    const target = recent?.solved ? recent : pending.find((row) => row.solved > 0) ?? recent ?? pending[0];
    resume.parentElement!.hidden = !solved || !target;
    if (target) {
      resume.value = target.item.id;
      launcher.querySelector('#resume-title')!.textContent = target.item.title;
    }
  }

  new ResizeObserver(() => updateTables(screen)).observe(screen);

  function focusInput() {
    if (!next.disabled) return next.focus();
    if (!config.hidden) return find('#config-fields input').focus();
    if (!decision.hidden) return find('#options button').focus();
    input.focus({ preventScroll: true });
    screen.scrollTop = screen.scrollHeight;
    input.scrollIntoView({ block: 'nearest' });
  }

  function message(kind = '', text = '') {
    feedback.dataset.kind = kind;
    feedback.textContent = text;
    insert.hidden = kind !== 'answer' || !('acceptedCommands' in step) || step.type === 'answer';
    hint.setAttribute('aria-expanded', String(kind === 'hint'));
    answer.setAttribute('aria-expanded', String(kind === 'answer'));
  }

  function setPrefix(task: TerminalStep) {
    const interpretation = task.type === 'answer';
    prefix.textContent = interpretation ? 'Yanıt' : `ops@${scenario.host ?? 'web-01'}:${scenario.directory ?? '~'}`;
    prefix.classList.toggle('interpretation', interpretation);
  }

  function appendEntry(task: TerminalStep, value: string, correct?: string) {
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
      output.textContent = commandOutput(task, correct);
      if (task.table) output.className = 'table';
      log.append(output);
    }
  }

  function showSuccess() {
    prompt.hidden = checkConfig.hidden = true;
    hint.disabled = answer.disabled = true;
    next.hidden = next.disabled = false;
    message('success', `Doğru! ${step.explanation}`);
    if (!terminal.hidden) {
      updateTables(screen);
      screen.scrollTop = screen.scrollHeight;
    }
  }

  function complete(answerIndex: number) {
    progress.answers[progress.index] = answerIndex;
    save();
    showSuccess();
    feedback.scrollIntoView({ block: 'nearest' });
    next.focus();
  }

  function renderConfig(task: ConfigStep, solved: boolean) {
    find('#filename').textContent = task.file;
    find('#config-mode').textContent = task.type === 'fix' ? 'Hatalı ayarı düzelt' : 'Boşlukları tamamla';
    checkConfig.hidden = solved;
    next.hidden = !solved;
    let fieldIndex = 0;
    for (const line of task.template.split('\n')) {
      const row = document.createElement('div');
      const [start, ...parts] = line.split('{{}}');
      row.append(start);
      for (const part of parts) {
        const field = task.fields[fieldIndex++];
        const entry = document.createElement('input');
        entry.value = solved ? field.answers[0] : field.initial ?? '';
        entry.size = Math.max(9, field.answers[0].length, entry.value.length);
        entry.maxLength = 160;
        entry.spellcheck = false;
        entry.autocapitalize = 'off';
        entry.setAttribute('autocorrect', 'off');
        entry.setAttribute('aria-label', field.label);
        entry.setAttribute('aria-describedby', 'question feedback');
        entry.readOnly = solved;
        if (solved) entry.setAttribute('aria-invalid', 'false');
        row.append(entry, part);
      }
      fields.append(row);
    }
  }

  function renderDecision(task: Extract<Step, { type: 'decision' }>, solved: boolean) {
    task.choices.forEach((choice, i) => {
      const button = document.createElement('button');
      button.dataset.letter = 'ABC'[i];
      button.textContent = choice.text;
      button.disabled = solved;
      button.setAttribute('aria-pressed', String(solved && i === task.correct));
      button.addEventListener('click', () => {
        for (const option of options.querySelectorAll('button')) {
          option.setAttribute('aria-pressed', String(option === button));
          option.disabled = i === task.correct;
        }
        if (i === task.correct) return complete(0);
        message('error', choice.feedback);
        feedback.scrollIntoView({ block: 'nearest' });
      });
      options.append(button);
    });
  }

  function showStep() {
    const { index } = progress;
    const finished = index === totalSteps;
    const stage = finished && scenario.quiz ? '#test-stage' : index === 0 ? '#try-stage' : '#solve-stage';
    panel.querySelector('.stages [aria-current]')?.removeAttribute('aria-current');
    find(stage).setAttribute('aria-current', 'step');
    find('#test-stage').hidden = !scenario.quiz;
    find('#counter').textContent = `Adım ${Math.min(index + 1, totalSteps)} / ${totalSteps}`;
    Array.from(segments.children).forEach((bar, position) => {
      bar.classList.toggle('active', position <= index);
    });
    checkConfig.hidden = true;
    next.hidden = false;
    if (finished) return finish();
    step = scenario.steps[index];
    find('#question').textContent = step.question;
    terminal.hidden = prompt.hidden = !('acceptedCommands' in step);
    config.hidden = !('fields' in step);
    decision.hidden = step.type !== 'decision';
    fields.replaceChildren();
    options.replaceChildren();
    hint.disabled = answer.disabled = false;
    next.disabled = true;
    find('#next span').textContent = index === totalSteps - 1 ? 'Özeti gör' : 'Sonraki adım';
    message();
    const solved = progress.answers.length > index;
    if ('acceptedCommands' in step) {
      const interpretation = step.type === 'answer';
      setPrefix(step);
      input.placeholder = interpretation ? 'Yanıtını yaz…' : 'Komutunu yaz…';
      input.setAttribute('aria-label', interpretation ? 'Yanıt' : 'Komut');
      cursor = history.length;
      input.value = '';
      transcript.append(document.createElement('div'));
      if (solved) {
        const accepted = step.acceptedCommands[progress.answers[index]];
        appendEntry(step, accepted, accepted);
      }
    } else if (step.type === 'decision') {
      renderDecision(step, solved);
    } else {
      renderConfig(step, solved);
    }
    if (solved) showSuccess();
    lesson.scrollTop = 0;
    screen.scrollTop = screen.scrollHeight;
  }

  function start(item: CatalogItem, reset = false, extend = false) {
    progress = readProgress(item, reset ? null : read('scenario:' + scenario.id));
    totalSteps = extend ? item.counts.length : progressTotal(item, progress);
    if (extend) progress.index = progress.answers.length;
    if (item.previousStepCount && totalSteps === item.counts.length) progress.stepCount = totalSteps;
    history.length = 0;
    transcript.replaceChildren();
    find('#category').textContent = scenario.category;
    find('#difficulty').textContent = scenario.difficulty;
    find('#scenario-title').textContent = scenario.title;
    find('#description').textContent = scenario.description;
    find('#terminal-os').textContent = scenario.os ?? 'Ubuntu 24.04 LTS';
    const guide = [scenario.relatedGuide].flat()[0];
    find<HTMLAnchorElement>('#guide').href = `${import.meta.env.BASE_URL}${guide}/`;
    segments.replaceChildren(...scenario.steps.slice(0, totalSteps).map(() => document.createElement('span')));
    summary.hidden = true;
    find('#exercise').hidden = false;
    if (progress.answers.length === totalSteps) {
      progress.index = totalSteps;
      return showStep();
    }
    save();
    // Rebuild the simulated session from known JSON entries, never from raw input.
    for (let i = 0; i < progress.index; i++) {
      const task = scenario.steps[i];
      if (!('acceptedCommands' in task)) continue;
      const accepted = task.acceptedCommands[progress.answers[i]];
      transcript.append(document.createElement('div'));
      setPrefix(task);
      appendEntry(task, accepted, accepted);
    }
    showStep();
    updateTables(screen);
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

  function reviewStep(task: Step, index: number) {
    const details = document.createElement('details');
    const heading = document.createElement('summary');
    heading.textContent = `${index + 1}. ${task.type === 'answer' ? task.question : task.verification}`;
    details.append(heading);
    if (task.type !== 'answer') {
      const question = document.createElement('p');
      question.textContent = task.question;
      details.append(question);
    }
    const value = solution(task, progress.answers[index]);
    const block = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = 'fields' in task ? `${task.file}\n\n${value}` : value;
    block.append(code);
    if ('acceptedCommands' in task && task.type !== 'answer') {
      const output = document.createElement('samp');
      output.textContent = commandOutput(task, value);
      if (task.table) {
        output.className = 'table';
        output.tabIndex = 0;
      }
      block.append(output);
    }
    const explanation = document.createElement('p');
    explanation.textContent = task.explanation;
    details.append(block, explanation);
    return details;
  }

  function finish() {
    find('#exercise').hidden = true;
    summary.hidden = false;
    const extra = scenario.steps.length - totalSteps;
    find('#extend').hidden = !extra;
    find('#extend').textContent = `Eklenen ${extra} adımı uygula`;
    find('#review-steps').replaceChildren(...scenario.steps.slice(0, totalSteps).map(reviewStep));
    showQuiz();
    find('#verification').textContent = scenario.verification;
    next.disabled = false;
    find('#next span').textContent = following() ? 'Sonraki senaryo' : 'Bitir';
    lesson.scrollTop = 0;
    find('#summary h4').focus();
  }

  config.addEventListener('input', (event) => {
    if (event.target instanceof HTMLInputElement) event.target.removeAttribute('aria-invalid');
    if (feedback.dataset.kind === 'error') message();
  });
  config.addEventListener('submit', (event) => {
    event.preventDefault();
    if (config.hidden || checkConfig.hidden || !('fields' in step)) return;
    const inputs = Array.from(fields.querySelectorAll('input'));
    const results = checkFields(step, inputs.map((entry) => entry.value));
    inputs.forEach((entry, i) => entry.setAttribute('aria-invalid', String(!results[i])));
    const index = results.indexOf(false);
    if (index >= 0) {
      const field = step.fields[index];
      message('error', `${field.label} · ${field.hint}`);
      inputs[index].focus();
      feedback.scrollIntoView({ block: 'nearest' });
      return;
    }
    inputs.forEach((entry) => entry.readOnly = true);
    complete(0);
  });
  prompt.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value || prompt.hidden || !('acceptedCommands' in step)) return;
    const correct = matchAnswer(step, value);
    appendEntry(step, value, correct);
    input.value = '';

    if (!correct) {
      let reason = 'Bu adımda farklı bir komut bekleniyor.';
      if (step.type === 'answer') {
        const caseMismatch = !step.ignoreCase && step.acceptedCommands.some((a) => a.toLowerCase() === value.toLowerCase());
        reason = caseMismatch ? 'Büyük ve küçük harfleri çıktıdaki gibi yaz.' : 'Çıktıya tekrar bak.';
      }
      message('error', `${reason} ${step.hint}`);
      feedback.scrollIntoView({ block: 'nearest' });
      focusInput();
      return;
    }
    complete(step.acceptedCommands.indexOf(correct));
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
    else message('answer', solution(step));
    (insert.hidden ? feedback : insert).scrollIntoView({ block: 'nearest' });
  });
  insert.addEventListener('click', () => {
    if (insert.hidden) return;
    input.value = solution(step);
    message();
    focusInput();
  });
  find('#retry').addEventListener('click', () => {
    progress.answers.length = progress.index;
    save();
    if (!terminal.hidden) transcript.lastElementChild?.remove();
    showStep();
    focusInput();
  });
  next.addEventListener('click', () => {
    if (!summary.hidden) {
      const item = following();
      if (item) load(item);
      else closePanel();
      return;
    }
    progress.index++;
    save();
    showStep();
    if (summary.hidden) focusInput();
  });

  function following() {
    return sequence[sequence.findIndex(({ id }) => id === scenario.id) + 1];
  }

  function focusPanel() {
    panel.focus({ preventScroll: true });
    if (panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: 'start' });
  }

  function showLesson() {
    catalog.hidden = true;
    lesson.hidden = actions.hidden = false;
    updateTables(screen);
    screen.scrollTop = screen.scrollHeight;
    if (!summary.hidden) find('#summary h4').focus();
    else if (!next.disabled) next.focus();
    else if (matchMedia('(pointer: fine)').matches) focusInput();
    else focusPanel();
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

  function filter() {
    const terms = normalizeSearch(search.value.trim()).split(/\s+/);
    const rows = (related?.checked ? guideItems : scenarios).filter((item) =>
      (!interactive.checked || item.interactive) &&
      (!category.value || item.group === category.value) &&
      (!level.value || item.difficulty === level.value) &&
      terms.every((term) => normalizeSearch(`${item.title} ${item.category} ${item.id}`).includes(term))
    ).map(savedStatus).filter((row) => !statusFilter.value || row.status === statusFilter.value);
    const matches = rows.map(({ item }) => item);
    find('#matches').textContent = matches.length ? `${matches.length} senaryo` : 'Eşleşme bulunamadı';
    results.replaceChildren(...rows.map(({ item, solved, total, status }) => {
      const button = document.createElement('button');
      button.value = item.id;
      if (item.id === scenario?.id) button.setAttribute('aria-current', 'true');
      const title = document.createElement('strong');
      title.textContent = item.title;
      const meta = document.createElement('small');
      const label = total < item.counts.length ? '✓ Tamamlandı · Yeni adımlar var' :
        status === 'completed' ? '✓ Tamamlandı' : solved ? `${solved}/${total} adım` : `${total} adım`;
      meta.textContent = `${item.category} · ${item.difficulty} · ${item.interactive ? 'Yapılandırma · ' : ''}${label}`;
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
    else focusPanel();
  }
  find('#browse').addEventListener('click', browse);
  find('#back').addEventListener('click', showLesson);
  catalog.addEventListener('input', filter);
  find('#clear-filters').addEventListener('click', () => {
    search.value = category.value = level.value = statusFilter.value = '';
    interactive.checked = false;
    if (related) related.checked = false;
    filter();
    search.focus();
  });
  find('#extend').addEventListener('click', () => {
    start(sequence.find(({ id }) => id === scenario.id)!, false, true);
    focusInput();
  });
  find('#reset').addEventListener('click', () => {
    if (!confirm(`“${scenario.title}” ilerlemesi sıfırlansın mı? Diğer senaryolar korunacak.`)) return;
    start(sequence.find(({ id }) => id === scenario.id)!, true);
    focusInput();
  });

  let trigger: HTMLButtonElement | undefined;
  let focusLab: ((name: string) => void) | undefined;

  function reveal(button: HTMLButtonElement) {
    // An earlier lesson may still be loading when the user changes modes.
    request++;
    loadStatus.hidden = true;
    trigger?.setAttribute('aria-expanded', 'false');
    trigger = button;
    trigger.setAttribute('aria-expanded', 'true');
    const practiceLab = trigger === labButton || !!trigger.dataset.exam;
    panel.dataset.mode = practiceLab ? 'lab' : 'lesson';
    if (lab) lab.hidden = !practiceLab;
    panel.hidden = false;
    if (home) panel.scrollIntoView({ block: 'start' });
  }

  function closePanel() {
    if (!trigger) return;
    request++;
    loadStatus.hidden = true;
    if (lab) lab.hidden = true;
    delete panel.dataset.mode;
    panel.hidden = home;
    trigger.setAttribute('aria-expanded', 'false');
    (trigger.getClientRects().length ? trigger : open).focus({ preventScroll: !home });
    trigger = undefined;
  }

  find('#close').addEventListener('click', closePanel);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) closePanel();
  });

  const labButtons = labButton ? [labButton] : launcher.querySelectorAll<HTMLButtonElement>('[data-exam]');
  if (lab) for (const button of labButtons) {
    button.addEventListener('click', async () => {
      if (button.hasAttribute('aria-busy')) return;
      const guide = button.dataset.exam ?? lab.dataset.guide!;
      if (focusLab && guide !== lab.dataset.guide && !confirm('Diğer sınava geçerken mevcut sınav denemesi silinsin mi?')) return;
      const current = ++request;
      if (!focusLab) {
        button.setAttribute('aria-busy', 'true');
        try {
          const { setupLab } = await import('./lab-ui');
          if (current !== request) return;
          lab.dataset.guide = guide;
          focusLab = setupLab(lab);
        } catch {
          if (current === request) button.textContent = 'Yüklenemedi. Sayfayı yenile';
          return;
        } finally {
          button.removeAttribute('aria-busy');
        }
      }
      lab.dataset.guide = guide;
      reveal(button);
      focusLab(guide);
    });
  }

  let refresh = false;
  if (home) {
    const file = launcher.querySelector<HTMLInputElement>('#progress-file')!;
    const status = launcher.querySelector('#transfer-status')!;
    launcher.querySelector('#export-progress')!.addEventListener('click', () => {
      const blob = new Blob([exportProgress(scenarios,read)],{type:'application/json'});
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'sunucu-rehberi-ilerleme.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      status.textContent = 'İlerleme dosyası hazırlandı.';
    });
    launcher.querySelector('#import-progress')!.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const source = file.files?.[0];
      file.value = '';
      if (!source) return;
      let backup: ReturnType<typeof importProgress>;
      try {
        if (source.size > maxBackupSize) throw new Error('size');
        backup = importProgress(await source.text(),scenarios,read);
      } catch {
        status.textContent = 'Dosya geçersiz, uyumsuz veya 512 KiB sınırını aşıyor. İlerleme değişmedi.';
        return;
      }
      const count = backup.changes.size;
      if (!count) { status.textContent = 'Daha ileri bir kayıt bulunamadı.'; return; }
      if (!confirm(count + ' ders güncellensin mi? Daha ileri yerel kayıtlar korunacak.')) {
        status.textContent = 'İçe aktarım iptal edildi.';
        return;
      }
      if (panel.dataset.mode === 'lesson') closePanel();
      for (const [id,record] of backup.changes) write('scenario:' + id,JSON.stringify(record));
      if (backup.last) {
        write('last',backup.last);
        write('last-guide',null);
      }
      refresh = true;
      updateLearning();
      status.textContent = count + ' ders güncellendi.' + (warning.hidden ? '' : ' Depolama kullanılamıyor. Bu sekmeyi kapatmadan JSON indir.');
    });
  }
  function openCatalog(button: HTMLButtonElement, status = '', workshops = false) {
    reveal(button);
    if (related) related.checked = true;
    interactive.checked = workshops;
    statusFilter.value = status;
    search.value = category.value = level.value = '';
    if (refresh && scenario) start(sequence.find(({ id }) => id === scenario.id)!);
    refresh = false;
    browse();
  }
  function launch(target?: string) {
    if (guideItems.length > 1 && (refresh || (!scenario && catalog.hidden))) return openCatalog(open);
    reveal(target && resume ? resume : open);
    if (!home && !catalog.hidden && !refresh) return browse();
    if (scenario && !refresh && (!target || target === scenario.id)) return showLesson();
    refresh = false;
    const initial = home ? scenarios : guideItems;
    const id = target ?? (home || read('last-guide') === location.pathname ? read('last') : null);
    load(initial.find((item) => item.id === id) ?? initial[0], initial);
  }
  open.addEventListener('click', () => launch());
  const workshops = launcher.querySelector<HTMLButtonElement>('#workshops');
  workshops?.addEventListener('click', () => openCatalog(workshops, '', true));
  for (const button of launcher.querySelectorAll<HTMLButtonElement>('.shortcuts button')) {
    button.addEventListener('click', () => openCatalog(button, button.value));
  }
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
  if (home) launcher.hidden = false;
  else panel.hidden = false;
  if (location.hash === '#start-lab') labButton?.click();
}
