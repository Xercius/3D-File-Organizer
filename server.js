import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStore } from './src/server/store.js';
import { createApiHandler } from './src/server/routes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon'
};

async function serveStaticFile(res, rootDir, relPath, cacheControl = 'no-cache') {
  const safeRel = relPath.replace(/^[/\\]+/, '');
  const resolvedRoot = path.resolve(rootDir);
  const fullPath = path.resolve(resolvedRoot, safeRel);

  const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  if (fullPath !== resolvedRoot && !fullPath.startsWith(rootWithSep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return true;
  }

  let stat;
  try {
    stat = await fs.stat(fullPath);
  } catch {
    return false;
  }

  if (!stat.isFile()) return false;

  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const data = await fs.readFile(fullPath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl
  });
  res.end(data);
  return true;
}

export function createServer(options = {}) {
  const dataDir = options.dataDir || path.join(__dirname, 'data');
  const publicDir = options.publicDir || path.join(__dirname, 'public');

  const store = createStore(dataDir);
  const handleApi = createApiHandler(store);

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const { pathname } = urlObj;

      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, urlObj);
        return;
      }

      if (pathname.startsWith('/images/')) {
        const filename = decodeURIComponent(pathname.slice('/images/'.length));
        if (!filename || filename.includes('/') || filename.includes('\\')) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Invalid image path');
          return;
        }
        const served = await serveStaticFile(res, store.imagesDir, filename, 'no-cache');
        if (!served) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Image not found');
        }
        return;
      }

      const targetRel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname);
      const served = await serveStaticFile(res, publicDir, targetRel, 'no-cache');
      if (served) return;

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.message || 'Internal server error');
    }
  });

  server.store = store;
  return server;
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore'
    });
    child.unref();
    return;
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(cmd, [url], { detached: true, stdio: 'ignore' });
  child.unref();
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const port = Number(process.env.PORT) || 3456;
  const shouldOpen = process.argv.includes('--open');
  const server = createServer();

  await server.store.ensureDirs();

  server.listen(port, '127.0.0.1', () => {
    const address = server.address();
    const url = `http://127.0.0.1:${address.port}`;
    console.log(`3D File Organizer running at ${url}`);
    console.log(`Data directory: ${server.store.dataDir}`);
    if (shouldOpen) {
      openBrowser(url);
    }
  });
}
