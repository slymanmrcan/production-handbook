// Only these quoted here-documents are input data for the virtual files.
export const auditHeader = "cat <<'EOF' | sudo tee /etc/audit/rules.d/hardening.rules > /dev/null";
export const sysctlHeader = "sudo tee /etc/sysctl.d/99-hardening.conf << 'EOF'";
export const isConfigHeader = (text: string) => text === auditHeader || text === sysctlHeader;

// Keep the row index for the play button. Never expose the tail of a continued command.
export function commandLines(rows: string[]) {
  const lines: { index: number; text: string }[] = [];
  for (let index = 0; index < rows.length; index++) {
    let quote = '';
    let text = rows[index].trim();
    if (isConfigHeader(text)) {
      const start = index;
      while (++index < rows.length && rows[index].trimEnd() !== 'EOF') {
        // Expressive Code omits comment lines when copying a terminal block.
        const row = rows[index].trimEnd();
        if (row && !row.trimStart().startsWith('#')) text += '\n' + row;
      }
      lines.push({ index:start, text:index < rows.length ? text + '\nEOF' : text });
      continue;
    }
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
      if (line.text.includes('<<')) {
        if (!isConfigHeader(line.text.split('\n',1)[0]) || !line.text.endsWith('\nEOF') || !available.has(line.text)) break;
      } else if (line.text.startsWith('for ') && !available.has(line.text)) break;
      if (/^(if |while |case |function |\w+\(\))|(?:\\|&&|\|)$/.test(line.text)) break;
      if (available.has(line.text)) actions.push(line);
    }
  }
  return { lines, actions };
}
