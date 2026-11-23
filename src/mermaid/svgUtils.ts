/**
 * Utility functions for generating SVG elements and markers in the Mermaid renderer.
 */

import { NodeShape } from './types';

export function escapeXml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Estimates text width in pixels based on character count and font size.
 */
export function estimateTextWidth(text: string, fontSize = 13): number {
  if (!text) return 0;
  // Non-monospace proportional font averages ~0.6 * fontSize per character
  return Math.max(30, Math.ceil(text.length * (fontSize * 0.62)));
}

// Relative advance widths (em) of a typical UI sans-serif; good enough to size boxes
// without a DOM, and much closer than a flat per-character average.
const NARROW = new Set("iljI.,:;'|!`".split(''));
const SEMI = new Set('frt()[]{}/\\- "'.split(''));
const WIDE = new Set('mwMW@%'.split(''));

function charEm(ch: string): number {
  if (NARROW.has(ch)) return 0.28;
  if (SEMI.has(ch)) return 0.36;
  if (WIDE.has(ch)) return 0.86;
  if (ch >= 'A' && ch <= 'Z') return 0.68;
  if (ch >= '0' && ch <= '9') return 0.58;
  if (ch.charCodeAt(0) > 0x2e80) return 1.0; // CJK & friends
  return 0.56;
}

let measureCtx: { font: string; measureText(t: string): { width: number } } | null | undefined;
const measureCache = new Map<string, number>();

/**
 * Width of a single line of label text in px. Uses a canvas when one is available
 * (webview) and a per-character width table otherwise (extension host, tests).
 */
export function labelTextWidth(text: string, fontSize = 13, weight = 500): number {
  if (!text) return 0;
  const key = `${weight}|${fontSize}|${text}`;
  const cached = measureCache.get(key);
  if (cached !== undefined) return cached;
  if (measureCtx === undefined) {
    measureCtx = null;
    try {
      if (typeof document !== 'undefined' && !/jsdom/i.test(globalThis.navigator?.userAgent || '')) {
        measureCtx = (document.createElement('canvas').getContext('2d') as typeof measureCtx) || null;
      }
    } catch {
      measureCtx = null;
    }
  }
  let width: number;
  if (measureCtx) {
    measureCtx.font = `${weight} ${fontSize}px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;
    width = measureCtx.measureText(text).width;
  } else {
    let em = 0;
    for (const ch of text) em += charEm(ch);
    width = em * fontSize * (weight >= 600 ? 1.06 : weight >= 500 ? 1.03 : 1);
  }
  width = Math.ceil(width);
  if (measureCache.size > 2000) measureCache.clear();
  measureCache.set(key, width);
  return width;
}

/**
 * Splits a label into display lines: explicit `<br>`/newlines first, then greedy word
 * wrapping so no line is wider than `maxWidth` (single long words are kept whole).
 */
export function wrapLabel(
  text: string,
  maxWidth: number,
  fontSize = 13,
  weight = 500
): { lines: string[]; width: number } {
  const explicit = (text || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0);
  const lines: string[] = [];
  for (const raw of explicit) {
    if (labelTextWidth(raw, fontSize, weight) <= maxWidth) {
      lines.push(raw);
      continue;
    }
    let cur = '';
    for (const word of raw.split(' ')) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && labelTextWidth(next, fontSize, weight) > maxWidth) {
        lines.push(cur);
        cur = word;
      } else {
        cur = next;
      }
    }
    if (cur) lines.push(cur);
  }
  if (lines.length === 0) lines.push('');
  const width = Math.max(0, ...lines.map((l) => labelTextWidth(l, fontSize, weight)));
  return { lines, width };
}

/**
 * Picks a readable text color (dark or light) for a custom fill color, so user styles
 * such as `fill:#fee2e2` stay legible in dark mode. Returns undefined for colors it
 * cannot parse (CSS variables, gradients, unknown names).
 */
export function contrastTextFor(fill: string | undefined): string | undefined {
  const rgb = parseCssColor(fill);
  if (!rgb) return undefined;
  const lum = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * lum(rgb[0]) + 0.7152 * lum(rgb[1]) + 0.0722 * lum(rgb[2]);
  // Pick whichever of slate-900 / slate-50 gives the higher contrast ratio.
  const dark = (L + 0.05) / (0.0137 + 0.05);
  const light = (0.9734 + 0.05) / (L + 0.05);
  return dark >= light ? '#0f172a' : '#f8fafc';
}

const NAMED_COLORS: Record<string, [number, number, number]> = {
  white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255],
  yellow: [255, 255, 0], orange: [255, 165, 0], purple: [128, 0, 128], gray: [128, 128, 128], grey: [128, 128, 128],
  pink: [255, 192, 203], lightblue: [173, 216, 230], lightgreen: [144, 238, 144], lightgray: [211, 211, 211],
  lightgrey: [211, 211, 211], lightyellow: [255, 255, 224], darkblue: [0, 0, 139], darkgreen: [0, 100, 0],
  darkred: [139, 0, 0], navy: [0, 0, 128], teal: [0, 128, 128], gold: [255, 215, 0], salmon: [250, 128, 114],
  lavender: [230, 230, 250], beige: [245, 245, 220], cyan: [0, 255, 255], magenta: [255, 0, 255],
};

export function parseCssColor(value: string | undefined): [number, number, number] | undefined {
  if (!value) return undefined;
  const v = value.trim().toLowerCase();
  let m = v.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let hex = m[1];
    if (hex.length === 3 || hex.length === 4) hex = hex.slice(0, 3).split('').map((c) => c + c).join('');
    if (hex.length !== 6 && hex.length !== 8) return undefined;
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
  }
  m = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return NAMED_COLORS[v];
}

/**
 * Splits text into lines and estimates multiline box dimensions.
 */
export function measureTextLines(
  text: string,
  fontSize = 13
): { lines: string[]; width: number; height: number } {
  // Support `<br>` or `\n` in labels
  const rawLines = (text || '').replace(/<br\s*\/?>/gi, '\n').split('\n');
  const lines = rawLines.map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { lines: [''], width: 40, height: 36 };
  }

  let maxWidth = 0;
  for (const line of lines) {
    const w = estimateTextWidth(line, fontSize);
    if (w > maxWidth) maxWidth = w;
  }

  const lineHeight = fontSize * 1.35;
  const height = Math.max(36, lines.length * lineHeight + 18);
  const width = Math.max(70, maxWidth + 28);

  return { lines, width, height };
}

/**
 * Returns standard SVG defs containing marker arrowheads, crosses, and shapes.
 */
export function getStandardSvgDefs(): string {
  return `<defs>
    <!-- Solid arrowhead for directed edges -->
    <marker id="mermaid-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--text-muted, #64748b)" />
    </marker>
    <!-- Solid arrowhead for sequence messages -->
    <marker id="mermaid-arrow-solid" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--text, #0f172a)" />
    </marker>
    <!-- Open line arrow for sequence messages -->
    <marker id="mermaid-arrow-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9" fill="none" stroke="var(--text, #0f172a)" stroke-width="1.5" />
    </marker>
    <!-- Cross marker for async / lost messages -->
    <marker id="mermaid-cross" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M 2 2 L 8 8 M 8 2 L 2 8" fill="none" stroke="var(--text, #0f172a)" stroke-width="1.5" />
    </marker>
    <!-- Circle marker for state / ER start or cardinality -->
    <marker id="mermaid-circle" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <circle cx="5" cy="5" r="3.5" fill="var(--card-bg, #ffffff)" stroke="var(--text-muted, #64748b)" stroke-width="1.5" />
    </marker>
    <!-- Hollow triangle for class inheritance -->
    <marker id="mermaid-triangle" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--card-bg, #ffffff)" stroke="var(--text-muted, #64748b)" stroke-width="1.5" />
    </marker>
    <!-- Diamond for aggregation / composition -->
    <marker id="mermaid-diamond" viewBox="0 0 16 10" refX="15" refY="5" markerWidth="10" markerHeight="7" orient="auto-start-reverse">
      <polygon points="0,5 8,1 16,5 8,9" fill="var(--card-bg, #ffffff)" stroke="var(--text-muted, #64748b)" stroke-width="1.5" />
    </marker>
    <marker id="mermaid-diamond-filled" viewBox="0 0 16 10" refX="15" refY="5" markerWidth="10" markerHeight="7" orient="auto-start-reverse">
      <polygon points="0,5 8,1 16,5 8,9" fill="var(--text, #0f172a)" stroke="var(--text, #0f172a)" stroke-width="1.5" />
    </marker>
  </defs>`;
}

/**
 * Generates the SVG element for a node shape given its bounding box.
 */
export function renderNodeShapeSvg(
  shape: NodeShape,
  x: number,
  y: number,
  width: number,
  height: number
): string {
  const halfW = width / 2;
  const halfH = height / 2;
  const cx = x + halfW;
  const cy = y + halfH;

  switch (shape) {
    case 'rect':
      return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="2" ry="2" />`;

    case 'rounded':
      return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" ry="8" />`;

    case 'stadium': {
      const r = Math.min(halfW, halfH);
      return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${r}" ry="${r}" />`;
    }

    case 'subroutine':
      return `
        <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="2" ry="2" />
        <line x1="${x + 8}" y1="${y}" x2="${x + 8}" y2="${y + height}" stroke="var(--card-border, #cbd5e1)" stroke-width="1.5" />
        <line x1="${x + width - 8}" y1="${y}" x2="${x + width - 8}" y2="${y + height}" stroke="var(--card-border, #cbd5e1)" stroke-width="1.5" />
      `;

    case 'cylinder': {
      const ellipseH = Math.min(10, height * 0.2);
      return `
        <path d="M ${x} ${y + ellipseH} A ${halfW} ${ellipseH} 0 0 0 ${x + width} ${y + ellipseH} v ${height - ellipseH * 2} A ${halfW} ${ellipseH} 0 0 1 ${x} ${y + height - ellipseH} Z" />
        <ellipse cx="${cx}" cy="${y + ellipseH}" rx="${halfW}" ry="${ellipseH}" />
      `;
    }

    case 'circle': {
      const r = Math.max(halfW, halfH);
      return `<circle cx="${cx}" cy="${cy}" r="${r}" />`;
    }

    case 'diamond': {
      // Rhombus / Decision
      const pts = `${cx},${y} ${x + width},${cy} ${cx},${y + height} ${x},${cy}`;
      return `<polygon points="${pts}" />`;
    }

    case 'hexagon': {
      const inset = Math.min(16, width * 0.2);
      const pts = `${x + inset},${y} ${x + width - inset},${y} ${x + width},${cy} ${x + width - inset},${y + height} ${x + inset},${y + height} ${x},${cy}`;
      return `<polygon points="${pts}" />`;
    }

    case 'parallelogram': {
      const skew = Math.min(16, width * 0.18);
      const pts = `${x + skew},${y} ${x + width},${y} ${x + width - skew},${y + height} ${x},${y + height}`;
      return `<polygon points="${pts}" />`;
    }

    case 'parallelogram-inv': {
      const skew = Math.min(16, width * 0.18);
      const pts = `${x},${y} ${x + width - skew},${y} ${x + width},${y + height} ${x + skew},${y + height}`;
      return `<polygon points="${pts}" />`;
    }

    case 'trapezoid': {
      const inset = Math.min(14, width * 0.15);
      const pts = `${x + inset},${y} ${x + width - inset},${y} ${x + width},${y + height} ${x},${y + height}`;
      return `<polygon points="${pts}" />`;
    }

    case 'trapezoid-inv': {
      const inset = Math.min(14, width * 0.15);
      const pts = `${x},${y} ${x + width},${y} ${x + width - inset},${y + height} ${x + inset},${y + height}`;
      return `<polygon points="${pts}" />`;
    }

    case 'flag':
    default:
      return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="6" ry="6" />`;
  }
}

/**
 * Generates an SVG text element supporting multiple lines.
 */
export function renderMultilineTextSvg(
  lines: string[],
  cx: number,
  cy: number,
  fontSize = 13
): string {
  if (lines.length === 1) {
    return `<text x="${cx}" y="${cy}">${escapeXml(lines[0])}</text>`;
  }

  const lineHeight = fontSize * 1.35;
  const totalH = (lines.length - 1) * lineHeight;
  const startY = cy - totalH / 2;

  const tspans = lines
    .map(
      (line, i) =>
        `<tspan x="${cx}" y="${startY + i * lineHeight}">${escapeXml(line)}</tspan>`
    )
    .join('');

  return `<text>${tspans}</text>`;
}

/**
 * Computes smooth bezier or straight paths between two points.
 */
export function generateCurvedPath(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  direction: 'TD' | 'TB' | 'BT' | 'LR' | 'RL'
): string {
  const isVertical = direction === 'TD' || direction === 'TB' || direction === 'BT';

  if (isVertical) {
    const midY = (p1.y + p2.y) / 2;
    return `M ${p1.x} ${p1.y} C ${p1.x} ${midY}, ${p2.x} ${midY}, ${p2.x} ${p2.y}`;
  } else {
    const midX = (p1.x + p2.x) / 2;
    return `M ${p1.x} ${p1.y} C ${midX} ${p1.y}, ${midX} ${p2.y}, ${p2.x} ${p2.y}`;
  }
}

/**
 * Math helpers for polar coordinates to SVG arc command.
 */
export function polarToCartesian(
  centerX: number,
  centerY: number,
  radius: number,
  angleInDegrees: number
): { x: number; y: number } {
  const angleInRadians = ((angleInDegrees - 90) * Math.PI) / 180.0;
  return {
    x: centerX + radius * Math.cos(angleInRadians),
    y: centerY + radius * Math.sin(angleInRadians),
  };
}

export function describeArc(
  x: number,
  y: number,
  radius: number,
  startAngle: number,
  endAngle: number
): string {
  const start = polarToCartesian(x, y, radius, endAngle);
  const end = polarToCartesian(x, y, radius, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';

  return [
    'M',
    start.x,
    start.y,
    'A',
    radius,
    radius,
    0,
    largeArcFlag,
    0,
    end.x,
    end.y,
  ].join(' ');
}

/**
 * Source-mapping metadata attached to a rendered diagram element.
 * Rendered as `data-mm-*` attributes so the webview can map clicks on the SVG back to
 * mermaid source lines (and from there to absolute lines in the markdown file).
 */
export interface MermaidElementMeta {
  /** Unique key within one rendered diagram, e.g. `node:A`, `edge:3`, `group:sub1`. */
  key: string;
  kind: 'node' | 'edge' | 'group';
  id: string;
  label: string;
  /** 1-based line inside the mermaid code. */
  line?: number;
  endLine?: number;
  /** Finer-grained element role: `flow-node`, `subgraph`, `mindmap-node`, `column`, `card`, ... */
  role?: string;
  from?: string;
  to?: string;
  fromLabel?: string;
  toLabel?: string;
  /** Keys used to match the same element between two renders (Before / After review). */
  match?: string[];
  extra?: Record<string, string>;
}

/** Normalizes a label for cross-render matching (case/whitespace insensitive). */
export function normalizeMatchLabel(label: string): string {
  return (label || '').replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Serializes element metadata into `data-mm-*` attributes (leading space included).
 */
export function mmAttrs(meta: MermaidElementMeta): string {
  const attrs: string[] = [
    `data-mm-key="${escapeXml(meta.key)}"`,
    `data-mm-kind="${meta.kind}"`,
    `data-mm-id="${escapeXml(meta.id)}"`,
    `data-mm-label="${escapeXml(meta.label)}"`,
  ];
  if (meta.line !== undefined) attrs.push(`data-mm-line="${meta.line}"`);
  if (meta.endLine !== undefined) attrs.push(`data-mm-end-line="${meta.endLine}"`);
  if (meta.role) attrs.push(`data-mm-role="${escapeXml(meta.role)}"`);
  if (meta.from !== undefined) attrs.push(`data-mm-from="${escapeXml(meta.from)}"`);
  if (meta.to !== undefined) attrs.push(`data-mm-to="${escapeXml(meta.to)}"`);
  if (meta.fromLabel !== undefined) attrs.push(`data-mm-from-label="${escapeXml(meta.fromLabel)}"`);
  if (meta.toLabel !== undefined) attrs.push(`data-mm-to-label="${escapeXml(meta.toLabel)}"`);
  if (meta.match && meta.match.length > 0) {
    attrs.push(`data-mm-match="${escapeXml(meta.match.map((m) => encodeURIComponent(m)).join(' '))}"`);
  }
  if (meta.extra) {
    for (const [k, v] of Object.entries(meta.extra)) {
      attrs.push(`data-mm-${k}="${escapeXml(v)}"`);
    }
  }
  return ' ' + attrs.join(' ');
}

/**
 * Adds an inline style attribute (fill/stroke/stroke-width) to every shape element of a
 * rendered node shape so per-node `style`/`classDef` colors win over the theme CSS.
 */
export function applyShapeStyle(
  shapeSvg: string,
  style?: { fill?: string; stroke?: string; strokeWidth?: string }
): string {
  if (!style || (!style.fill && !style.stroke && !style.strokeWidth)) return shapeSvg;
  const decl = [
    style.fill ? `fill:${style.fill}` : '',
    style.stroke ? `stroke:${style.stroke}` : '',
    style.strokeWidth ? `stroke-width:${style.strokeWidth}` : '',
  ]
    .filter(Boolean)
    .join(';');
  const safe = decl.replace(/"/g, '');
  return shapeSvg.replace(/<(rect|path|polygon|circle|ellipse)\b/g, `<$1 style="${safe}"`);
}
