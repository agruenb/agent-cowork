/**
 * Golden tests over test/corpus/html: the bridge (in jsdom, without running the decks'
 * scripts) and the host patcher together must
 * - see every block of the served copy exactly as the source describes it,
 * - write nothing when nothing was edited,
 * - change only the edited text when one text is edited,
 * - toggle a format tag on and off back to a byte-identical file.
 */
import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { buildSourceMap, instrumentHtml, bridgeMapData } from '../src/html/sourceMap';
import { alignEditTree, applyTextEdit, minimalEdit, patchBlockContent } from '../src/html/sourcePatch';
import { applyAck, domBlockHash, serializeBlock, tagBlock, unwrapElement } from '../src/html/bridgeCore';

const CORPUS = path.join(__dirname, 'corpus', 'html');
const files = fs.readdirSync(CORPUS).filter((f) => /\.html?$/.test(f)).sort();

function load(src: string) {
  const map = buildSourceMap(src);
  const dom = new JSDOM(instrumentHtml(src, map, { bridgeTag: '' }));
  return { map, doc: dom.window.document };
}

function firstText(el: Element): Text | null {
  const walker = el.ownerDocument.createTreeWalker(el, 4);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n as Text).data.trim()) return n as Text;
  }
  return null;
}

describe('HTML corpus (bridge + patcher)', () => {
  it('has the documents the plan asks for', () => {
    for (const name of ['reveal-cdn.html', 'custom-js-nav.html', 'scroll-snap.html', 'tailwind-cdn.html', 'chartjs.html', 'inline-svg.html', 'js-data-array.html', 'one-pager.html']) {
      assert.ok(files.includes(name), name);
    }
  });

  for (const file of files) {
    describe(file, () => {
      const src = fs.readFileSync(path.join(CORPUS, file), 'utf8');

      it('every block in the served copy matches its source signature', () => {
        const { map, doc } = load(src);
        const els = Array.from(doc.querySelectorAll('[data-cw-b]'));
        assert.strictEqual(els.length, map.blocks.size);
        assert.ok(els.length > 0, 'corpus file without editable text');
        for (const el of els) {
          const id = el.getAttribute('data-cw-b')!;
          assert.strictEqual(domBlockHash(el), map.blocks.get(id)!.hash, `block ${id} <${el.localName}>`);
        }
      });

      it('writes nothing when no text was changed', () => {
        const { map, doc } = load(src);
        for (const el of Array.from(doc.querySelectorAll('[data-cw-b]'))) {
          tagBlock(el);
          const block = map.blocks.get(el.getAttribute('data-cw-b')!)!;
          assert.strictEqual(patchBlockContent(src, block, serializeBlock(el).kids), null, `block ${block.id}`);
        }
      });

      it('editing one text changes only that text in the file', () => {
        const { map, doc } = load(src);
        const before = bridgeMapData(map).blocks;
        for (const el of Array.from(doc.querySelectorAll('[data-cw-b]'))) {
          const id = el.getAttribute('data-cw-b')!;
          tagBlock(el);
          const text = firstText(el);
          if (!text) continue;
          const original = text.data;
          const at = original.search(/\S/) + 1;
          text.data = original.slice(0, at) + 'Zq' + original.slice(at);
          const edit = patchBlockContent(src, map.blocks.get(id)!, serializeBlock(el).kids);
          text.data = original;
          assert.ok(edit, `block ${id}`);
          const out = applyTextEdit(src, edit!);
          const diff = minimalEdit(src, out, 0)!;
          assert.strictEqual(diff.text, 'Zq', `block ${id}`);
          assert.strictEqual(diff.start, diff.end);
          const after = bridgeMapData(buildSourceMap(out)).blocks;
          for (const other of Object.keys(before)) {
            if (other === id) assert.notStrictEqual(after[other].h, before[other].h);
            else assert.strictEqual(after[other]?.h, before[other].h, `block ${other} changed while editing ${id}`);
          }
        }
      });

      it('bold on, then off again, gives a byte-identical file', () => {
        const { map, doc } = load(src);
        for (const el of Array.from(doc.querySelectorAll('[data-cw-b]'))) {
          const id = el.getAttribute('data-cw-b')!;
          tagBlock(el);
          const text = firstText(el);
          // Formatting is disabled inside SVG text (planFormat).
          if (!text || el.namespaceURI === 'http://www.w3.org/2000/svg') continue;
          const start = text.data.search(/\S/);
          const range = doc.createRange();
          range.setStart(text, start);
          range.setEnd(text, start + 1);
          const strong = doc.createElement('strong');
          range.surroundContents(strong);
          const on = serializeBlock(el);
          const withBold = applyTextEdit(src, patchBlockContent(src, map.blocks.get(id)!, on.kids)!);
          const boldBlock = buildSourceMap(withBold).blocks.get(id);
          assert.ok(boldBlock, `block ${id} survives`);
          const nodeMap = alignEditTree(on.kids, boldBlock!);
          assert.ok(nodeMap, `block ${id} aligns after bold`);
          applyAck(el, on.nodes, nodeMap!);

          unwrapElement(strong);
          const off = serializeBlock(el);
          const edit = patchBlockContent(withBold, boldBlock!, off.kids);
          const back = edit ? applyTextEdit(withBold, edit) : withBold;
          assert.strictEqual(back, src, `block ${id}`);
          applyAck(el, off.nodes, alignEditTree(off.kids, buildSourceMap(back).blocks.get(id)!)!);
        }
      });
    });
  }
});
