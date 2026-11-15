/* eslint-disable */
/**
 * VS Code lifecycle scenarios: autosave echoes, external edits (e.g. by an agent),
 * raw-mode switches and the same file in two editor groups.
 */
import assert from 'assert';
import { vscodeSession, corpusFile } from './setup';

describe('Editor lifecycle (real VS Code)', function () {
  this.timeout(60000);

  it('typing with autosave on keeps the caret and does not re-render when the save echoes back', async () => {
    const s = vscodeSession();
    const md = corpusFile('long_checklist.md');
    const frame = await s.freshDocument('long_checklist.md', md);
    await s.watchRebuilds(frame);
    await s.clickLine(frame, 150, 'end');
    await s.type(' abc');
    await s.page.waitForTimeout(2200); // autosave delay (1 s) + echo
    assert.strictEqual(await s.isDirty('long_checklist.md'), false, 'autosave should have saved');
    assert.strictEqual(await s.rebuildCount(frame), 0, 'the saved-text echo must not re-render');
    assert.strictEqual((await s.caret(frame)).line, 150, 'caret stays on the edited line');
    await s.type('d');
    const t = await s.waitForDocument('long_checklist.md', (x) => x.includes(' abcd'), 3000);
    assert.ok(s.readFile('long_checklist.md').includes(' abc'), 'saved to disk');
    assert.strictEqual(t.split('\n')[149].endsWith(' abcd'), true, 'typing continues where the caret was');
  });

  it('a change written to disk by another program (e.g. an agent) shows up in the editor', async () => {
    const s = vscodeSession();
    const md = '# Notes\n\n- [ ] first\n';
    const frame = await s.freshDocument('agent.md', md);
    s.writeFile('agent.md', md + '- [ ] added by agent\n');
    await s.waitForDocument('agent.md', (t) => t.includes('added by agent'), 8000);
    await s.page.waitForTimeout(500);
    const text = await frame.evaluate(() => document.getElementById('editor')!.textContent || '');
    assert.ok(text.includes('added by agent'), 'external change must be rendered');
  });

  it('switching to raw mode and back does not change the document', async () => {
    const s = vscodeSession();
    const md = corpusFile('markdown-parser-breaker.md');
    const frame = await s.freshDocument('breaker.md', md);
    const isRaw = () => frame.evaluate(() => getComputedStyle(document.getElementById('raw-textarea')!).display !== 'none');
    await frame.click('#btn-toggle-raw');
    await s.page.waitForTimeout(400);
    assert.strictEqual(await isRaw(), true, 'entered raw mode');
    await frame.click('#btn-view-formatted');
    await s.page.waitForTimeout(400);
    assert.strictEqual(await isRaw(), false, 'back in formatted mode');
    assert.strictEqual(await s.settle('breaker.md'), md);
  });

  it('the same file open in two groups: typing in one updates the other without touching its caret', async () => {
    const s = vscodeSession();
    const md = '# Shared\n\n- [ ] one\n- [ ] two\n- [ ] three\n';
    await s.freshDocument('shared.md', md);
    await s.openFile('shared.md', { column: 2 });
    await s.page.waitForTimeout(800);
    const frames = (await s.editorFrames()).filter((f) => f.file === 'shared.md' && f.visible);
    assert.strictEqual(frames.length, 2, 'two visible editors');
    const [left, right] = frames.map((f) => f.frame);
    await s.clickLine(right, 5, 'end');
    await s.clickLine(left, 3, 'end');
    await s.type(' edited');
    await s.waitForDocument('shared.md', (t) => t.includes('one edited'), 3000);
    await s.page.waitForTimeout(600);
    const rightText = await right.evaluate(() => document.getElementById('editor')!.textContent || '');
    assert.ok(rightText.includes('one edited'), 'other group shows the edit');
    assert.strictEqual((await s.caret(left)).line, 3, 'caret stays in the group being typed in');
  });
});
