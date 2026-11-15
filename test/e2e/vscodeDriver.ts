/* eslint-disable */
/**
 * Drives a real, installed VS Code for end-to-end tests.
 *
 * - Throwaway --user-data-dir / --extensions-dir: the user's own profile, settings and
 *   windows are never touched.
 * - Loads this repository as a development extension (dist/ must be built).
 * - Renderer (workbench + editor webviews) is driven with Playwright over CDP, using real
 *   Chromium mouse and keyboard input.
 * - Workbench commands (open file, split, switch tab, read document text) run inside the
 *   extension host through the Node inspector, so they never depend on keyboard focus.
 */
import { spawn, ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { chromium, Browser, Frame, Page } from 'playwright-core';

export const REPO_ROOT = path.resolve(__dirname, '..', '..');
export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

export function findVSCodeExecutable(): string {
  const fromEnv = process.env.VSCODE_PATH;
  if (fromEnv) return fromEnv;
  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
          '/Applications/Visual Studio Code.app/Contents/MacOS/Electron',
          path.join(os.homedir(), 'Applications/Visual Studio Code.app/Contents/MacOS/Code'),
        ]
      : process.platform === 'win32'
        ? [path.join(process.env.LOCALAPPDATA || '', 'Programs/Microsoft VS Code/Code.exe')]
        : ['/usr/share/code/code', '/usr/bin/code'];
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) throw new Error('VS Code not found. Set VSCODE_PATH to the VS Code executable.');
  return found;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

export async function waitFor<T>(
  fn: () => Promise<T | undefined | null | false>,
  timeoutMs: number,
  what: string
): Promise<T> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v as T;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${what}${lastErr ? `: ${String(lastErr)}` : ''}`);
}

/** Minimal Chrome DevTools Protocol client for the extension host's Node inspector. */
class NodeInspector {
  private ws!: WebSocket;
  private id = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

  async connect(port: number): Promise<void> {
    const url = await waitFor(
      async () => {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        const list = (await res.json()) as { webSocketDebuggerUrl: string }[];
        return list[0]?.webSocketDebuggerUrl;
      },
      30000,
      'extension host inspector'
    );
    this.ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(e);
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
      }
    };
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  close(): void {
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
  }
}

export interface CaretInfo {
  /** 1-based source line of the block / list item containing the caret, or null. */
  line: number | null;
  blockType: string | null;
  /** Own text of that line (trimmed, max 80 chars). */
  text: string;
  inEditor: boolean;
  collapsed: boolean;
  /** Tag of the selection's anchor element (e.g. SPAN, P, LI, UL). */
  anchorTag: string;
}

/** Runs inside an editor webview frame: describes where the caret is. */
export function caretProbe(): CaretInfo {
  const sel = window.getSelection();
  const editor = document.getElementById('editor');
  if (!sel || sel.rangeCount === 0 || !editor) {
    return { line: null, blockType: null, text: '', inEditor: false, collapsed: true, anchorTag: '' };
  }
  const node = sel.anchorNode;
  const inEditor = !!node && editor.contains(node);
  let el: Element | null = node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null;
  if (node && node.nodeType === 1) {
    const child = node.childNodes[sel.anchorOffset];
    if (child && child.nodeType === 1) el = child as Element;
  }
  const item = el ? el.closest('li[data-line], [data-start-line]') : null;
  let line: number | null = null;
  let blockType: string | null = null;
  let text = '';
  if (item) {
    const l = item.getAttribute('data-line') ?? item.getAttribute('data-start-line');
    line = l === null ? null : Number(l);
    blockType = item.tagName === 'LI' ? 'list_item' : item.getAttribute('data-block-type');
    const own =
      item.tagName === 'LI' ? (item.querySelector(':scope > .task-content') || item).textContent : item.textContent;
    text = (own || '').trim().slice(0, 80);
  }
  const anchorTag = node ? (node.nodeType === 1 ? (node as Element).tagName : node.parentElement?.tagName || '') : '';
  return { line, blockType, text, inEditor, collapsed: sel.isCollapsed, anchorTag };
}

export interface LaunchOptions {
  settings?: Record<string, unknown>;
}

export class VSCodeSession {
  private proc?: ChildProcess;
  private browser?: Browser;
  private inspector = new NodeInspector();
  page!: Page;
  readonly tmpRoot: string;
  readonly workspaceDir: string;
  private stderr = '';
  readonly consoleErrors: string[] = [];

  constructor() {
    this.tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cowork-e2e-'));
    this.workspaceDir = path.join(this.tmpRoot, 'workspace');
    fs.mkdirSync(this.workspaceDir, { recursive: true });
  }

  async launch(opts: LaunchOptions = {}): Promise<void> {
    this.lastLaunchOptions = opts;
    if (!fs.existsSync(path.join(REPO_ROOT, 'dist', 'extension.js'))) {
      throw new Error('dist/extension.js missing: run `npm run compile` first.');
    }
    const userData = path.join(this.tmpRoot, 'user-data');
    fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
    fs.writeFileSync(
      path.join(userData, 'User', 'settings.json'),
      JSON.stringify(
        {
          'workbench.startupEditor': 'none',
          'window.restoreWindows': 'none',
          'security.workspace.trust.enabled': false,
          'update.mode': 'none',
          'extensions.autoUpdate': false,
          'extensions.autoCheckUpdates': false,
          'telemetry.telemetryLevel': 'off',
          'workbench.tips.enabled': false,
          'chat.commandCenter.enabled': false,
          'workbench.secondarySideBar.defaultVisibility': 'hidden',
          'agentCowork.showWelcomeOnStartup': false,
          ...opts.settings,
        },
        null,
        2
      )
    );
    const cdpPort = await freePort();
    const inspectPort = await freePort();
    const args = [
      `--user-data-dir=${userData}`,
      `--extensions-dir=${path.join(this.tmpRoot, 'extensions')}`,
      `--extensionDevelopmentPath=${REPO_ROOT}`,
      `--remote-debugging-port=${cdpPort}`,
      `--inspect-extensions=${inspectPort}`,
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-telemetry',
      '--disable-updates',
      '--new-window',
      this.workspaceDir,
    ];
    const env: NodeJS.ProcessEnv = { ...process.env, AGENT_COWORK_E2E: '1' };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.VSCODE_IPC_HOOK_CLI;
    delete env.VSCODE_PID;
    delete env.VSCODE_CWD;
    this.proc = spawn(findVSCodeExecutable(), args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc.stderr?.on('data', (d) => (this.stderr += d.toString()));
    this.proc.stdout?.on('data', (d) => (this.stderr += d.toString()));

    this.browser = await waitFor(
      async () => chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`),
      30000,
      'VS Code DevTools endpoint'
    );
    this.page = await waitFor(
      async () => {
        for (const ctx of this.browser!.contexts()) {
          for (const p of ctx.pages()) {
            if (p.url().includes('workbench') && (await p.$('.monaco-workbench'))) return p;
          }
        }
        return null;
      },
      30000,
      'workbench window'
    );
    await this.page.waitForSelector('.monaco-workbench .part.statusbar', { timeout: 30000 });
    // Behave as if the window always had OS focus, so tests also work while other apps are in front.
    try {
      const cdp = await this.page.context().newCDPSession(this.page);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    } catch {
      /* optional */
    }
    // Errors raised inside our editor webviews (VS Code itself logs plenty of unrelated noise).
    this.page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const url = msg.location()?.url || '';
      if (url.startsWith('vscode-webview://') || /agent.?cowork/i.test(msg.text())) {
        this.consoleErrors.push(`${msg.text()} @ ${url.slice(-60)}`);
      }
    });
    this.page.on('pageerror', (err) => {
      if (/vscode-webview|markdownEditor/.test(err.stack || '')) this.consoleErrors.push(`pageerror: ${err.message}`);
    });

    await this.inspector.connect(inspectPort);
    await waitFor(
      async () => this.host<boolean>('return true', { requireHook: true }).catch(() => false),
      30000,
      'Agent Cowork extension activation'
    );
  }

  /**
   * Evaluates an async function body inside the extension host. `vscode` and `context`
   * are in scope. The return value must be JSON-serialisable.
   */
  async host<T = unknown>(body: string, opts: { requireHook?: boolean } = {}): Promise<T> {
    const expr = `(async () => {
      const hook = globalThis.__agentCoworkE2E;
      if (!hook) { ${opts.requireHook ? "throw new Error('e2e hook not installed')" : 'return JSON.stringify(null)'} }
      const { vscode, context } = hook;
      const __r = await (async () => { ${body} })();
      return JSON.stringify(__r === undefined ? null : __r);
    })()`;
    const res = await Promise.race([
      this.inspector.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`host eval timed out (modal dialog?): ${body.trim().slice(0, 120)}`)), 20000)
      ),
    ]);
    if (res.exceptionDetails) {
      throw new Error(`host eval failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return JSON.parse(res.result.value) as T;
  }

  async command(id: string, ...args: unknown[]): Promise<void> {
    await this.host(`await vscode.commands.executeCommand(${JSON.stringify(id)}, ...${JSON.stringify(args)});`);
  }

  pathOf(name: string): string {
    return path.join(this.workspaceDir, name);
  }

  /** Writes a file into the test workspace and returns its absolute path. */
  writeFile(name: string, content: string): string {
    const p = this.pathOf(name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
    return p;
  }

  readFile(name: string): string {
    return fs.readFileSync(this.pathOf(name), 'utf8');
  }

  /**
   * Opens a workspace file in the Agent Cowork editor and returns its frame.
   * column: 1, 2, ... or 'beside'. preserveFocus keeps focus where it is (like a single
   * click in the explorer).
   */
  async openFile(
    name: string,
    opts: { column?: number | 'beside'; preserveFocus?: boolean } = {}
  ): Promise<Frame> {
    const col = opts.column === 'beside' ? 'vscode.ViewColumn.Beside' : String(opts.column ?? 'vscode.ViewColumn.Active');
    await this.host(`
      const uri = vscode.Uri.file(${JSON.stringify(this.pathOf(name))});
      await vscode.commands.executeCommand('vscode.openWith', uri, 'agentCowork.markdownEditor',
        { viewColumn: ${col}, preserveFocus: ${opts.preserveFocus ? 'true' : 'false'}, preview: false });
    `);
    return this.editorFrame(name);
  }

  /** In-memory text of the open document (what VS Code will save). */
  async documentText(name: string): Promise<string> {
    return this.host<string>(`
      const p = ${JSON.stringify(this.pathOf(name))};
      const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === p);
      return doc ? doc.getText() : null;
    `);
  }

  async isDirty(name: string): Promise<boolean> {
    return this.host<boolean>(`
      const p = ${JSON.stringify(this.pathOf(name))};
      const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === p);
      return !!doc && doc.isDirty;
    `);
  }

  /** Waits until VS Code's in-memory document satisfies the predicate. */
  async waitForDocument(name: string, pred: (text: string) => boolean, timeoutMs = 5000): Promise<string> {
    return waitFor(
      async () => {
        const t = await this.documentText(name);
        return t !== null && pred(t) ? t : null;
      },
      timeoutMs,
      `document ${name} to match`
    );
  }

  /**
   * Waits until pending edits have reached VS Code: the webview debounces edits (250 ms) and the
   * host applies them asynchronously, so read the document only once it stops changing.
   */
  async settle(name: string, timeoutMs = 4000): Promise<string> {
    await this.page.waitForTimeout(350);
    let prev = await this.documentText(name);
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      await this.page.waitForTimeout(200);
      const cur = await this.documentText(name);
      if (cur === prev) return cur ?? '';
      prev = cur;
    }
    return prev ?? '';
  }

  /** Finds the visible editor frame for the given file (the active one if several). */
  async editorFrame(name: string, timeoutMs = 20000): Promise<Frame> {
    const base = path.basename(name);
    return waitFor(
      async () => {
        const frames = await this.editorFrames();
        const match = frames.filter((f) => f.file === base && f.visible && f.blocks > 0);
        return match.length ? match[match.length - 1].frame : null;
      },
      timeoutMs,
      `editor frame for ${base}`
    );
  }

  /** All live Agent Cowork editor frames, left to right. */
  async editorFrames(): Promise<{ frame: Frame; file: string; x: number; visible: boolean; blocks: number }[]> {
    const out: { frame: Frame; file: string; x: number; visible: boolean; blocks: number }[] = [];
    for (const f of this.page.frames()) {
      if (f.isDetached()) continue;
      try {
        // tsx/esbuild (keepNames) injects __name() into functions passed to evaluate().
        await f.evaluate('window.__name = window.__name || ((fn) => fn)');
        const info = await f.evaluate(() => ({
          has: !!document.getElementById('editor'),
          file: document.documentElement.dataset.coworkFile || '',
          visible: document.visibilityState === 'visible',
          blocks: document.querySelectorAll('#editor > *').length,
        }));
        if (!info.has) continue;
        const bb = await (await f.frameElement()).boundingBox();
        out.push({
          frame: f,
          file: info.file,
          x: bb ? bb.x : -1,
          visible: info.visible && !!bb && bb.width > 0,
          blocks: info.blocks,
        });
      } catch {
        /* frame navigating */
      }
    }
    return out.sort((a, b) => a.x - b.x);
  }

  async caret(frame: Frame): Promise<CaretInfo> {
    return frame.evaluate(caretProbe);
  }

  async scrollTop(frame: Frame): Promise<number> {
    return frame.evaluate(() => {
      const vp = document.querySelector('.document-viewport') as HTMLElement | null;
      return vp ? vp.scrollTop : document.scrollingElement?.scrollTop || 0;
    });
  }

  /** Source lines (1-based) of every block and list item, in document order. */
  async lines(
    frame: Frame
  ): Promise<
    { line: number; kind: string; text: string; depth: number; empty: boolean; afterWidget: boolean; compound: boolean }[]
  > {
    return frame.evaluate(() =>
      Array.from(document.querySelectorAll('#editor li[data-line], #editor > [data-start-line]')).map((el) => {
        const isLi = el.tagName === 'LI';
        const own = isLi ? (el.querySelector(':scope > .task-content') || el) : el;
        let depth = 0;
        for (let p = el.parentElement; p && p.id !== 'editor'; p = p.parentElement) if (p.tagName === 'LI') depth++;
        const text = (own.textContent || '').trim();
        let block: Element | null = el;
        while (block && block.parentElement && block.parentElement.id !== 'editor') block = block.parentElement;
        const isFirstInBlock = !isLi || block?.querySelector('li') === el;
        const prev = block?.previousElementSibling;
        return {
          compound: !isLi && !!el.querySelector('[data-start-line], li[data-line]') && !el.matches('ul, ol'),
          afterWidget: !!(isFirstInBlock && prev && prev.classList.contains('widget-block')),
          line: Number(el.getAttribute('data-line') ?? el.getAttribute('data-start-line')),
          kind: isLi ? (el.classList.contains('task-item') ? 'task' : 'list_item') : el.getAttribute('data-block-type') || '?',
          text: text.slice(0, 60),
          depth,
          empty: text.replace(/[​ ]/g, '').length === 0,
        };
      })
    );
  }

  /** Clicks the block / list item at a source line: at the end of its text, its start, or right of it. */
  async clickLine(frame: Frame, line: number, where: 'end' | 'start' | 'margin' = 'end'): Promise<void> {
    await this.waitForStableFrame(frame);
    const pt = await frame.evaluate(
      ({ line, where }) => {
        // Prefer the list item: a list block shares data-start-line with its first item.
        const node =
          document.querySelector(`#editor li[data-line="${line}"]`) ||
          document.querySelector(`#editor [data-start-line="${line}"]:not(ul):not(ol)`) ||
          document.querySelector(`#editor [data-start-line="${line}"]`);
        if (!node) return null;
        // Widget containers (quote, table, ...) hold UI buttons; aim at the editable content.
        const inner = node.classList.contains('editor-block-container')
          ? node.querySelector('[contenteditable="true"] p, [contenteditable="true"]')
          : null;
        const target = (node.tagName === 'LI' ? node.querySelector(':scope > .task-content') : null) || inner || node;
        const r = document.createRange();
        r.selectNodeContents(target);
        // A plain list item's own text ends where its nested list begins.
        const nested = target.tagName === 'LI' ? target.querySelector(':scope > ul, :scope > ol') : null;
        if (nested) r.setEndBefore(nested);
        // Scroll by the line's own text (a parent item with many children can be taller than the view).
        const own = r.getBoundingClientRect().height ? r.getBoundingClientRect() : target.getBoundingClientRect();
        if (own.top < 40 || own.bottom > window.innerHeight - 40) {
          const vp = document.querySelector('.document-viewport') as HTMLElement | null;
          const delta = own.top - window.innerHeight / 2;
          if (vp) vp.scrollTop += delta;
          else window.scrollBy(0, delta);
        }
        let rects = Array.from(r.getClientRects()).filter((b) => b.width > 0 || b.height > 0) as DOMRect[];
        if (!rects.length) rects = [target.getBoundingClientRect()];
        const first = rects[0];
        const last = rects[rects.length - 1];
        if (where === 'start') return { x: first.left + 1, y: first.top + first.height / 2 };
        if (where === 'margin') {
          const ed = document.getElementById('editor')!.getBoundingClientRect();
          return { x: Math.min(ed.right - 8, last.right + 150), y: last.top + last.height / 2 };
        }
        return { x: Math.max(first.left + 1, last.right - 1), y: last.top + last.height / 2 };
      },
      { line, where }
    );
    if (!pt) throw new Error(`No block at line ${line}`);
    const [x, y] = await this.toPage(frame, pt.x, pt.y);
    await this.clickInFrame(frame, x, y);
  }

  /** Clicks lost because Chromium routed them to the outer <iframe> (see waitForHitTestable). */
  lostClicks = 0;

  /**
   * Clicks at page coordinates inside an editor frame and verifies the editor document
   * actually received the mousedown; retries a lost click (counted in lostClicks).
   */
  async clickInFrame(frame: Frame, x: number, y: number): Promise<void> {
    const box = await (await frame.frameElement()).boundingBox();
    if (!box || x < box.x || y < box.y || x > box.x + box.width || y > box.y + box.height) {
      throw new Error(`click target (${Math.round(x)}, ${Math.round(y)}) is outside the editor frame`);
    }
    await frame.evaluate(
      "window.__coworkDown = 0; if (!window.__coworkDownInstalled) { window.__coworkDownInstalled = true; window.addEventListener('mousedown', () => { window.__coworkDown++; }, true); }"
    );
    for (let attempt = 0; attempt < 4; attempt++) {
      await this.waitForHitTestable(frame, x, y);
      await this.page.mouse.click(x, y);
      await this.page.waitForTimeout(30);
      if (((await frame.evaluate('window.__coworkDown')) as number) > 0) return;
      this.lostClicks++;
      await this.page.waitForTimeout(150);
    }
    const covering = await this.page.evaluate(
      ([x, y]) => {
        const el = document.elementFromPoint(x, y) as HTMLElement | null;
        return el ? `${el.tagName}.${String(el.className).slice(0, 100)}` : 'nothing';
      },
      [x, y]
    );
    throw new Error(`click never reached the editor frame at (${Math.round(x)}, ${Math.round(y)}); topmost element: ${covering}`);
  }

  /**
   * Right after an editor frame becomes visible, Chromium can route mouse input to the outer
   * <iframe> element instead of the editor document (the click is lost). Real users hit this
   * too, but it is a VS Code / Chromium timing issue, not editor logic, so tests wait until
   * the editor document receives pointer events before clicking.
   */
  async waitForHitTestable(frame: Frame, x: number, y: number, timeoutMs = 3000): Promise<void> {
    await frame.evaluate(
      "window.__coworkHover = 0; if (!window.__coworkHoverInstalled) { window.__coworkHoverInstalled = true; window.addEventListener('mousemove', () => { window.__coworkHover++; }, true); }"
    );
    const start = Date.now();
    let dx = 0;
    while (Date.now() - start < timeoutMs) {
      dx = dx === 0 ? 1 : 0;
      await this.page.mouse.move(x + dx, y);
      await this.page.waitForTimeout(40);
      if (((await frame.evaluate('window.__coworkHover')) as number) > 0) return;
    }
  }

  /** Converts frame-local client coordinates to page coordinates. */
  async toPage(frame: Frame, x: number, y: number): Promise<[number, number]> {
    // The webview can have a different zoom than the workbench (window.zoomLevel), so scale
    // frame CSS pixels by the ratio of the iframe's on-page size to its own viewport size.
    const fb = (await (await frame.frameElement()).boundingBox())!;
    const inner = (await frame.evaluate('[window.innerWidth, window.innerHeight]')) as [number, number];
    const sx = inner[0] ? fb.width / inner[0] : 1;
    const sy = inner[1] ? fb.height / inner[1] : 1;
    return [fb.x + x * sx, fb.y + y * sy];
  }

  /** Waits until the frame's position and size stop changing (editor groups animate/relayout). */
  async waitForStableFrame(frame: Frame, timeoutMs = 3000): Promise<void> {
    const el = await frame.frameElement();
    let prev = '';
    let stableSince = 0;
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const bb = await el.boundingBox();
      const key = bb ? `${Math.round(bb.x)},${Math.round(bb.y)},${Math.round(bb.width)},${Math.round(bb.height)}` : '';
      if (key && key === prev) {
        if (!stableSince) stableSince = Date.now();
        if (Date.now() - stableSince >= 250) return;
      } else {
        stableSince = 0;
        prev = key;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async press(key: string, times = 1): Promise<void> {
    for (let i = 0; i < times; i++) await this.page.keyboard.press(key);
  }

  async type(text: string): Promise<void> {
    await this.page.keyboard.type(text);
  }

  /**
   * Counts full re-renders of the canvas (most top-level blocks replaced at once) from now on.
   */
  async watchRebuilds(frame: Frame): Promise<void> {
    await frame.evaluate(() => {
      const w = window as any;
      w.__coworkRebuilds = [];
      if (w.__coworkRebuildObserver) return;
      const editor = document.getElementById('editor')!;
      w.__coworkRebuildObserver = new MutationObserver((muts) => {
        let removed = 0;
        for (const m of muts) removed += m.removedNodes.length;
        if (removed >= Math.max(3, editor.children.length * 0.5)) w.__coworkRebuilds.push(Math.round(performance.now()));
      });
      w.__coworkRebuildObserver.observe(editor, { childList: true });
    });
  }

  async rebuildCount(frame: Frame): Promise<number> {
    return frame.evaluate(() => ((window as any).__coworkRebuilds || []).length);
  }

  async screenshot(file: string): Promise<void> {
    await this.page.screenshot({ path: file });
  }

  /** Closes all editors without saving prompts (documents are auto-saved or reverted). */
  async closeAllEditors(): Promise<void> {
    await this.host(`
      await vscode.workspace.saveAll(false);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    `);
    await this.page.waitForTimeout(300);
  }

  /** Closes everything, writes `content` to `name` and opens it fresh in the Agent Cowork editor. */
  async freshDocument(
    name: string,
    content: string,
    opts: { column?: number | 'beside'; preserveFocus?: boolean } = {}
  ): Promise<Frame> {
    // Save first: closing a dirty editor would open a modal "Save changes?" dialog.
    await this.host(`
      await vscode.workspace.saveAll(false);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.commands.executeCommand('workbench.action.editorLayoutSingle');
    `);
    this.writeFile(name, content);
    await this.page.waitForTimeout(150);
    const frame = await this.openFile(name, opts);
    await this.waitForDocument(name, (t) => t === content, 5000).catch(() => {
      /* VS Code may still hold a stale copy; the caller's assertions will show it */
    });
    await this.page.waitForTimeout(250);
    return frame;
  }

  /** Window losses seen during the run (VS Code occasionally drops/reloads the window). */
  readonly windowLosses: string[] = [];

  /**
   * Makes sure a workbench window is attached: reattaches after a window reload, or relaunches
   * VS Code if the window is gone. Called before every test by test/e2e/setup.ts.
   */
  async ensureAlive(): Promise<void> {
    if (this.page && !this.page.isClosed() && this.proc && this.proc.exitCode === null) {
      try {
        await this.page.evaluate('1');
        return;
      } catch {
        /* fall through */
      }
    }
    const tail = this.stderr.split('\n').filter((l) => /error|crash|exit|gone/i.test(l)).slice(-5).join(' | ');
    this.windowLosses.push(`exit=${this.proc?.exitCode ?? 'running'} ${tail}`.slice(0, 400));
    // Window reloaded? Look for a new workbench page in the same browser.
    if (this.browser?.isConnected() && this.proc?.exitCode === null) {
      for (let i = 0; i < 40; i++) {
        for (const ctx of this.browser.contexts()) {
          for (const p of ctx.pages()) {
            if (!p.isClosed() && p.url().includes('workbench')) {
              this.page = p;
              await this.page.waitForSelector('.monaco-workbench .part.statusbar', { timeout: 30000 });
              return;
            }
          }
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    // Gone: relaunch with a fresh profile and workspace contents preserved.
    await this.close(true);
    this.inspector = new NodeInspector();
    await this.launch(this.lastLaunchOptions);
  }

  private lastLaunchOptions: LaunchOptions = {};

  async close(keepTmp = false): Promise<void> {
    this.inspector.close();
    try {
      await this.browser?.close();
    } catch {
      /* ignore */
    }
    if (this.proc && this.proc.exitCode === null) {
      this.proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 800));
      if (this.proc.exitCode === null) this.proc.kill('SIGKILL');
    }
    if (!process.env.KEEP_E2E_TMP && !keepTmp) {
      try {
        fs.rmSync(this.tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch {
        /* VS Code may still be flushing its profile; the OS cleans the temp dir */
      }
    }
  }

  get log(): string {
    return this.stderr;
  }
}
