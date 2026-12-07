import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULT_LIBRARY = { version: 1, items: [] };
const DEFAULT_CONFIG = { oneDriveRoot: '' };

/**
 * Normalize a filesystem path for case-insensitive comparison on Windows.
 */
export function normalizeForCompare(targetPath) {
  if (!targetPath) return '';
  let resolved = path.resolve(targetPath);
  // Keep drive root trailing slash (e.g., C:\), strip trailing slashes elsewhere
  if (!/^[A-Za-z]:[\\/]?$/.test(resolved)) {
    resolved = resolved.replace(/[\\/]+$/, '');
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Convert an absolute path into a relative path if inside oneDriveRoot,
 * or keep it absolute otherwise.
 */
export function toStoredPath(absPath, oneDriveRoot) {
  const resolvedTarget = path.resolve(absPath);
  if (oneDriveRoot && oneDriveRoot.trim()) {
    const resolvedRoot = path.resolve(oneDriveRoot.trim());
    const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
    const normTarget = normalizeForCompare(resolvedTarget);
    const normRoot = normalizeForCompare(resolvedRoot);
    const normRootWithSep = process.platform === 'win32' ? rootWithSep.toLowerCase() : rootWithSep;

    if (normTarget === normRoot || normTarget.startsWith(normRootWithSep)) {
      const rel = path.relative(resolvedRoot, resolvedTarget).replace(/\\/g, '/');
      return { pathMode: 'relative', path: rel };
    }
  }
  return { pathMode: 'absolute', path: resolvedTarget };
}

/**
 * Resolve an item's stored path back to an absolute filesystem path.
 */
export function resolveItemPath(item, oneDriveRoot) {
  if (!item || !item.path) return '';
  if (item.pathMode === 'relative' && oneDriveRoot && oneDriveRoot.trim()) {
    return path.resolve(oneDriveRoot.trim(), item.path);
  }
  return path.resolve(item.path);
}

/**
 * Atomically write JSON data to disk via a temporary file and rename.
 */
async function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const json = JSON.stringify(data, null, 2) + '\n';
  await fs.writeFile(tmpPath, json, 'utf8');

  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.rename(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if ((err.code === 'EPERM' || err.code === 'EBUSY') && attempt < 3) {
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
        continue;
      }
      break;
    }
  }
  try {
    await fs.unlink(tmpPath);
  } catch {
    // ignore cleanup failure
  }
  throw lastErr;
}

export function createStore(dataDir) {
  const resolvedDataDir = path.resolve(dataDir);
  const imagesDir = path.join(resolvedDataDir, 'images');
  const libraryPath = path.join(resolvedDataDir, 'library.json');
  const configPath = path.join(resolvedDataDir, 'local-config.json');

  let writeChain = Promise.resolve();
  function serialize(fn) {
    const next = writeChain.then(fn, fn);
    writeChain = next.catch(() => {});
    return next;
  }

  async function ensureDirs() {
    await fs.mkdir(resolvedDataDir, { recursive: true });
    await fs.mkdir(imagesDir, { recursive: true });
  }

  async function readLibrary() {
    await ensureDirs();
    try {
      const raw = await fs.readFile(libraryPath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        version: parsed.version || 1,
        items: Array.isArray(parsed.items) ? parsed.items : []
      };
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { ...DEFAULT_LIBRARY, items: [] };
      }
      throw err;
    }
  }

  function writeLibrary(library) {
    return serialize(async () => {
      await ensureDirs();
      const payload = {
        version: library.version || 1,
        items: Array.isArray(library.items) ? library.items : []
      };
      await atomicWriteJson(libraryPath, payload);
      return payload;
    });
  }

  async function updateLibrary(mutator) {
    return serialize(async () => {
      await ensureDirs();
      let current;
      try {
        const raw = await fs.readFile(libraryPath, 'utf8');
        const parsed = JSON.parse(raw);
        current = {
          version: parsed.version || 1,
          items: Array.isArray(parsed.items) ? parsed.items : []
        };
      } catch (err) {
        if (err.code === 'ENOENT') {
          current = { version: 1, items: [] };
        } else {
          throw err;
        }
      }
      const result = await mutator(current);
      await atomicWriteJson(libraryPath, current);
      return result;
    });
  }

  async function readConfig() {
    await ensureDirs();
    try {
      const raw = await fs.readFile(configPath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        oneDriveRoot: typeof parsed.oneDriveRoot === 'string' ? parsed.oneDriveRoot : ''
      };
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { ...DEFAULT_CONFIG };
      }
      throw err;
    }
  }

  function writeConfig(config) {
    return serialize(async () => {
      await ensureDirs();
      const payload = {
        oneDriveRoot: typeof config.oneDriveRoot === 'string' ? config.oneDriveRoot.trim() : ''
      };
      await atomicWriteJson(configPath, payload);
      return payload;
    });
  }

  function getSuggestedOneDriveRoot() {
    return (
      process.env.OneDrive ||
      process.env.OneDriveConsumer ||
      process.env.OneDriveCommercial ||
      ''
    );
  }

  return {
    dataDir: resolvedDataDir,
    imagesDir,
    libraryPath,
    configPath,
    ensureDirs,
    readLibrary,
    writeLibrary,
    updateLibrary,
    readConfig,
    writeConfig,
    getSuggestedOneDriveRoot,
    toStoredPath,
    resolveItemPath,
    normalizeForCompare
  };
}
