/**
 * Renders every ```mermaid block found in the given markdown files (default: docs/demo-folder)
 * into one HTML gallery, in a light and a dark column, using the same CSS variables the
 * webview uses. Run: npx tsx scripts/mermaid-gallery.ts [out.html] [files...]
 */
import * as fs from 'fs';
import * as path from 'path';
import { renderDiagram } from '../src/mermaid';

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : p.endsWith('.md') ? [p] : [];
  });
}

const out = process.argv[2] || 'mermaid-gallery.html';
const files = process.argv.length > 3 ? process.argv.slice(3) : walk('docs/demo-folder');
const items: { title: string; svg: string; error?: string; code: string }[] = [];
for (const f of files) {
  const md = fs.readFileSync(f, 'utf8');
  const re = /```mermaid\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(md))) {
    const r = renderDiagram(m[1]);
    items.push({ title: `${path.basename(f)} #${++i} (${r.diagramType})`, svg: r.svg, error: r.error, code: m[1] });
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const vars = {
  light: '--vscode-editor-background:#ffffff;--vscode-sideBar-background:#f8fafc;--vscode-sideBar-border:#e2e8f0;--vscode-foreground:#1e293b;--vscode-descriptionForeground:#64748b;--bg:var(--vscode-editor-background);--card-bg:var(--vscode-sideBar-background);--card-header-bg:#f1f5f9;--card-border:var(--vscode-sideBar-border);--text:var(--vscode-foreground);--text-muted:var(--vscode-descriptionForeground);color-scheme:light;',
  dark: '--vscode-editor-background:#0f172a;--vscode-sideBar-background:#0b1120;--vscode-sideBar-border:#1e293b;--vscode-foreground:#e2e8f0;--vscode-descriptionForeground:#94a3b8;--bg:var(--vscode-editor-background);--card-bg:var(--vscode-sideBar-background);--card-header-bg:#1e293b;--card-border:var(--vscode-sideBar-border);--text:var(--vscode-foreground);--text-muted:var(--vscode-descriptionForeground);color-scheme:dark;',
};
const cell = (it: (typeof items)[0], mode: 'light' | 'dark') =>
  `<div class="cell ${mode === 'dark' ? 'vscode-dark' : ''}" style="${vars[mode]}"><div class="preview">${it.error ? `<pre class="err">${esc(it.error)}</pre>` : it.svg}</div></div>`;
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Mermaid Gallery</title><style>
body{margin:0;font-family:-apple-system,sans-serif;background:#ddd}
section{margin:12px;background:#fff;border-radius:8px;overflow:hidden}
h2{font-size:13px;margin:0;padding:6px 10px;background:#333;color:#fff}
.row{display:grid;grid-template-columns:1fr 1fr}
.cell{background:var(--bg);padding:10px}
.preview{background:var(--card-bg);border:1px solid var(--card-border);padding:20px;overflow:auto}
.preview svg{max-width:none!important;width:auto!important;height:auto!important}
.err{color:red}
</style></head><body>
${items.map((it, i) => `<section id="d${i}"><h2>${i}: ${esc(it.title)}</h2><div class="row">${cell(it, 'light')}${cell(it, 'dark')}</div></section>`).join('\n')}
</body></html>`;
// Dark cells need body.vscode-dark selectors to match: rewrite them to the cell class.
fs.writeFileSync(out, html.replace(/body\.vscode-dark /g, '.vscode-dark '));
console.log(`${items.length} diagrams -> ${out}`);
