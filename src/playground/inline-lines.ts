// Keep the row index for the play button. Never expose the tail of a continued command.
export function commandLines(rows: string[]) {
  const lines: { index: number; text: string }[] = [];
  for (const [index, row] of rows.entries()) {
    let quote = '';
    let text = row.trim();
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '\\' && quote !== "'") { i++; continue; }
      if (quote) { if (c === quote) quote = ''; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '#' && (!i || /\s/.test(text[i - 1]))) { text = text.slice(0, i).trimEnd(); break; }
    }
    if (!text) continue;
    const last = lines.at(-1);
    if (last && /(?:&&|\\)$/.test(last.text)) last.text = last.text.replace(/\s*\\$/, '') + ' ' + text;
    else lines.push({ index, text });
  }
  return lines;
}

export function runnableLines(rows: string[], available: Set<string>) {
  const lines = commandLines(rows);
  const actions = [];
  if (!rows.join('\n').trimStart().startsWith('#!')) {
    for (const line of lines) {
      // Only the single, literal cleanup loop recognized by the simulator is atomic.
      if (line.text.startsWith('for ') && !available.has(line.text)) break;
      if (/^(if |while |case |function |\w+\(\))|<<|(?:\\|&&|\|)$/.test(line.text)) break;
      if (available.has(line.text)) actions.push(line);
    }
  }
  return { lines, actions };
}
