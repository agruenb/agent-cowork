import assert from 'assert';
import { JSDOM } from 'jsdom';
import { domToMarkdown } from '../src/markdown/serializer';
import { handleListAutoFormat } from '../src/webview/listAutoFormat';

describe('List auto-format (markdown shortcuts)', () => {
  let dom: JSDOM;
  let document: Document;
  let window: Window;
  let editor: HTMLElement;
  let mutations: number;

  beforeEach(() => {
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="editor"></div></body></html>');
    window = dom.window as unknown as Window;
    document = dom.window.document;
    (globalThis as any).Node = dom.window.Node;
    (globalThis as any).HTMLElement = dom.window.HTMLElement;
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    editor = document.getElementById('editor')!;
    mutations = 0;
  });

  function caret(node: Node, offset: number) {
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function typeSpace(): { handled: boolean; prevented: boolean } {
    const e = new dom.window.InputEvent('beforeinput', {
      inputType: 'insertText',
      data: ' ',
      cancelable: true,
    }) as unknown as InputEvent;
    const handled = handleListAutoFormat(e, editor, () => mutations++);
    return { handled, prevented: e.defaultPrevented };
  }

  function para(text: string): HTMLElement {
    editor.innerHTML = `<p class="editor-block" data-block-type="paragraph">${text}</p>`;
    return editor.querySelector('p')!;
  }

  for (const marker of ['-', '*', '+']) {
    it(`"${marker} " at the start of an empty paragraph creates a bullet list`, () => {
      const p = para(marker);
      caret(p.firstChild!, 1);
      const r = typeSpace();
      assert.ok(r.handled && r.prevented);
      assert.strictEqual(mutations, 1);
      const ul = editor.querySelector('ul.bullet-list')!;
      assert.ok(ul);
      assert.strictEqual(ul.getAttribute('data-block-type'), 'unordered_list');
      assert.strictEqual(ul.children.length, 1);
      assert.strictEqual(editor.querySelector('p'), null);
      // caret is inside the new item
      const sel = window.getSelection()!;
      assert.ok(ul.querySelector('li')!.contains(sel.anchorNode));
      assert.strictEqual(domToMarkdown(editor).trim(), '-');
    });
  }

  it('"1. " creates a numbered list', () => {
    const p = para('1.');
    caret(p.firstChild!, 2);
    assert.ok(typeSpace().handled);
    const ol = editor.querySelector('ol.ordered-list')!;
    assert.ok(ol);
    assert.strictEqual(ol.getAttribute('data-block-type'), 'ordered_list');
    assert.strictEqual(ol.hasAttribute('start'), false);
  });

  it('"3) " creates a numbered list starting at 3', () => {
    const p = para('3)');
    caret(p.firstChild!, 2);
    assert.ok(typeSpace().handled);
    const ol = editor.querySelector('ol')!;
    assert.strictEqual(ol.getAttribute('start'), '3');
    ol.querySelector('li')!.textContent = 'third';
    assert.strictEqual(domToMarkdown(editor).trim(), '3. third');
  });

  it('keeps text that followed the caret as the list item content', () => {
    const p = para('-Buy milk');
    caret(p.firstChild!, 1);
    assert.ok(typeSpace().handled);
    const li = editor.querySelector('ul li')!;
    assert.strictEqual(li.textContent, 'Buy milk');
    assert.strictEqual(domToMarkdown(editor).trim(), '- Buy milk');
  });

  it('does nothing when the marker is not at the start of the line', () => {
    const p = para('a -');
    caret(p.firstChild!, 3);
    const r = typeSpace();
    assert.ok(!r.handled && !r.prevented);
    assert.strictEqual(editor.querySelector('ul'), null);
  });

  it('does nothing for other characters or non-numeric markers', () => {
    const p = para('a.');
    caret(p.firstChild!, 2);
    assert.ok(!typeSpace().handled);
    const e = new dom.window.InputEvent('beforeinput', { inputType: 'insertText', data: 'x', cancelable: true });
    const p2 = para('-');
    caret(p2.firstChild!, 1);
    assert.ok(!handleListAutoFormat(e as unknown as InputEvent, editor, () => mutations++));
  });

  it('does nothing inside a code block', () => {
    editor.innerHTML = '<pre class="editor-block"><code>-</code></pre>';
    caret(editor.querySelector('code')!.firstChild!, 1);
    assert.ok(!typeSpace().handled);
  });

  it('appends to a directly preceding bullet list', () => {
    editor.innerHTML =
      '<ul class="editor-block bullet-list" data-block-type="unordered_list"><li class="list-item">one</li></ul>' +
      '<p class="editor-block" data-block-type="paragraph">-</p>';
    caret(editor.querySelector('p')!.firstChild!, 1);
    assert.ok(typeSpace().handled);
    assert.strictEqual(editor.querySelectorAll('ul').length, 1);
    assert.strictEqual(editor.querySelectorAll('ul > li').length, 2);
  });

  it('continues a preceding numbered list when the number follows on', () => {
    editor.innerHTML =
      '<ol class="editor-block ordered-list" data-block-type="ordered_list"><li class="list-item">one</li></ol>' +
      '<p class="editor-block" data-block-type="paragraph">2.</p>';
    caret(editor.querySelector('p')!.firstChild!, 2);
    assert.ok(typeSpace().handled);
    assert.strictEqual(editor.querySelectorAll('ol').length, 1);
    assert.strictEqual(editor.querySelectorAll('ol > li').length, 2);
  });

  it('"[ ] " at the start of a bullet item turns it into a task', () => {
    editor.innerHTML =
      '<ul class="editor-block bullet-list" data-block-type="unordered_list"><li class="list-item">[ ]</li></ul>';
    caret(editor.querySelector('li')!.firstChild!, 3);
    assert.ok(typeSpace().handled);
    const li = editor.querySelector('li')!;
    assert.ok(li.classList.contains('task-item'));
    assert.ok(li.querySelector('input.task-checkbox'));
    assert.ok(editor.querySelector('ul')!.classList.contains('task-list'));
    li.querySelector('.task-content')!.textContent = 'todo';
    assert.strictEqual(domToMarkdown(editor).trim(), '- [ ] todo');
  });

  it('"[x] " creates a checked task', () => {
    editor.innerHTML =
      '<ul class="editor-block bullet-list" data-block-type="unordered_list"><li class="list-item">[x]</li></ul>';
    caret(editor.querySelector('li')!.firstChild!, 3);
    assert.ok(typeSpace().handled);
    assert.strictEqual(editor.querySelector('li')!.getAttribute('data-checked'), 'true');
  });
});
