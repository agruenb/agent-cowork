/**
 * Mermaid diagram controls for code blocks in the markdown editor.
 * Provides toggle between rendered diagram and editable code block,
 * and maintains diagram updates when code is modified.
 */

import { renderMermaidPreviewHtml } from '../mermaid';
import { getWebviewLanguage, tWebview } from './i18n';
import { annotateDiagramDiff } from './diagramDiff';

/**
 * Lets the diagram interaction layer claim a pointer event before pan / zoom-reset handle it
 * (e.g. clicking a node to select it, dragging a card, double-clicking to rename).
 */
type DiagramPointerGuard = (e: MouseEvent, preview: HTMLElement) => boolean;
let diagramPointerGuard: DiagramPointerGuard | null = null;

export function setDiagramPointerGuard(guard: DiagramPointerGuard | null): void {
  diagramPointerGuard = guard;
}

/** Notified after a mermaid block preview is (re-)rendered or (re-)initialized. */
let diagramRenderHook: ((wrapper: HTMLElement) => void) | null = null;

export function setDiagramRenderHook(hook: ((wrapper: HTMLElement) => void) | null): void {
  diagramRenderHook = hook;
}

/** Same speech-bubble glyph as the toolbar "Cowork" button (`#tb-i-chat`), inlined so it works anywhere. */
export const COWORK_ICON_SVG = `<svg class="mermaid-ask-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.75a1.25 1.25 0 0 1 1.25-1.25h8.5a1.25 1.25 0 0 1 1.25 1.25v5.5A1.25 1.25 0 0 1 12.25 10.5H7.25L4.25 13v-2.5h-.5A1.25 1.25 0 0 1 2.5 9.25z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>`;

/** Every agent button reads "Cowork" (never translated), matching the toolbar and selection buttons. */
export const COWORK_BUTTON_LABEL = 'Cowork';

const MAXIMIZE_ICON_SVG = `<svg class="mermaid-maximize-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/></svg>`;

const RESTORE_ICON_SVG = `<svg class="mermaid-maximize-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 7H9V3M3 9h4v4M9 7l4.5-4.5M7 9l-4.5 4.5"/></svg>`;

/** Localized labels of the Before / After review view switcher. */
export function getDiagramDiffViewLabel(view: string): string {
  switch (view) {
    case 'after':
      return tWebview('Nachher');
    case 'before':
      return tWebview('Vorher');
    case 'split':
      return tWebview('Nebeneinander');
    case 'code-diff':
      return tWebview('Code-Änderungen');
    default:
      return view;
  }
}

export const CODE_VIEW_ICON_SVG = `<svg class="code-toggle-icon" width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
  <path fill-rule="evenodd" d="M4.72 3.22a.75.75 0 0 1 1.06 1.06L2.06 8l3.72 3.72a.75.75 0 1 1-1.06 1.06L.47 8.53a.75.75 0 0 1 0-1.06l4.25-4.25zM11.28 3.22a.75.75 0 0 0-1.06 1.06L13.94 8l-3.72 3.72a.75.75 0 1 0 1.06 1.06l4.25-4.25a.75.75 0 0 0 0-1.06l-4.25-4.25z"/>
</svg>`;

export const DIAGRAM_VIEW_ICON_SVG = `<svg class="diagram-toggle-icon" width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
  <path d="M0 1.75C0 .784.784 0 1.75 0h3.5C6.216 0 7 .784 7 1.75v3.5A1.75 1.75 0 0 1 5.25 7H4v4a1 1 0 0 0 1 1h4v-1.25C9 9.784 9.784 9 10.75 9h3.5c.966 0 1.75.784 1.75 1.75v3.5A1.75 1.75 0 0 1 14.25 16h-3.5A1.75 1.75 0 0 1 9 14.25v-.75H5A2.5 2.5 0 0 1 2.5 11V7h-.75A1.75 1.75 0 0 1 0 5.25Zm1.75-.25a.25.25 0 0 0-.25.25v3.5c0 .138.112.25.25.25h3.5a.25.25 0 0 0 .25-.25v-3.5a.25.25 0 0 0-.25-.25Zm9 9a.25.25 0 0 0-.25.25v3.5c0 .138.112.25.25.25h3.5a.25.25 0 0 0 .25-.25v-3.5a.25.25 0 0 0-.25-.25Z"/>
</svg>`;

/**
 * Returns HTML string for the code block diagram/code view toggle button.
 */
export function getCodeBlockToggleViewBtnHtml(isShowingCode = false): string {
  const title = isShowingCode ? tWebview('Diagramm anzeigen') : tWebview('Code anzeigen');
  const icon = isShowingCode ? DIAGRAM_VIEW_ICON_SVG : CODE_VIEW_ICON_SVG;
  const activeClass = isShowingCode ? ' is-showing-code' : '';
  const dataView = isShowingCode ? 'code' : 'diagram';

  return `<button type="button" class="code-toggle-view-btn${activeClass}" data-view="${dataView}" title="${title}" aria-label="${title}" tabindex="-1">${icon}</button>`;
}

/**
 * Applies transform style and updates stored scale/pan attributes.
 */
export function applyDiagramTransform(
  preview: HTMLElement,
  panX: number,
  panY: number,
  scale: number
): void {
  const viewport = preview.querySelector<HTMLElement>('.mermaid-viewport');
  if (!viewport) return;

  setPreviewTransform(preview, viewport, panX, panY, scale);

  // Before / After review panes share one camera so flipping or comparing side by side
  // always shows the same region of both diagrams.
  if (preview.classList.contains('mermaid-diff-after') || preview.classList.contains('mermaid-diff-before')) {
    const wrapper = preview.closest('.code-block-wrapper');
    wrapper?.querySelectorAll<HTMLElement>('.mermaid-diff-after, .mermaid-diff-before').forEach((other) => {
      if (other === preview) return;
      const otherViewport = other.querySelector<HTMLElement>('.mermaid-viewport');
      if (otherViewport) setPreviewTransform(other, otherViewport, panX, panY, scale);
    });
  }
}

function setPreviewTransform(
  preview: HTMLElement,
  viewport: HTMLElement,
  panX: number,
  panY: number,
  scale: number
): void {
  viewport.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
  preview.setAttribute('data-pan-x', panX.toString());
  preview.setAttribute('data-pan-y', panY.toString());
  preview.setAttribute('data-scale', scale.toString());

  const resetVal = preview.querySelector<HTMLElement>('.mermaid-zoom-reset .mermaid-zoom-val');
  if (resetVal) {
    resetVal.textContent = `${Math.round(scale * 100)}%`;
  }
}

/**
 * Resets diagram zoom and pan to 100% and (0,0).
 */
export function resetDiagramZoom(preview: HTMLElement): void {
  applyDiagramTransform(preview, 0, 0, 1);
}

/**
 * Zooms diagram by a factor, optionally centering on a point (e.g. mouse cursor position).
 */
export function zoomDiagramAt(
  preview: HTMLElement,
  factor: number,
  clientX?: number,
  clientY?: number
): void {
  const currentScale = parseFloat(preview.getAttribute('data-scale') || '1') || 1;
  let currentPanX = parseFloat(preview.getAttribute('data-pan-x') || '0') || 0;
  let currentPanY = parseFloat(preview.getAttribute('data-pan-y') || '0') || 0;

  let newScale = currentScale * factor;
  newScale = Math.min(5.0, Math.max(0.2, newScale));
  newScale = Math.round(newScale * 1000) / 1000;

  if (newScale === currentScale) return;

  if (clientX !== undefined && clientY !== undefined) {
    const rect = preview.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const dx = clientX - centerX - currentPanX;
      const dy = clientY - centerY - currentPanY;

      const scaleChange = newScale / currentScale;
      currentPanX = Math.round(currentPanX - dx * (scaleChange - 1));
      currentPanY = Math.round(currentPanY - dy * (scaleChange - 1));
    }
  }

  applyDiagramTransform(preview, currentPanX, currentPanY, newScale);
}

/**
 * Attaches panning, mouse wheel zoom, and toolbar interactions to a preview element.
 */
export function initPreviewPan(preview: HTMLElement): void {
  if (preview.hasAttribute('data-pan-wired')) return;
  preview.setAttribute('data-pan-wired', 'true');

  if (!preview.hasAttribute('data-scale')) preview.setAttribute('data-scale', '1');
  if (!preview.hasAttribute('data-pan-x')) preview.setAttribute('data-pan-x', '0');
  if (!preview.hasAttribute('data-pan-y')) preview.setAttribute('data-pan-y', '0');

  const win = preview.ownerDocument.defaultView || (typeof window !== 'undefined' ? window : null);

  // Mousedown for click-and-drag panning
  preview.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.mermaid-zoom-toolbar')) return;
    if (preview.querySelector('.mermaid-error-card')) return;
    if (diagramPointerGuard && diagramPointerGuard(e, preview)) return;

    e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    const initialPanX = parseFloat(preview.getAttribute('data-pan-x') || '0') || 0;
    const initialPanY = parseFloat(preview.getAttribute('data-pan-y') || '0') || 0;
    const scale = parseFloat(preview.getAttribute('data-scale') || '1') || 1;

    preview.classList.add('is-panning');

    const onMouseMove = (moveEvt: MouseEvent) => {
      const dx = moveEvt.clientX - startX;
      const dy = moveEvt.clientY - startY;
      applyDiagramTransform(preview, initialPanX + dx, initialPanY + dy, scale);
    };

    const onMouseUp = () => {
      preview.classList.remove('is-panning');
      if (win) {
        win.removeEventListener('mousemove', onMouseMove);
        win.removeEventListener('mouseup', onMouseUp);
      }
    };

    if (win) {
      win.addEventListener('mousemove', onMouseMove);
      win.addEventListener('mouseup', onMouseUp);
    }
  });

  // Wheel zoom (mouse wheel or pinch-to-zoom)
  preview.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      if (preview.querySelector('.mermaid-error-card')) return;

      e.preventDefault();
      e.stopPropagation();

      // Normalize delta based on deltaMode:
      // 0: DOM_DELTA_PIXEL, 1: DOM_DELTA_LINE (~20px), 2: DOM_DELTA_PAGE (~200px)
      const delta = e.deltaY * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 200 : 1);

      // Dampen zoom sensitivity for both pinch-to-zoom (ctrlKey) and wheel scrolling
      const zoomIntensity = e.ctrlKey ? 0.002 : 0.001;
      let factor = Math.exp(-delta * zoomIntensity);

      // Clamp factor per single event to prevent sudden large jumps
      factor = Math.min(1.15, Math.max(0.85, factor));

      zoomDiagramAt(preview, factor, e.clientX, e.clientY);
    },
    { passive: false }
  );

  // Double click resets zoom and pan to 100%
  preview.addEventListener('dblclick', (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('.mermaid-zoom-toolbar')) return;
    if (preview.querySelector('.mermaid-error-card')) return;
    if (diagramPointerGuard && diagramPointerGuard(e, preview)) return;

    e.preventDefault();
    resetDiagramZoom(preview);
  });

  // Toolbar button click handler
  preview.addEventListener('click', (e: MouseEvent) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.mermaid-zoom-btn');
    if (!btn) return;

    e.preventDefault();
    e.stopPropagation();

    const action = btn.getAttribute('data-action');
    if (action === 'zoom-in') {
      zoomDiagramAt(preview, 1.15);
    } else if (action === 'zoom-out') {
      zoomDiagramAt(preview, 0.87);
    } else if (action === 'reset') {
      resetDiagramZoom(preview);
    }
  });
}

/**
 * Renders or updates the Mermaid diagram inside a code block wrapper.
 */
export function renderMermaidInWrapper(
  wrapper: HTMLElement,
  options: { preserveTransform?: boolean } = {}
): void {
  let preview = wrapper.querySelector<HTMLElement>('.mermaid-preview');
  if (!preview) {
    preview = wrapper.ownerDocument.createElement('div');
    preview.className = 'mermaid-preview';
    preview.setAttribute('contenteditable', 'false');

    const pre = wrapper.querySelector('pre');
    if (pre) {
      wrapper.insertBefore(preview, pre);
    } else {
      wrapper.appendChild(preview);
    }
  }

  const codeEl =
    wrapper.querySelector<HTMLElement>('code.editor-code') ||
    wrapper.querySelector<HTMLElement>('pre code');
  const codeText = codeEl ? (codeEl.textContent || '') : '';
  const lang = getWebviewLanguage();

  const panX = parseFloat(preview.getAttribute('data-pan-x') || '0') || 0;
  const panY = parseFloat(preview.getAttribute('data-pan-y') || '0') || 0;
  const scale = parseFloat(preview.getAttribute('data-scale') || '1') || 1;

  preview.innerHTML = renderMermaidPreviewHtml(codeText, lang);
  if (options.preserveTransform) {
    applyDiagramTransform(preview, panX, panY, scale);
  } else {
    preview.setAttribute('data-pan-x', '0');
    preview.setAttribute('data-pan-y', '0');
    preview.setAttribute('data-scale', '1');
  }
  initPreviewPan(preview);
  diagramRenderHook?.(wrapper);
}

/**
 * Ensures a mermaid block header has the "Cowork" button (whole-diagram reference).
 */
function ensureAskAgentButton(wrapper: HTMLElement, header: HTMLElement | null): void {
  if (!header || header.querySelector('.mermaid-ask-btn')) return;
  const btn = wrapper.ownerDocument.createElement('button');
  btn.type = 'button';
  btn.className = 'mermaid-ask-btn';
  btn.tabIndex = -1;
  const title = tWebview('Mit KI-Agent an diesem Diagramm zusammenarbeiten');
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.innerHTML = `<span class="mermaid-ask-label">${COWORK_BUTTON_LABEL}</span>${COWORK_ICON_SVG}`;
  const anchor = header.querySelector('.code-toggle-view-btn') || header.querySelector('.code-copy-btn');
  if (anchor) {
    header.insertBefore(btn, anchor);
  } else {
    header.appendChild(btn);
  }
}

function setMaximizeButtonState(btn: HTMLElement, maximized: boolean): void {
  const title = maximized ? tWebview('Maximierte Ansicht verlassen (Esc)') : tWebview('Diagramm maximieren');
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.setAttribute('aria-pressed', maximized ? 'true' : 'false');
  btn.innerHTML = maximized ? RESTORE_ICON_SVG : MAXIMIZE_ICON_SVG;
}

/**
 * Ensures a mermaid block header has the maximize button, placed before the code toggle
 * (or, in review blocks, at the end next to the view switcher).
 */
function ensureMaximizeButton(wrapper: HTMLElement, header: HTMLElement | null): void {
  if (!header || header.querySelector('.mermaid-maximize-btn')) return;
  const btn = wrapper.ownerDocument.createElement('button');
  btn.type = 'button';
  btn.className = 'mermaid-maximize-btn';
  btn.tabIndex = -1;
  setMaximizeButtonState(btn, wrapper.classList.contains('is-mm-maximized'));
  const anchor = header.querySelector('.code-toggle-view-btn') || header.querySelector('.code-copy-btn');
  if (anchor) {
    header.insertBefore(btn, anchor);
  } else {
    header.appendChild(btn);
  }
}

/** The previews whose camera is fitted when a block is maximized (both review panes share one). */
function visiblePreviews(wrapper: HTMLElement): HTMLElement[] {
  return Array.from(wrapper.querySelectorAll<HTMLElement>(':scope > .mermaid-preview, :scope > .mermaid-diff-panes > .mermaid-preview')).filter(
    (p) => p.style.display !== 'none' && p.getBoundingClientRect().width > 0
  );
}

/**
 * Scales and centers a diagram so it fills its preview. Small diagrams are enlarged (up to
 * 250%), large ones keep 100% because the SVG already shrinks to the available width.
 */
export function fitDiagramToPreview(preview: HTMLElement): void {
  const svg = preview.querySelector<SVGSVGElement>('.mermaid-viewport svg');
  const viewBox = svg?.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
  if (!svg || !viewBox || viewBox.length !== 4 || !(viewBox[2] > 0) || !(viewBox[3] > 0)) return;
  const win = preview.ownerDocument.defaultView;
  const cs = win ? win.getComputedStyle(preview) : null;
  const padX = cs ? parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) : 0;
  const padY = cs ? parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) : 0;
  const rect = preview.getBoundingClientRect();
  const availW = rect.width - padX;
  const availH = rect.height - padY;
  if (availW <= 0 || availH <= 0) return;

  // Size at 100%: the SVG is width:100% capped at its natural width, height follows the viewBox
  const baseW = Math.min(viewBox[2], availW);
  const baseH = (baseW * viewBox[3]) / viewBox[2];
  const raw = Math.min(availW / baseW, availH / baseH);
  // Leave some breathing room when enlarging; never shrink a diagram that already fits
  const fit = raw > 1 ? Math.max(1, raw * 0.92) : raw;
  const scale = Math.round(Math.min(2.5, Math.max(0.2, fit)) * 1000) / 1000;
  applyDiagramTransform(preview, 0, 0, scale);
}

let maximizeBackdrop: HTMLElement | null = null;
const wiredCanvases = new WeakSet<HTMLElement>();
const maximizeKeyDocs = new WeakSet<Document>();

/** The maximized mermaid block, if any. */
export function getMaximizedDiagram(doc: Document = document): HTMLElement | null {
  return doc.querySelector<HTMLElement>('.code-block-wrapper.is-mm-maximized');
}

/**
 * Maximizes a mermaid block over the whole editor (or restores it). Maximizing fits the
 * diagram to the larger area; restoring brings back the camera the block had before.
 */
export function setDiagramMaximized(wrapper: HTMLElement, maximized: boolean): void {
  const doc = wrapper.ownerDocument;
  if (wrapper.classList.contains('is-mm-maximized') === maximized) return;

  if (maximized) {
    const current = getMaximizedDiagram(doc);
    if (current && current !== wrapper) setDiagramMaximized(current, false);

    const previews = visiblePreviews(wrapper);
    const camera = previews[0];
    if (camera) {
      wrapper.setAttribute(
        'data-mm-restore-camera',
        [camera.getAttribute('data-pan-x') || '0', camera.getAttribute('data-pan-y') || '0', camera.getAttribute('data-scale') || '1'].join(',')
      );
    }
    // Hold the block's place so the document does not jump while it floats above it
    const container = wrapper.parentElement;
    if (container && !container.style.minHeight) {
      container.style.minHeight = `${wrapper.getBoundingClientRect().height}px`;
      container.setAttribute('data-mm-placeholder', 'true');
    }
    wrapper.classList.add('is-mm-maximized');
    doc.body.classList.add('has-mm-maximized');

    if (!maximizeBackdrop || !maximizeBackdrop.isConnected) {
      maximizeBackdrop = doc.createElement('div');
      maximizeBackdrop.className = 'mm-maximize-backdrop';
      maximizeBackdrop.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const open = getMaximizedDiagram(doc);
        if (open) setDiagramMaximized(open, false);
      });
      doc.body.appendChild(maximizeBackdrop);
    }

    // Fit after the class change has been laid out
    visiblePreviews(wrapper).slice(0, 1).forEach((p) => fitDiagramToPreview(p));
  } else {
    wrapper.classList.remove('is-mm-maximized');
    doc.body.classList.remove('has-mm-maximized');
    const container = wrapper.parentElement;
    if (container?.hasAttribute('data-mm-placeholder')) {
      container.style.minHeight = '';
      container.removeAttribute('data-mm-placeholder');
    }
    maximizeBackdrop?.remove();
    maximizeBackdrop = null;

    const saved = (wrapper.getAttribute('data-mm-restore-camera') || '').split(',').map(Number);
    wrapper.removeAttribute('data-mm-restore-camera');
    const camera = visiblePreviews(wrapper)[0];
    if (camera && saved.length === 3 && saved.every(Number.isFinite)) {
      applyDiagramTransform(camera, saved[0], saved[1], saved[2]);
    }
    wrapper.scrollIntoView?.({ block: 'nearest' });
  }

  const btn = wrapper.querySelector<HTMLElement>('.code-block-header .mermaid-maximize-btn');
  if (btn) setMaximizeButtonState(btn, maximized);
}

/**
 * Measures the floating header of a rendered diagram and stores how far the diagram must
 * slide (`--mm-chrome-h`) and shrink (`--mm-chrome-scale`) to sit fully below it while it
 * is shown (see the quiet-card rules in mermaid.css).
 */
export function fitDiagramChrome(wrapper: HTMLElement): void {
  const header = wrapper.querySelector<HTMLElement>(':scope > .code-block-header');
  const preview = wrapper.querySelector<HTMLElement>(':scope > .mermaid-preview');
  if (!header || !preview || preview.style.display === 'none') return;
  const headerH = header.offsetHeight;
  const chromeH = headerH;
  const svg = preview.querySelector<SVGSVGElement>('.mermaid-viewport > svg');
  const previewH = preview.clientHeight;
  const svgH = svg ? svg.clientHeight || svg.getBoundingClientRect().height : 0;
  // Leave 8px above and below the diagram in the space under the bars
  const scale = svgH > 0 && previewH > 0 ? Math.max(0.3, Math.min(1, (previewH - chromeH - 16) / svgH)) : 1;
  wrapper.style.setProperty('--mm-chrome-h', `${chromeH}px`);
  wrapper.style.setProperty('--mm-chrome-scale', scale.toFixed(3));
}

const chromeObserved = new WeakSet<HTMLElement>();
let chromeObserver: ResizeObserver | null = null;

function observeDiagramChrome(wrapper: HTMLElement): void {
  fitDiagramChrome(wrapper);
  // Keyed by preview: a re-render replaces the preview element and needs a new observer
  const preview = wrapper.querySelector<HTMLElement>(':scope > .mermaid-preview');
  if (!preview || chromeObserved.has(preview)) return;
  const win = wrapper.ownerDocument.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null;
  if (!win?.ResizeObserver) return;
  if (!chromeObserver) {
    chromeObserver = new win.ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = (entry.target as HTMLElement).closest<HTMLElement>('.code-block-wrapper');
        if (w) fitDiagramChrome(w);
      }
    });
  }
  chromeObserved.add(preview);
  chromeObserver.observe(preview);
}

/**
 * Ensures all Mermaid code blocks have the toggle button and preview rendered.
 */
export function updateMermaidBlocks(root: HTMLElement): void {
  const wrappers = root.querySelectorAll<HTMLElement>('.code-block-wrapper');

  wrappers.forEach((wrapper) => {
    const langInput = wrapper.querySelector<HTMLInputElement>('input.code-lang-input');
    const lang = (langInput ? langInput.value : wrapper.getAttribute('data-language') || '').trim().toLowerCase();
    const isMermaid = lang === 'mermaid';
    const header = wrapper.querySelector<HTMLElement>('.code-block-header');

    if (isMermaid) {
      wrapper.classList.add('is-mermaid-block');

      // If this is an AI Diff block with segmented control
      if (wrapper.querySelector('.mermaid-diff-views')) {
        const previewAfter = wrapper.querySelector<HTMLElement>('.mermaid-diff-after');
        const previewBefore = wrapper.querySelector<HTMLElement>('.mermaid-diff-before');
        if (previewAfter) initPreviewPan(previewAfter);
        if (previewBefore) initPreviewPan(previewBefore);
        annotateDiagramDiff(wrapper);
        ensureMaximizeButton(wrapper, header);
        return;
      }

      ensureAskAgentButton(wrapper, header);
      ensureMaximizeButton(wrapper, header);

      // Ensure toggle button exists in header
      if (header) {
        const toggleBtn = header.querySelector<HTMLElement>('.code-toggle-view-btn');
        if (!toggleBtn) {
          const copyBtn = header.querySelector('.code-copy-btn');
          const isShowingCode = wrapper.getAttribute('data-view') === 'code';
          const btn = wrapper.ownerDocument.createElement('button');
          btn.type = 'button';
          btn.className = `code-toggle-view-btn${isShowingCode ? ' is-showing-code' : ''}`;
          btn.setAttribute('data-view', isShowingCode ? 'code' : 'diagram');
          const title = isShowingCode ? tWebview('Diagramm anzeigen') : tWebview('Code anzeigen');
          btn.title = title;
          btn.setAttribute('aria-label', title);
          btn.tabIndex = -1;
          btn.innerHTML = isShowingCode ? DIAGRAM_VIEW_ICON_SVG : CODE_VIEW_ICON_SVG;

          if (copyBtn) {
            header.insertBefore(btn, copyBtn);
          } else {
            header.appendChild(btn);
          }
        }
      }

      // Check current view: Default to 'diagram'
      const currentView = wrapper.getAttribute('data-view') || 'diagram';
      wrapper.setAttribute('data-view', currentView);

      const pre = wrapper.querySelector<HTMLElement>('pre');
      let preview = wrapper.querySelector<HTMLElement>('.mermaid-preview');

      if (!preview) {
        renderMermaidInWrapper(wrapper);
        preview = wrapper.querySelector<HTMLElement>('.mermaid-preview');
      }

      // Once per rendered preview (a re-render replaces the element): restores the selection
      const renderedPreview = wrapper.querySelector<HTMLElement>(':scope > .mermaid-preview');
      if (renderedPreview && !renderedPreview.hasAttribute('data-mm-hooked')) {
        renderedPreview.setAttribute('data-mm-hooked', 'true');
        diagramRenderHook?.(wrapper);
      }

      if (currentView === 'diagram') {
        if (pre) pre.style.display = 'none';
        if (preview) {
          preview.style.display = 'flex';
          initPreviewPan(preview);
          observeDiagramChrome(wrapper);
        }
      } else {
        if (pre) pre.style.display = 'block';
        if (preview) preview.style.display = 'none';
      }
    } else {
      // Non-mermaid block: Hide/remove mermaid-specific elements
      wrapper.classList.remove('is-mermaid-block');
      wrapper.removeAttribute('data-view');

      const toggleBtn = header?.querySelector('.code-toggle-view-btn');
      if (toggleBtn) toggleBtn.remove();
      header?.querySelector('.mermaid-ask-btn')?.remove();
      header?.querySelector('.mermaid-maximize-btn')?.remove();
      if (wrapper.classList.contains('is-mm-maximized')) setDiagramMaximized(wrapper, false);

      const preview = wrapper.querySelector('.mermaid-preview');
      if (preview) preview.remove();

      const pre = wrapper.querySelector<HTMLElement>('pre');
      if (pre) pre.style.display = 'block';
    }
  });
}

/**
 * Switches an AI-review diagram between After, Before, side-by-side and code diff.
 */
export function showDiagramDiffView(wrapper: HTMLElement, view: string): void {
  const previewAfter = wrapper.querySelector<HTMLElement>('.mermaid-diff-after');
  const previewBefore = wrapper.querySelector<HTMLElement>('.mermaid-diff-before');
  const panes = wrapper.querySelector<HTMLElement>('.mermaid-diff-panes');
  const codeDiff = wrapper.querySelector<HTMLElement>('.mermaid-diff-code');
  const split = view === 'split';

  wrapper.setAttribute('data-diff-view', view);
  wrapper.classList.toggle('is-mm-split', split);
  wrapper.querySelectorAll<HTMLElement>('.btn-mermaid-view').forEach((b) => {
    b.classList.toggle('is-active', b.getAttribute('data-view') === view);
  });

  if (panes) panes.style.display = view === 'code-diff' ? 'none' : 'flex';
  if (previewAfter) previewAfter.style.display = view === 'after' || split ? 'flex' : 'none';
  if (previewBefore) previewBefore.style.display = view === 'before' || split ? 'flex' : 'none';
  if (codeDiff) codeDiff.style.display = view === 'code-diff' ? 'block' : 'none';

  if (previewAfter && previewAfter.style.display !== 'none') initPreviewPan(previewAfter);
  if (previewBefore && previewBefore.style.display !== 'none') initPreviewPan(previewBefore);
}

/**
 * Wires click and input listeners for Mermaid code block controls.
 */
export function wireMermaidControls(canvas: HTMLElement): void {
  updateMermaidBlocks(canvas);
  if (wiredCanvases.has(canvas)) return;
  wiredCanvases.add(canvas);

  // Prevent blur/selection disruption on mousedown
  canvas.addEventListener('mousedown', (e: MouseEvent) => {
    const btn = (e.target as HTMLElement).closest('.code-toggle-view-btn, .mermaid-zoom-btn, .btn-mermaid-view, .mermaid-ask-btn, .mermaid-maximize-btn, .mm-chip-btn, .mm-menu-item');
    if (btn && canvas.contains(btn)) {
      e.preventDefault();
      e.stopPropagation();
    }
  });

  // Maximize / restore a diagram
  canvas.addEventListener('click', (e: MouseEvent) => {
    const maxBtn = (e.target as HTMLElement).closest<HTMLElement>('.mermaid-maximize-btn');
    if (!maxBtn || !canvas.contains(maxBtn)) return;
    e.preventDefault();
    e.stopPropagation();
    const wrapper = maxBtn.closest<HTMLElement>('.code-block-wrapper');
    if (wrapper) setDiagramMaximized(wrapper, !wrapper.classList.contains('is-mm-maximized'));
  });

  // Escape leaves the maximized view (after inline editors, menus and selections had their turn)
  if (!maximizeKeyDocs.has(canvas.ownerDocument)) {
    maximizeKeyDocs.add(canvas.ownerDocument);
    canvas.ownerDocument.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const open = getMaximizedDiagram(canvas.ownerDocument);
      if (!open) return;
      e.preventDefault();
      e.stopPropagation();
      setDiagramMaximized(open, false);
    });
  }

  // Mermaid diff segmented view buttons handler
  canvas.addEventListener('click', (e: MouseEvent) => {
    const diffBtn = (e.target as HTMLElement).closest<HTMLElement>('.btn-mermaid-view');
    if (diffBtn && canvas.contains(diffBtn)) {
      e.preventDefault();
      e.stopPropagation();

      const wrapper = diffBtn.closest<HTMLElement>('.code-block-wrapper');
      if (!wrapper) return;

      const group = diffBtn.closest('.mermaid-diff-views');
      if (group) {
        group.querySelectorAll('.btn-mermaid-view').forEach((b) => b.classList.remove('is-active'));
      }
      diffBtn.classList.add('is-active');

      const view = diffBtn.getAttribute('data-view') || 'after';
      showDiagramDiffView(wrapper, view);
      return;
    }

    const btn = (e.target as HTMLElement).closest<HTMLElement>('.code-toggle-view-btn');
    if (!btn || !canvas.contains(btn)) return;

    e.preventDefault();
    e.stopPropagation();

    const wrapper = btn.closest<HTMLElement>('.code-block-wrapper');
    if (!wrapper) return;

    const currentView = wrapper.getAttribute('data-view') || 'diagram';
    const nextView = currentView === 'diagram' ? 'code' : 'diagram';
    wrapper.setAttribute('data-view', nextView);

    const pre = wrapper.querySelector<HTMLElement>('pre');
    let preview = wrapper.querySelector<HTMLElement>('.mermaid-preview');

    if (nextView === 'code') {
      // Switch to Code View
      if (pre) pre.style.display = 'block';
      if (preview) preview.style.display = 'none';

      btn.classList.add('is-showing-code');
      btn.setAttribute('data-view', 'code');
      const title = tWebview('Diagramm anzeigen');
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.innerHTML = DIAGRAM_VIEW_ICON_SVG;

      // Focus the code editor
      const codeEl = wrapper.querySelector<HTMLElement>('code.editor-code');
      if (codeEl) {
        codeEl.focus();
      }
    } else {
      // Switch to Diagram View (re-render from current code text)
      renderMermaidInWrapper(wrapper);
      preview = wrapper.querySelector<HTMLElement>('.mermaid-preview');

      if (pre) pre.style.display = 'none';
      if (preview) preview.style.display = 'flex';

      btn.classList.remove('is-showing-code');
      btn.setAttribute('data-view', 'diagram');
      const title = tWebview('Code anzeigen');
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.innerHTML = CODE_VIEW_ICON_SVG;
    }
  });

  // Listen for code language changes to dynamically activate/deactivate Mermaid
  canvas.addEventListener('input', (e: Event) => {
    const target = e.target as HTMLElement | null;
    const langInput = target?.closest<HTMLInputElement>('input.code-lang-input');
    if (langInput && canvas.contains(langInput)) {
      const wrapper = langInput.closest<HTMLElement>('.code-block-wrapper');
      if (wrapper) {
        const val = langInput.value.trim().toLowerCase();
        if (val === 'mermaid' && !wrapper.classList.contains('is-mermaid-block')) {
          updateMermaidBlocks(canvas);
        } else if (val !== 'mermaid' && wrapper.classList.contains('is-mermaid-block')) {
          updateMermaidBlocks(canvas);
        }
      }
    }
  });
}

/**
 * Updates toggle button titles and ARIA labels after language switch.
 */
export function updateMermaidLanguage(root: Document | HTMLElement = document): void {
  const buttons = root.querySelectorAll<HTMLElement>('.code-toggle-view-btn');
  buttons.forEach((btn) => {
    const isShowingCode = btn.getAttribute('data-view') === 'code';
    const title = isShowingCode ? tWebview('Diagramm anzeigen') : tWebview('Code anzeigen');
    btn.title = title;
    btn.setAttribute('aria-label', title);
  });

  const zoomInBtns = root.querySelectorAll<HTMLElement>('.mermaid-zoom-in');
  zoomInBtns.forEach((btn) => {
    const title = tWebview('Vergrößern');
    btn.title = title;
    btn.setAttribute('aria-label', title);
  });

  const zoomOutBtns = root.querySelectorAll<HTMLElement>('.mermaid-zoom-out');
  zoomOutBtns.forEach((btn) => {
    const title = tWebview('Verkleinern');
    btn.title = title;
    btn.setAttribute('aria-label', title);
  });

  root.querySelectorAll<HTMLElement>('.mermaid-ask-btn').forEach((btn) => {
    const title = tWebview('Mit KI-Agent an diesem Diagramm zusammenarbeiten');
    btn.title = title;
    btn.setAttribute('aria-label', title);
  });

  root.querySelectorAll<HTMLElement>('.mermaid-maximize-btn').forEach((btn) => {
    const wrapper = btn.closest<HTMLElement>('.code-block-wrapper');
    setMaximizeButtonState(btn, Boolean(wrapper?.classList.contains('is-mm-maximized')));
  });

  root.querySelectorAll<HTMLElement>('.btn-mermaid-view').forEach((btn) => {
    btn.textContent = getDiagramDiffViewLabel(btn.getAttribute('data-view') || '');
  });
  root.querySelectorAll<HTMLElement>('.mermaid-diff-pane-label').forEach((label) => {
    label.textContent = getDiagramDiffViewLabel(label.getAttribute('data-view') || '');
  });

  const resetBtns = root.querySelectorAll<HTMLElement>('.mermaid-zoom-reset');
  resetBtns.forEach((btn) => {
    const title = tWebview('Zoom zurücksetzen');
    btn.title = title;
    btn.setAttribute('aria-label', title);
  });
}
