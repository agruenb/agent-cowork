/**
 * Structural signature of a text block's content, computed identically from the parse5 tree
 * (extension host) and from the live DOM (bridge inside the deck iframe). A block whose DOM
 * signature differs from the source signature was changed by the page's own script and is
 * read-only.
 *
 * Non-breaking spaces count as plain spaces (see `write`).
 *
 * Attributes are ignored: decks add classes and inline styles at runtime all the time, and
 * that does not make the text any less editable.
 */

export const SigKind = {
  Element: 1,
  Text: 3,
  Comment: 8,
  Other: 0,
} as const;
export type SigKind = (typeof SigKind)[keyof typeof SigKind];

export interface SigAdapter<N> {
  kind(node: N): SigKind;
  /** Lower-case tag name for HTML, the adjusted (camelCase) name for SVG. */
  tag(node: N): string;
  text(node: N): string;
  children(node: N): ArrayLike<N>;
  /** Nodes that exist only in the rendered copy (e.g. a caret placeholder) are skipped. */
  skip?(node: N): boolean;
}

/** 32-bit FNV-1a, returned as base-36 text. Shared by host and bridge. */
export function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function write<N>(node: N, a: SigAdapter<N>, out: string[]): void {
  const kids = a.children(node);
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i];
    if (a.skip?.(child)) continue;
    switch (a.kind(child)) {
      case SigKind.Text:
        // The browser types U+00A0 where a space would collapse (end of a line, next to
        // another space); the file gets a plain space there. Both read the same.
        out.push('"', a.text(child).replace(/\u00a0/g, ' '), '"');
        break;
      case SigKind.Element:
        out.push('<', a.tag(child), '>');
        write(child, a, out);
        out.push('</>');
        break;
      case SigKind.Comment:
        out.push('<!>');
        break;
      default:
        break;
    }
  }
}

/** Signature text of the content of `node` (not including the node itself). */
export function signatureText<N>(node: N, a: SigAdapter<N>): string {
  const out: string[] = [];
  write(node, a, out);
  return out.join('');
}

/** Hashed signature of the content of `node`. */
export function blockSignature<N>(node: N, a: SigAdapter<N>): string {
  return fnv1a(signatureText(node, a));
}
