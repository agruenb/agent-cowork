/* eslint-disable */
/**
 * HTML editor in real VS Code: rendering (sandboxed frame, CDN scripts, modules, fetch),
 * in-place text editing, undo, external changes, Cowork, Before / After review and the
 * byte-identical open/close invariant over test/corpus/html.
 */
import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import type { Frame } from 'playwright-core';
import { vscodeSession } from './setup';
import { REPO_ROOT, waitFor, MOD } from './vscodeDriver';

const CORPUS = path.join(REPO_ROOT, 'test', 'corpus', 'html');
const corpus = (name: string) => fs.readFileSync(path.join(CORPUS, name), 'utf8');

/** Copies the corpus assets next to the test files (decks load them relatively). */
function copyAssets(): void {
  const s = vscodeSession();
  for (const f of fs.readdirSync(path.join(CORPUS, 'assets'))) {
    s.writeFile(`html/assets/${f}`, fs.readFileSync(path.join(CORPUS, 'assets', f), 'utf8'));
  }
}

async function openHtml(name: string, content: string): Promise<{ outer: Frame; deck: Frame }> {
  const s = vscodeSession();
  await s.host(`
    await vscode.workspace.saveAll(false);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  `);
  s.writeFile(name, content);
  await s.page.waitForTimeout(150);
  await s.host(`
    const uri = vscode.Uri.file(${JSON.stringify(s.pathOf(name))});
    await vscode.commands.executeCommand('vscode.openWith', uri, 'agentCowork.htmlEditor', { preview: false });
  `);
  return frames(name);
}

/** The editor webview frame and the deck frame inside it (bridge ready, map applied). */
async function frames(name: string): Promise<{ outer: Frame; deck: Frame }> {
  const s = vscodeSession();
  const base = path.basename(name);
  const outer = await waitFor(
    async () => {
      for (const f of s.page.frames()) {
        if (f.isDetached()) continue;
        try {
          const ok = await f.evaluate(
            (b) => !!document.querySelector('.cw-html-app') && document.documentElement.dataset.coworkFile === b,
            base
          );
          if (ok) return f;
        } catch {
          /* navigating */
        }
      }
      return null;
    },
    20000,
    `HTML editor for ${base}`
  );
  const deck = await deckFrame(base);
  return { outer, deck };
}

async function deckFrame(base: string, predicate = 'true'): Promise<Frame> {
  const s = vscodeSession();
  return waitFor(
    async () => {
      for (const f of s.page.frames()) {
        if (f.isDetached() || !f.url().startsWith('http://127.0.0.1') || f.url().includes('cwv=before')) continue;
        if (!decodeURIComponent(new URL(f.url()).pathname).endsWith('/' + base)) continue;
        try {
          // Ready once the bridge got its map: every block is verified or read-only.
          const ok = await f.evaluate(`(() => {
            const blocks = document.querySelectorAll('[data-cw-b]');
            return blocks.length > 0 && document.readyState === 'complete' && (${predicate});
          })()`);
          if (ok) return f;
        } catch {
          /* navigating */
        }
      }
      return null;
    },
    25000,
    `deck frame for ${base}`
  );
}

async function centerOf(frame: Frame, selector: string): Promise<[number, number]> {
  const s = vscodeSession();
  const r = (await frame.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const range = document.createRange();
    range.selectNodeContents(el);
    const rect = range.getClientRects()[0] || el.getBoundingClientRect();
    return [rect.left + Math.min(rect.width - 2, 6), rect.top + rect.height / 2];
  }, selector)) as [number, number] | null;
  assert.ok(r, `${selector} not found`);
  return s.toPage(frame, r![0], r![1]);
}

async function clickIn(frame: Frame, selector: string): Promise<void> {
  const s = vscodeSession();
  const [x, y] = await centerOf(frame, selector);
  await s.page.mouse.move(x, y);
  await s.page.waitForTimeout(60);
  await s.page.mouse.click(x, y);
  await s.page.waitForTimeout(120);
}

async function clickButton(outer: Frame, id: string): Promise<void> {
  const s = vscodeSession();
  const r = (await outer.evaluate((i) => {
    const b = document.getElementById(i)!.getBoundingClientRect();
    return [b.left + b.width / 2, b.top + b.height / 2];
  }, id)) as [number, number];
  const [x, y] = await s.toPage(outer, r[0], r[1]);
  await s.page.mouse.click(x, y);
  await s.page.waitForTimeout(150);
}

describe('HTML editor (real VS Code)', function () {
  this.timeout(90000);

  before(() => copyAssets());

  it('renders in a sandboxed Full HD frame (scaled to fit): modules, fetch, relative assets, localStorage', async () => {
    const { outer, deck } = await openHtml('html/module-fetch.html', corpus('module-fetch.html'));
    await waitFor(async () => deck.evaluate(() => (window as any).__deckLoaded === true), 15000, 'module script ran');
    const info = await deck.evaluate(() => ({
      items: Array.from(document.querySelectorAll('#numbers li')).map((li) => li.textContent),
      storage: document.getElementById('storage')!.textContent,
      img: (document.querySelector('img') as HTMLImageElement).naturalWidth,
      font: getComputedStyle(document.body).fontFamily,
      w: window.innerWidth,
      h: window.innerHeight,
      canReachParent: (() => {
        try {
          return !!(window.parent as any).document;
        } catch {
          return false;
        }
      })(),
    }));
    assert.deepStrictEqual(info.items, ['Revenue: € 4.2 M', 'Costs: € 3.1 M']);
    assert.strictEqual(info.storage, 'storage ok');
    assert.ok(info.img > 0, 'relative image loaded');
    assert.ok(/system-ui/.test(info.font), 'relative stylesheet applied');
    assert.deepStrictEqual([info.w, info.h], [1920, 1080], 'deck window is Full HD');
    assert.strictEqual(info.canReachParent, false, 'deck cannot reach the editor webview');
    // Script-filled text is read-only, static text is editable.
    const flags = await deck.evaluate(() => ({
      storage: document.getElementById('storage')!.hasAttribute('data-cw-ro'),
      headline: document.getElementById('headline')!.hasAttribute('data-cw-ro'),
    }));
    assert.deepStrictEqual(flags, { storage: true, headline: false });
    assert.ok(await outer.evaluate(() => !!document.getElementById('btn-cowork')));
  });

  it('focuses the deck on open so arrow keys navigate right away', async () => {
    const s = vscodeSession();
    const { deck } = await openHtml('html/custom-js-nav.html', corpus('custom-js-nav.html'));
    await waitFor(async () => deck.evaluate(() => document.hasFocus()), 5000, 'deck has focus');
    const before = await deck.evaluate(() => location.hash);
    await s.page.keyboard.press('ArrowRight');
    await waitFor(async () => (await deck.evaluate(() => location.hash)) !== before, 3000, 'arrow key moved to the next slide');
  });

  it('present mode shows the Full HD deck as large as the screen allows', async () => {
    const s = vscodeSession();
    const { outer, deck } = await openHtml('html/demo-deck.html', fs.readFileSync(path.join(REPO_ROOT, 'docs/demo-folder/it-transformation-27/05-chart-tester-presentation.html'), 'utf8'));
    await s.page.waitForTimeout(500);
    const shots = process.env.HTML_SHOTS_DIR;
    if (shots) await s.screenshot(path.join(shots, 'edit.png'));
    await clickButton(outer, 'btn-present');
    await waitFor(async () => outer.evaluate(() => document.body.classList.contains('is-presenting')), 5000, 'presenting');
    await s.page.waitForTimeout(1200);
    if (shots) await s.screenshot(path.join(shots, 'present.png'));
    const geo = await outer.evaluate(() => {
      const st = document.getElementById('cw-stage')!.getBoundingClientRect();
      const fr = document.getElementById('cw-frame-after')!.getBoundingClientRect();
      return { sw: st.width, sh: st.height, fw: fr.width, fh: fr.height };
    });
    const fills = Math.abs(geo.fw - geo.sw) <= 2 || Math.abs(geo.fh - geo.sh) <= 2;
    assert.ok(fills && geo.fw <= geo.sw + 2 && geo.fh <= geo.sh + 2, `frame fits the stage on one side (${JSON.stringify(geo)})`);
    assert.ok(Math.abs(geo.fw / geo.fh - 16 / 9) < 0.01, '16:9 on screen');
    assert.deepStrictEqual(await deck.evaluate(() => [innerWidth, innerHeight]), [1920, 1080], 'deck still sees Full HD');
    await s.page.keyboard.press('Escape');
    await waitFor(async () => outer.evaluate(() => !document.body.classList.contains('is-presenting')), 5000, 'left present mode');
  });

  it('selects an image with a click through the scaled frame', async () => {
    const { outer, deck } = await openHtml('html/module-fetch.html', corpus('module-fetch.html'));
    await waitFor(async () => deck.evaluate(() => (document.querySelector('img') as HTMLImageElement).naturalWidth > 0), 10000, 'image loaded');
    const scale = await outer.evaluate(() => document.getElementById('cw-frame-after')!.getBoundingClientRect().width / 1920);
    assert.ok(scale < 1, `frame is scaled down (${scale})`);
    await clickIn(deck, 'img');
    await waitFor(async () => outer.evaluate(() => !(document.getElementById('btn-replace-image') as HTMLButtonElement).disabled), 3000, 'image selected');
  });

  it('runs CDN libraries like a browser (reveal.js, Chart.js, Tailwind)', async () => {
    const { deck: reveal } = await openHtml('html/reveal-cdn.html', corpus('reveal-cdn.html'));
    await waitFor(async () => reveal.evaluate(() => document.querySelector('.reveal')!.classList.contains('ready')), 20000, 'reveal ready');
    const { deck: chart } = await openHtml('html/chartjs.html', corpus('chartjs.html'));
    await waitFor(async () => chart.evaluate(() => !!(window as any).Chart && (document.getElementById('chart') as HTMLCanvasElement).width > 0), 20000, 'chart drawn');
    // The computed total is an empty <div> in the file: never offered for editing.
    assert.ok(
      await chart.evaluate(() => {
        const el = document.getElementById('total')!;
        const block = el.closest('[data-cw-b]');
        return !block || block.hasAttribute('data-cw-ro');
      }),
      'computed total is not editable'
    );
    const { deck: tw } = await openHtml('html/tailwind-cdn.html', corpus('tailwind-cdn.html'));
    await waitFor(async () => tw.evaluate(() => getComputedStyle(document.querySelector('h1')!).fontSize === '36px'), 20000, 'tailwind styles');
  });

  it('edits text in place and writes only that text; undo restores the file', async () => {
    const s = vscodeSession();
    const src = corpus('one-pager.html');
    const { deck } = await openHtml('html/one-pager.html', src);
    await clickIn(deck, '#ziele h2');
    await s.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
    await s.type(' & Wege');
    await s.press('Escape');
    const text = await s.waitForDocument('html/one-pager.html', (t) => t.includes('Ziele &amp; Wege'), 6000);
    assert.strictEqual(text, src.replace('<h2>1. Ziele</h2>', '<h2>1. Ziele &amp; Wege</h2>'));
    // Typing never reached the deck's own handlers or other text.
    await waitFor(async () => !(await s.isDirty('html/one-pager.html')), 5000, 'auto-saved');
    assert.strictEqual(s.readFile('html/one-pager.html'), text);

    await clickIn(deck, '#ziele h2');
    await s.press(`${MOD}+z`);
    await s.waitForDocument('html/one-pager.html', (t) => t === src, 6000);
  });

  it('keeps editing after a pause on a trailing space (edit ack and auto-save)', async () => {
    const s = vscodeSession();
    const src = corpus('one-pager.html');
    const { deck } = await openHtml('html/one-pager.html', src);
    await clickIn(deck, '#ziele h2');
    await s.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
    // The browser types a trailing space as U+00A0; the file gets a plain space.
    await s.type(' A ');
    await s.waitForDocument('html/one-pager.html', (t) => t.includes('Ziele A </h2>'), 6000);
    await waitFor(async () => !(await s.isDirty('html/one-pager.html')), 5000, 'auto-saved');
    await s.page.waitForTimeout(600);
    assert.ok(
      await deck.evaluate(() => {
        const h = document.querySelector('#ziele h2')!;
        return h.getAttribute('contenteditable') === 'true' && document.activeElement === h;
      }),
      'still editing after the write and the save'
    );
    await s.type('B');
    await s.press('Escape');
    const text = await s.waitForDocument('html/one-pager.html', (t) => t.includes('Ziele A B</h2>'), 6000);
    assert.strictEqual(text, src.replace('<h2>1. Ziele</h2>', '<h2>1. Ziele A B</h2>'));
  });

  it('edit mode: clicks never reach the deck (its own click handlers stay silent)', async () => {
    const src = `<!doctype html>
<html><head><title>t</title></head><body>
<section id="s1"><h2>Title</h2><div id="tab" class="tab">Tab</div><div id="card"><span>Card</span></div>
<label><input id="cb" type="checkbox"> Check</label></section>
<script>
window.__hits = 0;
for (const el of [document.getElementById('tab'), document.getElementById('card'), document.body]) {
  for (const t of ['mousedown', 'pointerdown', 'mouseup', 'click']) el.addEventListener(t, () => window.__hits++);
}
document.addEventListener('click', () => window.__hits++);
</script>
</body></html>
`;
    const { deck } = await openHtml('html/clicks.html', src);
    for (const sel of ['#tab', '#card span', '#s1 h2', '#cb']) await clickIn(deck, sel);
    assert.strictEqual(await deck.evaluate(() => (window as any).__hits), 0);
    assert.strictEqual(await deck.evaluate(() => (document.getElementById('cb') as HTMLInputElement).checked), false);
  });

  it('bold on and off through the toolbar is byte-identical', async () => {
    const s = vscodeSession();
    const src = corpus('scroll-snap.html');
    const { outer, deck } = await openHtml('html/scroll-snap.html', src);
    await clickIn(deck, 'section p');
    await deck.evaluate(() => {
      const p = document.querySelector('section p')!;
      const t = p.firstChild as Text;
      const r = document.createRange();
      r.setStart(t, 0);
      r.setEnd(t, 6);
      const sel = getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await waitFor(async () => outer.evaluate(() => !(document.getElementById('btn-bold') as HTMLButtonElement).disabled), 3000, 'bold enabled');
    await clickButton(outer, 'btn-bold');
    await s.waitForDocument('html/scroll-snap.html', (t) => t.includes('<p><strong>Twelve</strong> roles'), 6000);
    await waitFor(async () => outer.evaluate(() => document.getElementById('btn-bold')!.classList.contains('is-active')), 3000, 'bold active');
    await clickButton(outer, 'btn-bold');
    await s.waitForDocument('html/scroll-snap.html', (t) => t === src, 6000);
  });

  it('reloads after an external change and keeps the slide (hash) position', async () => {
    const s = vscodeSession();
    const src = corpus('custom-js-nav.html');
    const { outer, deck } = await openHtml('html/custom-js-nav.html', src);
    await clickButton(outer, 'btn-mode-interact');
    await deck.evaluate(() => document.getElementById('next')!.click());
    await waitFor(async () => deck.evaluate(() => location.hash === '#2'), 3000, 'slide 2');
    await waitFor(async () => outer.evaluate(() => true), 500, '');
    await s.page.waitForTimeout(300);
    // The counter is written by the deck's script: its block is read-only.
    assert.ok(await deck.evaluate(() => document.getElementById('current')!.closest('[data-cw-b]')!.hasAttribute('data-cw-ro')));
    await s.host(`
      const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === ${JSON.stringify(s.pathOf('html/custom-js-nav.html'))});
      const text = doc.getText();
      const at = text.indexOf('<h2>Timeline</h2>');
      const edit = new vscode.WorkspaceEdit();
      edit.replace(doc.uri, new vscode.Range(doc.positionAt(at + 4), doc.positionAt(at + 12)), 'Zeitplan');
      await vscode.workspace.applyEdit(edit);
    `);
    const reloaded = await deckFrame('custom-js-nav.html', `document.body.textContent.includes('Zeitplan')`);
    await waitFor(async () => reloaded.evaluate(() => location.hash === '#2' && document.querySelector('.slide.active h2')?.textContent === 'Zeitplan'), 5000, 'position restored');
  });

  it('Cowork sends the selected text with its source lines', async () => {
    const s = vscodeSession();
    const { outer, deck } = await openHtml('html/one-pager.html', corpus('one-pager.html'));
    await deck.evaluate(() => {
      const td = Array.from(document.querySelectorAll('caption'))[0];
      const r = document.createRange();
      r.selectNodeContents(td);
      const sel = getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await s.page.waitForTimeout(200);
    await s.host('globalThis.__agentCoworkE2E.lastCoworkQuery = undefined;');
    await clickButton(outer, 'btn-cowork');
    const query = await waitFor(async () => s.host<string | null>('return globalThis.__agentCoworkE2E.lastCoworkQuery ?? null'), 5000, 'cowork query');
    const line = corpus('one-pager.html').split('\n').findIndex((l) => l.includes('<caption>')) + 1;
    assert.ok(query.includes(`one-pager.html:${line}`), query);
    assert.ok(/(Regarding|Zu) "Budget nach Bereich \(in Mio\. €\)":/.test(query), query);
    // The chat opens in the secondary side bar; close it so later suites get the full width.
    await s.host("await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');").catch(() => {});
  });

  it('selecting text shows the floating Cowork button next to it, which sends the selection', async () => {
    const s = vscodeSession();
    const { outer, deck } = await openHtml('html/one-pager.html', corpus('one-pager.html'));
    await deck.evaluate(() => {
      const r = document.createRange();
      r.selectNodeContents(document.querySelector('caption')!);
      const sel = getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await waitFor(async () => outer.evaluate(() => !!document.querySelector('#btn-selection-cowork.is-visible')), 3000, 'floating Cowork button');
    await s.page.waitForTimeout(300); // fade-in slide
    // Anchored just below the selection's end (in editor viewport pixels).
    const [btn, anchor] = await Promise.all([
      outer.evaluate(() => {
        const b = document.getElementById('btn-selection-cowork')!.getBoundingClientRect();
        return { top: b.top, left: b.left };
      }),
      deck.evaluate(() => {
        const rects = getSelection()!.getRangeAt(0).getClientRects();
        const r = rects[rects.length - 1];
        return { bottom: r.bottom, right: r.right };
      }),
    ]);
    const frame = await outer.evaluate(() => {
      const r = document.getElementById('cw-frame-after')!.getBoundingClientRect();
      return { top: r.top, left: r.left, scale: r.width / 1920 };
    });
    assert.ok(Math.abs(btn.top - (frame.top + anchor.bottom * frame.scale + 6)) < 3, `button top ${btn.top}`);
    assert.ok(Math.abs(btn.left - (frame.left + anchor.right * frame.scale + 4)) < 3, `button left ${btn.left}`);

    await s.host('globalThis.__agentCoworkE2E.lastCoworkQuery = undefined;');
    await clickButton(outer, 'btn-selection-cowork');
    const query = await waitFor(async () => s.host<string | null>('return globalThis.__agentCoworkE2E.lastCoworkQuery ?? null'), 5000, 'cowork query');
    const line = corpus('one-pager.html').split('\n').findIndex((l) => l.includes('<caption>')) + 1;
    assert.ok(query.includes(`one-pager.html:${line}`), query);
    assert.ok(/(Regarding|Zu) "Budget nach Bereich \(in Mio\. €\)":/.test(query), query);
    assert.ok(!(await outer.evaluate(() => !!document.querySelector('#btn-selection-cowork.is-visible'))), 'hidden after sending');
    await s.host("await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');").catch(() => {});
  });

  it('clicking a box shows the floating Cowork button next to it, with the box text as context', async () => {
    const s = vscodeSession();
    const { outer, deck } = await openHtml('html/one-pager.html', corpus('one-pager.html'));
    await clickIn(deck, '#ziele h2');
    await waitFor(async () => outer.evaluate(() => !!document.querySelector('#btn-selection-cowork.is-visible')), 3000, 'floating Cowork button');
    // The outline uses the file's tint, like the Markdown editor.
    const primary = await outer.evaluate(() => {
      const hex = document.body.style.getPropertyValue('--primary').trim();
      const n = parseInt(hex.slice(1), 16);
      return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
    });
    assert.strictEqual(await deck.evaluate(() => getComputedStyle(document.querySelector('#ziele h2')!).outlineColor), primary);
    await s.host('globalThis.__agentCoworkE2E.lastCoworkQuery = undefined;');
    await clickButton(outer, 'btn-selection-cowork');
    const query = await waitFor(async () => s.host<string | null>('return globalThis.__agentCoworkE2E.lastCoworkQuery ?? null'), 5000, 'cowork query');
    const line = corpus('one-pager.html').split('\n').findIndex((l) => l.includes('<h2>1. Ziele</h2>')) + 1;
    assert.ok(query.includes(`one-pager.html:${line}`), query);
    assert.ok(/(Regarding|Zu) "1\. Ziele":/.test(query), query);
    await s.host("await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');").catch(() => {});
    // Clicking outside any box hides it.
    await s.press('Escape');
  });

  it('edit mode selects visual boxes for Cowork: Esc climbs from text to its section, a chart canvas on click', async () => {
    const s = vscodeSession();
    const src = corpus('one-pager.html');
    const { outer, deck } = await openHtml('html/one-pager.html', src);
    await clickIn(deck, '#ziele h2');
    await s.press('Escape');
    await waitFor(async () => deck.evaluate(() => document.getElementById('ziele')!.hasAttribute('data-cw-box')), 3000, 'section selected');
    await waitFor(async () => outer.evaluate(() => !!document.querySelector('#btn-selection-cowork.is-visible')), 3000, 'floating Cowork button');
    await s.page.waitForTimeout(300);
    await s.host('globalThis.__agentCoworkE2E.lastCoworkQuery = undefined;');
    await clickButton(outer, 'btn-selection-cowork');
    const query = await waitFor(async () => s.host<string | null>('return globalThis.__agentCoworkE2E.lastCoworkQuery ?? null'), 5000, 'cowork query');
    const lines = src.split('\n');
    const start = lines.findIndex((l) => l.includes('<section id="ziele">')) + 1;
    const end = lines.findIndex((l, i) => i >= start && l.includes('</section>')) + 1;
    assert.ok(query.includes(`one-pager.html:${start}-${end}`), query);
    // A box without its own text is identified by its line range only (no nested content).
    assert.ok(!/Regarding|Zu "/.test(query), query);
    await s.host("await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');").catch(() => {});
    // The file is untouched: boxes are only marked in the served copy.
    assert.strictEqual(s.readFile('html/one-pager.html'), src);

    const { outer: chartOuter, deck: chart } = await openHtml('html/chartjs.html', corpus('chartjs.html'));
    await waitFor(async () => chart.evaluate(() => (document.querySelector('canvas') as HTMLCanvasElement).width > 0), 20000, 'chart drawn');
    await clickIn(chart, 'canvas');
    await waitFor(async () => chart.evaluate(() => document.querySelector('canvas')!.hasAttribute('data-cw-box')), 3000, 'canvas selected');
    await waitFor(async () => chartOuter.evaluate(() => !!document.querySelector('#btn-selection-cowork.is-visible')), 3000, 'floating Cowork button on chart');
    await chartOuter.waitForTimeout(300);
    await s.host('globalThis.__agentCoworkE2E.lastCoworkQuery = undefined;');
    await clickButton(chartOuter, 'btn-selection-cowork');
    const chartQuery = await waitFor(async () => s.host<string | null>('return globalThis.__agentCoworkE2E.lastCoworkQuery ?? null'), 5000, 'chart cowork query');
    const canvasLine = corpus('chartjs.html').split('\n').findIndex((l) => l.includes('<canvas')) + 1;
    assert.strictEqual(chartQuery.trim(), `#file:html/chartjs.html:${canvasLine}`);
    await s.host("await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');").catch(() => {});
  });

  it('Before / After review: reject restores the baseline', async () => {
    const s = vscodeSession();
    const baseline = corpus('scroll-snap.html');
    const after = baseline.replace('Twelve roles', 'Fifteen roles');
    s.writeFile('html/review.html', after);
    await s.host(`
      globalThis.__cwSnapshot = globalThis.__cwSnapshot || vscode.workspace.registerTextDocumentContentProvider('chat-editing-snapshot-text-model', { provideTextDocumentContent: () => globalThis.__cwBaseline });
      globalThis.__cwBaseline = ${JSON.stringify(baseline)};
      await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: 'chat-editing-snapshot-text-model', path: ${JSON.stringify(s.pathOf('html/review.html'))} }));
    `);
    await s.host(`
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(${JSON.stringify(s.pathOf('html/review.html'))}), 'agentCowork.htmlEditor');
    `);
    const { outer } = await frames('html/review.html');
    await waitFor(async () => outer.evaluate(() => !(document.querySelector('.cw-review-group') as HTMLElement).hidden), 8000, 'review mode');
    await clickButton(outer, 'btn-view-split');
    const before = await waitFor(
      async () => s.page.frames().find((f) => f.url().includes('cwv=before')) || null,
      8000,
      'before frame'
    );
    await waitFor(async () => before.evaluate(() => document.body.textContent!.includes('Twelve roles')), 8000, 'before content');
    await clickButton(outer, 'btn-ai-reject');
    await s.waitForDocument('html/review.html', (t) => t === baseline, 6000);
    await waitFor(async () => outer.evaluate(() => (document.querySelector('.cw-review-group') as HTMLElement).hidden), 5000, 'review ended');
  });

  it('opening and closing every corpus file leaves it byte-identical', async () => {
    const s = vscodeSession();
    for (const name of fs.readdirSync(CORPUS).filter((f) => f.endsWith('.html'))) {
      const content = corpus(name);
      await openHtml(`html/inv-${name}`, content);
      await s.page.waitForTimeout(400);
      await s.host(`await vscode.commands.executeCommand('workbench.action.closeAllEditors');`);
      assert.strictEqual(await s.isDirty(`html/inv-${name}`), false, name);
      assert.strictEqual(s.readFile(`html/inv-${name}`), content, name);
    }
  });
});
