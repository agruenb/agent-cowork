/**
 * Every real-world corpus document (test/corpus/*.md) and generated stress document must
 * survive parse -> render -> serialize byte-identically. If it doesn't, the first edit in the
 * editor would silently rewrite unrelated parts of the user's file.
 */
import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { markdownToHtml } from '../src/markdown/parser';
import { domToMarkdown } from '../src/markdown/serializer';
import { generatedDocuments } from './e2e/generatedCorpus';

const corpusDir = path.join(__dirname, 'corpus');
const documents = [
  ...fs
    .readdirSync(corpusDir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ name: f, content: fs.readFileSync(path.join(corpusDir, f), 'utf8') })),
  ...generatedDocuments(),
];

describe('Corpus round trip (no silent rewrites)', () => {
  let dom: JSDOM;
  beforeEach(() => {
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="editor"></div></body></html>');
    const g = globalThis as any;
    g.Node = dom.window.Node;
    g.HTMLElement = dom.window.HTMLElement;
    g.HTMLInputElement = dom.window.HTMLInputElement;
  });

  for (const doc of documents) {
    it(`${doc.name} round-trips byte-identically`, () => {
      const editor = dom.window.document.getElementById('editor')!;
      editor.innerHTML = markdownToHtml(doc.content);
      const out = domToMarkdown(editor as unknown as HTMLElement);
      const want = doc.content.replace(/\r\n/g, '\n');
      if (out !== want) {
        const a = want.split('\n');
        const b = out.split('\n');
        const i = a.findIndex((l, k) => l !== b[k]);
        assert.fail(`first difference at line ${i + 1}: ${JSON.stringify(a[i])} -> ${JSON.stringify(b[i])}`);
      }
    });
  }
});
