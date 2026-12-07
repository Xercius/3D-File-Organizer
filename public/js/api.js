async function request(url, options = {}) {
  const res = await fetch(url, options);
  let data = null;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await res.json();
  }
  if (!res.ok) {
    const msg = (data && data.error) || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  getConfig() {
    return request('/api/config');
  },
  updateConfig(oneDriveRoot) {
    return request('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oneDriveRoot })
    });
  },
  browseFs(dirPath) {
    const qs = dirPath === undefined || dirPath === null ? '' : `?path=${encodeURIComponent(dirPath)}`;
    return request(`/api/fs/browse${qs}`);
  },
  inspectFs(targetPath) {
    return request(`/api/fs/inspect?path=${encodeURIComponent(targetPath)}`);
  },
  scanBulkStl(dirPath) {
    return request(`/api/fs/scan-bulk-stl?path=${encodeURIComponent(dirPath)}`);
  },
  getItems() {
    return request('/api/items');
  },
  getItem(id) {
    return request(`/api/items/${encodeURIComponent(id)}`);
  },
  createItem(payload) {
    return request('/api/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  },
  bulkImportStls(payload) {
    return request('/api/items/bulk-stl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  },
  bulkUpdateTags(payload) {
    return request('/api/items/bulk-tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  },
  updateItem(id, payload) {
    return request(`/api/items/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  },
  deleteItem(id) {
    return request(`/api/items/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
  },
  uploadImageDataUrl(id, dataUrl) {
    return request(`/api/items/${encodeURIComponent(id)}/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl })
    });
  },
  importImageFromPath(id, relativePath) {
    return request(`/api/items/${encodeURIComponent(id)}/image-from-path`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relativePath })
    });
  },
  deleteImage(id) {
    return request(`/api/items/${encodeURIComponent(id)}/image`, {
      method: 'DELETE'
    });
  },
  refreshSnapshot(id) {
    return request(`/api/items/${encodeURIComponent(id)}/refresh-snapshot`, {
      method: 'POST'
    });
  },
  openInExplorer(id) {
    return request(`/api/items/${encodeURIComponent(id)}/open`, {
      method: 'POST'
    });
  },
  renameTag(from, to) {
    return request('/api/tags/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to })
    });
  },
  deleteTag(tag) {
    return request('/api/tags/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag })
    });
  }
};
