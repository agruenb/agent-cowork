/* eslint-disable */
/**
 * Each editor must be tinted with its OWN file's color, not the first file opened.
 */
import assert from 'assert';
import { vscodeSession } from './setup';
import { getFilenameHue } from '../../src/utils/colorUtils';

describe('File tint (real VS Code)', function () {
  this.timeout(60000);

  it('each editor uses its own file hue', async () => {
    const s = vscodeSession();
    await s.freshDocument('alpha.md', '# Alpha\n\nSome [link](https://x.y) text.\n');
    s.writeFile('zeta-notes.md', '# Zeta\n\nOther [link](https://x.y) text.\n');
    await s.openFile('zeta-notes.md');
    await s.page.waitForTimeout(800);
    s.writeFile('third.md', '# Third\n\nMore text.\n');
    await s.openFile('third.md');
    await s.page.waitForTimeout(800);

    const frames = await s.editorFrames();
    const report: Record<string, unknown> = {};
    for (const { frame, file } of frames) {
      report[file] = await frame.evaluate(() => {
        const cs = getComputedStyle(document.documentElement);
        const p = document.querySelector('#editor p, #editor h1') as HTMLElement | null;
        return {
          hue: cs.getPropertyValue('--file-tint-hue').trim(),
          primary: cs.getPropertyValue('--primary').trim(),
          inlineHue: document.documentElement.style.getPropertyValue('--file-tint-hue'),
          textColor: p ? getComputedStyle(p).color : null,
        };
      });
    }
    console.log(JSON.stringify(report, null, 2));
    const tabs = async () => s.page.evaluate(() =>
      Array.from(document.querySelectorAll('.tabs-container .tab')).map((t) => ({
        label: (t.querySelector('.label-name') as HTMLElement)?.textContent,
        active: t.classList.contains('active'),
        color: getComputedStyle(t.querySelector('.label-name') as HTMLElement).color,
      }))
    );
    for (const name of ['alpha.md', 'zeta-notes.md', 'third.md']) {
      await s.openFile(name);
      await s.page.waitForTimeout(1500);
      console.log(name, JSON.stringify(await tabs()));
    }
    const fs = require('fs'); const path = require('path');
    const demo = path.resolve(__dirname, '../../docs/demo-folder/it-transformation-27');
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e: any) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    const files = walk(demo).map((f: string) => path.relative(demo, f));
    for (const f of files) s.writeFile('demo/' + f, fs.readFileSync(path.join(demo, f), 'utf8'));
    await s.command('workbench.view.explorer');
    for (const f of files.filter((f: string) => f.endsWith('.md')).slice(0, 4)) {
      await s.openFile('demo/' + f).catch(() => {});
      await s.page.waitForTimeout(1200);
    }
    await s.page.waitForTimeout(1500);
    console.log('TABS', JSON.stringify(await tabs()));
    const rows = await s.page.evaluate(() => Array.from(document.querySelectorAll('.monaco-list-row')).map((r) => {
      const l = r.querySelector('.label-name') as HTMLElement | null;
      return l ? `${l.textContent} ${getComputedStyle(l).color}` : '';
    }).filter(Boolean));
    console.log('ROWS', JSON.stringify(rows));
    await s.screenshot('/private/tmp/claude-501/-Users-adrian--claude-spares-spare-V1Hluk/eb349bd7-cadf-4229-864f-0ed37a0f7cfd/scratchpad/demo.png');
    for (const name of ['alpha.md', 'zeta-notes.md', 'third.md']) {
      const r = report[name] as any;
      assert.ok(r, `frame for ${name}`);
      assert.strictEqual(r.hue, String(getFilenameHue(name)), `${name} hue`);
    }
  });
});
