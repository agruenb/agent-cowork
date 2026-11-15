/* eslint-disable */
/**
 * Scenario matrix: real gestures × sampled locations × every corpus document, checked
 * against invariants that must hold for any document. Add a real-world file to
 * test/corpus/ (or run with CORPUS_DIR=<folder>) and it is covered automatically.
 */
import assert from 'assert';
import { vscodeSession, corpusDocuments } from './setup';
import { generatedDocuments } from './generatedCorpus';

type LineInfo = { line: number; kind: string; text: string; depth: number; empty: boolean; afterWidget: boolean; compound: boolean };

const TEXT_KINDS = new Set(['task', 'list_item', 'paragraph', 'heading', 'blockquote']);

/** Picks a small, varied set of caret targets: boundaries, each kind, empties, deep items, after widgets. */
function sampleLines(lines: LineInfo[], max = 14): LineInfo[] {
  // Compound blocks (e.g. a quote holding several paragraphs) are reached through their children.
  const text = lines.filter((l) => TEXT_KINDS.has(l.kind) && !l.compound);
  if (!text.length) return [];
  const picked = new Map<number, LineInfo>();
  const add = (l?: LineInfo) => l && picked.size < max && picked.set(l.line, l);
  add(text[0]);
  add(text[text.length - 1]);
  add(text[Math.floor(text.length / 2)]);
  for (const kind of TEXT_KINDS) add(text.find((l) => l.kind === kind && !l.empty));
  add(text.filter((l) => l.empty && l.kind === 'task').pop());
  add(text.find((l) => l.afterWidget));
  add(text.reduce((a, b) => (b.depth > a.depth ? b : a), text[0]));
  add(text.filter((l) => !l.empty).pop());
  for (let i = 1; picked.size < max && i < 6; i++) add(text[Math.floor((text.length * i) / 6)]);
  return [...picked.values()].sort((a, b) => a.line - b.line);
}

function changedLines(before: string, after: string): number[] {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  const out: number[] = [];
  if (a.length !== b.length) {
    // report the first differing line when the line count changes
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return [i + 1, -1];
  }
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) out.push(i + 1);
  return out;
}

const documents = [...corpusDocuments(), ...generatedDocuments()];

describe('Invariants over the document corpus (real VS Code)', function () {
  this.timeout(180000);

  for (const doc of documents) {
    describe(doc.name, () => {
      it('clicks land on the clicked line, and clicking alone never changes the document', async () => {
        const s = vscodeSession();
        const errorsBefore = s.consoleErrors.length;
        const frame = await s.freshDocument(doc.name, doc.content);
        await s.watchRebuilds(frame);
        const samples = sampleLines(await s.lines(frame));
        const failures: string[] = [];
        for (const l of samples) {
          for (const where of ['end', 'start', 'margin'] as const) {
            await s.clickLine(frame, l.line, where);
            await s.page.waitForTimeout(80);
            const c = await s.caret(frame);
            if (c.line !== l.line || !c.inEditor) {
              failures.push(`line ${l.line} (${l.kind}${l.empty ? ', empty' : ''}) click ${where} -> caret line ${c.line} in ${c.anchorTag}`);
            } else if (c.anchorTag === 'UL' || c.anchorTag === 'OL') {
              failures.push(`line ${l.line} click ${where} -> caret rests directly in <${c.anchorTag}> (typing would land outside the item)`);
            }
          }
        }
        await s.page.waitForTimeout(1300); // autosave delay
        const text = await s.documentText(doc.name);
        assert.deepStrictEqual(failures, [], `caret placement failures:\n  ${failures.join('\n  ')}`);
        assert.strictEqual(await s.rebuildCount(frame), 0, 'clicking must never re-render the document');
        assert.ok(text === doc.content, `clicking changed the document at lines ${changedLines(doc.content, text)}`);
        assert.strictEqual(await s.isDirty(doc.name), false, 'clicking must not leave the document dirty');
        assert.deepStrictEqual(s.consoleErrors.slice(errorsBefore), [], 'no webview errors');
      });

      it('typing a character changes only that line, and Backspace restores the document exactly', async () => {
        const s = vscodeSession();
        const frame = await s.freshDocument(doc.name, doc.content);
        const samples = sampleLines(await s.lines(frame), 6).filter((l) => !l.empty).slice(0, 4);
        const failures: string[] = [];
        for (const l of samples) {
          const before = (await s.documentText(doc.name)) ?? doc.content;
          await s.clickLine(frame, l.line, 'end');
          await s.type('Q');
          const typed = await s.waitForDocument(doc.name, (t) => t !== before, 3000).catch(() => before);
          if (typed === before) {
            failures.push(`line ${l.line} (${l.kind}): typing did not reach the document`);
            continue;
          }
          const changed = changedLines(before, typed);
          if (changed.length !== 1 || changed[0] !== l.line) {
            failures.push(`line ${l.line} (${l.kind}): typing changed lines ${changed.slice(0, 8).join(',')}`);
          }
          await s.press('Backspace');
          const restored = await s.waitForDocument(doc.name, (t) => t === before, 3000).catch(async () => (await s.documentText(doc.name)) ?? '');
          if (restored !== before) {
            failures.push(`line ${l.line} (${l.kind}): Backspace did not restore; changed lines ${changedLines(before, restored).slice(0, 8).join(',')}`);
            break; // later samples would start from a modified document
          }
        }
        assert.deepStrictEqual(failures, [], failures.join('\n  '));
      });

      it('Backspace on an empty task item removes its checkbox', async function () {
        const s = vscodeSession();
        const empties = doc.content.replace(/\r\n/g, '\n').split('\n').map((t, i) => ({ t, line: i + 1 })).filter((x) => /^\s*[-*+] \[[ xX]\] ?$/.test(x.t));
        if (!empties.length) this.skip();
        const failures: string[] = [];
        for (const e of empties.slice(0, 4)) {
          const frame = await s.freshDocument(doc.name, doc.content);
          if (!(await s.lines(frame)).some((l) => l.line === e.line && l.kind === 'task')) continue; // e.g. inside a code block
          await s.clickLine(frame, e.line, 'end');
          await s.press('Backspace');
          const after = await s.waitForDocument(doc.name, (t) => t !== doc.content, 3000).catch(() => doc.content);
          const lineAfter = after.replace(/\r\n/g, '\n').split('\n')[e.line - 1] ?? '';
          if (after === doc.content || /\[[ xX]\]/.test(lineAfter)) {
            failures.push(`line ${e.line} ${JSON.stringify(e.t)} -> ${JSON.stringify(lineAfter)}`);
          }
        }
        assert.deepStrictEqual(failures, [], `checkbox not removed:\n  ${failures.join('\n  ')}`);
      });

      it('Backspace at the start of a line always does something (unless a widget is in front)', async () => {
        const s = vscodeSession();
        const failures: string[] = [];
        const frame0 = await s.freshDocument(doc.name, doc.content);
        const samples = sampleLines(await s.lines(frame0), 8).filter((l) => !l.afterWidget && l !== undefined);
        for (const l of samples.slice(0, 5)) {
          const frame = await s.freshDocument(doc.name, doc.content);
          if (l.line === (await s.lines(frame)).find((x) => TEXT_KINDS.has(x.kind))?.line) continue; // nothing before the first line
          await s.clickLine(frame, l.line, 'start');
          const caretBefore = await s.caret(frame);
          await s.press('Backspace');
          const after = await s.waitForDocument(doc.name, (t) => t !== doc.content, 1500).catch(() => doc.content);
          const caretAfter = await s.caret(frame);
          if (after === doc.content && caretAfter.line === caretBefore.line) {
            failures.push(`line ${l.line} (${l.kind}${l.empty ? ', empty' : ''}): Backspace at start was a silent no-op`);
          }
        }
        assert.deepStrictEqual(failures, [], failures.join('\n  '));
      });
    });
  }

  describe('performance budgets', () => {
    it('opens a 1000-item checklist and reflects the first keystroke quickly', async () => {
      const s = vscodeSession();
      const doc = generatedDocuments().find((d) => d.name === 'gen-checklist-1000.md')!;
      await s.closeAllEditors();
      s.writeFile(doc.name, doc.content);
      const t0 = Date.now();
      const frame = await s.openFile(doc.name);
      const openMs = Date.now() - t0;
      const lines = await s.lines(frame);
      const last = lines.filter((l) => l.kind === 'task' && !l.empty).pop()!;
      await s.clickLine(frame, last.line, 'end');
      const t1 = Date.now();
      await s.type('Q');
      await s.waitForDocument(doc.name, (t) => t !== doc.content, 5000);
      const editMs = Date.now() - t1;
      console.log(`      open: ${openMs} ms, keystroke -> document: ${editMs} ms`);
      assert.ok(openMs < 6000, `open took ${openMs} ms`);
      assert.ok(editMs < 1500, `keystroke took ${editMs} ms to reach the document`);
    });
  });
});
