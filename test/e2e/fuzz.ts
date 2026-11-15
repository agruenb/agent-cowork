/* eslint-disable */
/**
 * Seeded random user sessions ("monkey testing") in real VS Code.
 *
 * A session is a list of actions that is replayed against a fresh copy of a document;
 * invariants are checked after every step. A failing session is shrunk to the shortest
 * sequence that still fails and can be saved as a JSON regression in test/e2e/regressions/.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Frame } from 'playwright-core';
import { VSCodeSession, REPO_ROOT, MOD } from './vscodeDriver';
import { rng } from './generatedCorpus';

export type Action =
  | { t: 'click'; pick: number; where: 'end' | 'start' | 'margin' }
  | { t: 'type'; text: string }
  | { t: 'key'; key: string; times: number }
  | { t: 'toggle'; pick: number }
  | { t: 'undo' }
  | { t: 'tabAway' }
  | { t: 'rawRoundtrip' };

export interface FuzzFailure {
  step: number;
  invariant: string;
  message: string;
}

export interface Regression {
  doc: string;
  content: string;
  seed?: number;
  actions: Action[];
  invariant: string;
  message: string;
}

const TEXT_KINDS = new Set(['task', 'list_item', 'paragraph', 'heading', 'blockquote']);
const WORDS = ['a', 'Hallo', 'x y', 'ü', 'TODO', '1.', '-', '**', '#'];
const KEYS = ['Backspace', 'Delete', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Shift+Tab', 'End', 'Home'];

export function generateActions(seed: number, count: number): Action[] {
  const r = rng(seed);
  const actions: Action[] = [];
  for (let i = 0; i < count; i++) {
    const roll = r();
    if (i === 0 || roll < 0.3) {
      const where = (['end', 'start', 'margin'] as const)[Math.floor(r() * 3)];
      actions.push({ t: 'click', pick: Math.round(r() * 1000) / 1000, where });
    } else if (roll < 0.5) {
      actions.push({ t: 'type', text: WORDS[Math.floor(r() * WORDS.length)] });
    } else if (roll < 0.8) {
      actions.push({ t: 'key', key: KEYS[Math.floor(r() * KEYS.length)], times: 1 + Math.floor(r() * 3) });
    } else if (roll < 0.87) {
      actions.push({ t: 'toggle', pick: Math.round(r() * 1000) / 1000 });
    } else if (roll < 0.92) {
      actions.push({ t: 'undo' });
    } else if (roll < 0.97) {
      actions.push({ t: 'tabAway' });
    } else {
      actions.push({ t: 'rawRoundtrip' });
    }
  }
  return actions;
}

function changedLineCount(a: string, b: string): number {
  const x = a.replace(/\r\n/g, '\n').split('\n');
  const y = b.replace(/\r\n/g, '\n').split('\n');
  // Count lines outside the longest common prefix/suffix (cheap edit-size estimate).
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  let sfx = 0;
  while (sfx < x.length - p && sfx < y.length - p && x[x.length - 1 - sfx] === y[y.length - 1 - sfx]) sfx++;
  return Math.max(x.length - p - sfx, y.length - p - sfx);
}

/** First differing line, for failure messages. */
export function describeDiff(a: string, b: string): string {
  const x = a.replace(/\r\n/g, '\n').split('\n');
  const y = b.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] !== y[i]) return `line ${i + 1}: ${JSON.stringify(x[i] ?? '<none>')} -> ${JSON.stringify(y[i] ?? '<none>')} (lines ${x.length} -> ${y.length})`;
  }
  return 'no difference';
}

/** Replays actions on a fresh copy of the document. Returns the first invariant violation. */
export async function runSession(
  s: VSCodeSession,
  docName: string,
  content: string,
  actions: Action[],
  log?: (msg: string) => void
): Promise<FuzzFailure | null> {
  let frame: Frame = await s.freshDocument(docName, content);
  s.writeFile('fuzz-other.md', '# Other\n');
  const errorsBefore = s.consoleErrors.length;
  let caretInText = false;

  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    log?.(`  step ${i}: ${JSON.stringify(a)}`);
    const before = await s.settle(docName);
    const fail = (invariant: string, message: string): FuzzFailure => ({ step: i, invariant, message });

    if (a.t === 'click') {
      const lines = (await s.lines(frame)).filter((l) => TEXT_KINDS.has(l.kind) && !l.compound);
      if (!lines.length) continue;
      const target = lines[Math.min(lines.length - 1, Math.floor(a.pick * lines.length))];
      await s.watchRebuilds(frame);
      await s.clickLine(frame, target.line, a.where);
      await s.page.waitForTimeout(120);
      const c = await s.caret(frame);
      if (c.line !== target.line) return fail('click-lands-on-line', `clicked line ${target.line} (${target.kind}) ${a.where}, caret on ${c.line}`);
      if (c.anchorTag === 'UL' || c.anchorTag === 'OL') return fail('caret-inside-item', `caret rests directly in <${c.anchorTag}> after clicking line ${target.line}`);
      if ((await s.rebuildCount(frame)) > 0) return fail('no-rerender-on-click', `clicking line ${target.line} re-rendered the document`);
      const after = await s.documentText(docName);
      if (after !== before) return fail('click-does-not-edit', `clicking line ${target.line} changed the document: ${describeDiff(before, after ?? '')}`);
      caretInText = true;
    } else if (a.t === 'type') {
      if (!caretInText) continue;
      await s.type(a.text);
      await s.waitForDocument(docName, (t) => t !== before, 3000).catch(() => before);
      const after = await s.settle(docName);
      if (after === before) return fail('typing-reaches-document', `typing ${JSON.stringify(a.text)} did not change the document`);
      const n = changedLineCount(before, after);
      if (n > 2) return fail('edit-is-local', `typing ${JSON.stringify(a.text)} changed ${n} lines: ${describeDiff(before, after)}`);
    } else if (a.t === 'key') {
      if (!caretInText) continue;
      const key = a.key.replace('Mod', MOD);
      for (let k = 0; k < a.times; k++) await s.press(key);
      const after = await s.settle(docName);
      const n = changedLineCount(before, after);
      const limit = a.times * 3 + 2;
      if (n > limit) return fail('edit-is-local', `${a.times}× ${a.key} changed ${n} lines: ${describeDiff(before, after)}`);
    } else if (a.t === 'toggle') {
      const boxes = await frame.evaluate(() => document.querySelectorAll('#editor input.task-checkbox').length);
      if (!boxes) continue;
      const idx = Math.min(boxes - 1, Math.floor(a.pick * boxes));
      const pt = await frame.evaluate((idx) => {
        const cb = document.querySelectorAll('#editor input.task-checkbox')[idx] as HTMLElement;
        cb.scrollIntoView({ block: 'center' });
        const r = cb.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, line: Number(cb.closest('li')?.getAttribute('data-line')) };
      }, idx);
      await s.waitForStableFrame(frame);
      const [x, y] = await s.toPage(frame, pt.x, pt.y);
      await s.clickInFrame(frame, x, y);
      const after = await s.waitForDocument(docName, (t) => t !== before, 3000).catch(() => before);
      const n = changedLineCount(before, after);
      if (after === before) return fail('toggle-reaches-document', `toggling checkbox on line ${pt.line} did not change the document`);
      if (n !== 1) return fail('edit-is-local', `toggling checkbox on line ${pt.line} changed ${n} lines`);
      caretInText = false;
    } else if (a.t === 'undo') {
      if (!caretInText) continue;
      await s.press(`${MOD}+Z`);
      await s.page.waitForTimeout(300);
    } else if (a.t === 'tabAway') {
      await s.watchRebuilds(frame);
      await s.openFile('fuzz-other.md');
      await s.page.waitForTimeout(200);
      frame = await s.openFile(docName);
      await s.page.waitForTimeout(300);
      if ((await s.rebuildCount(frame)) > 0) return fail('no-rerender-on-tab-switch', 'returning to the tab re-rendered the document');
      const afterTab = (await s.documentText(docName)) ?? '';
      if (afterTab !== before) return fail('tab-switch-does-not-edit', `switching tabs changed the document: ${describeDiff(before, afterTab)}`);
      caretInText = false;
    } else if (a.t === 'rawRoundtrip') {
      const isRaw = () =>
        frame.evaluate(() => {
          const ta = document.getElementById('raw-textarea') as HTMLElement | null;
          return !!ta && getComputedStyle(ta).display !== 'none';
        });
      const toggleTo = async (raw: boolean): Promise<boolean> => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if ((await isRaw()) === raw) return true;
          // "Markdown" button enters raw mode; a separate "formatted view" button leaves it.
          const pt = await frame.evaluate((raw) => {
            const r = document.getElementById(raw ? 'btn-toggle-raw' : 'btn-view-formatted')!.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          }, raw);
          const [x, y] = await s.toPage(frame, pt.x, pt.y);
          await s.clickInFrame(frame, x, y);
          await s.page.waitForTimeout(400);
        }
        return (await isRaw()) === raw;
      };
      if (!(await toggleTo(true))) return fail('raw-toggle-works', 'could not switch to raw mode');
      if (!(await toggleTo(false))) return fail('raw-toggle-works', 'could not switch back from raw mode');
      const after = await s.settle(docName);
      if (after !== before) return fail('raw-roundtrip-does-not-edit', `raw mode round trip changed the document: ${describeDiff(before, after)}`);
      caretInText = false;
    }

    if (s.consoleErrors.length > errorsBefore) {
      return fail('no-webview-errors', s.consoleErrors.slice(errorsBefore).join(' | '));
    }
  }
  return null;
}

/** Delta-debugging lite: drop actions one at a time while the same invariant still fails. */
export async function shrink(
  s: VSCodeSession,
  docName: string,
  content: string,
  actions: Action[],
  failure: FuzzFailure,
  maxRuns = 40
): Promise<{ actions: Action[]; failure: FuzzFailure }> {
  let current = actions.slice(0, failure.step + 1);
  let currentFailure = failure;
  let runs = 0;
  let i = current.length - 2; // never drop the failing step itself first
  while (i >= 0 && runs < maxRuns) {
    const candidate = current.slice(0, i).concat(current.slice(i + 1));
    runs++;
    const f = await runSession(s, docName, content, candidate).catch(() => null);
    if (f && f.invariant === failure.invariant) {
      current = candidate.slice(0, f.step + 1);
      currentFailure = f;
      i = Math.min(i, current.length - 1) - 1;
    } else {
      i--;
    }
  }
  return { actions: current, failure: currentFailure };
}

export const REGRESSION_DIR = path.join(REPO_ROOT, 'test', 'e2e', 'regressions');

export function saveRegression(r: Regression): string {
  fs.mkdirSync(REGRESSION_DIR, { recursive: true });
  const file = path.join(REGRESSION_DIR, `${r.invariant}-${r.doc.replace(/\.md$/, '')}-${r.seed ?? Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(r, null, 2) + '\n');
  return file;
}

export function loadRegressions(): { file: string; r: Regression }[] {
  if (!fs.existsSync(REGRESSION_DIR)) return [];
  return fs
    .readdirSync(REGRESSION_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ file: f, r: JSON.parse(fs.readFileSync(path.join(REGRESSION_DIR, f), 'utf8')) as Regression }));
}
