# Diagram Render Quality Strategy

> Goal: every Mermaid diagram the editor renders is legible at a glance, in light and dark mode, with no overlapping boxes, labels or lines, and a layout that reads in the direction the author wrote it.

The renderer is our own (`src/mermaid`), not mermaid.js, so layout and styling are fully under our control. This document records what was wrong, the principles we fix against, what round 1 changed and what comes next.

---

## 1. Diagnosis (November 2026, demo folder, 27 diagrams)

| Problem | Root cause | Affected |
| --- | --- | --- |
| **Low contrast**: boxes melt into the background | Inside the SVG, nodes were filled with `--card-bg`, the *same* color as the preview canvas, and outlined with `--vscode-sideBar-border` (#e2e8f0 on #f8fafc, invisible in dark mode) | All 18 types |
| **Unreadable custom colors** | `style X fill:#fee2e2` kept the theme text color, so text turned light-on-light in dark mode | Flowchart |
| **Overlapping nodes and subgraphs** | Flowchart layout placed each rank left to right with no idea of subgraphs; the subgraph box was simply drawn around its members, covering whatever sat in between | Flowchart |
| **Weird layouts with loops** | Ranks came from a BFS "longest path" that cycles corrupt; long edges were one bezier cut straight through intermediate nodes; no crossing reduction | Flowchart |
| **Labels on top of nodes** | Edge labels were placed at the midpoint of the straight line, with no space reserved | Flowchart, state, ER, class |
| **Text outside shapes** | Diamonds, circles and hexagons used the rectangle size; no text wrapping, so long labels made very wide boxes | Flowchart |
| **State diagrams were lists** | States were stacked in source order; `[*]` was one node for start *and* end; back transitions were drawn through other states | State |
| **Phantom participants** | `CISO-->>PMO` parsed as actor `CISO-` + `->>` | Sequence |
| **Dropped edges** | `<-->`, `--->` were not recognized | Flowchart |
| **Arrowheads can vanish** | Every diagram used the same global marker ids (`#mermaid-arrow`); the first SVG on the page owns them | All with arrows |

## 2. Principles

1. **Contrast is a token problem, not a per-diagram problem.** Diagrams get their own color tokens (`--mm-*`) with a node surface distinct from the canvas, borders at ≥ 2.5:1 against the surface, and text at ≥ 7:1. The generic webview variables are re-pointed to these tokens at the SVG root, so every renderer inherits them.
2. **One layout engine for every node-and-edge diagram.** Flowchart, state, class, ER and requirement diagrams all have the same layout problem. They share `src/mermaid/layout/layered.ts` instead of each having its own hand-rolled placement.
3. **Space is reserved, never patched afterwards.** Labels, subgraph titles and paddings are part of the layout input, so the engine keeps them clear. We never draw something and hope it doesn't collide.
4. **Size shapes from their text.** Text is measured (canvas in the webview, character-width table elsewhere) and wrapped at a maximum width; each shape gets the outline that actually contains the text.
5. **Deterministic and dependency-free.** Same input gives the same SVG in the webview, the extension host and tests. This keeps Before/After diffing, source mapping (`data-mm-*`) and snapshot tests stable. (dagre/ELK were considered; we stay dependency-free and synchronous, and the engine is small enough to own.)
6. **Verify visually, not only structurally.** Every change is checked with the gallery script in light and dark mode before it lands.

## 3. Round 1: done

**Contrast (all diagram types)**: `src/mermaid/theme.ts`
- `--mm-node-bg / -border / -text`, `--mm-edge`, `--mm-label-*`, `--mm-cluster-*`, light and dark sets plus high-contrast overrides.
- `--card-bg`, `--card-border`, `--card-header-bg`, `--text`, `--text-muted` are redefined on `.mermaid-svg`, so the 16 renderers that use them inline are fixed without code changes.
- Subtle node drop shadow; subgraphs get a tinted background so grouping is visible.
- `contrastTextFor(fill)` picks dark or light text for custom `style`/`classDef` fills.

**Layered layout engine**: `src/mermaid/layout/layered.ts`
- DFS cycle breaking → longest-path ranking with source tightening → dummy vertices for long edges, label vertices for edge labels → cluster-contiguous barycenter ordering (24 sweeps, best crossing count kept) → placement by weighted isotonic regression (pool adjacent violators) with per-rank cluster border vertices → routing with spread ports and outline clipping (rect, diamond, circle).
- Supports TB/TD/BT/LR/RL, nested subgraphs, self loops, two-way edges.
- `routedPath()` draws flow-aligned Hermite curves through the routing points.

**Flowchart**: wraps labels at 200px; shape-aware sizes (diamond text provably inside the rhombus); `<-->`, `<-.->`, `<==>`, `--->`, `====` connectors; label pills sized to wrapped text.

**State diagram**: on the shared engine; separate start dot and end bullseye; `direction LR` honored; back transitions route around.

**Sequence**: actor ids may contain dashes but never end with one.

**All**: SVG marker ids are scoped per diagram via a hash of the source.

**Tooling**:
- `npx tsx scripts/mermaid-gallery.ts .gallery/after.html [files...]` renders every mermaid block (default: `docs/demo-folder`) in light and dark mode.
- `npx tsx scripts/mermaid-gallery-shots.ts .gallery/after.html .gallery after [light|dark]` takes a screenshot of each diagram (local Chrome via playwright-core).
- `test/mermaidLayout.test.ts`: no node overlaps in all four directions, subgraph containment and exclusion, cycles, label space, self loops, wrapping, diamond fit, contrast text, scoped ids.

## 4. Next rounds

### Round 2: move the remaining graph diagrams to the engine
| Diagram | Today | Change |
| --- | --- | --- |
| Class | Single row; relations start mid-box; inheritance looks like plain lines | Layered TB layout, inheritance points up, cardinality labels at the ends |
| ER | Single row; relationship labels sit on entity borders | Layered LR layout with label vertices; crow's-foot markers clipped to the box |
| Requirement | Hand placement | Layered TB layout |
| State | No composite states (`state X { }`), notes, forks | Composite states as clusters (the engine already supports nesting) |

### Round 3: measurement and type-specific polish
- Replace `estimateTextWidth` (flat 0.62 em) with `labelTextWidth` everywhere; kanban cards and sequence messages currently overflow by a few px.
- Sequence: message text above the arrow with a background, self-messages, wrap long participant names.
- Mindmap: balanced left/right branches for large maps.
- Gantt and timeline: label collision avoidance (move outside the bar, or truncate with a tooltip).

### Round 4: quality gates
- Gallery comparison in CI: render `docs/demo-folder` plus a corpus of real-world diagrams and fail on node/label overlap (geometry check, no pixel diff).
- Contrast unit test: compute WCAG ratios of the `--mm-*` token pairs for light, dark and high-contrast.
- Performance budget: 200-node flowchart under 50 ms (crossing count is O(E²) per rank pair; switch to an accumulator tree if needed).

### Layout engine backlog
- Brandes–Köpf-style alignment for straighter long edges.
- Transpose heuristic after the barycenter sweeps (swap neighbors while it reduces crossings).
- Subgraph-level `direction` statements.
- Subgraph titles wider than their content can still stick out of the box.

## 5. How to check a rendering change

```bash
npx tsx scripts/mermaid-gallery.ts .gallery/after.html
npx tsx scripts/mermaid-gallery-shots.ts .gallery/after.html .gallery after
npm test
```

Look at each `.gallery/after-NN.png` in both columns. A change is done when no diagram got worse and the targeted one is clean in light and dark mode.
