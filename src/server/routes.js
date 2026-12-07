import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import {
  IMAGE_EXTENSIONS,
  browseDirectory,
  createSnapshot,
  inspectTarget,
  normalizeFsInputPath,
  openInExplorer,
  scanBulkStlDirectory
} from './fs-service.js';

const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

async function readRequestBuffer(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request payload too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const buf = await readRequestBuffer(req);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    const err = new Error('Invalid JSON body');
    err.statusCode = 400;
    throw err;
  }
}

/**
 * Clean, trim, and deduplicate tags (preserving the first-seen casing).
 */
function sanitizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().replace(/\s+/g, ' ');
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function parseImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  let ext = match[1].toLowerCase();
  if (ext === 'jpeg') ext = 'jpg';
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) return null;
  return { ext: `.${ext}`, buffer };
}

function extFromContentType(contentType) {
  if (!contentType) return null;
  const lower = contentType.split(';')[0].trim().toLowerCase();
  const map = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif'
  };
  return map[lower] || null;
}

async function deleteImageFileIfPresent(imagesDir, filename) {
  if (!filename) return;
  const safeName = path.basename(filename);
  const fullPath = path.join(imagesDir, safeName);
  try {
    await fs.unlink(fullPath);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

function isFilenameInGallery(item, filename) {
  if (!filename || !Array.isArray(item?.gallery)) return false;
  return item.gallery.some((g) => g && g.filename === filename);
}

function sanitizeImageSuffix(suffix, index) {
  const cleaned = String(suffix || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned || `img${index}`;
}

function attachResolvedPath(item, store, oneDriveRoot) {
  return {
    ...item,
    resolvedPath: store.resolveItemPath(item, oneDriveRoot)
  };
}

function buildResolvedPathSet(items, store, oneDriveRoot) {
  const set = new Set();
  for (const item of items) {
    const resolved = store.resolveItemPath(item, oneDriveRoot);
    if (resolved) set.add(store.normalizeForCompare(resolved));
  }
  return set;
}

export function createApiHandler(store) {
  return async function handleApi(req, res, urlObj) {
    const { pathname, searchParams } = urlObj;
    const method = req.method || 'GET';

    try {
      // GET /api/config
      if (method === 'GET' && pathname === '/api/config') {
        const cfg = await store.readConfig();
        return sendJson(res, 200, {
          oneDriveRoot: cfg.oneDriveRoot,
          suggestedOneDriveRoot: store.getSuggestedOneDriveRoot(),
          userHome: os.homedir()
        });
      }

      // PUT /api/config
      if (method === 'PUT' && pathname === '/api/config') {
        const body = await readJsonBody(req);
        let root = typeof body.oneDriveRoot === 'string' ? body.oneDriveRoot.trim() : '';
        if (root) {
          root = normalizeFsInputPath(root);
          let stat;
          try {
            stat = await fs.stat(root);
          } catch {
            return sendError(res, 400, `Folder does not exist: ${root}`);
          }
          if (!stat.isDirectory()) {
            return sendError(res, 400, `Path is not a directory: ${root}`);
          }
        }
        const saved = await store.writeConfig({ oneDriveRoot: root });
        return sendJson(res, 200, {
          ...saved,
          suggestedOneDriveRoot: store.getSuggestedOneDriveRoot(),
          userHome: os.homedir()
        });
      }

      // GET /api/fs/browse?path=...
      if (method === 'GET' && pathname === '/api/fs/browse') {
        const cfg = await store.readConfig();
        const lib = await store.readLibrary();
        const existingSet = buildResolvedPathSet(lib.items, store, cfg.oneDriveRoot);

        let requestedPath = searchParams.get('path');
        if (requestedPath === null) {
          if (cfg.oneDriveRoot) {
            try {
              await fs.access(cfg.oneDriveRoot);
              requestedPath = cfg.oneDriveRoot;
            } catch {
              requestedPath = '';
            }
          } else {
            requestedPath = '';
          }
        }

        const result = await browseDirectory(requestedPath, existingSet);
        return sendJson(res, 200, result);
      }

      // GET /api/fs/inspect?path=...
      if (method === 'GET' && pathname === '/api/fs/inspect') {
        const targetPath = searchParams.get('path') || '';
        const cfg = await store.readConfig();
        const lib = await store.readLibrary();
        const existingSet = buildResolvedPathSet(lib.items, store, cfg.oneDriveRoot);

        const info = await inspectTarget(targetPath, existingSet);
        return sendJson(res, 200, info);
      }

      // GET /api/fs/scan-bulk-stl?path=...
      if (method === 'GET' && pathname === '/api/fs/scan-bulk-stl') {
        const targetPath = searchParams.get('path') || '';
        const cfg = await store.readConfig();
        const lib = await store.readLibrary();
        const existingSet = buildResolvedPathSet(lib.items, store, cfg.oneDriveRoot);

        const scan = await scanBulkStlDirectory(targetPath, existingSet);
        return sendJson(res, 200, {
          folderPath: scan.folderPath,
          items: scan.items.map((entry) => ({
            fileName: entry.fileName,
            fullPath: entry.fullPath,
            displayName: entry.displayName,
            size: entry.size,
            inLibrary: entry.inLibrary,
            coverImage: entry.coverImage,
            coverLabel: entry.coverLabel,
            matchedImages: entry.matchedImages.map((img) => ({
              fileName: img.fileName,
              suffix: img.suffix,
              label: img.label,
              isCover: img.isCover
            }))
          }))
        });
      }

      // GET /api/items
      if (method === 'GET' && pathname === '/api/items') {
        const cfg = await store.readConfig();
        const lib = await store.readLibrary();
        const items = lib.items.map((item) => attachResolvedPath(item, store, cfg.oneDriveRoot));
        return sendJson(res, 200, { items });
      }

      // POST /api/items
      if (method === 'POST' && pathname === '/api/items') {
        const body = await readJsonBody(req);
        const rawPath = typeof body.path === 'string' ? body.path : '';
        const resolved = normalizeFsInputPath(rawPath);
        if (!resolved) {
          return sendError(res, 400, 'path is required');
        }

        let stat;
        try {
          stat = await fs.stat(resolved);
        } catch {
          return sendError(res, 404, `Path not found: ${resolved}`);
        }

        const cfg = await store.readConfig();
        const type = stat.isDirectory() ? 'folder' : 'file';
        const baseName = path.basename(resolved);
        const defaultName =
          type === 'folder'
            ? baseName
            : baseName.slice(0, baseName.length - path.extname(baseName).length) || baseName;

        const name =
          typeof body.name === 'string' && body.name.trim() ? body.name.trim() : defaultName;
        const tags = sanitizeTags(body.tags);
        const notes = typeof body.notes === 'string' ? body.notes : '';

        const snapshot = await createSnapshot(resolved, type);
        const storedPath = store.toStoredPath(resolved, cfg.oneDriveRoot);
        const id = crypto.randomUUID();
        const now = new Date().toISOString();

        // Check duplicate path before copying images
        const libCheck = await store.readLibrary();
        const normNew = store.normalizeForCompare(resolved);
        const existingDup = libCheck.items.find(
          (it) => store.normalizeForCompare(store.resolveItemPath(it, cfg.oneDriveRoot)) === normNew
        );
        if (existingDup) {
          return sendError(res, 409, `This item is already in your library as "${existingDup.name}"`);
        }

        let imageFilename = null;
        if (typeof body.imageDataUrl === 'string' && body.imageDataUrl.trim()) {
          const parsed = parseImageDataUrl(body.imageDataUrl);
          if (!parsed) {
            return sendError(res, 400, 'Invalid image data URL');
          }
          imageFilename = `${id}${parsed.ext}`;
          await store.ensureDirs();
          await fs.writeFile(path.join(store.imagesDir, imageFilename), parsed.buffer);
        } else if (
          typeof body.imageFromRelativePath === 'string' &&
          body.imageFromRelativePath.trim() &&
          type === 'folder'
        ) {
          const rel = body.imageFromRelativePath.trim();
          const candidatePath = path.resolve(resolved, rel);
          const resolvedPrefix = resolved.endsWith(path.sep) ? resolved : resolved + path.sep;
          if (!store.normalizeForCompare(candidatePath).startsWith(store.normalizeForCompare(resolvedPrefix))) {
            return sendError(res, 400, 'Invalid image path');
          }
          const ext = path.extname(candidatePath).toLowerCase();
          if (!IMAGE_EXTENSIONS.has(ext)) {
            return sendError(res, 400, 'Unsupported image file extension');
          }
          await store.ensureDirs();
          imageFilename = `${id}${ext}`;
          await fs.copyFile(candidatePath, path.join(store.imagesDir, imageFilename));
        }

        const newItem = {
          id,
          name,
          type,
          pathMode: storedPath.pathMode,
          path: storedPath.path,
          tags,
          notes,
          image: imageFilename,
          snapshot,
          createdAt: now,
          updatedAt: now
        };

        try {
          await store.updateLibrary((lib) => {
            const dup = lib.items.find(
              (it) =>
                store.normalizeForCompare(store.resolveItemPath(it, cfg.oneDriveRoot)) === normNew
            );
            if (dup) {
              const err = new Error(`This item is already in your library as "${dup.name}"`);
              err.statusCode = 409;
              throw err;
            }
            lib.items.push(newItem);
          });
        } catch (err) {
          if (imageFilename) await deleteImageFileIfPresent(store.imagesDir, imageFilename);
          throw err;
        }

        return sendJson(res, 201, {
          item: attachResolvedPath(newItem, store, cfg.oneDriveRoot)
        });
      }

      // POST /api/items/bulk-stl
      if (method === 'POST' && pathname === '/api/items/bulk-stl') {
        const body = await readJsonBody(req);
        const folderPath = typeof body.folderPath === 'string' ? body.folderPath : '';
        if (!folderPath.trim()) {
          return sendError(res, 400, 'folderPath is required');
        }

        const requestedFileNames = Array.isArray(body.fileNames)
          ? new Set(body.fileNames.filter((n) => typeof n === 'string').map((n) => n.toLowerCase()))
          : null;
        const sharedTags = sanitizeTags(body.tags);
        const sharedNotes = typeof body.notes === 'string' ? body.notes : '';

        const cfg = await store.readConfig();
        const libBefore = await store.readLibrary();
        const existingSet = buildResolvedPathSet(libBefore.items, store, cfg.oneDriveRoot);
        const scan = await scanBulkStlDirectory(folderPath, existingSet);

        const candidates = scan.items.filter((entry) =>
          requestedFileNames ? requestedFileNames.has(entry.fileName.toLowerCase()) : true
        );

        const toImport = [];
        const skipped = [];
        for (const entry of candidates) {
          if (entry.inLibrary) {
            skipped.push({ fileName: entry.fileName, reason: 'Already in library' });
          } else {
            toImport.push(entry);
          }
        }

        if (toImport.length === 0) {
          return sendJson(res, 200, {
            created: [],
            skipped,
            totalCreated: 0,
            totalSkipped: skipped.length
          });
        }

        await store.ensureDirs();
        const copiedFilenames = [];
        const createdItems = [];
        const now = new Date().toISOString();

        try {
          for (const entry of toImport) {
            const id = crypto.randomUUID();
            const snapshot = await createSnapshot(entry.fullPath, 'file');
            const storedPath = store.toStoredPath(entry.fullPath, cfg.oneDriveRoot);

            const gallery = [];
            let coverFilename = null;

            for (let i = 0; i < entry.matchedImages.length; i++) {
              const img = entry.matchedImages[i];
              const safeSuffix = sanitizeImageSuffix(img.suffix, i);
              const destFilename = `${id}_${i}_${safeSuffix}${img.ext}`;
              await fs.copyFile(img.fullPath, path.join(store.imagesDir, destFilename));
              copiedFilenames.push(destFilename);
              gallery.push({
                filename: destFilename,
                label: img.label
              });
              if (img.isCover || coverFilename === null) {
                if (img.isCover) coverFilename = destFilename;
              }
            }

            if (!coverFilename && gallery.length > 0) {
              coverFilename = gallery[0].filename;
            }

            const newItem = {
              id,
              name: entry.displayName,
              type: 'file',
              pathMode: storedPath.pathMode,
              path: storedPath.path,
              tags: [...sharedTags],
              notes: sharedNotes,
              image: coverFilename,
              snapshot,
              createdAt: now,
              updatedAt: now
            };

            if (gallery.length > 0) {
              newItem.gallery = gallery;
            }

            createdItems.push(newItem);
          }

          const actuallyAdded = [];
          await store.updateLibrary((lib) => {
            const liveSet = buildResolvedPathSet(lib.items, store, cfg.oneDriveRoot);
            for (const item of createdItems) {
              const norm = store.normalizeForCompare(store.resolveItemPath(item, cfg.oneDriveRoot));
              if (liveSet.has(norm)) {
                skipped.push({ fileName: item.snapshot?.fileName || item.name, reason: 'Already in library' });
                continue;
              }
              liveSet.add(norm);
              lib.items.push(item);
              actuallyAdded.push(item);
            }
          });

          // Clean up any images for items that were skipped due to a concurrent duplicate
          const keptFilenames = new Set();
          for (const item of actuallyAdded) {
            if (item.image) keptFilenames.add(item.image);
            if (Array.isArray(item.gallery)) {
              for (const g of item.gallery) keptFilenames.add(g.filename);
            }
          }
          for (const f of copiedFilenames) {
            if (!keptFilenames.has(f)) {
              await deleteImageFileIfPresent(store.imagesDir, f);
            }
          }

          return sendJson(res, 201, {
            created: actuallyAdded.map((item) => attachResolvedPath(item, store, cfg.oneDriveRoot)),
            skipped,
            totalCreated: actuallyAdded.length,
            totalSkipped: skipped.length
          });
        } catch (err) {
          for (const f of copiedFilenames) {
            await deleteImageFileIfPresent(store.imagesDir, f);
          }
          throw err;
        }
      }

      // POST /api/items/bulk-tags
      if (method === 'POST' && pathname === '/api/items/bulk-tags') {
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.ids)
          ? [...new Set(body.ids.filter((id) => typeof id === 'string' && id.trim()))]
          : [];
        if (ids.length === 0) {
          return sendError(res, 400, 'At least one item id is required');
        }

        const addTags = sanitizeTags(body.addTags);
        const removeTags = sanitizeTags(body.removeTags);
        if (addTags.length === 0 && removeTags.length === 0) {
          return sendError(res, 400, 'Provide addTags and/or removeTags');
        }

        const cfg = await store.readConfig();
        const idSet = new Set(ids);
        const removeLower = new Set(removeTags.map((t) => t.toLowerCase()));
        const now = new Date().toISOString();

        const updatedItems = await store.updateLibrary((lib) => {
          const changed = [];
          for (const item of lib.items) {
            if (!idSet.has(item.id)) continue;
            const prevTags = Array.isArray(item.tags) ? item.tags : [];
            let nextTags = prevTags.filter((t) => !removeLower.has(t.toLowerCase()));
            if (addTags.length > 0) {
              nextTags = sanitizeTags([...nextTags, ...addTags]);
            }
            const same =
              prevTags.length === nextTags.length &&
              prevTags.every((t, i) => t === nextTags[i]);
            if (!same) {
              item.tags = nextTags;
              item.updatedAt = now;
              changed.push(item);
            }
          }
          return changed;
        });

        return sendJson(res, 200, {
          updatedCount: updatedItems.length,
          items: updatedItems.map((item) => attachResolvedPath(item, store, cfg.oneDriveRoot))
        });
      }

      // POST /api/tags/rename
      if (method === 'POST' && pathname === '/api/tags/rename') {
        const body = await readJsonBody(req);
        const fromTag = typeof body.from === 'string' ? body.from.trim() : '';
        const toTag = typeof body.to === 'string' ? body.to.trim().replace(/\s+/g, ' ') : '';
        if (!fromTag || !toTag) {
          return sendError(res, 400, 'Both "from" and "to" tag names are required');
        }

        const cfg = await store.readConfig();
        const fromLower = fromTag.toLowerCase();
        const now = new Date().toISOString();

        const updatedCount = await store.updateLibrary((lib) => {
          let count = 0;
          for (const item of lib.items) {
            if (!Array.isArray(item.tags)) continue;
            const hasFrom = item.tags.some((t) => t.toLowerCase() === fromLower);
            if (!hasFrom) continue;
            const replaced = item.tags.map((t) => (t.toLowerCase() === fromLower ? toTag : t));
            item.tags = sanitizeTags(replaced);
            item.updatedAt = now;
            count++;
          }
          return count;
        });

        const lib = await store.readLibrary();
        return sendJson(res, 200, {
          updatedCount,
          items: lib.items.map((item) => attachResolvedPath(item, store, cfg.oneDriveRoot))
        });
      }

      // POST /api/tags/delete
      if (method === 'POST' && pathname === '/api/tags/delete') {
        const body = await readJsonBody(req);
        const tag = typeof body.tag === 'string' ? body.tag.trim() : '';
        if (!tag) {
          return sendError(res, 400, '"tag" is required');
        }

        const cfg = await store.readConfig();
        const targetLower = tag.toLowerCase();
        const now = new Date().toISOString();

        const updatedCount = await store.updateLibrary((lib) => {
          let count = 0;
          for (const item of lib.items) {
            if (!Array.isArray(item.tags)) continue;
            const filtered = item.tags.filter((t) => t.toLowerCase() !== targetLower);
            if (filtered.length !== item.tags.length) {
              item.tags = filtered;
              item.updatedAt = now;
              count++;
            }
          }
          return count;
        });

        const lib = await store.readLibrary();
        return sendJson(res, 200, {
          updatedCount,
          items: lib.items.map((item) => attachResolvedPath(item, store, cfg.oneDriveRoot))
        });
      }

      // Item-scoped routes: /api/items/:id[/action]
      const itemMatch = /^\/api\/items\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
      if (itemMatch) {
        const id = decodeURIComponent(itemMatch[1]);
        const action = itemMatch[2] || null;
        const cfg = await store.readConfig();

        // GET /api/items/:id
        if (method === 'GET' && !action) {
          const lib = await store.readLibrary();
          const item = lib.items.find((it) => it.id === id);
          if (!item) return sendError(res, 404, 'Item not found');
          return sendJson(res, 200, { item: attachResolvedPath(item, store, cfg.oneDriveRoot) });
        }

        // PUT /api/items/:id
        if (method === 'PUT' && !action) {
          const body = await readJsonBody(req);
          let nextStoredPath = null;
          let nextType = null;
          let nextSnapshot = null;

          if (typeof body.path === 'string' && body.path.trim()) {
            const relinked = normalizeFsInputPath(body.path);
            let stat;
            try {
              stat = await fs.stat(relinked);
            } catch {
              return sendError(res, 404, `Path not found: ${relinked}`);
            }
            nextType = stat.isDirectory() ? 'folder' : 'file';
            nextStoredPath = store.toStoredPath(relinked, cfg.oneDriveRoot);
            nextSnapshot = await createSnapshot(relinked, nextType);
          }

          let staleCoverToDelete = null;
          const updated = await store.updateLibrary((lib) => {
            const item = lib.items.find((it) => it.id === id);
            if (!item) return null;

            if (typeof body.name === 'string' && body.name.trim()) {
              item.name = body.name.trim();
            }
            if (Array.isArray(body.tags)) {
              item.tags = sanitizeTags(body.tags);
            }
            if (typeof body.notes === 'string') {
              item.notes = body.notes;
            }
            if (typeof body.coverFilename === 'string' && body.coverFilename.trim()) {
              const targetCover = body.coverFilename.trim();
              if (!isFilenameInGallery(item, targetCover)) {
                const err = new Error('Selected cover image is not in this item gallery');
                err.statusCode = 400;
                throw err;
              }
              if (
                item.image &&
                item.image !== targetCover &&
                !isFilenameInGallery(item, item.image)
              ) {
                staleCoverToDelete = item.image;
              }
              item.image = targetCover;
            }
            if (nextStoredPath) {
              item.pathMode = nextStoredPath.pathMode;
              item.path = nextStoredPath.path;
              item.type = nextType;
              item.snapshot = nextSnapshot;
            }
            item.updatedAt = new Date().toISOString();
            return item;
          });

          if (!updated) return sendError(res, 404, 'Item not found');
          if (staleCoverToDelete) {
            await deleteImageFileIfPresent(store.imagesDir, staleCoverToDelete);
          }
          return sendJson(res, 200, { item: attachResolvedPath(updated, store, cfg.oneDriveRoot) });
        }

        // DELETE /api/items/:id
        if (method === 'DELETE' && !action) {
          const removed = await store.updateLibrary((lib) => {
            const idx = lib.items.findIndex((it) => it.id === id);
            if (idx === -1) return null;
            const [deleted] = lib.items.splice(idx, 1);
            return deleted;
          });
          if (!removed) return sendError(res, 404, 'Item not found');
          const filesToDelete = new Set();
          if (removed.image) filesToDelete.add(removed.image);
          if (Array.isArray(removed.gallery)) {
            for (const g of removed.gallery) {
              if (g && g.filename) filesToDelete.add(g.filename);
            }
          }
          for (const f of filesToDelete) {
            await deleteImageFileIfPresent(store.imagesDir, f);
          }
          return sendJson(res, 200, { deletedId: id });
        }

        // POST /api/items/:id/image
        if (method === 'POST' && action === 'image') {
          const lib = await store.readLibrary();
          const existing = lib.items.find((it) => it.id === id);
          if (!existing) return sendError(res, 404, 'Item not found');

          const contentType = (req.headers['content-type'] || '').toLowerCase();
          let ext;
          let buffer;

          if (contentType.includes('application/json')) {
            const body = await readJsonBody(req);
            const parsed = parseImageDataUrl(body.dataUrl);
            if (!parsed) {
              return sendError(res, 400, 'Valid image dataUrl is required');
            }
            ext = parsed.ext;
            buffer = parsed.buffer;
          } else {
            ext = extFromContentType(contentType);
            if (!ext) {
              return sendError(res, 400, 'Unsupported image content type');
            }
            buffer = await readRequestBuffer(req);
            if (buffer.length === 0) {
              return sendError(res, 400, 'Empty image payload');
            }
          }

          const newFilename = `${id}${ext}`;
          await store.ensureDirs();
          await fs.writeFile(path.join(store.imagesDir, newFilename), buffer);

          if (
            existing.image &&
            existing.image !== newFilename &&
            !isFilenameInGallery(existing, existing.image)
          ) {
            await deleteImageFileIfPresent(store.imagesDir, existing.image);
          }

          const updated = await store.updateLibrary((l) => {
            const item = l.items.find((it) => it.id === id);
            if (!item) return null;
            item.image = newFilename;
            item.updatedAt = new Date().toISOString();
            return item;
          });

          return sendJson(res, 200, { item: attachResolvedPath(updated, store, cfg.oneDriveRoot) });
        }

        // POST /api/items/:id/image-from-path
        if (method === 'POST' && action === 'image-from-path') {
          const body = await readJsonBody(req);
          const relPath = typeof body.relativePath === 'string' ? body.relativePath.trim() : '';
          if (!relPath) {
            return sendError(res, 400, 'relativePath is required');
          }

          const lib = await store.readLibrary();
          const existing = lib.items.find((it) => it.id === id);
          if (!existing) return sendError(res, 404, 'Item not found');

          const itemRoot = store.resolveItemPath(existing, cfg.oneDriveRoot);
          if (existing.type !== 'folder') {
            return sendError(res, 400, 'image-from-path is only supported for folder items');
          }

          const candidate = path.resolve(itemRoot, relPath);
          const rootWithSep = itemRoot.endsWith(path.sep) ? itemRoot : itemRoot + path.sep;
          if (
            !store
              .normalizeForCompare(candidate)
              .startsWith(store.normalizeForCompare(rootWithSep))
          ) {
            return sendError(res, 400, 'Invalid relative image path');
          }

          const ext = path.extname(candidate).toLowerCase();
          if (!IMAGE_EXTENSIONS.has(ext)) {
            return sendError(res, 400, 'Selected file is not a supported image type');
          }

          try {
            await fs.access(candidate);
          } catch {
            return sendError(res, 404, 'Image file not found on disk');
          }

          const newFilename = `${id}${ext}`;
          await store.ensureDirs();
          await fs.copyFile(candidate, path.join(store.imagesDir, newFilename));

          if (
            existing.image &&
            existing.image !== newFilename &&
            !isFilenameInGallery(existing, existing.image)
          ) {
            await deleteImageFileIfPresent(store.imagesDir, existing.image);
          }

          const updated = await store.updateLibrary((l) => {
            const item = l.items.find((it) => it.id === id);
            if (!item) return null;
            item.image = newFilename;
            item.updatedAt = new Date().toISOString();
            return item;
          });

          return sendJson(res, 200, { item: attachResolvedPath(updated, store, cfg.oneDriveRoot) });
        }

        // DELETE /api/items/:id/image
        if (method === 'DELETE' && action === 'image') {
          let prevImageToDelete = null;
          const updated = await store.updateLibrary((lib) => {
            const item = lib.items.find((it) => it.id === id);
            if (!item) return null;
            if (item.image && !isFilenameInGallery(item, item.image)) {
              prevImageToDelete = item.image;
            }
            item.image = null;
            item.updatedAt = new Date().toISOString();
            return item;
          });
          if (!updated) return sendError(res, 404, 'Item not found');
          if (prevImageToDelete) {
            await deleteImageFileIfPresent(store.imagesDir, prevImageToDelete);
          }
          return sendJson(res, 200, { item: attachResolvedPath(updated, store, cfg.oneDriveRoot) });
        }

        // POST /api/items/:id/refresh-snapshot
        if (method === 'POST' && action === 'refresh-snapshot') {
          const lib = await store.readLibrary();
          const existing = lib.items.find((it) => it.id === id);
          if (!existing) return sendError(res, 404, 'Item not found');

          const resolved = store.resolveItemPath(existing, cfg.oneDriveRoot);
          try {
            await fs.access(resolved);
          } catch {
            return sendError(res, 404, `Path does not exist: ${resolved}`);
          }

          const snapshot = await createSnapshot(resolved, existing.type);
          const updated = await store.updateLibrary((l) => {
            const item = l.items.find((it) => it.id === id);
            if (!item) return null;
            item.snapshot = snapshot;
            item.updatedAt = new Date().toISOString();
            return item;
          });

          return sendJson(res, 200, { item: attachResolvedPath(updated, store, cfg.oneDriveRoot) });
        }

        // POST /api/items/:id/open
        if (method === 'POST' && action === 'open') {
          const lib = await store.readLibrary();
          const existing = lib.items.find((it) => it.id === id);
          if (!existing) return sendError(res, 404, 'Item not found');

          const resolved = store.resolveItemPath(existing, cfg.oneDriveRoot);
          try {
            await openInExplorer(resolved, existing.type);
          } catch (err) {
            if (err.code === 'ENOENT') {
              return sendError(res, 404, `Target does not exist on disk: ${resolved}`);
            }
            throw err;
          }
          return sendJson(res, 200, { opened: resolved });
        }
      }

      return sendError(res, 404, 'API endpoint not found');
    } catch (err) {
      const status = err.statusCode || (err.code === 'ENOENT' ? 404 : 500);
      return sendError(res, status, err.message || 'Internal server error');
    }
  };
}
