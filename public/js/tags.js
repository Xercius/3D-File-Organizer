/**
 * Pure tag normalization, near-duplicate detection, and faceted search utilities.
 * Has zero DOM dependencies so it can be shared cleanly between browser and Node tests.
 */

export function normalizeTag(tag) {
  if (typeof tag !== 'string') return '';
  return tag.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function stemSimple(norm) {
  if (!norm) return '';
  if (norm.length > 4 && norm.endsWith('ies')) {
    return norm.slice(0, -3) + 'y';
  }
  if (
    norm.length > 4 &&
    (norm.endsWith('ches') ||
      norm.endsWith('shes') ||
      norm.endsWith('xes') ||
      norm.endsWith('zes') ||
      norm.endsWith('sses'))
  ) {
    return norm.slice(0, -2);
  }
  if (norm.length > 3 && norm.endsWith('s') && !norm.endsWith('ss')) {
    return norm.slice(0, -1);
  }
  return norm;
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

/**
 * Find exact (case-insensitive) or near-duplicate matches for an input tag.
 */
export function findSimilarTags(input, existingTags) {
  const trimmed = (input || '').trim().replace(/\s+/g, ' ');
  if (!trimmed) {
    return { exactMatch: null, similarMatches: [] };
  }

  const lowerInput = trimmed.toLowerCase();
  const normInput = normalizeTag(trimmed);
  const stemInput = stemSimple(normInput);

  let exactMatch = null;
  const similarMatches = [];

  for (const tag of existingTags || []) {
    if (typeof tag !== 'string' || !tag.trim()) continue;
    if (tag.toLowerCase() === lowerInput) {
      exactMatch = tag;
      continue;
    }

    const normTag = normalizeTag(tag);
    const stemTag = stemSimple(normTag);

    const sameNormalized = Boolean(normInput && normInput === normTag);
    const sameStem = Boolean(stemInput && stemInput === stemTag);
    const closeTypo =
      normInput.length >= 4 &&
      normTag.length >= 4 &&
      Math.abs(normInput.length - normTag.length) <= 1 &&
      levenshtein(normInput, normTag) <= 1;

    if (sameNormalized || sameStem || closeTypo) {
      similarMatches.push(tag);
    }
  }

  return { exactMatch, similarMatches };
}

function collectSnapshotNames(snapshot, out) {
  if (!snapshot) return;
  if (snapshot.fileName) {
    out.push(snapshot.fileName.toLowerCase());
  }
  if (Array.isArray(snapshot.tree)) {
    const stack = [...snapshot.tree];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      if (node.name) out.push(node.name.toLowerCase());
      if (Array.isArray(node.children)) {
        for (const child of node.children) stack.push(child);
      }
    }
  }
}

/**
 * Filter items by search query (name, tags, notes, snapshotted filenames),
 * included tags (AND), and excluded tags (NOT).
 */
export function filterItems(items, { query = '', includeTags = [], excludeTags = [] } = {}) {
  const incLower = includeTags.map((t) => t.toLowerCase());
  const excLower = excludeTags.map((t) => t.toLowerCase());
  const tokens = (query || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return (items || []).filter((item) => {
    const itemTagsLower = (item.tags || []).map((t) => t.toLowerCase());

    for (const reqTag of incLower) {
      if (!itemTagsLower.includes(reqTag)) return false;
    }
    for (const banTag of excLower) {
      if (itemTagsLower.includes(banTag)) return false;
    }

    if (tokens.length > 0) {
      const haystacks = [
        (item.name || '').toLowerCase(),
        (item.notes || '').toLowerCase(),
        ...itemTagsLower
      ];
      collectSnapshotNames(item.snapshot, haystacks);

      for (const token of tokens) {
        let matched = false;
        for (const text of haystacks) {
          if (text.includes(token)) {
            matched = true;
            break;
          }
        }
        if (!matched) return false;
      }
    }

    return true;
  });
}

/**
 * Compute tag counts across a set of items (used for dynamic faceted filtering).
 * When `hideUniversal` is true, omit tags present on 100% of `items` so only
 * tags that can narrow down the current selection further are shown.
 */
export function computeFacetCounts(items, { hideUniversal = false } = {}) {
  const itemList = items || [];
  const map = new Map();
  for (const item of itemList) {
    const seenOnItem = new Set();
    for (const rawTag of item.tags || []) {
      const tag = (rawTag || '').trim();
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seenOnItem.has(key)) continue;
      seenOnItem.add(key);

      const entry = map.get(key);
      if (entry) {
        entry.count += 1;
      } else {
        map.set(key, { tag, count: 1 });
      }
    }
  }

  let results = Array.from(map.values());
  if (hideUniversal && itemList.length > 0) {
    results = results.filter((entry) => entry.count < itemList.length);
  }

  return results.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' });
  });
}

export function getAllTagCounts(items) {
  return computeFacetCounts(items);
}

/**
 * Resolve raw tag input against existing tag entries (`string[]` or `{ tag, count }[]`),
 * preserving canonical existing casing when matched case-insensitively.
 */
export function resolveCanonicalTag(rawTag, existingTagEntries = []) {
  const clean = (rawTag || '').trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  const lower = clean.toLowerCase();
  for (const entry of existingTagEntries || []) {
    const name = typeof entry === 'string' ? entry : entry?.tag;
    if (typeof name === 'string' && name.toLowerCase() === lower) {
      return name;
    }
  }
  return clean;
}
