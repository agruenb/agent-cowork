import assert from 'assert';
import { JSDOM } from 'jsdom';
import { coworkMessage, parseCoworkMessage, selectionPrompt } from '../src/cowork/request';

describe('Shared Cowork core', () => {
  describe('coworkMessage / parseCoworkMessage', () => {
    it('whole file: no lines, starts a new conversation', () => {
      assert.deepStrictEqual(coworkMessage(), { type: 'cowork' });
      assert.deepStrictEqual(parseCoworkMessage({ type: 'cowork' }), {
        newConversation: true,
        startLine: undefined,
        endLine: undefined,
        prompt: undefined,
      });
    });

    it('lines and prompt continue the chat; a missing end line is the start line', () => {
      const msg = coworkMessage({ startLine: 4, prompt: 'Regarding "x":' });
      assert.deepStrictEqual(msg, { type: 'cowork', startLine: 4, endLine: 4, prompt: 'Regarding "x":' });
      assert.deepStrictEqual(parseCoworkMessage({ ...msg }), { newConversation: false, startLine: 4, endLine: 4, prompt: 'Regarding "x":' });
    });

    it('rejects bad input from the webview', () => {
      const p = parseCoworkMessage({ startLine: '3', endLine: 9, prompt: 'x'.repeat(5000) });
      assert.strictEqual(p.newConversation, true);
      assert.strictEqual(p.startLine, undefined);
      assert.strictEqual(p.prompt!.length, 2000);
    });
  });

  it('selectionPrompt shortens to one line', () => {
    assert.strictEqual(selectionPrompt('  a\n  "b" ', 'Regarding "{0}":'), `Regarding "a 'b'":`);
  });

  describe('floating Cowork button', () => {
    let restore: () => void;
    beforeEach(() => {
      const dom = new JSDOM('<!DOCTYPE html><body></body>');
      const g = globalThis as Record<string, unknown>;
      const prev = { document: g.document, window: g.window };
      g.document = dom.window.document;
      g.window = dom.window;
      restore = () => Object.assign(g, prev);
    });
    afterEach(() => restore());

    it('is created once, anchored below-right of the anchor, and clicks run the action', async () => {
      const { ensureFloatingCoworkButton, positionFloatingCoworkButton, hideFloatingCoworkButton, isFloatingCoworkButtonVisible } =
        await import('../src/webview/coworkButton');
      let clicks = 0;
      const btn = ensureFloatingCoworkButton({ id: 'b', title: 't', onClick: () => clicks++ })!;
      assert.strictEqual(ensureFloatingCoworkButton({ id: 'b', title: 't', onClick: () => clicks++ }), btn);
      assert.strictEqual(btn.textContent, 'Cowork');
      positionFloatingCoworkButton(btn, { top: 100, bottom: 120, left: 50, right: 150 });
      assert.ok(isFloatingCoworkButtonVisible(btn));
      assert.strictEqual(btn.style.top, '126px');
      assert.strictEqual(btn.style.left, '154px');
      btn.click();
      assert.strictEqual(clicks, 1);
      hideFloatingCoworkButton(btn);
      assert.ok(!isFloatingCoworkButtonVisible(btn));
    });
  });
});
