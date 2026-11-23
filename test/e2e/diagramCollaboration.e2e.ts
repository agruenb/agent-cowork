/* eslint-disable */
/**
 * Visual diagram collaboration in real VS Code: select diagram elements with the mouse,
 * ask the agent (chat pre-fill holds the right file lines and labels), and edit in place.
 */
import assert from 'assert';
import type { Frame } from 'playwright-core';
import { vscodeSession } from './setup';

const DOC = [
  '# Roadmap',
  '',
  'Intro text.',
  '',
  '```mermaid',
  'flowchart LR',
  '  A[Cloud Migration] --> B[Vendor Selection]',
  '  B --> C[Rollout]',
  '```',
  '',
].join('\n');

describe('Diagram collaboration (real VS Code)', function () {
  this.timeout(60000);

  /** Page coordinates of the center of a diagram element. */
  async function centerOf(frame: Frame, selector: string): Promise<[number, number]> {
    const s = vscodeSession();
    const rect = (await frame.evaluate((sel) => {
      const el = document.querySelector(sel) as Element | null;
      if (!el) return null;
      el.scrollIntoView?.({ block: 'center' });
      const r = el.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    }, selector)) as [number, number] | null;
    assert.ok(rect, `element ${selector} not found`);
    return s.toPage(frame, rect![0], rect![1]);
  }

  /** Hovering a diagram slides it below its bars: hover its block and let it settle. */
  async function hoverBlock(frame: Frame, selector: string) {
    const s = vscodeSession();
    const block = await frame.evaluate((sel) => {
      const el = document.querySelector(sel);
      const w = el?.closest('.code-block-wrapper.is-mermaid-block') as HTMLElement | null;
      if (!w) return null;
      const r = w.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    }, selector);
    if (block) {
      const [bx, by] = await s.toPage(frame, block[0], block[1]);
      await s.waitForHitTestable(frame, bx, by);
      await s.page.mouse.move(bx, by);
      await s.page.waitForTimeout(250);
    }
  }

  async function click(frame: Frame, selector: string, modifiers: string[] = []) {
    const s = vscodeSession();
    await hoverBlock(frame, selector);
    const [x, y] = await centerOf(frame, selector);
    for (const m of modifiers) await s.page.keyboard.down(m);
    await s.clickInFrame(frame, x, y);
    for (const m of modifiers) await s.page.keyboard.up(m);
    await s.page.waitForTimeout(80);
  }

  it('select two nodes → Cowork pre-fills absolute lines and labels', async () => {
    const s = vscodeSession();
    const frame = await s.freshDocument('diagram-ask.md', DOC);
    await frame.waitForSelector('[data-mm-key="node:A"]');

    await click(frame, '[data-mm-key="node:A"]');
    await click(frame, '[data-mm-key="node:B"]', ['Shift']);
    const count = await frame.evaluate(() => document.querySelectorAll('.is-mm-selected[data-mm-kind="node"]').length);
    assert.strictEqual(count, 2);

    await s.host('globalThis.__agentCoworkE2E.lastCoworkQuery = undefined;');
    await click(frame, '.mm-chip [data-mm-action="ask"]');
    let query: string | null = null;
    for (let i = 0; i < 40 && !query; i++) {
      query = await s.host<string | null>('return globalThis.__agentCoworkE2E.lastCoworkQuery ?? null;');
      if (!query) await s.page.waitForTimeout(100);
    }
    assert.ok(query, 'chat was pre-filled');
    assert.match(query!, /#file:diagram-ask\.md:7 /);
    assert.match(query!, /"Cloud Migration"/);
    assert.match(query!, /"Vendor Selection"/);

    // Nothing was written into the file
    assert.strictEqual(await s.documentText('diagram-ask.md'), DOC);
    await s.page.keyboard.press('Escape').catch(() => {});
    // Close the chat again so later suites get the full editor width (toolbar not collapsed)
    await s.host("await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');").catch(() => {});
  });

  it('double-click renames a node with a minimal source patch', async () => {
    const s = vscodeSession();
    const frame = await s.freshDocument('diagram-rename.md', DOC);
    await frame.waitForSelector('[data-mm-key="node:C"]');
    const [x, y] = await centerOf(frame, '[data-mm-key="node:C"]');
    await s.waitForHitTestable(frame, x, y);
    await s.page.mouse.dblclick(x, y);
    await frame.waitForSelector('.mm-inline-editor', { timeout: 3000 });
    await s.page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await s.type('Go live');
    await s.press('Enter');
    const text = await s.waitForDocument('diagram-rename.md', (t) => t.includes('Go live'));
    assert.strictEqual(text, DOC.replace('C[Rollout]', 'C[Go live]'));
  });

  it('Delete removes the selected node and its arrows', async () => {
    const s = vscodeSession();
    const frame = await s.freshDocument('diagram-delete.md', DOC);
    await frame.waitForSelector('[data-mm-key="node:C"]');
    await click(frame, '[data-mm-key="node:C"]');
    await s.press('Delete');
    const text = await s.waitForDocument('diagram-delete.md', (t) => !t.includes('Rollout'));
    assert.strictEqual(text, DOC.replace('  B --> C[Rollout]\n', ''));
  });

  it('"+" handle adds a connected step and opens rename', async () => {
    const s = vscodeSession();
    const frame = await s.freshDocument('diagram-add.md', DOC);
    await frame.waitForSelector('[data-mm-key="node:C"]');
    await click(frame, '[data-mm-key="node:C"]');
    await frame.waitForSelector('.mm-handle');
    await click(frame, '.mm-handle circle');
    await frame.waitForSelector('.mm-inline-editor', { timeout: 3000 });
    await s.page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await s.type('Hypercare');
    await s.press('Enter');
    const text = await s.waitForDocument('diagram-add.md', (t) => t.includes('Hypercare'));
    assert.strictEqual(text, DOC.replace('  B --> C[Rollout]\n', '  B --> C[Rollout]\n  C --> N1[Hypercare]\n'));
  });

  it('dragging a kanban card onto another column moves it', async () => {
    const s = vscodeSession();
    const board = ['# Board', '', '```mermaid', 'kanban', '  Todo', '    t1[Write spec]', '    t2[Review]', '  Done', '    t3[Kickoff]', '```', ''].join('\n');
    const frame = await s.freshDocument('diagram-kanban.md', board);
    await frame.waitForSelector('[data-mm-role="card"]');
    await hoverBlock(frame, '[data-mm-role="card"]');
    const [x1, y1] = await centerOf(frame, '[data-mm-role="card"][data-mm-label="Write spec"]');
    const [x2, y2] = await centerOf(frame, '[data-mm-role="column"][data-mm-label="Done"] > rect');
    await s.waitForHitTestable(frame, x1, y1);
    await s.page.mouse.move(x1, y1);
    await s.page.mouse.down();
    for (let i = 1; i <= 8; i++) {
      await s.page.mouse.move(x1 + ((x2 - x1) * i) / 8, y1 + ((y2 + 40 - y1) * i) / 8);
      await s.page.waitForTimeout(20);
    }
    await s.page.mouse.up();
    const text = await s.waitForDocument('diagram-kanban.md', (t) => t.indexOf('Write spec') > t.indexOf('Done'));
    assert.strictEqual(text, ['# Board', '', '```mermaid', 'kanban', '  Todo', '    t2[Review]', '  Done', '    t3[Kickoff]', '    t1[Write spec]', '```', ''].join('\n'));
  });
  it('maximize fills the editor, keeps the diagram interactive and Escape restores it', async () => {
    const s = vscodeSession();
    const frame = await s.freshDocument('diagram-max.md', DOC);
    await frame.waitForSelector('[data-mm-key="node:A"]');
    assert.strictEqual(await frame.evaluate(() => document.querySelector('.mermaid-ask-btn')!.textContent!.trim()), 'Cowork');

    await hoverBlock(frame, '[data-mm-key="node:A"]');
    const before = await frame.evaluate(() => {
      const r = document.querySelector('[data-mm-key="node:A"]')!.getBoundingClientRect();
      return { nodeW: r.width, y: document.querySelector('.document-viewport')!.scrollTop };
    });
    await click(frame, '.mermaid-maximize-btn');
    await s.page.waitForTimeout(250); // let the camera transition settle
    const max = await frame.evaluate(() => {
      const w = document.querySelector('.code-block-wrapper.is-mm-maximized') as HTMLElement | null;
      if (!w) return null;
      const r = w.getBoundingClientRect();
      const p = w.querySelector('.mermaid-preview') as HTMLElement;
      const pr = p.getBoundingClientRect();
      // The drawn diagram (not the SVG box, which stretches to the preview) fills the free area
      // along its limiting dimension (preview padding is 20/24px)
      const rects = Array.from(p.querySelectorAll('[data-mm-kind]')).map((el) => el.getBoundingClientRect());
      const cw = Math.max(...rects.map((b) => b.right)) - Math.min(...rects.map((b) => b.left));
      const ch = Math.max(...rects.map((b) => b.bottom)) - Math.min(...rects.map((b) => b.top));
      const fill = Math.max(cw / (pr.width - 40), ch / (pr.height - 48));
      return { wFrac: r.width / innerWidth, hFrac: r.height / innerHeight, fill, nodeW: document.querySelector('[data-mm-key="node:A"]')!.getBoundingClientRect().width };
    });
    assert.ok(max, 'block is maximized');
    assert.ok(max!.wFrac > 0.9 && max!.hFrac > 0.9, `covers the editor (${max!.wFrac.toFixed(2)} x ${max!.hFrac.toFixed(2)})`);
    assert.ok(max!.nodeW > before.nodeW, `diagram fitted larger (${before.nodeW} → ${max!.nodeW})`);
    assert.ok(max!.fill > 0.75 && max!.fill <= 1.01, `diagram fills the maximized area (${max!.fill.toFixed(2)})`);

    // Elements stay selectable above the editor toolbar
    await click(frame, '[data-mm-key="node:B"]');
    assert.ok(await frame.evaluate(() => !!document.querySelector('.is-mm-selected[data-mm-key="node:B"]')));

    await s.press('Escape'); // clears the selection
    assert.ok(await frame.evaluate(() => !!document.querySelector('.is-mm-maximized')), 'first Escape keeps it maximized');
    await s.press('Escape');
    await frame.waitForFunction(() => !document.querySelector('.is-mm-maximized'));
    await s.page.waitForTimeout(250);
    await hoverBlock(frame, '[data-mm-key="node:A"]');
    const after = await frame.evaluate(() => ({
      nodeW: document.querySelector('[data-mm-key="node:A"]')!.getBoundingClientRect().width,
      backdrop: !!document.querySelector('.mm-maximize-backdrop'),
    }));
    assert.ok(Math.abs(after.nodeW - before.nodeW) < 1, 'camera restored');
    assert.ok(!after.backdrop);
    assert.strictEqual(await s.documentText('diagram-max.md'), DOC);
  });

  it('notes: noted elements carry a badge and the note is edited in the panel', async () => {
    const s = vscodeSession();
    // Top-down so node and panel are on screen for the screenshot
    const base = DOC.replace('flowchart LR', 'flowchart TD');
    const noted = base.replace('  B --> C[Rollout]', '  %% Needs budget sign-off\n  B --> C[Rollout]');
    const frame = await s.freshDocument('diagram-note.md', noted);
    await frame.waitForSelector('[data-mm-key="node:C"] .mm-note-badge');
    const badge = await frame.evaluate(() => {
      const node = document.querySelector('[data-mm-key="node:C"]')!.getBoundingClientRect();
      const b = document.querySelector('.mm-note-badge')!.getBoundingClientRect();
      return { count: document.querySelectorAll('.mm-note-badge').length, nearTopRight: Math.abs(b.right - node.right) < 16 && Math.abs(b.top - node.top) < 16 };
    });
    assert.strictEqual(badge.count, 1, 'only the noted element is marked');
    assert.ok(badge.nearTopRight, 'badge sits on the top-right corner of the node');

    await click(frame, '[data-mm-key="node:C"]');
    await s.page.waitForTimeout(150);
    const panel = await frame.evaluate(() => {
      const chip = document.querySelector('.mm-chip')!;
      const actions = Array.from(chip.querySelectorAll('[data-mm-action]')).map((b) => b.getAttribute('data-mm-action'));
      return { actions, note: (chip.querySelector('.mm-chip-note-input') as HTMLInputElement | null)?.value };
    });
    assert.strictEqual(panel.actions[panel.actions.length - 1], 'ask', 'Cowork sits at the right end');
    assert.ok(!panel.actions.includes('add') && !panel.actions.includes('clear'));
    assert.strictEqual(panel.note, 'Needs budget sign-off', 'the note is part of the panel');
    const area = (await frame.evaluate(() => {
      const c = document.querySelector('.mm-chip')!.getBoundingClientRect();
      const n = document.querySelector('[data-mm-key="node:C"]')!.getBoundingClientRect();
      return [Math.min(c.left, n.left) - 30, Math.min(c.top, n.top) - 30, Math.max(c.right, n.right) + 30, Math.max(c.bottom, n.bottom) + 30];
    })) as number[];
    const [x0, y0] = await s.toPage(frame, area[0], area[1]);
    const [x1, y1] = await s.toPage(frame, area[2], area[3]);
    await s.page.screenshot({ path: 'test-results/e2e/diagram-note.png', clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } });

    await click(frame, '.mm-chip-note-input');
    await s.page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await s.type('Budget approved');
    await s.press('Enter');
    const text = await s.waitForDocument('diagram-note.md', (t) => t.includes('Budget approved'));
    assert.strictEqual(text, base.replace('  B --> C[Rollout]', '  %% Budget approved\n  B --> C[Rollout]'));
  });

  it('rendered diagram is a quiet white card whose controls appear on hover', async () => {
    const s = vscodeSession();
    const frame = await s.freshDocument('diagram-chrome.md', DOC);
    await frame.waitForSelector('[data-mm-key="node:A"]');
    const chrome = () =>
      frame.evaluate(() => {
        const w = document.querySelector('.code-block-wrapper.is-mermaid-block') as HTMLElement;
        const header = w.querySelector('.code-block-header') as HTMLElement;
        const preview = w.querySelector('.mermaid-preview') as HTMLElement;
        const svg = preview.querySelector('svg')!.getBoundingClientRect();
        const wr = w.getBoundingClientRect();
        return {
          wrapperBg: getComputedStyle(w).backgroundColor,
          previewBg: getComputedStyle(preview).backgroundColor,
          border: getComputedStyle(w).borderTopStyle,
          header: Number(getComputedStyle(header).opacity),
          bar: !!w.querySelector(':scope > .mm-chip'),
          cardH: wr.height,
          previewTop: preview.getBoundingClientRect().top - wr.top,
          barsBottom: header.getBoundingClientRect().bottom - wr.top,
          svgTop: svg.top - wr.top,
          svgBottom: svg.bottom - wr.top,
          svgH: svg.height,
        };
      });

    // Move away from the block first so nothing is hovered
    const [ox, oy] = await centerOf(frame, 'h1');
    await s.page.mouse.move(ox, oy);
    await s.page.waitForTimeout(300);
    const idle = await chrome();
    assert.strictEqual(idle.wrapperBg, 'rgb(255, 255, 255)', 'card is white');
    assert.strictEqual(idle.previewBg, 'rgb(255, 255, 255)', 'diagram area is white');
    assert.strictEqual(idle.border, 'solid', 'card keeps its outline');
    assert.strictEqual(idle.header, 0, 'header hidden');
    assert.ok(!idle.bar, 'no selection bar between header and diagram');
    assert.ok(idle.previewTop <= 1, `diagram area starts at the top of the card (${idle.previewTop}px)`);
    await (await frame.$('.code-block-wrapper.is-mermaid-block'))!.screenshot({ path: 'test-results/e2e/diagram-chrome-idle.png' });

    const [hx, hy] = await centerOf(frame, '.mermaid-preview');
    await s.waitForHitTestable(frame, hx, hy);
    await s.page.mouse.move(hx, hy);
    await s.page.waitForTimeout(400);
    const hover = await chrome();
    assert.strictEqual(hover.header, 1, 'header shown on hover');
    assert.strictEqual(hover.cardH, idle.cardH, 'card height never changes');
    assert.ok(hover.svgTop >= hover.barsBottom, `diagram slides below the header (${hover.svgTop} >= ${hover.barsBottom})`);
    await (await frame.$('.code-block-wrapper.is-mermaid-block'))!.screenshot({ path: 'test-results/e2e/diagram-chrome-hover.png' });

    // Selecting an element opens the edit panel inside the diagram, right above it
    await click(frame, '[data-mm-key="node:B"]');
    await s.page.waitForTimeout(200);
    const panel = await frame.evaluate(() => {
      const chip = document.querySelector('.mm-chip') as HTMLElement | null;
      if (!chip) return null;
      const c = chip.getBoundingClientRect();
      const n = document.querySelector('[data-mm-key="node:B"]')!.getBoundingClientRect();
      const p = chip.closest('.mermaid-preview')!.getBoundingClientRect();
      return {
        inPreview: !!chip.closest('.mermaid-preview'),
        inside: c.left >= p.left - 1 && c.right <= p.right + 1 && c.top >= p.top - 1 && c.bottom <= p.bottom + 1,
        above: c.bottom <= n.top + 1,
        below: c.top >= n.bottom - 1,
        centered: Math.abs((c.left + c.right) / 2 - (n.left + n.right) / 2),
        geo: [c.top, c.bottom, n.top, n.bottom, p.top, p.bottom].map(Math.round),
        buttons: Array.from(chip.querySelectorAll('[data-mm-action]')).map((b) => b.getAttribute('data-mm-action')),
      };
    });
    assert.ok(panel, 'edit panel shown');
    assert.ok(panel!.inPreview && panel!.inside, 'panel lives inside the diagram viewport');
    assert.ok(panel!.above || panel!.below, `panel does not cover the selected element ${JSON.stringify(panel)}`);
    assert.ok(panel!.centered < 40 || !panel!.above, `panel is centered on the element (${panel!.centered}px off)`);
    assert.ok(panel!.buttons.includes('ask') && panel!.buttons.includes('delete'), 'panel carries the actions');
    await (await frame.$('.code-block-wrapper.is-mermaid-block'))!.screenshot({ path: 'test-results/e2e/diagram-panel.png' });
    await s.press('Escape');
    assert.ok(hover.svgBottom <= hover.cardH, 'diagram stays inside the card');
    assert.ok(hover.svgH <= idle.svgH, 'diagram scales down (or keeps its size) while the header shows');

    // Full screen: only Cowork and restore, at the right edge, and no delete button
    await click(frame, '.mermaid-maximize-btn');
    await s.page.waitForTimeout(250);
    const max = await frame.evaluate(() => {
      const w = document.querySelector('.code-block-wrapper.is-mm-maximized') as HTMLElement;
      const header = w.querySelector('.code-block-header') as HTMLElement;
      const visible = Array.from(header.children)
        .filter((el) => getComputedStyle(el).display !== 'none')
        .map((el) => (el as HTMLElement).className.split(' ')[0]);
      const hr = header.getBoundingClientRect();
      const restore = header.querySelector('.mermaid-maximize-btn')!.getBoundingClientRect();
      const del = document.querySelector('.editor-block-container:has(.is-mm-maximized) > .block-delete-btn');
      return {
        visible,
        rightGap: hr.right - restore.right,
        deleteShown: !!del && getComputedStyle(del).display !== 'none',
      };
    });
    assert.deepStrictEqual(max.visible, ['mermaid-ask-btn', 'mermaid-maximize-btn']);
    assert.ok(max.rightGap <= 12, `restore button sits at the right edge (${max.rightGap}px)`);
    assert.ok(!max.deleteShown, 'no delete button in full screen');
    await (await frame.$('.code-block-wrapper.is-mermaid-block'))!.screenshot({ path: 'test-results/e2e/diagram-chrome-max.png' });
    await click(frame, '.mermaid-maximize-btn');
    for (let i = 0; i < 20 && (await frame.evaluate(() => !!document.querySelector('.is-mm-maximized'))); i++) {
      await s.page.waitForTimeout(50);
    }
    assert.ok(!(await frame.evaluate(() => !!document.querySelector('.is-mm-maximized'))), 'restored');
  });
});
