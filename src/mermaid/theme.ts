/**
 * Theme configuration and SVG style definitions for the custom Mermaid renderer.
 * Designed to look modern, crisp, and harmonious in both Light and Dark modes.
 */

export const MERMAID_PALETTE = {
  light: {
    bg: '#ffffff',
    nodeBg: '#ffffff',
    nodeBorder: '#cbd5e1',
    nodeText: '#0f172a',
    edgeStroke: '#64748b',
    edgeText: '#475569',
    edgeBadgeBg: '#f8fafc',
    edgeBadgeBorder: '#e2e8f0',
    subgraphBg: '#f8fafc',
    subgraphBorder: '#cbd5e1',
    subgraphTitle: '#334155',
    accent: '#0284c7',
    accentLight: '#e0f2fe',
    noteBg: '#fef3c7',
    noteBorder: '#f59e0b',
    noteText: '#78350f',
    actorBg: '#f1f5f9',
    actorBorder: '#94a3b8',
    lifeline: '#cbd5e1',
    activationBg: '#e0f2fe',
    activationBorder: '#38bdf8',
  },
  dark: {
    bg: '#0b1120',
    nodeBg: '#1e293b',
    nodeBorder: '#334155',
    nodeText: '#f8fafc',
    edgeStroke: '#94a3b8',
    edgeText: '#cbd5e1',
    edgeBadgeBg: '#0f172a',
    edgeBadgeBorder: '#1e293b',
    subgraphBg: '#0b1120',
    subgraphBorder: '#1e293b',
    subgraphTitle: '#94a3b8',
    accent: '#38bdf8',
    accentLight: 'rgba(56, 189, 248, 0.15)',
    noteBg: '#451a03',
    noteBorder: '#d97706',
    noteText: '#fef3c7',
    actorBg: '#1e293b',
    actorBorder: '#475569',
    lifeline: '#334155',
    activationBg: '#0369a1',
    activationBorder: '#38bdf8',
  },
  pieColors: [
    '#38bdf8', // sky
    '#818cf8', // indigo
    '#34d399', // emerald
    '#f472b6', // pink
    '#fbbf24', // amber
    '#a78bfa', // purple
    '#fb7185', // rose
    '#2dd4bf', // teal
    '#60a5fa', // blue
  ],
};

/**
 * Returns embedded CSS rules for the Mermaid SVG to dynamically react to VS Code theme.
 */
export function getMermaidSvgStyles(): string {
  return `
    /*
     * Diagram color tokens. Diagrams draw on the preview card (--card-bg), so nodes need
     * their own surface and a border that is visible against it. The generic webview
     * variables are re-pointed at these tokens inside the SVG, so every diagram type
     * picks up the same contrast rules.
     */
    .mermaid-svg {
      --mm-node-bg: #ffffff;
      --mm-node-border: #94a3b8;
      --mm-node-text: #0f172a;
      --mm-muted-text: #475569;
      --mm-edge: #64748b;
      --mm-header-bg: #eef2f7;
      --mm-label-bg: #ffffff;
      --mm-label-border: #cbd5e1;
      --mm-label-text: #334155;
      --mm-cluster-bg: rgba(100, 116, 139, 0.07);
      --mm-cluster-border: #b6c2d1;
      --mm-cluster-title: #475569;
      --mm-shadow: rgba(15, 23, 42, 0.08);

      --card-bg: var(--mm-node-bg);
      --card-border: var(--mm-node-border);
      --card-header-bg: var(--mm-header-bg);
      --text: var(--mm-node-text);
      --text-muted: var(--mm-edge);

      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      font-size: 13px;
      user-select: none;
      display: block;
      margin: 0 auto;
    }
    body.vscode-dark .mermaid-svg,
    body.vscode-high-contrast:not(.vscode-high-contrast-light) .mermaid-svg {
      --mm-node-bg: #1e293b;
      --mm-node-border: #64748b;
      --mm-node-text: #f1f5f9;
      --mm-muted-text: #cbd5e1;
      --mm-edge: #94a3b8;
      --mm-header-bg: #273449;
      --mm-label-bg: #0f172a;
      --mm-label-border: #475569;
      --mm-label-text: #e2e8f0;
      --mm-cluster-bg: rgba(148, 163, 184, 0.07);
      --mm-cluster-border: #475569;
      --mm-cluster-title: #cbd5e1;
      --mm-shadow: rgba(0, 0, 0, 0.35);
    }
    body.vscode-high-contrast .mermaid-svg {
      --mm-node-border: var(--vscode-contrastBorder, #6fc3df);
      --mm-edge: var(--vscode-foreground, #ffffff);
    }
    .mermaid-node {
      filter: drop-shadow(0 1px 1.5px var(--mm-shadow));
    }
    .mermaid-node rect,
    .mermaid-node circle,
    .mermaid-node ellipse,
    .mermaid-node polygon,
    .mermaid-node path {
      fill: var(--mm-node-bg);
      stroke: var(--mm-node-border);
      stroke-width: 1.5px;
    }
    .mermaid-node text {
      fill: var(--mm-node-text);
      font-size: 13px;
      font-weight: 500;
      text-anchor: middle;
      dominant-baseline: central;
    }
    .mermaid-edge {
      fill: none;
      stroke: var(--mm-edge);
      stroke-width: 1.6px;
    }
    .mermaid-edge.is-thick {
      stroke-width: 3px;
    }
    .mermaid-edge.is-dashed {
      stroke-dasharray: 5, 4;
    }
    .mermaid-edge-hit {
      fill: none;
      stroke: transparent;
      stroke-width: 14px;
      pointer-events: stroke;
    }
    .mermaid-edge-label-bg {
      fill: var(--mm-label-bg);
      stroke: var(--mm-label-border);
      stroke-width: 1px;
    }
    .mermaid-edge-label text {
      fill: var(--mm-label-text);
      font-size: 12px;
      font-weight: 500;
      text-anchor: middle;
      dominant-baseline: central;
    }
    .mermaid-subgraph rect {
      fill: var(--mm-cluster-bg);
      stroke: var(--mm-cluster-border);
      stroke-width: 1px;
      stroke-dasharray: 5, 4;
      rx: 10px;
    }
    .mermaid-subgraph text {
      fill: var(--mm-cluster-title);
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.3px;
    }
    /* Sequence diagram styles */
    .mermaid-lifeline {
      stroke: var(--mm-node-border);
      stroke-width: 1.2px;
      stroke-dasharray: 4, 4;
    }
    .mermaid-actor rect {
      fill: var(--mm-header-bg);
      stroke: var(--mm-node-border);
      stroke-width: 1.5px;
      rx: 6px;
    }
    .mermaid-actor text {
      fill: var(--mm-node-text);
      font-size: 13px;
      font-weight: 600;
      text-anchor: middle;
      dominant-baseline: central;
    }
    .mermaid-message {
      stroke: var(--mm-node-text);
      stroke-width: 1.5px;
    }
    .mermaid-message.is-dashed {
      stroke-dasharray: 4, 4;
    }
    .mermaid-message-text {
      fill: var(--mm-node-text);
      font-size: 12px;
      text-anchor: middle;
      dominant-baseline: auto;
    }
    .mermaid-note rect {
      fill: #fef3c7;
      stroke: #f59e0b;
      stroke-width: 1px;
      rx: 4px;
    }
    .mermaid-note text {
      fill: #78350f;
      font-size: 11px;
      text-anchor: middle;
      dominant-baseline: central;
    }
    .mermaid-activation {
      fill: #e0f2fe;
      stroke: #38bdf8;
      stroke-width: 1.5px;
    }
    .mermaid-frame rect {
      fill: transparent;
      stroke: var(--mm-node-border);
      stroke-width: 1px;
      rx: 6px;
    }
    .mermaid-frame-header {
      fill: var(--mm-header-bg);
      stroke: var(--mm-node-border);
      stroke-width: 1px;
    }
    .mermaid-frame-title {
      fill: var(--mm-muted-text);
      font-size: 11px;
      font-weight: 600;
    }
    /* Dark mode overrides */
    body.vscode-dark .mermaid-note rect {
      fill: #451a03;
      stroke: #d97706;
    }
    body.vscode-dark .mermaid-note text {
      fill: #fef3c7;
    }
    body.vscode-dark .mermaid-activation {
      fill: #0369a1;
      stroke: #38bdf8;
    }
  `;
}
