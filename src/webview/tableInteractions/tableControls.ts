import { moveTableRow, moveTableColumn } from './tableDragDrop';
import {
  addTableRow,
  addTableColumn,
  removeTableRow,
  removeTableColumn,
  rowHasContent,
  columnHasContent,
  showDeleteConfirmPopup,
  getRelativeRect,
  TableWrapperElement,
} from './tableInsertDelete';
import { tWebview } from '../i18n';

let globalIsDragging = false;

function createSvgElement(
  doc: Document,
  svgContent: string,
  width: number,
  height: number,
  viewBox: string,
  fill: string = 'currentColor'
): SVGSVGElement {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', fill);
  svg.setAttribute('aria-hidden', 'true');
  svg.style.display = 'block';
  svg.style.pointerEvents = 'none';
  svg.innerHTML = svgContent;
  return svg;
}

export function createRowGripIcon(doc: Document): SVGSVGElement {
  return createSvgElement(
    doc,
    '<circle cx="2" cy="2" r="1.2"/><circle cx="6" cy="2" r="1.2"/><circle cx="2" cy="6" r="1.2"/><circle cx="6" cy="6" r="1.2"/><circle cx="2" cy="10" r="1.2"/><circle cx="6" cy="10" r="1.2"/>',
    8,
    12,
    '0 0 8 12'
  );
}

export function createColGripIcon(doc: Document): SVGSVGElement {
  return createSvgElement(
    doc,
    '<circle cx="2" cy="2" r="1.2"/><circle cx="6" cy="2" r="1.2"/><circle cx="10" cy="2" r="1.2"/><circle cx="2" cy="6" r="1.2"/><circle cx="6" cy="6" r="1.2"/><circle cx="10" cy="6" r="1.2"/>',
    12,
    8,
    '0 0 12 8'
  );
}

export function createMinusIcon(doc: Document): SVGSVGElement {
  const svg = createSvgElement(
    doc,
    '<line x1="2" y1="5" x2="8" y2="5"/>',
    10,
    10,
    '0 0 10 10',
    'none'
  );
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  return svg;
}

export function createPlusIcon(doc: Document): SVGSVGElement {
  const svg = createSvgElement(
    doc,
    '<line x1="5" y1="2" x2="5" y2="8"/><line x1="2" y1="5" x2="8" y2="5"/>',
    10,
    10,
    '0 0 10 10',
    'none'
  );
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  return svg;
}

/** Size of every round/square table control button (px). */
const BTN = 18;
const HALF = BTN / 2;
const GAP = 4;

/**
 * Geometry shared by positioning, hover bars and drag: the visible table edges
 * relative to the wrapper (the left edge stays pinned while scrolled horizontally).
 */
function tableEdges(wrapper: HTMLElement, table: HTMLTableElement) {
  const scrollWrapper = wrapper.querySelector<HTMLElement>('.table-scroll-wrapper');
  const tableRect = getRelativeRect(table, wrapper);
  const visibleRect = scrollWrapper ? getRelativeRect(scrollWrapper, wrapper) : tableRect;
  const left = visibleRect.left;
  const width = Math.min(tableRect.width, visibleRect.width);
  return { top: tableRect.top, height: tableRect.height, left, width, maxVisibleX: left + visibleRect.width };
}

/**
 * Repositions all table controls (drag handles, delete buttons, insert buttons)
 * based on the table's current live geometry and horizontal scroll position.
 * Handles and "+" buttons sit centered on the table's top / left edge; delete
 * buttons sit just outside, next to their handle.
 */
export function repositionTableControls(wrapper: HTMLElement): void {
  const table = wrapper.querySelector<HTMLTableElement>('table.editor-table');
  const controls = wrapper.querySelector<HTMLElement>('.table-controls');
  if (!table || !controls) return;

  const edges = tableEdges(wrapper, table);
  const theadThs = Array.from(table.querySelectorAll<HTMLTableCellElement>('thead th'));
  const tbodyTrs = Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody tr'));
  const place = (el: HTMLElement | null, left: number, top: number, visible = true) => {
    if (!el) return;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = visible ? '' : 'hidden';
  };
  const inView = (x: number) => x >= edges.left - 1 && x <= edges.maxVisibleX + 1;

  // Column controls: handle on the top edge at the column center, delete above it,
  // "+" on the top edge at the column's right boundary.
  const handleTop = edges.top - HALF;
  theadThs.forEach((th, colIdx) => {
    const thRect = getRelativeRect(th, wrapper);
    const centerX = thRect.left + thRect.width / 2;
    const rightX = thRect.left + thRect.width;
    const sel = `[data-col-idx="${colIdx}"]`;
    place(controls.querySelector<HTMLElement>(`.table-col-drag-btn${sel}`), centerX - HALF, handleTop, inView(centerX));
    place(controls.querySelector<HTMLElement>(`.table-col-del-btn${sel}`), centerX - HALF, handleTop - GAP - BTN, inView(centerX));
    place(controls.querySelector<HTMLElement>(`.col-insert-btn${sel}`), rightX - HALF, handleTop, inView(rightX));
  });

  // Row controls: handle on the left edge at the row center, delete left of it,
  // "+" on the left edge at the row's bottom boundary.
  const handleLeft = edges.left - HALF;
  tbodyTrs.forEach((tr, rowIdx) => {
    const trRect = getRelativeRect(tr, wrapper);
    const centerY = trRect.top + trRect.height / 2;
    const sel = `[data-row-idx="${rowIdx}"]`;
    place(controls.querySelector<HTMLElement>(`.table-row-drag-btn${sel}`), handleLeft, centerY - HALF);
    place(controls.querySelector<HTMLElement>(`.table-row-del-btn${sel}`), handleLeft - GAP - BTN, centerY - HALF);
    place(controls.querySelector<HTMLElement>(`.row-insert-btn${sel}`), handleLeft, trRect.top + trRect.height - HALF);
  });

  if (tbodyTrs.length === 0) {
    const theadEl = table.querySelector('thead');
    if (theadEl) {
      const theadRect = getRelativeRect(theadEl, wrapper);
      place(controls.querySelector<HTMLElement>('.row-insert-btn'), handleLeft, theadRect.top + theadRect.height - HALF);
    }
  }
}

interface LiveMoveOptions {
  /** Original (screen) start and size of every row / column along the drag axis. */
  rects: { start: number; size: number }[];
  sourceIdx: number;
  table: HTMLTableElement;
  /** Class put on the table while dragging (enables the slide transition). */
  tableClass: string;
  /** Elements of the dragged row / column (lifted above the others). */
  sourceEls: HTMLElement[];
  /** Translates row / column `i` by `offset` px along the axis ('' when 0). */
  apply: (i: number, offset: number) => void;
}

/**
 * Live preview of a row / column move: the dragged one follows the pointer
 * (clamped to the table) and every one it passes slides over by its size.
 * `move` returns the applied delta, `end` clears the preview and returns the
 * final index (equal to the source index when nothing moves).
 */
export function startLiveMove(opts: LiveMoveOptions): { move: (delta: number) => number; end: () => number } {
  const { rects, sourceIdx, table, tableClass, sourceEls, apply } = opts;
  const src = rects[sourceIdx];
  const last = rects[rects.length - 1];
  const minDelta = rects[0].start - src.start;
  const maxDelta = last.start + last.size - (src.start + src.size);
  let targetIdx = sourceIdx;

  table.classList.add(tableClass);
  sourceEls.forEach((el) => el.classList.add('is-drag-source'));

  const move = (rawDelta: number): number => {
    const delta = Math.max(minDelta, Math.min(maxDelta, rawDelta));
    // A neighbour is passed once the dragged one's leading edge crosses its middle
    // (not the center: a wide row/column clamped at the table edge could then
    // never pass a narrower last one).
    const leadStart = src.start + delta;
    const leadEnd = src.start + src.size + delta;
    targetIdx = sourceIdx;
    rects.forEach((r, i) => {
      if (i === sourceIdx) return;
      const mid = r.start + r.size / 2;
      if (i < sourceIdx && delta < 0 && leadStart <= mid) {
        targetIdx--;
        apply(i, src.size);
      } else if (i > sourceIdx && delta > 0 && leadEnd >= mid) {
        targetIdx++;
        apply(i, -src.size);
      } else {
        apply(i, 0);
      }
    });
    apply(sourceIdx, delta);
    return delta;
  };

  const end = (): number => {
    // Drop the transition class first so everything snaps into the reordered DOM.
    table.classList.remove(tableClass);
    sourceEls.forEach((el) => el.classList.remove('is-drag-source'));
    rects.forEach((_, i) => apply(i, 0));
    return targetIdx;
  };

  return { move, end };
}

/**
 * Updates or constructs the controls overlay for a single table wrapper.
 */
export function updateTableControls(wrapper: HTMLElement, emitEdit: () => void): void {
  const table = wrapper.querySelector<HTMLTableElement>('table.editor-table');
  if (!table) return;

  const doc = wrapper.ownerDocument;

  let scrollWrapper = wrapper.querySelector<HTMLElement>('.table-scroll-wrapper');
  if (!scrollWrapper || scrollWrapper !== table.parentElement) {
    scrollWrapper = doc.createElement('div');
    scrollWrapper.className = 'table-scroll-wrapper';
    table.parentNode?.insertBefore(scrollWrapper, table);
    scrollWrapper.appendChild(table);
  }

  let controls = wrapper.querySelector<HTMLElement>('.table-controls');
  if (!controls) {
    controls = doc.createElement('div');
    controls.className = 'table-controls';
    controls.contentEditable = 'false';
    wrapper.insertBefore(controls, wrapper.firstChild);
  }

  // Clear previous buttons/handles
  controls.innerHTML = '';

  // Insertion bars shown while hovering a "+" button
  const rowIndicator = doc.createElement('div');
  rowIndicator.className = 'table-drop-indicator-row';
  rowIndicator.style.display = 'none';
  controls.appendChild(rowIndicator);

  const colIndicator = doc.createElement('div');
  colIndicator.className = 'table-drop-indicator-col';
  colIndicator.style.display = 'none';
  controls.appendChild(colIndicator);

  const hideInsertBars = () => {
    rowIndicator.style.display = 'none';
    colIndicator.style.display = 'none';
  };
  /** Shows the insertion bar along the boundary a "+" button sits on. */
  const showInsertBar = (btn: HTMLElement, axis: 'row' | 'col') => {
    const edges = tableEdges(wrapper, table);
    const btnLeft = parseFloat(btn.style.left) || 0;
    const btnTop = parseFloat(btn.style.top) || 0;
    if (axis === 'col') {
      colIndicator.style.left = `${btnLeft + HALF - 1.5}px`;
      colIndicator.style.top = `${edges.top}px`;
      colIndicator.style.height = `${edges.height}px`;
      colIndicator.style.display = 'block';
    } else {
      rowIndicator.style.left = `${edges.left}px`;
      rowIndicator.style.width = `${edges.width}px`;
      rowIndicator.style.top = `${btnTop + HALF - 1.5}px`;
      rowIndicator.style.display = 'block';
    }
  };
  const wireInsertBar = (btn: HTMLElement, axis: 'row' | 'col') => {
    btn.addEventListener('mouseenter', () => showInsertBar(btn, axis));
    btn.addEventListener('mouseleave', hideInsertBars);
  };

  const theadThs = Array.from(table.querySelectorAll<HTMLTableCellElement>('thead th'));
  const tbodyTrs = Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody tr'));

  const colDragBtns: HTMLElement[] = [];
  const colDelBtns: HTMLElement[] = [];
  const colInsertBtns: HTMLElement[] = [];
  const rowDragBtns: HTMLElement[] = [];
  const rowDelBtns: HTMLElement[] = [];
  const rowInsertBtns: HTMLElement[] = [];

  let activeRowIdx: number | null = null;
  let activeColIdx: number | null = null;
  let isDraggingRow = false;
  let isDraggingCol = false;

  let dragSourceColIdx: number | null = null;
  let dragSourceRowIdx: number | null = null;

  function updateVisibility() {
    if (isDraggingRow || isDraggingCol) hideInsertBars();
    colDragBtns.forEach((btn, idx) => {
      // During drag, only show the handle being dragged
      if (isDraggingCol) {
        btn.style.display = idx === dragSourceColIdx ? 'flex' : 'none';
      } else if (isDraggingRow) {
        btn.style.display = 'none';
      } else {
        btn.style.display = idx === activeColIdx ? 'flex' : 'none';
      }
    });
    colDelBtns.forEach((btn, idx) => {
      btn.style.display = idx === activeColIdx && !isDraggingCol && !isDraggingRow ? 'flex' : 'none';
    });
    colInsertBtns.forEach((btn, idx) => {
      btn.style.display = idx === activeColIdx && !isDraggingCol && !isDraggingRow ? 'flex' : 'none';
    });
    rowDragBtns.forEach((btn, idx) => {
      // During drag, only show the handle being dragged
      if (isDraggingRow) {
        btn.style.display = idx === dragSourceRowIdx ? 'flex' : 'none';
      } else if (isDraggingCol) {
        btn.style.display = 'none';
      } else {
        btn.style.display = idx === activeRowIdx ? 'flex' : 'none';
      }
    });
    rowDelBtns.forEach((btn, idx) => {
      btn.style.display = idx === activeRowIdx && !isDraggingRow && !isDraggingCol ? 'flex' : 'none';
    });
    rowInsertBtns.forEach((btn, idx) => {
      btn.style.display = idx === activeRowIdx && !isDraggingRow && !isDraggingCol ? 'flex' : 'none';
    });
  }

  // 1. Column Controls (rendered outside above th)
  theadThs.forEach((_th, colIdx) => {
    const hasMultipleCols = theadThs.length > 1;

    // Drag Handle Button (sits just above header, centered)
    const colDragBtn = doc.createElement('div');
    colDragBtn.className = 'table-col-handle table-col-drag-btn';
    colDragBtn.setAttribute('data-col-idx', String(colIdx));
    colDragBtn.style.display = 'none';
    colDragBtn.title = tWebview('Spalte ziehen zum Verschieben');

    const colGrip = doc.createElement('span');
    colGrip.className = 'table-grip col-grip';
    colGrip.appendChild(createColGripIcon(doc));
    colDragBtn.appendChild(colGrip);
    controls.appendChild(colDragBtn);
    colDragBtns.push(colDragBtn);

    // Delete Button (above the drag handle, centered)
    let colDelBtn: HTMLElement | null = null;
    if (hasMultipleCols) {
      colDelBtn = doc.createElement('button');
      colDelBtn.className = 'table-btn-del table-col-del-btn col-del';
      colDelBtn.setAttribute('data-col-idx', String(colIdx));
      colDelBtn.appendChild(createMinusIcon(doc));
      colDelBtn.title = tWebview('Spalte löschen');
      colDelBtn.style.display = 'none';

      colDelBtn.addEventListener('mouseenter', () => {
        const allCells = table.querySelectorAll(`tr > *:nth-child(${colIdx + 1})`);
        allCells.forEach((c) => c.classList.add('is-delete-target'));
      });

      colDelBtn.addEventListener('mouseleave', () => {
        if (!colDelBtn?.classList.contains('is-active')) {
          const allCells = table.querySelectorAll(`tr > *:nth-child(${colIdx + 1})`);
          allCells.forEach((c) => c.classList.remove('is-delete-target'));
        }
      });

      colDelBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      colDelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const needsConfirm = columnHasContent(table, colIdx);
        if (needsConfirm) {
          colDelBtn?.classList.add('is-active');
          const allCells = table.querySelectorAll(`tr > *:nth-child(${colIdx + 1})`);
          allCells.forEach((c) => c.classList.add('is-delete-target'));
          showDeleteConfirmPopup(colDelBtn!, wrapper, {
            title: tWebview('Spalte löschen?'),
            description: tWebview('Inhalte in dieser Spalte gehen verloren.'),
            onConfirm: () => {
              colDelBtn?.classList.remove('is-active');
              const cells = table.querySelectorAll('.is-delete-target');
              cells.forEach((c) => c.classList.remove('is-delete-target'));
              if (removeTableColumn(table, colIdx, true)) {
                activeColIdx = null;
                emitEdit();
                updateTableControls(wrapper, emitEdit);
              }
            },
            onCancel: () => {
              colDelBtn?.classList.remove('is-active');
              const cells = table.querySelectorAll('.is-delete-target');
              cells.forEach((c) => c.classList.remove('is-delete-target'));
            },
          });
          return;
        }

        // Direct delete if empty
        const cells = table.querySelectorAll('.is-delete-target');
        cells.forEach((c) => c.classList.remove('is-delete-target'));
        if (removeTableColumn(table, colIdx, true)) {
          activeColIdx = null;
          emitEdit();
          updateTableControls(wrapper, emitEdit);
        }
      });

      controls.appendChild(colDelBtn);
      colDelBtns.push(colDelBtn);
    }

    // Drag & drop reordering for column: the column itself follows the mouse
    // and the other columns slide aside to show where it will land.
    colDragBtn.addEventListener('mousedown', (e: MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const sourceIdx = colIdx;
      isDraggingCol = true;
      globalIsDragging = true;
      dragSourceColIdx = colIdx;
      wrapper.classList.add('is-table-dragging');
      colDragBtn.classList.add('is-dragging');
      updateVisibility();

      const rects = theadThs.map((h) => h.getBoundingClientRect());
      const cellsByCol = theadThs.map((_, i) =>
        Array.from(table.querySelectorAll<HTMLElement>(`tr > *:nth-child(${i + 1})`))
      );
      const startX = e.clientX;
      const handleStartLeft = parseFloat(colDragBtn.style.left) || 0;
      const live = startLiveMove({
        rects: rects.map((r) => ({ start: r.left, size: r.width })),
        sourceIdx,
        table,
        tableClass: 'is-col-dragging',
        sourceEls: cellsByCol[sourceIdx],
        apply: (i, offset) => {
          const t = offset ? `translateX(${offset}px)` : '';
          cellsByCol[i].forEach((c) => (c.style.transform = t));
        },
      });

      const onMouseMove = (moveEvent: MouseEvent) => {
        const delta = live.move(moveEvent.clientX - startX);
        colDragBtn.style.left = `${handleStartLeft + delta}px`;
      };

      const onMouseUp = () => {
        doc.removeEventListener('mousemove', onMouseMove);
        doc.removeEventListener('mouseup', onMouseUp);
        isDraggingCol = false;
        globalIsDragging = false;
        dragSourceColIdx = null;
        wrapper.classList.remove('is-table-dragging');
        colDragBtn.classList.remove('is-dragging');
        const targetIdx = live.end();

        if (targetIdx !== sourceIdx) {
          moveTableColumn(table, sourceIdx, targetIdx);
          activeColIdx = targetIdx;
          emitEdit();
          updateTableControls(wrapper, emitEdit);
        } else {
          repositionTableControls(wrapper);
          updateVisibility();
        }
      };

      doc.addEventListener('mousemove', onMouseMove);
      doc.addEventListener('mouseup', onMouseUp);
    });

    // Add "+" insert button at the right boundary of each column (rendered outside above table)
    const insertColBtn = doc.createElement('button');
    insertColBtn.className = 'table-insert-btn col-insert-btn';
    insertColBtn.setAttribute('data-col-idx', String(colIdx));
    insertColBtn.appendChild(createPlusIcon(doc));
    const isLastCol = colIdx === theadThs.length - 1;
    insertColBtn.title = isLastCol ? tWebview('Spalte hinzufügen') : tWebview('Spalte hier einfügen');
    insertColBtn.style.display = 'none';
    wireInsertBar(insertColBtn, 'col');
    insertColBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    insertColBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      addTableColumn(table, isLastCol ? undefined : colIdx + 1);
      activeColIdx = isLastCol ? theadThs.length : colIdx + 1;
      emitEdit();
      updateTableControls(wrapper, emitEdit);
    });
    controls.appendChild(insertColBtn);
    colInsertBtns.push(insertColBtn);
  });

  // 2. Row Controls (rendered outside in left margin)
  tbodyTrs.forEach((tr, rowIdx) => {
    // Drag Handle Button (on the left table edge, aligned with the insert button)
    const rowDragBtn = doc.createElement('div');
    rowDragBtn.className = 'table-row-handle table-row-drag-btn';
    rowDragBtn.setAttribute('data-row-idx', String(rowIdx));
    rowDragBtn.style.display = 'none';
    rowDragBtn.title = tWebview('Zeile ziehen zum Verschieben');

    const rowGrip = doc.createElement('span');
    rowGrip.className = 'table-grip row-grip';
    rowGrip.appendChild(createRowGripIcon(doc));
    rowDragBtn.appendChild(rowGrip);
    controls.appendChild(rowDragBtn);
    rowDragBtns.push(rowDragBtn);

    // Delete Button (matching add-button style, placed to left of drag handle)
    const rowDelBtn = doc.createElement('button');
    rowDelBtn.className = 'table-btn-del table-row-del-btn row-del';
    rowDelBtn.setAttribute('data-row-idx', String(rowIdx));
    rowDelBtn.appendChild(createMinusIcon(doc));
    rowDelBtn.title = tWebview('Zeile löschen');
    rowDelBtn.style.display = 'none';

    rowDelBtn.addEventListener('mouseenter', () => {
      tr.classList.add('is-delete-target');
    });

    rowDelBtn.addEventListener('mouseleave', () => {
      if (!rowDelBtn.classList.contains('is-active')) {
        tr.classList.remove('is-delete-target');
      }
    });

    rowDelBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    rowDelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      const needsConfirm = rowHasContent(tr);
      if (needsConfirm) {
        rowDelBtn.classList.add('is-active');
        tr.classList.add('is-delete-target');
        showDeleteConfirmPopup(rowDelBtn, wrapper, {
          title: tWebview('Zeile löschen?'),
          description: tWebview('Inhalte in dieser Zeile gehen verloren.'),
          onConfirm: () => {
            rowDelBtn.classList.remove('is-active');
            tr.classList.remove('is-delete-target');
            if (removeTableRow(table, rowIdx, true)) {
              activeRowIdx = null;
              emitEdit();
              updateTableControls(wrapper, emitEdit);
            }
          },
          onCancel: () => {
            rowDelBtn.classList.remove('is-active');
            tr.classList.remove('is-delete-target');
          },
        });
        return;
      }

      // Direct delete if empty
      tr.classList.remove('is-delete-target');
      if (removeTableRow(table, rowIdx, true)) {
        activeRowIdx = null;
        emitEdit();
        updateTableControls(wrapper, emitEdit);
      }
    });

    controls.appendChild(rowDelBtn);
    rowDelBtns.push(rowDelBtn);

    // Drag & drop reordering for row: the row itself follows the mouse and the
    // other rows slide aside to show where it will land.
    rowDragBtn.addEventListener('mousedown', (e: MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const tbody = table.querySelector('tbody');
      if (!tbody) return;

      const sourceIdx = rowIdx;
      isDraggingRow = true;
      globalIsDragging = true;
      dragSourceRowIdx = rowIdx;
      wrapper.classList.add('is-table-dragging');
      rowDragBtn.classList.add('is-dragging');
      updateVisibility();

      const rects = tbodyTrs.map((r) => r.getBoundingClientRect());
      const startY = e.clientY;
      const handleStartTop = parseFloat(rowDragBtn.style.top) || 0;
      const live = startLiveMove({
        rects: rects.map((r) => ({ start: r.top, size: r.height })),
        sourceIdx,
        table,
        tableClass: 'is-row-dragging',
        sourceEls: [tr],
        apply: (i, offset) => {
          tbodyTrs[i].style.transform = offset ? `translateY(${offset}px)` : '';
        },
      });

      const onMouseMove = (moveEvent: MouseEvent) => {
        const delta = live.move(moveEvent.clientY - startY);
        rowDragBtn.style.top = `${handleStartTop + delta}px`;
      };

      const onMouseUp = () => {
        doc.removeEventListener('mousemove', onMouseMove);
        doc.removeEventListener('mouseup', onMouseUp);
        isDraggingRow = false;
        globalIsDragging = false;
        dragSourceRowIdx = null;
        wrapper.classList.remove('is-table-dragging');
        rowDragBtn.classList.remove('is-dragging');
        const targetIdx = live.end();

        if (targetIdx !== sourceIdx) {
          moveTableRow(tbody, sourceIdx, targetIdx);
          activeRowIdx = targetIdx;
          emitEdit();
          updateTableControls(wrapper, emitEdit);
        } else {
          repositionTableControls(wrapper);
          updateVisibility();
        }
      };

      doc.addEventListener('mousemove', onMouseMove);
      doc.addEventListener('mouseup', onMouseUp);
    });

    // Add "+" insert button at the bottom boundary of each row (aligned with row drag button)
    const insertRowBtn = doc.createElement('button');
    insertRowBtn.className = 'table-insert-btn row-insert-btn';
    insertRowBtn.setAttribute('data-row-idx', String(rowIdx));
    insertRowBtn.appendChild(createPlusIcon(doc));
    const isLastRow = rowIdx === tbodyTrs.length - 1;
    insertRowBtn.title = isLastRow ? tWebview('Zeile hinzufügen') : tWebview('Zeile hier einfügen');
    insertRowBtn.style.display = 'none';
    wireInsertBar(insertRowBtn, 'row');
    insertRowBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    insertRowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      addTableRow(table, isLastRow ? undefined : rowIdx + 1);
      activeRowIdx = isLastRow ? tbodyTrs.length : rowIdx + 1;
      emitEdit();
      updateTableControls(wrapper, emitEdit);
    });
    controls.appendChild(insertRowBtn);
    rowInsertBtns.push(insertRowBtn);
  });

  // If table has no body rows, provide "+" button to add first row
  if (tbodyTrs.length === 0) {
    const theadEl = table.querySelector('thead');
    if (theadEl) {
      const addRowBtn = doc.createElement('button');
      addRowBtn.className = 'table-insert-btn row-insert-btn';
      addRowBtn.appendChild(createPlusIcon(doc));
      addRowBtn.title = tWebview('Zeile hinzufügen');
      addRowBtn.style.display = 'none';
      wireInsertBar(addRowBtn, 'row');
      addRowBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      addRowBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        addTableRow(table);
        activeRowIdx = 0;
        emitEdit();
        updateTableControls(wrapper, emitEdit);
      });
      controls.appendChild(addRowBtn);
      rowInsertBtns.push(addRowBtn);
    }
  }

  repositionTableControls(wrapper);

  // Scroll listener on scrollWrapper to keep column handles aligned when scrolled horizontally
  const scrollTarget = scrollWrapper || wrapper;
  if ((scrollTarget as TableWrapperElement)._tableScrollHandler) {
    scrollTarget.removeEventListener('scroll', (scrollTarget as TableWrapperElement)._tableScrollHandler!);
  }
  const onTableScroll = () => {
    repositionTableControls(wrapper);
  };
  (scrollTarget as TableWrapperElement)._tableScrollHandler = onTableScroll;
  scrollTarget.addEventListener('scroll', onTableScroll);

  // ResizeObserver on wrapper & table for automatic dynamic realignment on window/container resize
  if (typeof ResizeObserver !== 'undefined') {
    if ((wrapper as TableWrapperElement)._tableResizeObserver) {
      (wrapper as TableWrapperElement)._tableResizeObserver!.disconnect();
    }
    const ro = new ResizeObserver(() => {
      if (wrapper.isConnected) {
        repositionTableControls(wrapper);
      }
    });
    ro.observe(wrapper);
    ro.observe(table);
    if (scrollWrapper) {
      ro.observe(scrollWrapper);
    }
    (wrapper as TableWrapperElement)._tableResizeObserver = ro;
  }

  // Hover detection with extended hit zone so controls outside the table remain fully reachable and clickable
  const onDocMouseMove = (e: MouseEvent) => {
    if (isDraggingRow || isDraggingCol || globalIsDragging) return;

    if (!wrapper.isConnected) {
      doc.removeEventListener('mousemove', onDocMouseMove);
      return;
    }

    // If confirmation popup is active, keep active controls visible
    if ((wrapper as TableWrapperElement)._activeConfirmPopup) {
      return;
    }

    // 1. Direct control hover check
    const target = e.target as HTMLElement | null;
    const directControl = target?.closest(
      '.table-row-handle, .table-row-drag-btn, .table-row-del-btn, .row-insert-btn, .table-col-handle, .table-col-drag-btn, .table-col-del-btn, .col-insert-btn, .table-confirm-popup'
    ) as HTMLElement | null;

    if (directControl && wrapper.contains(directControl)) {
      const rAttr = directControl.getAttribute('data-row-idx');
      const cAttr = directControl.getAttribute('data-col-idx');
      if (rAttr !== null) activeRowIdx = parseInt(rAttr, 10);
      if (cAttr !== null) activeColIdx = parseInt(cAttr, 10);
      updateVisibility();
      return;
    }

    // 2. Zone check around the visible table and gutters
    const visibleRect = (scrollWrapper || table).getBoundingClientRect();
    const hitLeft = visibleRect.left - (HALF + GAP + BTN + 12);
    const hitRight = visibleRect.right + 24;
    const hitTop = visibleRect.top - (HALF + GAP + BTN + 12);
    const hitBottom = visibleRect.bottom + 40;

    const inZone =
      e.clientX >= hitLeft &&
      e.clientX <= hitRight &&
      e.clientY >= hitTop &&
      e.clientY <= hitBottom;

    if (!inZone) {
      if (activeRowIdx !== null || activeColIdx !== null) {
        activeRowIdx = null;
        activeColIdx = null;
        updateVisibility();
      }
      return;
    }

    // 3. Mouse in left gutter: keep row handle visible and clickable
    if (e.clientX < visibleRect.left) {
      let matchedRowIdx: number | null = null;
      if (activeRowIdx !== null && activeRowIdx >= 0 && activeRowIdx < tbodyTrs.length) {
        const trB = tbodyTrs[activeRowIdx].getBoundingClientRect();
        if (e.clientY >= trB.top - 18 && e.clientY <= trB.bottom + 18) {
          matchedRowIdx = activeRowIdx;
        }
      }
      if (matchedRowIdx === null) {
        let bestDist = Infinity;
        for (let i = 0; i < tbodyTrs.length; i++) {
          const trB = tbodyTrs[i].getBoundingClientRect();
          const midY = (trB.top + trB.bottom) / 2;
          const dist = Math.abs(e.clientY - midY);
          if (dist < bestDist && e.clientY >= trB.top - 10 && e.clientY <= trB.bottom + 10) {
            bestDist = dist;
            matchedRowIdx = i;
          }
        }
      }
      if (matchedRowIdx !== null) {
        activeRowIdx = matchedRowIdx;
      }
      updateVisibility();
      return;
    }

    // 4. Mouse in top gutter: keep column handle visible and clickable
    if (e.clientY < visibleRect.top) {
      let matchedColIdx: number | null = null;
      if (activeColIdx !== null && activeColIdx >= 0 && activeColIdx < theadThs.length) {
        const thB = theadThs[activeColIdx].getBoundingClientRect();
        if (e.clientX >= thB.left - 18 && e.clientX <= thB.right + 18) {
          matchedColIdx = activeColIdx;
        }
      }
      if (matchedColIdx === null) {
        let bestDist = Infinity;
        for (let j = 0; j < theadThs.length; j++) {
          const thB = theadThs[j].getBoundingClientRect();
          const midX = (thB.left + thB.right) / 2;
          const dist = Math.abs(e.clientX - midX);
          if (dist < bestDist && e.clientX >= thB.left - 10 && e.clientX <= thB.right + 10) {
            bestDist = dist;
            matchedColIdx = j;
          }
        }
      }
      if (matchedColIdx !== null) {
        activeColIdx = matchedColIdx;
      }
      updateVisibility();
      return;
    }

    // 5. Inside table: hovered cell activates row & column
    const cell = target?.closest('td, th') as HTMLElement | null;
    if (cell && table.contains(cell)) {
      const tr = cell.closest('tr');
      if (tr && tr.parentElement?.tagName.toLowerCase() === 'tbody') {
        const rIdx = tbodyTrs.indexOf(tr as HTMLTableRowElement);
        activeRowIdx = rIdx >= 0 ? rIdx : null;
      } else {
        activeRowIdx = null;
      }

      const cellsInRow = Array.from(tr?.children || []);
      const cIdx = cellsInRow.indexOf(cell);
      activeColIdx = cIdx >= 0 ? cIdx : null;

      updateVisibility();
      return;
    }
  };

  if ((wrapper as TableWrapperElement)._tableMouseMoveHandler) {
    doc.removeEventListener('mousemove', (wrapper as TableWrapperElement)._tableMouseMoveHandler!);
  }
  (wrapper as TableWrapperElement)._tableMouseMoveHandler = onDocMouseMove;
  doc.addEventListener('mousemove', onDocMouseMove);
}
