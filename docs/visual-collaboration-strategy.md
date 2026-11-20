# Visual Collaboration Strategy

How Agent Cowork moves from *"talk to the agent about a file"* to *"work on the
same picture together"* — focusing on Mermaid diagrams with zero custom markup.

---

## 1. Where we are

| Capability | Today | Gap |
|---|---|---|
| **User → Agent** | `coworkChat.ts` pre-fills the chat input with a file reference, optionally `#L12-18` from a text selection (`selectionCowork.ts`). | Only *lines of text* can be pointed at. A diagram is one opaque fenced block — "the box top-left" cannot be referenced. |
| **Agent → User** | The agent edits the file; `diffEngine.ts` + `aiReview.ts` show the change with accept / reject. | Mermaid changes are diffed as **source text** (whole block red/green). The user has to read code to understand what the agent changed in a picture. |
| **Diagrams** | Own renderer in `src/mermaid/` (18 types), pan/zoom, code ↔ diagram toggle. | Read-only. No mapping from SVG element back to source line. |

The single most important asset: **we own the renderer.** We decide what goes
into every `<g>`, so we can tag each node/edge with its id and source line.
No Mermaid.js fork, no DOM scraping.

## 2. Guiding principles

1. **The file is the shared canvas — without custom markup.** Every visual
   gesture compiles to either (a) a precise line reference + natural-language
   context sent to chat, or (b) a clean standard Mermaid edit in the markdown
   file. No custom DSL tags (like `@note`), no hidden extension state. Plain
   code comments (`%% ...`) are used only where an in-file anchor is strictly
   necessary.
2. **Stay agent-agnostic.** Copilot, Gemini, Claude Code, Codex — whatever sits
   in the chat panel. The loop works with nothing but "pre-fill chat" + "agent
   edits file".
3. **Speak the user's language, not Mermaid's.** A non-technical user should
   never need the code view to collaborate on a diagram.
4. **Review visually what you created visually.** If the agent changed a
   diagram, the review shows a diagram comparison rather than raw code.

## 3. The collaboration loop

```mermaid
flowchart LR
  U[User selects diagram elements] --> R[Line reference + labels in chat]
  U --> E[Direct visual edit]
  R --> A[Agent]
  E --> F[(Markdown file)]
  A --> F
  F --> D[Before / After visual review]
  D --> U
```

## 4. Phases

### Phase 1 — Point & Ask (foundation, highest leverage)

Make diagram elements addressable without altering the file.

- **Source mapping in the renderer.** Each parser records `srcLine` (and
  `srcEndLine`) for nodes, edges, subgraphs, mindmap items, kanban cards, gantt
  tasks. Renderers emit `data-mm-kind="node|edge|group"`, `data-mm-id`,
  `data-mm-line` on the SVG `<g>`.
  Start with **flowchart, mindmap, kanban** (the types used for planning);
  others follow the same pattern.
- **Selection.** Click = select node (highlight ring), Shift-click = add,
  drag on empty space = lasso. Selection chip appears: *"3 elements selected ·
  Ask agent"*.
- **Ask agent (single or batched).** Reuses the existing `cowork` message. The
  chat is pre-filled with the file + absolute line range of the selected
  elements *plus* a human-readable label list:

  ```text
  #file:roadmap.md:42-47 In the diagram, regarding "Cloud Migration",
  "Vendor Selection" and the arrow between them:
  ```

  Absolute file lines work with every agent; the labels make it readable for
  the user and unambiguous for the agent.
- **Plain code comments only when needed.** If the user wants to leave an
  in-file remark for later or disambiguate a specific line for the agent, it is
  inserted as a standard Mermaid comment (`%% ...`) directly above `srcLine` —
  no custom annotation syntax.

### Phase 2 — Before / After visual review (agent → user)

We cannot predict how an agent will alter diagram code — it may rename IDs,
restructure subgraphs, or trigger a complete layout reflow, making a merged
"ghost node" graph diff fragile and unreadable. Instead, replace the
source-text diff for Mermaid blocks with a reliable **Before / After visual
comparison**:

- **Independent Before & After rendering.** Render the previous Mermaid block
  and the new Mermaid block independently with our renderer, ensuring both have
  clean, valid layouts.
- **Toggle or Side-by-Side view.** Let the user flip between **After** (default)
  and **Before** (or view them side-by-side) with synchronized pan/zoom.
- **Best-effort visual highlights.** Where node IDs or labels clearly only exist
  in *After* (added) or *Before* (removed), apply a subtle green/red highlight
  ring inside their respective cards without forcing them into a single broken
  layout.
- **Code diff escape hatch.** A *"Show code diff"* toggle remains available when
  raw source inspection is wanted.
- **Review integration.** Hooks directly into existing accept / reject in
  `aiReview.ts` — the diagram counts as one change target in the change
  navigator.

### Phase 3 — Direct manipulation (user edits the picture)

Users fix small things themselves without waiting for a round-trip to the agent:

- Double-click node → inline rename (rewrites the label on `srcLine`).
- Toolbar on selection: shape, color (via `classDef`/`style`), delete.
- Drag from node handle to another node → new edge.
- "+" on hover → add connected node.
- Mindmap / kanban: drag to re-parent / move card between columns.

Every gesture is a **minimal source patch** on the mapped lines (never a full
regenerate, so the user's and the agent's formatting and `%%` comments survive),
then goes through the normal edit + undo pipeline. This builds directly on
Phase 1's source mapping.

## 5. Recommended sequencing

| Step | Scope | Why |
|---|---|---|
| 1 | Source mapping + selection + Ask agent (`flowchart`, `mindmap`, `kanban`) | Foundation for everything else; immediately useful with zero file pollution. |
| 2 | Before / After visual diagram review | Closes the loop: the user can review arbitrary agent changes visually and reliably. |
| 3 | Inline rename / add / connect / delete | Removes trivial round-trips to the agent for quick manual fixes. |

## 6. Risks & mitigations

- **Chat API is write-only for us.** We can pre-fill, not submit or read the
  answer. Mitigated by principle 1 (chat references + file edits as the
  universal channel).
- **Unpredictable agent edits.** Agents may completely rewrite node IDs or
  restructure a diagram. Mitigated in Phase 2 by rendering *Before* and *After*
  independently rather than relying on fragile semantic graph merging.
- **Renderer coverage.** Source mapping must be added per diagram type;
  unsupported types fall back to block-level selection (whole diagram).
- **Testing.** Each phase needs unit tests on the parser line mapping and an e2e
  scenario in the real-VS Code suite (select node → chat pre-fill contains the
  right lines and labels).
