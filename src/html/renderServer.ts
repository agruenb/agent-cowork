/**
 * Serves HTML files to the HTML editor's iframe from a loopback HTTP server.
 *
 * The rendered page is the instrumented copy, held in memory (the user's file is never
 * written); every other path (images, CSS, JS modules, fetch()ed JSON) is read from disk
 * relative to it, exactly as a browser opening the file would. The page origin
 * (http://127.0.0.1:<port>) differs from the editor webview, so the deck cannot reach the
 * editor's DOM or its VS Code API, while its own modules, fetch() and localStorage work.
 *
 * See docs/html-presentation-implementation-plan.md §3.1 for why this replaced serving the
 * copy as a webview resource.
 */
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
};

export function mimeTypeFor(filePath: string): string {
  return MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

interface Root {
  id: string;
  dir: string;
  refs: number;
}

/** In-memory page: the instrumented copy of one version of an open HTML document. */
interface Page {
  html: string;
}

/**
 * Resolves a request path below a root folder. Returns null for paths that escape the root.
 */
export function resolveBelow(rootDir: string, relUrlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(relUrlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const full = path.resolve(rootDir, '.' + path.sep + decoded.split('/').join(path.sep));
  const rel = path.relative(rootDir, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return full;
}

export class RenderServer {
  private server: http.Server | null = null;
  private starting: Promise<number> | null = null;
  private port = 0;
  private readonly token = crypto.randomBytes(18).toString('hex');
  private readonly roots = new Map<string, Root>();
  /** key: `${rootId}/${relPath}?${variant}` */
  private readonly pages = new Map<string, Page>();
  private readonly assets = new Map<string, { body: Buffer | string; type: string }>();
  private rootCounter = 0;

  /** Starts the server (once) and returns its port. */
  async start(): Promise<number> {
    if (this.port) return this.port;
    if (!this.starting) {
      this.starting = new Promise<number>((resolve, reject) => {
        const srv = http.createServer((req, res) => this.handle(req, res));
        srv.on('error', reject);
        srv.listen(0, '127.0.0.1', () => {
          this.server = srv;
          this.port = (srv.address() as { port: number }).port;
          resolve(this.port);
        });
      });
    }
    return this.starting;
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /** Static content served at /<token>/__cw/<name> (the bridge script). */
  setAsset(name: string, body: Buffer | string, type: string): string {
    this.assets.set(name, { body, type });
    return `/${this.token}/__cw/${name}`;
  }

  /** Registers the folder an HTML document lives in; returns a handle for pages. */
  acquireRoot(dir: string): string {
    for (const r of this.roots.values()) {
      if (r.dir === dir) {
        r.refs++;
        return r.id;
      }
    }
    const id = `r${++this.rootCounter}`;
    this.roots.set(id, { id, dir, refs: 1 });
    return id;
  }

  releaseRoot(id: string): void {
    const r = this.roots.get(id);
    if (!r) return;
    r.refs--;
    if (r.refs <= 0) {
      this.roots.delete(id);
      for (const key of Array.from(this.pages.keys())) if (key.startsWith(`${id}/`)) this.pages.delete(key);
    }
  }

  /**
   * Puts a rendered page in memory and returns its URL path (relative to the origin).
   * The same file name in the same root shares the path, variants differ in the query.
   */
  setPage(rootId: string, fileName: string, variant: string, html: string): string {
    this.pages.set(`${rootId}/${fileName}?${variant}`, { html });
    return `/${this.token}/${rootId}/${fileName.split('/').map(encodeURIComponent).join('/')}`;
  }

  removePage(rootId: string, fileName: string, variant: string): void {
    this.pages.delete(`${rootId}/${fileName}?${variant}`);
  }

  dispose(): void {
    this.server?.close();
    this.server = null;
    this.port = 0;
    this.starting = null;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const send = (status: number, body: string | Buffer, type = 'text/plain; charset=utf-8') => {
      res.writeHead(status, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        // Lets module scripts and fetch() from the page work like on any web server.
        'Access-Control-Allow-Origin': this.origin,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(405, 'Method not allowed');
      return;
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const parts = url.pathname.split('/');
    // ['', token, rootId|__cw, ...rest]
    if (parts[1] !== this.token) {
      send(404, 'Not found');
      return;
    }
    if (parts[2] === '__cw') {
      const asset = this.assets.get(parts.slice(3).join('/'));
      if (asset) send(200, asset.body, asset.type);
      else send(404, 'Not found');
      return;
    }
    const root = this.roots.get(parts[2]);
    if (!root) {
      send(404, 'Not found');
      return;
    }
    const relEncoded = parts.slice(3).join('/');
    let rel: string;
    try {
      rel = decodeURIComponent(relEncoded);
    } catch {
      send(400, 'Bad request');
      return;
    }
    const variant = url.searchParams.get('cwv') || 'after';
    const page = this.pages.get(`${root.id}/${rel}?${variant}`);
    if (page) {
      send(200, page.html, 'text/html; charset=utf-8');
      return;
    }
    const full = resolveBelow(root.dir, relEncoded);
    if (!full) {
      send(403, 'Forbidden');
      return;
    }
    fs.stat(full, (err, stat) => {
      if (err || !stat.isFile()) {
        send(404, 'Not found');
        return;
      }
      fs.readFile(full, (err2, data) => {
        if (err2) send(500, 'Read error');
        else send(200, data, mimeTypeFor(full));
      });
    });
  }
}
