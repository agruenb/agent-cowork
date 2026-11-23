/**
 * Turns a selection of diagram elements into a human-readable chat prompt prefix, e.g.
 * `In the diagram, regarding "Cloud Migration", "Vendor Selection" and the arrow between them:`
 *
 * Paired with an absolute file line reference, this works with every chat agent: the line
 * range is unambiguous for the agent, the labels are readable for the user.
 */

export interface SelectedDiagramElement {
  kind: 'node' | 'edge' | 'group';
  id: string;
  label: string;
  role?: string;
  line?: number;
  endLine?: number;
  from?: string;
  to?: string;
  fromLabel?: string;
  toLabel?: string;
}

type Lang = 'en' | 'de';

function q(label: string): string {
  const clean = (label || '').replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim();
  return `"${clean.replace(/"/g, "'")}"`;
}

function joinList(items: string[], lang: Lang): string {
  if (items.length <= 1) return items.join('');
  const and = lang === 'en' ? 'and' : 'und';
  return `${items.slice(0, -1).join(', ')} ${and} ${items[items.length - 1]}`;
}

function describeElement(el: SelectedDiagramElement, lang: Lang): string {
  const en = lang === 'en';
  if (el.kind === 'edge') {
    const label = el.label ? ` ${q(el.label)}` : '';
    return en
      ? `the arrow${label} from ${q(el.fromLabel || el.from || '')} to ${q(el.toLabel || el.to || '')}`
      : `dem Pfeil${label} von ${q(el.fromLabel || el.from || '')} nach ${q(el.toLabel || el.to || '')}`;
  }
  if (el.role === 'column') return en ? `the column ${q(el.label)}` : `der Spalte ${q(el.label)}`;
  if (el.role === 'card') return en ? `the card ${q(el.label)}` : `der Karte ${q(el.label)}`;
  if (el.kind === 'group') return en ? `the group ${q(el.label)}` : `der Gruppe ${q(el.label)}`;
  return q(el.label);
}

/**
 * Builds the natural-language part of the chat prompt for a diagram selection.
 * An empty selection refers to the whole diagram.
 */
export function describeDiagramSelection(elements: SelectedDiagramElement[], lang: Lang): string {
  if (elements.length === 0) {
    return lang === 'en' ? 'Regarding this diagram:' : 'Zu diesem Diagramm:';
  }

  const nonEdges = elements.filter((e) => e.kind !== 'edge');
  const edges = elements.filter((e) => e.kind === 'edge');
  const selectedNodeIds = new Set(nonEdges.filter((e) => e.kind === 'node').map((e) => e.id));

  const parts = nonEdges.map((e) => describeElement(e, lang));

  // "…and the arrow between them" reads better than repeating both labels
  const between = edges.filter((e) => e.from && e.to && selectedNodeIds.has(e.from) && selectedNodeIds.has(e.to));
  if (between.length === 1 && selectedNodeIds.size === 2) {
    parts.push(lang === 'en' ? 'the arrow between them' : 'dem Pfeil dazwischen');
    for (const e of edges) if (e !== between[0]) parts.push(describeElement(e, lang));
  } else {
    for (const e of edges) parts.push(describeElement(e, lang));
  }

  const list = joinList(parts, lang);
  return lang === 'en' ? `In the diagram, regarding ${list}:` : `Im Diagramm, zu ${list}:`;
}

/**
 * Returns the 1-based source line range (relative to the mermaid code) covered by a selection.
 */
export function getSelectionSourceRange(elements: SelectedDiagramElement[]): { start: number; end: number } | null {
  let start = Infinity;
  let end = -Infinity;
  for (const el of elements) {
    if (el.line === undefined) continue;
    start = Math.min(start, el.line);
    end = Math.max(end, el.endLine ?? el.line);
  }
  return Number.isFinite(start) ? { start, end } : null;
}
