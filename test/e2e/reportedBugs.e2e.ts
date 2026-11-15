/* eslint-disable */
/**
 * Regression tests for bugs reported from day-to-day use, reproduced in real VS Code.
 */
import assert from 'assert';
import { vscodeSession, corpusFile } from './setup';

describe('Reported bugs (real VS Code)', function () {
  this.timeout(60000);

  describe('Bug B: first click on the last line jumps the caret to the start', () => {
    it('first click into a visible but inactive editor group keeps the clicked line', async () => {
      const s = vscodeSession();
      const md = corpusFile('long_checklist.md');
      await s.freshDocument('long_checklist.md', md);
      s.writeFile('other.md', '# Other\n\nSome text.\n');
      await s.openFile('other.md', { column: 'beside' });
      await s.page.waitForTimeout(600);

      const left = (await s.editorFrames()).find((f) => f.file === 'long_checklist.md' && f.visible)!.frame;
      const lastTask = Math.max(...(await s.lines(left)).filter((l) => l.kind === 'task' && !l.empty && l.line < 287).map((l) => l.line));
      await s.watchRebuilds(left);
      await s.clickLine(left, lastTask);
      await s.page.waitForTimeout(800);

      const caret = await s.caret(left);
      const rebuilds = await s.rebuildCount(left);
      const detail = `caret=${JSON.stringify(caret)} rebuilds=${rebuilds} active=${await s.page.evaluate(() => document.activeElement?.className)}`;
      assert.strictEqual(rebuilds, 0, `activating the editor must not re-render the document (${detail})`);
      assert.strictEqual(caret.line, lastTask, `caret must stay on the clicked line (${detail})`);
      assert.strictEqual(await s.documentText('long_checklist.md'), md, 'document must be unchanged');
    });

    it('switching to another tab and back does not re-render or lose the caret', async () => {
      const s = vscodeSession();
      const md = corpusFile('long_checklist.md');
      let frame = await s.freshDocument('long_checklist.md', md);
      s.writeFile('other.md', '# Other\n');
      await s.clickLine(frame, 20);
      await s.page.waitForTimeout(300);
      assert.strictEqual((await s.caret(frame)).line, 20);
      await s.watchRebuilds(frame);

      await s.openFile('other.md');
      await s.page.waitForTimeout(400);
      frame = await s.openFile('long_checklist.md');
      await s.page.waitForTimeout(600);

      assert.strictEqual(await s.rebuildCount(frame), 0, 'returning to the tab must not re-render');
      await s.clickLine(frame, 280);
      await s.page.waitForTimeout(400);
      assert.strictEqual((await s.caret(frame)).line, 280);
    });

    it('first click right after opening a long file lands on the clicked line', async () => {
      const s = vscodeSession();
      const md = corpusFile('long_checklist.md');
      const frame = await s.freshDocument('long_checklist.md', md);
      await s.clickLine(frame, 285);
      await s.page.waitForTimeout(800);
      assert.strictEqual((await s.caret(frame)).line, 285);
    });
  });

  describe('Bug A: empty checkbox at the end of long_checklist.md cannot be deleted', () => {
    const emptyTaskLine = (md: string) => md.split('\n').findIndex((l) => /^- \[ \] ?$/.test(l)) + 1;

    for (const where of ['end', 'start', 'margin'] as const) {
      it(`Backspace after clicking the empty task (${where}) removes the checkbox`, async () => {
        const s = vscodeSession();
        const md = corpusFile('long_checklist.md');
        const line = emptyTaskLine(md);
        assert.ok(line > 0);
        const frame = await s.freshDocument('long_checklist.md', md);
        await s.clickLine(frame, line, where);
        await s.page.waitForTimeout(200);
        await s.press('Backspace');
        const after = await s.waitForDocument('long_checklist.md', (t) => t !== md, 3000).catch(() => md);
        assert.ok(!/^- \[ \] ?$/m.test(after), `empty task must be gone, document tail: ${JSON.stringify(after.slice(-40))}`);
      });
    }

    it('deleting the text of a task and pressing Backspace once more removes the checkbox', async () => {
      const s = vscodeSession();
      const md = '# List\n\n- [ ] alpha\n- [ ] ab\n- [ ] gamma\n';
      const frame = await s.freshDocument('tasks.md', md);
      await s.clickLine(frame, 4, 'end');
      await s.press('Backspace', 3);
      const after = await s.waitForDocument('tasks.md', (t) => !t.includes('[ ] ab') && !t.includes('- [ ] \n- [ ] gamma'), 3000).catch(async () => s.documentText('tasks.md'));
      assert.ok(!after.includes('- [ ] ab'), `text removed: ${JSON.stringify(after)}`);
      assert.ok(!/^- \[ \] ?$/m.test(after), `checkbox must be removed: ${JSON.stringify(after)}`);
    });
  });
});
