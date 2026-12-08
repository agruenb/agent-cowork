import assert from 'assert';
import { JSDOM } from 'jsdom';
import { domToMarkdown } from '../src/markdown/serializer';
import { normalizeTopLevelBlocks } from '../src/webview/blockNormalize';
import { handleListAutoFormat } from '../src/webview/listAutoFormat';
import { handleListItemBackspace } from '../src/webview/listBackspace';

describe('Typing flow: stray blocks, list shortcut, Backspace in lists', () => {
  let dom: JSDOM;
  let document: Document;
  let window: Window;
  let editor: HTMLElement;

  beforeEach(() => {
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="editor" contenteditable="true"></div></body></html>');
    window = dom.window as unknown as Window;
    document = dom.window.document;
    (globalThis as any).Node = dom.window.Node;
    (globalThis as any).HTMLElement = dom.window.HTMLElement;
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    editor = document.getElementById('editor')!;
  });

  function caret(node: Node, offset: number) {
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function typeSpace(): boolean {
    const e = new dom.window.InputEvent('beforeinput', { inputType: 'insertText', data: ' ', cancelable: true });
    return handleListAutoFormat(e as unknown as InputEvent, editor, () => {});
  }

  function backspace(): boolean {
    const e = new dom.window.KeyboardEvent('keydown', { key: 'Backspace', cancelable: true });
    const handled = handleListItemBackspace(e as unknown as KeyboardEvent, editor, () => {});
    assert.strictEqual(e.defaultPrevented, handled);
    return handled;
  }

  describe('normalizeTopLevelBlocks', () => {
    it('turns the plain <div> Chrome inserts after a heading into a paragraph, keeping the caret', () => {
      editor.innerHTML = '<h1 class="editor-block" data-block-type="heading">Title</h1><div>Some text</div>';
      const text = editor.querySelector('div')!.firstChild!;
      caret(text, 4);
      assert.ok(normalizeTopLevelBlocks(editor));
      const p = editor.querySelector('p.editor-block')!;
      assert.ok(p);
      assert.strictEqual(p.getAttribute('data-block-type'), 'paragraph');
      assert.strictEqual(editor.querySelector('div'), null);
      const sel = window.getSelection()!;
      assert.strictEqual(sel.anchorNode, text);
      assert.strictEqual(sel.anchorOffset, 4);
      assert.strictEqual(domToMarkdown(editor).trim(), '# Title\n\nSome text');
    });

    it('wraps bare text typed into an empty canvas', () => {
      editor.innerHTML = '';
      const t = document.createTextNode('-');
      editor.appendChild(t);
      caret(t, 1);
      assert.ok(normalizeTopLevelBlocks(editor));
      assert.strictEqual(editor.innerHTML, '<p class="editor-block" data-block-type="paragraph">-</p>');
      assert.strictEqual(window.getSelection()!.anchorNode, t);
    });

    it('marks a bare <p> as a paragraph block', () => {
      editor.innerHTML = '<h2 class="editor-block">A</h2><p>b</p>';
      assert.ok(normalizeTopLevelBlocks(editor));
      assert.ok(editor.querySelector('p')!.classList.contains('editor-block'));
    });

    it('leaves real blocks and whitespace alone', () => {
      editor.innerHTML =
        '<h1 class="editor-block">A</h1>\n<p class="editor-block" data-block-type="paragraph">b</p>\n<div class="editor-block-container widget-block"><pre>x</pre></div>';
      const before = editor.innerHTML;
      assert.strictEqual(normalizeTopLevelBlocks(editor), false);
      assert.strictEqual(editor.innerHTML, before);
    });

    it('"- " in the line after a heading becomes a bullet list', () => {
      editor.innerHTML = '<h1 class="editor-block" data-block-type="heading">Title</h1><div>-</div>';
      caret(editor.querySelector('div')!.firstChild!, 1);
      normalizeTopLevelBlocks(editor);
      assert.ok(typeSpace());
      assert.ok(editor.querySelector('ul.bullet-list > li'));
    });
  });

  describe('Backspace at the start of a list item', () => {
    const ul = (items: string) =>
      `<ul class="editor-block bullet-list" data-block-type="unordered_list">${items}</ul>`;

    it('turns a single item into a paragraph', () => {
      editor.innerHTML = ul('<li>one</li>');
      caret(editor.querySelector('li')!.firstChild!, 0);
      assert.ok(backspace());
      assert.strictEqual(editor.innerHTML, '<p class="editor-block" data-block-type="paragraph">one</p>');
      assert.strictEqual(window.getSelection()!.anchorNode, editor.querySelector('p')!.firstChild);
    });

    it('splits the list around a middle item instead of merging into the previous item', () => {
      editor.innerHTML = ul('<li>one</li><li>two</li><li>three</li>');
      caret(editor.querySelectorAll('li')[1].firstChild!, 0);
      assert.ok(backspace());
      assert.strictEqual(domToMarkdown(editor).trim(), '- one\n\ntwo\n\n- three');
      assert.strictEqual(editor.querySelectorAll('ul').length, 2);
    });

    it('turns an empty last item into an empty paragraph', () => {
      editor.innerHTML = ul('<li>one</li><li><br></li>');
      caret(editor.querySelectorAll('li')[1], 0);
      assert.ok(backspace());
      const p = editor.querySelector('p')!;
      assert.ok(p);
      assert.strictEqual(editor.querySelectorAll('li').length, 1);
    });

    it('keeps numbering of the remaining numbered items', () => {
      editor.innerHTML =
        '<ol class="editor-block ordered-list" data-block-type="ordered_list"><li>a</li><li>b</li><li>c</li></ol>';
      caret(editor.querySelectorAll('li')[1].firstChild!, 0);
      assert.ok(backspace());
      assert.strictEqual(editor.querySelectorAll('ol')[1].getAttribute('start'), '2');
    });

    it('outdents a nested item', () => {
      editor.innerHTML = ul('<li>one<ul><li>sub</li></ul></li>');
      const sub = editor.querySelector('ul ul li')!;
      caret(sub.firstChild!, 0);
      assert.ok(backspace());
      assert.strictEqual(sub.parentElement, editor.querySelector('ul'));
      assert.strictEqual(editor.querySelectorAll('ul').length, 1);
    });

    it('does nothing when the caret is not at the start', () => {
      editor.innerHTML = ul('<li>one</li>');
      caret(editor.querySelector('li')!.firstChild!, 1);
      assert.strictEqual(backspace(), false);
    });

    it('leaves task items to the checkbox handler', () => {
      editor.innerHTML =
        '<ul class="editor-block task-list"><li class="task-item"><input type="checkbox" class="task-checkbox"><span class="task-content">x</span></li></ul>';
      caret(editor.querySelector('.task-content')!.firstChild!, 0);
      assert.strictEqual(backspace(), false);
    });
  });
});
