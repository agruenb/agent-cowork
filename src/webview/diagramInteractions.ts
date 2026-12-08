/**
 * Visual collaboration on Mermaid diagrams ("Point & Ask" + direct manipulation).
 *
 * - Click / Shift-click / Shift-drag (lasso) selects source-mapped diagram elements.
 * - "Cowork" pre-fills the chat with the absolute file lines of the selection plus a
 *   readable list of the selected labels. Nothing is written into the file.
 * - Rename / add / connect / shape / color / note / delete / drag-to-move are applied as
 *   minimal patches to the mermaid source and then flow through the normal edit + undo path.
 */

import { coworkMessage } from '../cowork/request';
import {
  DiagramEditResult,
  DiagramEditTarget,
  EditableDiagramType,
  NodeShape,
  SelectedDiagramElement,
  addConnectedElement,
  connectFlowchartNodes,
  deleteDiagramElements,
  describeDiagramSelection,
  detectDiagramType,
  findMermaidNote,
  getSelectionSourceRange,
  isEditableDiagramType,
  moveKanbanCard,
  moveMindmapNode,
  renameDiagramElement,
  setFlowchartNodeColor,
  setFlowchartNodeShape,
  setMermaidNote,
} from '../mermaid';
import { emitCanvasEdit, flushPendingEdit, getEditorCanvas, state, vscode } from './editorState';
import { getWebviewLanguage, tWebview } from './i18n';
import { COWORK_BUTTON_LABEL, COWORK_ICON_SVG, renderMermaidInWrapper, setDiagramPointerGuard, setDiagramRenderHook } from './mermaidControls';
import { syncBlockLineAttributes } from './scrollSync';

const SVG_NS = 'http://www.w3.org/2000/svg';
const DRAG_THRESHOLD = 4;

interface DiagramSelection {
  wrapper: HTMLElement;
  keys: Set<string>;
}

let selection: DiagramSelection | null = null;

type PointerMode =
  | { type: 'pending'; startX: number; startY: number; wrapper: HTMLElement; target: Element | null; shift: boolean }
  | { type: 'lasso'; startX: number; startY: number; wrapper: HTMLElement; box: HTMLElement; additive: boolean }
  | { type: 'drag'; startX: number; startY: number; wrapper: HTMLElement; el: Element; dropTarget: Element | null }
  | { type: 'connect'; startX: number; startY: number; wrapper: HTMLElement; fromKey: string; line: SVGLineElement | null; dropTarget: Element | null };

let pointer: PointerMode | null = null;
let suppressNextClick = false;

/** Shape choices offered for flowchart nodes. */
export const DIAGRAM_SHAPES: Array<{ shape: NodeShape; label: string }> = [
  { shape: 'rect', label: 'Rechteck' },
  { shape: 'rounded', label: 'Abgerundet' },
  { shape: 'stadium', label: 'Pille' },
  { shape: 'diamond', label: 'Entscheidung' },
  { shape: 'circle', label: 'Kreis' },
  { shape: 'hexagon', label: 'Sechseck' },
  { shape: 'cylinder', label: 'Datenbank' },
  { shape: 'parallelogram', label: 'Ein-/Ausgabe' },
];

/** Soft node colors that keep dark text readable in light and dark themes. */
export const DIAGRAM_COLORS: Array<{ name: string; label: string; fill: string; stroke: string }> = [
  { name: 'blue', label: 'Blau', fill: '#dbeafe', stroke: '#3b82f6' },
  { name: 'green', label: 'Grün', fill: '#dcfce7', stroke: '#22c55e' },
  { name: 'yellow', label: 'Gelb', fill: '#fef9c3', stroke: '#eab308' },
  { name: 'orange', label: 'Orange', fill: '#ffedd5', stroke: '#f97316' },
  { name: 'red', label: 'Rot', fill: '#fee2e2', stroke: '#ef4444' },
  { name: 'purple', label: 'Lila', fill: '#f3e8ff', stroke: '#a855f7' },
  { name: 'gray', label: 'Grau', fill: '#f1f5f9', stroke: '#94a3b8' },
];

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

function attrEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** The editable (non-review) preview of a mermaid block. */
export function getInteractivePreview(wrapper: HTMLElement): HTMLElement | null {
  if (wrapper.querySelector('.mermaid-diff-views')) return null;
  return wrapper.querySelector<HTMLElement>(':scope > .mermaid-preview');
}

function isEditingAllowed(): boolean {
  if (state.isReviewMode || state.isRawMode) return false;
  const canvas = getEditorCanvas();
  return !canvas || canvas.getAttribute('contenteditable') !== 'false';
}

function getCodeElement(wrapper: HTMLElement): HTMLElement | null {
  return wrapper.querySelector<HTMLElement>('code.editor-code') || wrapper.querySelector<HTMLElement>('pre code');
}

function getCode(wrapper: HTMLElement): string {
  return getCodeElement(wrapper)?.textContent || '';
}

export function getDiagramType(wrapper: HTMLElement): string {
  return detectDiagramType(getCode(wrapper).trim());
}

function elementsForKey(root: ParentNode, key: string): Element[] {
  return Array.from(root.querySelectorAll(`[data-mm-key="${attrEscape(key)}"]`));
}

function primaryElement(root: ParentNode, key: string): Element | null {
  return elementsForKey(root, key).find((el) => el.hasAttribute('data-mm-kind')) || null;
}

function toNumber(value: string | null): number | undefined {
  if (value === null || value === '') return undefined;
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : undefined;
}

/** Reads the source-map attributes of a rendered element. */
export function readElementInfo(el: Element): SelectedDiagramElement & DiagramEditTarget & { key: string } {
  const get = (name: string) => el.getAttribute(`data-mm-${name}`);
  return {
    key: get('key') || '',
    kind: (get('kind') || 'node') as 'node' | 'edge' | 'group',
    id: get('id') || '',
    label: get('label') || '',
    role: get('role') || undefined,
    line: toNumber(get('line')),
    endLine: toNumber(get('end-line')),
    from: get('from') ?? undefined,
    to: get('to') ?? undefined,
    fromLabel: get('from-label') ?? undefined,
    toLabel: get('to-label') ?? undefined,
  };
}

function selectedInfos(sel: DiagramSelection): Array<ReturnType<typeof readElementInfo>> {
  const preview = getInteractivePreview(sel.wrapper);
  if (!preview) return [];
  const infos: Array<ReturnType<typeof readElementInfo>> = [];
  for (const key of sel.keys) {
    const el = primaryElement(preview, key);
    if (el) infos.push(readElementInfo(el));
  }
  // Document order (by source line) keeps the chat text predictable
  return infos.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
}

function activeSelection(): DiagramSelection | null {
  if (selection && !selection.wrapper.isConnected) selection = null;
  return selection;
}

// ---------------------------------------------------------------------------
// Selection rendering
// ---------------------------------------------------------------------------

export function getDiagramSelectionKeys(): string[] {
  const sel = activeSelection();
  return sel ? Array.from(sel.keys) : [];
}

export function clearDiagramSelection(): void {
  const sel = activeSelection();
  selection = null;
  if (sel) renderSelection(sel.wrapper, new Set());
  document.querySelectorAll('.mm-handle, .mm-inline-editor').forEach((el) => el.remove());
}

/**
 * Called whenever a mermaid block is (re-)rendered: restores the selection bar (and the
 * selection itself if the same block is still selected).
 */
export function onDiagramRendered(wrapper: HTMLElement): void {
  const preview = getInteractivePreview(wrapper);
  if (!preview) return;
  decorateNotes(wrapper, preview);
  const sel = activeSelection();
  if (sel && sel.wrapper === wrapper) {
    for (const key of Array.from(sel.keys)) if (!primaryElement(preview, key)) sel.keys.delete(key);
    renderSelection(wrapper, sel.keys);
  } else {
    renderChip(wrapper, preview, new Set());
  }
}

export function setDiagramSelection(wrapper: HTMLElement, keys: Iterable<string>): void {
  const prev = activeSelection();
  if (prev && prev.wrapper !== wrapper) clearDiagramSelection();
  const set = new Set(keys);
  selection = set.size > 0 ? { wrapper, keys: set } : null;
  renderSelection(wrapper, set);
}

function renderSelection(wrapper: HTMLElement, keys: Set<string>): void {
  const preview = getInteractivePreview(wrapper);
  if (!preview) return;
  preview.querySelectorAll('.is-mm-selected').forEach((el) => el.classList.remove('is-mm-selected'));
  preview.querySelectorAll('.mm-handle').forEach((el) => el.remove());
  for (const key of keys) {
    for (const el of elementsForKey(preview, key)) el.classList.add('is-mm-selected');
  }
  renderChip(wrapper, preview, keys);
  if (keys.size === 1) renderHandle(wrapper, preview, Array.from(keys)[0]);
}

const ICON = (d: string) =>
  `<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

/** Icons for the edit panel: it is one compact row, the label lives in the tooltip. */
const CHIP_ICONS: Record<string, string> = {
  rename: ICON('<path d="M10.5 2.5l3 3L6 13H3v-3z"/><path d="M9 4l3 3"/>'),
  add: ICON('<path d="M8 3v10M3 8h10"/>'),
  connect: ICON('<path d="M6.5 9.5l3-3"/><path d="M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8"/>'),
  shape: ICON('<rect x="2.5" y="2.5" width="6" height="6" rx="1"/><circle cx="10.5" cy="10.5" r="3"/>'),
  color: ICON('<path d="M8 2.5c2.5 3 4 5 4 7a4 4 0 0 1-8 0c0-2 1.5-4 4-7z"/>'),
  note: ICON('<path d="M3 2.5h10v8l-3 3H3z"/><path d="M10 13.5v-3h3M5.5 6h5M5.5 8.5h3"/>'),
  delete: ICON('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5"/>'),
  clear: ICON('<path d="M4 4l8 8M12 4l-8 8"/>'),
};

function chipButton(action: string, label: string, title?: string, extraClass = ''): string {
  const t = title || label;
  const icon = CHIP_ICONS[action];
  const caret = extraClass.includes('has-menu') ? '<span class="mm-chip-caret">▾</span>' : '';
  const content = icon ? `${icon}${caret}` : label;
  const cls = `mm-chip-btn${icon ? ' is-icon' : ''}${extraClass ? ` ${extraClass}` : ''}`;
  return `<button type="button" class="${cls}" data-mm-action="${action}" title="${t}" aria-label="${t}" tabindex="-1">${content}</button>`;
}

function renderChip(wrapper: HTMLElement, preview: HTMLElement, keys: Set<string>): void {
  wrapper.querySelectorAll('.mm-chip').forEach((c) => c.remove());
  // Editing happens on a floating panel inside the diagram, right above the selection;
  // nothing is shown while nothing is selected.
  if (keys.size === 0 || !preview.querySelector('[data-mm-key]')) return;

  const type = getDiagramType(wrapper);
  const chip = preview.ownerDocument.createElement('div');
  chip.className = 'mm-chip';
  chip.setAttribute('contenteditable', 'false');
  chip.setAttribute('role', 'toolbar');
  chip.setAttribute('aria-label', tWebview('Diagramm-Auswahl'));

  const editable = isEditableDiagramType(type) && isEditingAllowed();
  const infos = selectedInfos({ wrapper, keys });
  const single = infos.length === 1 ? infos[0] : null;
  const nodes = infos.filter((i) => i.kind === 'node');
  const flowNodesOnly = type === 'flowchart' && nodes.length > 0 && nodes.length === infos.length;

  // The note of the selection: the `%%` block above its (first) statement
  const noteLine = editable ? (single ? single.line : getSelectionSourceRange(infos)?.start) : undefined;
  const note = noteLine !== undefined ? findMermaidNote(getCode(wrapper), noteLine) : null;
  const showNote = noteLine !== undefined && (Boolean(note) || noteDraft === selectionSignature(keys));

  const buttons: string[] = [
    // The count matters only for multi-selections; a single element is obvious
    infos.length > 1 ? `<span class="mm-chip-count">${tWebview('{0} Elemente ausgewählt', infos.length)}</span>` : '',
  ];

  if (editable) {
    const tools: string[] = [];
    const canRename = single && (single.kind !== 'edge' || type === 'flowchart');
    if (canRename) tools.push(chipButton('rename', tWebview('Umbenennen'), tWebview('Umbenennen (F2 oder Doppelklick)')));
    if (type === 'flowchart' && nodes.length === 2 && infos.length === 2) {
      tools.push(chipButton('connect', tWebview('Verbinden'), tWebview('Pfeil zwischen den beiden Elementen einfügen')));
    }
    if (flowNodesOnly) {
      if (single) tools.push(chipButton('shape', `${tWebview('Form')} ▾`, tWebview('Form ändern'), 'has-menu'));
      tools.push(chipButton('color', `${tWebview('Farbe')} ▾`, tWebview('Farbe ändern'), 'has-menu'));
    }
    if (noteLine !== undefined) {
      tools.push(chipButton('note', tWebview('Notiz'), tWebview('Notiz als Mermaid-Kommentar (%%) über dem Element'), showNote ? 'is-active' : ''));
    }
    tools.push(chipButton('delete', tWebview('Löschen'), tWebview('Auswahl löschen (Entf)'), 'mm-chip-danger'));
    buttons.push(...tools, '<span class="mm-chip-sep"></span>');
  }
  // The agent button always sits at the right end
  buttons.push(
    `<button type="button" class="mm-chip-btn mm-chip-primary" data-mm-action="ask" title="${tWebview('Auswahl an den KI-Agenten übergeben')}" tabindex="-1"><span>${COWORK_BUTTON_LABEL}</span>${COWORK_ICON_SVG}</button>`
  );
  if (showNote) {
    const placeholder = tWebview('Notiz (wird als %%-Kommentar gespeichert)');
    buttons.push(
      `<div class="mm-chip-note">${NOTE_ICON}<input type="text" class="mm-chip-note-input" value="${attrValue(note?.text || '')}" placeholder="${attrValue(placeholder)}" aria-label="${attrValue(placeholder)}" spellcheck="true" /></div>`
    );
  }

  chip.innerHTML = buttons.join('');
  preview.appendChild(chip);
  if (showNote && noteLine !== undefined) {
    wireNoteInput(wrapper, chip, noteLine, single?.key, keys, !note);
  }
  positionChip(wrapper);
  followChip();
}

/** Selection whose note row was opened with the note button (before a note exists). */
let noteDraft: string | null = null;

function selectionSignature(keys: Set<string>): string {
  return Array.from(keys).sort().join('|');
}

function attrValue(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const NOTE_ICON =
  '<svg class="mm-chip-note-icon" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.5h10v8l-3 3H3z"/><path d="M10 13.5v-3h3M5.5 6h5M5.5 8.5h3"/></svg>';

/**
 * The note row of the edit panel: Enter or leaving the field saves the note as the `%%`
 * comment above the element (empty removes it), Escape discards the change.
 */
function wireNoteInput(
  wrapper: HTMLElement,
  chip: HTMLElement,
  line: number,
  key: string | undefined,
  keys: Set<string>,
  focus: boolean
): void {
  const input = chip.querySelector<HTMLInputElement>('input.mm-chip-note-input');
  if (!input) return;
  const original = input.value;
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    noteDraft = null;
    if (save && input.value.trim() !== original.trim()) {
      const result = setMermaidNote(getCode(wrapper), line, input.value);
      if (result && applyDiagramEdit(wrapper, { ...result, selectKey: key })) return;
    }
    // Nothing saved: show the panel as it is now (closes an empty draft row)
    if (activeSelection()?.wrapper === wrapper) renderSelection(wrapper, keys);
  };
  const isolate = (e: Event) => e.stopPropagation();
  ['keyup', 'keypress', 'beforeinput', 'input', 'paste', 'cut', 'copy', 'click', 'dblclick'].forEach((type) =>
    input.addEventListener(type, isolate)
  );
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
  if (focus) {
    input.focus();
    input.select();
  }
}

/**
 * Marks every element that has a note (`%%` comment block above its statement) with a small
 * note badge and `data-mm-note`. A note above a statement that defines nodes belongs to those
 * nodes; above an arrow-only statement it belongs to the arrow.
 */
function decorateNotes(wrapper: HTMLElement, preview: HTMLElement): void {
  preview.querySelectorAll('.mm-note-badge').forEach((el) => el.remove());
  preview.querySelectorAll('[data-mm-note]').forEach((el) => el.removeAttribute('data-mm-note'));
  const code = getCode(wrapper);
  if (!code.includes('%%')) return;
  const byLine = new Map<number, Element[]>();
  preview.querySelectorAll('[data-mm-kind][data-mm-line]').forEach((el) => {
    if (el.getAttribute('data-mm-id') === 'mm_virtual_root') return;
    const line = toNumber(el.getAttribute('data-mm-line'));
    if (line === undefined) return;
    if (!byLine.has(line)) byLine.set(line, []);
    byLine.get(line)!.push(el);
  });
  for (const [line, els] of byLine) {
    const note = findMermaidNote(code, line);
    if (!note) continue;
    const nonEdges = els.filter((el) => el.getAttribute('data-mm-kind') !== 'edge');
    for (const el of nonEdges.length > 0 ? nonEdges : els) {
      el.setAttribute('data-mm-note', note.text);
      addNoteBadge(el, note.text);
    }
  }
}

function addNoteBadge(el: Element, text: string): void {
  const g = el as SVGGraphicsElement;
  if (typeof g.getBBox !== 'function') return;
  let box: { x: number; y: number; width: number; height: number };
  try {
    box = g.getBBox();
  } catch {
    return;
  }
  if (!box || (box.width === 0 && box.height === 0)) return;
  const kind = el.getAttribute('data-mm-kind');
  let x = box.x + box.width - 10;
  let y = box.y - 8;
  if (kind === 'group') {
    x = box.x + box.width - 24;
    y = box.y + 6;
  } else if (kind === 'edge') {
    const path = el.querySelector<SVGPathElement>('path.mermaid-edge');
    if (path && typeof path.getTotalLength === 'function') {
      const mid = path.getPointAtLength(path.getTotalLength() / 2);
      x = mid.x - 8;
      y = mid.y - 22;
    }
  }
  const doc = el.ownerDocument;
  const badge = doc.createElementNS(SVG_NS, 'g');
  badge.setAttribute('class', 'mm-note-badge');
  badge.setAttribute('transform', `translate(${x}, ${y})`);
  const title = doc.createElementNS(SVG_NS, 'title');
  title.textContent = text;
  const rect = doc.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('width', '16');
  rect.setAttribute('height', '16');
  rect.setAttribute('rx', '4');
  const lines = doc.createElementNS(SVG_NS, 'path');
  lines.setAttribute('d', 'M4.5 5.5h7M4.5 8h7M4.5 10.5h4.5');
  badge.append(title, rect, lines);
  el.appendChild(badge);
}

/** Bounding box (client coordinates) of everything currently selected in `wrapper`. */
function selectionRect(preview: HTMLElement, keys: Set<string>): DOMRect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const key of keys) {
    for (const el of elementsForKey(preview, key)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      left = Math.min(left, r.left);
      top = Math.min(top, r.top);
      right = Math.max(right, r.right);
      bottom = Math.max(bottom, r.bottom);
    }
  }
  if (!Number.isFinite(left)) return null;
  return { left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

const CHIP_GAP = 10;

/**
 * Places the edit panel centered above the selection (below it when there is no room
 * above), clamped to the diagram viewport so it never leaves the block.
 */
function positionChip(wrapper: HTMLElement): void {
  const preview = getInteractivePreview(wrapper);
  const chip = preview?.querySelector<HTMLElement>(':scope > .mm-chip');
  const sel = activeSelection();
  if (!preview || !chip || !sel || sel.wrapper !== wrapper) return;
  const sr = selectionRect(preview, sel.keys);
  if (!sr) return;
  const pr = preview.getBoundingClientRect();
  const cw = chip.offsetWidth;
  const ch = chip.offsetHeight;
  const maxLeft = Math.max(8, preview.clientWidth - cw - 8);
  const left = Math.min(maxLeft, Math.max(8, sr.left + sr.width / 2 - pr.left - cw / 2));
  let top = sr.top - pr.top - ch - CHIP_GAP;
  let placement = 'above';
  if (top < 6) {
    top = sr.bottom - pr.top + CHIP_GAP;
    placement = 'below';
  }
  top = Math.min(Math.max(6, top), Math.max(6, preview.clientHeight - ch - 6));
  const l = `${Math.round(left)}px`;
  const t = `${Math.round(top)}px`;
  if (chip.style.left !== l) chip.style.left = l;
  if (chip.style.top !== t) chip.style.top = t;
  chip.setAttribute('data-placement', placement);
}

let chipFollowFrame = 0;

/**
 * Keeps the panel glued to the selection while the camera pans/zooms, the block slides
 * its header in and out, or the layout changes. Runs only while something is selected.
 */
function followChip(): void {
  const win = typeof window !== 'undefined' ? window : null;
  if (!win || typeof win.requestAnimationFrame !== 'function' || chipFollowFrame) return;
  const tick = () => {
    const sel = activeSelection();
    if (!sel || sel.keys.size === 0) {
      chipFollowFrame = 0;
      return;
    }
    positionChip(sel.wrapper);
    chipFollowFrame = win.requestAnimationFrame(tick);
  };
  chipFollowFrame = win.requestAnimationFrame(tick);
}

function addTitle(type: string, info: ReturnType<typeof readElementInfo>): string {
  if (type === 'mindmap') return tWebview('Unterpunkt hinzufügen');
  if (type === 'kanban') return tWebview('Karte hinzufügen');
  if (info.role === 'subgraph') return tWebview('Schritt in dieser Gruppe hinzufügen');
  return tWebview('Verbundenen Schritt hinzufügen');
}

/** Places the "+" handle on a selected node: click adds a connected element, drag connects. */
function renderHandle(wrapper: HTMLElement, preview: HTMLElement, key: string): void {
  if (!isEditingAllowed()) return;
  const type = getDiagramType(wrapper);
  if (!isEditableDiagramType(type)) return;
  const el = primaryElement(preview, key) as SVGGraphicsElement | null;
  const svg = el?.ownerSVGElement;
  if (!el || !svg || typeof el.getBBox !== 'function') return;
  const info = readElementInfo(el);
  if (info.kind === 'edge') return;
  if (type === 'flowchart' && info.kind === 'group') return;

  let box: { x: number; y: number; width: number; height: number };
  try {
    box = el.getBBox();
  } catch {
    return;
  }
  if (!box || (box.width === 0 && box.height === 0)) return;

  const vertical = type === 'flowchart' && /^(TD|TB|BT)$/i.test(getFlowDirection(getCode(wrapper)));
  const cx = vertical || info.role === 'card' || info.role === 'column' ? box.x + box.width / 2 : box.x + box.width + 14;
  const cy = vertical || info.role === 'card' || info.role === 'column' ? box.y + box.height + 14 : box.y + box.height / 2;

  const g = preview.ownerDocument.createElementNS(SVG_NS, 'g');
  g.setAttribute('class', 'mm-handle');
  g.setAttribute('data-mm-handle-for', key);
  g.setAttribute('transform', `translate(${cx}, ${cy})`);
  const title = preview.ownerDocument.createElementNS(SVG_NS, 'title');
  title.textContent =
    type === 'flowchart'
      ? tWebview('Klicken: verbundenen Schritt hinzufügen · Ziehen: mit anderem Schritt verbinden')
      : addTitle(type, info);
  const circle = preview.ownerDocument.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('r', '9');
  const plus = preview.ownerDocument.createElementNS(SVG_NS, 'path');
  plus.setAttribute('d', 'M -4 0 H 4 M 0 -4 V 4');
  g.append(title, circle, plus);
  svg.appendChild(g);
}

function getFlowDirection(code: string): string {
  return code.match(/^\s*(?:graph|flowchart)\s+(TD|TB|BT|LR|RL)/im)?.[1]?.toUpperCase() || 'TD';
}

// ---------------------------------------------------------------------------
// Editing pipeline
// ---------------------------------------------------------------------------

/**
 * Writes the patched mermaid code into the block, re-renders it in place (keeping zoom),
 * restores a sensible selection and emits the edit through the normal save / undo path.
 */
export function applyDiagramEdit(wrapper: HTMLElement, result: DiagramEditResult | null): boolean {
  if (!result || !isEditingAllowed()) return false;
  const codeEl = getCodeElement(wrapper);
  if (!codeEl || codeEl.textContent === result.code) return false;

  codeEl.textContent = result.code;
  renderMermaidInWrapper(wrapper, { preserveTransform: true });

  const preview = getInteractivePreview(wrapper);
  const keys = new Set<string>();
  if (preview) {
    if (result.selectKey && primaryElement(preview, result.selectKey)) {
      keys.add(result.selectKey);
    } else if (result.selectLine !== undefined) {
      const el = preview.querySelector(`[data-mm-kind]:not([data-mm-kind="edge"])[data-mm-line="${result.selectLine}"]`);
      const key = el?.getAttribute('data-mm-key');
      if (key) keys.add(key);
    }
  }
  selection = null;
  setDiagramSelection(wrapper, keys);

  emitCanvasEdit();
  // One gesture = one undo step
  flushPendingEdit();
  return true;
}

function editType(wrapper: HTMLElement): EditableDiagramType | null {
  const type = getDiagramType(wrapper);
  return isEditableDiagramType(type) ? type : null;
}

// ---------------------------------------------------------------------------
// Ask agent
// ---------------------------------------------------------------------------

function topLevelBlock(el: HTMLElement, canvas: HTMLElement): HTMLElement | null {
  let curr: HTMLElement | null = el;
  while (curr && curr.parentElement !== canvas) curr = curr.parentElement;
  return curr;
}

/**
 * Resolves the absolute file line range for the given source range (1-based lines inside the
 * mermaid code). Without a range, the whole fenced block (fences included) is returned.
 */
export function getAbsoluteDiagramLines(
  wrapper: HTMLElement,
  range: { start: number; end: number } | null
): { startLine: number; endLine: number } | null {
  const canvas = getEditorCanvas();
  if (!canvas) return null;
  syncBlockLineAttributes(canvas, state.currentMarkdown);
  const block = topLevelBlock(wrapper, canvas);
  const fenceLine = toNumber(block?.getAttribute('data-start-line') ?? null);
  if (fenceLine === undefined) return null;
  if (range) {
    return { startLine: fenceLine + range.start, endLine: fenceLine + range.end };
  }
  const codeLines = getCode(wrapper).replace(/\n$/, '').split('\n').length;
  const endLine = toNumber(block?.getAttribute('data-end-line') ?? null) ?? fenceLine + codeLines + 1;
  return { startLine: fenceLine, endLine };
}

/**
 * Pre-fills the chat with `#file:doc.md:42-47 In the diagram, regarding "A" and "B":`.
 * An empty selection references the whole diagram.
 */
export function askAgentAboutDiagram(wrapper: HTMLElement, elements: SelectedDiagramElement[]): void {
  flushPendingEdit();
  const range = elements.length > 0 ? getSelectionSourceRange(elements) : null;
  const lines = getAbsoluteDiagramLines(wrapper, range);
  const prompt = describeDiagramSelection(elements, getWebviewLanguage());
  vscode.postMessage(coworkMessage({ startLine: lines?.startLine, endLine: lines?.endLine, prompt }));
}

// ---------------------------------------------------------------------------
// Inline text input (rename, note)
// ---------------------------------------------------------------------------

function openInlineInput(
  preview: HTMLElement,
  rect: { left: number; top: number; width: number; height: number },
  value: string,
  placeholder: string,
  onCommit: (text: string) => void
): HTMLInputElement {
  preview.querySelectorAll('.mm-inline-editor').forEach((el) => el.remove());
  const input = preview.ownerDocument.createElement('input');
  input.type = 'text';
  input.className = 'mm-inline-editor';
  input.value = value;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', placeholder);
  input.spellcheck = true;

  const pRect = preview.getBoundingClientRect();
  const width = Math.max(140, rect.width + 24);
  input.style.left = `${Math.max(4, rect.left - pRect.left + rect.width / 2 - width / 2)}px`;
  input.style.top = `${Math.max(4, rect.top - pRect.top + rect.height / 2 - 15)}px`;
  input.style.width = `${width}px`;

  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    const text = input.value;
    input.remove();
    if (commit) onCommit(text);
  };

  // Keep every keystroke away from the contenteditable canvas handlers
  const isolate = (e: Event) => e.stopPropagation();
  ['keyup', 'keypress', 'beforeinput', 'input', 'paste', 'cut', 'copy', 'mousedown', 'mouseup', 'click', 'dblclick'].forEach(
    (type) => input.addEventListener(type, isolate)
  );
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));

  preview.appendChild(input);
  input.focus();
  input.select();
  return input;
}

export function startInlineRename(wrapper: HTMLElement, key: string): void {
  const type = editType(wrapper);
  const preview = getInteractivePreview(wrapper);
  if (!type || !preview || !isEditingAllowed()) return;
  const el = primaryElement(preview, key);
  if (!el) return;
  const info = readElementInfo(el);
  if (info.kind === 'edge' && type !== 'flowchart') return;
  if (info.id === 'mm_virtual_root') return;

  // Rename the label badge of edges if present, otherwise the element itself
  const labelEl = elementsForKey(preview, key).find((e) => e.hasAttribute('data-mm-label-of')) || el;
  const rect = labelEl.getBoundingClientRect();
  const placeholder = info.kind === 'edge' ? tWebview('Beschriftung des Pfeils') : tWebview('Neuer Name');
  openInlineInput(preview, rect, info.label, placeholder, (text) => {
    if (text.trim() === info.label.trim()) return;
    if (!text.trim() && info.kind !== 'edge') return;
    applyDiagramEdit(wrapper, renameDiagramElement(getCode(wrapper), type, info, text));
  });
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function closeMenus(root: ParentNode): void {
  root.querySelectorAll('.mm-menu').forEach((m) => {
    m.parentElement?.classList.remove('has-open-menu');
    m.remove();
  });
}

function openMenu(button: HTMLElement, kind: 'shape' | 'color'): void {
  const chip = button.closest('.mm-chip');
  if (!chip) return;
  const existing = chip.querySelector(`.mm-menu[data-menu="${kind}"]`);
  closeMenus(chip);
  if (existing) return;
  chip.classList.add('has-open-menu');

  const menu = button.ownerDocument.createElement('div');
  menu.className = 'mm-menu';
  menu.setAttribute('data-menu', kind);
  menu.setAttribute('role', 'menu');
  if (kind === 'shape') {
    menu.innerHTML = DIAGRAM_SHAPES.map(
      (s) => `<button type="button" class="mm-menu-item" data-mm-shape="${s.shape}" role="menuitem" tabindex="-1"><span class="mm-shape-swatch mm-shape-${s.shape}"></span>${tWebview(s.label)}</button>`
    ).join('');
  } else {
    menu.innerHTML =
      DIAGRAM_COLORS.map(
        (c) => `<button type="button" class="mm-menu-item" data-mm-color="${c.name}" role="menuitem" tabindex="-1"><span class="mm-color-swatch" style="background:${c.fill};border-color:${c.stroke}"></span>${tWebview(c.label)}</button>`
      ).join('') +
      `<button type="button" class="mm-menu-item" data-mm-color="none" role="menuitem" tabindex="-1"><span class="mm-color-swatch is-none"></span>${tWebview('Standard')}</button>`;
  }
  chip.appendChild(menu);
}

export function runDiagramAction(wrapper: HTMLElement, action: string, arg?: string): void {
  const sel = activeSelection();
  const preview = getInteractivePreview(wrapper);
  if (!preview) return;
  const infos = sel && sel.wrapper === wrapper ? selectedInfos(sel) : [];
  const type = editType(wrapper);
  const code = getCode(wrapper);

  switch (action) {
    case 'ask':
      askAgentAboutDiagram(wrapper, infos);
      return;
    case 'clear':
      clearDiagramSelection();
      return;
  }

  if (!type || !isEditingAllowed() || infos.length === 0) return;
  const single = infos.length === 1 ? infos[0] : null;

  switch (action) {
    case 'rename':
      if (single) startInlineRename(wrapper, single.key);
      return;
    case 'add':
      if (single) {
        const applied = applyDiagramEdit(wrapper, addConnectedElement(code, type, single, defaultNewLabel(type)));
        // Let the user type the new name right away
        const newKey = applied ? getDiagramSelectionKeys()[0] : undefined;
        if (newKey) startInlineRename(wrapper, newKey);
      }
      return;
    case 'connect': {
      const nodes = infos.filter((i) => i.kind === 'node');
      if (type === 'flowchart' && nodes.length === 2) {
        applyDiagramEdit(wrapper, connectFlowchartNodes(code, nodes[0].id, nodes[1].id));
        setDiagramSelection(wrapper, nodes.map((n) => n.key));
      }
      return;
    }
    case 'shape':
      if (single && type === 'flowchart' && arg) {
        applyDiagramEdit(wrapper, setFlowchartNodeShape(code, single, arg as NodeShape));
      }
      return;
    case 'color':
      if (type === 'flowchart' && arg) {
        const ids = infos.filter((i) => i.kind === 'node').map((i) => i.id);
        const color = DIAGRAM_COLORS.find((c) => c.name === arg);
        applyDiagramEdit(
          wrapper,
          setFlowchartNodeColor(code, ids, color ? { fill: color.fill, stroke: color.stroke, color: '#0f172a' } : null)
        );
        setDiagramSelection(wrapper, infos.map((i) => i.key));
      }
      return;
    case 'note': {
      if (!sel) return;
      noteDraft = selectionSignature(sel.keys);
      renderSelection(wrapper, sel.keys);
      const input = preview.querySelector<HTMLInputElement>('.mm-chip-note-input');
      input?.focus();
      return;
    }
    case 'delete': {
      const applied = applyDiagramEdit(wrapper, deleteDiagramElements(code, type, infos));
      if (applied) clearDiagramSelection();
      return;
    }
  }
}

function defaultNewLabel(type: EditableDiagramType): string {
  if (type === 'mindmap') return tWebview('Neue Idee');
  if (type === 'kanban') return tWebview('Neue Aufgabe');
  return tWebview('Neuer Schritt');
}

// ---------------------------------------------------------------------------
// Pointer handling
// ---------------------------------------------------------------------------

function isDraggableElement(type: string, el: Element): boolean {
  const role = el.getAttribute('data-mm-role');
  if (type === 'kanban') return role === 'card';
  if (type === 'mindmap') return role === 'mindmap-node' && el.getAttribute('data-mm-root') !== 'true';
  return false;
}

function mmTarget(target: EventTarget | null): Element | null {
  const el = target instanceof Element ? target : null;
  return el?.closest('[data-mm-key]') || null;
}

function svgPoint(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } | null {
  const ctm = svg.getScreenCTM?.();
  if (!ctm || typeof svg.createSVGPoint !== 'function') return null;
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const p = pt.matrixTransform(ctm.inverse());
  return { x: p.x, y: p.y };
}

/** Claims pointer events on diagram elements so the pan / zoom-reset handlers stay out. */
function pointerGuard(e: MouseEvent, preview: HTMLElement): boolean {
  const wrapper = preview.closest<HTMLElement>('.code-block-wrapper');
  if (!wrapper || getInteractivePreview(wrapper) !== preview) return false;
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return false;
  if (target.closest('.mm-chip, .mm-inline-editor, .mm-handle')) return true;

  const el = mmTarget(target);
  if (e.type === 'dblclick') return Boolean(el && isEditingAllowed() && editType(wrapper));
  if (e.shiftKey) return true; // Shift-drag = lasso, Shift-click = add to selection
  return Boolean(el && isEditingAllowed() && isDraggableElement(getDiagramType(wrapper), el));
}

function onMouseDown(e: MouseEvent): void {
  if (e.button !== 0) return;
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;
  const preview = target.closest<HTMLElement>('.mermaid-preview');
  const wrapper = preview?.closest<HTMLElement>('.code-block-wrapper');
  suppressNextClick = false;
  if (!preview || !wrapper || getInteractivePreview(wrapper) !== preview) return;
  if (target.closest('.mm-chip, .mm-inline-editor, .mermaid-zoom-toolbar')) return;

  // Pan / select handlers keep focus where it is, so commit an open inline editor explicitly
  const noteField = preview.querySelector<HTMLInputElement>('.mm-chip-note-input');
  if (noteField && noteField.ownerDocument.activeElement === noteField) {
    // Saving re-renders the diagram, so this press only commits the note
    noteField.blur();
    pointer = null;
    suppressNextClick = true;
    return;
  }
  const openEditor = preview.querySelector<HTMLInputElement>('.mm-inline-editor');
  if (openEditor) {
    openEditor.blur();
    pointer = null;
    suppressNextClick = true;
    return;
  }

  const handle = target.closest('.mm-handle');
  if (handle) {
    e.preventDefault();
    pointer = {
      type: 'connect',
      startX: e.clientX,
      startY: e.clientY,
      wrapper,
      fromKey: handle.getAttribute('data-mm-handle-for') || '',
      line: null,
      dropTarget: null,
    };
    return;
  }

  // The pan handler suppresses default focus handling: pull keyboard focus into the editor
  // so Delete / F2 / Escape reach the diagram instead of e.g. a previously focused chat input.
  if (preview.ownerDocument.activeElement !== preview) {
    if (!preview.hasAttribute('tabindex')) preview.setAttribute('tabindex', '-1');
    preview.focus({ preventScroll: true });
  }

  const el = mmTarget(target);
  if (el && !e.shiftKey && isEditingAllowed() && isDraggableElement(getDiagramType(wrapper), el)) {
    e.preventDefault();
    pointer = { type: 'pending', startX: e.clientX, startY: e.clientY, wrapper, target: el, shift: false };
    return;
  }
  pointer = { type: 'pending', startX: e.clientX, startY: e.clientY, wrapper, target: el, shift: e.shiftKey };
  if (e.shiftKey) e.preventDefault();
}

function onMouseMove(e: MouseEvent): void {
  if (!pointer) return;
  const dx = e.clientX - pointer.startX;
  const dy = e.clientY - pointer.startY;
  const moved = Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD;
  const preview = getInteractivePreview(pointer.wrapper);
  if (!preview) return;

  if (pointer.type === 'pending') {
    if (!moved) return;
    const type = getDiagramType(pointer.wrapper);
    if (pointer.target && !pointer.shift && isDraggableElement(type, pointer.target)) {
      pointer = { type: 'drag', startX: pointer.startX, startY: pointer.startY, wrapper: pointer.wrapper, el: pointer.target, dropTarget: null };
      pointer.el.classList.add('is-mm-dragging');
    } else if (pointer.shift) {
      const box = preview.ownerDocument.createElement('div');
      box.className = 'mm-lasso';
      preview.appendChild(box);
      pointer = { type: 'lasso', startX: pointer.startX, startY: pointer.startY, wrapper: pointer.wrapper, box, additive: true };
    } else {
      pointer = null; // a pan started by the preview itself
      suppressNextClick = true;
      return;
    }
  }

  if (pointer.type === 'lasso') {
    const pRect = preview.getBoundingClientRect();
    const left = Math.min(pointer.startX, e.clientX) - pRect.left;
    const top = Math.min(pointer.startY, e.clientY) - pRect.top;
    pointer.box.style.left = `${left}px`;
    pointer.box.style.top = `${top}px`;
    pointer.box.style.width = `${Math.abs(dx)}px`;
    pointer.box.style.height = `${Math.abs(dy)}px`;
    return;
  }

  if (pointer.type === 'drag') {
    const svg = (pointer.el as SVGElement).ownerSVGElement;
    const ctm = svg?.getScreenCTM?.();
    const sx = ctm && ctm.a ? dx / ctm.a : dx;
    const sy = ctm && ctm.d ? dy / ctm.d : dy;
    pointer.el.setAttribute('transform', `translate(${sx}, ${sy})`);
    updateDropTarget(pointer, findDropTarget(e, pointer.wrapper, pointer.el));
    return;
  }

  if (pointer.type === 'connect') {
    if (!moved && !pointer.line) return;
    const fromEl = primaryElement(preview, pointer.fromKey) as SVGGraphicsElement | null;
    const svg = fromEl?.ownerSVGElement;
    if (!svg || getDiagramType(pointer.wrapper) !== 'flowchart') return;
    const handle = svg.querySelector('.mm-handle');
    const end = svgPoint(svg, e.clientX, e.clientY);
    if (!end) return;
    if (!pointer.line) {
      const line = preview.ownerDocument.createElementNS(SVG_NS, 'line') as SVGLineElement;
      line.setAttribute('class', 'mm-connect-line');
      const m = (handle?.getAttribute('transform') || '').match(/translate\(([-\d.]+),\s*([-\d.]+)\)/);
      line.setAttribute('x1', m ? m[1] : String(end.x));
      line.setAttribute('y1', m ? m[2] : String(end.y));
      svg.appendChild(line);
      pointer.line = line;
    }
    pointer.line.setAttribute('x2', String(end.x));
    pointer.line.setAttribute('y2', String(end.y));
    const over = mmTarget(preview.ownerDocument.elementFromPoint(e.clientX, e.clientY));
    const valid = over && over.getAttribute('data-mm-kind') === 'node' && over.getAttribute('data-mm-key') !== pointer.fromKey ? over : null;
    updateDropTarget(pointer, valid);
  }
}

function findDropTarget(e: MouseEvent, wrapper: HTMLElement, dragged: Element): Element | null {
  const doc = wrapper.ownerDocument;
  const over = mmTarget(doc.elementFromPoint(e.clientX, e.clientY));
  if (!over || over === dragged || dragged.contains(over)) return null;
  const type = getDiagramType(wrapper);
  const role = over.getAttribute('data-mm-role');
  if (type === 'kanban') return role === 'card' || role === 'column' ? over : null;
  if (type === 'mindmap') return role === 'mindmap-node' ? over : null;
  return null;
}

function updateDropTarget(p: { dropTarget: Element | null }, next: Element | null): void {
  if (p.dropTarget === next) return;
  p.dropTarget?.classList.remove('is-mm-drop-target');
  p.dropTarget = next;
  next?.classList.add('is-mm-drop-target');
}

function onMouseUp(e: MouseEvent): void {
  const p = pointer;
  pointer = null;
  if (!p) return;

  if (p.type === 'lasso') {
    suppressNextClick = true;
    const boxRect = p.box.getBoundingClientRect();
    p.box.remove();
    const preview = getInteractivePreview(p.wrapper);
    if (!preview) return;
    const keys = new Set<string>(activeSelection()?.wrapper === p.wrapper ? activeSelection()!.keys : []);
    preview.querySelectorAll('[data-mm-kind="node"], [data-mm-kind="group"]').forEach((el) => {
      const r = el.getBoundingClientRect();
      const inside = r.left >= boxRect.left && r.right <= boxRect.right && r.top >= boxRect.top && r.bottom <= boxRect.bottom;
      const key = el.getAttribute('data-mm-key');
      if (inside && key) keys.add(key);
    });
    // Arrows whose both ends are in the lasso belong to the selection too
    preview.querySelectorAll('[data-mm-kind="edge"]').forEach((el) => {
      const from = el.getAttribute('data-mm-from');
      const to = el.getAttribute('data-mm-to');
      const key = el.getAttribute('data-mm-key');
      if (key && from && to && keys.has(`node:${from}`) && keys.has(`node:${to}`)) keys.add(key);
    });
    setDiagramSelection(p.wrapper, keys);
    return;
  }

  if (p.type === 'drag') {
    suppressNextClick = true;
    const target = p.dropTarget;
    updateDropTarget(p, null);
    p.el.classList.remove('is-mm-dragging');
    p.el.removeAttribute('transform');
    if (!target) return;
    const type = editType(p.wrapper);
    const code = getCode(p.wrapper);
    const dragged = readElementInfo(p.el);
    const drop = readElementInfo(target);
    if (type === 'mindmap') {
      applyDiagramEdit(p.wrapper, moveMindmapNode(code, dragged, drop));
    } else if (type === 'kanban') {
      const preview = getInteractivePreview(p.wrapper);
      if (drop.role === 'column') {
        applyDiagramEdit(p.wrapper, moveKanbanCard(code, dragged, drop));
      } else if (preview) {
        const colId = target.getAttribute('data-mm-column') || '';
        const colEl = primaryElement(preview, `group:${colId}`);
        if (colEl) applyDiagramEdit(p.wrapper, moveKanbanCard(code, dragged, readElementInfo(colEl), drop));
      }
    }
    return;
  }

  if (p.type === 'connect') {
    suppressNextClick = true;
    const target = p.dropTarget;
    updateDropTarget(p, null);
    p.line?.remove();
    const preview = getInteractivePreview(p.wrapper);
    const type = editType(p.wrapper);
    if (!preview || !type) return;
    const fromEl = primaryElement(preview, p.fromKey);
    if (!fromEl) return;
    const from = readElementInfo(fromEl);
    if (p.line) {
      if (target && type === 'flowchart') {
        const to = readElementInfo(target);
        applyDiagramEdit(p.wrapper, connectFlowchartNodes(getCode(p.wrapper), from.id, to.id));
        setDiagramSelection(p.wrapper, [from.key, to.key]);
      }
      return;
    }
    // Plain click on "+": add a connected element and start naming it
    const applied = applyDiagramEdit(p.wrapper, addConnectedElement(getCode(p.wrapper), type, from, defaultNewLabel(type)));
    const newKey = applied ? getDiagramSelectionKeys()[0] : undefined;
    if (newKey) startInlineRename(p.wrapper, newKey);
    return;
  }
  void e;
}

function onClick(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;
  if (suppressNextClick) {
    suppressNextClick = false;
    return;
  }

  // Header "Cowork" button: whole diagram
  const askBtn = target.closest<HTMLElement>('.mermaid-ask-btn');
  if (askBtn) {
    e.preventDefault();
    e.stopPropagation();
    const wrapper = askBtn.closest<HTMLElement>('.code-block-wrapper');
    if (!wrapper) return;
    const sel = activeSelection();
    askAgentAboutDiagram(wrapper, sel && sel.wrapper === wrapper ? selectedInfos(sel) : []);
    return;
  }

  // Chip actions and menus (the chip sits above the preview)
  const chipEl = target.closest<HTMLElement>('.mm-chip');
  if (chipEl) {
    const chipWrapper = chipEl.closest<HTMLElement>('.code-block-wrapper');
    if (chipWrapper) handleChipClick(e, target, chipWrapper);
    return;
  }

  const preview = target.closest<HTMLElement>('.mermaid-preview');
  const wrapper = preview?.closest<HTMLElement>('.code-block-wrapper');
  if (!preview || !wrapper || getInteractivePreview(wrapper) !== preview) {
    if (activeSelection()) clearDiagramSelection();
    return;
  }
  if (target.closest('.mm-inline-editor, .mermaid-zoom-toolbar, .mm-handle')) return;

  const el = mmTarget(target);
  if (!el) {
    if (!e.shiftKey) clearDiagramSelection();
    return;
  }
  const key = el.getAttribute('data-mm-key') || '';
  const sel = activeSelection();
  if (e.shiftKey && sel && sel.wrapper === wrapper) {
    const keys = new Set(sel.keys);
    if (keys.has(key)) keys.delete(key);
    else keys.add(key);
    setDiagramSelection(wrapper, keys);
  } else {
    setDiagramSelection(wrapper, [key]);
  }
}

function handleChipClick(e: MouseEvent, target: Element, wrapper: HTMLElement): void {
  const menuItem = target.closest<HTMLElement>('.mm-menu-item');
  if (menuItem) {
    e.preventDefault();
    e.stopPropagation();
    const shape = menuItem.getAttribute('data-mm-shape');
    const color = menuItem.getAttribute('data-mm-color');
    if (shape) runDiagramAction(wrapper, 'shape', shape);
    else if (color) runDiagramAction(wrapper, 'color', color);
    return;
  }
  const actionBtn = target.closest<HTMLElement>('[data-mm-action]');
  if (actionBtn) {
    e.preventDefault();
    e.stopPropagation();
    const action = actionBtn.getAttribute('data-mm-action') || '';
    if (action === 'shape' || action === 'color') {
      openMenu(actionBtn, action);
      return;
    }
    runDiagramAction(wrapper, action);
  }
}

function onDoubleClick(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target : null;
  const el = mmTarget(target);
  const preview = target?.closest<HTMLElement>('.mermaid-preview');
  const wrapper = preview?.closest<HTMLElement>('.code-block-wrapper');
  if (!el || !preview || !wrapper || getInteractivePreview(wrapper) !== preview) return;
  if (!editType(wrapper) || !isEditingAllowed()) return;
  e.preventDefault();
  e.stopPropagation();
  const key = el.getAttribute('data-mm-key') || '';
  setDiagramSelection(wrapper, [key]);
  startInlineRename(wrapper, key);
}

function onKeyDown(e: KeyboardEvent): void {
  const sel = activeSelection();
  if (!sel || sel.keys.size === 0) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
  // Typing inside the canvas text (outside the diagram) leaves the diagram selection alone
  const domSel = typeof window !== 'undefined' ? window.getSelection() : null;
  if (domSel && !domSel.isCollapsed) return;

  const editable = Boolean(editType(sel.wrapper)) && isEditingAllowed();
  let handled = true;
  if (e.key === 'Escape') {
    if (sel.wrapper.querySelector('.mm-menu')) closeMenus(sel.wrapper);
    else clearDiagramSelection();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && editable) {
    runDiagramAction(sel.wrapper, 'delete');
  } else if ((e.key === 'F2' || e.key === 'Enter') && editable && sel.keys.size === 1) {
    startInlineRename(sel.wrapper, Array.from(sel.keys)[0]);
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    // Never fall through to block deletion while diagram elements are selected
  } else {
    handled = false;
  }
  if (handled) {
    e.preventDefault();
    e.stopPropagation();
  }
}

const wiredCanvases = new WeakSet<HTMLElement>();

/**
 * Installs the delegated listeners once per editor canvas (idempotent).
 */
export function wireDiagramInteractions(canvas: HTMLElement): void {
  if (typeof document === 'undefined' || wiredCanvases.has(canvas)) return;
  wiredCanvases.add(canvas);
  const doc = canvas.ownerDocument;
  const win = doc.defaultView || window;
  setDiagramPointerGuard(pointerGuard);
  setDiagramRenderHook(onDiagramRendered);
  canvas.querySelectorAll<HTMLElement>('.code-block-wrapper.is-mermaid-block').forEach(onDiagramRendered);
  canvas.addEventListener('mousedown', onMouseDown);
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('dblclick', onDoubleClick);
  doc.addEventListener('click', (e) => {
    if (!canvas.contains(e.target as Node) && activeSelection()) clearDiagramSelection();
  });
  win.addEventListener('mousemove', onMouseMove);
  win.addEventListener('mouseup', onMouseUp);
  doc.addEventListener('keydown', onKeyDown, true);
}

/** Re-labels the chip after a UI language switch. */
export function updateDiagramInteractionsLanguage(): void {
  document.querySelectorAll<HTMLElement>('.code-block-wrapper.is-mermaid-block').forEach(onDiagramRendered);
}
