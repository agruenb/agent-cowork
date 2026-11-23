/**
 * Best-effort visual highlights for the Before / After diagram review.
 *
 * Before and After are rendered independently (each with its own clean layout); this module
 * only compares the source-mapped elements of both renders and rings what was clearly added
 * (only in After), removed (only in Before) or renamed (same id, different label).
 */

import { tWebview } from './i18n';

type DiffMark = 'added' | 'removed' | 'changed';

interface MappedElement {
  el: Element;
  kind: string;
  id: string;
  label: string;
  match: string[];
  /** Ids are only stable for flowchart nodes/subgraphs and explicit mindmap ids. */
  stableId: string | null;
}

function readElements(root: Element | null): MappedElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll('[data-mm-kind]')).map((el) => {
    const match = (el.getAttribute('data-mm-match') || '')
      .split(' ')
      .filter(Boolean)
      .map((m) => {
        try {
          return decodeURIComponent(m);
        } catch {
          return m;
        }
      });
    const idKey = match.find((m) => m.startsWith('id:') || m.startsWith('edgeid:')) || null;
    return {
      el,
      kind: el.getAttribute('data-mm-kind') || '',
      id: el.getAttribute('data-mm-id') || '',
      label: el.getAttribute('data-mm-label') || '',
      match,
      stableId: idKey,
    };
  });
}

function markElement(el: Element, mark: DiffMark): void {
  el.classList.add(`mm-diff-${mark}`);
  // Edge labels are separate groups sharing the edge key
  const key = el.getAttribute('data-mm-key');
  const svg = el.closest('svg');
  if (key && svg) {
    svg.querySelectorAll(`[data-mm-label-of][data-mm-key="${key.replace(/"/g, '\\"')}"]`).forEach((label) => {
      label.classList.add(`mm-diff-${mark}`);
    });
  }
}

/**
 * Compares two element lists and returns which elements of each side are unmatched or renamed.
 */
export function computeDiagramDiffMarks(
  before: MappedElement[],
  after: MappedElement[]
): { added: MappedElement[]; removed: MappedElement[]; changed: Array<[MappedElement, MappedElement]> } {
  const index = (list: MappedElement[]) => {
    const keys = new Map<string, MappedElement>();
    for (const item of list) {
      for (const m of item.match) keys.set(`${item.kind}|${m}`, item);
    }
    return keys;
  };
  const beforeKeys = index(before);
  const afterKeys = index(after);

  const added: MappedElement[] = [];
  const changed: Array<[MappedElement, MappedElement]> = [];
  for (const item of after) {
    const counterpart = item.match.map((m) => beforeKeys.get(`${item.kind}|${m}`)).find(Boolean);
    if (!counterpart) {
      added.push(item);
    } else if (
      item.kind !== 'edge' &&
      item.stableId &&
      counterpart.stableId === item.stableId &&
      counterpart.label.trim() !== item.label.trim()
    ) {
      changed.push([counterpart, item]);
    }
  }
  const removed = before.filter(
    (item) => !item.match.some((m) => afterKeys.has(`${item.kind}|${m}`))
  );
  return { added, removed, changed };
}

/**
 * Rings added / removed / renamed elements in both panes of a reviewed diagram and shows
 * a compact summary in the block header.
 */
export function annotateDiagramDiff(wrapper: HTMLElement): void {
  if (wrapper.hasAttribute('data-mm-diff-annotated')) return;
  wrapper.setAttribute('data-mm-diff-annotated', 'true');

  const beforeSvg = wrapper.querySelector('.mermaid-diff-before svg');
  const afterSvg = wrapper.querySelector('.mermaid-diff-after svg');
  const before = readElements(beforeSvg);
  const after = readElements(afterSvg);
  if (before.length === 0 && after.length === 0) return;

  const { added, removed, changed } = computeDiagramDiffMarks(before, after);
  for (const item of added) markElement(item.el, 'added');
  for (const item of removed) markElement(item.el, 'removed');
  for (const [b, a] of changed) {
    markElement(b.el, 'changed');
    markElement(a.el, 'changed');
  }

  const header = wrapper.querySelector('.code-block-header');
  if (!header || header.querySelector('.mermaid-diff-summary')) return;
  const parts: string[] = [];
  if (added.length) parts.push(`<span class="mm-sum-added">+${added.length}</span>`);
  if (changed.length) parts.push(`<span class="mm-sum-changed">~${changed.length}</span>`);
  if (removed.length) parts.push(`<span class="mm-sum-removed">−${removed.length}</span>`);
  if (parts.length === 0) return;

  const summary = wrapper.ownerDocument.createElement('span');
  summary.className = 'mermaid-diff-summary';
  summary.title = tWebview(
    '{0} hinzugefügt · {1} umbenannt · {2} entfernt',
    added.length,
    changed.length,
    removed.length
  );
  summary.innerHTML = parts.join('');
  const views = header.querySelector('.mermaid-diff-views');
  if (views && views.nextSibling) {
    header.insertBefore(summary, views.nextSibling);
  } else {
    header.appendChild(summary);
  }
}
