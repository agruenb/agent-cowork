/**
 * Keeps the top level of the visual canvas made of real editor blocks.
 *
 * Native contenteditable editing creates structure the editor does not know about: typing into
 * an empty canvas leaves bare text nodes, and Enter at the end of a heading inserts a plain
 * `<div>` (or a bare `<p>`). Such content is invisible to click handling (a click on it lands in
 * the nearest known block, e.g. the heading above) and to the Markdown shortcuts ("- " → list).
 * `normalizeTopLevelBlocks` turns it into `p.editor-block` paragraphs while keeping the caret.
 */

const INLINE_TAGS = new Set([
  'A', 'ABBR', 'B', 'BR', 'CODE', 'DEL', 'EM', 'FONT', 'I', 'IMG', 'KBD', 'MARK', 'S', 'SMALL',
  'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP', 'U',
]);

/** A top-level node that belongs inside a paragraph rather than standing alone. */
function isStrayInline(node: Node): boolean {
  if (node.nodeType === 3) return true;
  if (node.nodeType !== 1) return false;
  const el = node as HTMLElement;
  if (!INLINE_TAGS.has(el.tagName)) return false;
  // Editor chrome (delete buttons, popups, ...) always carries a class; plain inline markup does not
  // need one, except inline code which the editor styles with a class.
  return !el.className || el.tagName === 'CODE' || el.tagName === 'A';
}

function isBlankText(node: Node): boolean {
  return node.nodeType === 3 && !(node.nodeValue || '').replace(/[\s​]+/g, '');
}

function makeParagraph(doc: Document): HTMLElement {
  const p = doc.createElement('p');
  p.className = 'editor-block';
  p.setAttribute('data-block-type', 'paragraph');
  return p;
}

/** Returns true when it changed the DOM. */
export function normalizeTopLevelBlocks(canvas: HTMLElement): boolean {
  const doc = canvas.ownerDocument;
  const sel = doc.defaultView?.getSelection() || null;
  let saved: { node: Node; offset: number } | null = null;
  if (sel && sel.rangeCount > 0 && sel.isCollapsed && canvas.contains(sel.anchorNode)) {
    saved = { node: sel.anchorNode!, offset: sel.anchorOffset };
  }
  let caretTarget: { node: Node; offset: number } | null = null;
  let changed = false;

  const children = Array.from(canvas.childNodes);
  let i = 0;
  while (i < children.length) {
    const node = children[i];

    // 1. Runs of bare text / inline elements → one paragraph
    if (isStrayInline(node)) {
      const run: Node[] = [];
      while (i < children.length && isStrayInline(children[i])) {
        run.push(children[i]);
        i++;
      }
      if (run.every(isBlankText)) {
        // Whitespace between blocks (e.g. from the rendered HTML): leave it alone
        continue;
      }
      const p = makeParagraph(doc);
      canvas.insertBefore(p, run[0]);
      for (const n of run) p.appendChild(n);
      // The caret was on the canvas itself between moved nodes: put it at the end of the paragraph
      if (saved && saved.node === canvas) caretTarget = { node: p, offset: p.childNodes.length };
      changed = true;
      continue;
    }

    // 2. Plain <div> (Enter after a heading) or bare <p> → editor paragraph
    if (node.nodeType === 1) {
      const el = node as HTMLElement;
      const isPlainDiv = el.tagName === 'DIV' && !el.className && el.attributes.length === 0;
      const isBareP = el.tagName === 'P' && !el.classList.contains('editor-block');
      if (isBareP) {
        el.classList.add('editor-block');
        el.setAttribute('data-block-type', 'paragraph');
        changed = true;
      } else if (isPlainDiv && !el.querySelector('p, div, ul, ol, h1, h2, h3, h4, h5, h6, pre, table, blockquote')) {
        const p = makeParagraph(doc);
        while (el.firstChild) p.appendChild(el.firstChild);
        if (!p.firstChild) p.innerHTML = '<br>';
        if (saved && saved.node === el) caretTarget = { node: p, offset: Math.min(saved.offset, p.childNodes.length) };
        el.replaceWith(p);
        changed = true;
      }
    }
    i++;
  }

  if (changed && sel) {
    const target = caretTarget || (saved && saved.node.isConnected && canvas.contains(saved.node) ? saved : null);
    if (target) {
      try {
        const range = doc.createRange();
        range.setStart(target.node, target.offset);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } catch {
        // keep whatever selection the browser has
      }
    }
  }
  return changed;
}
