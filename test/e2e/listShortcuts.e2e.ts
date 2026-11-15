/* eslint-disable */
/**
 * Markdown list shortcuts typed into the visual editor in real VS Code.
 */
import assert from 'assert';
import { vscodeSession } from './setup';

describe('List shortcuts (real VS Code)', function () {
  this.timeout(60000);

  async function typeAfterLine(line: number, keys: string) {
    const s = vscodeSession();
    const frame = await s.freshDocument('lists.md', '# Title\n\nHello\n');
    await s.clickLine(frame, line);
    await s.press('Enter');
    await s.type(keys);
    return { s, frame };
  }

  it('"- " starts a bullet list', async () => {
    const { s, frame } = await typeAfterLine(3, '- first');
    await s.press('Enter');
    await s.type('second');
    const text = await s.waitForDocument('lists.md', (t) => t.includes('second'));
    assert.strictEqual(text, '# Title\n\nHello\n\n- first\n- second\n');
    const items = await frame.evaluate(() => document.querySelectorAll('#editor > ul.bullet-list > li').length);
    assert.strictEqual(items, 2);
  });

  it('"1. " starts a numbered list', async () => {
    const { s } = await typeAfterLine(3, '1. first');
    await s.press('Enter');
    await s.type('second');
    const text = await s.waitForDocument('lists.md', (t) => t.includes('second'));
    assert.strictEqual(text, '# Title\n\nHello\n\n1. first\n2. second\n');
  });

  it('"- [ ] " starts a task list', async () => {
    const { s } = await typeAfterLine(3, '- [ ] todo');
    const text = await s.waitForDocument('lists.md', (t) => t.includes('todo'));
    assert.strictEqual(text, '# Title\n\nHello\n\n- [ ] todo\n');
  });

  it('a dash in the middle of a line stays text', async () => {
    const { s } = await typeAfterLine(3, 'a - b');
    const text = await s.waitForDocument('lists.md', (t) => t.includes('a - b'));
    assert.strictEqual(text, '# Title\n\nHello\n\na - b\n');
  });
});
