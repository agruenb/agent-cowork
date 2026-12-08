import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { t, getEffectiveLanguage } from './i18n';
import { getOriginalContent, handleOpenLink, isChatSnapshotDocumentFor } from './markdownEditorProvider';
import {
  getNonce,
  importImageForDocument,
  isImagePath,
  pickImageFile,
  replaceDocumentText,
  resolveChatEdits,
} from './editorShared';
import { RenderServer } from './html/renderServer';
import { bridgeMapData, buildSourceMap, HtmlSourceMap, instrumentHtml } from './html/sourceMap';
import {
  alignEditTree,
  applyTextEdit,
  EditNode,
  patchBlockContent,
  patchBlockStyle,
  patchImageSrc,
  TextEdit,
} from './html/sourcePatch';
import { htmlEditorStrings } from './html/strings';

/**
 * The deck always gets a Full HD window (CSS pixels) and the webview scales the frame to fit,
 * so it looks the same at every editor size and in present mode.
 */
export const FRAME_WIDTH = 1920;
export const FRAME_HEIGHT = 1080;

/** Read-only text of the baseline ("Before") version, for VS Code's text diff. */
class BaselineContentProvider implements vscode.TextDocumentContentProvider {
  static readonly scheme = 'agent-cowork-baseline';
  readonly texts = new Map<string, string>();
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.emitter.event;

  uriFor(document: vscode.Uri): vscode.Uri {
    return vscode.Uri.from({ scheme: BaselineContentProvider.scheme, path: document.path, query: document.toString() });
  }

  set(document: vscode.Uri, text: string): vscode.Uri {
    const uri = this.uriFor(document);
    this.texts.set(uri.toString(), text);
    this.emitter.fire(uri);
    return uri;
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.toString()) ?? '';
  }
}

/**
 * Where the instrumented copy of a document is served (folder used as server root and the
 * document's path below it). Relative links in the deck resolve exactly as in a browser.
 */
export function serveLocation(documentPath: string, workspaceFolders: string[]): { root: string; rel: string } {
  const containing = workspaceFolders
    .filter((f) => {
      const rel = path.relative(f, documentPath);
      return !rel.startsWith('..') && !path.isAbsolute(rel);
    })
    .sort((a, b) => b.length - a.length)[0];
  const root = containing || path.dirname(documentPath);
  return { root, rel: path.relative(root, documentPath).split(path.sep).join('/') };
}

/** Maps an edit made against `renderedText` onto `currentText` when the edit lies outside what changed. */
export function rebaseEdit(renderedText: string, currentText: string, edit: TextEdit): TextEdit | null {
  if (renderedText === currentText) return edit;
  const max = Math.min(renderedText.length, currentText.length);
  let p = 0;
  while (p < max && renderedText.charCodeAt(p) === currentText.charCodeAt(p)) p++;
  let s = 0;
  while (
    s < max - p &&
    renderedText.charCodeAt(renderedText.length - 1 - s) === currentText.charCodeAt(currentText.length - 1 - s)
  ) {
    s++;
  }
  if (edit.end <= p) return edit;
  if (edit.start >= renderedText.length - s) {
    const shift = currentText.length - renderedText.length;
    return { start: edit.start + shift, end: edit.end + shift, text: edit.text };
  }
  return null;
}

/**
 * Custom editor for `*.html` / `*.htm`: renders the file in a sandboxed Full HD frame scaled to fit, lets the
 * user edit its text in place and writes minimal patches back. See
 * docs/html-presentation-implementation-plan.md.
 */
export class HtmlEditorProvider implements vscode.CustomTextEditorProvider {
  public static readonly viewType = 'agentCowork.htmlEditor';
  private static readonly activePanels = new Set<vscode.WebviewPanel>();
  private static readonly server = new RenderServer();
  private static readonly baselines = new BaselineContentProvider();
  private static bridgePath: string | null = null;

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    const provider = new HtmlEditorProvider(context);
    return vscode.Disposable.from(
      vscode.window.registerCustomEditorProvider(HtmlEditorProvider.viewType, provider, {
        // Hidden tabs drop their frame (heavy decks, video) and restore the position when shown.
        webviewOptions: { retainContextWhenHidden: false },
        supportsMultipleEditorsPerDocument: false,
      }),
      vscode.workspace.registerTextDocumentContentProvider(BaselineContentProvider.scheme, HtmlEditorProvider.baselines),
      { dispose: () => HtmlEditorProvider.server.dispose() }
    );
  }

  public static notifyLanguageChanged(): void {
    const strings = htmlEditorStrings();
    for (const panel of HtmlEditorProvider.activePanels) {
      panel.webview.postMessage({ type: 'setLanguage', language: getEffectiveLanguage(), strings });
    }
  }

  constructor(private readonly context: vscode.ExtensionContext) {}

  private async ensureServer(): Promise<string> {
    const server = HtmlEditorProvider.server;
    await server.start();
    if (!HtmlEditorProvider.bridgePath) {
      const file = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'htmlBridge.js').fsPath;
      const code = fs.readFileSync(file, 'utf8');
      HtmlEditorProvider.bridgePath = server.setAsset('bridge.js', code, 'text/javascript; charset=utf-8');
    }
    const external = await vscode.env.asExternalUri(vscode.Uri.parse(server.origin));
    return external.toString(true).replace(/\/$/, '');
  }

  public async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    const server = HtmlEditorProvider.server;
    const origin = await this.ensureServer();
    const bridgePath = HtmlEditorProvider.bridgePath!;

    const docPath = document.uri.scheme === 'file' ? document.uri.fsPath : path.join(path.sep, '__untitled__', path.basename(document.uri.path) || 'untitled.html');
    const location = serveLocation(docPath, (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath));
    const rootId = server.acquireRoot(document.uri.scheme === 'file' ? location.root : path.join(this.context.extensionUri.fsPath, '__none__'));

    HtmlEditorProvider.activePanels.add(webviewPanel);
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
        vscode.Uri.joinPath(this.context.extensionUri, 'resources'),
      ],
    };

    const initialText = document.getText();
    const initialSnapshot = await getOriginalContent(document);
    let baseline = initialSnapshot ?? initialText;
    let reviewActive = Boolean(initialSnapshot && initialSnapshot !== initialText);

    /** Source the frame shows, plus our own edits since the last render. */
    let renderText = initialText;
    let map: HtmlSourceMap = buildSourceMap(renderText);
    let gen = 0;
    /** Document text expected after our own last write (changes equal to it are ours). */
    let lastSyncedText = initialText;
    let editingBlock: string | null = null;
    let pendingExternal = false;
    let presenting = false;
    let renderTimer: ReturnType<typeof setTimeout> | null = null;
    let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const post = (msg: Record<string, unknown>) => {
      if (!disposed) void webviewPanel.webview.postMessage(msg);
    };

    const bridgeTag = (variant: 'after' | 'before', g: number) =>
      `<script src="${bridgePath}" data-cw-gen="${g}" data-cw-variant="${variant}"></script>`;

    /** Re-renders the frame(s) from the document (after external changes, on load, on resync). */
    const render = () => {
      if (renderTimer) {
        clearTimeout(renderTimer);
        renderTimer = null;
      }
      pendingExternal = false;
      renderText = document.getText();
      map = buildSourceMap(renderText);
      gen++;
      const pagePath = server.setPage(rootId, location.rel, 'after', instrumentHtml(renderText, map, { bridgeTag: bridgeTag('after', gen) }));
      let beforeUrl: string | null = null;
      let beforeMap = null;
      const normDoc = renderText.replace(/\r\n/g, '\n');
      if (reviewActive && baseline.replace(/\r\n/g, '\n') !== normDoc) {
        const bmap = buildSourceMap(baseline);
        server.setPage(rootId, location.rel, 'before', instrumentHtml(baseline, bmap, { bridgeTag: bridgeTag('before', gen) }));
        beforeUrl = `${origin}${pagePath}?cwv=before&cwr=${gen}`;
        beforeMap = bridgeMapData(bmap);
      } else {
        reviewActive = false;
        server.removePage(rootId, location.rel, 'before');
      }
      post({
        type: 'render',
        gen,
        url: `${origin}${pagePath}?cwr=${gen}`,
        beforeUrl,
        map: bridgeMapData(map),
        beforeMap,
        review: reviewActive,
      });
    };

    const scheduleRender = (delay = 300) => {
      if (renderTimer) clearTimeout(renderTimer);
      renderTimer = setTimeout(render, delay);
    };

    const sendInit = () => {
      post({
        type: 'init',
        language: getEffectiveLanguage(),
        strings: htmlEditorStrings(),
        filename: path.basename(document.uri.path),
        frameWidth: FRAME_WIDTH,
        frameHeight: FRAME_HEIGHT,
        origin,
      });
      render();
    };

    const scheduleAutoSave = () => {
      if (!vscode.workspace.getConfiguration('agentCowork').get<boolean>('autoSave', true)) return;
      if (autoSaveTimer) clearTimeout(autoSaveTimer);
      autoSaveTimer = setTimeout(() => {
        if (document.isDirty) void document.save();
      }, 1000);
    };

    /** Writes an edit computed against renderText into the document (one undo step). */
    const writeEdit = async (edit: TextEdit): Promise<boolean> => {
      const current = document.getText();
      const rebased = rebaseEdit(renderText, current, edit);
      if (!rebased) return false;
      const expected = applyTextEdit(current, rebased);
      lastSyncedText = expected;
      const wsEdit = new vscode.WorkspaceEdit();
      wsEdit.replace(
        document.uri,
        new vscode.Range(document.positionAt(rebased.start), document.positionAt(rebased.end)),
        rebased.text
      );
      const ok = await vscode.workspace.applyEdit(wsEdit);
      if (!ok) {
        lastSyncedText = current;
        return false;
      }
      renderText = applyTextEdit(renderText, edit);
      if (!reviewActive) baseline = document.getText();
      scheduleAutoSave();
      return true;
    };

    const afterOwnEdit = () => {
      map = buildSourceMap(renderText);
      post({ type: 'map', gen, map: bridgeMapData(map) });
    };

    const handleEdit = async (blockId: string, reqId: number, kids: EditNode[]) => {
      const block = map.blocks.get(blockId);
      if (!block || !Array.isArray(kids)) {
        post({ type: 'ack', blockId, reqId, nodeMap: null, hash: null });
        return;
      }
      const edit = patchBlockContent(renderText, block, kids);
      if (edit) {
        const ok = await writeEdit(edit);
        if (!ok) {
          post({ type: 'ack', blockId, reqId, nodeMap: null, hash: null });
          post({ type: 'banner', kind: 'conflict' });
          return;
        }
      }
      map = buildSourceMap(renderText);
      const next = map.blocks.get(blockId);
      const nodeMap = next ? alignEditTree(kids, next) : null;
      post({ type: 'ack', blockId, reqId, nodeMap, hash: next?.hash ?? null });
      post({ type: 'map', gen, map: bridgeMapData(map) });
    };

    const handleStyle = async (blockId: string, prop: string, value: string | null) => {
      const block = map.blocks.get(blockId);
      if (!block || !/^[a-z-]+$/.test(prop) || (value !== null && !/^[a-z-]+$/.test(value))) return;
      const edit = patchBlockStyle(renderText, block, prop, value);
      if (edit && (await writeEdit(edit))) afterOwnEdit();
    };

    const replaceImage = async (imageId: string, imageUri: vscode.Uri | undefined) => {
      const image = map.images.get(imageId);
      if (!image) return;
      let relativePath: string | undefined;
      if (imageUri) {
        if (!isImagePath(imageUri.fsPath)) {
          void vscode.window.showWarningMessage(t('Bitte eine Bilddatei verwenden (PNG, JPG, GIF, SVG, WebP).'));
          return;
        }
        relativePath = (await importImageForDocument(document, imageUri))?.relativePath;
      } else {
        relativePath = (await pickImageFile(document))?.relativePath;
      }
      if (!relativePath) return;
      const src = relativePath.split('/').map((seg) => (seg === '..' || seg === '.' ? seg : encodeURIComponent(seg))).join('/');
      if (await writeEdit(patchImageSrc(image, src))) {
        afterOwnEdit();
        post({ type: 'imageSrc', imageId, src });
      }
    };

    let savedZen: Array<[string, unknown]> | null = null;
    const zenOverrides: Array<[string, unknown]> = [
      ['centerLayout', false],
      ['showTabs', 'none'],
      ['hideStatusBar', true],
    ];
    const overrideZenSettings = async () => {
      const zen = vscode.workspace.getConfiguration('zenMode');
      savedZen = zenOverrides.map(([key]) => [key, zen.inspect(key)?.globalValue]);
      for (const [key, value] of zenOverrides) {
        try {
          await zen.update(key, value, vscode.ConfigurationTarget.Global);
        } catch {
          /* setting unknown in this VS Code */
        }
      }
    };
    const restoreZenSettings = async () => {
      if (!savedZen) return;
      const zen = vscode.workspace.getConfiguration('zenMode');
      for (const [key, value] of savedZen) {
        try {
          await zen.update(key, value, vscode.ConfigurationTarget.Global);
        } catch {
          /* ignore */
        }
      }
      savedZen = null;
    };

    const setPresenting = async (on: boolean) => {
      if (presenting === on) return;
      presenting = on;
      // Zen mode would center the editor and keep the tabs: the deck must use the whole screen.
      if (on) await overrideZenSettings();
      for (const cmd of ['workbench.action.toggleMaximizeEditorGroup', 'workbench.action.toggleZenMode']) {
        try {
          await vscode.commands.executeCommand(cmd);
        } catch {
          /* not available in this VS Code */
        }
      }
      if (!on) await restoreZenSettings();
      post({ type: 'presentState', on });
    };

    // ------------------------------------------------------------------------------------
    // Document sync
    // ------------------------------------------------------------------------------------

    const startReviewIfAny = async (): Promise<boolean> => {
      const snapshot = await getOriginalContent(document);
      if (snapshot !== null && snapshot.replace(/\r\n/g, '\n') !== document.getText().replace(/\r\n/g, '\n')) {
        reviewActive = true;
        baseline = snapshot;
        return true;
      }
      return false;
    };

    const syncDiffState = async () => {
      const snapshot = await getOriginalContent(document);
      const norm = document.getText().replace(/\r\n/g, '\n');
      if (!snapshot || snapshot.replace(/\r\n/g, '\n') === norm) {
        if (reviewActive) {
          reviewActive = false;
          baseline = document.getText();
          render();
        }
        return;
      }
      if (!reviewActive) {
        reviewActive = true;
        baseline = snapshot;
        render();
      }
    };

    const onExternalChange = async (isUndoRedo: boolean) => {
      const text = document.getText();
      if (reviewActive) {
        if (text.replace(/\r\n/g, '\n') === baseline.replace(/\r\n/g, '\n')) reviewActive = false;
      } else if (!isUndoRedo) {
        await startReviewIfAny();
      }
      if (!reviewActive) baseline = text;
      if (editingBlock) {
        // Keep the user's typing: reload once the block is left.
        pendingExternal = true;
        const block = map.blocks.get(editingBlock);
        const edit = rebaseEdit(renderText, text, { start: block?.start ?? 0, end: block?.innerEnd ?? 0, text: '' });
        post({ type: 'banner', kind: edit ? 'externalQuiet' : 'external' });
        return;
      }
      scheduleRender(isUndoRedo ? 0 : 300);
    };

    const subscriptions: vscode.Disposable[] = [];
    subscriptions.push(
      // Switching to the tab puts the keyboard straight into the deck (arrow keys navigate).
      webviewPanel.onDidChangeViewState((e) => {
        if (e.webviewPanel.active) post({ type: 'focus' });
      }),
      vscode.workspace.onDidChangeTextDocument(async (e) => {
        if (isChatSnapshotDocumentFor(e.document, document)) {
          await syncDiffState();
          return;
        }
        if (e.document.uri.toString() !== document.uri.toString() || e.contentChanges.length === 0) return;
        const text = document.getText();
        if (text === lastSyncedText) return;
        lastSyncedText = text;
        const isUndoRedo =
          e.reason === vscode.TextDocumentChangeReason.Undo || e.reason === vscode.TextDocumentChangeReason.Redo;
        await onExternalChange(isUndoRedo);
      }),
      vscode.workspace.onDidOpenTextDocument(async (opened) => {
        if (isChatSnapshotDocumentFor(opened, document)) await syncDiffState();
      }),
      vscode.workspace.onDidCloseTextDocument(async (closed) => {
        if (isChatSnapshotDocumentFor(closed, document)) await syncDiffState();
      }),
      vscode.workspace.onDidSaveTextDocument(async (saved) => {
        if (saved.uri.toString() === document.uri.toString() && reviewActive) await syncDiffState();
      })
    );

    // ------------------------------------------------------------------------------------
    // Messages from the webview (handled strictly one after another)
    // ------------------------------------------------------------------------------------

    let queue: Promise<void> = Promise.resolve();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped postMessage payload
    const handle = async (message: Record<string, any>) => {
      switch (message.type) {
        case 'ready':
          sendInit();
          break;
        case 'edit':
          if (reviewActive) {
            post({ type: 'ack', blockId: message.blockId, reqId: message.reqId, nodeMap: null, hash: null });
            break;
          }
          await handleEdit(String(message.blockId), Number(message.reqId), message.kids as EditNode[]);
          break;
        case 'style':
          if (!reviewActive) await handleStyle(String(message.blockId), String(message.prop), message.value ?? null);
          break;
        case 'editingState':
          editingBlock = typeof message.blockId === 'string' ? message.blockId : null;
          if (!editingBlock && pendingExternal) scheduleRender(0);
          break;
        case 'resync':
          scheduleRender(0);
          break;
        case 'undo':
          await vscode.commands.executeCommand('undo');
          break;
        case 'redo':
          await vscode.commands.executeCommand('redo');
          break;
        case 'save':
          if (document.isDirty) await document.save();
          break;
        case 'cowork': {
          if (document.isDirty) await document.save();
          const hasLines = typeof message.startLine === 'number' && message.startLine > 0;
          await vscode.commands.executeCommand('agent-cowork.coworkWithFile', document.uri, {
            newConversation: !hasLines,
            startLine: hasLines ? message.startLine : undefined,
            endLine: hasLines ? message.endLine : undefined,
            prompt: typeof message.prompt === 'string' ? message.prompt.slice(0, 2000) : undefined,
          });
          break;
        }
        case 'pickImage':
          if (!reviewActive && typeof message.imageId === 'string') await replaceImage(message.imageId, undefined);
          break;
        case 'dropImage': {
          if (reviewActive || typeof message.imageId !== 'string' || !Array.isArray(message.uris)) break;
          const first = (message.uris as unknown[]).map(String).find((u) => /^file:/i.test(u) || path.isAbsolute(u));
          if (!first) break;
          const uri = /^file:/i.test(first) ? vscode.Uri.parse(first) : vscode.Uri.file(first);
          await replaceImage(message.imageId, uri);
          break;
        }
        case 'openLink':
          if (typeof message.href === 'string') {
            if (document.isDirty) await document.save();
            await handleOpenLink(message.href, document, webviewPanel);
          }
          break;
        case 'openInBrowser':
          if (document.isDirty) await document.save();
          await vscode.env.openExternal(document.uri);
          break;
        case 'present':
          await setPresenting(!!message.on);
          break;
        case 'showCodeChanges': {
          const left = HtmlEditorProvider.baselines.set(document.uri, baseline);
          await vscode.commands.executeCommand(
            'vscode.diff',
            left,
            document.uri,
            t('{0} (Vorher ↔ Nachher)', path.basename(document.uri.fsPath))
          );
          break;
        }
        case 'acceptAiEdits': {
          reviewActive = false;
          baseline = document.getText();
          await resolveChatEdits(document.uri, 'accept');
          if (vscode.workspace.getConfiguration('agentCowork').get<boolean>('autoSave', true) && document.isDirty) {
            await document.save();
          }
          render();
          break;
        }
        case 'rejectAiEdits': {
          const target = baseline;
          reviewActive = false;
          await resolveChatEdits(document.uri, 'discard');
          if (document.getText() !== target) {
            lastSyncedText = target;
            await replaceDocumentText(document, target);
          }
          baseline = document.getText();
          render();
          break;
        }
      }
    };

    webviewPanel.webview.onDidReceiveMessage((message) => {
      if (!message || typeof message.type !== 'string') return;
      queue = queue.then(() => handle(message)).catch((err) => console.error('Agent Cowork (HTML):', err));
    });

    webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview, document, origin);

    webviewPanel.onDidDispose(() => {
      disposed = true;
      HtmlEditorProvider.activePanels.delete(webviewPanel);
      if (renderTimer) clearTimeout(renderTimer);
      if (autoSaveTimer) clearTimeout(autoSaveTimer);
      if (presenting) void setPresenting(false);
      server.removePage(rootId, location.rel, 'after');
      server.removePage(rootId, location.rel, 'before');
      server.releaseRoot(rootId);
      subscriptions.forEach((d) => d.dispose());
    });
  }

  private getHtmlForWebview(webview: vscode.Webview, document: vscode.TextDocument, frameOrigin: string): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'htmlEditor.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'markdownEditor.css'));
    const nonce = getNonce();
    const lang = getEffectiveLanguage();
    const s = htmlEditorStrings();
    const filename = path.basename(document.uri.path);
    const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const btn = (id: string, icon: string, key: string, extra = '') =>
      `<button id="${id}" class="tb-btn" tabindex="-1" title="${esc(s[key])}" aria-label="${esc(s[key])}" data-l10n-title="${key}" ${extra}><svg class="tb-icon"><use href="#tb-i-${icon}"/></svg></button>`;
    const modeBtn = (id: string, icon: string, key: string, labelKey: string, pressed: string) =>
      `<button id="${id}" class="tb-text-btn" tabindex="-1" title="${esc(s[key])}" data-l10n-title="${key}" aria-pressed="${pressed}"><svg class="tb-icon"><use href="#tb-i-${icon}"/></svg><span class="tb-label" data-l10n="${labelKey}">${esc(s[labelKey])}</span></button>`;
    const textBtn = (id: string, icon: string, key: string, cls: string, labelKey = key) =>
      `<button id="${id}" class="tb-text-btn ${cls}" tabindex="-1" title="${esc(s[key])}" data-l10n-title="${key}"><svg class="tb-icon"><use href="#tb-i-${icon}"/></svg><span class="tb-label" data-l10n="${labelKey}">${esc(s[labelKey])}</span></button>`;

    return `<!DOCTYPE html>
<html lang="${lang}" data-cowork-file="${esc(filename)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${webview.cspSource}; frame-src ${frameOrigin};">
  <link rel="stylesheet" href="${styleUri}">
  <title>HTML</title>
</head>
<body class="cw-html-body">
  <svg class="tb-sprite" width="0" height="0" aria-hidden="true" focusable="false">
    <defs>
      <symbol id="tb-i-bold" viewBox="0 0 16 16"><path d="M4.75 2.75h3.9a2.4 2.4 0 0 1 0 4.8h-3.9zM4.75 7.55h4.6a2.6 2.6 0 0 1 0 5.2h-4.6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></symbol>
      <symbol id="tb-i-italic" viewBox="0 0 16 16"><path d="M7 2.75h5M4 13.25h5M9.6 2.75 6.4 13.25" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></symbol>
      <symbol id="tb-i-strike" viewBox="0 0 16 16"><path d="M2.5 8h11M11.2 4.3c-.5-1-1.6-1.55-3.1-1.55-1.85 0-3.1.95-3.1 2.25 0 .55.25 1 .75 1.35M4.9 11.2c.45 1.25 1.7 2.05 3.3 2.05 1.95 0 3.25-.95 3.25-2.35 0-.35-.08-.65-.25-.95" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></symbol>
      <symbol id="tb-i-image" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.75" width="12" height="10.5" rx="1.5"/><circle cx="5.75" cy="6.25" r="1.1"/><path d="m2.5 12 3.6-3.6 2.4 2.4 2-2 3.5 3.5"/></g></symbol>
      <symbol id="tb-i-code" viewBox="0 0 16 16"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></symbol>
      <symbol id="tb-i-chat" viewBox="0 0 16 16"><path d="M2.5 3.75a1.25 1.25 0 0 1 1.25-1.25h8.5a1.25 1.25 0 0 1 1.25 1.25v5.5A1.25 1.25 0 0 1 12.25 10.5H7.25L4.25 13v-2.5h-.5A1.25 1.25 0 0 1 2.5 9.25z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></symbol>
      <symbol id="tb-i-check" viewBox="0 0 16 16"><path d="m3 8.5 3.2 3.2L13 4.75" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></symbol>
      <symbol id="tb-i-close" viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></symbol>
      <symbol id="tb-i-diff" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="12" height="12" rx="2"/><path d="M8 4.75v3.5M6.25 6.5h3.5M6.25 11h3.5"/></g></symbol>
      <symbol id="tb-i-pencil" viewBox="0 0 16 16"><path d="M10.75 2.75 13.25 5.25 5.5 13H3v-2.5zM9.25 4.25l2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></symbol>
      <symbol id="tb-i-pointer" viewBox="0 0 16 16"><path d="M3.5 2.5 12.5 8l-4 1-2 4z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></symbol>
      <symbol id="tb-i-play" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="1.75" y="2.75" width="12.5" height="8.5" rx="1.5"/><path d="M6.75 5v4l3.25-2z" fill="currentColor"/><path d="M5.5 14h5M8 11.25V14" stroke-linecap="round"/></g></symbol>
      <symbol id="tb-i-globe" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="5.75"/><path d="M2.25 8h11.5M8 2.25c1.6 1.6 2.4 3.5 2.4 5.75S9.6 12.15 8 13.75M8 2.25C6.4 3.85 5.6 5.75 5.6 8s.8 4.15 2.4 5.75"/></g></symbol>
      <symbol id="tb-i-split" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.3"><rect x="1.75" y="3" width="12.5" height="10" rx="1.5"/><path d="M8 3v10"/></g></symbol>
      <symbol id="tb-i-exit" viewBox="0 0 16 16"><path d="M6 2.75H3.75a1 1 0 0 0-1 1v8.5a1 1 0 0 0 1 1H6M10 5l3 3-3 3M13 8H6.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></symbol>
      <symbol id="tb-i-warning" viewBox="0 0 16 16"><g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M7.13 2.5a1 1 0 0 1 1.74 0l5.5 9.75a1 1 0 0 1-.87 1.5H2.5a1 1 0 0 1-.87-1.5z"/><path d="M8 6.25v3"/></g><circle cx="8" cy="11.4" r=".8" fill="currentColor"/></symbol>
    </defs>
  </svg>

  <div class="cw-html-app">
    <div class="toolbar cw-html-toolbar" role="toolbar" data-mode="edit" aria-label="${esc(s.toolbar)}" data-l10n-title="toolbar">
      <div class="tb-seg tb-edit" role="group">
        ${modeBtn('btn-mode-edit', 'pencil', 'modeEdit', 'modeEditLabel', 'true')}
        ${modeBtn('btn-mode-interact', 'pointer', 'modeInteract', 'modeInteractLabel', 'false')}
      </div>
      <div class="tb-divider tb-edit"></div>
      <div class="tb-group tb-edit">
        ${btn('btn-bold', 'bold', 'bold', 'disabled')}
        ${btn('btn-italic', 'italic', 'italic', 'disabled')}
        ${btn('btn-strike', 'strike', 'strike', 'disabled')}
      </div>
      <div class="tb-divider tb-edit"></div>
      <div class="tb-group tb-edit">
        ${btn('btn-replace-image', 'image', 'replaceImage', 'disabled')}
      </div>

      <div class="cw-review-group" hidden>
        <span class="ai-edits-stats"><svg class="tb-icon"><use href="#tb-i-diff"/></svg><span class="ai-edits-title" data-l10n="aiEdits">${esc(s.aiEdits)}</span></span>
        <div class="tb-divider"></div>
        <div class="tb-seg" role="group">
          <button id="btn-view-after" class="tb-text-btn is-active" tabindex="-1" aria-pressed="true"><span class="tb-label" data-l10n="after">${esc(s.after)}</span></button>
          <button id="btn-view-before" class="tb-text-btn" tabindex="-1" aria-pressed="false"><span class="tb-label" data-l10n="before">${esc(s.before)}</span></button>
          ${btn('btn-view-split', 'split', 'sideBySide', 'aria-pressed="false"')}
        </div>
        ${btn('btn-code-changes', 'code', 'showCodeChanges')}
      </div>

      <div class="toolbar-spacer"></div>

      <div class="cw-review-group" hidden>
        ${textBtn('btn-ai-reject', 'close', 'rejectTitle', 'tb-secondary', 'reject')}
        ${textBtn('btn-ai-accept', 'check', 'acceptTitle', 'tb-primary', 'accept')}
        <div class="tb-divider"></div>
      </div>

      <div class="tb-group">
        ${btn('btn-present', 'play', 'present')}
        ${btn('btn-open-browser', 'globe', 'openInBrowser')}
      </div>
      <div class="tb-divider"></div>
      <button id="btn-cowork" class="tb-text-btn tb-primary" tabindex="-1" title="${esc(s.coworkTitle)}" data-l10n-title="coworkTitle" aria-label="Cowork"><span class="tb-label">Cowork</span><svg class="tb-icon"><use href="#tb-i-chat"/></svg></button>
    </div>

    <div id="cw-banner" class="cw-html-banner" hidden role="status">
      <svg class="tb-icon" aria-hidden="true"><use href="#tb-i-warning"/></svg>
      <span id="cw-banner-text"></span>
      <button id="cw-banner-action" class="tb-text-btn tb-secondary" tabindex="-1"><span class="tb-label" data-l10n="reload">${esc(s.reload)}</span></button>
    </div>

    <div id="cw-stage" class="cw-html-stage">
      <div class="cw-frame-box" data-pane="after">
        <div class="cw-pane-label" data-l10n="after">${esc(s.after)}</div>
        <div class="cw-frame-clip">
          <iframe id="cw-frame-after" class="cw-frame" title="${esc(filename)}" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" allow="autoplay; clipboard-read; clipboard-write; fullscreen"></iframe>
        </div>
      </div>
      <div class="cw-frame-box" data-pane="before" hidden>
        <div class="cw-pane-label" data-l10n="before">${esc(s.before)}</div>
        <div class="cw-frame-clip">
          <iframe id="cw-frame-before" class="cw-frame" title="${esc(filename)}" sandbox="allow-scripts allow-same-origin allow-forms" allow="autoplay"></iframe>
        </div>
      </div>
      <div id="cw-hint" class="cw-html-hint" hidden></div>
      <button id="btn-exit-present" class="cw-exit-present" tabindex="-1" title="${esc(s.exitPresent)}" data-l10n-title="exitPresent" hidden><svg class="tb-icon"><use href="#tb-i-exit"/></svg></button>
    </div>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
