/**
 * DOM-side helpers of the HTML editor bridge (runs inside the deck iframe). Separated from
 * the runtime wiring in bridge.ts so it can be unit-tested with jsdom.
 */
import { blockSignature, SigAdapter, SigKind } from './signature';
import type { EditNode } from './sourcePatch';

/** Attribute marking a caret placeholder `<br>` that exists only in the rendered copy. */
export const PLACEHOLDER_ATTR = 'data-cw-ph';

/** Source index of every DOM node that came from the file (k-th text / element / comment of its block). */
export const srcIndex = new WeakMap<Node, number>();

export function isPlaceholder(node: Node): boolean {
  return node.nodeType === 1 && (node as Element).hasAttribute(PLACEHOLDER_ATTR);
}

export const domAdapter: SigAdapter<Node> = {
  kind(n) {
    if (n.nodeType === 3) return SigKind.Text;
    if (n.nodeType === 8) return SigKind.Comment;
    if (n.nodeType === 1) return SigKind.Element;
    return SigKind.Other;
  },
  tag: (n) => (n as Element).localName,
  text: (n) => (n as Text).data,
  children: (n) => n.childNodes,
  skip: isPlaceholder,
};

/** Signature hash of a block's current DOM content. */
export function domBlockHash(block: Element): string {
  return blockSignature<Node>(block, domAdapter);
}

/**
 * Records the source index of every node inside a block whose DOM equals its source.
 * The order matches sourceMap.ts `collectInner` (document order, per node kind).
 */
export function tagBlock(block: Element): void {
  let ti = 0;
  let ei = 0;
  let ci = 0;
  const walk = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (isPlaceholder(child)) return;
      if (child.nodeType === 3) srcIndex.set(child, ti++);
      else if (child.nodeType === 8) srcIndex.set(child, ci++);
      else if (child.nodeType === 1) {
        srcIndex.set(child, ei++);
        walk(child);
      }
    });
  };
  walk(block);
}

export interface Serialized {
  kids: EditNode[];
  /** Temporary node ids → DOM nodes, to apply the host's answer. */
  nodes: Map<number, Node>;
}

function hasVisibleText(el: Node): boolean {
  return (el.textContent || '').replace(/[\s\u00a0\u200b]/g, '').length > 0;
}

/**
 * Serializes a block's content for the host. Elements the browser created on its own while
 * editing (style-preserving `<span>` / `<font>`) are unwrapped; a lone `<br>` the browser
 * keeps in an emptied block is dropped.
 */
export function serializeBlock(block: Element): Serialized {
  const nodes = new Map<number, Node>();
  let nextId = 1;
  const emptied = !hasVisibleText(block);
  const walk = (parent: Node): EditNode[] => {
    const out: EditNode[] = [];
    parent.childNodes.forEach((child) => {
      if (isPlaceholder(child)) return;
      const src = srcIndex.get(child);
      if (child.nodeType === 3) {
        const nid = nextId++;
        nodes.set(nid, child);
        out.push({ t: 'text', v: (child as Text).data.replace(/\u200b/g, ''), src, nid });
      } else if (child.nodeType === 8) {
        const nid = nextId++;
        nodes.set(nid, child);
        out.push({ t: 'comment', v: (child as Comment).data, src, nid });
      } else if (child.nodeType === 1) {
        const el = child as Element;
        const tag = el.localName;
        if (src === undefined && (tag === 'span' || tag === 'font' || tag === 'div' || tag === 'p')) {
          // Browser editing artefacts: keep the content, drop the wrapper. A block-level
          // wrapper stands for a line break.
          if ((tag === 'div' || tag === 'p') && out.length) out.push({ t: 'el', tag: 'br', kids: [] });
          out.push(...walk(el));
          return;
        }
        if (src === undefined && tag === 'br' && emptied) return;
        const nid = nextId++;
        nodes.set(nid, el);
        const node: EditNode = { t: 'el', tag, src, nid, kids: walk(el) };
        if (src === undefined && el.attributes.length) {
          node.attrs = Array.from(el.attributes)
            .filter((a) => !a.name.startsWith('data-cw') && a.name !== 'style' && a.name !== 'contenteditable')
            .map((a) => [a.name, a.value] as [string, string]);
        }
        out.push(node);
      }
    });
    return out;
  };
  return { kids: walk(block), nodes };
}

/**
 * Applies the host's answer to an edit: every sent node learns its new source index, then
 * adjacent text nodes are merged as the parser would.
 */
export function applyAck(block: Element, sent: Map<number, Node>, map: [number, number][]): void {
  for (const [nid, idx] of map) {
    const node = sent.get(nid);
    if (node) srcIndex.set(node, idx);
  }
  // Nodes the host did not map (dropped wrappers) must not keep an old index.
  for (const [nid, node] of sent) {
    if (!map.some(([n]) => n === nid)) srcIndex.delete(node);
  }
  block.normalize();
}

// ---------------------------------------------------------------------------------------
// Formatting (bold / italic / strikethrough)
// ---------------------------------------------------------------------------------------

export type FormatKind = 'bold' | 'italic' | 'strike';

export const FORMAT_TAGS: Record<FormatKind, string[]> = {
  bold: ['b', 'strong'],
  italic: ['i', 'em'],
  strike: ['s', 'del', 'strike'],
};

export const NEW_FORMAT_TAG: Record<FormatKind, string> = { bold: 'strong', italic: 'em', strike: 's' };

export const FORMAT_CSS: Record<FormatKind, { prop: string; on: string; off: string }> = {
  bold: { prop: 'font-weight', on: 'bold', off: 'normal' },
  italic: { prop: 'font-style', on: 'italic', off: 'normal' },
  strike: { prop: 'text-decoration', on: 'line-through', off: 'none' },
};

export function isFormatOn(el: Element, kind: FormatKind): boolean {
  const view = el.ownerDocument.defaultView;
  if (!view) return false;
  if (kind === 'bold') {
    const w = view.getComputedStyle(el).fontWeight;
    return w === 'bold' || w === 'bolder' || parseInt(w, 10) >= 600;
  }
  if (kind === 'italic') {
    const s = view.getComputedStyle(el).fontStyle;
    return s === 'italic' || s.startsWith('oblique');
  }
  // text-decoration is not inherited: look at the ancestors.
  for (let cur: Element | null = el; cur; cur = cur.parentElement) {
    const cs = view.getComputedStyle(cur);
    const line = cs.textDecorationLine || cs.textDecoration || '';
    if (line.includes('line-through')) return true;
  }
  return false;
}

export type FormatAction =
  | { kind: 'disabled'; on: boolean }
  | { kind: 'wrap'; on: false; range: Range }
  | { kind: 'wrapAll'; on: false }
  | { kind: 'unwrap'; on: true; element: Element }
  | { kind: 'css'; on: boolean; value: string | null };

function textNodesIn(block: Element, range: Range | null): Text[] {
  const doc = block.ownerDocument;
  const walker = doc.createTreeWalker(block, 4 /* SHOW_TEXT */);
  const out: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    if (!t.data.trim()) continue;
    if (range && !range.collapsed && !range.intersectsNode(t)) continue;
    if (range && !range.collapsed) {
      // Ignore nodes that the range only touches at their very edge.
      if (t === range.endContainer && range.endOffset === 0) continue;
      if (t === range.startContainer && range.startOffset === t.data.length) continue;
    }
    out.push(t);
  }
  return out;
}

function closestTagWithin(node: Node, block: Element, tags: string[]): Element | null {
  for (let cur = node.parentElement; cur && cur !== block; cur = cur.parentElement) {
    if (tags.includes(cur.localName)) return cur;
  }
  return null;
}

function coversWholeBlock(block: Element, range: Range): boolean {
  if (range.collapsed) return true;
  const all = textNodesIn(block, null);
  const inRange = textNodesIn(block, range);
  if (all.length !== inRange.length) return false;
  const first = all[0];
  const last = all[all.length - 1];
  const startOk = range.startContainer !== first || first.data.slice(0, range.startOffset).trim() === '';
  const endOk = range.endContainer !== last || last.data.slice(range.endOffset).trim() === '';
  return startOk && endOk;
}

/**
 * Decides what toggling a format does for the selection inside a block (§5.2 of the plan):
 * wrap/unwrap a format tag, change the block's inline style, or nothing (disabled).
 */
export function planFormat(block: Element, range: Range | null, kind: FormatKind): FormatAction {
  // Formatting tags inside SVG text would break the drawing.
  if (block.namespaceURI === 'http://www.w3.org/2000/svg') return { kind: 'disabled', on: false };
  const r = range && block.contains(range.commonAncestorContainer) ? range : null;
  const texts = textNodesIn(block, r);
  if (!texts.length) return { kind: 'disabled', on: false };
  const states = texts.map((t) => isFormatOn(t.parentElement || block, kind));
  const allOn = states.every(Boolean);
  const noneOn = states.every((s) => !s);
  if (!allOn && !noneOn) return { kind: 'disabled', on: false };
  const whole = !r || coversWholeBlock(block, r);
  const css = FORMAT_CSS[kind];
  const inlineValue = (block as HTMLElement).style?.getPropertyValue(css.prop) || '';

  if (allOn) {
    const tag = closestTagWithin(texts[0], block, FORMAT_TAGS[kind]);
    if (tag && texts.every((t) => tag.contains(t))) return { kind: 'unwrap', on: true, element: tag };
    if (!whole) return { kind: 'disabled', on: true };
    const blockOn = isFormatOn(block, kind);
    const allBlockTextsOn = textNodesIn(block, null).every((t) => isFormatOn(t.parentElement || block, kind));
    if (!blockOn || !allBlockTextsOn) return { kind: 'disabled', on: true };
    // Formatting comes from CSS: drop an inline "on" declaration, otherwise add "off".
    return { kind: 'css', on: true, value: inlineValue && inlineValue !== css.off ? null : css.off };
  }

  // Nothing formatted yet.
  if (inlineValue === css.off && whole) return { kind: 'css', on: false, value: null };
  if (r && !r.collapsed && !whole) {
    const sc = r.startContainer;
    const ec = r.endContainer;
    if (sc.nodeType === 3 && ec.nodeType === 3 && sc.parentNode === ec.parentNode) {
      return { kind: 'wrap', on: false, range: r };
    }
    return { kind: 'disabled', on: false };
  }
  return { kind: 'wrapAll', on: false };
}

export function unwrapElement(el: Element): void {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
}

/** Wraps the whole content of a block in a new element (trailing placeholders stay outside). */
export function wrapAll(block: Element, tag: string): Element {
  const wrapper = block.ownerDocument.createElement(tag);
  const kids = Array.from(block.childNodes).filter((n) => !isPlaceholder(n));
  if (kids.length) block.insertBefore(wrapper, kids[0]);
  else block.appendChild(wrapper);
  for (const k of kids) wrapper.appendChild(k);
  return wrapper;
}

// ---------------------------------------------------------------------------------------
// Positions (best-effort restore after reload)
// ---------------------------------------------------------------------------------------

export interface ScrollEntry {
  /** `b:<blockId>` or a DOM path of element-child indexes from <html>; '' = the document. */
  path: string;
  top: number;
  left: number;
}

export function elementPath(el: Element): string {
  const b = el.getAttribute('data-cw-b');
  if (b) return `b:${b}`;
  const parts: number[] = [];
  for (let cur: Element | null = el; cur && cur.parentElement; cur = cur.parentElement) {
    parts.unshift(Array.prototype.indexOf.call(cur.parentElement.children, cur));
  }
  return parts.join('.');
}

export function resolvePath(doc: Document, path: string): Element | null {
  if (path === '') return doc.scrollingElement || doc.documentElement;
  if (path.startsWith('b:')) return doc.querySelector(`[data-cw-b="${path.slice(2)}"]`);
  let cur: Element | null = doc.documentElement;
  for (const part of path.split('.')) {
    if (!cur) return null;
    cur = cur.children[Number(part)] || null;
  }
  return cur;
}
