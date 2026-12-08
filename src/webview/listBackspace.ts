import { outdentListItem } from '../markdown/listOperations';
import { isAtStartOfBlock } from './keyboardGuards';

/**
 * Backspace at the very start of a bullet / numbered list item removes the bullet instead of
 * merging the text into the previous item (like Word, Google Docs, Notion):
 *  - a nested item moves one level out
 *  - a top-level item becomes a normal paragraph; the list is split around it
 * Task items are handled by `handleTaskCheckboxBackspace` (which removes the checkbox first).
 */
export function handleListItemBackspace(e: KeyboardEvent, canvas: HTMLElement, emitEdit: () => void): boolean {
  if (e.key !== 'Backspace' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return false;
  const doc = canvas.ownerDocument || document;
  const sel = doc.defaultView?.getSelection();
  if (!sel || !sel.isCollapsed || sel.rangeCount === 0 || !sel.anchorNode) return false;

  const anchorEl = sel.anchorNode.nodeType === 1 ? (sel.anchorNode as Element) : sel.anchorNode.parentElement;
  const li = anchorEl?.closest('li') as HTMLElement | null;
  if (!li || !canvas.contains(li)) return false;
  if (li.classList.contains('task-item') || li.querySelector(':scope > input[type="checkbox"]')) return false;
  const list = li.parentElement as HTMLElement | null;
  if (!list || (list.tagName !== 'UL' && list.tagName !== 'OL')) return false;
  if (!isAtStartOfBlock(sel, li)) return false;
  // Something visible (an image, ...) before the caret: leave it to the browser
  try {
    const pre = doc.createRange();
    pre.setStart(li, 0);
    pre.setEnd(sel.anchorNode, sel.anchorOffset);
    if (pre.cloneContents().querySelector('img, input, code')) return false;
  } catch {
    return false;
  }

  const caretTo = (node: Node, offset: number) => {
    const range = doc.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  };

  // Nested item: outdent one level
  if (list.closest('li')) {
    e.preventDefault();
    const anchor = { node: sel.anchorNode, offset: sel.anchorOffset };
    outdentListItem(li);
    caretTo(anchor.node, anchor.offset);
    emitEdit();
    return true;
  }

  // Only lists that are top-level blocks of the canvas (not inside quotes or other widgets)
  if (list.parentElement !== canvas) return false;
  e.preventDefault();

  const items = Array.from(list.children).filter((c) => c.tagName === 'LI') as HTMLElement[];
  const index = items.indexOf(li);
  const sublists = Array.from(li.children).filter((c) => c.tagName === 'UL' || c.tagName === 'OL') as HTMLElement[];
  sublists.forEach((s) => s.remove());

  const p = doc.createElement('p');
  p.className = 'editor-block';
  p.setAttribute('data-block-type', 'paragraph');
  while (li.firstChild) p.appendChild(li.firstChild);
  // Drop a leading zero-width / whitespace-only text node left by the bullet
  while (p.firstChild && p.firstChild.nodeType === 3 && !(p.firstChild.nodeValue || '').replace(/[\s​]+/g, '')) {
    p.removeChild(p.firstChild);
  }
  if (!(p.textContent || '').replace(/[\s​]+/g, '') && !p.querySelector('img, br')) {
    p.innerHTML = '<br>';
  }

  // Items after this one (and its own sub-items, moved up one level) continue in a new list
  const following: HTMLElement[] = [];
  sublists.forEach((s) => following.push(...(Array.from(s.children) as HTMLElement[])));
  following.push(...items.slice(index + 1));

  li.remove();
  list.after(p);
  if (following.length > 0) {
    const tail = list.cloneNode(false) as HTMLElement;
    if (list.tagName === 'OL') {
      const start = parseInt(list.getAttribute('start') || '1', 10) || 1;
      const next = start + index;
      if (next !== 1) tail.setAttribute('start', String(next));
      else tail.removeAttribute('start');
    }
    following.forEach((item) => tail.appendChild(item));
    p.after(tail);
  }
  if (!list.querySelector(':scope > li')) list.remove();

  const first = p.firstChild;
  if (first && first.nodeType === 3) caretTo(first, 0);
  else caretTo(p, 0);
  emitEdit();
  return true;
}
