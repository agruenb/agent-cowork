/**
 * Fast jsdom regressions for bugs found by the real-VS Code suite (test/e2e).
 * The e2e tests prove the behaviour with real clicks; these pin the logic down cheaply.
 */
import assert from 'assert';
import { JSDOM } from 'jsdom';
import { markdownToHtml } from '../src/markdown/parser';
import { domToMarkdown } from '../src/markdown/serializer';
import { state } from '../src/webview/editorState';
import { setContentFormatted, clearAiDiff } from '../src/webview/markdownEditor';
import { handleBlockquoteBackspace, handleTaskCheckboxBackspace } from '../src/webview/keyboardGuards';

describe('Real-world regressions', () => {
  let dom: JSDOM;
  let document: Document;
  let editor: HTMLElement;

  beforeEach(() => {
    dom = new JSDOM(`<!DOCTYPE html><html><body>
      <div class="toolbar"></div>
      <div id="editor" contenteditable="true"></div>
      <textarea id="raw-textarea" style="display:none"></textarea>
    </body></html>`);
    document = dom.window.document;
    const g = globalThis as any;
    g.window = dom.window;
    g.document = document;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.HTMLInputElement = dom.window.HTMLInputElement;
    g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
    editor = document.getElementById('editor')!;
    state.isRawMode = false;
    state.isReviewMode = false;
    state.isCanvasDirty = false;
    state.isInternalChange = false;
    state.currentMarkdown = '';
    state.hasParseError = false;
  });

  function setCaret(node: Node, offset: number): void {
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    const sel = dom.window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function backspace(): KeyboardEvent {
    return new dom.window.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }) as unknown as KeyboardEvent;
  }

  describe('editor re-activation (caret jumped to the start on first click)', () => {
    it('clearAiDiff with unchanged text outside review mode does not re-render', () => {
      const md = '# Title\n\n- [ ] one\n- [ ] two\n';
      setContentFormatted(md);
      const firstItem = editor.querySelector('li')!;
      clearAiDiff(md);
      assert.strictEqual(editor.querySelector('li'), firstItem, 'DOM nodes must survive (selection lives on them)');
    });

    it('clearAiDiff with CRLF-only differences does not re-render', () => {
      setContentFormatted('# Title\n\ntext\n');
      const p = editor.querySelector('p')!;
      clearAiDiff('# Title\r\n\r\ntext\r\n');
      assert.strictEqual(editor.querySelector('p'), p);
    });

    it('clearAiDiff still re-renders when the text really changed', () => {
      setContentFormatted('# Title\n\nold\n');
      clearAiDiff('# Title\n\nnew\n');
      assert.ok(editor.textContent!.includes('new'));
    });

    it('clearAiDiff still leaves review mode and re-renders the clean text', () => {
      setContentFormatted('# Title\n\ntext\n');
      state.isReviewMode = true;
      const p = editor.querySelector('p')!;
      clearAiDiff('# Title\n\ntext\n');
      assert.strictEqual(state.isReviewMode, false);
      assert.notStrictEqual(editor.querySelector('p'), p);
    });
  });

  describe('checkbox that could not be deleted (task list right after a table)', () => {
    it('removes the checkbox when the caret rests directly on the list element', () => {
      setContentFormatted('| a | b |\n| --- | --- |\n| 1 | 2 |\n\n- [ ] \n');
      const ul = editor.querySelector('ul.task-list')!;
      setCaret(ul, 0);
      const handled = handleTaskCheckboxBackspace(backspace(), editor, () => {});
      assert.strictEqual(handled, true);
      assert.ok(!/\[ \]/.test(domToMarkdown(editor)), domToMarkdown(editor));
    });

    it('removes the checkbox when the caret sits after an empty content span', () => {
      setContentFormatted('- [ ] \n');
      const li = editor.querySelector('li')!;
      setCaret(li, li.childNodes.length);
      assert.strictEqual(handleTaskCheckboxBackspace(backspace(), editor, () => {}), true);
      assert.ok(!/\[ \]/.test(domToMarkdown(editor)));
    });

    it('does not treat a caret after real text as adjacent to the checkbox', () => {
      setContentFormatted('- [ ] keep me\n');
      const li = editor.querySelector('li')!;
      setCaret(li, li.childNodes.length);
      assert.strictEqual(handleTaskCheckboxBackspace(backspace(), editor, () => {}), false);
    });
  });

  describe('Backspace at the start of a quote', () => {
    it('turns a quote into paragraphs', () => {
      setContentFormatted('Intro\n\n> first\n> second\n');
      const p = editor.querySelector('blockquote p')!;
      setCaret(p.firstChild!, 0);
      assert.strictEqual(handleBlockquoteBackspace(backspace(), editor, () => {}), true);
      assert.strictEqual(domToMarkdown(editor).trim(), 'Intro\n\nfirst\n\nsecond');
    });

    it('does nothing when the caret is not at the start', () => {
      setContentFormatted('> quoted text\n');
      const p = editor.querySelector('blockquote p')!;
      setCaret(p.firstChild!, 3);
      assert.strictEqual(handleBlockquoteBackspace(backspace(), editor, () => {}), false);
    });
  });

  describe('editing must not rewrite unrelated lines', () => {
    for (const marker of ['___', '***', '---', '_____', '**********']) {
      it(`keeps the horizontal rule marker ${marker}`, () => {
        editor.innerHTML = markdownToHtml(`Text\n\n${marker}\n\nMore`);
        assert.strictEqual(domToMarkdown(editor).trim(), `Text\n\n${marker}\n\nMore`);
      });
    }
  });
});

describe('List indentation is preserved through edits', () => {
  let dom: JSDOM;
  beforeEach(() => {
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="editor"></div></body></html>');
    const g = globalThis as any;
    g.Node = dom.window.Node;
    g.HTMLElement = dom.window.HTMLElement;
    g.HTMLInputElement = dom.window.HTMLInputElement;
  });

  const roundtrip = (md: string) => {
    const editor = dom.window.document.getElementById('editor')!;
    editor.innerHTML = markdownToHtml(md);
    return { editor, out: domToMarkdown(editor as unknown as HTMLElement).trim() };
  };

  for (const md of [
    '1. first\n2. second\n   - nested bullet',
    '1. first\n  - two-space nested (as older versions wrote it)',
    '- a\n    - four-space nested\n        - eight',
    '- a\n\t- tab nested',
    '- [ ] task\n  - [x] sub task\n    - deeper',
    '10. ten\n    - nested under a wide marker',
    // empty items (e.g. after pressing Enter twice) must not split the list
    '1. a\n2. \n3. b',
    '- a\n- \n- c',
    // loose lists keep their blank lines; bare empty markers stay bare
    '- a\n\n- b\n\n\n- c',
    '- item\n\n-\n\n-\n\n- deeper',
  ]) {
    it(`keeps ${JSON.stringify(md)} byte-identical`, () => {
      assert.strictEqual(roundtrip(md).out, md);
    });
  }

  it('an item moved one level up does not keep its old, deeper indent', () => {
    const { editor } = roundtrip('- a\n  - b');
    const doc = dom.window.document;
    const inner = editor.querySelector('ul ul li')!;
    editor.querySelector('ul')!.appendChild(inner); // simulate outdent: b becomes a sibling of a
    editor.querySelector('ul ul')?.remove();
    assert.strictEqual(domToMarkdown(editor as unknown as HTMLElement).trim(), '- a\n- b');
    void doc;
  });

  it('new nesting under an ordered item uses the marker width so it stays nested', () => {
    const { editor } = roundtrip('1. first\n2. second');
    const doc = dom.window.document;
    const li = editor.querySelectorAll('li')[1];
    const ul = doc.createElement('ul');
    ul.className = 'bullet-list';
    const child = doc.createElement('li');
    child.className = 'list-item';
    child.textContent = 'new child';
    ul.appendChild(child);
    li.appendChild(ul);
    assert.strictEqual(domToMarkdown(editor as unknown as HTMLElement).trim(), '1. first\n2. second\n   - new child');
  });
});

describe('Backspace at the start of a quote that contains a list', () => {
  it('moves paragraphs and the list out of the quote', () => {
    const dom = new JSDOM('<!DOCTYPE html><html><body><div class="toolbar"></div><div id="editor" contenteditable="true"></div><textarea id="raw-textarea"></textarea></body></html>');
    const g = globalThis as any;
    g.window = dom.window;
    g.document = dom.window.document;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.HTMLInputElement = dom.window.HTMLInputElement;
    g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
    const editor = dom.window.document.getElementById('editor')! as unknown as HTMLElement;
    state.isRawMode = false;
    state.isReviewMode = false;
    setContentFormatted('> Intro\n> - one\n> - two\n');
    const p = editor.querySelector('blockquote p')!;
    const range = dom.window.document.createRange();
    range.setStart(p.firstChild!, 0);
    range.collapse(true);
    dom.window.getSelection()!.removeAllRanges();
    dom.window.getSelection()!.addRange(range);
    const ev = new dom.window.KeyboardEvent('keydown', { key: 'Backspace', cancelable: true }) as unknown as KeyboardEvent;
    assert.strictEqual(handleBlockquoteBackspace(ev, editor, () => {}), true);
    assert.strictEqual(domToMarkdown(editor).trim(), 'Intro\n\n- one\n- two');
  });
});
