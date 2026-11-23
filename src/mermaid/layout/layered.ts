/**
 * Layered ("Sugiyama style") graph layout shared by the node/edge diagram renderers.
 *
 * Pipeline, all computed in a top-to-bottom coordinate space and transformed at the end:
 *   1. Cycle breaking      – DFS back edges are reversed, so cycles still get clean ranks.
 *   2. Ranking             – longest path, then sources are pulled down next to their targets.
 *   3. Normalisation       – long edges are split by dummy vertices (one per rank), labelled
 *                            edges get a label vertex that reserves space for the label badge.
 *   4. Ordering            – barycenter sweeps that minimise crossings while keeping every
 *                            cluster (subgraph) contiguous; cluster border vertices per rank.
 *   5. Placement           – iterative weighted isotonic regression (pool adjacent violators)
 *                            pulls vertices towards their neighbours without ever overlapping.
 *   6. Routing             – edges follow their dummy vertices, end on the node outline and
 *                            spread their ports along the facing side.
 *
 * Deterministic and dependency free so it runs identically in the webview, the extension
 * host and unit tests.
 */

export type LayoutDirection = 'TB' | 'TD' | 'BT' | 'LR' | 'RL';
export type LayoutShapeKind = 'rect' | 'diamond' | 'circle' | 'ellipse';

export interface LayoutNodeInput {
  id: string;
  width: number;
  height: number;
  /** Innermost cluster the node belongs to. */
  cluster?: string;
  /** Outline used to clip edge endpoints. Defaults to `rect`. */
  shape?: LayoutShapeKind;
}

export interface LayoutEdgeInput {
  id: string;
  from: string;
  to: string;
  /** Size of the label badge; omitted for unlabelled edges. */
  labelWidth?: number;
  labelHeight?: number;
}

export interface LayoutClusterInput {
  id: string;
  parent?: string;
}

export interface LayoutOptions {
  direction?: LayoutDirection;
  /** Space between neighbouring nodes in a rank. */
  nodeSep?: number;
  /** Space between ranks. */
  rankSep?: number;
  /** Inner padding of a cluster box. */
  clusterPad?: number;
  /** Extra space at the top of a cluster box for its title. */
  clusterTitle?: number;
  margin?: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface LayoutEdgeResult {
  /** Polyline from the source outline to the target outline (real coordinates). */
  points: Point[];
  /** Center of the label badge, when the edge has one. */
  label?: Point;
  /** True when the edge is drawn against the main flow (part of a cycle). */
  reversed: boolean;
  selfLoop: boolean;
}

export interface LayoutResult {
  width: number;
  height: number;
  /** Top-left boxes of the nodes. */
  nodes: Map<string, Box>;
  edges: Map<string, LayoutEdgeResult>;
  clusters: Map<string, Box>;
}

interface Vertex {
  key: string;
  rank: number;
  /** Size in layout space: `w` runs along the rank, `h` across ranks. */
  w: number;
  h: number;
  kind: 'node' | 'dummy' | 'label' | 'border-l' | 'border-r';
  /** Cluster ancestry from outermost to innermost. */
  path: string[];
  borderOf?: string;
  order: number;
  x: number;
  y: number;
  up: Array<{ v: Vertex; w: number }>;
  down: Array<{ v: Vertex; w: number }>;
}

interface ChainEdge {
  input: LayoutEdgeInput;
  from: string;
  to: string;
  reversed: boolean;
  chain: Vertex[];
}

const DEFAULTS = {
  nodeSep: 36,
  rankSep: 48,
  clusterPad: 16,
  clusterTitle: 24,
  margin: 16,
};

export function layoutLayered(
  nodesIn: LayoutNodeInput[],
  edgesIn: LayoutEdgeInput[],
  clustersIn: LayoutClusterInput[] = [],
  options: LayoutOptions = {}
): LayoutResult {
  const direction = (options.direction || 'TB').toUpperCase() as LayoutDirection;
  const horizontal = direction === 'LR' || direction === 'RL';
  const nodeSep = options.nodeSep ?? DEFAULTS.nodeSep;
  const rankSep = options.rankSep ?? DEFAULTS.rankSep;
  const pad = options.clusterPad ?? DEFAULTS.clusterPad;
  const title = options.clusterTitle ?? DEFAULTS.clusterTitle;
  const margin = options.margin ?? DEFAULTS.margin;
  // Paddings in layout space: the title always sits at the real top of a cluster box.
  const crossStartPad = horizontal ? pad + title : pad;
  const rankStartPad = horizontal ? pad : pad + title;

  const nodeById = new Map<string, LayoutNodeInput>();
  for (const n of nodesIn) if (!nodeById.has(n.id)) nodeById.set(n.id, n);
  const nodes = Array.from(nodeById.values());
  const result: LayoutResult = { width: 0, height: 0, nodes: new Map(), edges: new Map(), clusters: new Map() };
  if (nodes.length === 0) return { ...result, width: margin * 2, height: margin * 2 };

  // ---- Cluster tree -----------------------------------------------------------------
  const clusterParent = new Map<string, string | undefined>();
  for (const c of clustersIn) clusterParent.set(c.id, c.parent && c.parent !== c.id ? c.parent : undefined);
  const clusterPath = (id: string | undefined): string[] => {
    const path: string[] = [];
    const seen = new Set<string>();
    let cur = id;
    while (cur && clusterParent.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      path.unshift(cur);
      cur = clusterParent.get(cur);
    }
    return path;
  };
  const nodePath = new Map<string, string[]>();
  for (const n of nodes) nodePath.set(n.id, clusterPath(n.cluster));
  const commonPath = (a: string[], b: string[]): string[] => {
    const out: string[] = [];
    for (let i = 0; i < Math.min(a.length, b.length) && a[i] === b[i]; i++) out.push(a[i]);
    return out;
  };

  // ---- 1. Cycle breaking ------------------------------------------------------------
  const edges = edgesIn.filter((e) => nodeById.has(e.from) && nodeById.has(e.to));
  const selfLoops = edges.filter((e) => e.from === e.to);
  const realEdges = edges.filter((e) => e.from !== e.to);
  const outEdges = new Map<string, LayoutEdgeInput[]>();
  for (const n of nodes) outEdges.set(n.id, []);
  for (const e of realEdges) outEdges.get(e.from)!.push(e);

  const reversedEdges = new Set<LayoutEdgeInput>();
  const state = new Map<string, 1 | 2>();
  const dfs = (start: string) => {
    const stack: Array<{ id: string; i: number }> = [{ id: start, i: 0 }];
    state.set(start, 1);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const list = outEdges.get(top.id)!;
      if (top.i >= list.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const e = list[top.i++];
      const s = state.get(e.to);
      if (s === 1) reversedEdges.add(e);
      else if (s === undefined) {
        state.set(e.to, 1);
        stack.push({ id: e.to, i: 0 });
      }
    }
  };
  const inDeg = new Map<string, number>();
  for (const e of realEdges) inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
  // Start from real sources first so the natural entry points stay on top.
  for (const n of nodes) if (!inDeg.get(n.id) && !state.has(n.id)) dfs(n.id);
  for (const n of nodes) if (!state.has(n.id)) dfs(n.id);

  const dag = realEdges.map((e) => {
    const rev = reversedEdges.has(e);
    return { input: e, from: rev ? e.to : e.from, to: rev ? e.from : e.to, reversed: rev };
  });

  // ---- 2. Ranking -------------------------------------------------------------------
  const hasLabels = realEdges.some((e) => (e.labelWidth || 0) > 0);
  const minLen = hasLabels ? 2 : 1;
  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  for (const n of nodes) {
    preds.set(n.id, []);
    succs.set(n.id, []);
  }
  for (const e of dag) {
    succs.get(e.from)!.push(e.to);
    preds.get(e.to)!.push(e.from);
  }
  const rank = new Map<string, number>();
  const indeg = new Map<string, number>();
  for (const n of nodes) indeg.set(n.id, preds.get(n.id)!.length);
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  for (const id of queue) rank.set(id, 0);
  for (let qi = 0; qi < queue.length; qi++) {
    const u = queue[qi];
    for (const v of succs.get(u)!) {
      rank.set(v, Math.max(rank.get(v) ?? 0, rank.get(u)! + minLen));
      indeg.set(v, indeg.get(v)! - 1);
      if (indeg.get(v) === 0) queue.push(v);
    }
  }
  for (const n of nodes) if (!rank.has(n.id)) rank.set(n.id, 0);
  // Tighten: pull nodes without predecessors down next to their closest successor.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = queue.length - 1; i >= 0; i--) {
      const id = queue[i];
      if (preds.get(id)!.length > 0 || succs.get(id)!.length === 0) continue;
      const target = Math.min(...succs.get(id)!.map((s) => rank.get(s)!)) - minLen;
      if (target > rank.get(id)!) rank.set(id, target);
    }
  }
  const minRank = Math.min(...Array.from(rank.values()));
  for (const [k, v] of rank) rank.set(k, v - minRank);
  const maxRank = Math.max(...Array.from(rank.values()));

  // ---- 3. Vertices, dummies and cluster borders ---------------------------------------
  const sizeOf = (w: number, h: number) => (horizontal ? { w: h, h: w } : { w, h });
  const layers: Vertex[][] = Array.from({ length: maxRank + 1 }, () => []);
  const mkVertex = (key: string, r: number, w: number, h: number, kind: Vertex['kind'], path: string[]): Vertex => {
    const v: Vertex = { key, rank: r, w, h, kind, path, order: 0, x: 0, y: 0, up: [], down: [] };
    layers[r].push(v);
    return v;
  };
  const vertexOf = new Map<string, Vertex>();
  // Initial order: DFS discovery order from the sources, so siblings stay in source order.
  const discovery: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      discovery.push(cur);
      const next = succs.get(cur)!;
      for (let i = next.length - 1; i >= 0; i--) if (!seen.has(next[i])) stack.push(next[i]);
    }
  };
  for (const n of nodes) if (preds.get(n.id)!.length === 0) visit(n.id);
  for (const n of nodes) visit(n.id);
  for (const id of discovery) {
    const n = nodeById.get(id)!;
    const s = sizeOf(n.width, n.height);
    vertexOf.set(id, mkVertex(`n:${id}`, rank.get(id)!, s.w, s.h, 'node', nodePath.get(id)!));
  }

  const link = (a: Vertex, b: Vertex, w: number) => {
    a.down.push({ v: b, w });
    b.up.push({ v: a, w });
  };
  const chains: ChainEdge[] = [];
  dag.forEach((e, idx) => {
    const a = vertexOf.get(e.from)!;
    const b = vertexOf.get(e.to)!;
    const path = commonPath(a.path, b.path);
    const chain: Vertex[] = [a];
    const span = b.rank - a.rank;
    const labelRank = e.input.labelWidth ? a.rank + Math.max(1, Math.floor(span / 2)) : -1;
    for (let r = a.rank + 1; r < b.rank; r++) {
      if (r === labelRank) {
        const s = sizeOf(e.input.labelWidth || 0, e.input.labelHeight || 0);
        chain.push(mkVertex(`l:${idx}`, r, s.w, s.h, 'label', path));
      } else {
        chain.push(mkVertex(`d:${idx}:${r}`, r, 0, 0, 'dummy', path));
      }
    }
    chain.push(b);
    for (let i = 0; i + 1 < chain.length; i++) {
      const bothDummy = chain[i].kind !== 'node' && chain[i + 1].kind !== 'node';
      const oneDummy = chain[i].kind !== 'node' || chain[i + 1].kind !== 'node';
      link(chain[i], chain[i + 1], bothDummy ? 8 : oneDummy ? 2 : 1);
    }
    chains.push({ input: e.input, from: e.from, to: e.to, reversed: e.reversed, chain });
  });

  // Rank span of each cluster (including nested clusters).
  const clusterSpan = new Map<string, { min: number; max: number }>();
  for (const n of nodes) {
    const r = rank.get(n.id)!;
    for (const c of nodePath.get(n.id)!) {
      const s = clusterSpan.get(c);
      if (!s) clusterSpan.set(c, { min: r, max: r });
      else {
        s.min = Math.min(s.min, r);
        s.max = Math.max(s.max, r);
      }
    }
  }
  const borders = new Map<string, { l: Vertex[]; r: Vertex[] }>();
  for (const [c, span] of clusterSpan) {
    const path = clusterPath(c);
    const b = { l: [] as Vertex[], r: [] as Vertex[] };
    for (let r = span.min; r <= span.max; r++) {
      const l = mkVertex(`bl:${c}:${r}`, r, 0, 0, 'border-l', path);
      const rr = mkVertex(`br:${c}:${r}`, r, 0, 0, 'border-r', path);
      l.borderOf = c;
      rr.borderOf = c;
      b.l.push(l);
      b.r.push(rr);
    }
    borders.set(c, b);
  }

  // ---- 4. Ordering --------------------------------------------------------------------
  const setOrder = (layer: Vertex[]) => layer.forEach((v, i) => (v.order = i));
  // Cluster-contiguous sort of one layer by a value per vertex.
  const sortLayer = (layer: Vertex[], value: (v: Vertex) => number | undefined): Vertex[] => {
    const sortGroup = (members: Vertex[], depth: number): { list: Vertex[]; value: number } => {
      const items: Array<{ list: Vertex[]; value: number; pos: number }> = [];
      const groups = new Map<string, Vertex[]>();
      const groupFirst = new Map<string, number>();
      for (const v of members) {
        const c = v.path[depth];
        if (c === undefined) {
          const val = value(v);
          items.push({ list: [v], value: val ?? v.order, pos: v.order });
        } else {
          if (!groups.has(c)) {
            groups.set(c, []);
            groupFirst.set(c, v.order);
          }
          groups.get(c)!.push(v);
        }
      }
      for (const [c, list] of groups) {
        const left = list.filter((v) => v.borderOf === c && v.kind === 'border-l');
        const right = list.filter((v) => v.borderOf === c && v.kind === 'border-r');
        const inner = list.filter((v) => !(v.borderOf === c));
        const sorted = inner.length > 0 ? sortGroup(inner, depth + 1) : { list: [], value: NaN };
        let val = sorted.value;
        if (Number.isNaN(val)) val = groupFirst.get(c)!;
        items.push({ list: [...left, ...sorted.list, ...right], value: val, pos: groupFirst.get(c)! });
      }
      items.sort((a, b) => a.value - b.value || a.pos - b.pos);
      const list = items.flatMap((i) => i.list);
      const vals = members.map(value).filter((v): v is number => v !== undefined);
      return { list, value: vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : NaN };
    };
    return sortGroup(layer, 0).list;
  };

  const barycenter = (v: Vertex, dir: 'up' | 'down'): number | undefined => {
    const nb = dir === 'up' ? v.up : v.down;
    if (nb.length === 0) return undefined;
    let s = 0;
    let w = 0;
    for (const n of nb) {
      s += n.v.order * n.w;
      w += n.w;
    }
    return s / w;
  };

  const countCrossings = (): number => {
    let total = 0;
    for (let r = 0; r < maxRank; r++) {
      const segs: Array<[number, number, number]> = [];
      for (const v of layers[r]) for (const d of v.down) segs.push([v.order, d.v.order, d.w]);
      for (let i = 0; i < segs.length; i++) {
        for (let j = i + 1; j < segs.length; j++) {
          const [a1, b1, w1] = segs[i];
          const [a2, b2, w2] = segs[j];
          if ((a1 - a2) * (b1 - b2) < 0) total += w1 * w2;
        }
      }
    }
    return total;
  };

  // Initial order honours discovery order (layers were filled in that order) and clusters.
  for (let r = 0; r <= maxRank; r++) {
    setOrder(layers[r]);
    layers[r] = sortLayer(layers[r], () => undefined);
    setOrder(layers[r]);
  }
  let best = layers.map((l) => l.slice());
  let bestCross = countCrossings();
  for (let iter = 0; iter < 24 && bestCross > 0; iter++) {
    const downward = iter % 2 === 0;
    const rs = downward ? range(1, maxRank) : range(maxRank - 1, 0);
    for (const r of rs) {
      const dir = downward ? 'up' : 'down';
      layers[r] = sortLayer(layers[r], (v) => barycenter(v, dir));
      setOrder(layers[r]);
    }
    const cross = countCrossings();
    if (cross < bestCross) {
      bestCross = cross;
      best = layers.map((l) => l.slice());
    }
  }
  for (let r = 0; r <= maxRank; r++) {
    layers[r] = best[r];
    setOrder(layers[r]);
  }

  // ---- 5. Placement -----------------------------------------------------------------
  const isRealish = (v: Vertex) => v.kind === 'node' || v.kind === 'label';
  const gapBetween = (a: Vertex, b: Vertex): number => {
    let gap = a.w / 2 + b.w / 2;
    if (a.kind === 'border-l') {
      gap += crossStartPad;
    } else if (b.kind === 'border-r') {
      gap += pad;
    } else if (b.kind === 'border-l' || a.kind === 'border-r') {
      gap += nodeSep / 2;
    } else if (isRealish(a) && isRealish(b)) {
      gap += nodeSep;
    } else if (isRealish(a) || isRealish(b)) {
      gap += nodeSep / 2;
    } else {
      gap += 10;
    }
    return gap;
  };

  // Initial packed positions, centred per layer.
  for (const layer of layers) {
    let x = 0;
    layer.forEach((v, i) => {
      if (i > 0) x += gapBetween(layer[i - 1], v);
      v.x = x;
    });
    const mid = x / 2;
    for (const v of layer) v.x -= mid;
  }

  const placeLayer = (layer: Vertex[], desired: (v: Vertex) => { x: number; w: number }) => {
    if (layer.length === 0) return;
    const offsets: number[] = [0];
    for (let i = 1; i < layer.length; i++) offsets[i] = offsets[i - 1] + gapBetween(layer[i - 1], layer[i]);
    // Pool adjacent violators on y_i = x_i - offset_i (must be non-decreasing).
    const blocks: Array<{ sum: number; weight: number; count: number }> = [];
    layer.forEach((v, i) => {
      const d = desired(v);
      blocks.push({ sum: (d.x - offsets[i]) * d.w, weight: d.w, count: 1 });
      while (blocks.length > 1) {
        const b = blocks[blocks.length - 1];
        const a = blocks[blocks.length - 2];
        if (a.sum / a.weight <= b.sum / b.weight) break;
        blocks.splice(blocks.length - 2, 2, { sum: a.sum + b.sum, weight: a.weight + b.weight, count: a.count + b.count });
      }
    });
    let i = 0;
    for (const b of blocks) {
      const y = b.sum / b.weight;
      for (let k = 0; k < b.count; k++, i++) layer[i].x = y + offsets[i];
    }
  };

  // Everything drawn inside a cluster box: its nodes, edge vertices, nested borders.
  const clusterMembers = new Map<string, Vertex[]>();
  for (const c of clusterSpan.keys()) clusterMembers.set(c, []);
  for (const layer of layers) {
    for (const v of layer) {
      for (const c of v.path) if (v.borderOf !== c) clusterMembers.get(c)?.push(v);
    }
  }
  /** Box edges implied by the members (in every rank), padding included. */
  const clusterEdges = (c: string) => {
    let left = Infinity;
    let right = -Infinity;
    for (const v of clusterMembers.get(c) || []) {
      left = Math.min(left, v.x - v.w / 2);
      right = Math.max(right, v.x + v.w / 2);
    }
    return { left: left - crossStartPad, right: right + pad };
  };
  let borderWeight = 0.5;
  const desiredFor = (mode: 'up' | 'down' | 'both') => (v: Vertex) => {
    if (v.borderOf) {
      // Borders in every rank move to the box edge, pushing outside vertices clear of it.
      const e = clusterEdges(v.borderOf);
      return { x: v.kind === 'border-l' ? e.left : e.right, w: borderWeight };
    }
    const nb = mode === 'up' ? v.up : mode === 'down' ? v.down : [...v.up, ...v.down];
    if (nb.length === 0) return { x: v.x, w: 0.05 };
    let s = 0;
    let w = 0;
    for (const n of nb) {
      s += n.v.x * n.w;
      w += n.w;
    }
    return { x: s / w, w };
  };
  for (let iter = 0; iter < 12; iter++) {
    for (let r = 1; r <= maxRank; r++) placeLayer(layers[r], desiredFor('up'));
    for (let r = maxRank - 1; r >= 0; r--) placeLayer(layers[r], desiredFor('down'));
  }
  for (let iter = 0; iter < 4; iter++) {
    for (let r = 0; r <= maxRank; r++) placeLayer(layers[r], desiredFor('both'));
  }
  // Firm up cluster borders last so boxes are rectangles that no outside vertex enters.
  borderWeight = 50;
  for (let iter = 0; iter < 3; iter++) {
    for (let r = 0; r <= maxRank; r++) placeLayer(layers[r], desiredFor('both'));
  }

  // Rank coordinates, with extra room where clusters open and close.
  const extraBefore = new Array(maxRank + 1).fill(0);
  const extraAfter = new Array(maxRank + 1).fill(0);
  for (const [c, span] of clusterSpan) {
    const path = clusterPath(c);
    const openingHere = path.filter((p) => clusterSpan.get(p)!.min === span.min).length;
    const closingHere = path.filter((p) => clusterSpan.get(p)!.max === span.max).length;
    extraBefore[span.min] = Math.max(extraBefore[span.min], openingHere * rankStartPad);
    extraAfter[span.max] = Math.max(extraAfter[span.max], closingHere * pad);
  }
  const rankH = layers.map((l) => Math.max(0, ...l.map((v) => v.h)));
  const sep = hasLabels ? Math.round(rankSep * 0.5) : rankSep;
  const rankY: number[] = [];
  let y = 0;
  for (let r = 0; r <= maxRank; r++) {
    y += extraBefore[r];
    rankY[r] = y + rankH[r] / 2;
    // Empty ranks (possible between components) take no space.
    y += rankH[r] + extraAfter[r] + (r < maxRank && layers[r].length > 0 ? sep : 0);
  }
  for (const layer of layers) for (const v of layer) v.y = rankY[v.rank];

  // ---- Cluster boxes (layout space) ---------------------------------------------------
  const clusterBoxes = new Map<string, { x0: number; x1: number; y0: number; y1: number }>();
  const clusterIds = Array.from(clusterSpan.keys()).sort((a, b) => clusterPath(b).length - clusterPath(a).length);
  for (const c of clusterIds) {
    const e = clusterEdges(c);
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const n of nodes) {
      if (!nodePath.get(n.id)!.includes(c)) continue;
      const v = vertexOf.get(n.id)!;
      y0 = Math.min(y0, v.y - v.h / 2);
      y1 = Math.max(y1, v.y + v.h / 2);
    }
    for (const [child, box] of clusterBoxes) {
      if (clusterParent.get(child) === c) {
        y0 = Math.min(y0, box.y0);
        y1 = Math.max(y1, box.y1);
      }
    }
    clusterBoxes.set(c, { x0: e.left, x1: e.right, y0: y0 - rankStartPad, y1: y1 + pad });
  }

  // ---- Bounds & transform --------------------------------------------------------------
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const layer of layers) {
    for (const v of layer) {
      minX = Math.min(minX, v.x - v.w / 2);
      maxX = Math.max(maxX, v.x + v.w / 2);
      minY = Math.min(minY, v.y - v.h / 2);
      maxY = Math.max(maxY, v.y + v.h / 2);
    }
  }
  for (const b of clusterBoxes.values()) {
    minX = Math.min(minX, b.x0);
    maxX = Math.max(maxX, b.x1);
    minY = Math.min(minY, b.y0);
    maxY = Math.max(maxY, b.y1);
  }
  // Self loops stick out on the cross-axis end side of their node.
  const loopExtent = selfLoops.length > 0 ? 28 : 0;
  maxX += loopExtent;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const toReal = (p: Point): Point => {
    const lx = p.x - minX; // cross axis
    const ly = p.y - minY; // rank axis
    let rx = horizontal ? ly : lx;
    let ry = horizontal ? lx : ly;
    if (direction === 'BT') ry = spanY - ly;
    if (direction === 'RL') rx = spanY - ly;
    return { x: rx + margin, y: ry + margin };
  };
  const realSizeX = horizontal ? spanY : spanX;
  const realSizeY = horizontal ? spanX : spanY;
  result.width = Math.ceil(realSizeX + margin * 2);
  result.height = Math.ceil(realSizeY + margin * 2);

  for (const n of nodes) {
    const v = vertexOf.get(n.id)!;
    const c = toReal({ x: v.x, y: v.y });
    result.nodes.set(n.id, { x: c.x - n.width / 2, y: c.y - n.height / 2, width: n.width, height: n.height });
  }
  for (const [c, b] of clusterBoxes) {
    const p1 = toReal({ x: b.x0, y: b.y0 });
    const p2 = toReal({ x: b.x1, y: b.y1 });
    result.clusters.set(c, {
      x: Math.min(p1.x, p2.x),
      y: Math.min(p1.y, p2.y),
      width: Math.abs(p2.x - p1.x),
      height: Math.abs(p2.y - p1.y),
    });
  }

  // ---- 6. Routing ---------------------------------------------------------------------
  const flowAxis: 'x' | 'y' = horizontal ? 'x' : 'y';
  const crossAxis: 'x' | 'y' = horizontal ? 'y' : 'x';
  type End = { edge: string; node: string; toward: Point; forward: boolean };
  const ends: End[] = [];
  const routes = new Map<string, { pts: Point[]; label?: Point; reversed: boolean }>();
  for (const ch of chains) {
    // An unlabelled edge that only spans the extra rank reserved for labels goes
    // straight from node to node instead of bending through its single dummy.
    const route = ch.chain.length === 3 && ch.chain[1].kind === 'dummy' && minLen === 2 ? [ch.chain[0], ch.chain[2]] : ch.chain;
    let pts = route.map((v) => toReal({ x: v.x, y: v.y }));
    const labelV = ch.chain.find((v) => v.kind === 'label');
    if (ch.reversed) pts = pts.reverse();
    const src = ch.reversed ? ch.to : ch.from;
    const dst = ch.reversed ? ch.from : ch.to;
    routes.set(ch.input.id, {
      pts,
      label: labelV ? toReal({ x: labelV.x, y: labelV.y }) : undefined,
      reversed: ch.reversed,
    });
    ends.push({ edge: ch.input.id + '#s', node: src, toward: pts[1], forward: true });
    ends.push({ edge: ch.input.id + '#t', node: dst, toward: pts[pts.length - 2], forward: false });
  }

  // Ports: edges leaving/entering the same side of a node are spread along that side,
  // ordered by where they are heading, so arrows never pile onto a single point.
  const portOf = new Map<string, Point>();
  const bySide = new Map<string, End[]>();
  for (const e of ends) {
    const box = result.nodes.get(e.node)!;
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const after = e.toward[flowAxis] > center[flowAxis];
    const key = `${e.node}|${after ? 'after' : 'before'}`;
    if (!bySide.has(key)) bySide.set(key, []);
    bySide.get(key)!.push(e);
  }
  for (const [key, list] of bySide) {
    const [nodeId, side] = key.split('|');
    const node = nodeById.get(nodeId)!;
    const box = result.nodes.get(nodeId)!;
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const half = { x: box.width / 2, y: box.height / 2 };
    list.sort((a, b) => a.toward[crossAxis] - b.toward[crossAxis]);
    const spreadable = (node.shape || 'rect') === 'rect';
    const span = spreadable ? Math.min(half[crossAxis] * 1.2, (list.length - 1) * 14) : 0;
    list.forEach((e, i) => {
      const t = list.length > 1 ? i / (list.length - 1) - 0.5 : 0;
      const p: Point = { x: 0, y: 0 };
      p[crossAxis] = center[crossAxis] + t * span;
      p[flowAxis] = center[flowAxis] + (side === 'after' ? 1 : -1) * half[flowAxis];
      if (!spreadable) {
        const clipped = clipToShape(node.shape || 'rect', center, half, e.toward);
        // Diamonds and circles: use the tip when heading straight along the flow.
        const straight = Math.abs(e.toward[crossAxis] - center[crossAxis]) < half[crossAxis] * 0.5;
        portOf.set(e.edge, straight ? p : clipped);
      } else {
        portOf.set(e.edge, p);
      }
    });
  }

  for (const ch of chains) {
    const r = routes.get(ch.input.id)!;
    const pts = r.pts.slice();
    pts[0] = portOf.get(ch.input.id + '#s')!;
    pts[pts.length - 1] = portOf.get(ch.input.id + '#t')!;
    result.edges.set(ch.input.id, { points: pts, label: r.label, reversed: r.reversed, selfLoop: false });
  }

  for (const e of selfLoops) {
    const box = result.nodes.get(e.from)!;
    const pts: Point[] = horizontal
      ? [
          { x: box.x + box.width * 0.35, y: box.y + box.height },
          { x: box.x + box.width / 2, y: box.y + box.height + loopExtent },
          { x: box.x + box.width * 0.65, y: box.y + box.height },
        ]
      : [
          { x: box.x + box.width, y: box.y + box.height * 0.3 },
          { x: box.x + box.width + loopExtent, y: box.y + box.height / 2 },
          { x: box.x + box.width, y: box.y + box.height * 0.7 },
        ];
    result.edges.set(e.id, {
      points: pts,
      label: e.labelWidth ? pts[1] : undefined,
      reversed: false,
      selfLoop: true,
    });
  }

  return result;
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  if (from <= to) for (let i = from; i <= to; i++) out.push(i);
  else for (let i = from; i >= to; i--) out.push(i);
  return out;
}

/** Point where the ray from the shape center towards `toward` leaves the outline. */
export function clipToShape(shape: LayoutShapeKind, center: Point, half: Point, toward: Point): Point {
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  if (dx === 0 && dy === 0) return { x: center.x, y: center.y + half.y };
  let t: number;
  switch (shape) {
    case 'diamond':
      t = 1 / (Math.abs(dx) / half.x + Math.abs(dy) / half.y);
      break;
    case 'circle':
    case 'ellipse':
      t = 1 / Math.sqrt((dx * dx) / (half.x * half.x) + (dy * dy) / (half.y * half.y));
      break;
    default:
      t = Math.min(dx !== 0 ? half.x / Math.abs(dx) : Infinity, dy !== 0 ? half.y / Math.abs(dy) : Infinity);
  }
  return { x: center.x + dx * t, y: center.y + dy * t };
}

/**
 * Smooth SVG path through routed points. Each segment is a cubic bezier whose tangents
 * follow the flow axis, so edges leave and enter nodes straight and bend in between.
 */
export function routedPath(points: Point[], horizontal: boolean): string {
  if (points.length === 0) return '';
  const r = (n: number) => Math.round(n * 10) / 10;
  const n = points.length;
  // Hermite tangents: along the flow axis at both ends (edges leave and enter nodes
  // straight), Catmull-Rom in between (smooth through dummy and label vertices).
  const tangents: Point[] = points.map((p, i) => {
    if (i === 0 || i === n - 1) {
      const other = i === 0 ? points[1] : points[n - 2];
      const sign = i === 0 ? 1 : -1;
      return horizontal
        ? { x: sign * (other.x - p.x) * 1.5, y: 0 }
        : { x: 0, y: sign * (other.y - p.y) * 1.5 };
    }
    return { x: (points[i + 1].x - points[i - 1].x) / 2, y: (points[i + 1].y - points[i - 1].y) / 2 };
  });
  let d = `M ${r(points[0].x)} ${r(points[0].y)}`;
  for (let i = 1; i < n; i++) {
    const a = points[i - 1];
    const b = points[i];
    const ta = tangents[i - 1];
    const tb = tangents[i];
    d += ` C ${r(a.x + ta.x / 3)} ${r(a.y + ta.y / 3)}, ${r(b.x - tb.x / 3)} ${r(b.y - tb.y / 3)}, ${r(b.x)} ${r(b.y)}`;
  }
  return d;
}

/** Path for a self loop routed by `layoutLayered` (bulges out by ~the loop extent). */
export function selfLoopPath(points: Point[], horizontal: boolean): string {
  const [a, m, b] = points;
  if (horizontal) {
    const dy = (m.y - a.y) * 1.3;
    return `M ${a.x} ${a.y} C ${a.x - 6} ${a.y + dy}, ${b.x + 6} ${b.y + dy}, ${b.x} ${b.y}`;
  }
  const dx = (m.x - a.x) * 1.3;
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y - 6}, ${b.x + dx} ${b.y + 6}, ${b.x} ${b.y}`;
}
