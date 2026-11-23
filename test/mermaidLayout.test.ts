import * as assert from 'assert';
import { layoutLayered, Box } from '../src/mermaid/layout/layered';
import { renderDiagram } from '../src/mermaid';
import { parseFlowchart, parseConnector } from '../src/mermaid/diagrams/flowchart';
import { parseSequence } from '../src/mermaid/diagrams/sequence';
import { wrapLabel, contrastTextFor } from '../src/mermaid/svgUtils';

function overlaps(a: Box, b: Box, gap = 0): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

function inside(inner: Box, outer: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

const chartTester = `flowchart LR
    start([Wave Kick-off]) --> assess[Readiness Assessment]
    start --> N3[Stop]
    assess --> N2[wdw]
    assess --> gate{"Go / No-Go?"}
    gate -- "Go" --> cut[Cutover]
    gate -- "No-Go" --> fix[Remediate Findings]
    fix --> assess
    subgraph run [Cutover Weekend]
        cut --> smoke[Smoke Tests] --> hyper[Hypercare]
        smoke --> N1[New step]
    end
    smoke -. "Fail" .-> rollback[(Rollback)]
    hyper --> done(("Wave Closed"))
    hyper --> cost[/"Cost Harvest (€)"/]`;

describe('Layered diagram layout', () => {
  for (const direction of ['TB', 'LR', 'BT', 'RL'] as const) {
    it(`never overlaps nodes and keeps subgraphs clear of outside nodes (${direction})`, () => {
      const graph = parseFlowchart(chartTester.replace('flowchart LR', `flowchart ${direction}`));
      const nodes = Array.from(graph.nodes.values()).map((n) => ({ id: n.id, width: 120, height: 40, cluster: n.subgraphId }));
      const result = layoutLayered(
        nodes,
        graph.edges.map((e, i) => ({ id: String(i), from: e.from, to: e.to, labelWidth: e.label ? 40 : undefined, labelHeight: e.label ? 20 : undefined })),
        graph.subgraphs.map((s) => ({ id: s.id })),
        { direction }
      );
      const boxes = Array.from(result.nodes.entries());
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          assert.ok(!overlaps(boxes[i][1], boxes[j][1], 4), `${boxes[i][0]} overlaps ${boxes[j][0]}`);
        }
      }
      const cluster = result.clusters.get('run')!;
      assert.ok(cluster, 'subgraph box exists');
      for (const [id, box] of boxes) {
        const member = graph.nodes.get(id)!.subgraphId === 'run';
        if (member) assert.ok(inside(box, cluster), `${id} is inside its subgraph`);
        else assert.ok(!overlaps(box, cluster), `${id} stays outside the subgraph box`);
      }
      for (const [id, box] of boxes) {
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= result.width && box.y + box.height <= result.height, `${id} is within the canvas`);
      }
    });
  }

  it('keeps the flow direction for cycles and routes the back edge', () => {
    const result = layoutLayered(
      [
        { id: 'a', width: 80, height: 40 },
        { id: 'b', width: 80, height: 40 },
        { id: 'c', width: 80, height: 40 },
      ],
      [
        { id: 'ab', from: 'a', to: 'b' },
        { id: 'bc', from: 'b', to: 'c' },
        { id: 'ca', from: 'c', to: 'a' },
      ]
    );
    const [a, b, c] = ['a', 'b', 'c'].map((id) => result.nodes.get(id)!);
    assert.ok(a.y < b.y && b.y < c.y, 'nodes follow the main flow top to bottom');
    const back = result.edges.get('ca')!;
    assert.ok(back.reversed, 'the closing edge is the reversed one');
    const first = back.points[0];
    const last = back.points[back.points.length - 1];
    assert.ok(first.y < c.y + c.height + 1 && last.y > a.y - 1, 'back edge starts at c and ends at a');
  });

  it('reserves space for edge labels between ranks', () => {
    const result = layoutLayered(
      [
        { id: 'a', width: 80, height: 40 },
        { id: 'b', width: 80, height: 40 },
      ],
      [{ id: 'ab', from: 'a', to: 'b', labelWidth: 60, labelHeight: 20 }]
    );
    const a = result.nodes.get('a')!;
    const b = result.nodes.get('b')!;
    const label = result.edges.get('ab')!.label!;
    assert.ok(label.y - 10 > a.y + a.height && label.y + 10 < b.y, 'label sits between the two nodes');
  });

  it('draws self loops beside the node', () => {
    const result = layoutLayered([{ id: 'a', width: 80, height: 40 }], [{ id: 'aa', from: 'a', to: 'a' }]);
    const edge = result.edges.get('aa')!;
    assert.ok(edge.selfLoop);
    assert.ok(result.width >= 80 + 28, 'canvas has room for the loop');
  });
});

describe('Flowchart rendering improvements', () => {
  it('parses two-way and long arrows', () => {
    assert.deepStrictEqual(parseConnector('<-->'), { linkType: 'solid', arrowType: 'arrow', label: '', bidirectional: true });
    assert.strictEqual(parseConnector('--->').arrowType, 'arrow');
    assert.strictEqual(parseConnector('----').arrowType, 'none');
    const graph = parseFlowchart('flowchart TB\n  Core <-->|"Encrypted Peering"| Legacy["Legacy Bridge"]\n  A ---> B');
    assert.strictEqual(graph.edges.length, 2);
    assert.strictEqual(graph.edges[0].arrowStart, true);
    assert.strictEqual(graph.edges[0].label, 'Encrypted Peering');
    const svg = renderDiagram('flowchart TB\n  Core <--> Legacy').svg;
    assert.match(svg, /marker-start="url\(#mermaid-arrow-/);
  });

  it('wraps long labels instead of growing the box', () => {
    const { lines, width } = wrapLabel('Workstream C: Security & Compliance with a very long description', 200);
    assert.ok(lines.length > 1, 'label wrapped');
    assert.ok(width <= 200, 'every line fits');
    assert.deepStrictEqual(wrapLabel('A<br/>B', 200).lines, ['A', 'B']);
  });

  it('fits diamond text inside the rhombus', () => {
    const svg = renderDiagram('flowchart LR\n  gate{"Is the readiness score above eight?"}').svg;
    const poly = svg.match(/class="mermaid-node"[\s\S]*?<polygon points="([^"]+)"/)![1].split(' ').map((p) => p.split(',').map(Number));
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const text = wrapLabel('Is the readiness score above eight?', 200);
    // Text box corner must be inside the rhombus: (tw/2)/(w/2) + (th/2)/(h/2) <= 1
    assert.ok(text.width / w + (text.lines.length * 17.55) / h <= 1, 'text corners inside the diamond');
  });

  it('picks readable text for custom fills', () => {
    assert.strictEqual(contrastTextFor('#fee2e2'), '#0f172a');
    assert.strictEqual(contrastTextFor('#1e3a8a'), '#f8fafc');
    assert.strictEqual(contrastTextFor('var(--x)'), undefined);
    const svg = renderDiagram('flowchart TB\n  A[Alert]\n  style A fill:#991b1b').svg;
    assert.match(svg, /<text style="fill:#f8fafc"/);
  });

  it('scopes marker ids per diagram', () => {
    const a = renderDiagram('flowchart TB\n  A --> B').svg;
    const b = renderDiagram('flowchart TB\n  A --> C').svg;
    const idA = a.match(/id="(mermaid-arrow-[a-z0-9]+)"/)![1];
    const idB = b.match(/id="(mermaid-arrow-[a-z0-9]+)"/)![1];
    assert.notStrictEqual(idA, idB);
    assert.ok(a.includes(`url(#${idA})`));
    assert.strictEqual(renderDiagram('flowchart TB\n  A --> B').svg, a, 'deterministic output');
  });
});

describe('State and sequence fixes', () => {
  it('renders separate start and end states', () => {
    const svg = renderDiagram('stateDiagram-v2\n  [*] --> A\n  A --> B\n  B --> A: retry\n  B --> [*]').svg;
    assert.ok(svg.includes('mermaid-state-start'));
    assert.ok(svg.includes('mermaid-state-end'));
  });

  it('does not invent participants from dashed arrows', () => {
    const data = parseSequence('sequenceDiagram\n  participant CISO\n  participant PMO\n  CISO-->>PMO: ok\n  api-gw->>PMO: call');
    assert.deepStrictEqual(data.actors.map((a) => a.id), ['CISO', 'PMO', 'api-gw']);
  });
});
