/* eslint-disable */
/**
 * Deterministic stress documents for the real-VS Code suite. Real documents live in
 * test/corpus/; these cover sizes and shapes that are tedious to keep as files.
 */

export function rng(seed: number): () => number {
  // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ['plan', 'review', 'update', 'Übersicht', 'check', 'notes', 'deploy', 'café', 'budget', 'draft', 'call', 'sync', '🚀', 'write', 'test'];

function sentence(r: () => number, n = 3 + Math.floor(r() * 5)): string {
  return Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ');
}

/** A long nested checklist like the one users keep as a daily to-do file. */
export function longChecklist(items: number, seed = 1): string {
  const r = rng(seed);
  const out: string[] = ['# Generated checklist', ''];
  let depth = 0;
  for (let i = 0; i < items; i++) {
    if (i % 40 === 0 && i > 0) {
      out.push('', `## Section ${i / 40}`, '');
      depth = 0;
    }
    const roll = r();
    const sectionStart = out[out.length - 1] === '';
    if (sectionStart) depth = 0;
    else if (roll < 0.25 && depth < 3) depth++;
    else if (roll < 0.45 && depth > 0) depth--;
    const checked = r() < 0.4 ? 'x' : ' ';
    const text = r() < 0.03 ? '' : sentence(r);
    out.push(`${'  '.repeat(depth)}- [${checked}] ${text}`);
  }
  out.push('');
  return out.join('\n');
}

/** Every block type, several times, with awkward neighbours (widgets next to lists). */
export function mixedDocument(seed = 2): string {
  const r = rng(seed);
  const parts: string[] = ['# Mixed document', ''];
  for (let i = 0; i < 6; i++) {
    parts.push(`## Part ${i + 1}`, '', sentence(r, 12) + ' **bold** and *italic* and `code`.', '');
    parts.push('- [ ] ' + sentence(r), '  - [x] ' + sentence(r), '- [ ] ', '');
    parts.push('| A | B |', '| --- | --- |', `| ${sentence(r, 2)} | ${sentence(r, 2)} |`, '');
    parts.push('- [ ] directly after a table', '');
    parts.push('```js', 'const x = ' + i + ';', '```', '');
    parts.push('1. first', '2. second', '   - nested bullet', '');
    parts.push('> ' + sentence(r, 8), '');
    parts.push('---', '');
  }
  return parts.join('\n');
}

/** Same content with Windows line endings. */
export function crlf(md: string): string {
  return md.replace(/\r?\n/g, '\r\n');
}

export function generatedDocuments(): { name: string; content: string }[] {
  return [
    { name: 'gen-checklist-1000.md', content: longChecklist(1000, 7) },
    { name: 'gen-mixed.md', content: mixedDocument(3) },
    { name: 'gen-trailing-blank-lines.md', content: '# Title\n\n- [ ] one\n- [ ] \n\n\n\n' },
    { name: 'gen-crlf-checklist.md', content: crlf(longChecklist(120, 11)) },
  ];
}
