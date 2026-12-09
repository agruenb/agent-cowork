/**
 * Bridge script injected into the instrumented copy of an HTML file (never into the file).
 * Runs inside the sandboxed deck iframe, before any of the deck's own scripts.
 *
 * - Edit mode: click a text block to edit it in place; keys never reach the deck while a
 *   block is being edited. Edits are sent as trees to the host, which writes minimal patches.
 * - Detects text changed by the page's own script and keeps it read-only.
 * - Reports selection (for Cowork), format state (toolbar), scroll position (restore after reload).
 * - Routes links to the host and turns alert/confirm into console logs.
 *
 * Talks only to the editor webview (window.parent) via postMessage.
 */
import { BridgeMapData } from './sourceMap';
import {
  applyAck,
  domBlockHash,
  elementPath,
  FORMAT_CSS,
  FormatKind,
  isFormatOn,
  NEW_FORMAT_TAG,
  PLACEHOLDER_ATTR,
  planFormat,
  resolvePath,
  ScrollEntry,
  serializeBlock,
  tagBlock,
  unwrapElement,
  wrapAll,
} from './bridgeCore';

(() => {
  const w = window as unknown as { __cwBridge?: boolean };
  if (w.__cwBridge) return;
  w.__cwBridge = true;

  const script = document.currentScript as HTMLScriptElement | null;
  const gen = Number(script?.dataset.cwGen || 0);
  const variant = script?.dataset.cwVariant || 'after';
  const editable = variant === 'after';
  script?.remove();

  const EDIT_DEBOUNCE_MS = 1000;
  const root = document.documentElement;

  // ---------------------------------------------------------------------------------------
  // Messaging
  // ---------------------------------------------------------------------------------------

  const post = (msg: Record<string, unknown>) => {
    try {
      window.parent.postMessage({ __cw: true, gen, variant, ...msg }, '*');
    } catch {
      /* parent gone */
    }
  };

  // alert / confirm / prompt would block or be refused by the sandbox: log them instead.
  const logDialog = (kind: string) => (message?: unknown) => {
    console.log(`[${kind}]`, message);
    return kind === 'confirm' ? false : kind === 'prompt' ? null : undefined;
  };
  try {
    window.alert = logDialog('alert') as typeof window.alert;
    window.confirm = logDialog('confirm') as typeof window.confirm;
    window.prompt = logDialog('prompt') as typeof window.prompt;
  } catch {
    /* read-only in some environments */
  }

  // ---------------------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------------------

  let mode: 'edit' | 'interact' = 'interact';
  let presenting = false;
  let map: BridgeMapData | null = null;
  const readonly = new Set<string>();
  const verified = new Set<string>();
  let editing: HTMLElement | null = null;
  let selectedImage: HTMLElement | null = null;
  /** A clicked box that is not edited as text (script-generated text, a mapped container): Cowork target only. */
  let focusedBox: HTMLElement | null = null;

  interface BlockEditState {
    dirty: boolean;
    inflight: number | null;
    sent: Map<number, Node> | null;
    timer: ReturnType<typeof setTimeout> | null;
  }
  const editStates = new Map<string, BlockEditState>();
  let reqCounter = 0;

  const blockId = (el: Element) => el.getAttribute('data-cw-b') || '';
  const stateOf = (id: string): BlockEditState => {
    let s = editStates.get(id);
    if (!s) {
      s = { dirty: false, inflight: null, sent: null, timer: null };
      editStates.set(id, s);
    }
    return s;
  };
  const isBusy = (id: string) => {
    const s = editStates.get(id);
    return !!s && (s.dirty || s.inflight !== null) || (editing !== null && blockId(editing) === id);
  };

  const editableBlock = (target: EventTarget | null): HTMLElement | null => {
    if (!editable || mode !== 'edit' || presenting) return null;
    const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
    const block = el?.closest('[data-cw-b]') as HTMLElement | null;
    if (!block) return null;
    const id = blockId(block);
    if (readonly.has(id) || !verified.has(id)) return null;
    return block;
  };

  // ---------------------------------------------------------------------------------------
  // Styles (adopted, so no node is added to the deck's DOM)
  // ---------------------------------------------------------------------------------------

  // Outlines and the text selection use the file's tint (--primary / --primary-selection of the
  // editor), sent by the editor with `theme`; blue until then. Variables live in the adopted sheet.
  let tint = { primary: '#2563eb', selection: 'rgba(37, 99, 235, 0.22)' };
  let tinted = false;
  const sheetCss = () => `
      :root { --cw-primary: ${tint.primary}; --cw-primary-soft: color-mix(in srgb, ${tint.primary} 60%, transparent); }
      html[data-cw-mode="edit"] [data-cw-b]:not([data-cw-ro]):not([contenteditable]):not([data-cw-box]):hover { outline: 1.5px dashed var(--cw-primary-soft) !important; outline-offset: 3px; cursor: text; }
      html[data-cw-mode="edit"] [data-cw-b][contenteditable] { outline: 2px solid var(--cw-primary) !important; outline-offset: 3px; cursor: text; caret-color: auto; -webkit-user-modify: read-write; user-select: text !important; -webkit-user-select: text !important; }
      html[data-cw-mode="edit"] [data-cw-img]:not([data-cw-b]):hover { outline: 2px dashed var(--cw-primary-soft) !important; outline-offset: 2px; cursor: pointer; }
      html[data-cw-mode="edit"] [data-cw-img][data-cw-sel] { outline: 3px solid var(--cw-primary) !important; outline-offset: 2px; }
      [data-cw-img][data-cw-drop] { outline: 3px dashed var(--cw-primary) !important; outline-offset: 2px; }
      html[data-cw-mode="edit"] [data-cw-ro]:hover { cursor: default; }
      html[data-cw-mode="edit"] [data-cw-box] { outline: 2px solid var(--cw-primary) !important; outline-offset: 3px; }
      html[data-cw-tint] ::selection { background-color: ${tint.selection}; }
    `;
  let sheet: CSSStyleSheet | null = null;
  try {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(sheetCss());
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  } catch {
    /* constructable stylesheets unsupported */
  }
  /** The tinted selection is editor chrome: off while presenting, so the deck looks as it does in a browser. */
  const applyTintAttr = () => {
    if (tinted && !presenting) root.setAttribute('data-cw-tint', '');
    else root.removeAttribute('data-cw-tint');
  };
  const setTint = (primary: unknown, selection: unknown) => {
    const ok = (v: unknown) => typeof v === 'string' && /^[#\w\s(),.%-]+$/.test(v);
    if (!ok(primary) || !ok(selection)) return;
    tint = { primary: primary as string, selection: selection as string };
    tinted = true;
    try {
      sheet?.replaceSync(sheetCss());
    } catch {
      /* ignore */
    }
    applyTintAttr();
  };

  const setMode = (next: 'edit' | 'interact') => {
    mode = next;
    if (mode !== 'edit') {
      endEditing();
      selectImage(null);
      focusBox(null);
    }
    reportSelection();
    if (mode === 'edit' && editable && !presenting) root.setAttribute('data-cw-mode', 'edit');
    else root.removeAttribute('data-cw-mode');
  };

  // ---------------------------------------------------------------------------------------
  // Read-only detection
  // ---------------------------------------------------------------------------------------

  const markReadonly = (el: Element, id: string) => {
    readonly.add(id);
    verified.delete(id);
    el.setAttribute('data-cw-ro', '');
    if (editing === el) endEditing();
  };

  const verifyBlock = (el: Element) => {
    const id = blockId(el);
    if (!map || !id || readonly.has(id) || isBusy(id)) return;
    const expected = map.blocks[id];
    if (!expected || domBlockHash(el) !== expected.h) {
      markReadonly(el, id);
      return;
    }
    if (!verified.has(id)) {
      tagBlock(el);
      verified.add(id);
    }
  };

  const verifyAll = () => {
    if (!map) return;
    document.querySelectorAll('[data-cw-b]').forEach(verifyBlock);
  };

  const pendingVerify = new Set<Element>();
  let verifyScheduled = false;
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      const target = m.target.nodeType === 1 ? (m.target as Element) : m.target.parentElement;
      const block = target?.closest('[data-cw-b]');
      if (block) pendingVerify.add(block);
      // Blocks inserted or moved by scripts are checked as well.
      m.addedNodes.forEach((n) => {
        if (n.nodeType === 1) {
          const el = n as Element;
          if (el.hasAttribute('data-cw-b')) pendingVerify.add(el);
          el.querySelectorAll?.('[data-cw-b]').forEach((b) => pendingVerify.add(b));
        }
      });
    }
    if (!verifyScheduled && pendingVerify.size) {
      verifyScheduled = true;
      queueMicrotask(() => {
        verifyScheduled = false;
        const blocks = Array.from(pendingVerify);
        pendingVerify.clear();
        for (const b of blocks) {
          const id = blockId(b);
          if (!id || isBusy(id)) continue;
          // A block that was fine and then changed by a script stays read-only for good.
          if (verified.has(id) && map && domBlockHash(b) !== map.blocks[id]?.h) markReadonly(b, id);
          else verifyBlock(b);
        }
      });
    }
  });
  observer.observe(document, { subtree: true, childList: true, characterData: true });

  // ---------------------------------------------------------------------------------------
  // Editing
  // ---------------------------------------------------------------------------------------

  const startEditing = (block: HTMLElement) => {
    if (editing === block) return;
    endEditing();
    selectImage(null);
    editing = block;
    block.setAttribute('contenteditable', 'true');
    block.setAttribute('spellcheck', 'false');
    post({ type: 'editingState', blockId: blockId(block) });
  };

  const endEditing = () => {
    const block = editing;
    if (!block) return;
    editing = null;
    flush(block, true);
    block.removeAttribute('contenteditable');
    block.removeAttribute('spellcheck');
    block.querySelectorAll(`[${PLACEHOLDER_ATTR}]`).forEach((p) => p.remove());
    if (block.ownerDocument.activeElement === block) block.blur();
    post({ type: 'editingState', blockId: null });
    reportFormat();
    reportSelection();
  };

  const scheduleFlush = (block: HTMLElement) => {
    const s = stateOf(blockId(block));
    s.dirty = true;
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => flush(block, false), EDIT_DEBOUNCE_MS);
  };

  const flush = (block: HTMLElement, _final: boolean) => {
    const id = blockId(block);
    const s = stateOf(id);
    if (s.timer) {
      clearTimeout(s.timer);
      s.timer = null;
    }
    if (!s.dirty || s.inflight !== null) return;
    s.dirty = false;
    const { kids, nodes } = serializeBlock(block);
    const reqId = ++reqCounter;
    s.inflight = reqId;
    s.sent = nodes;
    post({ type: 'edit', blockId: id, reqId, kids });
  };

  const flushAll = () => {
    document.querySelectorAll('[data-cw-b]').forEach((b) => {
      const s = editStates.get(blockId(b));
      if (s?.dirty) flush(b as HTMLElement, true);
    });
  };

  const onAck = (id: string, reqId: number, nodeMap: [number, number][] | null, h: string | null) => {
    const s = editStates.get(id);
    const block = document.querySelector(`[data-cw-b="${id}"]`) as HTMLElement | null;
    if (!s || s.inflight !== reqId || !block) return;
    const sent = s.sent;
    s.inflight = null;
    s.sent = null;
    if (!nodeMap || !sent) {
      // The written block does not match what the DOM shows: reload from the file.
      post({ type: 'resync' });
      return;
    }
    applyAck(block, sent, nodeMap);
    if (map && h) map.blocks[id] = { ...(map.blocks[id] || { l: [0, 0] }), h };
    if (s.dirty) flush(block, false);
  };

  const insertAtCaret = (nodes: Node[]) => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !editing) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    let last: Node | null = null;
    for (const n of nodes) {
      range.insertNode(n);
      range.setStartAfter(n);
      range.collapse(true);
      last = n;
    }
    // A <br> at the very end of a block needs a placeholder to show the new line.
    if (last && last.nodeName === 'BR' && !hasContentAfter(last, editing)) {
      const ph = document.createElement('br');
      ph.setAttribute(PLACEHOLDER_ATTR, '');
      last.parentNode!.insertBefore(ph, last.nextSibling);
    }
    if (last) {
      const r = document.createRange();
      r.setStartAfter(last);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    }
  };

  const hasContentAfter = (node: Node, block: Element): boolean => {
    for (let cur: Node | null = node; cur && cur !== block; cur = cur.parentNode) {
      for (let sib = cur.nextSibling; sib; sib = sib.nextSibling) {
        if (sib.nodeType === 3 ? (sib as Text).data.length > 0 : !(sib as Element).hasAttribute?.(PLACEHOLDER_ATTR)) return true;
      }
    }
    return false;
  };

  const insertPlainText = (text: string) => {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const nodes: Node[] = [];
    lines.forEach((line, i) => {
      if (i > 0) nodes.push(document.createElement('br'));
      if (line) nodes.push(document.createTextNode(line));
    });
    insertAtCaret(nodes);
  };

  // ---------------------------------------------------------------------------------------
  // Formatting
  // ---------------------------------------------------------------------------------------

  const currentRange = (): Range | null => {
    const sel = window.getSelection();
    return sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  };

  const formatState = (kind: FormatKind): 'on' | 'off' | 'disabled' => {
    if (!editing) return 'disabled';
    const action = planFormat(editing, currentRange(), kind);
    if (action.kind === 'disabled') return 'disabled';
    return action.on ? 'on' : 'off';
  };

  let formatRaf = 0;
  const reportFormat = () => {
    if (formatRaf) return;
    formatRaf = requestAnimationFrame(() => {
      formatRaf = 0;
      post({
        type: 'format',
        bold: formatState('bold'),
        italic: formatState('italic'),
        strike: formatState('strike'),
        editing: !!editing,
      });
    });
  };

  const toggleFormat = (kind: FormatKind) => {
    const block = editing;
    if (!block) return;
    const action = planFormat(block, currentRange(), kind);
    const sel = window.getSelection();
    switch (action.kind) {
      case 'disabled':
        return;
      case 'unwrap': {
        const first = action.element.firstChild;
        const last = action.element.lastChild;
        unwrapElement(action.element);
        if (sel && first && last) {
          const r = document.createRange();
          r.setStartBefore(first);
          r.setEndAfter(last);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        break;
      }
      case 'wrap': {
        const el = document.createElement(NEW_FORMAT_TAG[kind]);
        action.range.surroundContents(el);
        if (sel) {
          const r = document.createRange();
          r.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        break;
      }
      case 'wrapAll':
        wrapAll(block, NEW_FORMAT_TAG[kind]);
        break;
      case 'css': {
        // Find the inline value that gives the wanted state: removing ours first, then setting one.
        const css = FORMAT_CSS[kind];
        const want = !action.on;
        block.style.removeProperty(css.prop);
        let value: string | null = null;
        if (isFormatOn(block, kind) !== want) {
          value = want ? css.on : css.off;
          block.style.setProperty(css.prop, value);
        }
        post({ type: 'style', blockId: blockId(block), prop: css.prop, value });
        reportFormat();
        return;
      }
    }
    scheduleFlush(block);
    flush(block, false);
    reportFormat();
  };

  // ---------------------------------------------------------------------------------------
  // Images
  // ---------------------------------------------------------------------------------------

  const selectImage = (img: HTMLElement | null) => {
    if (selectedImage === img) return;
    selectedImage?.removeAttribute('data-cw-sel');
    selectedImage = img;
    img?.setAttribute('data-cw-sel', '');
    post({ type: 'imageSelected', imageId: img?.getAttribute('data-cw-img') || null });
  };

  const imageTarget = (target: EventTarget | null): HTMLElement | null => {
    if (!editable || mode !== 'edit' || presenting || !(target instanceof Element)) return null;
    const img = target.closest('[data-cw-img]') as HTMLElement | null;
    if (!img) return null;
    // A block that is also a background-image element is edited as text when clicked on text.
    if (img.hasAttribute('data-cw-b') && img !== target) return null;
    return img;
  };

  // ---------------------------------------------------------------------------------------
  // Selection reporting (for Cowork)
  // ---------------------------------------------------------------------------------------

  /** Everything with source lines: text blocks, images and Cowork boxes (div, section, canvas, svg, ...). */
  const MAPPED = '[data-cw-b], [data-cw-img], [data-cw-x]';

  const linesOf = (node: Node | null): [number, number] | null => {
    if (!map || !node) return null;
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
    const target = el?.closest(MAPPED);
    if (!target) return null;
    const b = target.getAttribute('data-cw-b');
    if (b && map.blocks[b]) return map.blocks[b].l;
    const i = target.getAttribute('data-cw-img');
    if (i && map.images[i]) return map.images[i];
    const x = target.getAttribute('data-cw-x');
    if (x && map.boxes?.[x]) return map.boxes[x];
    return target.parentElement ? linesOf(target.parentElement) : null;
  };

  const focusBox = (el: HTMLElement | null) => {
    if (focusedBox === el) return;
    focusedBox?.removeAttribute('data-cw-box');
    focusedBox = el;
    el?.setAttribute('data-cw-box', '');
  };

  /**
   * The innermost mapped item under the pointer that is not edited as text: a visual box
   * (card <div>, section, table, chart canvas, inline SVG) or read-only text.
   */
  const boxTarget = (target: EventTarget | null): HTMLElement | null => {
    if (!editable || mode !== 'edit' || presenting || !(target instanceof Element)) return null;
    const el = target.closest(MAPPED) as HTMLElement | null;
    return el && linesOf(el) ? el : null;
  };

  /** The box around an item (Esc climbs outwards: text -> card -> section -> nothing). */
  const parentBox = (el: Element): HTMLElement | null => {
    const up = el.parentElement?.closest(MAPPED) as HTMLElement | null;
    return up && linesOf(up) ? up : null;
  };

  /**
   * Text that names the item in the chat prompt: only for text (a text block, or an element
   * with its own text). A box without its own text (card, section, chart, image) is identified
   * by its full source line range alone; its nested content would only clutter the chat input.
   */
  const boxLabel = (el: Element): string => {
    const ownText = el.hasAttribute('data-cw-b') || Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.nodeValue || '').trim());
    return ownText ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  };

  type Rect = { top: number; bottom: number; left: number; right: number };
  const rectOf = (r: DOMRect | null | undefined): Rect | null =>
    r && (r.width > 0 || r.height > 0) ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null;

  /**
   * Reports what Cowork would be about: the selected text, else the box being edited, the
   * selected image or the clicked box. `rect` (deck viewport pixels) anchors the floating
   * Cowork button next to it; `kind` is 'text', 'box' or null (nothing).
   */
  let selRaf = 0;
  const reportSelection = () => {
    if (selRaf) return;
    selRaf = requestAnimationFrame(() => {
      selRaf = 0;
      const sel = window.getSelection();
      const text = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, ' ').trim().slice(0, 300) : '';
      let lines: [number, number] | null = null;
      let label = '';
      let rect: Rect | null = null;
      let kind: 'text' | 'box' | null = null;
      if (text && sel) {
        const a = linesOf(sel.anchorNode);
        const f = linesOf(sel.focusNode);
        if (a && f) lines = [Math.min(a[0], f[0]), Math.max(a[1], f[1])];
        else lines = a || f;
        if (lines && !presenting) {
          const range = sel.getRangeAt(0);
          const rects = range.getClientRects();
          rect = rectOf(rects.length ? rects[rects.length - 1] : range.getBoundingClientRect());
          kind = 'text';
        }
      } else {
        const box = editing || selectedImage || focusedBox;
        if (box) {
          lines = linesOf(box);
          label = boxLabel(box);
          if (lines && !presenting) {
            rect = rectOf(box.getBoundingClientRect());
            kind = 'box';
          }
        }
      }
      post({ type: 'selection', text, label, lines, kind: rect ? kind : null, rect });
    });
  };

  // ---------------------------------------------------------------------------------------
  // Positions
  // ---------------------------------------------------------------------------------------

  let posTimer: ReturnType<typeof setTimeout> | null = null;
  const reportPosition = () => {
    if (posTimer) return;
    posTimer = setTimeout(() => {
      posTimer = null;
      const scrolls: ScrollEntry[] = [];
      const se = document.scrollingElement;
      if (se && (se.scrollTop || se.scrollLeft)) scrolls.push({ path: '', top: se.scrollTop, left: se.scrollLeft });
      scrolledElements.forEach((el) => {
        if (el.isConnected && (el.scrollTop || el.scrollLeft) && el !== se) {
          scrolls.push({ path: elementPath(el), top: el.scrollTop, left: el.scrollLeft });
        }
      });
      const se2 = document.scrollingElement || document.documentElement;
      const max = Math.max(1, se2.scrollHeight - se2.clientHeight);
      post({ type: 'position', hash: location.hash, scrolls, ratio: se2.scrollTop / max });
    }, 150);
  };
  const scrolledElements = new Set<Element>();

  const restorePosition = (scrolls: ScrollEntry[]) => {
    const apply = () => {
      for (const s of scrolls) {
        const el = resolvePath(document, s.path);
        if (el) {
          el.scrollTop = s.top;
          el.scrollLeft = s.left;
        }
      }
    };
    apply();
    // Decks often lay out late (fonts, images, scripts): apply again a little later.
    setTimeout(apply, 120);
    setTimeout(apply, 500);
  };

  let syncingScroll = false;
  const scrollToRatio = (ratio: number) => {
    const se = document.scrollingElement || document.documentElement;
    syncingScroll = true;
    se.scrollTop = ratio * Math.max(0, se.scrollHeight - se.clientHeight);
    setTimeout(() => (syncingScroll = false), 80);
  };

  // ---------------------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------------------

  const isMod = (e: KeyboardEvent | MouseEvent) => e.metaKey || e.ctrlKey;

  const FORM_CONTROLS = 'input, select, textarea, button, label, summary, option';

  // Pointer events: in edit mode, clicks on editable text place the caret and never reach the deck.
  const pointerTypes = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend', 'auxclick', 'contextmenu'];
  for (const type of pointerTypes) {
    window.addEventListener(
      type,
      (e) => {
        if (!editable || mode !== 'edit' || presenting) return;
        const target = e.target;
        const img = imageTarget(target);
        if (img) {
          if (type === 'mousedown' || type === 'pointerdown') {
            endEditing();
            focusBox(null);
            selectImage(img);
            reportSelection();
          }
          if (type === 'dblclick') post({ type: 'replaceImage', imageId: img.getAttribute('data-cw-img') });
          if (type !== 'contextmenu') e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        const block = editableBlock(target);
        if (block) {
          if (type === 'mousedown' || type === 'pointerdown' || type === 'touchstart') {
            focusBox(null);
            startEditing(block);
            reportSelection();
          }
          if (type === 'click' || type === 'auxclick') e.preventDefault(); // links inside text
          e.stopImmediatePropagation();
          return;
        }
        if (type === 'mousedown' || type === 'pointerdown') {
          if (editing && !(target instanceof Node && editing.contains(target))) endEditing();
          selectImage(null);
          focusBox(boxTarget(target));
          reportSelection();
        }
        // Edit mode: clicks select, they never reach the deck (tabs, slide clicks, links,
        // checkboxes, <details>, buttons). Text selection on read-only text stays possible,
        // so only form controls lose their mousedown default (focus, opening a <select>).
        if ((type === 'mousedown' || type === 'pointerdown') && target instanceof Element && target.closest(FORM_CONTROLS)) {
          e.preventDefault();
        }
        if (type === 'click' || type === 'dblclick' || type === 'auxclick') e.preventDefault();
        e.stopImmediatePropagation();
      },
      true
    );
  }

  // Links: anchors stay with the deck, everything else opens through the editor.
  const onLink = (e: MouseEvent) => {
    if (e.defaultPrevented && e.type === 'click') return;
    const a = (e.target instanceof Element ? e.target : null)?.closest('a[href]') as HTMLAnchorElement | null;
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return;
    if (e.type === 'auxclick' && e.button !== 1) return;
    e.preventDefault();
    post({ type: 'openLink', href });
  };
  window.addEventListener('click', onLink, true);
  window.addEventListener('auxclick', onLink, true);

  const forwardKey = (e: KeyboardEvent) => {
    post({
      type: 'key',
      key: e.key,
      code: e.code,
      keyCode: e.keyCode,
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
    });
  };

  window.addEventListener(
    'keydown',
    (e) => {
      const key = e.key.toLowerCase();
      // Undo / redo always belong to the document.
      if (isMod(e) && !e.altKey && (key === 'z' || key === 'y')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const redo = key === 'y' || e.shiftKey;
        if (editing) endEditing();
        flushAll();
        post({ type: redo ? 'redo' : 'undo' });
        return;
      }
      // Esc on a selected box selects the box around it (the deck never sees this Esc).
      if (!editing && e.key === 'Escape' && (focusedBox || selectedImage) && editable && mode === 'edit' && !presenting) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const from = (focusedBox || selectedImage)!;
        selectImage(null);
        focusBox(parentBox(from));
        reportSelection();
        return;
      }
      if (!editing || !(e.target instanceof Node) || !editing.contains(e.target)) {
        if (isMod(e) && !['c', 'x', 'v', 'a'].includes(key)) forwardKey(e);
        return;
      }
      // Keys inside the edited block never reach the deck.
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        const block = editing;
        endEditing();
        focusBox(parentBox(block));
        reportSelection();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        insertAtCaret([document.createElement('br')]);
        scheduleFlush(editing);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        return;
      }
      if (isMod(e) && !e.altKey && !e.shiftKey && (key === 'b' || key === 'i' || key === 'u')) {
        e.preventDefault();
        if (key !== 'u') toggleFormat(key === 'b' ? 'bold' : 'italic');
        return;
      }
      if (isMod(e) && e.shiftKey && key === 'x') {
        e.preventDefault();
        toggleFormat('strike');
        return;
      }
      if (isMod(e) && !['c', 'x', 'v', 'a', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'backspace', 'delete'].includes(key)) {
        e.preventDefault();
        flush(editing, true);
        forwardKey(e);
      }
    },
    true
  );
  for (const type of ['keyup', 'keypress', 'beforeinput']) {
    window.addEventListener(
      type,
      (e) => {
        if (editing && e.target instanceof Node && editing.contains(e.target)) {
          e.stopImmediatePropagation();
          // Browser formatting commands would add arbitrary markup.
          if (type === 'beforeinput') {
            const it = (e as InputEvent).inputType || '';
            if (it.startsWith('format') || it === 'insertParagraph' || it === 'insertFromDrop' || it === 'insertFromPaste') {
              e.preventDefault();
              if (it === 'insertParagraph') {
                insertAtCaret([document.createElement('br')]);
                scheduleFlush(editing);
              }
            }
          }
        }
      },
      true
    );
  }

  window.addEventListener(
    'input',
    (e) => {
      if (editing && e.target instanceof Node && editing.contains(e.target)) {
        e.stopImmediatePropagation();
        scheduleFlush(editing);
        reportFormat();
      }
    },
    true
  );

  window.addEventListener(
    'paste',
    (e) => {
      if (!editing || !(e.target instanceof Node) || !editing.contains(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      insertPlainText(e.clipboardData?.getData('text/plain') || '');
      scheduleFlush(editing);
    },
    true
  );

  window.addEventListener(
    'focusout',
    (e) => {
      if (editing && e.target === editing) {
        // Focus moved to the toolbar (outer webview) or elsewhere: keep the block open while
        // the window lost focus, end it when focus moved inside the deck.
        setTimeout(() => {
          if (editing && document.hasFocus() && document.activeElement !== editing) endEditing();
          else if (editing) flush(editing, true);
        }, 0);
      }
    },
    true
  );

  document.addEventListener('selectionchange', () => {
    reportSelection();
    if (editing) reportFormat();
  });

  window.addEventListener(
    'scroll',
    (e) => {
      const t = e.target;
      if (t instanceof Element) scrolledElements.add(t);
      reportPosition();
      reportSelection(); // keeps the floating Cowork button next to its anchor
      if (!syncingScroll && (t === document || t === document.scrollingElement)) {
        const se = document.scrollingElement || document.documentElement;
        const max = Math.max(1, se.scrollHeight - se.clientHeight);
        post({ type: 'scrolled', ratio: se.scrollTop / max });
      }
    },
    true
  );
  window.addEventListener('hashchange', () => {
    reportPosition();
    reportSelection();
  });
  // Slide changes (keys, transitions) move the anchor without a scroll.
  window.addEventListener('keyup', () => reportSelection(), true);
  window.addEventListener('transitionend', () => reportSelection(), true);

  // Image drag & drop (VS Code needs Shift held to drop into a webview).
  let dropTarget: HTMLElement | null = null;
  const setDropTarget = (el: HTMLElement | null) => {
    if (dropTarget === el) return;
    dropTarget?.removeAttribute('data-cw-drop');
    dropTarget = el;
    el?.setAttribute('data-cw-drop', '');
  };
  window.addEventListener(
    'dragover',
    (e) => {
      if (!editable || presenting) return;
      const img = e.target instanceof Element ? (e.target.closest('[data-cw-img]') as HTMLElement | null) : null;
      setDropTarget(img);
      if (img) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      } else if (editing && e.target instanceof Node && editing.contains(e.target)) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      }
      post({ type: 'dragging' });
    },
    true
  );
  window.addEventListener('dragleave', () => setDropTarget(null), true);
  window.addEventListener(
    'drop',
    (e) => {
      const img = dropTarget;
      setDropTarget(null);
      if (img && e.dataTransfer) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const dt = e.dataTransfer;
        const raw =
          dt.getData('application/vnd.code.uri-list') ||
          dt.getData('text/uri-list') ||
          dt.getData('resourceurls') ||
          dt.getData('text/plain');
        let uris: string[] = [];
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) uris = parsed.map(String);
        } catch {
          uris = raw.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
        }
        post({ type: 'dropImage', imageId: img.getAttribute('data-cw-img'), uris });
      } else if (editing && e.target instanceof Node && editing.contains(e.target)) {
        e.preventDefault();
      }
    },
    true
  );

  // Present mode: Escape that the deck does not use ends the presentation.
  const onPresentKey = (e: KeyboardEvent) => {
    if (presenting && e.key === 'Escape' && !e.defaultPrevented) post({ type: 'exitPresent' });
  };

  // ---------------------------------------------------------------------------------------
  // Messages from the editor
  // ---------------------------------------------------------------------------------------

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent) return;
    const msg = e.data;
    if (!msg || msg.__cwHost !== true) return;
    switch (msg.type) {
      case 'map':
        if (msg.gen !== gen) return;
        map = msg.map as BridgeMapData;
        verifyAll();
        reportSelection();
        break;
      case 'setMode':
        presenting = !!msg.presenting;
        setMode(msg.mode === 'edit' ? 'edit' : 'interact');
        applyTintAttr();
        break;
      case 'theme':
        setTint(msg.primary, msg.selection);
        break;
      case 'ack':
        onAck(msg.blockId, msg.reqId, msg.nodeMap, msg.hash);
        break;
      case 'format':
        toggleFormat(msg.kind as FormatKind);
        break;
      case 'flush':
        flushAll();
        post({ type: 'flushed', token: msg.token });
        break;
      case 'endEditing':
        endEditing();
        post({ type: 'flushed', token: msg.token });
        break;
      case 'restore':
        restorePosition((msg.scrolls || []) as ScrollEntry[]);
        break;
      case 'scrollTo':
        scrollToRatio(Number(msg.ratio) || 0);
        break;
      case 'imageSrc': {
        const el = document.querySelector(`[data-cw-img="${msg.imageId}"]`) as HTMLElement | null;
        if (el instanceof HTMLImageElement) {
          el.removeAttribute('srcset');
          el.src = msg.src;
        } else if (el) {
          el.style.backgroundImage = `url("${String(msg.src).replace(/"/g, '%22')}")`;
        }
        break;
      }
      case 'focus':
        window.focus();
        (document.body as HTMLElement | null)?.focus?.();
        break;
    }
  });

  const announce = () => post({ type: 'bridgeReady', hash: location.hash });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', announce, { once: true });
  } else {
    announce();
  }
  window.addEventListener('load', () => {
    window.addEventListener('keydown', onPresentKey);
    // Scripts often fill or rewrite text right after load: check again once they settle.
    requestAnimationFrame(() => verifyAll());
    setTimeout(verifyAll, 400);
    reportPosition();
  });
})();
