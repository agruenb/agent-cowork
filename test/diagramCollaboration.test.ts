import assert from 'assert';
import { JSDOM } from 'jsdom';
import { renderDiagram } from '../src/mermaid';
import { parseFlowchart } from '../src/mermaid/diagrams/flowchart';
import { parseMindmap } from '../src/mermaid/diagrams/mindmap';
import { parseKanban } from '../src/mermaid/diagrams/kanban';
import {
  addConnectedElement,
  connectFlowchartNodes,
  deleteDiagramElements,
  findMermaidNote,
  insertMermaidComment,
  moveKanbanCard,
  moveMindmapNode,
  renameDiagramElement,
  setFlowchartNodeColor,
  setFlowchartNodeShape,
  setMermaidNote,
} from '../src/mermaid/sourceEdit';
import { describeDiagramSelection, getSelectionSourceRange } from '../src/mermaid/selectionPrompt';
import { buildCoworkQuery } from '../src/utils/fileReference';
import { formatMarkdownDiff } from '../src/markdown/diffEngine';
import { annotateDiagramDiff } from '../src/webview/diagramDiff';
import { setWebviewLanguage } from '../src/webview/i18n';

function elementsOf(svg: string): Array<Record<string, string>> {
  const dom = new JSDOM(`<!DOCTYPE html><body>${svg}</body>`);
  return Array.from(dom.window.document.querySelectorAll('[data-mm-kind]')).map((el) => {
    const out: Record<string, string> = {};
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.startsWith('data-mm-')) out[attr.name.slice(8)] = attr.value;
    }
    return out;
  });
}

describe('Visual collaboration: source mapping', () => {
  it('maps flowchart nodes, edges and subgraphs to their source lines', () => {
    const code = [
      'flowchart TD',
      '  A[Cloud Migration] -->|needs| B[Vendor Selection]',
      '  subgraph ops [Operations]',
      '    C[Run]',
      '  end',
      '  B --> C',
    ].join('\n');
    const els = elementsOf(renderDiagram(code).svg);
    const byKey = new Map(els.map((e) => [e.key, e]));
    assert.strictEqual(byKey.get('node:A')?.line, '2');
    assert.strictEqual(byKey.get('node:A')?.label, 'Cloud Migration');
    assert.strictEqual(byKey.get('node:B')?.line, '2');
    assert.strictEqual(byKey.get('node:C')?.line, '4');
    assert.strictEqual(byKey.get('group:ops')?.line, '3');
    assert.strictEqual(byKey.get('group:ops')?.['end-line'], '5');
    const edge = els.find((e) => e.kind === 'edge' && e.from === 'A');
    assert.ok(edge);
    assert.strictEqual(edge!.line, '2');
    assert.strictEqual(edge!.label, 'needs');
    assert.strictEqual(edge!['to-label'], 'Vendor Selection');
    assert.strictEqual(els.find((e) => e.kind === 'edge' && e.from === 'B')?.line, '6');
  });

  it('keeps line numbers relative to the untrimmed code block', () => {
    const els = elementsOf(renderDiagram('\n\n  graph LR\n  X[One] --> Y[Two]\n').svg);
    assert.strictEqual(els.find((e) => e.key === 'node:X')?.line, '4');
  });

  it('uses the label definition line, not the first mention, for flowchart nodes', () => {
    const graph = parseFlowchart('graph TD\nA --> B\nB[Labelled later]');
    assert.strictEqual(graph.nodes.get('B')?.srcLine, 3);
    assert.strictEqual(graph.nodes.get('A')?.srcLine, 2);
  });

  it('parses chained statements into separate edges (no label swallowing)', () => {
    const graph = parseFlowchart('graph TD\nA --> B --> C\nC -- yes --> D');
    assert.deepStrictEqual(
      graph.edges.map((e) => `${e.from}>${e.to}:${e.label || ''}`),
      ['A>B:', 'B>C:', 'C>D:yes']
    );
  });

  it('maps mindmap nodes with their sub-branch range', () => {
    const data = parseMindmap('mindmap\n  root((Plan))\n    A\n      A1\n      A2\n    B');
    const root = data.root!;
    assert.deepStrictEqual([root.srcLine, root.srcEndLine], [2, 6]);
    const a = root.children[0];
    assert.deepStrictEqual([a.srcLine, a.srcEndLine], [3, 5]);
    assert.deepStrictEqual([root.children[1].srcLine, root.children[1].srcEndLine], [6, 6]);
  });

  it('maps kanban columns and cards', () => {
    const data = parseKanban('kanban\n  Todo\n    t1[Write]\n    t2[Review]\n  Done\n    t3[Ship]');
    assert.deepStrictEqual([data.columns[0].srcLine, data.columns[0].srcEndLine], [2, 4]);
    assert.strictEqual(data.columns[1].items[0].srcLine, 6);
    const els = elementsOf(renderDiagram('kanban\n  Todo\n    t1[Write]').svg);
    assert.ok(els.some((e) => e.role === 'card' && e.label === 'Write' && e.line === '3'));
    assert.ok(els.some((e) => e.role === 'column' && e.label === 'Todo'));
  });

  it('renders standard style / classDef colors', () => {
    const svg = renderDiagram('graph TD\nA[One]:::hot\nB[Two]\nclassDef hot fill:#fee2e2,stroke:#ef4444\nstyle B fill:#dbeafe,color:#0f172a').svg;
    assert.ok(svg.includes('fill:#fee2e2;stroke:#ef4444'));
    assert.ok(svg.includes('fill:#dbeafe'));
    assert.ok(svg.includes('style="fill:#0f172a"'));
    // style lines must not become nodes
    assert.ok(!elementsOf(svg).some((e) => e.id === 'style' || e.id === 'classDef'));
  });

  it('unquotes quoted flowchart labels', () => {
    const graph = parseFlowchart('graph TD\nA["Cost ($)"]');
    assert.strictEqual(graph.nodes.get('A')?.label, 'Cost ($)');
  });
});

describe('Visual collaboration: selection prompt', () => {
  const a = { kind: 'node' as const, id: 'A', label: 'Cloud Migration', line: 2 };
  const b = { kind: 'node' as const, id: 'B', label: 'Vendor Selection', line: 3 };
  const ab = { kind: 'edge' as const, id: 'A-->B', label: '', from: 'A', to: 'B', fromLabel: 'Cloud Migration', toLabel: 'Vendor Selection', line: 4 };

  it('describes two nodes and the arrow between them', () => {
    assert.strictEqual(
      describeDiagramSelection([a, b, ab], 'en'),
      'In the diagram, regarding "Cloud Migration", "Vendor Selection" and the arrow between them:'
    );
    assert.strictEqual(
      describeDiagramSelection([a, b, ab], 'de'),
      'Im Diagramm, zu "Cloud Migration", "Vendor Selection" und dem Pfeil dazwischen:'
    );
  });

  it('names arrow endpoints when they are not selected', () => {
    assert.strictEqual(
      describeDiagramSelection([ab], 'en'),
      'In the diagram, regarding the arrow from "Cloud Migration" to "Vendor Selection":'
    );
  });

  it('names columns, cards and groups', () => {
    const text = describeDiagramSelection(
      [
        { kind: 'group', id: 'c', label: 'Todo', role: 'column' },
        { kind: 'node', id: 'i', label: 'Write', role: 'card' },
      ],
      'en'
    );
    assert.strictEqual(text, 'In the diagram, regarding the column "Todo" and the card "Write":');
  });

  it('refers to the whole diagram when nothing is selected', () => {
    assert.strictEqual(describeDiagramSelection([], 'en'), 'Regarding this diagram:');
  });

  it('computes the source range of a selection', () => {
    assert.deepStrictEqual(getSelectionSourceRange([b, { ...a, endLine: 5 }]), { start: 2, end: 5 });
    assert.strictEqual(getSelectionSourceRange([]), null);
  });

  it('pre-fills the chat with reference and prompt on one line', () => {
    assert.strictEqual(
      buildCoworkQuery('#file:roadmap.md:42-47', 'In the diagram, regarding "A":'),
      '#file:roadmap.md:42-47 In the diagram, regarding "A": '
    );
    assert.strictEqual(buildCoworkQuery('#file:roadmap.md'), '#file:roadmap.md\n');
  });
});

describe('Visual collaboration: minimal source patches', () => {
  const flow = [
    'flowchart LR',
    '    %% planning',
    '    A[Start] --> B{Decide}',
    '    B -->|yes| C[Build]',
    '    B --> D[Stop];',
    '    style D fill:#eee',
  ].join('\n');

  it('renames a node label in place, keeping comments and other lines', () => {
    const res = renameDiagramElement(flow, 'flowchart', { kind: 'node', id: 'B', line: 3 }, 'Go / no-go?');
    assert.ok(res);
    const lines = res!.code.split('\n');
    assert.strictEqual(lines[2], '    A[Start] --> B{Go / no-go?}');
    assert.strictEqual(lines[1], '    %% planning');
    assert.strictEqual(lines[4], '    B --> D[Stop];');
  });

  it('quotes labels that would break the syntax', () => {
    const res = renameDiagramElement(flow, 'flowchart', { kind: 'node', id: 'C', line: 4 }, 'Cost ($)');
    assert.ok(res!.code.includes('C["Cost ($)"]'));
    assert.strictEqual(parseFlowchart(res!.code).nodes.get('C')?.label, 'Cost ($)');
  });

  it('keeps the trailing separator when renaming', () => {
    const res = renameDiagramElement(flow, 'flowchart', { kind: 'node', id: 'D', line: 5 }, 'Halt');
    assert.strictEqual(res!.code.split('\n')[4], '    B --> D[Halt];');
  });

  it('adds a label to a plain-id node', () => {
    const res = renameDiagramElement('graph TD\nA --> B', 'flowchart', { kind: 'node', id: 'B', line: 2 }, 'Beta');
    assert.strictEqual(res!.code, 'graph TD\nA --> B(Beta)');
  });

  it('renames and clears edge labels', () => {
    const renamed = renameDiagramElement(flow, 'flowchart', { kind: 'edge', id: 'B-->C', from: 'B', to: 'C', line: 4 }, 'approved');
    assert.strictEqual(renamed!.code.split('\n')[3], '    B -->|approved| C[Build]');
    const cleared = renameDiagramElement(flow, 'flowchart', { kind: 'edge', id: 'B-->C', from: 'B', to: 'C', line: 4 }, '');
    assert.strictEqual(cleared!.code.split('\n')[3], '    B --> C[Build]');
  });

  it('renames subgraphs, mindmap nodes and kanban items', () => {
    const sub = renameDiagramElement('graph TD\n  subgraph ops [Ops]\n  A\n  end', 'flowchart', { kind: 'group', id: 'ops', line: 2 }, 'Operations');
    assert.strictEqual(sub!.code.split('\n')[1], '  subgraph ops [Operations]');
    const mm = renameDiagramElement('mindmap\n  root((Plan))\n    Idea:::hot', 'mindmap', { kind: 'node', id: 'x', line: 2 }, 'Roadmap');
    assert.strictEqual(mm!.code, 'mindmap\n  root((Roadmap))\n    Idea:::hot');
    const mm2 = renameDiagramElement('mindmap\n  root((Plan))\n    Idea:::hot', 'mindmap', { kind: 'node', id: 'x', line: 3 }, 'Better idea');
    assert.strictEqual(mm2!.code.split('\n')[2], '    Better idea:::hot');
    const kb = renameDiagramElement('kanban\n  todo[Todo]\n    t1[Write]@{ priority: High }', 'kanban', { kind: 'node', id: 'i', role: 'card', line: 3 }, 'Draft');
    assert.strictEqual(kb!.code.split('\n')[2], '    t1[Draft]@{ priority: High }');
  });

  it('changes node shape and color with standard syntax', () => {
    const shaped = setFlowchartNodeShape(flow, { kind: 'node', id: 'C', line: 4 }, 'stadium');
    assert.ok(shaped!.code.includes('C([Build])'));
    const colored = setFlowchartNodeColor(flow, ['D'], { fill: '#dcfce7', stroke: '#22c55e' });
    const styleLines = colored.code.split('\n').filter((l) => l.trim().startsWith('style D'));
    assert.deepStrictEqual(styleLines, ['    style D fill:#dcfce7,stroke:#22c55e,color:#0f172a']);
    const reset = setFlowchartNodeColor(flow, ['D'], null);
    assert.ok(!reset.code.includes('style D'));
  });

  it('adds a connected node right after the target, inside its subgraph', () => {
    const code = 'graph TD\n  subgraph g [G]\n    A[One]\n  end\n  A --> B';
    const res = addConnectedElement(code, 'flowchart', { kind: 'node', id: 'A', line: 3 }, 'New step');
    assert.strictEqual(res!.code, 'graph TD\n  subgraph g [G]\n    A[One]\n    A --> N1[New step]\n  end\n  A --> B');
    assert.strictEqual(res!.selectKey, 'node:N1');
    assert.strictEqual(parseFlowchart(res!.code).nodes.get('N1')?.subgraphId, 'g');
  });

  it('connects two nodes at the top level, before trailing style statements', () => {
    const res = connectFlowchartNodes(flow, 'A', 'D');
    const lines = res.code.split('\n');
    assert.strictEqual(lines[5], '    A --> D');
    assert.strictEqual(lines[6], '    style D fill:#eee');
  });

  it('deletes a node with its arrows and style, splitting chains', () => {
    const res = deleteDiagramElements('graph TD\nA[One] --> B[Two] --> C[Three]\nstyle B fill:#fff\nclass A,B hot', 'flowchart', [
      { kind: 'node', id: 'B' },
    ]);
    assert.strictEqual(res!.code, 'graph TD\nA[One]\nC[Three]\nclass A hot');
  });

  it('deletes only an arrow, keeping node labels defined on its line', () => {
    const res = deleteDiagramElements(flow, 'flowchart', [{ kind: 'edge', id: 'B-->C', from: 'B', to: 'C', line: 4 }]);
    const lines = res!.code.split('\n');
    assert.strictEqual(lines[3], '    C[Build]');
    assert.strictEqual(parseFlowchart(res!.code).edges.length, 2);
  });

  it('drops redundant plain ids when deleting an arrow', () => {
    const res = deleteDiagramElements('graph TD\nA[One]\nB[Two]\nA --> B', 'flowchart', [
      { kind: 'edge', id: 'A-->B', from: 'A', to: 'B', line: 4 },
    ]);
    assert.strictEqual(res!.code, 'graph TD\nA[One]\nB[Two]');
  });

  it('ungroups a subgraph on delete', () => {
    const res = deleteDiagramElements('graph TD\n  subgraph g [G]\n    A\n  end', 'flowchart', [
      { kind: 'group', id: 'g', line: 2, endLine: 4 },
    ]);
    assert.strictEqual(res!.code, 'graph TD\n    A');
  });

  it('deletes mindmap branches and kanban columns by range, never the mindmap root', () => {
    const mm = 'mindmap\n  root((Plan))\n    A\n      A1\n    B';
    assert.strictEqual(deleteDiagramElements(mm, 'mindmap', [{ kind: 'node', id: 'a', role: 'mindmap-node', line: 3, endLine: 4 }])!.code, 'mindmap\n  root((Plan))\n    B');
    assert.strictEqual(deleteDiagramElements(mm, 'mindmap', [{ kind: 'node', id: 'r', role: 'mindmap-node', line: 2, endLine: 5 }]), null);
    const kb = 'kanban\n  Todo\n    t1[A]\n  Done\n    t2[B]';
    assert.strictEqual(deleteDiagramElements(kb, 'kanban', [{ kind: 'group', id: 'c', role: 'column', line: 2, endLine: 3 }])!.code, 'kanban\n  Done\n    t2[B]');
  });

  it('adds mindmap children and kanban cards with matching indentation', () => {
    const mm = addConnectedElement('mindmap\n  root((Plan))\n    A\n      A1', 'mindmap', { kind: 'node', id: 'a', line: 3, endLine: 4 }, 'New idea');
    assert.strictEqual(mm!.code, 'mindmap\n  root((Plan))\n    A\n      A1\n      New idea');
    assert.strictEqual(mm!.selectLine, 5);
    const leaf = addConnectedElement('mindmap\n  root((Plan))\n    A', 'mindmap', { kind: 'node', id: 'a', line: 3, endLine: 3 }, 'Sub');
    assert.strictEqual(leaf!.code.split('\n')[3], '      Sub');
    const kb = addConnectedElement('kanban\n  Todo\n    task1[A]\n  Done', 'kanban', { kind: 'group', id: 'c', role: 'column', line: 4, endLine: 4 }, 'New task');
    assert.strictEqual(kb!.code, 'kanban\n  Todo\n    task1[A]\n  Done\n    task2[New task]');
  });

  it('re-parents a mindmap branch', () => {
    const mm = 'mindmap\n  root((Plan))\n    A\n      A1\n    B';
    const res = moveMindmapNode(mm, { kind: 'node', id: 'a1', line: 4, endLine: 4 }, { kind: 'node', id: 'b', line: 5, endLine: 5 });
    assert.strictEqual(res!.code, 'mindmap\n  root((Plan))\n    A\n    B\n      A1');
    const branch = moveMindmapNode(mm, { kind: 'node', id: 'a', line: 3, endLine: 4 }, { kind: 'node', id: 'b', line: 5, endLine: 5 });
    assert.strictEqual(branch!.code, 'mindmap\n  root((Plan))\n    B\n      A\n        A1');
    assert.strictEqual(moveMindmapNode(mm, { kind: 'node', id: 'a', line: 3, endLine: 4 }, { kind: 'node', id: 'a1', line: 4, endLine: 4 }), null);
  });

  it('moves kanban cards between columns', () => {
    const kb = 'kanban\n  Todo\n    t1[A]\n    t2[B]\n  Done\n    t3[C]';
    const toEnd = moveKanbanCard(kb, { kind: 'node', id: 'i', role: 'card', line: 3 }, { kind: 'group', id: 'c', role: 'column', line: 5, endLine: 6 });
    assert.strictEqual(toEnd!.code, 'kanban\n  Todo\n    t2[B]\n  Done\n    t3[C]\n    t1[A]');
    const before = moveKanbanCard(kb, { kind: 'node', id: 'i', role: 'card', line: 6 }, { kind: 'group', id: 'c', role: 'column', line: 2, endLine: 4 }, { kind: 'node', id: 'j', role: 'card', line: 3 });
    assert.strictEqual(before!.code, 'kanban\n  Todo\n    t3[C]\n    t1[A]\n    t2[B]\n  Done');
  });

  it('inserts a plain mermaid comment above an element', () => {
    const res = insertMermaidComment(flow, 4, 'check budget first');
    assert.strictEqual(res!.code.split('\n')[3], '    %% check budget first');
    assert.strictEqual(res!.code.split('\n')[4], '    B -->|yes| C[Build]');
  });

  it('reads, replaces and removes the note above a statement', () => {
    const code = ['flowchart TD', '  %%{init: {}}%%', '  %% first part', '  %% second part', '  A --> B', '  B --> C'].join('\n');
    assert.deepStrictEqual(findMermaidNote(code, 5), { text: 'first part second part', startLine: 3, endLine: 4 });
    assert.strictEqual(findMermaidNote(code, 6), null, 'no note above B --> C');
    assert.strictEqual(findMermaidNote(code, 3), null, 'directives are not notes');

    const replaced = setMermaidNote(code, 5, 'one note');
    assert.strictEqual(replaced!.code, ['flowchart TD', '  %%{init: {}}%%', '  %% one note', '  A --> B', '  B --> C'].join('\n'));
    assert.strictEqual(replaced!.selectLine, 4);

    const removed = setMermaidNote(code, 5, '  ');
    assert.strictEqual(removed!.code, ['flowchart TD', '  %%{init: {}}%%', '  A --> B', '  B --> C'].join('\n'));
    assert.strictEqual(removed!.selectLine, 3);

    const added = setMermaidNote(code, 6, 'new');
    assert.strictEqual(added!.code.split('\n')[5], '  %% new');
    assert.strictEqual(setMermaidNote(code, 5, 'first part second part'), null, 'unchanged note is no edit');
  });
});

describe('Visual collaboration: before / after review highlights', () => {
  beforeEach(() => setWebviewLanguage('en'));
  afterEach(() => setWebviewLanguage('de'));

  it('renders independent before/after panes with a side-by-side option', () => {
    const before = '```mermaid\ngraph TD\n  A[Start] --> B[Old]\n```';
    const after = '```mermaid\ngraph TD\n  A[Begin] --> C[New]\n```';
    const { html } = formatMarkdownDiff(before, after);
    const dom = new JSDOM(`<!DOCTYPE html><body><div id="editor">${html}</div></body>`);
    const doc = dom.window.document;
    const wrapper = doc.querySelector('.code-block-wrapper') as HTMLElement;
    assert.ok(wrapper.querySelector('.mermaid-diff-panes .mermaid-diff-before svg'));
    assert.ok(wrapper.querySelector('.mermaid-diff-panes .mermaid-diff-after svg'));
    assert.ok(wrapper.querySelector('.btn-mermaid-view[data-view="split"]'));

    annotateDiagramDiff(wrapper);
    const afterPane = wrapper.querySelector('.mermaid-diff-after')!;
    const beforePane = wrapper.querySelector('.mermaid-diff-before')!;
    assert.ok(afterPane.querySelector('[data-mm-key="node:C"].mm-diff-added'), 'C only exists after');
    assert.ok(beforePane.querySelector('[data-mm-key="node:B"].mm-diff-removed'), 'B only exists before');
    assert.ok(afterPane.querySelector('[data-mm-key="node:A"].mm-diff-changed'), 'A was renamed');
    assert.ok(!afterPane.querySelector('[data-mm-key="node:A"].mm-diff-added'));
    const summary = wrapper.querySelector('.mermaid-diff-summary');
    assert.ok(summary && summary.textContent!.includes('+'));
  });

  it('matches renamed ids by label so restructured diagrams are not all red/green', () => {
    const before = '```mermaid\ngraph TD\n  a1[Plan] --> a2[Build]\n```';
    const after = '```mermaid\ngraph TD\n  plan[Plan] --> build[Build]\n```';
    const { html } = formatMarkdownDiff(before, after);
    const dom = new JSDOM(`<!DOCTYPE html><body><div id="editor">${html}</div></body>`);
    const wrapper = dom.window.document.querySelector('.code-block-wrapper') as HTMLElement;
    annotateDiagramDiff(wrapper);
    assert.strictEqual(wrapper.querySelectorAll('.mm-diff-added, .mm-diff-removed').length, 0);
  });
});

describe('Visual collaboration: webview select, ask and edit', () => {
  // Loaded lazily so the JSDOM globals exist before the webview modules evaluate
  let mod: typeof import('../src/webview/diagramInteractions');
  let editorMod: typeof import('../src/webview/markdownEditor');
  let stateMod: typeof import('../src/webview/editorState');
  let dom: JSDOM;
  let posted: any[];

  const md = [
    '# Roadmap',
    '',
    'Some intro text.',
    '',
    '```mermaid',
    'flowchart TD',
    '  A[Cloud Migration] --> B[Vendor Selection]',
    '  B --> C[Rollout]',
    '```',
    '',
  ].join('\n');

  // One DOM for the whole suite: the webview modules capture #editor when first evaluated
  before(async () => {
    dom = new JSDOM(`<!DOCTYPE html><html lang="en"><body><div class="document-viewport"><div id="editor" contenteditable="true"></div></div><textarea id="raw-textarea"></textarea></body></html>`);
    const g = globalThis as any;
    g.window = dom.window;
    g.document = dom.window.document;
    g.Node = dom.window.Node;
    g.NodeFilter = dom.window.NodeFilter;
    g.HTMLElement = dom.window.HTMLElement;
    g.HTMLInputElement = dom.window.HTMLInputElement;
    g.Element = dom.window.Element;
    g.MouseEvent = dom.window.MouseEvent;
    g.KeyboardEvent = dom.window.KeyboardEvent;
    mod = await import('../src/webview/diagramInteractions');
    editorMod = await import('../src/webview/markdownEditor');
    stateMod = await import('../src/webview/editorState');
    // Another suite may have loaded the webview first with its own DOM: wire this editor too
    const controls = await import('../src/webview/mermaidControls');
    const canvas = dom.window.document.getElementById('editor')!;
    controls.wireMermaidControls(canvas);
    mod.wireDiagramInteractions(canvas);
  });

  beforeEach(() => {
    posted = [];
    (stateMod.vscode as any).postMessage = (msg: any) => posted.push(msg);
    setWebviewLanguage('en');
    stateMod.state.isReviewMode = false;
    stateMod.state.isRawMode = false;
    editorMod.setContentFormatted(md);
  });

  afterEach(() => {
    mod.clearDiagramSelection();
    setWebviewLanguage('de');
  });

  after(() => {
    const g = globalThis as any;
    for (const k of ['window', 'document', 'Node', 'NodeFilter', 'HTMLElement', 'HTMLInputElement', 'Element', 'MouseEvent', 'KeyboardEvent']) delete g[k];
  });

  function wrapper(): HTMLElement {
    return dom.window.document.querySelector('.code-block-wrapper') as HTMLElement;
  }

  it('edit panel: tools first, Cowork at the right, no add or close button', () => {
    const w = wrapper();
    mod.setDiagramSelection(w, ['node:C']);
    const chip = w.querySelector('.mermaid-preview > .mm-chip')!;
    assert.ok(chip, 'panel lives inside the diagram viewport');
    const actions = Array.from(chip.querySelectorAll('[data-mm-action]')).map((b) => b.getAttribute('data-mm-action'));
    assert.strictEqual(actions[actions.length - 1], 'ask', 'Cowork is the last (rightmost) button');
    assert.ok(!actions.includes('add'), 'adding stays on the + handle');
    assert.ok(!actions.includes('clear'), 'clicking anywhere closes the panel');
    assert.ok(actions.includes('note'));
    assert.ok(!chip.querySelector('.mm-chip-note'), 'no note row without a note');

    mod.runDiagramAction(w, 'note');
    const input = w.querySelector<HTMLInputElement>('.mm-chip-note-input');
    assert.ok(input, 'note button opens the note row in the panel');
    input!.value = 'Check the budget';
    input!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const code = w.querySelector('code.editor-code')!.textContent!;
    assert.ok(code.includes('  %% Check the budget\n  B --> C[Rollout]'), code);

    // The note marks its element and shows in the panel when it is selected again
    assert.strictEqual(w.querySelector('[data-mm-key="node:C"]')!.getAttribute('data-mm-note'), 'Check the budget');
    assert.ok(!w.querySelector('[data-mm-key="node:B"]')!.hasAttribute('data-mm-note'), 'only the noted element is marked');
    mod.clearDiagramSelection();
    mod.setDiagramSelection(w, ['node:C']);
    assert.strictEqual(w.querySelector<HTMLInputElement>('.mm-chip-note-input')!.value, 'Check the budget');
  });

  it('shows a selection chip and pre-fills chat with absolute lines and labels', () => {
    const w = wrapper();
    const edgeKey = w.querySelector('[data-mm-kind="edge"][data-mm-from="A"]')!.getAttribute('data-mm-key')!;
    mod.setDiagramSelection(w, ['node:A', 'node:B', edgeKey]);
    const chip = w.querySelector('.mm-chip');
    assert.ok(chip, 'chip rendered');
    assert.ok(chip!.textContent!.includes('3 elements selected'));
    assert.strictEqual(w.querySelectorAll('.is-mm-selected[data-mm-kind]').length, 3);

    mod.runDiagramAction(w, 'ask');
    const msg = posted.find((m) => m.type === 'cowork');
    assert.ok(msg, 'cowork message posted');
    // fence on line 5 → "A --> B" is file line 7
    assert.strictEqual(msg.startLine, 7);
    assert.strictEqual(msg.endLine, 7);
    assert.strictEqual(msg.prompt, 'In the diagram, regarding "Cloud Migration", "Vendor Selection" and the arrow between them:');
  });

  it('asks about the whole diagram (fences included) without a selection', () => {
    mod.askAgentAboutDiagram(wrapper(), []);
    const msg = posted.find((m) => m.type === 'cowork');
    assert.deepStrictEqual([msg.startLine, msg.endLine, msg.prompt], [5, 9, 'Regarding this diagram:']);
  });

  it('deletes a selected node as a minimal patch through the edit pipeline', () => {
    const w = wrapper();
    mod.setDiagramSelection(w, ['node:C']);
    mod.runDiagramAction(w, 'delete');
    const edit = posted.filter((m) => m.type === 'edit').pop();
    assert.ok(edit, 'edit emitted');
    assert.ok(edit.text.includes('  A[Cloud Migration] --> B[Vendor Selection]\n```'));
    assert.ok(!edit.text.includes('Rollout'));
    assert.ok(edit.text.startsWith('# Roadmap\n\nSome intro text.'));
    assert.ok(!w.querySelector('[data-mm-key="node:C"]'), 'diagram re-rendered');
    assert.strictEqual(mod.getDiagramSelectionKeys().length, 0);
  });

  it('adds a connected node and selects it', () => {
    const w = wrapper();
    mod.setDiagramSelection(w, ['node:C']);
    mod.runDiagramAction(w, 'add');
    assert.deepStrictEqual(mod.getDiagramSelectionKeys(), ['node:N1']);
    const edit = posted.filter((m) => m.type === 'edit').pop();
    assert.ok(edit.text.includes('  B --> C[Rollout]\n  C --> N1[New step]\n```'));
    assert.ok(w.querySelector('.mm-inline-editor'), 'rename input opened for the new node');
  });

  it('does not offer editing in review mode', () => {
    const w = wrapper();
    stateMod.state.isReviewMode = true;
    mod.setDiagramSelection(w, ['node:A']);
    assert.ok(!w.querySelector('[data-mm-action="delete"]'));
    assert.ok(w.querySelector('[data-mm-action="ask"]'));
    stateMod.state.isReviewMode = false;
  });
  it('labels every agent button "Cowork" in both languages', () => {
    for (const lang of ['en', 'de'] as const) {
      setWebviewLanguage(lang);
      editorMod.setContentFormatted(md);
      const w = wrapper();
      assert.strictEqual(w.querySelector('.mermaid-ask-btn')!.textContent!.trim(), 'Cowork');
      mod.setDiagramSelection(w, ['node:A']);
      assert.strictEqual(w.querySelector('.mm-chip [data-mm-action="ask"]')!.textContent!.trim(), 'Cowork');
      mod.clearDiagramSelection();
    }
  });

  it('draws the code icon inside its 16px box', () => {
    const icon = wrapper().querySelector('.code-toggle-view-btn path')!.getAttribute('d')!;
    // Absolute x coordinates of both chevrons must stay within the viewBox
    const xs = Array.from(icon.matchAll(/[ML]\s*([\d.]+)[ ,]/g)).map((m) => parseFloat(m[1]));
    assert.ok(xs.length > 0 && xs.every((x) => x >= 0 && x <= 16), `x coords ${xs}`);
    assert.ok(!icon.includes('14.94'), 'old off-center right chevron is gone');
  });

  it('maximizes a diagram and restores it with the button, Escape or the backdrop', () => {
    const doc = dom.window.document;
    const w = wrapper();
    const header = w.querySelector('.code-block-header')!;
    const btn = () => header.querySelector<HTMLElement>('.mermaid-maximize-btn')!;
    const order = Array.from(header.querySelectorAll('.mermaid-ask-btn, .mermaid-maximize-btn, .code-toggle-view-btn')).map((b) => b.className.split(' ')[0]);
    assert.deepStrictEqual(order, ['mermaid-ask-btn', 'mermaid-maximize-btn', 'code-toggle-view-btn']);

    btn().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    assert.ok(w.classList.contains('is-mm-maximized'));
    assert.ok(doc.body.classList.contains('has-mm-maximized'));
    assert.ok(doc.querySelector('.mm-maximize-backdrop'));
    assert.strictEqual(btn().getAttribute('aria-pressed'), 'true');

    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(!w.classList.contains('is-mm-maximized'));
    assert.ok(!doc.querySelector('.mm-maximize-backdrop'));
    assert.strictEqual(btn().getAttribute('aria-pressed'), 'false');

    btn().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    doc.querySelector('.mm-maximize-backdrop')!.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
    assert.ok(!w.classList.contains('is-mm-maximized'));

    btn().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    btn().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    assert.ok(!w.classList.contains('is-mm-maximized'));
    assert.ok(!doc.body.classList.contains('has-mm-maximized'));
  });

  it('Escape clears a diagram selection before leaving the maximized view', () => {
    const doc = dom.window.document;
    const w = wrapper();
    w.querySelector<HTMLElement>('.mermaid-maximize-btn')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    mod.setDiagramSelection(w, ['node:A']);
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.strictEqual(mod.getDiagramSelectionKeys().length, 0);
    assert.ok(w.classList.contains('is-mm-maximized'), 'still maximized after the first Escape');
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(!w.classList.contains('is-mm-maximized'));
  });
});
