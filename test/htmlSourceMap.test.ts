import assert from 'assert';
import { buildSourceMap, decodeWithMap, instrumentHtml, bridgeMapData } from '../src/html/sourceMap';

const DECK = `<!DOCTYPE html>
<html><head><title>Deck</title><style>h1{color:red}</style></head>
<body>
  <section class="slide">
    <h1>Revenue &amp; Growth</h1>
    <p>
      Revenue grew <b>12&nbsp;%</b> in Q3.
    </p>
    <ul><li>One</li><li>Two <a href="x.html">link</a></li></ul>
    <div class="row"><span>A</span><span>B</span></div>
    <img src="logo.png" alt="Logo">
    <svg><text x="1">Label</text><title>Tooltip</title></svg>
    <script>document.title = 'x';</script>
    <template><p>hidden</p></template>
    <textarea>raw</textarea>
  </section>
</body></html>`;

function blockTexts(src: string) {
  const map = buildSourceMap(src);
  return [...map.blocks.values()].map((b) => ({ id: b.id, tag: b.tag, inner: src.slice(b.innerStart, b.innerEnd) }));
}

describe('HTML source map', () => {
  it('finds the smallest elements that hold text, with inline formatting inside', () => {
    const blocks = blockTexts(DECK);
    assert.deepStrictEqual(
      blocks.map((b) => b.tag),
      ['h1', 'p', 'li', 'li', 'span', 'span', 'text']
    );
    assert.strictEqual(blocks[1].inner, '\n      Revenue grew <b>12&nbsp;%</b> in Q3.\n    ');
    assert.strictEqual(blocks[3].inner, 'Two <a href="x.html">link</a>');
  });

  it('never offers script, style, template, textarea, title or SVG <title> text', () => {
    const inners = blockTexts(DECK).map((b) => b.inner).join('|');
    for (const hidden of ["document.title", 'color:red', 'hidden', 'raw', 'Deck', 'Tooltip']) {
      assert.ok(!inners.includes(hidden), `${hidden} must not be a block`);
    }
  });

  it('records 1-based source lines per block', () => {
    const map = buildSourceMap(DECK);
    const h1 = [...map.blocks.values()].find((b) => b.tag === 'h1')!;
    assert.deepStrictEqual([h1.startLine, h1.endLine], [5, 5]);
    const p = [...map.blocks.values()].find((b) => b.tag === 'p')!;
    assert.deepStrictEqual([p.startLine, p.endLine], [6, 8]);
    assert.deepStrictEqual(bridgeMapData(map).blocks[h1.id].l, [5, 5]);
  });

  it('keeps block ids when the inside of a block changes', () => {
    const before = buildSourceMap(DECK);
    const edited = DECK.replace('Revenue grew <b>12&nbsp;%</b>', 'Revenue <strong>grew</strong> <b>15&nbsp;%</b><br>');
    const after = buildSourceMap(edited);
    assert.deepStrictEqual([...after.blocks.keys()], [...before.blocks.keys()]);
  });

  it('finds replaceable images: <img src> and inline background-image urls', () => {
    const src = `<body><img src='a.png'><div style="height:4px; background-image: url(&quot;x&quot;)"></div><div style="background: url(./b.jpg) center"></div><p>x <img src=c.gif> y</p></body>`;
    const map = buildSourceMap(src);
    const imgs = [...map.images.values()].map((i) => [i.kind, i.value, i.quote]);
    assert.deepStrictEqual(imgs, [
      ['img', 'a.png', "'"],
      ['bg', './b.jpg', ''],
      ['img', 'c.gif', ''],
    ]);
  });

  it('instruments only the served copy: removing the inserted markup gives the file back', () => {
    const map = buildSourceMap(DECK);
    const tag = '<script src="/t/__cw/bridge.js" data-cw-gen="1"></script>';
    const copy = instrumentHtml(DECK, map, { bridgeTag: tag });
    assert.ok(copy.includes('<head><script src="/t/__cw/bridge.js"'));
    assert.ok(copy.includes('<h1 data-cw-b="'));
    assert.ok(copy.includes('<img data-cw-img="'));
    assert.ok(copy.includes('<section data-cw-x="'));
    const stripped = copy.replace(tag, '').replace(/ data-cw-(b|img|x)="[^"]*"/g, '');
    assert.strictEqual(stripped, DECK);
  });

  it('maps visual boxes (containers, canvas, inline svg) for Cowork, but not the page or text blocks', () => {
    const map = buildSourceMap(DECK);
    const boxes = [...map.boxes.values()].map((b) => b.tag);
    assert.deepStrictEqual(boxes.sort(), ['div', 'section', 'svg', 'textarea', 'ul'].sort());
    const section = [...map.boxes.values()].find((b) => b.tag === 'section')!;
    assert.deepStrictEqual([section.startLine, section.endLine], [4, 16]);
    assert.deepStrictEqual(bridgeMapData(map).boxes[section.id], [4, 16]);
    // A box is never also a text block or an image.
    for (const id of map.boxes.keys()) assert.ok(!map.blocks.has(id) && !map.images.has(id), id);
    const chart = buildSourceMap('<body><div class="card"><canvas id="c"></canvas></div></body>');
    assert.deepStrictEqual([...chart.boxes.values()].map((b) => b.tag), ['div', 'canvas']);
  });

  it('places the bridge first in <head>, after <html>, or at the top of a fragment', () => {
    const at = (src: string) => {
      const map = buildSourceMap(src);
      return src.slice(0, map.bridgeOffset);
    };
    assert.strictEqual(at('<!doctype html><html lang="de"><head><meta charset="utf-8"></head><body>x</body></html>'), '<!doctype html><html lang="de"><head>');
    assert.strictEqual(at('<!doctype html><html><body><p>x</p></body></html>'), '<!doctype html><html>');
    assert.strictEqual(at('<!doctype html>\n<p>x</p>'), '<!doctype html>');
    assert.strictEqual(at('<p>x</p>'), '');
  });

  it('skips blocks whose formatting tags are misnested (cloned by the parser)', () => {
    const tags = blockTexts('<p>a <b>b <i>c</b> d</i></p><p>ok</p>').map((b) => b.inner);
    assert.deepStrictEqual(tags, ['ok']);
  });

  it('keeps empty text containers editable, but not empty divs or spans', () => {
    const tags = blockTexts('<p></p><td></td><div></div><span> </span><li> </li>').map((b) => b.tag);
    assert.deepStrictEqual(tags, ['p', 'li']);
  });
});

describe('decodeWithMap', () => {
  it('decodes entities and CRLF and maps every decoded character to its source span', () => {
    const raw = 'A &amp; B&nbsp;C\r\nD &#8212; &#x41;&copy';
    const d = decodeWithMap(raw);
    assert.strictEqual(d.text, 'A & B\u00a0C\nD — A©');
    const amp = d.segments.find((s) => raw.slice(s.srcStart, s.srcEnd) === '&amp;');
    assert.ok(amp);
    assert.strictEqual(d.text.slice(amp!.decStart, amp!.decEnd), '&');
    const crlf = d.segments.find((s) => raw.slice(s.srcStart, s.srcEnd) === '\r\n');
    assert.strictEqual(d.text.slice(crlf!.decStart, crlf!.decEnd), '\n');
  });

  it('leaves unknown entities literal', () => {
    assert.strictEqual(decodeWithMap('a &notanentity; b').text, 'a &notanentity; b'.replace('&notanentity;', '¬anentity;'));
    assert.strictEqual(decodeWithMap('x &zzz; y').text, 'x &zzz; y');
  });
});
