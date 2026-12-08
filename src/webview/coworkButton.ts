/**
 * The floating "Cowork" button shown next to what the user points at (selected text in the
 * Markdown editor, a selected text or a clicked box in the HTML editor). Shared by every
 * editor webview so the button looks, moves and behaves the same everywhere; each editor only
 * says where its anchor is and what to send.
 *
 * Same label ("Cowork", never translated) and icon (`#tb-i-chat` from the toolbar sprite) as
 * the toolbar button. CSS: `.selection-cowork-btn` in `styles/toolbar.css`.
 */

export interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface FloatingCoworkButtonOptions {
  /** Element id; an existing element with this id (e.g. from static HTML) is reused. */
  id: string;
  title: string;
  onClick: () => void;
}

const BUTTON_HTML = '<span>Cowork</span><svg class="tb-icon" aria-hidden="true"><use href="#tb-i-chat"/></svg>';

/** Returns the floating button with this id, creating and wiring it on first use. */
export function ensureFloatingCoworkButton(opts: FloatingCoworkButtonOptions): HTMLButtonElement | null {
  if (typeof document === 'undefined') return null;
  let btn = document.getElementById(opts.id) as HTMLButtonElement | null;
  if (!btn) {
    btn = document.createElement('button');
    btn.id = opts.id;
    btn.className = 'selection-cowork-btn';
    btn.tabIndex = -1;
    btn.title = opts.title;
    btn.setAttribute('aria-label', 'Cowork');
    btn.innerHTML = BUTTON_HTML;
    document.body.appendChild(btn);
  }
  if (!btn.dataset.wired) {
    btn.dataset.wired = 'true';
    // Never take focus or the selection away from the content.
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    btn.addEventListener('mousedown', swallow);
    btn.addEventListener('pointerdown', swallow);
    btn.addEventListener('click', (e) => {
      swallow(e);
      opts.onClick();
    });
  }
  return btn;
}

export function hideFloatingCoworkButton(btn: HTMLElement | null): void {
  if (!btn) return;
  btn.classList.remove('is-visible');
  btn.style.display = 'none';
}

export function isFloatingCoworkButtonVisible(btn: HTMLElement | null): boolean {
  return !!btn && btn.classList.contains('is-visible');
}

/**
 * Shows the button just below the bottom-right corner of the anchor (viewport coordinates),
 * kept inside the window; above the anchor when there is no room below.
 */
export function positionFloatingCoworkButton(btn: HTMLElement, rect: AnchorRect | null): void {
  if (!rect || (rect.top === 0 && rect.bottom === 0 && rect.left === 0 && rect.right === 0)) {
    hideFloatingCoworkButton(btn);
    return;
  }

  btn.style.display = 'inline-flex';
  btn.style.visibility = 'hidden';
  const btnWidth = btn.offsetWidth || 84;
  const btnHeight = btn.offsetHeight || 26;
  btn.style.visibility = 'visible';

  const margin = 8;
  const windowWidth = typeof window !== 'undefined' ? window.innerWidth : 800;
  const windowHeight = typeof window !== 'undefined' ? window.innerHeight : 600;

  let left = rect.right + 4;
  if (left + btnWidth > windowWidth - margin) left = Math.max(margin, windowWidth - btnWidth - margin);
  if (left < margin) left = margin;

  let top = rect.bottom + 6;
  if (top + btnHeight > windowHeight - margin) top = Math.max(margin, rect.top - btnHeight - 6);

  btn.style.left = `${Math.round(left)}px`;
  btn.style.top = `${Math.round(top)}px`;
  btn.classList.add('is-visible');
}
