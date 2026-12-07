import { api } from './api.js';
import { createTagInput } from './tag-input.js';
import {
  escapeHtml,
  extractImageFileFromDataTransfer,
  fileToDataUrl,
  formatBytes,
  formatDate,
  getGalleryImageUrl,
  getItemImageUrl,
  showToast
} from './utils.js';

function renderTreeNodes(nodes, depth = 0) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return `<div class="muted small">Empty folder</div>`;
  }
  return `<ul class="tree-list">${nodes
    .map((node) => {
      if (node.type === 'dir') {
        const openAttr = depth < 1 ? 'open' : '';
        return `
          <li class="tree-dir">
            <details ${openAttr}>
              <summary><span class="tree-icon">📁</span> ${escapeHtml(node.name)}</summary>
              ${renderTreeNodes(node.children || [], depth + 1)}
            </details>
          </li>
        `;
      }
      return `
        <li class="tree-file">
          <span class="tree-icon">📄</span>
          <span class="tree-file-name">${escapeHtml(node.name)}</span>
          <span class="tree-file-size">${formatBytes(node.size)}</span>
        </li>
      `;
    })
    .join('')}</ul>`;
}

export function renderDetailView({
  container,
  item,
  getExistingTags,
  onItemUpdated,
  onItemDeleted,
  onBack,
  onTagClick
}) {
  if (!item) {
    container.innerHTML = `
      <div class="detail-empty">
        <p>Item not found.</p>
        <button type="button" class="btn btn-primary" id="detail-notfound-back">← Back to Library</button>
      </div>
    `;
    container.querySelector('#detail-notfound-back').addEventListener('click', onBack);
    return () => {};
  }

  const isPrinted = (item.tags || []).some((t) => t.toLowerCase() === 'printed');
  const gallery = Array.isArray(item.gallery) ? item.gallery : [];
  const hasGallery = gallery.length > 0;
  let activeGalleryFilename = hasGallery ? item.image || gallery[0].filename : null;
  const imageUrl = hasGallery
    ? getGalleryImageUrl(activeGalleryFilename, item.updatedAt)
    : getItemImageUrl(item);
  const snap = item.snapshot || {};
  const candidates = snap.imageCandidates || [];

  container.innerHTML = `
    <div class="detail-page">
      <div class="detail-topbar">
        <button type="button" class="btn btn-secondary" id="detail-back-btn">← Back to Library</button>
        <div class="detail-topbar-actions">
          <button type="button" class="btn ${isPrinted ? 'btn-printed-active' : 'btn-secondary'}" id="detail-printed-btn">
            ${isPrinted ? '✓ Printed' : 'Mark Printed'}
          </button>
          <button type="button" class="btn btn-primary" id="detail-explorer-btn">📂 Open in Explorer</button>
          <button type="button" class="btn btn-danger" id="detail-delete-btn">Delete</button>
        </div>
      </div>

      <div class="detail-grid">
        <div class="detail-media-col">
          <div class="detail-image-frame${hasGallery ? ' detail-image-frame-zoomable' : ''}" id="detail-image-dropzone">
            ${
              imageUrl
                ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(item.name)}" class="detail-image" />`
                : `<div class="detail-image-placeholder">
                    <div class="placeholder-icon">${item.type === 'folder' ? '📁' : '🧊'}</div>
                    <div>No preview image</div>
                    <div class="muted small">Drop an image or press Ctrl+V to paste</div>
                  </div>`
            }
          </div>

          ${hasGallery ? `<div class="detail-gallery-bar" id="detail-gallery-bar"></div>` : ''}

          <div class="detail-image-actions">
            <label class="btn btn-sm btn-secondary upload-label">
              Upload Image
              <input type="file" accept="image/*" id="detail-image-file-input" hidden />
            </label>
            ${
              item.image
                ? `<button type="button" class="btn btn-sm btn-secondary" id="detail-remove-image-btn">Remove Image</button>`
                : ''
            }
            <span class="muted small">or press <kbd>Ctrl+V</kbd> anywhere to paste</span>
          </div>

          ${
            hasGallery
              ? `<div class="detail-gallery" id="detail-gallery">
                  <div class="detail-gallery-header">
                    <span class="small muted">Angles (${gallery.length})</span>
                    <span class="small muted">Click to preview • Click image to zoom</span>
                  </div>
                  <div class="detail-gallery-grid" id="detail-gallery-grid"></div>
                </div>`
              : candidates.length > 0
                ? `<div class="detail-candidates">
                    <div class="small muted">Pick an image from inside this folder:</div>
                    <div class="candidate-chips">
                      ${candidates
                        .map(
                          (rel) =>
                            `<button type="button" class="candidate-chip" data-rel="${escapeHtml(rel)}">🖼️ ${escapeHtml(
                              rel
                            )}</button>`
                        )
                        .join('')}
                    </div>
                  </div>`
                : ''
          }
        </div>

        <div class="detail-info-col">
          <div class="detail-title-row">
            <span class="badge">${item.type === 'folder' ? '📁 Folder' : '🧊 File'}</span>
            <input type="text" class="detail-title-input" id="detail-name-input" value="${escapeHtml(
              item.name
            )}" aria-label="Item name" />
          </div>

          <div class="detail-path-box">
            <div class="detail-path-row">
              <span class="muted small">${
                item.pathMode === 'relative' ? 'OneDrive Path:' : 'Local Path:'
              }</span>
              <code class="path-code" id="detail-path-text">${escapeHtml(
                item.resolvedPath || item.path
              )}</code>
              <button type="button" class="btn btn-xs btn-secondary" id="detail-relink-toggle">Relink</button>
            </div>
            <form class="relink-form hidden" id="detail-relink-form">
              <input type="text" class="input input-sm" id="detail-relink-input" value="${escapeHtml(
                item.resolvedPath || item.path
              )}" placeholder="Enter new folder or file path..." />
              <button type="submit" class="btn btn-sm btn-primary">Save Path</button>
              <button type="button" class="btn btn-sm btn-secondary" id="detail-relink-cancel">Cancel</button>
            </form>
          </div>

          <div class="detail-section">
            <div class="detail-section-header">
              <h3>Tags</h3>
              <span class="muted small">Click any tag pill below to filter library</span>
            </div>
            <div id="detail-tags-editor"></div>
            <div class="detail-quick-tags" id="detail-quick-tags"></div>
          </div>

          <div class="detail-section">
            <div class="detail-section-header">
              <h3>Notes</h3>
              <span class="muted small" id="detail-notes-status"></span>
            </div>
            <textarea class="input textarea" id="detail-notes-input" rows="4" placeholder="Add print settings, scale, resin info, or source URLs...">${escapeHtml(
              item.notes || ''
            )}</textarea>
            <div class="detail-notes-actions">
              <button type="button" class="btn btn-sm btn-secondary" id="detail-notes-save-btn">Save Notes</button>
            </div>
          </div>

          <div class="detail-section">
            <div class="detail-section-header">
              <div>
                <h3>${item.type === 'folder' ? 'Folder Contents Snapshot' : 'File Snapshot'}</h3>
                <div class="muted small">
                  ${snap.fileCount ?? 0} ${(snap.fileCount ?? 0) === 1 ? 'file' : 'files'} • ${formatBytes(
    snap.totalSize ?? 0
  )}
                  ${snap.updatedAt ? ` • Snapshot from ${escapeHtml(formatDate(snap.updatedAt))}` : ''}
                </div>
              </div>
              <div class="snapshot-actions">
                ${
                  item.type === 'folder'
                    ? `<button type="button" class="btn btn-sm btn-secondary" id="detail-expand-all-btn">Expand All</button>`
                    : ''
                }
                <button type="button" class="btn btn-sm btn-secondary" id="detail-refresh-snap-btn">↻ Refresh Snapshot</button>
              </div>
            </div>

            <div class="snapshot-tree-box" id="detail-snapshot-tree">
              ${
                item.type === 'folder'
                  ? `${snap.truncated ? '<div class="banner banner-info small">Snapshot truncated at safety limit.</div>' : ''}${renderTreeNodes(
                      snap.tree || []
                    )}`
                  : `<div class="tree-file">
                      <span class="tree-icon">🧊</span>
                      <span class="tree-file-name">${escapeHtml(snap.fileName || item.name)}</span>
                      <span class="tree-file-size">${formatBytes(snap.totalSize ?? 0)}</span>
                    </div>`
              }
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  function renderQuickTags(tags) {
    const wrap = container.querySelector('#detail-quick-tags');
    wrap.innerHTML = '';
    (tags || []).forEach((t) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tag-chip${t.toLowerCase() === 'printed' ? ' tag-printed' : ''}`;
      btn.textContent = t;
      btn.title = `Filter library by "${t}"`;
      btn.addEventListener('click', () => onTagClick(t));
      wrap.appendChild(btn);
    });
  }

  renderQuickTags(item.tags);

  const tagWidget = createTagInput({
    container: container.querySelector('#detail-tags-editor'),
    getExistingTags,
    initialTags: item.tags || [],
    onChange: async (nextTags) => {
      try {
        const res = await api.updateItem(item.id, { tags: nextTags });
        item = res.item;
        renderQuickTags(item.tags);
        updatePrintedButton();
        onItemUpdated(item);
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  function updatePrintedButton() {
    const btn = container.querySelector('#detail-printed-btn');
    const printedNow = (item.tags || []).some((t) => t.toLowerCase() === 'printed');
    btn.className = `btn ${printedNow ? 'btn-printed-active' : 'btn-secondary'}`;
    btn.textContent = printedNow ? '✓ Printed' : 'Mark Printed';
  }

  container.querySelector('#detail-back-btn').addEventListener('click', onBack);

  container.querySelector('#detail-printed-btn').addEventListener('click', async () => {
    const hasPrinted = (item.tags || []).some((t) => t.toLowerCase() === 'printed');
    const nextTags = hasPrinted
      ? item.tags.filter((t) => t.toLowerCase() !== 'printed')
      : [...(item.tags || []), 'Printed'];
    try {
      const res = await api.updateItem(item.id, { tags: nextTags });
      item = res.item;
      tagWidget.setTags(item.tags);
      renderQuickTags(item.tags);
      updatePrintedButton();
      onItemUpdated(item);
      showToast(hasPrinted ? 'Removed Printed tag' : 'Marked as Printed', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  container.querySelector('#detail-explorer-btn').addEventListener('click', async () => {
    try {
      await api.openInExplorer(item.id);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Delete confirmation modal
  container.querySelector('#detail-delete-btn').addEventListener('click', () => {
    const host = document.getElementById('modal-host');
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal modal-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h2>Remove from Library?</h2>
          <button type="button" class="btn-icon modal-close">✕</button>
        </div>
        <div class="modal-body">
          <p>Remove <strong>${escapeHtml(item.name)}</strong> from this organizer?</p>
          <p class="muted small">Your OneDrive files will NOT be touched. Only the local catalog entry and local cover image are deleted.</p>
          <div class="modal-footer-actions">
            <button type="button" class="btn btn-secondary" id="confirm-del-cancel">Cancel</button>
            <button type="button" class="btn btn-danger" id="confirm-del-ok">Remove</button>
          </div>
        </div>
      </div>
    `;
    host.innerHTML = '';
    host.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.querySelector('.modal-close').addEventListener('click', close);
    overlay.querySelector('#confirm-del-cancel').addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector('#confirm-del-ok').addEventListener('click', async () => {
      try {
        await api.deleteItem(item.id);
        close();
        showToast(`Removed "${item.name}"`, 'success');
        onItemDeleted(item.id);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  // Name inline save
  const nameInput = container.querySelector('#detail-name-input');
  async function saveName() {
    const nextName = nameInput.value.trim();
    if (!nextName) {
      nameInput.value = item.name;
      return;
    }
    if (nextName === item.name) return;
    try {
      const res = await api.updateItem(item.id, { name: nextName });
      item = res.item;
      onItemUpdated(item);
      showToast('Name updated', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }
  nameInput.addEventListener('blur', saveName);
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      nameInput.blur();
    }
  });

  // Notes save
  const notesInput = container.querySelector('#detail-notes-input');
  const notesStatus = container.querySelector('#detail-notes-status');
  async function saveNotes() {
    if (notesInput.value === (item.notes || '')) return;
    notesStatus.textContent = 'Saving...';
    try {
      const res = await api.updateItem(item.id, { notes: notesInput.value });
      item = res.item;
      onItemUpdated(item);
      notesStatus.textContent = 'Saved';
    } catch (err) {
      notesStatus.textContent = 'Save failed';
      showToast(err.message, 'error');
    }
  }
  notesInput.addEventListener('blur', saveNotes);
  container.querySelector('#detail-notes-save-btn').addEventListener('click', saveNotes);

  // Relink path
  const relinkToggle = container.querySelector('#detail-relink-toggle');
  const relinkForm = container.querySelector('#detail-relink-form');
  relinkToggle.addEventListener('click', () => {
    relinkForm.classList.toggle('hidden');
  });
  container.querySelector('#detail-relink-cancel').addEventListener('click', () => {
    relinkForm.classList.add('hidden');
  });
  relinkForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newPath = container.querySelector('#detail-relink-input').value.trim();
    if (!newPath) return;
    try {
      const res = await api.updateItem(item.id, { path: newPath });
      item = res.item;
      onItemUpdated(item);
      showToast('Path relinked and snapshot refreshed', 'success');
      renderDetailView({
        container,
        item,
        getExistingTags,
        onItemUpdated,
        onItemDeleted,
        onBack,
        onTagClick
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Image upload / drop / paste / pick / gallery
  async function handleImageFile(file) {
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await api.uploadImageDataUrl(item.id, dataUrl);
      item = res.item;
      if (hasGallery) {
        activeGalleryFilename = item.image;
      }
      onItemUpdated(item);
      showToast('Preview image updated', 'success');
      refreshImageUI();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function setGalleryCover(filename) {
    try {
      const res = await api.updateItem(item.id, { coverFilename: filename });
      item = res.item;
      activeGalleryFilename = filename;
      onItemUpdated(item);
      showToast('Cover image updated', 'success');
      refreshImageUI();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openLightbox(startFilename) {
    if (!hasGallery) return;
    const host = document.getElementById('modal-host');
    let currentIdx = gallery.findIndex((g) => g.filename === startFilename);
    if (currentIdx === -1) currentIdx = 0;

    const overlay = document.createElement('div');
    overlay.className = 'lightbox-overlay';
    overlay.innerHTML = `
      <div class="lightbox-dialog" role="dialog" aria-modal="true" aria-label="Image viewer">
        <div class="lightbox-header">
          <div class="lightbox-title-group">
            <strong id="lightbox-label"></strong>
            <span class="muted small" id="lightbox-counter"></span>
          </div>
          <div class="lightbox-header-actions">
            <button type="button" class="btn btn-sm btn-secondary" id="lightbox-set-cover-btn">★ Set as Cover</button>
            <span class="badge badge-success hidden" id="lightbox-cover-badge">★ Cover</span>
            <button type="button" class="btn-icon" id="lightbox-close-btn" aria-label="Close">✕</button>
          </div>
        </div>
        <div class="lightbox-stage">
          ${
            gallery.length > 1
              ? `<button type="button" class="lightbox-nav lightbox-prev" id="lightbox-prev-btn" aria-label="Previous image">‹</button>`
              : ''
          }
          <img id="lightbox-img" class="lightbox-img" src="" alt="" />
          ${
            gallery.length > 1
              ? `<button type="button" class="lightbox-nav lightbox-next" id="lightbox-next-btn" aria-label="Next image">›</button>`
              : ''
          }
        </div>
      </div>
    `;

    host.innerHTML = '';
    host.appendChild(overlay);

    const imgEl = overlay.querySelector('#lightbox-img');
    const labelEl = overlay.querySelector('#lightbox-label');
    const counterEl = overlay.querySelector('#lightbox-counter');
    const setCoverBtn = overlay.querySelector('#lightbox-set-cover-btn');
    const coverBadge = overlay.querySelector('#lightbox-cover-badge');

    function renderSlide() {
      const entry = gallery[currentIdx];
      imgEl.src = getGalleryImageUrl(entry.filename, item.updatedAt);
      imgEl.alt = `${item.name} — ${entry.label}`;
      labelEl.textContent = `${item.name} • ${entry.label}`;
      counterEl.textContent = `${currentIdx + 1} / ${gallery.length}`;
      const isCover = item.image === entry.filename;
      setCoverBtn.classList.toggle('hidden', isCover);
      coverBadge.classList.toggle('hidden', !isCover);
      activeGalleryFilename = entry.filename;
      refreshImageUI();
    }

    function step(delta) {
      currentIdx = (currentIdx + delta + gallery.length) % gallery.length;
      renderSlide();
    }

    function close() {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
    }

    function onKey(e) {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowLeft' && gallery.length > 1) step(-1);
      else if (e.key === 'ArrowRight' && gallery.length > 1) step(1);
    }

    document.addEventListener('keydown', onKey);
    overlay.querySelector('#lightbox-close-btn').addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });

    const prevBtn = overlay.querySelector('#lightbox-prev-btn');
    const nextBtn = overlay.querySelector('#lightbox-next-btn');
    if (prevBtn) prevBtn.addEventListener('click', () => step(-1));
    if (nextBtn) nextBtn.addEventListener('click', () => step(1));

    setCoverBtn.addEventListener('click', async () => {
      const entry = gallery[currentIdx];
      await setGalleryCover(entry.filename);
      renderSlide();
    });

    renderSlide();
  }

  function renderGallerySection() {
    if (!hasGallery) return;
    const barEl = container.querySelector('#detail-gallery-bar');
    const gridEl = container.querySelector('#detail-gallery-grid');
    if (!barEl || !gridEl) return;

    const activeEntry = gallery.find((g) => g.filename === activeGalleryFilename);
    const isCover = Boolean(activeGalleryFilename && item.image === activeGalleryFilename);

    barEl.innerHTML = `
      <div class="detail-gallery-bar-left">
        <span class="detail-gallery-active-label">${escapeHtml(
          activeEntry ? activeEntry.label : 'Custom Cover'
        )}</span>
        ${isCover ? `<span class="badge badge-success">★ Cover</span>` : ''}
      </div>
      <div class="detail-gallery-bar-right">
        ${
          activeEntry && !isCover
            ? `<button type="button" class="btn btn-xs btn-secondary" id="detail-set-cover-btn">★ Set as Cover</button>`
            : ''
        }
        ${
          activeEntry
            ? `<button type="button" class="btn btn-xs btn-secondary" id="detail-zoom-btn" title="Open full-screen viewer">⤢ Zoom</button>`
            : ''
        }
      </div>
    `;

    const setCoverBtn = barEl.querySelector('#detail-set-cover-btn');
    if (setCoverBtn && activeEntry) {
      setCoverBtn.addEventListener('click', () => setGalleryCover(activeEntry.filename));
    }
    const zoomBtn = barEl.querySelector('#detail-zoom-btn');
    if (zoomBtn && activeEntry) {
      zoomBtn.addEventListener('click', () => openLightbox(activeEntry.filename));
    }

    gridEl.innerHTML = gallery
      .map((entry) => {
        const thumbUrl = getGalleryImageUrl(entry.filename, item.updatedAt);
        const isActive = entry.filename === activeGalleryFilename;
        const isItemCover = entry.filename === item.image;
        return `
          <button
            type="button"
            class="gallery-thumb-btn${isActive ? ' active' : ''}"
            data-filename="${escapeHtml(entry.filename)}"
            title="Preview ${escapeHtml(entry.label)}"
          >
            <div class="gallery-thumb-img-wrap">
              <img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(entry.label)}" loading="lazy" />
              ${isItemCover ? `<span class="gallery-thumb-cover-dot" title="Current cover image">★</span>` : ''}
            </div>
            <span class="gallery-thumb-label">${escapeHtml(entry.label)}</span>
          </button>
        `;
      })
      .join('');

    gridEl.querySelectorAll('.gallery-thumb-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeGalleryFilename = btn.dataset.filename;
        refreshImageUI();
      });
    });
  }

  function refreshImageUI() {
    const frame = container.querySelector('#detail-image-dropzone');
    const url = hasGallery
      ? getGalleryImageUrl(activeGalleryFilename, item.updatedAt)
      : getItemImageUrl(item);
    frame.innerHTML = url
      ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(item.name)}" class="detail-image" />`
      : `<div class="detail-image-placeholder">
          <div class="placeholder-icon">${item.type === 'folder' ? '📁' : '🧊'}</div>
          <div>No preview image</div>
          <div class="muted small">Drop an image or press Ctrl+V to paste</div>
        </div>`;

    const actions = container.querySelector('.detail-image-actions');
    const existingRemove = actions.querySelector('#detail-remove-image-btn');
    if (item.image && !existingRemove) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm btn-secondary';
      btn.id = 'detail-remove-image-btn';
      btn.textContent = 'Remove Image';
      btn.addEventListener('click', removeImage);
      actions.insertBefore(btn, actions.querySelector('span'));
    } else if (!item.image && existingRemove) {
      existingRemove.remove();
    }

    if (hasGallery) {
      renderGallerySection();
    }
  }

  async function removeImage() {
    try {
      const res = await api.deleteImage(item.id);
      item = res.item;
      if (hasGallery && !gallery.some((g) => g.filename === activeGalleryFilename)) {
        activeGalleryFilename = gallery[0]?.filename || null;
      }
      onItemUpdated(item);
      showToast('Cover image removed', 'success');
      refreshImageUI();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  const removeBtn = container.querySelector('#detail-remove-image-btn');
  if (removeBtn) removeBtn.addEventListener('click', removeImage);

  const dropzone = container.querySelector('#detail-image-dropzone');
  if (hasGallery) {
    dropzone.addEventListener('click', () => {
      if (gallery.some((g) => g.filename === activeGalleryFilename)) {
        openLightbox(activeGalleryFilename);
      }
    });
    renderGallerySection();
  }
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = extractImageFileFromDataTransfer(e.dataTransfer);
    if (file) handleImageFile(file);
  });

  container.querySelector('#detail-image-file-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleImageFile(file);
  });

  container.querySelectorAll('.detail-candidates .candidate-chip').forEach((chip) => {
    chip.addEventListener('click', async () => {
      try {
        const res = await api.importImageFromPath(item.id, chip.dataset.rel);
        item = res.item;
        onItemUpdated(item);
        showToast('Imported folder image', 'success');
        refreshImageUI();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  // Snapshot controls
  const expandBtn = container.querySelector('#detail-expand-all-btn');
  if (expandBtn) {
    let expanded = false;
    expandBtn.addEventListener('click', () => {
      expanded = !expanded;
      container.querySelectorAll('#detail-snapshot-tree details').forEach((d) => {
        d.open = expanded;
      });
      expandBtn.textContent = expanded ? 'Collapse All' : 'Expand All';
    });
  }

  container.querySelector('#detail-refresh-snap-btn').addEventListener('click', async () => {
    try {
      const res = await api.refreshSnapshot(item.id);
      item = res.item;
      onItemUpdated(item);
      showToast('Snapshot refreshed', 'success');
      renderDetailView({
        container,
        item,
        getExistingTags,
        onItemUpdated,
        onItemDeleted,
        onBack,
        onTagClick
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  function handlePaste(e) {
    const file = extractImageFileFromDataTransfer(e.clipboardData);
    if (!file) return;
    e.preventDefault();
    handleImageFile(file);
  }
  document.addEventListener('paste', handlePaste);

  return () => {
    document.removeEventListener('paste', handlePaste);
  };
}
