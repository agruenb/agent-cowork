import { createListItem } from './toolbarOperations';

/**
 * Markdown-style list shortcuts for the visual canvas:
 *  - typing `-`, `*` or `+` followed by a space at the start of a paragraph turns it into a bullet list
 *  - typing `1.` / `1)` (any number) followed by a space turns it into a numbered list
 *  - typing `[ ]` / `[x]` followed by a space at the start of a bullet item turns it into a task item
 *
 * Called from `beforeinput`; returns true when it handled (and prevented) the space.
 */
const BULLET_MARKER = /^[-*+]$/;
const ORDERED_MARKER = /^(\d{1,9})[.)]$/;
const TASK_MARKER = /^\[([ xX]?)\]$/;

function isParagraphBlock(el: Element | null, canvas: HTMLElement): el is HTMLElement {
  return (
    !!el &&
    el.parentElement === canvas &&
    el.tagName === 'P' &&
    (el.getAttribute('data-block-type') === 'paragraph' || el.classList.contains('editor-block'))
  );
}

/** Text between the start of `container` and the caret, or null if the caret is not inside it. */
function textBeforeCaret(container: HTMLElement, range: Range): string | null {
  if (!container.contains(range.startContainer)) return null;
  const doc = container.ownerDocument;
  const pre = doc.createRange();
  pre.setStart(container, 0);
  pre.setEnd(range.startContainer, range.startOffset);
  return pre.toString();
}

/** Removes everything from the start of `container` up to the caret. */
function deleteBeforeCaret(container: HTMLElement, range: Range): void {
  const doc = container.ownerDocument;
  const pre = doc.createRange();
  pre.setStart(container, 0);
  pre.setEnd(range.startContainer, range.startOffset);
  pre.deleteContents();
}

/** Moves the remaining (non-whitespace-only) content of `from` into a fragment. */
function extractContent(from: HTMLElement): DocumentFragment | null {
  const doc = from.ownerDocument;
  const r = doc.createRange();
  r.selectNodeContents(from);
  const frag = r.extractContents();
  // Strip a leading zero-width / nbsp left behind by the marker
  const first = frag.firstChild;
  if (first && first.nodeType === 3) {
    first.nodeValue = (first.nodeValue || '').replace(/^[\u200B\u00A0 ]+/, '');
    if (!first.nodeValue) frag.removeChild(first);
  }
  const text = (frag.textContent || '').replace(/[\s\u200B\u00A0]+/g, '');
  const hasElements = frag.querySelector?.('img, code, a, input') !== null;
  if (!text && !hasElements) return null;
  return frag;
}

function placeCaretAtStart(el: HTMLElement): void {
  const doc = el.ownerDocument;
  const sel = doc.defaultView?.getSelection();
  if (!sel) return;
  const range = doc.createRange();
  if (el.firstChild && el.firstChild.nodeType === 3) {
    range.setStart(el.firstChild, 0);
  } else {
    range.setStart(el, 0);
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function convertParagraphToList(
  p: HTMLElement,
  range: Range,
  type: 'bullet' | 'ordered',
  start: number
): HTMLElement {
  const doc = p.ownerDocument;
  deleteBeforeCaret(p, range);
  const content = extractContent(p);
  const li = createListItem(doc, type, content);

  // Continue an adjacent list of the same kind instead of starting a separate one
  const prev = p.previousElementSibling as HTMLElement | null;
  const prevMatches =
    !!prev &&
    prev.tagName === (type === 'ordered' ? 'OL' : 'UL') &&
    !prev.classList.contains('task-list') &&
    (type === 'bullet' || prev.children.length + (parseInt(prev.getAttribute('start') || '1', 10) || 1) === start);

  if (prevMatches) {
    prev!.appendChild(li);
    p.remove();
  } else {
    const list = doc.createElement(type === 'ordered' ? 'ol' : 'ul');
    list.className = type === 'ordered' ? 'editor-block ordered-list' : 'editor-block bullet-list';
    list.setAttribute('data-block-type', type === 'ordered' ? 'ordered_list' : 'unordered_list');
    if (type === 'ordered' && start !== 1) {
      list.setAttribute('start', String(start));
    }
    list.appendChild(li);
    p.replaceWith(list);
  }

  placeCaretAtStart(li);
  return li;
}

function convertBulletItemToTask(li: HTMLElement, range: Range, checked: boolean): void {
  const doc = li.ownerDocument;
  deleteBeforeCaret(li, range);

  const sublists = Array.from(li.children).filter((c) => c.tagName === 'UL' || c.tagName === 'OL');
  sublists.forEach((s) => s.remove());
  const content = extractContent(li);

  const task = createListItem(doc, 'task', content);
  if (checked) {
    task.setAttribute('data-checked', 'true');
    const cb = task.querySelector<HTMLInputElement>('input.task-checkbox');
    if (cb) cb.checked = true;
  }
  li.className = task.className;
  li.setAttribute('data-checked', task.getAttribute('data-checked') || 'false');
  li.innerHTML = '';
  while (task.firstChild) li.appendChild(task.firstChild);
  sublists.forEach((s) => li.appendChild(s));

  const list = li.parentElement;
  if (list && list.tagName === 'UL' && Array.from(list.children).every((c) => c.classList.contains('task-item'))) {
    list.className = 'editor-block task-list';
    list.setAttribute('data-block-type', 'task_list');
  }

  const span = li.querySelector<HTMLElement>(':scope > .task-content');
  if (span) placeCaretAtStart(span);
}

export function handleListAutoFormat(e: InputEvent, canvas: HTMLElement, onMutated: () => void): boolean {
  if (e.inputType !== 'insertText' || (e.data !== ' ' && e.data !== '\u00A0')) return false;
  const doc = canvas.ownerDocument;
  const sel = doc.defaultView?.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  if (!canvas.contains(range.startContainer)) return false;

  const startEl =
    range.startContainer.nodeType === 1
      ? (range.startContainer as Element)
      : range.startContainer.parentElement;
  if (!startEl) return false;

  // Never inside code, tables or other widgets
  if (startEl.closest('pre, code, td, th, .editor-block-container')) return false;

  // Paragraph → bullet / numbered list
  const p = startEl.closest('p');
  if (isParagraphBlock(p, canvas)) {
    const before = textBeforeCaret(p, range);
    if (before === null) return false;
    const marker = before.replace(/\u200B/g, '');
    if (BULLET_MARKER.test(marker)) {
      e.preventDefault();
      convertParagraphToList(p, range, 'bullet', 1);
      onMutated();
      return true;
    }
    const ordered = marker.match(ORDERED_MARKER);
    if (ordered) {
      e.preventDefault();
      convertParagraphToList(p, range, 'ordered', parseInt(ordered[1], 10));
      onMutated();
      return true;
    }
    return false;
  }

  // Bullet item → task item
  const li = startEl.closest('li') as HTMLElement | null;
  if (
    li &&
    canvas.contains(li) &&
    !li.classList.contains('task-item') &&
    li.parentElement?.tagName === 'UL'
  ) {
    const before = textBeforeCaret(li, range);
    if (before === null) return false;
    const task = before.replace(/\u200B/g, '').match(TASK_MARKER);
    if (task) {
      e.preventDefault();
      convertBulletItemToTask(li, range, task[1].toLowerCase() === 'x');
      onMutated();
      return true;
    }
  }

  return false;
}
