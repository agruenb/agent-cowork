/**
 * State diagram parser, state-transition layout engine, and SVG renderer.
 */

import { StateData, StateItem, StateTransition } from '../types';
import { wrapLabel, renderMultilineTextSvg } from '../svgUtils';
import { layoutLayered, routedPath, selfLoopPath } from '../layout/layered';

export function parseStateDiagram(code: string): StateData {
  const lines = code.split('\n');
  const states = new Map<string, StateItem>();
  const transitions: StateTransition[] = [];
  let direction: StateData['direction'];

  const ensureState = (id: string, label?: string): StateItem => {
    const cleanId = id.trim();
    let state = states.get(cleanId);
    if (!state) {
      const type = cleanId === '[*]' ? 'initial' : 'state';
      state = { id: cleanId, label: label || cleanId, type };
      states.set(cleanId, state);
    }
    return state;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%%') || line.toLowerCase().startsWith('statediagram')) {
      continue;
    }

    const dirMatch = line.match(/^direction\s+(TB|TD|BT|LR|RL)$/i);
    if (dirMatch) {
      const d = dirMatch[1].toUpperCase();
      direction = (d === 'TD' ? 'TB' : d) as StateData['direction'];
      continue;
    }

    // [*] --> StateA : text
    const transMatch = line.match(
      /^(\[\*\]|[a-zA-Z0-9_.-]+)\s*-->\s*(\[\*\]|[a-zA-Z0-9_.-]+)(?:\s*:\s*(.*))?$/
    );
    if (transMatch) {
      const from = transMatch[1];
      const to = transMatch[2];
      const label = transMatch[3] ? transMatch[3].trim() : undefined;

      ensureState(from);
      ensureState(to);

      transitions.push({ from, to, label });
      continue;
    }

    // state "Descriptive Name" as s1  or  state s1
    const stateDefMatch = line.match(/^state\s+(?:"(.*?)"\s+as\s+)?([a-zA-Z0-9_.-]+)$/i);
    if (stateDefMatch) {
      const label = stateDefMatch[1];
      const id = stateDefMatch[2];
      ensureState(id, label || id);
      continue;
    }
  }

  return { states, transitions, direction };
}

const STATE_FONT = 13;
const STATE_LINE_H = STATE_FONT * 1.35;
const LABEL_FONT = 12;
const LABEL_LINE_H = 15;
const START_ID = '__start__';
const END_ID = '__end__';

export function layoutStateDiagram(data: StateData): {
  width: number;
  height: number;
  svgInner: string;
} {
  const { states, transitions } = data;
  const stateList = Array.from(states.values()).filter((s) => s.id !== '[*]');
  if (stateList.length === 0 && transitions.length === 0) {
    return { width: 100, height: 60, svgInner: '' };
  }
  const direction = data.direction || 'TB';
  const horizontal = direction === 'LR' || direction === 'RL';

  // `[*]` is the start state when it is a source and the end state when it is a target.
  const resolve = (id: string, asSource: boolean) => (id === '[*]' ? (asSource ? START_ID : END_ID) : id);
  const usesStart = transitions.some((t) => t.from === '[*]');
  const usesEnd = transitions.some((t) => t.to === '[*]');

  const stateLines = new Map<string, string[]>();
  const layoutNodes = stateList.map((st) => {
    const { lines, width } = wrapLabel(st.label, 180, STATE_FONT, 500);
    stateLines.set(st.id, lines);
    return {
      id: st.id,
      width: Math.max(90, width + 36),
      height: Math.max(40, lines.length * STATE_LINE_H + 20),
    };
  });
  if (usesStart) layoutNodes.unshift({ id: START_ID, width: 22, height: 22 });
  if (usesEnd) layoutNodes.push({ id: END_ID, width: 26, height: 26 });

  const labels = transitions.map((t) => (t.label ? wrapLabel(t.label, 150, LABEL_FONT, 500) : undefined));
  const layout = layoutLayered(
    layoutNodes.map((n) => ({
      ...n,
      shape: n.id === START_ID || n.id === END_ID ? ('circle' as const) : ('rect' as const),
    })),
    transitions.map((t, i) => ({
      id: String(i),
      from: resolve(t.from, true),
      to: resolve(t.to, false),
      labelWidth: labels[i] ? labels[i]!.width + 16 : undefined,
      labelHeight: labels[i] ? labels[i]!.lines.length * LABEL_LINE_H + 8 : undefined,
    })),
    [],
    { direction, nodeSep: 36, rankSep: horizontal ? 64 : 52, margin: 12 }
  );

  const edgeSvgParts: string[] = [];
  const labelSvgParts: string[] = [];
  const nodeSvgParts: string[] = [];

  transitions.forEach((_trans, i) => {
    const route = layout.edges.get(String(i));
    if (!route) return;
    const pathData = route.selfLoop ? selfLoopPath(route.points, horizontal) : routedPath(route.points, horizontal);
    edgeSvgParts.push(`<path d="${pathData}" class="mermaid-edge" marker-end="url(#mermaid-arrow)" />`);

    const label = labels[i];
    if (label && route.label) {
      const { x, y } = route.label;
      const w = label.width + 16;
      const h = label.lines.length * LABEL_LINE_H + 8;
      labelSvgParts.push(`
        <g class="mermaid-edge-label">
          <rect class="mermaid-edge-label-bg" x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="${Math.min(10, h / 2)}" />
          ${renderMultilineTextSvg(label.lines, x, y, LABEL_FONT)}
        </g>
      `);
    }
  });

  const start = layout.nodes.get(START_ID);
  if (start) {
    nodeSvgParts.push(
      `<circle class="mermaid-state-start" cx="${start.x + start.width / 2}" cy="${start.y + start.height / 2}" r="${start.width / 2}" fill="var(--mm-node-text, #0f172a)" />`
    );
  }
  const end = layout.nodes.get(END_ID);
  if (end) {
    const cx = end.x + end.width / 2;
    const cy = end.y + end.height / 2;
    nodeSvgParts.push(`
      <g class="mermaid-state-end">
        <circle cx="${cx}" cy="${cy}" r="${end.width / 2}" fill="none" stroke="var(--mm-node-text, #0f172a)" stroke-width="1.5" />
        <circle cx="${cx}" cy="${cy}" r="${end.width / 2 - 5}" fill="var(--mm-node-text, #0f172a)" />
      </g>
    `);
  }
  for (const st of stateList) {
    const pos = layout.nodes.get(st.id);
    if (!pos) continue;
    nodeSvgParts.push(`
      <g class="mermaid-node">
        <rect x="${pos.x}" y="${pos.y}" width="${pos.width}" height="${pos.height}" rx="10" />
        ${renderMultilineTextSvg(stateLines.get(st.id) || [st.label], pos.x + pos.width / 2, pos.y + pos.height / 2, STATE_FONT)}
      </g>
    `);
  }

  // Layer order: edges -> states -> labels (labels always on top)
  return {
    width: Math.max(140, layout.width),
    height: Math.max(100, layout.height),
    svgInner: [...edgeSvgParts, ...nodeSvgParts, ...labelSvgParts].join('\n'),
  };
}
