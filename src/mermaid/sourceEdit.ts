/**
 * Minimal source patches for visual diagram edits (rename, add, connect, delete, move,
 * shape, color, comment).
 *
 * Every function takes the mermaid code of one block and returns the patched code, touching
 * only the lines that belong to the edited elements. Formatting, ordering and `%%` comments
 * written by the user or an agent survive. Line numbers are 1-based and relative to `code`
 * (the same numbering the renderer writes into `data-mm-line`).
 */

import { NodeShape } from './types';
import {
  formatNodeToken,
  parseConnector,
  parseNodeToken,
  splitFlowchartStatement,
} from './diagrams/flowchart';

export type EditableDiagramType = 'flowchart' | 'mindmap' | 'kanban';

/** A diagram element addressed by an edit, as read from its `data-mm-*` attributes. */
export interface DiagramEditTarget {
  kind: 'node' | 'edge' | 'group';
  id: string;
  role?: string;
  line?: number;
  endLine?: number;
  from?: string;
  to?: string;
}

export interface DiagramEditResult {
  code: string;
  /** Element to select after the edit: by key (`node:N1`) or by source line. */
  selectKey?: string;
  selectLine?: number;
}

export function isEditableDiagramType(type: string): type is EditableDiagramType {
  return type === 'flowchart' || type === 'mindmap' || type === 'kanban';
}

function leadingWhitespace(line: string): string {
  return line.match(/^\s*/)?.[0] || '';
}

function indentWidth(line: string): number {
  return leadingWhitespace(line).replace(/\t/g, '    ').length;
}

function isBlankOrComment(line: string): boolean {
  const t = line.trim();
  return !t || t.startsWith('%%');
}

function sanitizeLabel(label: string): string {
  return label.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Splits a flowchart statement line into the statement body and a tail made of a trailing
 * `;` separator and/or an inline `%%` comment, so patches never touch the tail.
 */
function splitStatementTail(rawLine: string): { indent: string; body: string; tail: string } {
  const indent = leadingWhitespace(rawLine);
  let rest = rawLine.slice(indent.length);
  let tail = '';
  const commentIdx = rest.indexOf('%%');
  if (commentIdx > 0) {
    tail = rest.slice(commentIdx);
    rest = rest.slice(0, commentIdx);
  }
  const sep = rest.match(/\s*;[;\s]*$/);
  if (sep) {
    tail = sep[0] + tail;
    rest = rest.slice(0, rest.length - sep[0].length);
  } else {
    const ws = rest.match(/\s+$/);
    if (ws && tail) {
      tail = ws[0] + tail;
      rest = rest.slice(0, rest.length - ws[0].length);
    }
  }
  return { indent, body: rest, tail };
}

const FLOWCHART_NON_STATEMENT = /^(?:graph|flowchart|subgraph|end$|style\s|classDef\s|class\s|click\s|linkStyle\s|direction\s|accTitle|accDescr)/i;

function isFlowchartStatement(line: string): boolean {
  const t = line.trim();
  if (!t || t.startsWith('%%')) return false;
  return !FLOWCHART_NON_STATEMENT.test(t);
}

/** Collects every node id used in a flowchart. */
function collectFlowchartIds(lines: string[]): Set<string> {
  const ids = new Set<string>();
  for (const line of lines) {
    if (!isFlowchartStatement(line)) continue;
    const { body } = splitStatementTail(line);
    for (const seg of splitFlowchartStatement(body).segments) {
      const parsed = parseNodeToken(seg.text);
      if (parsed) ids.add(parsed.id);
    }
  }
  return ids;
}

/** Returns an id with the given prefix that does not occur in `taken`. */
function uniqueId(prefix: string, taken: Set<string>): string {
  let n = 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** Indentation used for top-level flowchart statements (after the header line). */
function flowchartStatementIndent(lines: string[]): string {
  for (const line of lines) {
    if (!line.trim() || /^\s*(?:graph|flowchart)\b/i.test(line)) continue;
    return leadingWhitespace(line) || '    ';
  }
  return '    ';
}

/**
 * Finds the segment that writes node `id` on a line, preferring one with a label bracket.
 */
function findNodeSegment(
  line: string,
  id: string
): { indent: string; body: string; tail: string; start: number; end: number; text: string } | null {
  if (!isFlowchartStatement(line)) return null;
  const parts = splitStatementTail(line);
  const segs = splitFlowchartStatement(parts.body).segments;
  let fallback: typeof segs[number] | null = null;
  for (const seg of segs) {
    const parsed = parseNodeToken(seg.text);
    if (!parsed || parsed.id !== id) continue;
    if (parsed.hasLabel) return { ...parts, ...seg };
    if (!fallback) fallback = seg;
  }
  return fallback ? { ...parts, ...fallback } : null;
}

/**
 * Locates the line that defines a flowchart node's label/shape (or its first mention).
 */
function locateFlowchartNode(lines: string[], id: string, hintLine?: number): number {
  if (hintLine !== undefined) {
    const idx = hintLine - 1;
    if (idx >= 0 && idx < lines.length && findNodeSegment(lines[idx], id)) return idx;
  }
  let firstMention = -1;
  let lastLabeled = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!isFlowchartStatement(lines[i])) continue;
    const { body } = splitStatementTail(lines[i]);
    for (const seg of splitFlowchartStatement(body).segments) {
      const parsed = parseNodeToken(seg.text);
      if (!parsed || parsed.id !== id) continue;
      if (firstMention < 0) firstMention = i;
      if (parsed.hasLabel) lastLabeled = i;
    }
  }
  return lastLabeled >= 0 ? lastLabeled : firstMention;
}

/** Rewrites the token of node `id` on line `idx` with a transformed token. */
function rewriteNodeToken(
  lines: string[],
  idx: number,
  id: string,
  build: (parsed: NonNullable<ReturnType<typeof parseNodeToken>>) => string
): boolean {
  const seg = findNodeSegment(lines[idx], id);
  if (!seg) return false;
  const parsed = parseNodeToken(seg.text);
  if (!parsed) return false;
  const lead = seg.text.match(/^\s*/)?.[0] || '';
  const trail = seg.text.match(/\s*$/)?.[0] || '';
  const newBody = seg.body.slice(0, seg.start) + lead + build(parsed) + trail + seg.body.slice(seg.end);
  lines[idx] = seg.indent + newBody + seg.tail;
  return true;
}

function buildConnector(
  linkType: 'solid' | 'dashed' | 'thick',
  arrowType: 'arrow' | 'none',
  label: string,
  bidirectional = false
): string {
  let base: string;
  if (linkType === 'dashed') base = arrowType === 'arrow' ? '-.->' : '-.-';
  else if (linkType === 'thick') base = arrowType === 'arrow' ? '==>' : '===';
  else base = arrowType === 'arrow' ? '-->' : '---';
  if (bidirectional && arrowType === 'arrow') base = '<' + base;
  const clean = sanitizeLabel(label).replace(/\|/g, '/');
  return clean ? `${base}|${clean}|` : base;
}

/** Finds connector index `c` on a statement whose neighbours are `from` and `to`. */
function findEdgeConnector(line: string, from: string, to: string): number {
  if (!isFlowchartStatement(line)) return -1;
  const { body } = splitStatementTail(line);
  const { segments, connectors } = splitFlowchartStatement(body);
  for (let c = 0; c < connectors.length; c++) {
    const a = parseNodeToken(segments[c]?.text || '');
    const b = parseNodeToken(segments[c + 1]?.text || '');
    if (a?.id === from && b?.id === to) return c;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Mindmap / kanban line helpers
// ---------------------------------------------------------------------------

/**
 * Replaces the visible text of a mindmap node line, preserving id, shape and `:::class`/icon.
 */
function rewriteMindmapContent(content: string, newLabel: string): string {
  const label = sanitizeLabel(newLabel);
  let suffix = '';
  let core = content;
  const cls = core.match(/(\s*:::[a-zA-Z0-9_ -]+)$/);
  if (cls) {
    suffix = cls[1] + suffix;
    core = core.slice(0, core.length - cls[1].length);
  }
  const shapes: Array<[RegExp, string, string]> = [
    [/^([a-zA-Z0-9_.-]+\s*)?\(\((.*)\)\)$/, '((', '))'],
    [/^([a-zA-Z0-9_.-]+\s*)?\[(.*)\]$/, '[', ']'],
    [/^([a-zA-Z0-9_.-]+\s*)?\)\)(.*)\(\($/, '))', '(('],
    [/^([a-zA-Z0-9_.-]+\s*)?\)(.*)\($/, ')', '('],
    [/^([a-zA-Z0-9_.-]+\s*)?\{\{(.*)\}\}$/, '{{', '}}'],
    [/^([a-zA-Z0-9_.-]+\s*)?\((.*)\)$/, '(', ')'],
  ];
  for (const [re, open, close] of shapes) {
    const m = core.match(re);
    if (m) {
      const needsQuotes = /[()[\]{}]/.test(label);
      return `${m[1] || ''}${open}${needsQuotes ? `"${label.replace(/"/g, "'")}"` : label}${close}${suffix}`;
    }
  }
  if (/[()[\]{}]/.test(label)) return `["${label.replace(/"/g, "'")}"]${suffix}`;
  return `${label}${suffix}`;
}

/** Replaces the visible text of a kanban column or card line, keeping id and `@{...}` metadata. */
function rewriteKanbanContent(content: string, newLabel: string): string {
  const label = sanitizeLabel(newLabel).replace(/[[\]]/g, (c) => (c === '[' ? '(' : ')'));
  const bracket = content.match(/^([a-zA-Z0-9_.-]*)\[(.*?)\](.*)$/);
  if (bracket) return `${bracket[1]}[${label}]${bracket[3]}`;
  if (content.startsWith('- ')) return `- ${label}`;
  return label;
}

/** Indentation of the first child line inside the range (exclusive of the head line). */
function firstChildIndent(lines: string[], headIdx: number, endIdx: number): string | null {
  const headWidth = indentWidth(lines[headIdx]);
  for (let i = headIdx + 1; i <= endIdx && i < lines.length; i++) {
    if (isBlankOrComment(lines[i])) continue;
    if (indentWidth(lines[i]) > headWidth) return leadingWhitespace(lines[i]);
  }
  return null;
}

function childIndentFor(lines: string[], headIdx: number, endIdx: number): string {
  return firstChildIndent(lines, headIdx, endIdx) ?? leadingWhitespace(lines[headIdx]) + '  ';
}

/** Re-indents a block of lines so its first line gets `newIndent`, keeping relative depth. */
function reindentBlock(block: string[], newIndent: string): string[] {
  const baseWidth = indentWidth(block[0] || '');
  return block.map((line) => {
    if (!line.trim()) return line;
    const extra = Math.max(0, indentWidth(line) - baseWidth);
    return newIndent + ' '.repeat(extra) + line.trimStart();
  });
}

// ---------------------------------------------------------------------------
// Public edit operations
// ---------------------------------------------------------------------------

/**
 * Renames a node, edge label, subgraph, mindmap node, kanban card or column.
 */
export function renameDiagramElement(
  code: string,
  type: EditableDiagramType,
  target: DiagramEditTarget,
  newLabel: string
): DiagramEditResult | null {
  const lines = code.split('\n');
  const label = sanitizeLabel(newLabel);

  if (type === 'flowchart') {
    if (target.kind === 'node') {
      const idx = locateFlowchartNode(lines, target.id, target.line);
      if (idx < 0) return null;
      const ok = rewriteNodeToken(lines, idx, target.id, (parsed) =>
        formatNodeToken(parsed.id, label || parsed.id, parsed.shape, parsed.classes)
      );
      return ok ? { code: lines.join('\n'), selectKey: `node:${target.id}` } : null;
    }
    if (target.kind === 'edge' && target.from && target.to && target.line) {
      const idx = target.line - 1;
      const c = findEdgeConnector(lines[idx] || '', target.from, target.to);
      if (c < 0) return null;
      const parts = splitStatementTail(lines[idx]);
      const conn = splitFlowchartStatement(parts.body).connectors[c];
      const parsed = parseConnector(conn.text);
      const next = buildConnector(parsed.linkType, parsed.arrowType, label, parsed.bidirectional);
      lines[idx] = parts.indent + parts.body.slice(0, conn.start) + next + parts.body.slice(conn.end) + parts.tail;
      return { code: lines.join('\n') };
    }
    if (target.kind === 'group' && target.line) {
      const idx = target.line - 1;
      const m = (lines[idx] || '').match(/^(\s*)subgraph\b\s*(.*)$/i);
      if (!m) return null;
      const idMatch = m[2].match(/^([a-zA-Z0-9_.-]+)(?=\s*\[|\s*$)/);
      const title = /[[\]()]/.test(label) ? `"${label.replace(/"/g, "'")}"` : label;
      lines[idx] = idMatch && !target.id.startsWith('sub_')
        ? `${m[1]}subgraph ${idMatch[1]} [${title}]`
        : `${m[1]}subgraph ${title.includes(' ') && !title.startsWith('"') ? `"${title}"` : title}`;
      return { code: lines.join('\n'), selectKey: `group:${target.id}` };
    }
    return null;
  }

  if (!target.line) return null;
  const idx = target.line - 1;
  if (idx < 0 || idx >= lines.length) return null;
  const indent = leadingWhitespace(lines[idx]);
  const content = lines[idx].slice(indent.length).trimEnd();
  lines[idx] = indent + (type === 'mindmap' ? rewriteMindmapContent(content, label) : rewriteKanbanContent(content, label));
  return { code: lines.join('\n'), selectLine: target.line };
}

/**
 * Changes the shape of a flowchart node, keeping its label and classes.
 */
export function setFlowchartNodeShape(code: string, target: DiagramEditTarget, shape: NodeShape): DiagramEditResult | null {
  const lines = code.split('\n');
  const idx = locateFlowchartNode(lines, target.id, target.line);
  if (idx < 0) return null;
  const ok = rewriteNodeToken(lines, idx, target.id, (parsed) =>
    formatNodeToken(parsed.id, parsed.label, shape, parsed.classes)
  );
  return ok ? { code: lines.join('\n'), selectKey: `node:${target.id}` } : null;
}

export interface NodeColor {
  fill: string;
  stroke: string;
  color?: string;
}

/**
 * Sets (or with `color === null` removes) the color of flowchart nodes using standard
 * `style <id> fill:...,stroke:...` statements. Existing `style` lines for the node are replaced.
 */
export function setFlowchartNodeColor(code: string, nodeIds: string[], color: NodeColor | null): DiagramEditResult {
  const ids = new Set(nodeIds);
  const lines = code.split('\n');
  const kept: string[] = [];
  let insertAt = -1;
  for (const line of lines) {
    const m = line.match(/^\s*style\s+([a-zA-Z0-9_.-]+)\s/i);
    if (m && ids.has(m[1])) {
      if (insertAt < 0) insertAt = kept.length;
      continue;
    }
    kept.push(line);
  }
  if (color) {
    const indent = flowchartStatementIndent(lines);
    const decl = [`fill:${color.fill}`, `stroke:${color.stroke}`, `color:${color.color || '#0f172a'}`].join(',');
    const styleLines = nodeIds.map((id) => `${indent}style ${id} ${decl}`);
    if (insertAt < 0) {
      insertAt = kept.length;
      while (insertAt > 0 && !kept[insertAt - 1].trim()) insertAt--;
    }
    kept.splice(insertAt, 0, ...styleLines);
  }
  return { code: kept.join('\n'), selectKey: nodeIds.length === 1 ? `node:${nodeIds[0]}` : undefined };
}

/**
 * Adds a new element connected to the target and returns where to find it:
 * flowchart node → new node with an edge from it; subgraph → new node inside;
 * mindmap node → new child; kanban card/column → new card in that column.
 */
export function addConnectedElement(
  code: string,
  type: EditableDiagramType,
  target: DiagramEditTarget,
  label: string
): DiagramEditResult | null {
  const lines = code.split('\n');
  const text = sanitizeLabel(label);

  if (type === 'flowchart') {
    const ids = collectFlowchartIds(lines);
    const newId = uniqueId('N', ids);
    if (target.kind === 'node') {
      const idx = locateFlowchartNode(lines, target.id, target.line);
      if (idx < 0) return null;
      const indent = leadingWhitespace(lines[idx]);
      lines.splice(idx + 1, 0, `${indent}${target.id} --> ${formatNodeToken(newId, text, 'rect')}`);
      return { code: lines.join('\n'), selectKey: `node:${newId}` };
    }
    if (target.kind === 'group' && target.line && target.endLine) {
      const head = target.line - 1;
      const endIdx = target.endLine - 1;
      const indent = childIndentFor(lines, head, endIdx);
      lines.splice(endIdx, 0, `${indent}${formatNodeToken(newId, text, 'rect')}`);
      return { code: lines.join('\n'), selectKey: `node:${newId}` };
    }
    return null;
  }

  if (!target.line) return null;
  const head = target.line - 1;
  const endIdx = (target.endLine || target.line) - 1;

  if (type === 'mindmap') {
    const indent = childIndentFor(lines, head, endIdx);
    const content = /[()[\]{}]/.test(text) ? `["${text.replace(/"/g, "'")}"]` : text;
    lines.splice(endIdx + 1, 0, `${indent}${content}`);
    return { code: lines.join('\n'), selectLine: endIdx + 2 };
  }

  // kanban
  const taken = new Set<string>();
  for (const line of lines) {
    const m = line.trim().match(/^([a-zA-Z0-9_.-]+)\[/);
    if (m) taken.add(m[1]);
  }
  const newId = uniqueId('task', taken);
  const card = `${newId}[${text.replace(/[[\]]/g, '')}]`;
  if (target.role === 'card') {
    lines.splice(head + 1, 0, `${leadingWhitespace(lines[head])}${card}`);
    return { code: lines.join('\n'), selectLine: head + 2 };
  }
  const indent = childIndentFor(lines, head, endIdx);
  lines.splice(endIdx + 1, 0, `${indent}${card}`);
  return { code: lines.join('\n'), selectLine: endIdx + 2 };
}

/**
 * Adds an arrow `from --> to` between two existing flowchart nodes.
 * The statement is appended at the top level so it never moves nodes between subgraphs.
 */
export function connectFlowchartNodes(code: string, fromId: string, toId: string, label = ''): DiagramEditResult {
  const lines = code.split('\n');
  const indent = flowchartStatementIndent(lines);
  let insertAt = lines.length;
  while (insertAt > 0 && !lines[insertAt - 1].trim()) insertAt--;
  // Keep `style`/`classDef`/`class` statements at the end if the author grouped them there
  while (insertAt > 0 && /^\s*(?:style|classDef|class|linkStyle|click)\s/i.test(lines[insertAt - 1])) insertAt--;
  lines.splice(insertAt, 0, `${indent}${fromId} ${buildConnector('solid', 'arrow', label)} ${toId}`);
  return { code: lines.join('\n') };
}

/**
 * Deletes elements with the smallest possible patch:
 * - flowchart node: removes its tokens and every arrow touching it (chains are split);
 * - flowchart edge: removes only that arrow, keeping node labels defined on the line;
 * - subgraph: removes the box (`subgraph` / `end` lines), keeping its nodes;
 * - mindmap node: removes it with its sub-branches;
 * - kanban card: removes the card; column: removes the column with its cards.
 */
export function deleteDiagramElements(
  code: string,
  type: EditableDiagramType,
  targets: DiagramEditTarget[]
): DiagramEditResult | null {
  if (targets.length === 0) return null;
  const lines = code.split('\n');

  if (type !== 'flowchart') {
    const remove = new Set<number>();
    for (const t of targets) {
      if (!t.line) continue;
      if (type === 'mindmap' && t.role === 'mindmap-node' && t.line && isMindmapRootLine(lines, t.line - 1)) {
        continue; // never delete the whole mindmap through its root
      }
      for (let l = t.line; l <= (t.endLine || t.line); l++) remove.add(l - 1);
    }
    if (remove.size === 0) return null;
    return { code: lines.filter((_, i) => !remove.has(i)).join('\n') };
  }

  const deletedNodes = new Set(targets.filter((t) => t.kind === 'node').map((t) => t.id));
  const deletedEdges = targets.filter((t) => t.kind === 'edge' && t.from && t.to);
  const removeLines = new Set<number>();
  for (const g of targets.filter((t) => t.kind === 'group')) {
    if (g.line) removeLines.add(g.line - 1);
    if (g.endLine && g.endLine !== g.line && /^\s*end\s*$/.test(lines[g.endLine - 1] || '')) removeLines.add(g.endLine - 1);
  }

  // How many statement lines mention each node (a lone plain id elsewhere is redundant)
  const mentions = new Map<string, number>();
  for (const line of lines) {
    if (!isFlowchartStatement(line)) continue;
    const seen = new Set<string>();
    for (const seg of splitFlowchartStatement(splitStatementTail(line).body).segments) {
      const p = parseNodeToken(seg.text);
      if (p && !seen.has(p.id)) {
        seen.add(p.id);
        mentions.set(p.id, (mentions.get(p.id) || 0) + 1);
      }
    }
  }

  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (removeLines.has(i)) continue;
    const line = lines[i];

    // Styling / interaction statements of deleted nodes
    const styleM = line.match(/^\s*(?:style|click)\s+([a-zA-Z0-9_.-]+)\b/i);
    if (styleM && deletedNodes.has(styleM[1])) continue;
    const classM = line.match(/^(\s*class\s+)([a-zA-Z0-9_.,\s-]+?)(\s+[a-zA-Z0-9_-]+\s*;?\s*)$/i);
    if (classM) {
      const ids = classM[2].split(',').map((s) => s.trim()).filter((id) => id && !deletedNodes.has(id));
      if (ids.length === 0) continue;
      out.push(`${classM[1]}${ids.join(',')}${classM[3]}`);
      continue;
    }

    if (!isFlowchartStatement(line)) {
      out.push(line);
      continue;
    }

    const parts = splitStatementTail(line);
    const { segments, connectors } = splitFlowchartStatement(parts.body);
    const parsed = segments.map((s) => parseNodeToken(s.text));
    const segDeleted = parsed.map((p) => Boolean(p && deletedNodes.has(p.id)));
    const connRemoved = connectors.map((_, c) => {
      if (segDeleted[c] || segDeleted[c + 1]) return true;
      const a = parsed[c]?.id;
      const b = parsed[c + 1]?.id;
      return deletedEdges.some((e) => e.from === a && e.to === b && (!e.line || e.line === i + 1));
    });

    if (!segDeleted.some(Boolean) && !connRemoved.some(Boolean)) {
      out.push(line);
      continue;
    }

    // Split into runs of segments still joined by kept connectors
    const runs: number[][] = [[0]];
    for (let c = 0; c < connectors.length; c++) {
      if (connRemoved[c]) runs.push([c + 1]);
      else runs[runs.length - 1].push(c + 1);
    }

    const newStatements: string[] = [];
    for (const run of runs) {
      if (run.length === 1) {
        const s = run[0];
        const p = parsed[s];
        if (!p || segDeleted[s]) continue;
        // A lone node survives only if it carries a label or is not mentioned elsewhere
        if (!p.hasLabel && (mentions.get(p.id) || 0) > 1) continue;
      }
      const first = segments[run[0]];
      const last = segments[run[run.length - 1]];
      const text = parts.body.slice(first.start, last.end).trim();
      if (text) newStatements.push(text);
    }

    newStatements.forEach((stmt, n) => {
      out.push(parts.indent + stmt + (n === newStatements.length - 1 ? parts.tail : ''));
    });
  }

  return { code: out.join('\n') };
}

function isMindmapRootLine(lines: string[], idx: number): boolean {
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('%%') || t.toLowerCase() === 'mindmap' || /^title\s/i.test(t)) continue;
    if (t.startsWith('::icon(') || t.startsWith(':::')) continue;
    return i === idx;
  }
  return false;
}

/**
 * Moves a mindmap node (with its sub-branches) to become the last child of `newParent`.
 */
export function moveMindmapNode(
  code: string,
  node: DiagramEditTarget,
  newParent: DiagramEditTarget
): DiagramEditResult | null {
  if (!node.line || !newParent.line) return null;
  const lines = code.split('\n');
  const tStart = node.line - 1;
  const tEnd = (node.endLine || node.line) - 1;
  const pStart = newParent.line - 1;
  const pEnd = (newParent.endLine || newParent.line) - 1;
  if (pStart >= tStart && pStart <= tEnd) return null; // into itself or its own branch
  if (isMindmapRootLine(lines, tStart)) return null;

  // Already a direct child of newParent: nothing to do
  const childIndent = childIndentFor(lines, pStart, pEnd);
  if (tStart > pStart && tEnd <= pEnd && indentWidth(lines[tStart]) === indentWidth(childIndent)) {
    let directParent = -1;
    for (let i = tStart - 1; i >= 0; i--) {
      if (isBlankOrComment(lines[i])) continue;
      if (indentWidth(lines[i]) < indentWidth(lines[tStart])) {
        directParent = i;
        break;
      }
    }
    if (directParent === pStart) return null;
  }

  const block = lines.slice(tStart, tEnd + 1);
  const count = block.length;
  lines.splice(tStart, count);
  let insertAfter = pEnd > tEnd ? pEnd - count : pEnd >= tStart ? tStart - 1 : pEnd;
  const parentIdx = pStart > tEnd ? pStart - count : pStart;
  insertAfter = Math.max(insertAfter, parentIdx);
  const moved = reindentBlock(block, childIndent);
  lines.splice(insertAfter + 1, 0, ...moved);
  return { code: lines.join('\n'), selectLine: insertAfter + 2 };
}

/**
 * Moves a kanban card into `column`, before `beforeCard` (or at the end of the column).
 */
export function moveKanbanCard(
  code: string,
  card: DiagramEditTarget,
  column: DiagramEditTarget,
  beforeCard?: DiagramEditTarget
): DiagramEditResult | null {
  if (!card.line || !column.line) return null;
  if (beforeCard && beforeCard.line === card.line) return null;
  const lines = code.split('\n');
  const cIdx = card.line - 1;
  const colStart = column.line - 1;
  const colEnd = (column.endLine || column.line) - 1;

  const ownIndent = leadingWhitespace(lines[cIdx]);
  const indent = firstChildIndent(lines, colStart, colEnd) ?? ownIndent;
  const [cardLine] = lines.splice(cIdx, 1);
  const shift = (idx: number) => (idx > cIdx ? idx - 1 : idx);

  let insertAt: number;
  if (beforeCard?.line) {
    insertAt = shift(beforeCard.line - 1);
  } else {
    insertAt = shift(colEnd) + 1;
    if (colEnd === cIdx) insertAt = cIdx; // card was the column's last line
  }
  if (insertAt === cIdx && !beforeCard && colStart <= cIdx && cIdx <= colEnd) return null;
  lines.splice(insertAt, 0, indent + cardLine.trimStart());
  return { code: lines.join('\n'), selectLine: insertAt + 1 };
}

/** A note: the block of `%%` comment lines directly above an element's statement. */
export interface MermaidNote {
  text: string;
  /** 1-based first and last comment line. */
  startLine: number;
  endLine: number;
}

function isNoteLine(raw: string | undefined): boolean {
  const t = (raw || '').trim();
  return t.startsWith('%%') && !t.startsWith('%%{');
}

/**
 * Finds the note of the statement on `line` (1-based): the contiguous `%%` comment lines
 * right above it (directives such as `%%{init}%%` are not notes).
 */
export function findMermaidNote(code: string, line: number): MermaidNote | null {
  const lines = code.split('\n');
  let start = line - 1; // index of the statement
  while (start - 1 >= 0 && isNoteLine(lines[start - 1])) start--;
  if (start === line - 1) return null;
  const text = lines
    .slice(start, line - 1)
    .map((l) => l.trim().replace(/^%%\s?/, '').trim())
    .filter(Boolean)
    .join(' ');
  if (!text) return null;
  return { text, startLine: start + 1, endLine: line - 1 };
}

/**
 * Sets, replaces or (with empty text) removes the note above the statement on `line`.
 * `selectLine` points at the statement's new line.
 */
export function setMermaidNote(code: string, line: number, text: string): DiagramEditResult | null {
  const clean = sanitizeLabel(text);
  const existing = findMermaidNote(code, line);
  if (!existing) return clean ? insertMermaidComment(code, line, clean) : null;
  if (clean === existing.text) return null;
  const lines = code.split('\n');
  const count = existing.endLine - existing.startLine + 1;
  const indent = leadingWhitespace(lines[existing.startLine - 1] || '');
  const replacement = clean ? [`${indent}%% ${clean}`] : [];
  lines.splice(existing.startLine - 1, count, ...replacement);
  return { code: lines.join('\n'), selectLine: line - count + replacement.length };
}

/**
 * Inserts a standard Mermaid comment (`%% text`) directly above `line`.
 */
export function insertMermaidComment(code: string, line: number, text: string): DiagramEditResult | null {
  const clean = sanitizeLabel(text);
  if (!clean) return null;
  const lines = code.split('\n');
  const idx = Math.min(Math.max(0, line - 1), lines.length);
  const indent = leadingWhitespace(lines[idx] || '');
  lines.splice(idx, 0, `${indent}%% ${clean}`);
  return { code: lines.join('\n'), selectLine: idx + 2 };
}
