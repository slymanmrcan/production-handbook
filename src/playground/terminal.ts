import type { Scenario } from './scenarios';

type Step = Scenario['steps'][number];
type Progress = { index: number; answers: number[]; choice?: number };

function readProgress(scenario: Scenario, raw: string | null): Progress {
  if (raw) {
    try {
      const { index, answers, choice } = JSON.parse(raw);
      // An extra answer means the learner solved the step but hasn't advanced yet.
      if (Number.isInteger(index) && index >= 0 && index <= scenario.steps.length &&
          Array.isArray(answers) && (answers.length === index || answers.length === index + 1) &&
          answers.every((n, i) => Number.isInteger(n) && scenario.steps[i]?.acceptedCommands[n])) {
        const validChoice = index === scenario.steps.length && Number.isInteger(choice) && scenario.quiz?.choices[choice];
        return { index, answers, choice: validChoice ? choice : undefined };
      }
    } catch {
      // An invalid or incomplete record must not prevent opening the playground.
    }
  }
  return { index: 0, answers: [] };
}

function matchAnswer(step: Step, value: string) {
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (step.type === 'answer') {
    return step.acceptedCommands.find((answer) => answer.toLowerCase() === normalized.toLowerCase());
  }
  return step.acceptedCommands.find((command) =>
    normalized === command || (!command.startsWith('sudo ') && normalized === `sudo ${command}`)
  );
}

export function setupPlayground(dialog: HTMLDialogElement) {
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const open = document.querySelector<HTMLButtonElement>('.practice[aria-controls="playground"]')!;
  const launcher = open.parentElement!;
  const resume = launcher.querySelector<HTMLButtonElement>('#resume');
  const expand = find('#expand');
  const lesson = find('.lesson');
  const select = find<HTMLSelectElement>('#scenarios');
  const scenarios: Scenario[] = Array.from(select.options, (option) => JSON.parse(option.dataset.scenario!));
  const segments = find('#segments');
  const summary = find('#summary');
  const screen = find('#screen');
  const transcript = find('#transcript');
  const prompt = find('#prompt');
  const prefix = find('.prefix');
  const input = find<HTMLInputElement>('input');
  const hint = find<HTMLButtonElement>('#hint');
  const answer = find<HTMLButtonElement>('#answer');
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
  const warning = find('#storage-warning');
  const session = new Map<string, string>();
  function read(key: string) {
    try {
      if (warning.hidden) return localStorage.getItem(namespace + key);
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
    const rows = launcher.querySelectorAll<HTMLElement>('[data-completed]');
    const results = scenarios.map((item, i) => {
      const solved = readProgress(item, read('scenario:' + item.id)).answers.length;
      const total = item.steps.length;
      rows[i].hidden = solved < total;
      return { item, solved, total };
    });
    const solved = results.reduce((sum, row) => sum + row.solved, 0);
    const total = results.reduce((sum, row) => sum + row.total, 0);
    const pending = results.filter((row) => row.solved < row.total);
    const bar = launcher.querySelector<HTMLProgressElement>('#overall')!;
    bar.max = total;
    bar.value = solved;
    launcher.querySelector('#percent')!.textContent = `%${Math.round(100 * solved / total)}`;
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
    hint.setAttribute('aria-expanded', String(kind === 'hint'));
    answer.setAttribute('aria-expanded', String(kind === 'answer'));
  }

  function setPrefix(task: Step) {
    const interpretation = task.type === 'answer';
    prefix.textContent = interpretation ? 'Yanıt' : `ops@web-01:${scenario.directory}`;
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

  function start(reset = false) {
    scenario = scenarios[select.selectedIndex];
    progress = readProgress(scenario, reset ? null : read('scenario:' + scenario.id));
    save();
    history.length = 0;
    transcript.replaceChildren();
    find('#category').textContent = scenario.category;
    find('#difficulty').textContent = scenario.difficulty;
    find('#scenario-title').textContent = scenario.title;
    find('#description').textContent = scenario.description;
    dialog.querySelectorAll<HTMLElement>('[data-guide]').forEach((link) => {
      link.hidden = link.dataset.guide !== scenario.id;
    });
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
    find('#next span').textContent = select.selectedIndex + 1 < select.length ? 'Sonraki senaryo' : 'Bitir';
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
    feedback.scrollIntoView({ block: 'nearest' });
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
      if (select.selectedIndex + 1 === select.length) {
        dialog.close();
        return;
      }
      select.selectedIndex++;
      start();
    } else {
      progress.index++;
      save();
      showStep();
    }
    if (summary.hidden && !prompt.hidden) focusInput();
  });

  select.addEventListener('change', () => {
    start();
    if (summary.hidden && !prompt.hidden && matchMedia('(pointer: fine)').matches) focusInput();
  });
  find('#reset').addEventListener('click', () => {
    if (!confirm(`“${scenario.title}” ilerlemesi sıfırlansın mı? Diğer senaryolar korunacak.`)) return;
    start(true);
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
    if (event.target === dialog && event.clientX < dialog.getBoundingClientRect().left) dialog.close();
  });
  let refresh = false;
  function launch(target?: string) {
    if (!scenario || refresh || (target && target !== scenario.id)) {
      const last = read('last');
      if (target) {
        select.value = target;
      } else if (last && (home || read('last-guide') === location.pathname) && scenarios.some((item) => item.id === last)) {
        select.value = last;
      }
      start();
      refresh = false;
    }
    dialog.showModal();
    updateTables();
    screen.scrollTop = screen.scrollHeight;
    if (summary.hidden && !prompt.hidden && matchMedia('(pointer: fine)').matches) focusInput();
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
