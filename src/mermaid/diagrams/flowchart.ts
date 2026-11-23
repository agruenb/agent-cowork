/**
 * Flowchart and Graph diagram parser, layout engine, and SVG renderer.
 */

import {
  FlowchartGraph,
  FlowchartNode,
  FlowchartEdge,
  FlowchartSubgraph,
  MermaidNodeStyle,
  NodeShape,
} from '../types';
import {
  renderNodeShapeSvg,
  renderMultilineTextSvg,
  escapeXml,
  mmAttrs,
  applyShapeStyle,
  normalizeMatchLabel,
  wrapLabel,
  contrastTextFor,
} from '../svgUtils';
import { layoutLayered, routedPath, selfLoopPath, LayoutShapeKind } from '../layout/layered';

/** Result of parsing one node token such as `A[Label]:::warn`. */
export interface ParsedNodeToken {
  id: string;
  label: string;
  shape: NodeShape;
  /** True when the token carried an explicit label/shape bracket. */
  hasLabel: boolean;
  classes: string[];
}

const NODE_ID = '[a-zA-Z0-9_.-]+';

/**
 * Strips one level of surrounding double quotes from a label (`A["Cost ($)"]`).
 */
function unquoteLabel(label: string): string {
  const t = label.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1);
  return label;
}

/**
 * Parses node shape token from a string.
 */
export function parseNodeToken(token: string): ParsedNodeToken | null {
  let t = token.trim();
  if (!t) return null;

  // Class shorthand suffix: A[Label]:::warn:::bold
  const classes: string[] = [];
  const classMatch = t.match(/((?::::[a-zA-Z0-9_-]+)+)$/);
  if (classMatch) {
    classes.push(...classMatch[1].split(':::').filter(Boolean));
    t = t.slice(0, t.length - classMatch[1].length).trim();
  }

  const shapes: Array<[RegExp, NodeShape]> = [
    [new RegExp(`^(${NODE_ID})\\s*\\(\\[(.*?)\\]\\)$`), 'stadium'],
    [new RegExp(`^(${NODE_ID})\\s*\\[\\[(.*?)\\]\\]$`), 'subroutine'],
    [new RegExp(`^(${NODE_ID})\\s*\\[\\((.*?)\\)\\]$`), 'cylinder'],
    [new RegExp(`^(${NODE_ID})\\s*\\(\\((.*?)\\)\\)$`), 'circle'],
    [new RegExp(`^(${NODE_ID})\\s*\\{\\{(.*?)\\}\\}$`), 'hexagon'],
    [new RegExp(`^(${NODE_ID})\\s*\\[\\/(.*?)\\\\\\]$`), 'trapezoid'],
    [new RegExp(`^(${NODE_ID})\\s*\\[\\\\(.*?)\\/\\]$`), 'trapezoid-inv'],
    [new RegExp(`^(${NODE_ID})\\s*\\[\\/(.*?)\\/\\]$`), 'parallelogram'],
    [new RegExp(`^(${NODE_ID})\\s*\\[\\\\(.*?)\\\\\\]$`), 'parallelogram-inv'],
    [new RegExp(`^(${NODE_ID})\\s*>\\s*(.*?)\\]$`), 'flag'],
    [new RegExp(`^(${NODE_ID})\\s*\\{(.*?)\\}$`), 'diamond'],
    [new RegExp(`^(${NODE_ID})\\s*\\((.*?)\\)$`), 'rounded'],
    [new RegExp(`^(${NODE_ID})\\s*\\[(.*?)\\]$`), 'rect'],
  ];

  for (const [re, shape] of shapes) {
    const match = t.match(re);
    if (match) {
      return { id: match[1], label: unquoteLabel(match[2]), shape, hasLabel: true, classes };
    }
  }

  // Plain identifier
  const plain = t.match(new RegExp(`^(${NODE_ID})$`));
  if (plain) return { id: plain[1], label: plain[1], shape: 'rounded', hasLabel: false, classes };

  return null;
}

/** Bracket pairs used to write a node token for a given shape. */
export const FLOWCHART_SHAPE_BRACKETS: Record<NodeShape, [string, string]> = {
  rect: ['[', ']'],
  rounded: ['(', ')'],
  stadium: ['([', '])'],
  subroutine: ['[[', ']]'],
  cylinder: ['[(', ')]'],
  circle: ['((', '))'],
  flag: ['>', ']'],
  diamond: ['{', '}'],
  hexagon: ['{{', '}}'],
  parallelogram: ['[/', '/]'],
  'parallelogram-inv': ['[\\', '\\]'],
  trapezoid: ['[/', '\\]'],
  'trapezoid-inv': ['[\\', '/]'],
};

/**
 * Formats a label so it is safe inside node brackets: labels with characters that
 * would end the bracket or confuse the connector parser are wrapped in quotes.
 */
export function formatNodeLabel(label: string): string {
  const clean = label.replace(/"/g, "'").replace(/\r?\n/g, ' ').trim();
  if (/[()[\]{}|<>]|-->|---|==>|-\.-/.test(clean)) return `"${clean}"`;
  return clean;
}

/** Writes a node token `id<open>label<close>:::classes`. */
export function formatNodeToken(id: string, label: string, shape: NodeShape, classes: string[] = []): string {
  const [open, close] = FLOWCHART_SHAPE_BRACKETS[shape] || FLOWCHART_SHAPE_BRACKETS.rect;
  const suffix = classes.map((c) => `:::${c}`).join('');
  return `${id}${open}${formatNodeLabel(label)}${close}${suffix}`;
}

/**
 * Connector operators: -->, ---, -.->, -.-, ==>, ===, longer variants (`--->`), two-way
 * arrows (`<-->`, `<-.->`, `<==>`), with optional `|label|` or inline `-- label -->`.
 */
const CONNECTOR_REGEX = /(<?-{2,}>\|.*?\||-{3,}\|.*?\||<?={2,}>\|.*?\||={3,}\|.*?\||<?-\.+->\|.*?\||--\s*[^-|>][^|]*?\s*-->|-\.\s*[^.|>][^|]*?\s*\.->|==\s*[^=|>][^|]*?\s*==>|<?-{2,}>|-{3,}|<?-\.+->|-\.+-|<?={2,}>|={3,})/g;

export interface FlowchartLinePart {
  text: string;
  start: number;
  end: number;
}

/**
 * Splits one flowchart statement into node segments and the connectors between them,
 * keeping character offsets so edits can patch a single token in place.
 */
export function splitFlowchartStatement(line: string): {
  segments: FlowchartLinePart[];
  connectors: FlowchartLinePart[];
} {
  const connectors: FlowchartLinePart[] = [];
  const re = new RegExp(CONNECTOR_REGEX.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    connectors.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  }
  const segments: FlowchartLinePart[] = [];
  let last = 0;
  for (const conn of connectors) {
    segments.push({ text: line.substring(last, conn.start), start: last, end: conn.start });
    last = conn.end;
  }
  segments.push({ text: line.substring(last), start: last, end: line.length });
  return { segments, connectors };
}

/**
 * Parses the semantics of one connector token.
 */
export function parseConnector(rawConnText: string): {
  linkType: 'solid' | 'dashed' | 'thick';
  arrowType: 'arrow' | 'none';
  label: string;
  /** `<-->` style: arrowheads on both ends. */
  bidirectional: boolean;
} {
  let linkType: 'solid' | 'dashed' | 'thick' = 'solid';
  let arrowType: 'arrow' | 'none' = 'arrow';
  let label = '';
  const bidirectional = rawConnText.startsWith('<');
  const connText = bidirectional ? rawConnText.slice(1) : rawConnText;

  if (connText.startsWith('-.')) linkType = 'dashed';
  if (connText.startsWith('==')) linkType = 'thick';

  const base = connText.replace(/\|.*?\|/, '').trim();
  if (!base.endsWith('>')) {
    arrowType = 'none';
  }

  const pipeLabel = connText.match(/\|(.*?)\|/);
  if (pipeLabel) {
    label = pipeLabel[1].trim();
  } else {
    const inlineLabel = connText.match(/^(?:--|-\.|==)\s*(.*?)\s*(?:-->|\.->|==>)$/);
    if (inlineLabel && inlineLabel[1]) {
      label = inlineLabel[1].trim();
    }
  }
  return { linkType, arrowType, label: unquoteLabel(label), bidirectional: bidirectional && arrowType === 'arrow' };
}

/**
 * Parses a `fill:#fff,stroke:#333,color:#000` style declaration.
 */
export function parseStyleDecl(decl: string): MermaidNodeStyle {
  const style: MermaidNodeStyle = {};
  for (const part of decl.split(',')) {
    const [rawKey, ...rest] = part.split(':');
    const key = (rawKey || '').trim().toLowerCase();
    const value = rest.join(':').trim().replace(/;$/, '');
    if (!value || /[<>"]/.test(value)) continue;
    if (key === 'fill') style.fill = value;
    else if (key === 'stroke') style.stroke = value;
    else if (key === 'color') style.color = value;
    else if (key === 'stroke-width') style.strokeWidth = value;
  }
  return style;
}

/**
 * Removes a trailing statement separator and inline `%%` comment from a statement.
 */
function cleanStatement(rawLine: string): string {
  let line = rawLine.trim();
  const commentIdx = line.indexOf('%%');
  if (commentIdx > 0) line = line.slice(0, commentIdx).trim();
  return line.replace(/;+\s*$/, '').trim();
}

/**
 * Parses flowchart/graph mermaid code.
 * @param lineOffset number of lines that precede `code` in the original source
 *   (so element `srcLine`s are relative to the untrimmed code block).
 */
export function parseFlowchart(code: string, lineOffset = 0): FlowchartGraph {
  const lines = code.split('\n');
  let direction: 'TD' | 'TB' | 'BT' | 'LR' | 'RL' = 'TD';
  const nodes = new Map<string, FlowchartNode>();
  const edges: FlowchartEdge[] = [];
  const subgraphs: FlowchartSubgraph[] = [];
  const classDefs = new Map<string, MermaidNodeStyle>();
  const directStyles = new Map<string, MermaidNodeStyle>();
  const classAssignments = new Map<string, string[]>();

  const subgraphStack: FlowchartSubgraph[] = [];

  const touchNode = (parsed: ParsedNodeToken, lineNo: number): FlowchartNode => {
    const currentSubgraph = subgraphStack[subgraphStack.length - 1] || null;
    let node = nodes.get(parsed.id);
    if (!node) {
      node = {
        id: parsed.id,
        label: parsed.label || parsed.id,
        shape: parsed.shape,
        subgraphId: currentSubgraph ? currentSubgraph.id : undefined,
        srcLine: lineNo,
        srcEndLine: lineNo,
      };
      if (parsed.hasLabel) node.defLine = lineNo;
      nodes.set(parsed.id, node);
    } else if (parsed.hasLabel) {
      node.label = parsed.label || parsed.id;
      node.shape = parsed.shape;
      node.defLine = lineNo;
    }
    if (parsed.classes.length > 0) {
      node.classes = [...(node.classes || []), ...parsed.classes];
    }
    if (currentSubgraph && !currentSubgraph.nodeIds.includes(node.id)) {
      currentSubgraph.nodeIds.push(node.id);
      node.subgraphId = currentSubgraph.id;
    }
    return node;
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1 + lineOffset;
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    const line = cleanStatement(lines[i]);
    if (!line) continue;

    // Check header
    const headerMatch = line.match(/^(?:graph|flowchart)\s+(TD|TB|BT|LR|RL)/i);
    if (headerMatch) {
      direction = headerMatch[1].toUpperCase() as 'TD' | 'TB' | 'BT' | 'LR' | 'RL';
      continue;
    }
    if (/^(?:graph|flowchart)$/i.test(line)) continue;

    // Statements that do not create nodes
    const styleMatch = line.match(/^style\s+([a-zA-Z0-9_.-]+)\s+(.+)$/i);
    if (styleMatch) {
      directStyles.set(styleMatch[1], { ...(directStyles.get(styleMatch[1]) || {}), ...parseStyleDecl(styleMatch[2]) });
      continue;
    }
    const classDefMatch = line.match(/^classDef\s+([a-zA-Z0-9_,-]+)\s+(.+)$/i);
    if (classDefMatch) {
      const style = parseStyleDecl(classDefMatch[2]);
      for (const name of classDefMatch[1].split(',')) classDefs.set(name.trim(), style);
      continue;
    }
    const classMatch = line.match(/^class\s+([a-zA-Z0-9_.,\s-]+?)\s+([a-zA-Z0-9_-]+)$/i);
    if (classMatch) {
      for (const id of classMatch[1].split(',')) {
        const key = id.trim();
        if (!key) continue;
        classAssignments.set(key, [...(classAssignments.get(key) || []), classMatch[2]]);
      }
      continue;
    }
    if (/^(?:click|linkStyle|direction|accTitle|accDescr)\b/i.test(line)) continue;

    // Subgraph start
    const subMatch = line.match(/^subgraph\s+([a-zA-Z0-9_.-]+)?\s*\[?(.*?)\]?$/i);
    if (subMatch) {
      const id = subMatch[1] || `sub_${subgraphs.length + 1}`;
      const title = unquoteLabel(subMatch[2] || id);
      const sub: FlowchartSubgraph = {
        id,
        title: title.replace(/^\[|\]$/g, ''),
        nodeIds: [],
        srcLine: lineNo,
        srcEndLine: lineNo,
      };
      subgraphs.push(sub);
      subgraphStack.push(sub);
      continue;
    }

    // Subgraph end
    if (line === 'end') {
      const closed = subgraphStack.pop();
      if (closed) closed.srcEndLine = lineNo;
      continue;
    }

    const { segments, connectors } = splitFlowchartStatement(line);

    if (connectors.length > 0) {
      const parsedPartNodes: (FlowchartNode | null)[] = segments.map((seg) => {
        const parsed = parseNodeToken(seg.text);
        return parsed ? touchNode(parsed, lineNo) : null;
      });

      // Add edges between consecutive nodes
      for (let c = 0; c < connectors.length; c++) {
        const fromNode = parsedPartNodes[c];
        const toNode = parsedPartNodes[c + 1];
        if (!fromNode || !toNode) continue;
        const { linkType, arrowType, label, bidirectional } = parseConnector(connectors[c].text);
        edges.push({
          from: fromNode.id,
          to: toNode.id,
          label: label || undefined,
          linkType,
          arrowType,
          arrowStart: bidirectional || undefined,
          srcLine: lineNo,
          srcEndLine: lineNo,
        });
      }
    } else {
      // Standalone node definition
      const parsed = parseNodeToken(line);
      if (parsed) touchNode(parsed, lineNo);
    }
  }

  // Unclosed subgraphs end at the last line
  for (const sub of subgraphStack) sub.srcEndLine = lines.length + lineOffset;

  // Resolve node styles: classDef "default" < class assignments < style statements
  for (const node of nodes.values()) {
    if (node.defLine !== undefined) {
      node.srcLine = node.defLine;
      node.srcEndLine = node.defLine;
    }
    const classes = [...(classAssignments.get(node.id) || []), ...(node.classes || [])];
    node.classes = classes.length > 0 ? classes : undefined;
    let style: MermaidNodeStyle = { ...(classDefs.get('default') || {}) };
    for (const cls of classes) style = { ...style, ...(classDefs.get(cls) || {}) };
    style = { ...style, ...(directStyles.get(node.id) || {}) };
    if (Object.keys(style).length > 0) node.style = style;
  }

  return { direction, nodes, edges, subgraphs, classDefs };
}

/** Max width of a node label before it wraps onto the next line. */
const NODE_TEXT_MAX = 200;
const NODE_FONT = 13;
const NODE_LINE_H = NODE_FONT * 1.35;
const EDGE_TEXT_MAX = 160;
const EDGE_FONT = 12;
const EDGE_LINE_H = 15;

/**
 * Box size for a node so its (wrapped) text fits inside the visible outline of its shape.
 */
export function sizeFlowchartNode(shape: NodeShape, textW: number, textH: number): { width: number; height: number } {
  const rectW = textW + 32;
  const rectH = textH + 20;
  switch (shape) {
    case 'diamond': {
      // Text box (tw x th) inscribed in the rhombus: (tw/2)/a + (th/2)/b <= 1.
      const a = (textW / 2 + 8) / 0.6;
      const b = (textH / 2 + 4) / 0.4;
      return { width: Math.round(Math.max(a * 2, 80)), height: Math.round(Math.max(b * 2, 56)) };
    }
    case 'circle': {
      const d = Math.round(Math.max(Math.hypot(textW, textH) + 20, 56));
      return { width: d, height: d };
    }
    case 'stadium':
      return { width: Math.max(rectW + textH, 80), height: Math.max(rectH, 40) };
    case 'hexagon':
      return { width: Math.max(rectW + 32, 90), height: Math.max(rectH, 44) };
    case 'parallelogram':
    case 'parallelogram-inv':
    case 'trapezoid':
    case 'trapezoid-inv':
      return { width: Math.max(rectW + 32, 90), height: Math.max(rectH, 40) };
    case 'cylinder':
      return { width: Math.max(rectW, 70), height: Math.max(rectH + 16, 52) };
    case 'subroutine':
      return { width: Math.max(rectW + 16, 70), height: Math.max(rectH, 40) };
    default:
      return { width: Math.max(rectW, 64), height: Math.max(rectH, 40) };
  }
}

function layoutShapeKind(shape: NodeShape): LayoutShapeKind {
  if (shape === 'diamond') return 'diamond';
  if (shape === 'circle') return 'circle';
  return 'rect';
}

/**
 * Lays out the flowchart with the shared layered layout engine and renders it to SVG.
 */
export function layoutFlowchart(graph: FlowchartGraph): {
  width: number;
  height: number;
  svgInner: string;
} {
  const { direction, nodes, edges, subgraphs } = graph;
  const nodeList = Array.from(nodes.values());

  if (nodeList.length === 0) {
    return { width: 100, height: 60, svgInner: '' };
  }
  const horizontal = direction === 'LR' || direction === 'RL';

  // 1. Measure nodes (wrapped text) and edge labels
  const nodeLines = new Map<string, string[]>();
  for (const node of nodeList) {
    const { lines, width } = wrapLabel(node.label, NODE_TEXT_MAX, NODE_FONT, 500);
    nodeLines.set(node.id, lines);
    const size = sizeFlowchartNode(node.shape, width, lines.length * NODE_LINE_H);
    node.width = size.width;
    node.height = size.height;
  }
  const edgeLabels = edges.map((edge) =>
    edge.label ? wrapLabel(edge.label, EDGE_TEXT_MAX, EDGE_FONT, 500) : undefined
  );

  // 2. Subgraph tree: a subgraph's parent is the innermost subgraph whose source range
  //    encloses it.
  const subParent = new Map<string, string | undefined>();
  for (const sub of subgraphs) {
    let parent: FlowchartSubgraph | undefined;
    for (const other of subgraphs) {
      if (other === sub || other.srcLine === undefined || sub.srcLine === undefined) continue;
      if (other.srcLine < sub.srcLine && (other.srcEndLine ?? Infinity) >= (sub.srcEndLine ?? sub.srcLine)) {
        if (!parent || (other.srcLine ?? 0) > (parent.srcLine ?? 0)) parent = other;
      }
    }
    subParent.set(sub.id, parent?.id);
  }

  // 3. Layout
  const layout = layoutLayered(
    nodeList.map((n) => ({
      id: n.id,
      width: n.width || 80,
      height: n.height || 40,
      cluster: n.subgraphId,
      shape: layoutShapeKind(n.shape),
    })),
    edges.map((e, i) => ({
      id: String(i),
      from: e.from,
      to: e.to,
      labelWidth: edgeLabels[i] ? edgeLabels[i]!.width + 16 : undefined,
      labelHeight: edgeLabels[i] ? edgeLabels[i]!.lines.length * EDGE_LINE_H + 8 : undefined,
    })),
    subgraphs.map((s) => ({ id: s.id, parent: subParent.get(s.id) })),
    {
      direction,
      nodeSep: horizontal ? 28 : 36,
      rankSep: horizontal ? 64 : 52,
      clusterPad: 16,
      clusterTitle: 26,
      // Room for the "+" handle (14px out, 9px radius) on the outermost nodes
      margin: 26,
    }
  );

  for (const node of nodeList) {
    const box = layout.nodes.get(node.id);
    if (!box) continue;
    node.x = box.x;
    node.y = box.y;
  }
  for (const sub of subgraphs) {
    const box = layout.clusters.get(sub.id);
    if (!box) continue;
    sub.x = box.x;
    sub.y = box.y;
    sub.width = box.width;
    sub.height = box.height;
  }

  // 4. Build SVG elements
  const svgParts: string[] = [];

  // Render Subgraphs (outer ones first so nested boxes paint on top)
  const depth = (id: string): number => {
    let d = 0;
    let cur = subParent.get(id);
    while (cur && d < 50) {
      d++;
      cur = subParent.get(cur);
    }
    return d;
  };
  for (const sub of [...subgraphs].sort((a, b) => depth(a.id) - depth(b.id))) {
    if (sub.x !== undefined && sub.y !== undefined && sub.width && sub.height) {
      const subMeta = sub.srcLine !== undefined
        ? mmAttrs({
            key: `group:${sub.id}`,
            kind: 'group',
            role: 'subgraph',
            id: sub.id,
            label: sub.title,
            line: sub.srcLine,
            endLine: sub.srcEndLine,
            match: [`id:${sub.id}`, `label:${normalizeMatchLabel(sub.title)}`],
          })
        : '';
      svgParts.push(`
        <g class="mermaid-subgraph"${subMeta}>
          <rect x="${sub.x}" y="${sub.y}" width="${sub.width}" height="${sub.height}" />
          <text x="${sub.x + 12}" y="${sub.y + 20}">${escapeXml(sub.title)}</text>
        </g>
      `);
    }
  }

  // Edges are collected before nodes and labels after them, so lines and markers are
  // always under node shapes and label badges are always on top.
  const edgeSvgParts: string[] = [];
  const labelSvgParts: string[] = [];

  edges.forEach((edge, edgeIndex) => {
    const fromNode = nodes.get(edge.from);
    const toNode = nodes.get(edge.to);
    const route = layout.edges.get(String(edgeIndex));
    if (!fromNode || !toNode || !route) return;

    const pathData = route.selfLoop
      ? selfLoopPath(route.points, horizontal)
      : routedPath(route.points, horizontal);
    const classes = [
      'mermaid-edge',
      edge.linkType === 'dashed' ? 'is-dashed' : '',
      edge.linkType === 'thick' ? 'is-thick' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const marker = [
      edge.arrowType === 'arrow' ? 'marker-end="url(#mermaid-arrow)"' : '',
      edge.arrowStart ? 'marker-start="url(#mermaid-arrow)"' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const edgeMeta = edge.srcLine !== undefined
      ? mmAttrs({
          key: `edge:${edgeIndex}`,
          kind: 'edge',
          role: 'flow-edge',
          id: `${edge.from}-->${edge.to}`,
          label: edge.label || '',
          line: edge.srcLine,
          endLine: edge.srcEndLine,
          from: edge.from,
          to: edge.to,
          fromLabel: fromNode.label,
          toLabel: toNode.label,
          match: [
            `edgeid:${edge.from}->${edge.to}`,
            `edge:${normalizeMatchLabel(fromNode.label)}->${normalizeMatchLabel(toNode.label)}`,
          ],
        })
      : '';
    if (edgeMeta) {
      edgeSvgParts.push(
        `<g class="mermaid-edge-group"${edgeMeta}><path d="${pathData}" class="mermaid-edge-hit" /><path d="${pathData}" class="${classes}" ${marker} /></g>`
      );
    } else {
      edgeSvgParts.push(`<path d="${pathData}" class="${classes}" ${marker} />`);
    }

    // Edge label badge, centered on the space the layout reserved for it
    const label = edgeLabels[edgeIndex];
    if (label && route.label) {
      const { x: midX, y: midY } = route.label;
      const labelW = label.width + 16;
      const labelH = label.lines.length * EDGE_LINE_H + 8;
      const labelKey = edgeMeta ? ` data-mm-key="edge:${edgeIndex}" data-mm-label-of="edge"` : '';
      labelSvgParts.push(`
        <g class="mermaid-edge-label"${labelKey}>
          <rect class="mermaid-edge-label-bg" x="${midX - labelW / 2}" y="${midY - labelH / 2}" width="${labelW}" height="${labelH}" rx="${Math.min(10, labelH / 2)}" />
          ${renderMultilineTextSvg(label.lines, midX, midY, EDGE_FONT)}
        </g>
      `);
    }
  });

  // 1. Edge lines and arrows (rendered first)
  svgParts.push(...edgeSvgParts);

  // 2. Nodes
  for (const node of nodeList) {
    const x = node.x || 0;
    const y = node.y || 0;
    const w = node.width || 80;
    const h = node.height || 40;
    const shapeSvg = applyShapeStyle(renderNodeShapeSvg(node.shape, x, y, w, h), node.style);
    const lines = nodeLines.get(node.id) || [node.label];
    const textCy = node.shape === 'cylinder' ? y + h / 2 + 5 : y + h / 2;
    let textSvg = renderMultilineTextSvg(lines, x + w / 2, textCy, NODE_FONT);
    // Explicit text color wins; otherwise pick a readable one for custom fills.
    const textColor = node.style?.color || contrastTextFor(node.style?.fill);
    if (textColor && !/[<>"]/.test(textColor)) {
      textSvg = textSvg.replace('<text', `<text style="fill:${textColor}"`);
    }
    const nodeMeta = node.srcLine !== undefined
      ? mmAttrs({
          key: `node:${node.id}`,
          kind: 'node',
          role: 'flow-node',
          id: node.id,
          label: node.label,
          line: node.srcLine,
          endLine: node.srcEndLine,
          match: [`id:${node.id}`, `label:${normalizeMatchLabel(node.label)}`],
          extra: { shape: node.shape },
        })
      : '';

    svgParts.push(`
      <g class="mermaid-node" id="node-${escapeXml(node.id)}"${nodeMeta}>
        ${shapeSvg}
        ${textSvg}
      </g>
    `);
  }

  // 3. Edge labels (rendered last so they are always on top of all lines, markers, and shapes)
  svgParts.push(...labelSvgParts);

  return {
    width: Math.max(120, layout.width),
    height: Math.max(80, layout.height),
    svgInner: svgParts.join('\n'),
  };
}
