// Try the dashboard on this Mac with made-up numbers: node scripts/dashboard-dev.mjs  →  http://localhost:4321/dashboard
// Serves the static files and the dashboard's functions like Vercel does (the /dashboard rewrite), with
// DASHBOARD_SAMPLE=1 and a throwaway token made for this run only (printed below; it opens nothing on Vercel).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

// --real: no sample data; downloads come live from GitHub, usage totals from DATABASE_URL if it is set here
const REAL = process.argv.includes('--real');
process.env.DASHBOARD_SAMPLE = REAL ? '0' : '1';
delete process.env.VERCEL;
process.env.DASHBOARD_TOKEN = process.env.DASHBOARD_TOKEN || `local-${randomBytes(24).toString('hex')}`;
const page = await import('../api/dashboard.mjs');
const data = await import('../api/dashboard/data.mjs');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT || 4321);
const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.html': 'text/html', '.txt': 'text/plain', '.json': 'application/json' };
const ROUTES = { '/dashboard': page, '/api/dashboard': page, '/api/dashboard/data': data };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const route = ROUTES[url.pathname];
  if (route) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const handler = route[req.method];
    const out = handler
      ? await handler(new Request(url, { method: req.method, headers: req.headers, body }))
      : new Response('method not allowed', { status: 405 });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
    return;
  }
  const path = normalize(join(ROOT, url.pathname));
  if (!path.startsWith(ROOT) || !/^\/(assets\/|robots\.txt$)/.test(url.pathname)) { res.writeHead(404).end('not found'); return; }
  try { res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }).end(await readFile(path)); }
  catch { res.writeHead(404).end('not found'); }
}).listen(PORT, () => {
  console.log(`Dashboard with ${REAL ? 'real data' : 'sample data'}: http://localhost:${PORT}/dashboard`);
  console.log(`Token for this run only: ${process.env.DASHBOARD_TOKEN}`);
});
