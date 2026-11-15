/* eslint-disable */
/**
 * Mocha root hooks for the real-VS Code suite: one VS Code instance is shared by all
 * e2e test files (launching takes several seconds). Each test resets editors itself.
 */
import * as fs from 'fs';
import * as path from 'path';
import { VSCodeSession, REPO_ROOT } from './vscodeDriver';

let session: VSCodeSession | undefined;

export function vscodeSession(): VSCodeSession {
  if (!session) throw new Error('VS Code session not started (is test/e2e/setup.ts required?)');
  return session;
}

export function corpusFile(name: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, 'test', 'corpus', name), 'utf8');
}

/** Corpus documents: test/corpus/*.md plus, read-only, every .md under $CORPUS_DIR. */
export function corpusDocuments(): { name: string; content: string }[] {
  const docs: { name: string; content: string }[] = [];
  const dir = path.join(REPO_ROOT, 'test', 'corpus');
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
    docs.push({ name: f, content: fs.readFileSync(path.join(dir, f), 'utf8') });
  }
  const extra = process.env.CORPUS_DIR;
  if (extra) {
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.md')) {
          const rel = path.relative(extra, p).replace(/[\\/]/g, '__');
          docs.push({ name: `ext__${rel}`, content: fs.readFileSync(p, 'utf8') });
        }
      }
    };
    walk(extra);
  }
  return docs;
}

export const mochaHooks = {
  async beforeAll(this: Mocha.Context) {
    this.timeout(120000);
    session = new VSCodeSession();
    await session.launch();
  },
  async beforeEach(this: Mocha.Context) {
    this.timeout(120000);
    await session?.ensureAlive();
  },
  async afterEach(this: Mocha.Context) {
    const t = this.currentTest;
    if (session && t && t.state === 'failed') {
      const dir = path.join(REPO_ROOT, 'test-results', 'e2e');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${t.fullTitle().replace(/[^a-z0-9]+/gi, '_').slice(0, 120)}.png`);
      await session.screenshot(file).catch(() => {});
      console.log(`    screenshot: ${path.relative(REPO_ROOT, file)}`);
    }
  },
  async afterAll(this: Mocha.Context) {
    this.timeout(30000);
    if (session?.windowLosses.length) {
      console.log(`\n  note: VS Code's window was lost ${session.windowLosses.length}× and recovered:\n    ${session.windowLosses.join('\n    ')}`);
    }
    if (session?.lostClicks) {
      console.log(`\n  note: ${session.lostClicks} click(s) were routed to the outer <iframe> by VS Code/Chromium and retried`);
    }
    await session?.close();
  },
};
