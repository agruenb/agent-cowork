/**
 * HTML editor webview: toolbar, the Full HD frame(s) (scaled to fit) that render the deck, Before / After
 * review and present mode. Relays messages between the extension host and the bridge
 * script running inside the deck iframe (src/html/bridge.ts).
 */
import { getFilenameHue, getWebviewTintShades } from '../theme/colors';
import { coworkMessage, CoworkRequest, selectionPrompt } from '../cowork/request';
import {
  AnchorRect,
  ensureFloatingCoworkButton,
  hideFloatingCoworkButton,
  positionFloatingCoworkButton,
} from './coworkButton';

declare function acquireVsCodeApi(): {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

type Pane = 'after' | 'before';
type View = 'after' | 'before' | 'split';
type FormatState = 'on' | 'off' | 'disabled';

interface ScrollEntry {
  path: string;
  top: number;
  left: number;
}

interface SavedState {
  mode: 'edit' | 'interact';
  view: View;
  hash: string;
  scrolls: ScrollEntry[];
}

const vscode = acquireVsCodeApi();
const saved = (vscode.getState() as Partial<SavedState> | undefined) || {};
const state: SavedState = {
  mode: saved.mode === 'interact' ? 'interact' : 'edit',
  view: saved.view === 'before' || saved.view === 'split' ? saved.view : 'after',
  hash: typeof saved.hash === 'string' ? saved.hash : '',
  scrolls: Array.isArray(saved.scrolls) ? saved.scrolls : [],
};
const persist = () => vscode.setState(state);

let strings: Record<string, string> = {};
/** The deck's window size in CSS pixels; the frame is scaled to fit the stage. */
let frameW = 1920;
let frameH = 1080;
let frameOrigin = '';
let review = false;
let presenting = false;
let editing = false;
let selectedImage: string | null = null;
interface DeckSelection {
  /** Selected text ('' when the target is a box). */
  text: string;
  /** Text of the box being edited / clicked (used for the prompt when nothing is selected). */
  label: string;
  lines: [number, number] | null;
  /** What the floating Cowork button is anchored to, in deck viewport pixels (null: no button). */
  kind: 'text' | 'box' | null;
  rect: AnchorRect | null;
}
let selection: DeckSelection = { text: '', label: '', lines: null, kind: null, rect: null };
let format: Record<'bold' | 'italic' | 'strike', FormatState> = { bold: 'disabled', italic: 'disabled', strike: 'disabled' };

interface FrameSlot {
  pane: Pane;
  box: HTMLElement;
  frame: HTMLIFrameElement;
  gen: number;
  url: string;
  map: unknown;
  ready: boolean;
  restoreOnReady: boolean;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $('cw-stage');
const slots: Record<Pane, FrameSlot> = {
  after: {
    pane: 'after',
    box: stage.querySelector('[data-pane="after"]') as HTMLElement,
    frame: $<HTMLIFrameElement>('cw-frame-after'),
    gen: -1,
    url: '',
    map: null,
    ready: false,
    restoreOnReady: true,
  },
  before: {
    pane: 'before',
    box: stage.querySelector('[data-pane="before"]') as HTMLElement,
    frame: $<HTMLIFrameElement>('cw-frame-before'),
    gen: -1,
    url: '',
    map: null,
    ready: false,
    restoreOnReady: false,
  },
};
const toolbar = document.querySelector('.cw-html-toolbar') as HTMLElement;

// ---------------------------------------------------------------------------------------
// Strings and theme
// ---------------------------------------------------------------------------------------

function applyStrings(next: Record<string, string>, language?: string): void {
  strings = next;
  if (language) document.documentElement.lang = language;
  document.querySelectorAll<HTMLElement>('[data-l10n]').forEach((el) => {
    const v = strings[el.dataset.l10n!];
    if (v) el.textContent = v;
  });
  document.querySelectorAll<HTMLElement>('[data-l10n-title]').forEach((el) => {
    const v = strings[el.dataset.l10nTitle!];
    if (v) {
      el.title = v;
      if (el.hasAttribute('aria-label') && el.id !== 'btn-cowork') el.setAttribute('aria-label', v);
    }
  });
  updateToolbar();
}

function isDark(): boolean {
  return document.body.classList.contains('vscode-dark') || document.body.classList.contains('vscode-high-contrast');
}

let tintFilename = '';
function applyTint(filename: string): void {
  tintFilename = filename;
  const hue = getFilenameHue(filename);
  const dark = isDark();
  const shades = getWebviewTintShades(hue, dark);
  for (const target of [document.documentElement, document.body]) {
    target.style.setProperty('--file-tint-hue', String(hue));
    target.style.setProperty('--primary', shades.primary);
    target.style.setProperty('--primary-hover', shades.primaryHover);
    target.style.setProperty('--primary-contrast', shades.primaryContrast);
    target.classList.add('has-file-tint');
  }
  document.documentElement.classList.toggle('is-dark', dark);
  tint = { primary: shades.primary, selection: shades.primarySelection };
  for (const pane of ['after', 'before'] as Pane[]) if (slots[pane].ready) sendTheme(pane);
}

/** Outlines and text selection inside the deck use the same file tint as the Markdown editor. */
let tint: { primary: string; selection: string } | null = null;
function sendTheme(pane: Pane): void {
  if (tint) toBridge(pane, { type: 'theme', ...tint });
}

// Light <-> dark theme switch: re-tint the editor and the deck outlines (like the Markdown editor).
let lastDark = isDark();
new MutationObserver(() => {
  if (isDark() === lastDark) return;
  lastDark = isDark();
  if (tintFilename) applyTint(tintFilename);
}).observe(document.body, { attributes: true, attributeFilter: ['class', 'data-vscode-theme-kind'] });

// ---------------------------------------------------------------------------------------
// Layout: the deck gets a fixed Full HD window, scaled to the largest box that fits
// ---------------------------------------------------------------------------------------

function visiblePanes(): Pane[] {
  if (!review) return ['after'];
  if (state.view === 'split') return ['after', 'before'];
  return [state.view];
}

function layout(): void {
  const panes = visiblePanes();
  const pad = presenting ? 0 : 16;
  const gap = panes.length > 1 ? 16 : 0;
  const labelSpace = panes.length > 1 ? 22 : 0;
  const W = stage.clientWidth - pad * 2;
  const H = stage.clientHeight - pad * 2 - labelSpace;
  const each = (W - gap * (panes.length - 1)) / panes.length;
  const scale = Math.max(0.05, Math.min(each / frameW, H / frameH));
  const w = Math.floor(frameW * scale);
  const h = Math.floor(frameH * scale);
  stage.classList.toggle('is-split', panes.length > 1);
  for (const pane of ['after', 'before'] as Pane[]) {
    const slot = slots[pane];
    const show = panes.includes(pane);
    slot.box.hidden = !show;
    if (show) {
      const clip = slot.frame.parentElement as HTMLElement;
      clip.style.width = `${w}px`;
      clip.style.height = `${h}px`;
      slot.frame.style.width = `${frameW}px`;
      slot.frame.style.height = `${frameH}px`;
      slot.frame.style.transform = `scale(${scale})`;
    }
  }
  updateFloatingCowork();
}

new ResizeObserver(() => layout()).observe(stage);

// ---------------------------------------------------------------------------------------
// Frames and the bridge
// ---------------------------------------------------------------------------------------

function toBridge(pane: Pane, msg: Record<string, unknown>): void {
  const win = slots[pane].frame.contentWindow;
  if (!win) return;
  try {
    win.postMessage({ __cwHost: true, ...msg }, frameOrigin || '*');
  } catch {
    /* frame navigating */
  }
}

function sendMode(pane: Pane = 'after'): void {
  const mode = pane === 'after' && !review && !presenting ? state.mode : 'interact';
  toBridge(pane, { type: 'setMode', mode, presenting });
}

function loadFrame(pane: Pane, url: string | null, gen: number, map: unknown): void {
  const slot = slots[pane];
  if (!url) {
    slot.url = '';
    slot.gen = -1;
    slot.frame.removeAttribute('src');
    return;
  }
  slot.map = map;
  if (slot.gen === gen && slot.url === url) return;
  slot.gen = gen;
  slot.url = url;
  slot.ready = false;
  const hash = state.hash && pane === 'after' ? state.hash : '';
  slot.frame.src = url + hash;
}

function onBridgeReady(pane: Pane, gen: number): void {
  const slot = slots[pane];
  if (gen !== slot.gen) return;
  slot.ready = true;
  toBridge(pane, { type: 'map', gen, map: slot.map });
  sendTheme(pane);
  sendMode(pane);
  if (pane === 'after' && state.scrolls.length) toBridge(pane, { type: 'restore', scrolls: state.scrolls });
  // Focus the deck right away so arrow keys etc. reach it without a click first.
  if (pane === 'after') focusFrame();
}

let flushToken = 0;
const flushWaiters = new Map<number, () => void>();
/** Asks the bridge to send pending edits now; resolves when it did (or after a short timeout). */
function flushBridge(kind: 'flush' | 'endEditing' = 'flush'): Promise<void> {
  if (!slots.after.ready) return Promise.resolve();
  const token = ++flushToken;
  return new Promise((resolve) => {
    const done = () => {
      flushWaiters.delete(token);
      resolve();
    };
    flushWaiters.set(token, done);
    toBridge('after', { type: kind, token });
    setTimeout(done, 400);
  });
}

function focusFrame(): void {
  slots.after.frame.focus();
  toBridge('after', { type: 'focus' });
}

/** Re-dispatches a shortcut pressed inside the deck so VS Code's keybindings still work. */
function redispatchKey(msg: Record<string, unknown>): void {
  const ev = new KeyboardEvent('keydown', {
    key: String(msg.key || ''),
    code: String(msg.code || ''),
    metaKey: !!msg.metaKey,
    ctrlKey: !!msg.ctrlKey,
    shiftKey: !!msg.shiftKey,
    altKey: !!msg.altKey,
    bubbles: true,
    cancelable: true,
  });
  const keyCode = Number(msg.keyCode) || 0;
  Object.defineProperty(ev, 'keyCode', { get: () => keyCode });
  Object.defineProperty(ev, 'which', { get: () => keyCode });
  window.dispatchEvent(ev);
}

let hintTimer: ReturnType<typeof setTimeout> | null = null;
function showHint(text: string, autoHideMs = 0): void {
  const hint = $('cw-hint');
  if (hintTimer) {
    clearTimeout(hintTimer);
    hintTimer = null;
  }
  hint.textContent = text;
  hint.hidden = !text;
  if (text && autoHideMs) hintTimer = setTimeout(() => (hint.hidden = true), autoHideMs);
}

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  // From a bridge inside one of our frames.
  if (data.__cw === true) {
    const pane: Pane | null =
      event.source === slots.after.frame.contentWindow ? 'after' : event.source === slots.before.frame.contentWindow ? 'before' : null;
    if (!pane) return;
    onBridgeMessage(pane, data);
    return;
  }
  // From the extension host.
  onHostMessage(data);
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped postMessage payload
function onBridgeMessage(pane: Pane, msg: Record<string, any>): void {
  const other: Pane = pane === 'after' ? 'before' : 'after';
  switch (msg.type) {
    case 'bridgeReady':
      onBridgeReady(pane, Number(msg.gen));
      return;
    case 'key':
      redispatchKey(msg);
      return;
    case 'exitPresent':
      setPresent(false);
      return;
    case 'scrolled':
      if (review && state.view === 'split') toBridge(other, { type: 'scrollTo', ratio: msg.ratio });
      return;
    case 'openLink':
      vscode.postMessage({ type: 'openLink', href: msg.href });
      return;
    case 'undo':
    case 'redo':
      vscode.postMessage({ type: msg.type });
      return;
  }
  if (pane !== 'after' || Number(msg.gen) !== slots.after.gen) return;
  switch (msg.type) {
    case 'edit':
      vscode.postMessage({ type: 'edit', blockId: msg.blockId, reqId: msg.reqId, kids: msg.kids });
      break;
    case 'style':
      vscode.postMessage({ type: 'style', blockId: msg.blockId, prop: msg.prop, value: msg.value });
      break;
    case 'editingState':
      editing = !!msg.blockId;
      vscode.postMessage({ type: 'editingState', blockId: msg.blockId ?? null });
      if (!editing) format = { bold: 'disabled', italic: 'disabled', strike: 'disabled' };
      updateToolbar();
      break;
    case 'format':
      format = { bold: msg.bold, italic: msg.italic, strike: msg.strike };
      editing = !!msg.editing;
      updateToolbar();
      break;
    case 'selection':
      selection = {
        text: String(msg.text || ''),
        label: String(msg.label || ''),
        lines: Array.isArray(msg.lines) ? (msg.lines as [number, number]) : null,
        kind: msg.kind === 'text' || msg.kind === 'box' ? msg.kind : null,
        rect: msg.rect && typeof msg.rect === 'object' ? (msg.rect as AnchorRect) : null,
      };
      updateFloatingCowork();
      break;
    case 'position':
      state.hash = String(msg.hash || '');
      state.scrolls = Array.isArray(msg.scrolls) ? msg.scrolls : [];
      persist();
      break;
    case 'dragging':
      showHint(strings.dropHint || '', 1500);
      break;
    case 'imageSelected':
      selectedImage = typeof msg.imageId === 'string' ? msg.imageId : null;
      updateToolbar();
      break;
    case 'replaceImage':
      if (typeof msg.imageId === 'string') vscode.postMessage({ type: 'pickImage', imageId: msg.imageId });
      break;
    case 'dropImage':
      vscode.postMessage({ type: 'dropImage', imageId: msg.imageId, uris: msg.uris });
      break;
    case 'resync':
      vscode.postMessage({ type: 'resync' });
      break;
    case 'flushed': {
      const done = flushWaiters.get(Number(msg.token));
      done?.();
      break;
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped postMessage payload
function onHostMessage(msg: Record<string, any>): void {
  switch (msg.type) {
    case 'init':
      frameW = Number(msg.frameWidth) || frameW;
      frameH = Number(msg.frameHeight) || frameH;
      frameOrigin = String(msg.origin || '');
      applyStrings(msg.strings || {}, msg.language);
      applyTint(String(msg.filename || ''));
      layout();
      break;
    case 'setLanguage':
      applyStrings(msg.strings || {}, msg.language);
      if (floatingBtn) floatingBtn.title = strings.coworkSelectionTitle || '';
      break;
    case 'render': {
      const wasReview = review;
      review = !!msg.review && !!msg.beforeUrl;
      if (review && !wasReview) state.view = 'after';
      hideBanner();
      if (Number(msg.gen) !== slots.after.gen) {
        selection = { text: '', label: '', lines: null, kind: null, rect: null };
        updateFloatingCowork();
      }
      loadFrame('after', msg.url, Number(msg.gen), msg.map);
      loadFrame('before', review ? msg.beforeUrl : null, Number(msg.gen), msg.beforeMap);
      updateToolbar();
      layout();
      break;
    }
    case 'map':
      if (Number(msg.gen) === slots.after.gen) {
        slots.after.map = msg.map;
        toBridge('after', { type: 'map', gen: msg.gen, map: msg.map });
      }
      break;
    case 'ack':
      toBridge('after', { type: 'ack', blockId: msg.blockId, reqId: msg.reqId, nodeMap: msg.nodeMap, hash: msg.hash });
      break;
    case 'imageSrc':
      toBridge('after', { type: 'imageSrc', imageId: msg.imageId, src: msg.src });
      break;
    case 'banner':
      if (msg.kind === 'external') showBanner(strings.bannerExternal || '', true);
      else if (msg.kind === 'conflict') showBanner(strings.bannerConflict || '', false, 8000);
      break;
    case 'presentState':
      applyPresent(!!msg.on);
      break;
    case 'scrollToAnchor':
      break;
    case 'focus':
      if (slots.after.ready) focusFrame();
      break;
  }
}

// ---------------------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------------------

let bannerTimer: ReturnType<typeof setTimeout> | null = null;
function showBanner(text: string, withAction: boolean, autoHideMs = 0): void {
  const banner = $('cw-banner');
  $('cw-banner-text').textContent = text;
  $('cw-banner-action').hidden = !withAction;
  banner.hidden = false;
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = autoHideMs ? setTimeout(hideBanner, autoHideMs) : null;
  layout();
}

function hideBanner(): void {
  const banner = $('cw-banner');
  if (banner.hidden) return;
  banner.hidden = true;
  layout();
}

$('cw-banner-action').addEventListener('click', async () => {
  await flushBridge('endEditing');
  hideBanner();
  vscode.postMessage({ type: 'resync' });
});

// ---------------------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------------------

function setPressed(id: string, on: boolean): void {
  const el = $(id);
  el.classList.toggle('is-active', on);
  el.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function updateToolbar(): void {
  toolbar.dataset.mode = review ? 'review' : 'edit';
  document.querySelectorAll<HTMLElement>('.cw-review-group').forEach((g) => (g.hidden = !review));
  const canEdit = !review;
  setPressed('btn-mode-edit', canEdit && state.mode === 'edit');
  setPressed('btn-mode-interact', !canEdit || state.mode === 'interact');
  ($('btn-mode-edit') as HTMLButtonElement).disabled = !canEdit;
  if (!canEdit) $('btn-mode-edit').title = strings.reviewEditHint || '';
  else $('btn-mode-edit').title = strings.modeEdit || '';
  for (const kind of ['bold', 'italic', 'strike'] as const) {
    const btn = $<HTMLButtonElement>(`btn-${kind}`);
    const st = canEdit && state.mode === 'edit' ? format[kind] : 'disabled';
    btn.disabled = st === 'disabled';
    btn.classList.toggle('is-active', st === 'on');
    btn.title = st === 'disabled' ? (editing ? strings.formatDisabled : strings.formatNoText) || '' : strings[kind] || '';
  }
  const img = $<HTMLButtonElement>('btn-replace-image');
  img.disabled = !(canEdit && state.mode === 'edit' && selectedImage);
  img.title = (img.disabled ? strings.replaceImageNone : strings.replaceImage) || '';
  setPressed('btn-view-after', state.view === 'after');
  setPressed('btn-view-before', state.view === 'before');
  setPressed('btn-view-split', state.view === 'split');
}

// Toolbar buttons must not take focus from the deck (the caret and selection stay there).
toolbar.addEventListener('mousedown', (e) => {
  if ((e.target as Element).closest('button')) e.preventDefault();
});

function setMode(mode: 'edit' | 'interact'): void {
  state.mode = mode;
  persist();
  sendMode();
  updateToolbar();
}

$('btn-mode-edit').addEventListener('click', () => setMode('edit'));
$('btn-mode-interact').addEventListener('click', () => setMode('interact'));
for (const kind of ['bold', 'italic', 'strike'] as const) {
  $(`btn-${kind}`).addEventListener('click', () => toBridge('after', { type: 'format', kind }));
}
$('btn-replace-image').addEventListener('click', () => {
  if (selectedImage) vscode.postMessage({ type: 'pickImage', imageId: selectedImage });
});
$('btn-open-browser').addEventListener('click', async () => {
  await flushBridge();
  vscode.postMessage({ type: 'openInBrowser' });
});
$('btn-present').addEventListener('click', () => setPresent(true));
$('btn-exit-present').addEventListener('click', () => setPresent(false));

function setView(view: View): void {
  state.view = view;
  persist();
  updateToolbar();
  layout();
}
$('btn-view-after').addEventListener('click', () => setView('after'));
$('btn-view-before').addEventListener('click', () => setView('before'));
$('btn-view-split').addEventListener('click', () => setView('split'));
$('btn-code-changes').addEventListener('click', () => vscode.postMessage({ type: 'showCodeChanges' }));
$('btn-ai-accept').addEventListener('click', () => vscode.postMessage({ type: 'acceptAiEdits' }));
$('btn-ai-reject').addEventListener('click', () => vscode.postMessage({ type: 'rejectAiEdits' }));

// ---------------------------------------------------------------------------------------
// Cowork: toolbar button and the floating button next to the selected text / clicked box
// (shared core with the Markdown editor: src/cowork/request.ts, ./coworkButton.ts)
// ---------------------------------------------------------------------------------------

/** What Cowork is about right now: the selection's lines and a `Regarding "...":` prompt. */
function currentCoworkRequest(): CoworkRequest {
  const lines = selection.lines;
  if (!lines) return {};
  return {
    startLine: lines[0],
    endLine: lines[1],
    prompt: selectionPrompt(selection.text || selection.label, strings.promptSelection) || undefined,
  };
}

async function sendCowork(): Promise<void> {
  const req = currentCoworkRequest();
  dismissedAnchor = anchorKey();
  hideFloatingCoworkButton(floatingBtn);
  await flushBridge();
  vscode.postMessage(coworkMessage(req));
}

$('btn-cowork').addEventListener('click', () => void sendCowork());

let floatingBtn: HTMLButtonElement | null = null;
/** The anchor the user just sent or dismissed (Esc): the button stays away until it changes. */
let dismissedAnchor = '';
const anchorKey = () => (selection.kind ? `${selection.kind}|${selection.lines?.join('-')}|${selection.text}|${selection.label}` : '');

/** Converts the anchor from deck pixels to this webview's viewport; null when it is out of view. */
function anchorOnScreen(rect: AnchorRect): AnchorRect | null {
  const frame = slots.after.frame;
  const clip = (frame.parentElement as HTMLElement).getBoundingClientRect();
  const box = frame.getBoundingClientRect();
  if (!box.width || !clip.width) return null;
  const scale = box.width / frameW;
  const r = {
    top: box.top + rect.top * scale,
    bottom: box.top + rect.bottom * scale,
    left: box.left + rect.left * scale,
    right: box.left + rect.right * scale,
  };
  if (r.bottom < clip.top || r.top > clip.bottom || r.right < clip.left || r.left > clip.right) return null;
  return {
    top: Math.max(r.top, clip.top),
    bottom: Math.min(r.bottom, clip.bottom),
    left: Math.max(r.left, clip.left),
    right: Math.min(r.right, clip.right),
  };
}

function updateFloatingCowork(): void {
  const key = anchorKey();
  if (key !== dismissedAnchor) dismissedAnchor = '';
  const visible = !presenting && !slots.after.box.hidden && !!selection.rect && !!selection.lines && !!key && key !== dismissedAnchor;
  const onScreen = visible ? anchorOnScreen(selection.rect!) : null;
  if (!onScreen) {
    hideFloatingCoworkButton(floatingBtn);
    return;
  }
  floatingBtn = ensureFloatingCoworkButton({
    id: 'btn-selection-cowork',
    title: strings.coworkSelectionTitle || '',
    onClick: () => void sendCowork(),
  });
  if (floatingBtn) positionFloatingCoworkButton(floatingBtn, onScreen);
}

// ---------------------------------------------------------------------------------------
// Present mode
// ---------------------------------------------------------------------------------------

function setPresent(on: boolean): void {
  if (on) void flushBridge('endEditing');
  vscode.postMessage({ type: 'present', on });
  applyPresent(on);
}

function applyPresent(on: boolean): void {
  if (presenting === on) return;
  presenting = on;
  document.body.classList.toggle('is-presenting', on);
  $('btn-exit-present').hidden = !on;
  if (on && review) setView('after');
  sendMode();
  layout();
  if (on) setTimeout(focusFrame, 50);
}

// ---------------------------------------------------------------------------------------
// Keyboard (focus in the editor chrome, not in the deck)
// ---------------------------------------------------------------------------------------

window.addEventListener('keydown', (e) => {
  if (!e.isTrusted) return;
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (mod && !e.altKey && (key === 'z' || key === 'y')) {
    e.preventDefault();
    vscode.postMessage({ type: key === 'y' || e.shiftKey ? 'redo' : 'undo' });
    return;
  }
  if (e.key === 'Escape' && presenting) {
    e.preventDefault();
    setPresent(false);
    return;
  }
  if (e.key === 'Escape' && selection.kind) {
    dismissedAnchor = anchorKey();
    updateFloatingCowork();
  }
});

// The deck frame is dropped while the tab is hidden: remember the position on the way out.
window.addEventListener('pagehide', persist);

updateToolbar();
layout();
vscode.postMessage({ type: 'ready' });
