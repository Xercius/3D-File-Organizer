import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { normalizeForCompare } from './store.js';

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

const MAX_SNAPSHOT_DEPTH = 10;
const MAX_SNAPSHOT_ENTRIES = 5000;

/**
 * Normalize drive-only Windows paths like "C:" -> "C:\".
 */
export function normalizeFsInputPath(inputPath) {
  const trimmed = (inputPath || '').trim();
  if (!trimmed) return '';
  if (/^[A-Za-z]:$/.test(trimmed)) {
    return `${trimmed}\\`;
  }
  return path.resolve(trimmed);
}

/**
 * List available Windows drive roots (without reading file contents).
 */
export async function listDrives() {
  if (process.platform !== 'win32') {
    return [
      {
        name: '/',
        fullPath: '/',
        type: 'folder',
        size: null,
        mtime: null,
        ext: '',
        inLibrary: false
      }
    ];
  }

  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const checks = await Promise.all(
    letters.map(async (letter) => {
      const root = `${letter}:\\`;
      try {
        await fs.access(root);
        return {
          name: `${letter}:`,
          fullPath: root,
          type: 'folder',
          size: null,
          mtime: null,
          ext: '',
          inLibrary: false
        };
      } catch {
        return null;
      }
    })
  );
  return checks.filter(Boolean);
}

/**
 * Browse a directory using metadata only (safe for OneDrive Files On-Demand).
 */
export async function browseDirectory(dirPath, existingResolvedPathsSet = new Set()) {
  const cleanInput = normalizeFsInputPath(dirPath);
  if (!cleanInput) {
    return {
      currentPath: '',
      parentPath: null,
      isDriveList: true,
      entries: await listDrives()
    };
  }

  const stat = await fs.stat(cleanInput);
  if (!stat.isDirectory()) {
    const err = new Error('Path is not a directory');
    err.statusCode = 400;
    throw err;
  }

  const dirents = await fs.readdir(cleanInput, { withFileTypes: true });
  const entries = [];

  for (const dirent of dirents) {
    const fullPath = path.join(cleanInput, dirent.name);
    let isDir = dirent.isDirectory();
    let entryStat = null;

    try {
      entryStat = await fs.stat(fullPath);
      isDir = entryStat.isDirectory();
    } catch {
      // Skip system/unreadable junctions if stat fails and dirent wasn't clearly regular
      if (!dirent.isDirectory() && !dirent.isFile()) {
        continue;
      }
    }

    const type = isDir ? 'folder' : 'file';
    const ext = type === 'file' ? path.extname(dirent.name).toLowerCase() : '';
    const inLibrary = existingResolvedPathsSet.has(normalizeForCompare(fullPath));

    entries.push({
      name: dirent.name,
      fullPath,
      type,
      size: type === 'file' && entryStat ? entryStat.size : null,
      mtime: entryStat ? entryStat.mtime.toISOString() : null,
      ext,
      inLibrary
    });
  }

  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  });

  const parentDir = path.dirname(cleanInput);
  const parentPath =
    normalizeForCompare(parentDir) === normalizeForCompare(cleanInput) ? '' : parentDir;

  return {
    currentPath: cleanInput,
    parentPath,
    isDriveList: false,
    entries
  };
}

/**
 * Build a metadata-only snapshot of a folder or single file.
 * Never opens or reads file contents (keeps OneDrive cloud-only files dehydrated).
 */
export async function createSnapshot(targetPath, explicitType = null) {
  const resolved = normalizeFsInputPath(targetPath);
  const stat = await fs.stat(resolved);
  const type = explicitType || (stat.isDirectory() ? 'folder' : 'file');

  if (type === 'file') {
    if (stat.isDirectory()) {
      const err = new Error('Expected a file but found a folder');
      err.statusCode = 400;
      throw err;
    }
    const ext = path.extname(resolved).toLowerCase();
    return {
      updatedAt: new Date().toISOString(),
      fileCount: 1,
      totalSize: stat.size,
      imageCandidates: IMAGE_EXTENSIONS.has(ext) ? [path.basename(resolved)] : [],
      fileName: path.basename(resolved),
      ext,
      mtime: stat.mtime.toISOString()
    };
  }

  if (!stat.isDirectory()) {
    const err = new Error('Expected a folder but found a file');
    err.statusCode = 400;
    throw err;
  }

  let fileCount = 0;
  let totalSize = 0;
  let entryBudget = MAX_SNAPSHOT_ENTRIES;
  let truncated = false;
  const imageCandidates = [];

  async function walk(currentDir, relativeDir, depth) {
    if (depth > MAX_SNAPSHOT_DEPTH || entryBudget <= 0) {
      truncated = true;
      return [];
    }

    let dirents;
    try {
      dirents = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const dirs = [];
    const files = [];

    for (const dirent of dirents) {
      if (entryBudget <= 0) {
        truncated = true;
        break;
      }
      entryBudget--;

      const fullPath = path.join(currentDir, dirent.name);
      const relPosix = relativeDir ? `${relativeDir}/${dirent.name}` : dirent.name;

      let entryStat = null;
      let isDir = dirent.isDirectory();
      try {
        entryStat = await fs.stat(fullPath);
        isDir = entryStat.isDirectory();
      } catch {
        if (!dirent.isDirectory() && !dirent.isFile()) continue;
      }

      if (isDir) {
        const children = await walk(fullPath, relPosix, depth + 1);
        dirs.push({
          name: dirent.name,
          type: 'dir',
          children
        });
      } else {
        const size = entryStat ? entryStat.size : 0;
        const ext = path.extname(dirent.name).toLowerCase();
        fileCount++;
        totalSize += size;
        if (IMAGE_EXTENSIONS.has(ext)) {
          imageCandidates.push(relPosix);
        }
        files.push({
          name: dirent.name,
          type: 'file',
          size,
          ext
        });
      }
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
    return [...dirs, ...files];
  }

  const tree = await walk(resolved, '', 0);
  imageCandidates.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));

  return {
    updatedAt: new Date().toISOString(),
    fileCount,
    totalSize,
    imageCandidates,
    truncated,
    tree
  };
}

/**
 * Inspect a folder or file before adding it to the library.
 */
export async function inspectTarget(targetPath, existingResolvedPathsSet = new Set()) {
  const resolved = normalizeFsInputPath(targetPath);
  if (!resolved) {
    const err = new Error('Path is required');
    err.statusCode = 400;
    throw err;
  }

  const stat = await fs.stat(resolved);
  const type = stat.isDirectory() ? 'folder' : 'file';
  const baseName = path.basename(resolved);
  const suggestedName =
    type === 'folder'
      ? baseName
      : baseName.slice(0, baseName.length - path.extname(baseName).length) || baseName;

  const snapshot = await createSnapshot(resolved, type);
  const inLibrary = existingResolvedPathsSet.has(normalizeForCompare(resolved));

  return {
    fullPath: resolved,
    type,
    suggestedName,
    inLibrary,
    snapshot
  };
}

/**
 * Format an image suffix like "iso_se" or "top" into a readable gallery label.
 */
function formatAngleLabel(suffix) {
  if (!suffix) return 'Preview';
  const upperTokens = new Set(['iso', 'ne', 'nw', 'se', 'sw', 'n', 's', 'e', 'w', '3d', '2d', 'stl']);
  return suffix
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (upperTokens.has(lower)) return lower.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Scan a flat folder for .stl files and match them to sibling images
 * (e.g. DNG_001_Wall_Straight_A.stl -> DNG_001_Wall_Straight_A_iso_se.png).
 * Always excludes *_dungeondraft.* images and prefers *_iso_se.* as the cover.
 * Uses metadata only (safe for OneDrive Files On-Demand).
 */
export async function scanBulkStlDirectory(dirPath, existingResolvedPathsSet = new Set()) {
  const cleanInput = normalizeFsInputPath(dirPath);
  if (!cleanInput) {
    const err = new Error('Folder path is required');
    err.statusCode = 400;
    throw err;
  }

  const stat = await fs.stat(cleanInput);
  if (!stat.isDirectory()) {
    const err = new Error('Path is not a directory');
    err.statusCode = 400;
    throw err;
  }

  const dirents = await fs.readdir(cleanInput, { withFileTypes: true });
  const stlEntries = [];
  const imageEntries = [];

  for (const dirent of dirents) {
    const fullPath = path.join(cleanInput, dirent.name);
    let entryStat = null;
    let isDir = dirent.isDirectory();
    try {
      entryStat = await fs.stat(fullPath);
      isDir = entryStat.isDirectory();
    } catch {
      if (!dirent.isFile()) continue;
    }
    if (isDir) continue;

    const ext = path.extname(dirent.name).toLowerCase();
    const stem = dirent.name.slice(0, dirent.name.length - ext.length);

    if (ext === '.stl') {
      const displayName = stem.replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || stem;
      stlEntries.push({
        fileName: dirent.name,
        fullPath,
        stem,
        stemLower: stem.toLowerCase(),
        displayName,
        size: entryStat ? entryStat.size : 0,
        inLibrary: existingResolvedPathsSet.has(normalizeForCompare(fullPath)),
        matchedImages: []
      });
    } else if (IMAGE_EXTENSIONS.has(ext)) {
      const stemLower = stem.toLowerCase();
      if (stemLower.endsWith('_dungeondraft')) continue;
      imageEntries.push({
        fileName: dirent.name,
        fullPath,
        ext,
        stem,
        stemLower
      });
    }
  }

  // Match each image to the STL with the longest matching stem to prevent prefix collisions
  const stlsByLongestStem = [...stlEntries].sort((a, b) => b.stemLower.length - a.stemLower.length);

  for (const img of imageEntries) {
    const owner = stlsByLongestStem.find(
      (stl) => img.stemLower === stl.stemLower || img.stemLower.startsWith(`${stl.stemLower}_`)
    );
    if (!owner) continue;

    const suffix =
      img.stem.length > owner.stem.length ? img.stem.slice(owner.stem.length + 1) : '';
    const suffixLower = suffix.toLowerCase();
    owner.matchedImages.push({
      fileName: img.fileName,
      fullPath: img.fullPath,
      ext: img.ext,
      suffix,
      label: formatAngleLabel(suffix),
      isCover: false,
      _isIsoSe: suffixLower === 'iso_se' || suffixLower.endsWith('_iso_se')
    });
  }

  stlEntries.sort((a, b) =>
    a.fileName.localeCompare(b.fileName, undefined, { sensitivity: 'base', numeric: true })
  );

  const items = stlEntries.map((stl) => {
    stl.matchedImages.sort((a, b) =>
      a.fileName.localeCompare(b.fileName, undefined, { sensitivity: 'base', numeric: true })
    );

    let coverIdx = stl.matchedImages.findIndex((img) => img._isIsoSe);
    if (coverIdx === -1 && stl.matchedImages.length > 0) {
      coverIdx = 0;
    }

    const ordered = [];
    if (coverIdx !== -1) {
      const cover = stl.matchedImages[coverIdx];
      ordered.push({
        fileName: cover.fileName,
        fullPath: cover.fullPath,
        ext: cover.ext,
        suffix: cover.suffix,
        label: cover.label,
        isCover: true
      });
      stl.matchedImages.forEach((img, idx) => {
        if (idx === coverIdx) return;
        ordered.push({
          fileName: img.fileName,
          fullPath: img.fullPath,
          ext: img.ext,
          suffix: img.suffix,
          label: img.label,
          isCover: false
        });
      });
    }

    const coverImg = ordered[0] || null;
    return {
      fileName: stl.fileName,
      fullPath: stl.fullPath,
      displayName: stl.displayName,
      size: stl.size,
      inLibrary: stl.inLibrary,
      coverImage: coverImg ? coverImg.fileName : null,
      coverLabel: coverImg ? coverImg.label : null,
      matchedImages: ordered
    };
  });

  return {
    folderPath: cleanInput,
    items
  };
}

/**
 * Open a folder or highlight a file in Windows Explorer.
 */
export async function openInExplorer(resolvedPath, type) {
  await fs.access(resolvedPath);

  if (process.platform === 'win32') {
    const args = type === 'folder' ? [resolvedPath] : ['/select,', resolvedPath];
    const child = spawn('explorer.exe', args, {
      detached: true,
      stdio: 'ignore'
    });
    child.unref();
    return;
  }

  const targetDir = type === 'folder' ? resolvedPath : path.dirname(resolvedPath);
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(cmd, [targetDir], { detached: true, stdio: 'ignore' });
  child.unref();
}
