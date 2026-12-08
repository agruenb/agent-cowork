# HTML Presentation Collaboration: Implementation Plan

How Agent Cowork opens, shows and edits the HTML files that agents generate
(presentations, one-pagers, reports), without requiring any format from the
agent.

---

## 1. Ground rules (decided)

| Topic | Decision |
|---|---|
| **Format** | No conventions. Any HTML an agent produces must open: reveal.js, custom JS navigation, scroll-snap, one long page, Tailwind or Chart.js from a CDN. |
| **JavaScript** | Always runs, inside a sandbox. |
| **Viewport** | The HTML always gets a Full HD window (1920x1080 CSS px), and the frame is scaled with a CSS transform to fit the editor, so the deck looks like on a real screen at every editor size and in present mode. (Revised: originally a 4:3 frame without scaling.) |
| **Which files** | Every `*.html` / `*.htm` opens in this editor by default. "Open as text" stays available. |
| **Text editing** | All text that comes from the file can be edited or cleared. Text created by scripts (charts, templated slides) is read-only. |
| **Formatting** | Bold / italic / strikethrough can be toggled, whether they come from tags (`<b>`, `<strong>`, `<em>`, `<i>`, `<s>`, `<del>`) or from CSS. Where it gets complicated (nested inherited styles, classes shared by many elements), the toggle is disabled. |
| **Network** | No special handling. If it works in a browser, it must work here. |
| **Review** | Simple Before / After: the old and new version rendered next to each other or toggled. No element-level diff. |
| **Agent feedback** | No automatic checks or feedback loops. The agent owns the quality of its output. |
| **Slide awareness** | None. We do not know what a "slide" is in a given file, so there are no per-slide actions (thumbnails, reorder, per-slide Cowork). |
| **In scope** | Cowork (selection → line range), present mode, replacing images. |
| **Later** | PDF export, aspect ratio option, Cowork with screenshot (§7.1). |
| **File purity** | As with Markdown and Mermaid, nothing from the extension is ever written into the user's file. All instrumentation exists only in the rendered copy. |

---

## 2. Architecture

```mermaid
flowchart LR
  F[(deck.html)] --> H[Extension host: HtmlEditorProvider]
  H -->|parse5 with source locations| I[Instrumented copy<br/>data-cw-* attributes + bridge script]
  I --> W[Editor webview<br/>toolbar, Full HD frame scaled to fit]
  W --> S[Sandboxed iframe<br/>runs deck JS + bridge]
  S -->|edit ops, selection| W
  W -->|htmlEdit / cowork / pickImage| H
  H -->|minimal WorkspaceEdit| F
```

### 2.1 New files

| File | Responsibility |
|---|---|
| `src/htmlEditorProvider.ts` | `CustomTextEditorProvider` for `agentCowork.htmlEditor`. Lifecycle, document sync, messages, baseline for Before / After. Shares helpers with `markdownEditorProvider.ts` (cowork, accept/reject, `getOriginalContent`), pulled out into a shared module where needed. |
| `src/html/sourceMap.ts` | Parses with `parse5` (`sourceCodeLocationInfo: true`). Finds **text blocks** and assigns stable IDs. Builds the instrumented copy. Pure and unit-testable. |
| `src/html/sourcePatch.ts` | Turns edit operations into minimal text patches on the source (text change, wrap/unwrap a format tag, change an inline `style`, change `img src`). Pure and unit-testable. |
| `src/html/bridge.ts` | Script injected into the iframe (own esbuild entry, `dist/htmlBridge.js`). Editing, keyboard isolation, selection, link interception, position save/restore. |
| `src/webview/htmlEditor.ts` | Outer webview: toolbar, scaled Full HD frame, iframe host, Before / After, present mode. Own esbuild entry `dist/htmlEditor.js`. CSS in `src/webview/styles/html.css`, imported by `index.css`. |
| `test/html*.test.ts`, `test/corpus/html/` | Unit tests and a corpus of real agent-generated HTML. |

### 2.2 `package.json`

- Register a second custom editor: `agentCowork.htmlEditor`, selector `*.{html,htm}`, priority `default`.
- Command `agentCowork.openHtmlAsText` (`vscode.openWith` → `default`), shown in the toolbar and the editor title menu.
- New dependency: `parse5` (small, spec-compliant, provides source locations).

---

## 3. Rendering and sandbox

### 3.1 Serving the document (spike first)

The iframe needs to (a) run arbitrary JS, including `type="module"` and `fetch()` of local files, (b) resolve relative paths to images, CSS and JS next to the file, and (c) receive our bridge script, **without** touching the file on disk.

**Approach A (preferred): instrumented copy served as a webview resource.**
- The host writes the instrumented copy to `context.storageUri/html-render/<hash>.html`, with `<base href="…">` pointing at the original folder's `asWebviewUri`.
- The iframe uses `src` = `asWebviewUri(copy)` and `sandbox="allow-scripts allow-same-origin allow-forms"`.
- The resource origin (`*.vscode-resource.vscode-cdn.net`) differs from the webview origin, so the deck cannot reach our webview DOM or `acquireVsCodeApi`. Same-origin with its own assets keeps modules and `fetch` working.
- Not affected by our webview's CSP. Resource responses carry no CSP, so CDN scripts load just as they do in a browser.

**Approach B (fallback): `srcdoc` iframe.**
- Simpler, but a `srcdoc` iframe inherits the webview's CSP. Our CSP would have to allow `* 'unsafe-inline' 'unsafe-eval'`, which weakens our own UI. Module scripts and `fetch` of relative files would also break with an opaque origin.

**Spike checklist** (1–2 days, decides A vs. B): inline script, external CDN script (reveal.js, Tailwind CDN, Chart.js), `type="module"` with relative import, `fetch('./data.json')`, relative images and CSS, Google Fonts, `localStorage`, iframe resize → `resize` event, keyboard focus inside the iframe. Run it on macOS and Windows, in VS Code stable and Insiders.

**Decision (Phase 0): approach C, a loopback HTTP server, replaces A and B.**

A depends on VS Code's webview service worker answering the navigation of a nested iframe to a `vscode-resource` URL; the service worker is built to answer the webview document's own subresource requests, so A would rest on undocumented behaviour (and on writing copies to `storageUri`). B is ruled out for the reasons above. VS Code's own Simple Browser shows that a webview may frame `http://localhost`, so:

- `src/html/renderServer.ts` runs one HTTP server per window on `127.0.0.1` (random port), started lazily. URLs look like `http://127.0.0.1:<port>/<random token>/<root id>/<path relative to root>`. The token makes the server unusable for other local processes that don't know it.
- The root is the workspace folder that contains the file (else the file's own folder), so `../assets/x.png` keeps working. Requests never leave the root (`resolveBelow`).
- The HTML file itself is served **from memory** as the instrumented copy (nothing is written to disk). All other paths are served from disk with `Cache-Control: no-store`. The bridge is served at `/<token>/__cw/bridge.js`.
- Variants and reloads use query parameters: `cwv=before` (baseline for Before / After), `cwr=<generation>` (cache-busting).
- The iframe uses `sandbox="allow-scripts allow-same-origin allow-forms allow-downloads"`; its origin (`127.0.0.1:<port>`) differs from the webview's, so the deck cannot reach our DOM or `acquireVsCodeApi`. The webview CSP adds only `frame-src <server origin>`. Deck and bridge talk via `postMessage` (`__cw` / `__cwHost` markers).
- `vscode.env.asExternalUri` maps the origin, so Remote SSH / Codespaces get the forwarded port (not tested yet, see §13).

Spike results (macOS, VS Code stable, `test/e2e/htmlEditor.e2e.ts`): inline scripts, reveal.js / Chart.js / Tailwind from CDNs, `type="module"` with relative import, `fetch('./assets/data.json')`, relative CSS and images, `localStorage`, a 4:3 window size with `resize` events, and isolation from the webview all work. Not yet checked: Windows, Insiders, Remote SSH, Codespaces, Google Fonts offline behaviour.

### 3.2 Sandbox rules
- Not granted: `allow-top-navigation`, `allow-popups`, `allow-modals`. `alert()` and `confirm()` are no-ops; log them to the console.
- The bridge intercepts link clicks. `#anchor` links are left to the deck. Other links go to the host `openLink` handler (reuse from Markdown: relative `.html`/`.md` opens in the editor, `http(s)` opens externally).
- `localResourceRoots`: extension `dist`, the file's folder, the workspace folders, `storageUri`.

### 3.3 The 4:3 frame
- The outer webview computes the largest 4:3 box that fits the editor area (minus toolbar) and sizes the iframe to exactly that box. The deck sees that size as its window.
- A `ResizeObserver` resizes it live; decks get normal `resize` events.
- Neutral backdrop around the frame (theme color), with a subtle shadow so the "page" is recognizable.
- Keep the aspect ratio in one place (`frameAspect` constant / later the setting `agentCowork.html.aspectRatio`).

---

## 4. Source mapping

### 4.1 Text blocks
A **text block** is the smallest element whose direct content is text, optionally mixed with simple inline tags (`b strong i em s del u span a br sup sub small mark code`), and nothing else. Examples: `<h1>`, `<p>`, `<li>`, `<td>`, `<div class="kpi">42 %</div>`, a `<span>` inside a flex layout.

- Excluded: content of `script`, `style`, `template`, `textarea`, `svg <style>`, comments.
- Included: SVG `<text>` / `<tspan>` (agents use inline SVG for charts and icons; editing their labels is cheap to offer).
- Block ID = position in the parsed tree (path of child indexes). Text and inline-format edits never change block positions, so IDs stay stable across our own edits. After every write the host re-parses and refreshes the ID → source-range map.

### 4.2 Instrumentation (copy only)
- Each text block gets `data-cw-b="<id>"` in the served copy. Attributes survive the deck moving nodes around (reveal.js, carousels).
- The bridge script is injected as the first child of `<head>` (or of the document, if there is no head).
- Risk: deck CSS/JS that depends on exact attributes or `innerHTML` comparisons. Considered negligible; the corpus tests cover it.

### 4.3 Detecting script-modified text
- On `load` (plus one `requestAnimationFrame` and a short idle delay), the bridge compares each block's DOM text with the text expected from the source (the host sends it along). A mismatch marks the block `cw-readonly`.
- A `MutationObserver` keeps doing this: a block that a script changes later (counters, i18n, animations) becomes read-only.
- Elements without `data-cw-b` (created by JS) are never editable.
- Hovering a read-only text shows a hint: "Generated by the page's script. Use Cowork to change it."

---

## 5. Editing

### 5.1 Interaction model
Decks use clicks, arrow keys and space for navigation, which conflicts with editing. So there are two modes, toggled in the toolbar:

- **Edit mode** (default in the editor): hovering an editable block shows a light outline. Clicking makes the block `contenteditable` and places the caret. The bridge stops the click and all keyboard events of the focused block in the capture phase, so the deck does not advance while you type. `Esc` or clicking outside ends editing.
- **Interact mode**: everything goes to the deck (navigating, clicking buttons, hovering charts). Present mode is always interact.

Decided: keys outside an active text block reach the deck in edit mode, so users can navigate and edit without switching modes. Only clicks on editable text and images are taken by the editor.

### 5.2 Writing back: minimal patches
The bridge debounces (same 1 s as Markdown autosave, flush on blur) and sends `{ blockId, op }` to the host. `sourcePatch.ts` computes the patch and applies it as a single `WorkspaceEdit`, so each gesture is one undo step.

| Operation | Patch |
|---|---|
| Text changed, structure unchanged | For each changed text node: common prefix/suffix in decoded text, mapped back to source offsets. Only the changed span is replaced. Existing entities and whitespace around it stay untouched. New text is escaped (`&`, `<`, `>`, U+00A0 → `&nbsp;`). |
| Text cleared | Replace the block's inner range with an empty string. The element stays, so the layout doesn't jump. |
| Structure changed (typing across a `<b>`, Enter, paste) | Re-generate **only this block's inner HTML**. Elements that already exist keep their original start-tag text (attributes, quotes); new elements are written plainly. |
| Toggle format by tag | Wrap the selection in `<strong>` / `<em>` / `<s>`, or remove the surrounding `b/strong`, `i/em`, `s/del/strike` tag. New tags always use the semantic forms. |
| Toggle format by CSS | If the whole block is bold/italic/struck through via computed style and no tag explains it: add or remove the property in the block's inline `style` attribute (edit only that declaration; create the attribute if needed). |
| Too complicated | Partial selection crossing block borders, formatting from an ancestor outside the block, or mixed formatting in the selection: the toggle is disabled with a tooltip. |

Content-editable details to handle:
- `Enter` inserts `<br>` inside the block. No new `<div>`/`<p>` (the browser default) because it would change the block structure.
- Paste is plain text only.
- Normalize `&nbsp;` that the browser inserts for double or trailing spaces.
- Source whitespace (line breaks and indentation inside a `<p>`) is kept, because unchanged text segments are never rewritten.

### 5.3 Undo / redo
- Our edits go through `WorkspaceEdit`, so VS Code undo works. The bridge forwards `Cmd/Ctrl+Z` / `Shift+Cmd/Ctrl+Z` to the host (as `markdownEditor.ts` does). The host runs `undo` and the document change triggers a reload (§6).

### 5.4 Toolbar
Edit / Interact · **B** *I* ~~S~~ · Replace image · Cowork · Before / After (only while a review is active) · Present · Open as text. Same visual language and i18n (`t()` / `l10n`) as the Markdown toolbar.

---

## 6. Sync with the file

| Change source | Behaviour |
|---|---|
| Our own edit | No reload; the DOM is already correct. The host re-parses and sends the refreshed ID → range map plus expected texts to the bridge. |
| External change (agent, git, text editor), user not typing | Save position → reload the iframe → restore position. |
| External change while a block is being edited | Flush the pending edit first. If the external change touches that block, show the banner "The file was changed. Reload" and reload on blur. |

**Restoring position** without knowing what a slide is: best effort, in order:
1. `location.hash` (reveal.js and many custom decks put the slide there),
2. `scrollTop` / `scrollLeft` of the document and of every scrolled element (matched by `data-cw` path or DOM path),
3. otherwise the deck starts at its beginning. Accepted limitation.

Reloads are debounced (300 ms) so an agent writing in several steps does not cause flicker.

---

## 7. Cowork

Flow when the user clicks **Cowork**:
1. **What is selected?** Text selection or an active block → source line range from the map (`startLine` / `endLine`, same `cowork` message as Markdown). Nothing selected → whole file.
2. **Hand-off.** Pre-fill the chat via `buildCoworkQuery` with the file reference, the line range and the selected text as context, e.g. `#file:deck.html:42-47 Regarding "Revenue grew 12 %": `. Same command (`agent-cowork.coworkWithFile`) and E2E seam (`lastCoworkQuery`) as Markdown.

### 7.1 Future option: Cowork with screenshot (not in scope now)

Kept here so the design is not lost. Agents can't see how their HTML renders, so a picture of what the user sees would add a lot of context.
- **Capture:** the bridge rasterizes the visible iframe viewport with a DOM-to-image library (e.g. `modern-screenshot`). Selected elements get a temporary highlight ring that appears in the image. `<canvas>` is copied via `toDataURL`; tainted canvases and cross-origin images without CORS show as empty boxes. There is no VS Code API to capture a webview's real pixels, so DOM rasterization is the only cross-platform option, and its accuracy has to be measured on the corpus.
- **Storage:** PNG in `storageUri/screenshots/` (outside the workspace, keep the last 20), or a gitignored `.cowork/` folder if agents such as Claude Code / Codex cannot read outside the workspace.
- **Hand-off:** attach with `workbench.action.chat.attachFile` (Copilot Chat accepts images) and put the path in the pre-filled text as a fallback for other agents. Extend the E2E seam with the last screenshot path.
- **Prerequisite:** none beyond phase 4. The bridge only needs a `capture` message.

---

## 8. Before / After review

- Reuse the existing baseline logic (`getOriginalContent`, accept / reject from `markdownEditorProvider.ts`).
- While a review is active, the toolbar shows **After | Before | Side by side** and **Accept / Reject**.
- Before is rendered from the baseline text through the same instrumentation pipeline (read-only, no editing).
- Side by side: two frames, each 4:3 at half width. No synchronized navigation (we don't know the slides); scroll positions are synchronized if both documents scroll.
- "Show code changes" opens VS Code's text diff (`vscode.diff`) for everyone who wants details.

---

## 9. Present mode

- Toolbar **Present**: run `workbench.action.toggleMaximizeEditorGroup` and `workbench.action.toggleZenMode` (with Zen Mode's full screen), hide our toolbar, let the frame fill the area (keeping 4:3, black letterbox), switch to interact mode and move keyboard focus into the iframe so the deck's own navigation works.
- `Esc` (when the deck doesn't use it) or a small hover button top right exits and restores the layout.
- Secondary action **Open in browser** (`vscode.env.openExternal` with the file URI): the most reliable full-screen presenting, and a quick check that the deck "works in the browser".
- Decision (Phase 0): Zen Mode, as described above. `requestFullscreen()` was not tried; Zen Mode needs no fullscreen permission on VS Code's webview iframe and keeps VS Code's own exit paths.

---

## 10. Replacing images

- In edit mode, clicking an `<img>` that has a source location selects it (outline). Toolbar **Replace image** or double-click opens the file picker (`pickImageForDocument`, reused). Patch: only the `src` attribute value (alt unchanged).
- Drag & drop of an image file from the Explorer / Folder tree onto an `<img>`: same patch. Note that VS Code requires holding **Shift** to drop into a webview; show this as a hint while dragging.
- Images outside the file's folder are copied into an `assets/` folder next to the HTML file (same rule as the Markdown image handling, if it does this; otherwise define it once for both). `src` is written relative.
- Optimistic extension: an element whose inline `style` has `background-image: url(...)` is replaceable the same way. Images from CSS classes or created by JS are not.

---

## 11. Phases

| Phase | Content | Done when |
|---|---|---|
| **0. Spike** | Approach A vs. B (§3.1), fullscreen (§9), 10 real agent decks in the corpus. | Written decision in this doc; corpus decks render as in Chrome. **Done**: loopback server (§3.1), Zen Mode (§9). The corpus has 10 decks modelled on agent output; real decks from each agent are still to be added. |
| **1. Viewer** | Provider registration for all `*.html`, 4:3 frame, sandbox, link handling, reload with position restore, Open as text, Open in browser. | Every corpus file opens and behaves like in the browser. |
| **2. Text editing** | `sourceMap`, `sourcePatch`, bridge editing, edit/interact mode, read-only detection, undo. | Editing every text of the corpus changes only that text in the file (golden-file tests). |
| **3. Formatting** | B / I / S via tags and inline style, disabled states. | Toggle on/off returns a byte-identical file. |
| **4. Cowork** | Selection → line range + selected text in the prompt. | Works with Copilot Chat and Claude Code; E2E seam asserts the query. |
| **5. Review, present, images** | Before / After, present mode, replace image. | Manual check plus E2E for accept/reject. |
| **Later** | PDF export, aspect ratio setting, Cowork with screenshot (§7.1), editing text that lives in JS string literals. | — |

Phases 3, 4 and 5 are independent after phase 2 and can run in parallel.

---

## 12. Testing

- **Corpus** `test/corpus/html/`: real decks from Copilot, Claude, Gemini and ChatGPT. Must include reveal.js via CDN, custom JS navigation, scroll-snap, Tailwind CDN, Chart.js, inline SVG, slides generated from a JS data array, a long one-pager.
- **Unit** (`mocha`, jsdom where DOM is needed): `sourceMap` (block detection, IDs, script exclusion), `sourcePatch` (round trips: no-op edit = identical bytes; entities, whitespace and attribute quoting preserved; format toggles reversible).
- **E2E** (existing setup in `test/e2e/`): open, edit a text, check file; undo; external change reload; Cowork query; accept/reject.
- **Invariant** (like `test:e2e:corpus`): for every corpus file, opening and closing without edits must leave the file byte-identical.

---

## 13. Risks and open points

| Risk | Mitigation |
|---|---|
| Webview resource serving behaves differently across VS Code versions / Remote / Codespaces (`storageUri` on the remote side). | Spike covers Remote SSH and Codespaces; fall back to approach B where A fails. |
| Decks whose content is entirely JS-generated (data arrays) are not editable at all. | Clear read-only hint plus Cowork. Later: patch matching unique string literals in inline scripts. |
| Edit mode swallowing interactions the user expects (clicking "next" buttons). | Interact mode toggle; arrow keys pass through outside active blocks. |
| Position is lost on agent reload for decks without hash or scroll state. | Accepted; documented limitation. |
| Taking over all `.html` annoys users who also edit web code. | "Open as text" is one click away; VS Code's "Reopen Editor With…" still works. |
| Heavy decks (video, WebGL) and many open tabs. | Unload iframes of hidden tabs (`onDidChangeViewState`) and reload with position restore when shown again. |

---

## 14. Implementation notes

What the code does where it refines or departs from the sections above:

- **Block detection** (`src/html/sourceMap.ts`): a block is the smallest element with direct text, or whose only text lives in one formatting child (`<p><strong>x</strong></p>` stays the `p`, so bolding a whole text never moves the block). Empty `p`, `h1`–`h6`, `li`, `td`, `th`, … are blocks; empty `div` / `span` are not. Elements with misnested formatting (which the parser clones) are skipped.
- **Read-only detection** compares a structural signature (FNV-1a over text and tag names, attributes ignored, `src/html/signature.ts`) computed the same way on the parse5 tree and on the DOM. Read-only is sticky for the page's lifetime.
- **Edit protocol**: the bridge sends the edited block as a node tree whose nodes point back to their source text / element (`src` indexes). The host (`patchBlockContent`) reuses the original source for every unchanged piece, so entities, whitespace and attribute quoting survive, and writes one minimal `WorkspaceEdit`. After the write it re-parses and acknowledges with a node map (`alignEditTree`) so the next edit of the same block maps again. Edits that arrive after an external change are rebased onto the new text (`rebaseEdit`); if the edited range itself changed, nothing is written and the conflict banner appears.
- **Undo**: Cmd/Ctrl+Z inside the deck and in the editor chrome runs VS Code's `undo` / `redo` on the document; the editor reloads from the result.
- **Images**: images outside the file's folder are copied into `assets/` next to the file. This now applies to the Markdown editor too (`src/editorShared.ts`).
- **Hidden tabs**: the webview uses `retainContextWhenHidden: false`; the outer webview keeps mode, view, hash and scroll positions in its state and restores them when shown again.

