# Visual Collaboration Enhancements Strategy

Building on [`visual-collaboration-strategy.md`](visual-collaboration-strategy.md),
this document covers four high-leverage workflows that make human–AI collaboration
on diagrams and documents seamless for non-technical users — while adhering strictly
to **zero custom file markup** and **full agent-agnosticism**.

---

## 1. Guiding Constraints

1. **No custom syntax in the user's files.** Everything lives either as ephemeral UI
   state in the webview that compiles to a clean chat prompt, or as standard
   Markdown / Mermaid.
2. **Resilient to unpredictable agent edits.** Rather than trying to constrain or
   guess how an agent rewrites code, give the user visual tools to recover from
   errors, batch their feedback, switch representations, and navigate between prose
   and pictures.

---

## 2. The Four Enhancements

### Enhancement 1 — One-Click "Fix with Agent" (Syntax Recovery)

**Problem:** Agents frequently emit slightly invalid Mermaid syntax (e.g., unquoted
parentheses inside a node label like `A[Cost ($)]` or invalid arrow tokens). When a
parse error occurs, a non-technical user is confronted with a broken code block and
cannot fix the syntax themselves.

**Design:**
- **Graceful fallback to last valid render:** The webview caches the last valid SVG
  for each Mermaid block during the session. If an edit causes the parser in
  `src/mermaid/` to fail, keep displaying the last valid diagram (slightly dimmed)
  rather than collapsing into raw code.
- **Recovery banner:** Overlay a compact banner at the top of the diagram card:
  *"This diagram has a formatting issue on line 44 · **Fix with Agent** · Show code"*.
- **Diagnostic chat pre-fill:** Clicking **Fix with Agent** sends a `cowork` message
  that pre-fills the chat with the exact block line range and the parser's error
  message:

  ```text
  #file:roadmap.md:38-52 This Mermaid diagram fails to parse at line 44
  ("Unexpected token '(' in node label"). Please fix the Mermaid syntax so it
  renders cleanly without changing the meaning.
  ```

---

### Enhancement 2 — Multi-Target "Review Basket" (Ephemeral Queued Feedback)

**Problem:** While reviewing a diagram or document, a user often spots 3 or 4
separate things to change (*"Rename this box"*, *"Split this branch"*, *"Update the
budget row in the table below"*). Sending each remark immediately to chat forces
multiple slow round-trips; storing custom `@note` tags in the file pollutes the
Markdown.

**Design:**
- **In-memory draft queue:** The webview maintains an ephemeral list of queued
  remarks (never written to the file).
- **Two actions on any selection (diagram nodes, table cells, or text):**
  1. **Ask Agent** — immediately pre-fills chat for a single quick request.
  2. **+ Add to Review** — opens a small inline popover where the user types a short
     remark, then pins a temporary badge to the selected element in the UI.
- **Floating Review Pill:** Once at least one remark is queued, a floating bar
  appears at the bottom of the editor:
  *"3 remarks queued · **Send all to Agent** · Clear"*.
- **Compiled prompt:** Clicking **Send all to Agent** formats all queued remarks
  with their exact line references and human-readable labels into a single structured
  chat prompt, then clears the queue:

  ```text
  Please make the following updates in #file:strategy.md:
  1. Lines 14-15 (Diagram node "Vendor Selection"): Split into RFP and Legal Review
  2. Lines 22-24 (Diagram group "Phase 2"): Move after Phase 3
  3. Line 48 (Table row "Budget"): Update Q3 to 50k
  ```

- **Automatic line-shift tracking:** If the user makes small direct edits before
  sending the queue, queued line numbers shift alongside document changes.

---

### Enhancement 3 — Visual Preset Switcher ("Visualize as…" / "Convert to…")

**Problem:** Non-technical users often start by writing a bullet list or table and
then want to see it as a diagram — or they have a flowchart and realize a timeline
(`gantt`), mindmap, or board (`kanban`) would communicate the idea much better. They
rarely know which diagram types exist or how to ask for them cleanly.

**Design:**
- **On Mermaid diagrams ("Convert view"):** A dropdown button in the diagram toolbar
  shows visual icons for compatible diagram types:
  - *Flowchart* ↔ *Mindmap* ↔ *Kanban* ↔ *Sequence* ↔ *Timeline / Gantt*
- **On Markdown lists and tables ("Visualize as…"):** When a user selects a bulleted
  list or table, the selection action bar includes a **Visualize as…** menu with the
  same visual presets.
- **Renderer-aware prompt pre-fill:** Selecting a target preset pre-fills the chat
  with the source line range, the target diagram type, and a compact syntax reminder
  matched to our renderer in `src/mermaid/` (preventing the agent from using obscure
  directives our renderer doesn't support):

  ```text
  #file:roadmap.md:12-28 Convert this bullet list into a Mermaid kanban diagram
  (keep the original list or replace it? Replace it):
  ```

---

### Enhancement 4 — Bidirectional Prose ↔ Diagram Linking

**Problem:** In real-world documents (specs, roadmaps, SOPs, architecture notes),
the prose paragraphs and headings below a diagram explain the individual boxes inside
the diagram. In large files, users constantly scroll back and forth to match a step
in the diagram with its detailed section in the text.

**Design:**
- **Automatic label matching:** When rendering a document, the webview matches
  diagram node labels against document headings (`#`, `##`, `###`) and bold lead-in
  terms (`**Term**`) using normalized text matching (no special markup required).
- **Diagram → Prose navigation:**
  - Nodes that match a heading in the document display a subtle section-link icon on
    hover.
  - Clicking the icon smoothly scrolls the editor to that heading (or shows a preview
    tooltip of the section text on hover).
- **Prose → Diagram highlighting:**
  - When the user's cursor or viewport is inside a heading section that matches a
    diagram node, or when hovering the heading, the corresponding node in the
    diagram is subtly highlighted.
- **"Explain in document" action:**
  - If a selected diagram node has *no* matching section in the document, the
    selection menu offers **"Add section for this node"**, pre-filling chat with:

    ```text
    #file:roadmap.md:42 In the diagram, take the node "Vendor Selection" and add a
    new matching section below the diagram explaining its goals, owners, and next steps.
    ```

---

## 3. Recommended Sequencing

| Order | Enhancement | Dependency | Why here |
|---|---|---|---|
| **1** | **One-Click "Fix with Agent"** | Existing parser in `src/mermaid/` + `coworkChat.ts` | Can be built immediately even before element-level source mapping; eliminates the #1 frustration with AI-edited diagrams. |
| **2** | **Multi-Target "Review Basket"** | Phase 1 (Point & Ask source mapping) | Extends single-selection "Ask Agent" into an async review workflow without touching the file. |
| **3** | **Visual Preset Switcher** | Existing `coworkChat.ts` + selection actions | Low implementation cost; helps non-technical users discover and create diagrams from plain text. |
| **4** | **Bidirectional Prose ↔ Diagram Linking** | Phase 1 (SVG node metadata in webview) | Connects the diagram to the rest of the Markdown document so the file feels like a unified canvas. |
