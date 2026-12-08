import './vscodeMock';
import assert from 'assert';
import { buildSourceMap, BlockInfo } from '../src/html/sourceMap';
import {
  alignEditTree,
  applyTextEdit,
  EditNode,
  minimalEdit,
  patchBlockContent,
  patchBlockStyle,
  patchImageSrc,
  patchTextSlot,
  setStyleDeclaration,
} from '../src/html/sourcePatch';
import { rebaseEdit, serveLocation } from '../src/htmlEditorProvider';
import { selectionPrompt } from '../src/cowork/request';

function blockOf(src: string, tag: string, nth = 0): BlockInfo {
  const blocks = [...buildSourceMap(src).blocks.values()].filter((b) => b.tag === tag);
  assert.ok(blocks[nth], `no <${tag}> block #${nth}`);
  return blocks[nth];
}

/** The edit tree of a block exactly as in the source (what the bridge sends for an untouched block). */
function sourceTree(src: string, block: BlockInfo): EditNode[] {
  // Rebuild the tree from the flat lists by re-parsing the inner HTML in document order.
  let ti = 0;
  let ei = 0;
  let ci = 0;
  const { parseFragment } = require('parse5');
  const frag = parseFragment(src.slice(block.innerStart, block.innerEnd));
  const walk = (node: any): EditNode[] =>
    node.childNodes.map((c: any) => {
      if (c.nodeName === '#text') return { t: 'text', v: c.value, src: ti++ };
      if (c.nodeName === '#comment') return { t: 'comment', v: c.data, src: ci++ };
      const n: EditNode = { t: 'el', tag: c.tagName, src: ei++, kids: [] };
      (n as any).kids = walk(c);
      return n;
    });
  return walk(frag);
}

describe('HTML source patches', () => {
  const SRC = '<body>\n  <h1 class="t">Revenue &amp; Growth</h1>\n  <p>\n    Revenue grew <b>12&nbsp;%</b> in Q3.\n  </p>\n</body>';

  it('an unchanged block produces no patch (opening and closing keeps the file byte-identical)', () => {
    for (const block of buildSourceMap(SRC).blocks.values()) {
      assert.strictEqual(patchBlockContent(SRC, block, sourceTree(SRC, block)), null);
    }
  });

  it('replaces only the changed span and keeps entities around it', () => {
    const h1 = blockOf(SRC, 'h1');
    const edit = patchBlockContent(SRC, h1, [{ t: 'text', v: 'Revenue & Growth 2026', src: 0 }])!;
    assert.deepStrictEqual(edit.text, ' 2026');
    assert.ok(applyTextEdit(SRC, edit).includes('<h1 class="t">Revenue &amp; Growth 2026</h1>'));
  });

  it('keeps source whitespace and formatting tags when text inside them changes', () => {
    const p = blockOf(SRC, 'p');
    const tree = sourceTree(SRC, p);
    ((tree[1] as any).kids[0] as any).v = '15\u00a0%';
    const out = applyTextEdit(SRC, patchBlockContent(SRC, p, tree)!);
    assert.ok(out.includes('<p>\n    Revenue grew <b>15&nbsp;%</b> in Q3.\n  </p>'), out);
  });

  it('escapes typed markup characters', () => {
    const h1 = blockOf(SRC, 'h1');
    const out = applyTextEdit(SRC, patchBlockContent(SRC, h1, [{ t: 'text', v: 'a < b & c > d', src: 0 }])!);
    assert.ok(out.includes('>a &lt; b &amp; c &gt; d</h1>'));
  });

  it('writes single browser non-breaking spaces as spaces, keeps visible double spaces', () => {
    const h1 = blockOf(SRC, 'h1');
    const typed = patchBlockContent(SRC, h1, [{ t: 'text', v: 'Revenue & Growth\u00a0now', src: 0 }])!;
    assert.strictEqual(typed.text, ' now');
    const doubled = patchBlockContent(SRC, h1, [{ t: 'text', v: 'Revenue & Growth \u00a0now', src: 0 }])!;
    assert.strictEqual(doubled.text, ' &nbsp;now');
  });

  it('clearing a block empties it but keeps the element', () => {
    const h1 = blockOf(SRC, 'h1');
    const out = applyTextEdit(SRC, patchBlockContent(SRC, h1, [])!);
    assert.ok(out.includes('<h1 class="t"></h1>'));
  });

  it('wrapping in <strong> and unwrapping again is byte-identical', () => {
    const h1 = blockOf(SRC, 'h1');
    const wrapped = applyTextEdit(
      SRC,
      patchBlockContent(SRC, h1, [
        { t: 'text', v: 'Revenue & ', src: 0, nid: 1 },
        { t: 'el', tag: 'strong', nid: 2, kids: [{ t: 'text', v: 'Growth', nid: 3 }] },
      ])!
    );
    assert.ok(wrapped.includes('<h1 class="t">Revenue &amp; <strong>Growth</strong></h1>'));
    const h1b = blockOf(wrapped, 'h1');
    // Unwrap: the two text nodes stay separate DOM nodes with their own source indexes.
    const out = applyTextEdit(
      wrapped,
      patchBlockContent(wrapped, h1b, [
        { t: 'text', v: 'Revenue & ', src: 0 },
        { t: 'text', v: 'Growth', src: 1 },
      ])!
    );
    assert.strictEqual(out, SRC);
  });

  it('removing a <b> keeps its text and the rest of the block', () => {
    const p = blockOf(SRC, 'p');
    const out = applyTextEdit(
      SRC,
      patchBlockContent(SRC, p, [
        { t: 'text', v: '\n    Revenue grew ', src: 0 },
        { t: 'text', v: '12\u00a0%', src: 1 },
        { t: 'text', v: ' in Q3.\n  ', src: 2 },
      ])!
    );
    assert.ok(out.includes('<p>\n    Revenue grew 12&nbsp;% in Q3.\n  </p>'));
  });

  it('Enter inserts a <br>, existing elements keep their original start tag', () => {
    const src = '<p>Go to <a  href=\'x.html\' class=link>the docs</a> now</p>';
    const p = blockOf(src, 'p');
    const out = applyTextEdit(
      src,
      patchBlockContent(src, p, [
        { t: 'text', v: 'Go to ', src: 0 },
        { t: 'el', tag: 'a', src: 0, kids: [{ t: 'text', v: 'the docs', src: 1 }] },
        { t: 'el', tag: 'br', kids: [] },
        { t: 'text', v: ' now', src: 2 },
      ])!
    );
    assert.strictEqual(out, '<p>Go to <a  href=\'x.html\' class=link>the docs</a><br> now</p>');
  });

  it('never writes unknown new tags or our own attributes', () => {
    const src = '<p>x</p>';
    const p = blockOf(src, 'p');
    const out = applyTextEdit(
      src,
      patchBlockContent(src, p, [
        { t: 'el', tag: 'script', attrs: [['data-cw-b', '1'], ['onclick', 'x()'], ['class', 'a"b']], kids: [{ t: 'text', v: 'y' }] },
      ])!
    );
    assert.strictEqual(out, '<p><span onclick="x()" class="a&quot;b">y</span></p>');
  });

  it('patches CRLF documents without touching line endings', () => {
    const src = '<p>one\r\ntwo</p>\r\n<p>three</p>';
    const p = blockOf(src, 'p');
    const out = applyTextEdit(src, patchBlockContent(src, p, [{ t: 'text', v: 'one\ntwo!', src: 0 }])!);
    assert.strictEqual(out, '<p>one\r\ntwo!</p>\r\n<p>three</p>');
  });

  it('patchTextSlot snaps to entity boundaries', () => {
    const src = '<p>A&amp;B</p>';
    const block = blockOf(src, 'p');
    assert.strictEqual(patchTextSlot(src, block.texts[0], 'A+B'), 'A+B');
    assert.strictEqual(patchTextSlot(src, block.texts[0], 'A&BC'), 'A&amp;BC');
  });

  it('minimalEdit returns the smallest replacement', () => {
    assert.deepStrictEqual(minimalEdit('abcdef', 'abXdef', 10), { start: 12, end: 13, text: 'X' });
    assert.strictEqual(minimalEdit('same', 'same', 0), null);
  });
});

describe('inline style toggles', () => {
  it('adds and removes a declaration as an exact round trip', () => {
    for (const original of ['', 'color:red', 'color:red;', 'color: red; margin: 0 ']) {
      const added = setStyleDeclaration(original, 'font-weight', 'normal');
      assert.ok(added.includes('font-weight: normal'), added);
      const removed = setStyleDeclaration(added, 'font-weight', null);
      assert.strictEqual(removed, original.trim() === '' ? '' : original, `round trip of "${original}"`);
    }
  });

  it('changes an existing declaration in place', () => {
    assert.strictEqual(setStyleDeclaration('color:red; font-weight :700 ;x:y', 'font-weight', 'normal'), 'color:red; font-weight :normal ;x:y');
  });

  it('creates and removes the style attribute on the block start tag', () => {
    const src = '<p class="kpi">42 %</p>';
    const block = blockOf(src, 'p');
    const on = applyTextEdit(src, patchBlockStyle(src, block, 'font-weight', 'normal')!);
    assert.strictEqual(on, '<p style="font-weight: normal" class="kpi">42 %</p>');
    const off = applyTextEdit(on, patchBlockStyle(on, blockOf(on, 'p'), 'font-weight', null)!);
    assert.strictEqual(off, src);
  });

  it('extends an existing style attribute and restores it', () => {
    const src = "<h2 style='color:red'>Title</h2>";
    const on = applyTextEdit(src, patchBlockStyle(src, blockOf(src, 'h2'), 'font-style', 'italic')!);
    assert.strictEqual(on, "<h2 style='color:red; font-style: italic'>Title</h2>");
    assert.strictEqual(applyTextEdit(on, patchBlockStyle(on, blockOf(on, 'h2'), 'font-style', null)!), src);
  });
});

describe('image source patches', () => {
  it('replaces only the src value, keeping quotes and other attributes', () => {
    const src = '<img alt="Logo" src="old.png" width=10><img src=old.gif><div style="background: url(\'a.jpg\') center"></div>';
    const map = buildSourceMap(src);
    let out = src;
    for (const img of [...map.images.values()].reverse()) {
      out = applyTextEdit(out, patchImageSrc(img, 'assets/new logo.png'));
    }
    assert.strictEqual(
      out,
      '<img alt="Logo" src="assets/new logo.png" width=10><img src="assets/new logo.png"><div style="background: url(\'assets/new%20logo.png\') center"></div>'
    );
  });
});

describe('learning new source indexes after a write', () => {
  it('maps sent nodes to the re-parsed block, merging adjacent text', () => {
    const src = '<p>Hello world</p>';
    const kids: EditNode[] = [
      { t: 'text', v: 'Hello ', src: 0, nid: 1 },
      { t: 'el', tag: 'strong', nid: 2, kids: [{ t: 'text', v: 'world', nid: 3 }] },
      { t: 'text', v: '', nid: 4 },
    ];
    const out = applyTextEdit(src, patchBlockContent(src, blockOf(src, 'p'), kids)!);
    assert.strictEqual(out, '<p>Hello <strong>world</strong></p>');
    assert.deepStrictEqual(alignEditTree(kids, blockOf(out, 'p')), [
      [1, 0],
      [2, 0],
      [3, 1],
    ]);
    const merged: EditNode[] = [
      { t: 'text', v: 'Hello ', src: 0, nid: 5 },
      { t: 'text', v: 'world', src: 1, nid: 6 },
    ];
    const back = applyTextEdit(out, patchBlockContent(out, blockOf(out, 'p'), merged)!);
    assert.deepStrictEqual(alignEditTree(merged, blockOf(back, 'p')), [
      [5, 0],
      [6, 0],
    ]);
  });

  it('returns null when the written block does not parse back to the edited structure', () => {
    const src = '<p>a</p>';
    assert.strictEqual(alignEditTree([{ t: 'text', v: 'b', nid: 1 }], blockOf(src, 'p')), null);
  });
});

describe('HTML editor host helpers', () => {
  it('rebases an edit when an external change happened elsewhere, refuses overlapping ones', () => {
    const rendered = 'AAAA BBBB CCCC';
    const current = 'AAAA BBBB CCCC DDDD';
    assert.deepStrictEqual(rebaseEdit(rendered, current, { start: 5, end: 9, text: 'XX' }), { start: 5, end: 9, text: 'XX' });
    const shifted = 'ZZ AAAA BBBB CCCC';
    assert.deepStrictEqual(rebaseEdit(rendered, shifted, { start: 10, end: 14, text: 'Y' }), { start: 13, end: 17, text: 'Y' });
    assert.strictEqual(rebaseEdit(rendered, 'AAAA BxBB CCCC', { start: 5, end: 9, text: 'Q' }), null);
  });

  it('serves a document below its workspace folder so ../ links keep working', () => {
    const ws = ['/w/project', '/w/project/sub'];
    assert.deepStrictEqual(serveLocation('/w/project/sub/decks/a.html', ws), { root: '/w/project/sub', rel: 'decks/a.html' });
    assert.deepStrictEqual(serveLocation('/elsewhere/b.html', ws), { root: '/elsewhere', rel: 'b.html' });
  });

  it('builds the Cowork prompt from the selected text', () => {
    assert.strictEqual(selectionPrompt('  Revenue grew\n 12 %  ', 'Regarding "{0}":'), 'Regarding "Revenue grew 12 %":');
    assert.strictEqual(selectionPrompt('', 'Regarding "{0}":'), '');
    assert.ok(selectionPrompt('x'.repeat(300), 'Zu "{0}":').endsWith('…":'));
  });
});
