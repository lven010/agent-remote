import fs from 'node:fs';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

export function mimeFor(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

function resolveInside(rootDir, urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const safePath = decoded.replace(/\\/g, '/');
  const target = path.resolve(rootDir, `.${safePath}`);
  const root = path.resolve(rootDir);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  return target;
}

export function serveStatic(rootDir, urlPath, res, options = {}) {
  const fallbackToIndex = options.fallbackToIndex !== false;
  const cacheControl = options.cacheControl ?? 'no-cache';
  const target = resolveInside(rootDir, urlPath);
  if (!target) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('forbidden');
    return true;
  }

  const stat = statOrNull(target);
  if (stat && stat.isFile()) {
    writeFile(target, stat, res, cacheControl);
    return true;
  }

  if (path.extname(target)) return false;

  if (fallbackToIndex) {
    const indexFile = path.join(rootDir, 'index.html');
    const indexStat = statOrNull(indexFile);
    if (indexStat && indexStat.isFile()) {
      writeFile(indexFile, indexStat, res, cacheControl);
      return true;
    }
  }
  return false;
}

function statOrNull(target) {
  try {
    return fs.statSync(target);
  } catch {
    return null;
  }
}

function writeFile(target, stat, res, cacheControl) {
  res.writeHead(200, {
    'content-type': mimeFor(target),
    'content-length': stat.size,
    'cache-control': cacheControl
  });
  fs.createReadStream(target).pipe(res);
}
