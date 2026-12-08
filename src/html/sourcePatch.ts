/**
 * Turns edit operations from the HTML editor into minimal text patches on the source.
 *
 * - Text changes replace only the changed span of a text node; entities and whitespace
 *   around it stay byte-identical.
 * - Structure changes (formatting, line breaks) regenerate the block's inner HTML from the
 *   edited tree, reusing the original source of every node that still exists, and then
 *   shrink the result to the changed span.
 *
 * Pure (no vscode / DOM): unit-tested in test/htmlSourcePatch.test.ts.
 */
import { BlockInfo, decodeWithMap, ImageInfo, StyleAttr, TextSlot } from './sourceMap';
import { blockSignature, SigAdapter, SigKind } from './signature';

/**
 * Edited block content as serialized by the bridge. `src` is the index of the node in the
 * block's source (k-th text / element / comment), when the DOM node came from the source.
 * `nid` is a temporary id the bridge uses to learn the new source index after the write.
 */
export type EditNode =
  | { t: 'text'; v: string; src?: number; nid?: number }
  | { t: 'el'; tag: string; src?: number; nid?: number; attrs?: [string, string][]; kids: EditNode[] }
  | { t: 'comment'; v: string; src?: number; nid?: number };

export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
]);

/** Tag names the bridge may create. Anything else is written as a span. */
const SAFE_NEW_TAGS = new Set(['strong', 'em', 's', 'br', 'b', 'i', 'del', 'span', 'u', 'sub', 'sup', 'mark', 'code']);

export function applyTextEdit(source: string, edit: TextEdit): string {
  return source.slice(0, edit.start) + edit.text + source.slice(edit.end);
}

/** Smallest edit that turns `oldText` (at `offset` in the source) into `newText`. */
export function minimalEdit(oldText: string, newText: string, offset: number): TextEdit | null {
  if (oldText === newText) return null;
  let p = 0;
  const max = Math.min(oldText.length, newText.length);
  while (p < max && oldText.charCodeAt(p) === newText.charCodeAt(p)) p++;
  let s = 0;
  while (
    s < max - p &&
    oldText.charCodeAt(oldText.length - 1 - s) === newText.charCodeAt(newText.length - 1 - s)
  ) {
    s++;
  }
  return { start: offset + p, end: offset + oldText.length - s, text: newText.slice(p, newText.length - s) };
}

export function escapeText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\u00a0/g, '&nbsp;');
}

function escapeAttr(value: string, quote: '"' | "'"): string {
  let v = value.replace(/&/g, '&amp;');
  v = quote === '"' ? v.replace(/"/g, '&quot;') : v.replace(/'/g, '&#39;');
  return v;
}

function isSpace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\u00a0' || ch === '\t' || ch === '\n';
}

/**
 * The browser inserts U+00A0 for spaces typed next to other spaces or at the end of a line.
 * A single one between words is written as a plain space; ones that keep a double space
 * visible stay non-breaking.
 */
function normalizeTypedSpaces(full: string, from: number, to: number): string {
  let out = '';
  for (let i = from; i < to; i++) {
    const ch = full[i];
    if (ch === '\u00a0' && !isSpace(full[i - 1]) && !isSpace(full[i + 1])) {
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Source text for a text slot whose decoded value changed to `value`: only the changed span
 * (common prefix / suffix in decoded text, snapped to entity boundaries) is rewritten.
 */
export function patchTextSlot(source: string, slot: TextSlot, value: string): string {
  const raw = source.slice(slot.start, slot.end);
  const decoded = decodeWithMap(raw);
  if (decoded.text !== slot.value) {
    // Decoding disagrees with the parser (exotic entity): rewrite the whole slot.
    return escapeText(normalizeTypedSpaces(value, 0, value.length));
  }
  if (decoded.text === value) return raw;
  const old = decoded.text;
  let p = 0;
  const max = Math.min(old.length, value.length);
  while (p < max && old.charCodeAt(p) === value.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && old.charCodeAt(old.length - 1 - s) === value.charCodeAt(value.length - 1 - s)) s++;
  // Snap the changed range to segment boundaries, so an entity is never cut in half.
  const segs = decoded.segments;
  let startSeg = 0;
  while (startSeg < segs.length && segs[startSeg].decEnd <= p) startSeg++;
  let endSeg = segs.length;
  while (endSeg > startSeg && segs[endSeg - 1].decStart >= old.length - s) endSeg--;
  const decFrom = startSeg < segs.length ? segs[startSeg].decStart : old.length;
  const decTo = endSeg > 0 && endSeg > startSeg ? segs[endSeg - 1].decEnd : decFrom;
  const srcFrom = startSeg < segs.length ? segs[startSeg].srcStart : raw.length;
  const srcTo = endSeg > startSeg ? segs[endSeg - 1].srcEnd : srcFrom;
  const tail = old.length - decTo;
  const newMid = normalizeTypedSpaces(value, decFrom, value.length - tail);
  const oldMid = old.slice(decFrom, decTo);
  if (newMid === oldMid) {
    return raw;
  }
  return raw.slice(0, srcFrom) + escapeText(newMid) + raw.slice(srcTo);
}

/**
 * Raw source for a new text node whose text is a piece of an original text node (the browser
 * split it, e.g. when a word was made bold): reuses the original spelling (entities).
 */
function rawForPiece(source: string, block: BlockInfo, value: string): string | null {
  if (!value) return '';
  for (const slot of block.texts) {
    const idx = slot.value.indexOf(value);
    if (idx < 0) continue;
    const raw = source.slice(slot.start, slot.end);
    const decoded = decodeWithMap(raw);
    if (decoded.text !== slot.value) continue;
    const first = decoded.segments.find((seg) => seg.decStart === idx);
    const last = decoded.segments.find((seg) => seg.decEnd === idx + value.length);
    if (first && last) return raw.slice(first.srcStart, last.srcEnd);
  }
  return null;
}

function newElementSource(node: Extract<EditNode, { t: 'el' }>, inner: string): string {
  const tag = SAFE_NEW_TAGS.has(node.tag) ? node.tag : 'span';
  const attrs = (node.attrs || [])
    .filter(([name]) => /^[a-zA-Z_:][-a-zA-Z0-9_:.]*$/.test(name) && !name.startsWith('data-cw'))
    .map(([name, value]) => ` ${name}="${escapeAttr(value, '"')}"`)
    .join('');
  if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

/** Generates inner HTML for edited block content, reusing original source where possible. */
export function generateInner(source: string, block: BlockInfo, kids: EditNode[]): string {
  const gen = (nodes: EditNode[]): string => {
    let out = '';
    for (const node of nodes) {
      if (node.t === 'text') {
        const slot = node.src !== undefined ? block.texts[node.src] : undefined;
        if (slot) out += patchTextSlot(source, slot, node.v);
        else out += rawForPiece(source, block, node.v) ?? escapeText(normalizeTypedSpaces(node.v, 0, node.v.length));
      } else if (node.t === 'comment') {
        const c = node.src !== undefined ? block.comments[node.src] : undefined;
        out += c ? source.slice(c.start, c.end) : `<!--${node.v.replace(/--/g, '- -')}-->`;
      } else {
        const orig = node.src !== undefined ? block.elements[node.src] : undefined;
        if (orig && orig.tag === node.tag) {
          const startTag = source.slice(orig.start, orig.startTagEnd);
          if (orig.isVoid) {
            out += startTag;
          } else {
            const end = orig.endTagStart !== undefined ? source.slice(orig.endTagStart, orig.endTagEnd) : '';
            out += startTag + gen(node.kids) + end;
          }
        } else {
          out += newElementSource(node, gen(node.kids));
        }
      }
    }
    return out;
  };
  return gen(kids);
}

/** Minimal patch that replaces a block's content with the edited tree. */
export function patchBlockContent(source: string, block: BlockInfo, kids: EditNode[]): TextEdit | null {
  const oldInner = source.slice(block.innerStart, block.innerEnd);
  const newInner = generateInner(source, block, kids);
  return minimalEdit(oldInner, newInner, block.innerStart);
}

// ---------------------------------------------------------------------------------------
// Inline style declarations
// ---------------------------------------------------------------------------------------

/**
 * Sets (value) or removes (null) one declaration in a style attribute value. The rest of the
 * value is kept byte-identical, so adding and then removing a declaration is a round trip.
 */
export function setStyleDeclaration(styleValue: string, prop: string, value: string | null): string {
  const parts = styleValue.split(';');
  const idx = parts.findIndex((p) => p.split(':')[0].trim().toLowerCase() === prop.toLowerCase());
  if (value === null) {
    if (idx < 0) return styleValue;
    parts.splice(idx, 1);
    const joined = parts.join(';');
    return joined.trim() === '' ? '' : joined;
  }
  if (idx >= 0) {
    const part = parts[idx];
    const colon = part.indexOf(':');
    const lead = part.slice(colon + 1).match(/^\s*/)![0];
    const trail = part.match(/\s*$/)![0];
    parts[idx] = `${part.slice(0, colon + 1)}${lead}${value}${trail}`;
    return parts.join(';');
  }
  const trimmed = styleValue.trimEnd();
  if (trimmed.trim() === '') return `${prop}: ${value}`;
  if (trimmed.endsWith(';')) return `${styleValue} ${prop}: ${value};`;
  return `${styleValue}; ${prop}: ${value}`;
}

/** Patch for one inline style declaration on a block's own start tag. */
export function patchBlockStyle(
  source: string,
  block: { tagNameEnd: number; style?: StyleAttr },
  prop: string,
  value: string | null
): TextEdit | null {
  const style = block.style;
  if (!style) {
    if (value === null) return null;
    return { start: block.tagNameEnd, end: block.tagNameEnd, text: ` style="${prop}: ${value}"` };
  }
  const next = setStyleDeclaration(style.value, prop, value);
  if (next === style.value) return null;
  if (next === '') {
    // Remove the whole attribute together with the whitespace before it.
    let start = style.start;
    while (start > 0 && /\s/.test(source[start - 1])) start--;
    return { start, end: style.end, text: '' };
  }
  if (style.quote === '') {
    return { start: style.valueStart, end: style.valueEnd, text: `"${escapeAttr(next, '"')}"` };
  }
  return minimalEdit(style.value, next, style.valueStart);
}

/** Patch that replaces an image's URL (the `src` value, or the `url()` of a background). */
export function patchImageSrc(image: ImageInfo, newSrc: string): TextEdit {
  if (image.kind === 'bg') {
    const safe = newSrc.replace(/["'()\s]/g, (c) => encodeURIComponent(c));
    return { start: image.valueStart, end: image.valueEnd, text: safe };
  }
  if (image.quote === '') {
    return { start: image.valueStart, end: image.valueEnd, text: `"${escapeAttr(newSrc, '"')}"` };
  }
  return { start: image.valueStart, end: image.valueEnd, text: escapeAttr(newSrc, image.quote) };
}

// ---------------------------------------------------------------------------------------
// Learning the new source indexes of edited nodes
// ---------------------------------------------------------------------------------------

type NormNode =
  | { t: 'text'; v: string; nids: number[] }
  | { t: 'el'; tag: string; nids: number[]; kids: NormNode[] }
  | { t: 'comment'; v: string; nids: number[] };

/** Same normalization the parser applies: adjacent text merges, empty text disappears. */
function normalizeTree(nodes: EditNode[]): NormNode[] {
  const out: NormNode[] = [];
  for (const n of nodes) {
    const nids = n.nid !== undefined ? [n.nid] : [];
    if (n.t === 'text') {
      if (n.v === '') {
        continue;
      }
      const last = out[out.length - 1];
      if (last && last.t === 'text') {
        last.v += n.v;
        last.nids.push(...nids);
      } else {
        out.push({ t: 'text', v: n.v, nids });
      }
    } else if (n.t === 'comment') {
      out.push({ t: 'comment', v: n.v, nids });
    } else {
      const tag = n.src !== undefined ? n.tag : SAFE_NEW_TAGS.has(n.tag) ? n.tag : 'span';
      out.push({ t: 'el', tag, nids, kids: VOID_TAGS.has(tag) ? [] : normalizeTree(n.kids) });
    }
  }
  return out;
}

const normAdapter: SigAdapter<NormNode | { kids: NormNode[] }> = {
  kind: (n) => ('t' in n ? (n.t === 'text' ? SigKind.Text : n.t === 'el' ? SigKind.Element : SigKind.Comment) : SigKind.Element),
  tag: (n) => ('t' in n && n.t === 'el' ? n.tag : ''),
  text: (n) => ('t' in n && n.t === 'text' ? n.v : ''),
  children: (n) => ('kids' in n ? n.kids : []),
};

/**
 * After a block was rewritten from `kids` and the document re-parsed, maps each edit node id
 * to its new index in `block` (k-th text / element / comment). Returns null when the parsed
 * block does not have the structure of the edited tree (the bridge then reloads the frame).
 */
export function alignEditTree(kids: EditNode[], block: BlockInfo): [number, number][] | null {
  const norm = normalizeTree(kids);
  if (blockSignature<NormNode | { kids: NormNode[] }>({ kids: norm }, normAdapter) !== block.hash) {
    return null;
  }
  const map: [number, number][] = [];
  let ti = 0;
  let ei = 0;
  let ci = 0;
  const walk = (nodes: NormNode[]) => {
    for (const n of nodes) {
      if (n.t === 'text') {
        for (const nid of n.nids) map.push([nid, ti]);
        ti++;
      } else if (n.t === 'comment') {
        for (const nid of n.nids) map.push([nid, ci]);
        ci++;
      } else {
        for (const nid of n.nids) map.push([nid, ei]);
        ei++;
        walk(n.kids);
      }
    }
  };
  walk(norm);
  if (ti !== block.texts.length || ei !== block.elements.length || ci !== block.comments.length) return null;
  return map;
}
