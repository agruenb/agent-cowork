This is a VS Code extension that simplifies the use of VS Code with AI Agents for non-technical people.

## Architecture & UI Constraints

- **Top Bar (Title Bar)**:
  - The search bar (Command Center) and layout buttons can be hidden declaratively via settings: `window.commandCenter: false`, `workbench.layoutControl.enabled: false`, `workbench.navigationControl.enabled: false`.
- **Editor Tabs (Tab Bar)**:
  - Configured to behave like a web browser: `workbench.editor.tabSizing: 'shrink'`, `workbench.editor.wrapTabs: false`, `workbench.editor.showTabs: 'multiple'`, `workbench.editor.enablePreview: false`, `workbench.editor.enablePreviewFromQuickOpen: false`, `workbench.editor.tabActionCloseVisibility: true`, `window.density.editorTabHeight: 'default'`.
  - Tab height and legibility are enhanced via `window.zoomLevel: 1`, providing tall, easily clickable tabs with large icons and readable labels.
  - The custom File Icon Theme (`agent-cowork-icons`) ensures tabs display the custom `.md` brain icon (`resources/icons/markdown.svg`), custom source code icon (`resources/icons/code.svg`), custom image icon (`resources/icons/image.svg`), and custom document file icon (`resources/icons/file.svg`), matching the folder tree view.
  - The Light Theme (`Agent Cowork Light`) renders harmonious browser tabs: a darker slate backdrop (`editorGroupHeader.tabsBackground: #e2e8f0`), borderless tab integration (`tab.border: #00000000`, `editorGroupHeader.tabsBorder: #00000000`), white background on selected tab matching the editor canvas (`tab.activeBackground: #ffffff`, `tab.selectedBackground: #ffffff`), with the file's hue color applied directly to the active filename (`tab.activeForeground`, `tab.selectedForeground`) and obsidian black (`#0f172a`) for non-file/default highlights so there are never white filenames on highlight.
  - Color customizations are also synced directly into `workbench.colorCustomizations['[Agent Cowork Light]']` so changes render immediately in real-time.
- **Auto-saving**:
  - Automatically enabled by default via `agentCowork.autoSave: true`.
  - Configures `files.autoSave: 'afterDelay'` globally for seamless background saving.
  - The custom Markdown Editor automatically debounces and saves the underlying document (`document.save()`) 1 second after edits to keep files perpetually saved without requiring manual shortcuts.
- **Bottom Bar (Status Bar)**:
  - VS Code does not provide declarative settings (`settings.json` or extension APIs) to hide individual built-in status bar items (such as the Remote Connect indicator `status.host`, Problems / Error counts `status.problems`, or Notifications `status.notifications`).
  - VS Code stores individual status bar visibility preferences internally in SQLite storage (`workbench.statusbar.hidden` in `state.vscdb`), toggled by the user via right-clicking the status bar items.
  - The only global setting available for the status bar is hiding the entire bar (`workbench.statusBar.visible: false`). When the status bar is visible, individual built-in icons must be toggled manually by the user or left as-is to preserve extension icons (such as Copilot).

## CSS Build System

- **Source files** live in `src/webview/styles/*.css` (e.g. `base.css`, `blocks.css`, `tables.css`, etc.) with entry point `src/webview/styles/index.css` — **these are the source files to edit**.
- **Build** (`npm run build` / `npm run compile` / `npm run dev`): `esbuild.js` bundles `src/webview/styles/index.css` directly into `dist/markdownEditor.css`.
- In dev/watch mode (`npm run dev` / `npm run watch`), esbuild automatically watches all imported CSS files and triggers instant rebuilds on edit.
- The webview loads `dist/markdownEditor.css` exclusively via `localResourceRoots`. No generated CSS files exist inside `src/`.
## Diagram Rendering Quality (Mermaid)

Strategy and roadmap: `docs/diagram-render-quality-strategy.md`.

- **Colors**: only use the `--mm-*` tokens from `src/mermaid/theme.ts` inside diagram SVGs (the generic `--card-bg`/`--text` variables are re-pointed to them at the SVG root). Custom fills get readable text via `contrastTextFor`.
- **Layout**: node-and-edge diagrams use the shared engine `src/mermaid/layout/layered.ts` (`layoutLayered` + `routedPath`). Labels and subgraph titles are layout input; never place them afterwards. Measure and wrap text with `wrapLabel` / `labelTextWidth`.
- **Visual check**: `npx tsx scripts/mermaid-gallery.ts .gallery/after.html` then `npx tsx scripts/mermaid-gallery-shots.ts .gallery/after.html .gallery after` (`.gallery/` is gitignored) and look at the PNGs in light and dark.

## Cowork core (shared by every editor)

Every "Cowork" entry point goes through the same core, so new editors and future Cowork features plug in once:

- **Request** (pure, webview + host): `src/cowork/request.ts`. `coworkMessage({ startLine, endLine, prompt })` builds the `{ type: 'cowork', ... }` message; `parseCoworkMessage` validates it on the host; `selectionPrompt` turns selected text into `Regarding "...":`.
- **Host**: `handleCoworkMessage(document, message)` in `src/editorShared.ts` (save, then `agent-cowork.coworkWithFile`; lines continue the chat, no lines start a new one). Both editor providers call it; `buildCoworkQuery` appends the prompt to the `#file:` reference.
- **Floating button**: `src/webview/coworkButton.ts` (`ensureFloatingCoworkButton`, `positionFloatingCoworkButton` below-right of an anchor rect, `hideFloatingCoworkButton`; CSS `.selection-cowork-btn`). Markdown (`selectionCowork.ts`, selected text) and HTML (`htmlEditor.ts`, selected text or clicked box) both use it.

## Diagram Collaboration (Mermaid)

Implements `docs/visual-collaboration-strategy.md`. No custom markup ever goes into the user's files.

- **Source mapping**: `flowchart`, `mindmap` and `kanban` renderers tag SVG groups with `data-mm-key/kind/id/label/line/end-line/role/...` (helper `mmAttrs` in `src/mermaid/svgUtils.ts`). Lines are 1-based and relative to the untrimmed mermaid code; the webview adds the fence line (`data-start-line` of the block) to get absolute file lines. Other diagram types only get the header "Cowork" button (whole block).
- **Point & Ask** (`src/webview/diagramInteractions.ts`): click / Shift-click / Shift-drag lasso selects; plain drag still pans. Selecting opens a compact edit panel (`.mm-chip`: icon tools, then "Cowork" at the right end; adding stays on the "+" handle; no close button, clicking anywhere closes it) inside the diagram viewport, centered above the selection (below it when there is no room); `positionChip`/`followChip` keep it glued to the selection while panning, zooming or when the header slides in. There is no selection bar between header and diagram. "Cowork" posts `{ type: 'cowork', startLine, endLine, prompt }`; `prompt` comes from `describeDiagramSelection` (`src/mermaid/selectionPrompt.ts`) and is appended to the `#file:` reference by `buildCoworkQuery`.
- **Direct manipulation**: every gesture (rename, add via "+" handle, connect, shape, color via `style`, `%%` note, delete, drag to re-parent/move) is a minimal patch from `src/mermaid/sourceEdit.ts`, written into the block's `code.editor-code`, re-rendered, and emitted with `emitCanvasEdit()` + `flushPendingEdit()` so each gesture is one VS Code undo step.
- **Notes**: a note is the block of `%%` comment lines directly above an element's statement (`findMermaidNote` / `setMermaidNote` in `src/mermaid/sourceEdit.ts`; `%%{...}%%` directives are not notes). It belongs to the nodes defined on that statement, or to the arrow when the statement only defines an arrow. Noted elements get a `.mm-note-badge` and `data-mm-note`; the note is shown and edited in a row of the edit panel (Enter/blur saves, empty removes, Escape discards).
- **Quiet card**: in diagram view the block is a white outlined card; the header floats over the top edge, appears on hover/focus, and the diagram slides/scales below it (`fitDiagramChrome`, CSS in `mermaid.css`). Full screen shows only "Cowork" and restore, right-aligned.
- **Header buttons**: every agent button is labelled "Cowork" (never translated, same chat icon as the toolbar). The maximize button (`setDiagramMaximized` in `src/webview/mermaidControls.ts`) floats the block over the editor, fits the diagram (`fitDiagramToPreview`) and restores the previous camera on Esc / button / backdrop click.
- **Before / After review**: diff blocks render Before and After independently (`.mermaid-diff-panes`) with After / Before / Side by side / Code diff views and a shared pan/zoom camera; `src/webview/diagramDiff.ts` rings added / removed / renamed elements (matched by stable id or label).
- **E2E seam**: with `AGENT_COWORK_E2E=1`, the last chat pre-fill is stored in `globalThis.__agentCoworkE2E.lastCoworkQuery`.

## HTML Editor (presentations)

Implements `docs/html-presentation-implementation-plan.md` (see §3.1 and §14 there for the decisions). The user's file never receives extension markup.

- **Provider**: `src/htmlEditorProvider.ts` (`agentCowork.htmlEditor`, default for `*.{html,htm}`). Commands `agent-cowork.openHtmlAsText` / `agent-cowork.openHtmlEditor`. Shared host helpers (image import into `assets/`, accept/reject of chat edits, nonce) live in `src/editorShared.ts`.
- **Serving**: `src/html/renderServer.ts` serves an instrumented copy from memory and the file's assets from disk on `http://127.0.0.1:<port>/<token>/<root>/...`; the webview frames it in a sandboxed iframe whose window is always Full HD (`FRAME_WIDTH` x `FRAME_HEIGHT` = 1920x1080 CSS px), scaled with a CSS transform to the largest box that fits (`.cw-frame-clip` holds the on-screen size); present mode scales the same way, with bars in the editor background colour (light theme) or black (dark theme), so editing shows exactly what is presented. Deck JS always runs; never resize the deck's window to the editor size.
- **Present mode**: maximize editor group + Zen mode, with `zenMode.centerLayout/showTabs/hideStatusBar` overridden only while presenting and restored afterwards.
- **Focus**: the deck iframe gets keyboard focus as soon as it is ready and whenever the tab becomes active, so arrow keys navigate without a click.
- **Toolbar**: labelled Edit / Interact toggle, B/I/S, replace image, present, open in browser, Cowork. No view-source button and no hover hint for script-generated text.
- **Point & Cowork**: selecting text (both modes) or clicking a box in edit mode (the text being edited, an image, read-only text, or a visual box such as a card `<div>`, section, table, chart `<canvas>` or inline `<svg>`; outlined via `data-cw-box`; Esc climbs to the surrounding box) shows the shared floating Cowork button next to it. The bridge reports `selection` with `lines`, `text`/`label` and an anchor `rect` in deck pixels (re-reported on scroll, slide keys, transitions); `htmlEditor.ts` maps it through the frame scale and hides it when off-screen, presenting, after sending or on Esc. The request is the item's full source line range, plus `Regarding "<text>":` only for selected text or an item with its own text (a text block); boxes without own text (card, section, canvas, image) send the line range alone, never their nested content.
- **Tint**: outlines (hover, editing, selected image, clicked box, drop target) and the text selection inside the deck use the file's tint like Markdown (`--primary` / `--primary-selection`): `htmlEditor.ts` sends `{ type: 'theme', primary, selection }` to the bridge on ready and on light/dark switches; the bridge keeps them in its adopted stylesheet. The tinted selection is off while presenting.
- **Icon**: `.html/.htm/.xhtml` are their own file kind (`html` in `src/utils/fileKind.ts`) with the blue globe `resources/icons/html.svg` (icon theme, folder tree, opened-dot icon).
- **Source mapping** (pure, parse5, host only): `src/html/sourceMap.ts` finds text blocks (`data-cw-b`), images (`data-cw-img`) and Cowork boxes (`data-cw-x`: every other visible element with a start tag, except `html`/`body`) and instruments the copy; `src/html/sourcePatch.ts` turns edits into minimal patches that reuse the original source; `src/html/signature.ts` is the structural hash both sides compute to detect script-changed (read-only) text.
- **Bridge**: `src/html/bridge.ts` (+ DOM helpers in `bridgeCore.ts`, `dist/htmlBridge.js`) runs inside the deck: edit/interact modes, contenteditable on one block at a time, keyboard isolation, B/I/S plans, images, link interception, position save/restore. Outer webview: `src/webview/htmlEditor.ts`, CSS `src/webview/styles/html.css`.
- **Invariants**: opening and closing a file leaves it byte-identical; a no-op edit writes nothing; bold on/off is byte-identical (`test/htmlCorpus.test.ts` over `test/corpus/html/`). Each gesture is one `WorkspaceEdit` (one undo step).
- **Tests**: unit `test/html*.test.ts`; real VS Code `test/e2e/htmlEditor.e2e.ts`, `npm run test:e2e:html` (render incl. CDN/module/fetch, edit + undo, bold, external reload, Cowork query, review reject, corpus invariant).
