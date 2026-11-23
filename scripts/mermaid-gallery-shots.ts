/**
 * Screenshots each <section> of a gallery HTML (see mermaid-gallery.ts) into
 * <outDir>/<prefix>-<n>.png using the locally installed Chrome.
 * Run: npx tsx scripts/mermaid-gallery-shots.ts .gallery/before.html .gallery before
 */
import { chromium } from 'playwright-core';
import * as path from 'path';

(async () => {
  // Optional 4th arg: `light` or `dark` captures only that cell, at 2x, for close-ups.
  const [html, outDir, prefix = 'shot', only] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1800, height: 1000 }, deviceScaleFactor: only ? 2 : 1 });
  await page.goto('file://' + path.resolve(html));
  const sections = await page.$$('section');
  for (let i = 0; i < sections.length; i++) {
    const target = only ? (await sections[i].$$('.cell'))[only === 'dark' ? 1 : 0] : sections[i];
    await target.screenshot({ path: path.join(outDir, `${prefix}-${String(i).padStart(2, '0')}.png`) });
  }
  await browser.close();
  console.log(`${sections.length} screenshots`);
})();
