/**
 * Source mapping for HTML files rendered in the HTML editor.
 *
 * Parses the file with parse5 (spec-compliant, so the tree equals the browser's DOM) and
 * finds the text blocks a user can edit, the images a user can replace, and builds the
 * instrumented copy that is served to the iframe. The user's file is never modified here.
 *
 * Pure (no vscode / DOM): unit-tested in test/htmlSourceMap.test.ts.
 */
import { parse, parseFragment } from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import { blockSignature, SigAdapter, SigKind } from './signature';

type P5Node = DefaultTreeAdapterMap['node'];
type P5Element = DefaultTreeAdapterMap['element'];
type P5Text = DefaultTreeAdapterMap['textNode'];
type P5Parent = DefaultTreeAdapterMap['parentNode'];

const HTML_NS = 'http://www.w3.org/1999/xhtml';
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Inline tags that may be mixed with text inside one text block. */
const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'font', 'i',
  'img', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup',
  'time', 'u', 'var', 'wbr',
]);

/** Inline elements that are kept as a whole (their inside is never inspected). */
const ATOMIC_INLINE = new Set(['img', 'svg', 'br', 'wbr']);

/** Never contain editable text. */
const SKIP_TAGS = new Set([
  'head', 'script', 'style', 'template', 'textarea', 'noscript', 'iframe', 'object', 'embed',
  'select', 'option', 'optgroup', 'datalist', 'canvas', 'video', 'audio', 'math', 'title',
  'xmp', 'plaintext', 'noembed', 'noframes', 'input', 'meta', 'link', 'base',
]);

/** Elements that stay editable when empty (so a cleared text can be typed into again). */
const EMPTY_TEXT_CONTAINERS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'th', 'dt', 'dd', 'figcaption', 'caption',
  'blockquote', 'summary', 'legend', 'label', 'button', 'b', 'strong', 'i', 'em', 'a', 'small',
  'mark', 'code', 'pre',
]);

/** Skipped for text, but still visual items a user can point at for Cowork. */
const VISUAL_SKIP_TAGS = new Set(['canvas', 'video', 'audio', 'iframe', 'object', 'embed', 'select', 'textarea', 'input']);

/** Never Cowork boxes: the whole page, or nothing visible. */
const NON_BOX_TAGS = new Set(['html', 'body', 'br', 'wbr', 'hr', 'source', 'track', 'col', 'colgroup', 'area', 'map', 'param', 'slot']);

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
]);

export interface TextSlot {
  /** Source offsets of the text node. */
  start: number;
  end: number;
  /** Decoded text (equals the DOM text node's data). */
  value: string;
}

export interface InnerElement {
  tag: string;
  start: number;
  startTagEnd: number;
  /** Undefined when the element has no explicit end tag in the source. */
  endTagStart?: number;
  endTagEnd?: number;
  isVoid: boolean;
}

export interface InnerComment {
  start: number;
  end: number;
}

export interface StyleAttr {
  /** Offsets of the whole attribute (`style="..."`). */
  start: number;
  end: number;
  /** Offsets of the raw value (between the quotes). */
  valueStart: number;
  valueEnd: number;
  value: string;
  quote: '"' | "'" | '';
}

export interface BlockInfo {
  id: string;
  tag: string;
  start: number;
  startTagEnd: number;
  /** Offset right after the tag name inside the start tag (attribute insertion point). */
  tagNameEnd: number;
  innerStart: number;
  innerEnd: number;
  startLine: number;
  endLine: number;
  /** Signature hash of the block content (see signature.ts). */
  hash: string;
  /** Text nodes inside the block, in document order. */
  texts: TextSlot[];
  /** Elements inside the block, in document order. */
  elements: InnerElement[];
  /** Comments inside the block, in document order. */
  comments: InnerComment[];
  style?: StyleAttr;
}

export interface ImageInfo {
  id: string;
  kind: 'img' | 'bg';
  /** Offset of the element's start tag. */
  tagStart: number;
  tagNameEnd: number;
  /** Offsets of the raw URL text. For `img` the whole attribute value. */
  valueStart: number;
  valueEnd: number;
  value: string;
  /** Quote around an `img` src value; unquoted values are quoted when replaced. */
  quote: '"' | "'" | '';
  startLine: number;
  endLine: number;
}

/**
 * A visual item that is neither a text block nor an image (`<div class="card">`, a section,
 * a table, a chart canvas, an inline SVG): only pointed at for Cowork, never edited.
 */
export interface BoxInfo {
  id: string;
  tag: string;
  tagStart: number;
  tagNameEnd: number;
  startLine: number;
  endLine: number;
}

export interface HtmlSourceMap {
  blocks: Map<string, BlockInfo>;
  images: Map<string, ImageInfo>;
  boxes: Map<string, BoxInfo>;
  /** Where the bridge script goes in the instrumented copy. */
  bridgeOffset: number;
}

/** What the bridge needs per block: content hash and 1-based source lines. */
export interface BridgeBlockData {
  h: string;
  l: [number, number];
}

export interface BridgeMapData {
  blocks: Record<string, BridgeBlockData>;
  images: Record<string, [number, number]>;
  /** Cowork boxes: 1-based source lines. */
  boxes: Record<string, [number, number]>;
}

const p5Adapter: SigAdapter<P5Node> = {
  kind(n) {
    if (n.nodeName === '#text') return SigKind.Text;
    if (n.nodeName === '#comment') return SigKind.Comment;
    if ('tagName' in n) return SigKind.Element;
    return SigKind.Other;
  },
  tag: (n) => (n as P5Element).tagName,
  text: (n) => (n as P5Text).value,
  children: (n) => ('childNodes' in n ? (n as P5Parent).childNodes : []) as P5Node[],
};

function isElement(n: P5Node): n is P5Element {
  return 'tagName' in n;
}

function isText(n: P5Node): n is P5Text {
  return n.nodeName === '#text';
}

function isInlineTag(el: P5Element): boolean {
  if (el.namespaceURI === HTML_NS) return INLINE_TAGS.has(el.tagName);
  if (el.namespaceURI === SVG_NS) return el.tagName === 'tspan' || el.tagName === 'a' || el.tagName === 'svg';
  return false;
}

function isAtomic(el: P5Element): boolean {
  return ATOMIC_INLINE.has(el.tagName) && (el.namespaceURI === HTML_NS || el.tagName === 'svg');
}

/** True when all content is text, comments and simple inline elements (recursively). */
function isInlineOnly(el: P5Element): boolean {
  for (const child of el.childNodes) {
    if (isText(child) || child.nodeName === '#comment') continue;
    if (!isElement(child)) return false;
    if (!isInlineTag(child)) return false;
    if (isAtomic(child)) continue;
    if (!isInlineOnly(child)) return false;
  }
  return true;
}

function hasDirectText(el: P5Element): boolean {
  return el.childNodes.some((c) => isText(c) && c.value.trim().length > 0);
}

/** Tags a user can toggle (and the browser may add): wrapping a block's text in one keeps the block. */
const FORMAT_TAGS = new Set(['b', 'strong', 'i', 'em', 's', 'del', 'strike', 'u', 'mark', 'small', 'sub', 'sup', 'ins', 'code']);

function hasText(el: P5Element): boolean {
  for (const c of el.childNodes) {
    if (isText(c) && c.value.trim().length > 0) return true;
    if (isElement(c) && !isAtomic(c) && hasText(c)) return true;
  }
  return false;
}

/**
 * An element whose whole text sits in one formatting element (`<p><strong>7</strong></p>`)
 * is still the block, so making a text bold or not never moves the block (and its id).
 */
function textIsOneFormatChild(el: P5Element): boolean {
  const withText = el.childNodes.filter((c) => isElement(c) && !isAtomic(c) && hasText(c)) as P5Element[];
  return withText.length === 1 && withText[0].namespaceURI === HTML_NS && FORMAT_TAGS.has(withText[0].tagName);
}

function isEmptyContent(el: P5Element): boolean {
  return el.childNodes.every((c) => isText(c) && c.value.trim().length === 0);
}

function lineOf(el: P5Element): [number, number] {
  const loc = el.sourceCodeLocation!;
  return [loc.startLine, loc.endTag ? loc.endTag.endLine : loc.endLine];
}

function tagNameEndOf(source: string, startTagOffset: number): number {
  let i = startTagOffset + 1;
  while (i < source.length && !/[\s/>]/.test(source[i])) i++;
  return i;
}

function attrValueRange(
  source: string,
  attr: { startOffset: number; endOffset: number }
): { valueStart: number; valueEnd: number; quote: '"' | "'" | '' } | null {
  const raw = source.slice(attr.startOffset, attr.endOffset);
  const eq = raw.indexOf('=');
  if (eq < 0) return null;
  let i = eq + 1;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  const q = raw[i];
  if (q === '"' || q === "'") {
    return { valueStart: attr.startOffset + i + 1, valueEnd: attr.endOffset - 1, quote: q };
  }
  return { valueStart: attr.startOffset + i, valueEnd: attr.endOffset, quote: '' };
}

function styleAttrOf(source: string, el: P5Element): StyleAttr | undefined {
  const loc = el.sourceCodeLocation?.attrs?.style;
  if (!loc) return undefined;
  const r = attrValueRange(source, loc);
  if (!r) return undefined;
  return {
    start: loc.startOffset,
    end: loc.endOffset,
    valueStart: r.valueStart,
    valueEnd: r.valueEnd,
    value: source.slice(r.valueStart, r.valueEnd),
    quote: r.quote,
  };
}

function collectInner(
  el: P5Element,
  texts: TextSlot[],
  elements: InnerElement[],
  comments: InnerComment[]
): boolean {
  for (const child of el.childNodes) {
    const loc = child.sourceCodeLocation;
    if (!loc) return false;
    if (isText(child)) {
      texts.push({ start: loc.startOffset, end: loc.endOffset, value: child.value });
    } else if (child.nodeName === '#comment') {
      comments.push({ start: loc.startOffset, end: loc.endOffset });
    } else if (isElement(child)) {
      const eloc = child.sourceCodeLocation!;
      // Misnested formatting tags make the parser clone elements that share one start tag:
      // such a block cannot be written back unambiguously.
      if (!eloc.startTag || elements.some((e) => e.start === eloc.startTag!.startOffset)) return false;
      elements.push({
        tag: child.tagName,
        start: eloc.startTag.startOffset,
        startTagEnd: eloc.startTag.endOffset,
        endTagStart: eloc.endTag?.startOffset,
        endTagEnd: eloc.endTag?.endOffset,
        isVoid: VOID_TAGS.has(child.tagName) && child.namespaceURI === HTML_NS,
      });
      if (!collectInner(child, texts, elements, comments)) return false;
    }
  }
  return true;
}

/**
 * Builds the source map of an HTML document: text blocks, replaceable images and the bridge
 * insertion point. Block and image ids are paths of child indexes in the parsed tree, so they
 * stay stable across edits that only change the inside of a block.
 */
export function buildSourceMap(source: string): HtmlSourceMap {
  const doc = parse(source, { sourceCodeLocationInfo: true });
  const blocks = new Map<string, BlockInfo>();
  const images = new Map<string, ImageInfo>();
  const boxes = new Map<string, BoxInfo>();
  const usedTagStarts = new Map<number, string>();
  const ambiguous = new Set<number>();

  const claim = (offset: number, id: string): void => {
    // The adoption agency algorithm can clone an element (misnested formatting tags):
    // two tree elements then share one start tag. Such elements are never instrumented.
    const owner = usedTagStarts.get(offset);
    if (owner === undefined) usedTagStarts.set(offset, id);
    else if (owner !== id) ambiguous.add(offset);
  };

  const addImage = (el: P5Element, id: string): void => {
    const loc = el.sourceCodeLocation;
    if (!loc?.startTag) return;
    const [startLine, endLine] = lineOf(el);
    const tagNameEnd = tagNameEndOf(source, loc.startTag.startOffset);
    if (el.tagName === 'img' && el.namespaceURI === HTML_NS && loc.attrs?.src) {
      const r = attrValueRange(source, loc.attrs.src);
      if (!r) return;
      claim(loc.startTag.startOffset, id);
      images.set(id, {
        id, kind: 'img', tagStart: loc.startTag.startOffset, tagNameEnd, ...r, value: source.slice(r.valueStart, r.valueEnd), startLine, endLine,
      });
      return;
    }
    const style = styleAttrOf(source, el);
    if (!style) return;
    const m = /background(?:-image)?\s*:[^;]*?url\(\s*(['"]?)([^'")]+)\1\s*\)/i.exec(style.value);
    if (!m || /&[a-z#]/i.test(m[2])) return;
    const urlStart = style.valueStart + m.index + m[0].indexOf(m[2], m[0].indexOf('(') + 1);
    claim(loc.startTag.startOffset, id);
    images.set(id, {
      id, kind: 'bg', tagStart: loc.startTag.startOffset, tagNameEnd, valueStart: urlStart, valueEnd: urlStart + m[2].length, value: m[2], quote: '', startLine, endLine,
    });
  };

  const addBlock = (el: P5Element, id: string): void => {
    const loc = el.sourceCodeLocation;
    if (!loc?.startTag) return;
    const texts: TextSlot[] = [];
    const elements: InnerElement[] = [];
    const comments: InnerComment[] = [];
    if (!collectInner(el, texts, elements, comments)) return;
    const [startLine, endLine] = lineOf(el);
    claim(loc.startTag.startOffset, id);
    blocks.set(id, {
      id,
      tag: el.tagName,
      start: loc.startTag.startOffset,
      startTagEnd: loc.startTag.endOffset,
      tagNameEnd: tagNameEndOf(source, loc.startTag.startOffset),
      innerStart: loc.startTag.endOffset,
      innerEnd: loc.endTag ? loc.endTag.startOffset : loc.endOffset,
      startLine,
      endLine,
      hash: blockSignature<P5Node>(el, p5Adapter),
      texts,
      elements,
      comments,
      style: styleAttrOf(source, el),
    });
  };

  const addBox = (el: P5Element, id: string): void => {
    const loc = el.sourceCodeLocation;
    // Elements the parser added (implicit <tbody>) have no tag in the source to point at.
    if (!loc?.startTag || NON_BOX_TAGS.has(el.tagName) || images.has(id)) return;
    const [startLine, endLine] = lineOf(el);
    claim(loc.startTag.startOffset, id);
    boxes.set(id, { id, tag: el.tagName, tagStart: loc.startTag.startOffset, tagNameEnd: tagNameEndOf(source, loc.startTag.startOffset), startLine, endLine });
  };

  /** Images inside a text block (`<p>Logo <img src=…> text</p>`) stay replaceable. */
  const collectImages = (node: P5Element, path: string): void => {
    node.childNodes.forEach((child, index) => {
      if (!isElement(child) || child.namespaceURI !== HTML_NS) return;
      const id = `${path}.${index}`;
      addImage(child, id);
      if (!isAtomic(child)) collectImages(child, id);
    });
  };

  const walk = (node: P5Parent, path: string): void => {
    node.childNodes.forEach((child, index) => {
      if (!isElement(child)) return;
      const id = path ? `${path}.${index}` : String(index);
      const el = child;
      if (SKIP_TAGS.has(el.tagName) && el.namespaceURI !== SVG_NS) {
        if (el.namespaceURI === HTML_NS && VISUAL_SKIP_TAGS.has(el.tagName)) addBox(el, id);
        return;
      }
      if (el.namespaceURI === SVG_NS) {
        // An inline SVG (a diagram, an icon) is one Cowork box; its shapes are not.
        if (el.tagName === 'svg' && node.nodeName !== 'svg') addBox(el, id);
        if (el.tagName === 'style' || el.tagName === 'script' || el.tagName === 'title' || el.tagName === 'desc') return;
        if (el.tagName === 'text' || el.tagName === 'tspan') {
          if (isInlineOnly(el) && hasDirectText(el)) {
            addBlock(el, id);
            return;
          }
        }
        if (el.tagName === 'foreignObject' || el.childNodes.length) walk(el, id);
        return;
      }
      if (el.namespaceURI !== HTML_NS) return;

      addImage(el, id);
      if (el.tagName === 'img') return;

      if (isInlineOnly(el)) {
        if (hasDirectText(el) || textIsOneFormatChild(el)) {
          addBlock(el, id);
          collectImages(el, id);
          return;
        }
        if (isEmptyContent(el)) {
          if (EMPTY_TEXT_CONTAINERS.has(el.tagName)) addBlock(el, id);
          else if (!isInlineTag(el)) addBox(el, id);
          return;
        }
      }
      if (!isInlineTag(el)) addBox(el, id);
      walk(el, id);
    });
  };

  walk(doc, '');

  for (const offset of ambiguous) {
    for (const [id, b] of blocks) if (b.start === offset) blocks.delete(id);
    for (const [id, img] of images) if (img.tagStart === offset) images.delete(id);
    for (const [id, box] of boxes) if (box.tagStart === offset) boxes.delete(id);
  }

  return { blocks, images, boxes, bridgeOffset: findBridgeOffset(doc) };
}

function findBridgeOffset(doc: DefaultTreeAdapterMap['document']): number {
  let docTypeEnd = 0;
  for (const child of doc.childNodes) {
    if (child.nodeName === '#documentType' && child.sourceCodeLocation) {
      docTypeEnd = child.sourceCodeLocation.endOffset;
    }
    if (isElement(child) && child.tagName === 'html') {
      const head = child.childNodes.find((c) => isElement(c) && c.tagName === 'head') as P5Element | undefined;
      if (head?.sourceCodeLocation?.startTag) return head.sourceCodeLocation.startTag.endOffset;
      if (child.sourceCodeLocation?.startTag) return child.sourceCodeLocation.startTag.endOffset;
    }
  }
  return docTypeEnd;
}

/** Data sent to the bridge: per-block hash and lines, per-image lines. */
export function bridgeMapData(map: HtmlSourceMap): BridgeMapData {
  const blocks: Record<string, BridgeBlockData> = {};
  for (const b of map.blocks.values()) blocks[b.id] = { h: b.hash, l: [b.startLine, b.endLine] };
  const images: Record<string, [number, number]> = {};
  for (const img of map.images.values()) images[img.id] = [img.startLine, img.endLine];
  const boxes: Record<string, [number, number]> = {};
  for (const box of map.boxes.values()) boxes[box.id] = [box.startLine, box.endLine];
  return { blocks, images, boxes };
}

export interface InstrumentOptions {
  /** Markup inserted as the first child of <head> (the bridge script tag). */
  bridgeTag: string;
}

/**
 * Builds the instrumented copy that the iframe renders: `data-cw-b` on text blocks,
 * `data-cw-img` on replaceable images, `data-cw-x` on Cowork boxes and the bridge script. Never written to the user's file.
 */
export function instrumentHtml(source: string, map: HtmlSourceMap, opts: InstrumentOptions): string {
  const inserts: { offset: number; text: string; order: number }[] = [];
  for (const b of map.blocks.values()) inserts.push({ offset: b.tagNameEnd, text: ` data-cw-b="${b.id}"`, order: 1 });
  for (const img of map.images.values()) inserts.push({ offset: img.tagNameEnd, text: ` data-cw-img="${img.id}"`, order: 2 });
  for (const box of map.boxes.values()) inserts.push({ offset: box.tagNameEnd, text: ` data-cw-x="${box.id}"`, order: 3 });
  inserts.push({ offset: map.bridgeOffset, text: opts.bridgeTag, order: 0 });
  inserts.sort((a, b) => a.offset - b.offset || a.order - b.order);
  let out = '';
  let pos = 0;
  for (const ins of inserts) {
    out += source.slice(pos, ins.offset) + ins.text;
    pos = ins.offset;
  }
  return out + source.slice(pos);
}

// ---------------------------------------------------------------------------------------
// Decoding with an offset map (used to patch only the changed span of a text node)
// ---------------------------------------------------------------------------------------

export interface DecodedSegment {
  /** Offsets relative to the start of the raw text. */
  srcStart: number;
  srcEnd: number;
  decStart: number;
  decEnd: number;
}

export interface DecodedText {
  text: string;
  segments: DecodedSegment[];
}

const ENTITY_RE = /&(?:#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[A-Za-z][A-Za-z0-9]*;?)/g;
const entityCache = new Map<string, string>();

function decodeEntity(raw: string): string {
  let v = entityCache.get(raw);
  if (v === undefined) {
    const frag = parseFragment(raw);
    v = frag.childNodes.map((c) => (c.nodeName === '#text' ? (c as P5Text).value : '')).join('');
    entityCache.set(raw, v);
  }
  return v;
}

/**
 * Decodes raw text-node source (entities, CRLF) and records which source span produced
 * which decoded span, so a diff in decoded text maps back to source offsets.
 */
export function decodeWithMap(raw: string): DecodedText {
  const segments: DecodedSegment[] = [];
  let text = '';
  const pushLiteral = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const ch = raw[i];
      if (ch === '\r') {
        const end = raw[i + 1] === '\n' ? i + 2 : i + 1;
        segments.push({ srcStart: i, srcEnd: end, decStart: text.length, decEnd: text.length + 1 });
        text += '\n';
        i = end - 1;
        continue;
      }
      const code = ch.charCodeAt(0);
      const isHigh = code >= 0xd800 && code <= 0xdbff && i + 1 < to;
      const len = isHigh ? 2 : 1;
      segments.push({ srcStart: i, srcEnd: i + len, decStart: text.length, decEnd: text.length + len });
      text += raw.slice(i, i + len);
      i += len - 1;
    }
  };
  let pos = 0;
  ENTITY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ENTITY_RE.exec(raw))) {
    pushLiteral(pos, m.index);
    const decoded = decodeEntity(m[0]);
    if (decoded === m[0]) {
      pushLiteral(m.index, m.index + m[0].length);
    } else {
      segments.push({ srcStart: m.index, srcEnd: m.index + m[0].length, decStart: text.length, decEnd: text.length + decoded.length });
      text += decoded;
    }
    pos = m.index + m[0].length;
  }
  pushLiteral(pos, raw.length);
  return { text, segments };
}
