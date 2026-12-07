import { api } from './api.js';
import { createTagInput } from './tag-input.js';
import {
  escapeHtml,
  extractImageFileFromDataTransfer,
  fileToDataUrl,
  formatBytes,
  showToast
} from './utils.js';

export function openAddBrowserModal({
  getConfig,
  onConfigUpdated,
  getExistingTags,
  onItemAdded,
  onItemsAdded,
  onNavigateToItem
}) {
  const host = document.getElementById('modal-host');
  let currentData = null;
  let filterText = '';
  let inspected = null;
  let selectedImageRelativePath = '';
  let pastedImageDataUrl = '';
  let tagWidget = null;
  let isBusy = false;
  let pinnedTags = [];
  let lastAddedTags = [];

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal modal-lg" role="dialog" aria-modal="true" aria-label="Add 3D Model from OneDrive">
      <div class="modal-header">
        <div>
          <h2 id="browser-modal-title">Add Folder or File</h2>
          <p class="modal-subtitle">Reads folder names & metadata only — cloud-only 3D files stay on OneDrive.</p>
        </div>
        <button type="button" class="btn-icon modal-close" aria-label="Close">✕</button>
      </div>
      <div class="modal-body" id="browser-modal-body"></div>
    </div>
  `;

  host.innerHTML = '';
  host.appendChild(overlay);

  const bodyEl = overlay.querySelector('#browser-modal-body');
  const titleEl = overlay.querySelector('#browser-modal-title');

  function cleanup() {
    document.removeEventListener('paste', handlePaste);
    document.removeEventListener('keydown', handleEsc);
    overlay.remove();
  }

  function handleEsc(e) {
    if (e.key === 'Escape' && !isBusy) {
      cleanup();
    }
  }

  async function handlePaste(e) {
    if (!inspected) return;
    const file = extractImageFileFromDataTransfer(e.clipboardData);
    if (!file) return;
    e.preventDefault();
    try {
      pastedImageDataUrl = await fileToDataUrl(file);
      selectedImageRelativePath = '';
      updateInspectPreview();
      showToast('Pasted image from clipboard', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  document.addEventListener('paste', handlePaste);
  document.addEventListener('keydown', handleEsc);

  overlay.querySelector('.modal-close').addEventListener('click', cleanup);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && !isBusy) cleanup();
  });

  async function loadDirectory(targetPath) {
    bodyEl.innerHTML = `<div class="loading-state">Loading folder contents...</div>`;
    try {
      currentData = await api.browseFs(targetPath);
      inspected = null;
      filterText = '';
      renderBrowser();
    } catch (err) {
      showToast(err.message, 'error');
      if (targetPath) {
        loadDirectory('');
      } else {
        bodyEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
      }
    }
  }

  function renderBreadcrumbs(fullPath) {
    if (!fullPath) {
      return `<span class="crumb-current">Drives</span>`;
    }
    const parts = fullPath.split(/[\\/]+/).filter(Boolean);
    const crumbs = [`<button type="button" class="crumb-btn" data-path="">Drives</button>`];
    let acc = '';
    parts.forEach((part, idx) => {
      if (idx === 0 && /^[A-Za-z]:$/.test(part)) {
        acc = `${part}\\`;
      } else {
        acc = acc.endsWith('\\') ? `${acc}${part}` : `${acc}\\${part}`;
      }
      const isLast = idx === parts.length - 1;
      crumbs.push(`<span class="crumb-sep">›</span>`);
      if (isLast) {
        crumbs.push(`<span class="crumb-current">${escapeHtml(part)}</span>`);
      } else {
        crumbs.push(
          `<button type="button" class="crumb-btn" data-path="${escapeHtml(acc)}">${escapeHtml(part)}</button>`
        );
      }
    });
    return crumbs.join('');
  }

  function renderBrowser() {
    titleEl.textContent = 'Add Folder or File';
    const cfg = getConfig();
    const showRootBanner = !cfg.oneDriveRoot;

    const entries = (currentData?.entries || []).filter((e) =>
      filterText ? e.name.toLowerCase().includes(filterText.toLowerCase()) : true
    );
    const stlCount = (currentData?.entries || []).filter(
      (e) => e.type === 'file' && e.ext === '.stl'
    ).length;

    bodyEl.innerHTML = `
      ${
        showRootBanner
          ? `<div class="banner banner-info">
              <div>
                <strong>Tip:</strong> Set your OneDrive 3D Prints root folder so items are stored with portable relative paths.
                ${
                  cfg.suggestedOneDriveRoot
                    ? `<div class="muted small">Detected OneDrive: <code>${escapeHtml(cfg.suggestedOneDriveRoot)}</code></div>`
                    : ''
                }
              </div>
              <div class="banner-actions">
                ${
                  currentData?.currentPath
                    ? `<button type="button" class="btn btn-sm btn-secondary" id="set-current-root-btn">Use Current Folder as Root</button>`
                    : ''
                }
                ${
                  cfg.suggestedOneDriveRoot
                    ? `<button type="button" class="btn btn-sm btn-primary" id="use-detected-root-btn">Use Detected OneDrive</button>`
                    : ''
                }
              </div>
            </div>`
          : ''
      }

      <div class="fs-toolbar">
        <div class="fs-nav-btns">
          <button type="button" class="btn btn-sm btn-secondary" id="fs-up-btn" ${
            currentData?.parentPath === null ? 'disabled' : ''
          }>↑ Up</button>
          ${
            cfg.oneDriveRoot
              ? `<button type="button" class="btn btn-sm btn-secondary" id="fs-root-btn">OneDrive Root</button>`
              : ''
          }
        </div>
        <form class="fs-path-form" id="fs-path-form">
          <input type="text" class="input" id="fs-path-input" value="${escapeHtml(
            currentData?.currentPath || ''
          )}" placeholder="Paste folder or file path..." />
          <button type="submit" class="btn btn-sm btn-secondary">Go</button>
        </form>
      </div>

      <div class="fs-subbar">
        <div class="breadcrumbs">${renderBreadcrumbs(currentData?.currentPath || '')}</div>
        <div class="fs-subbar-actions">
          <input type="search" class="input input-sm" id="fs-filter-input" value="${escapeHtml(
            filterText
          )}" placeholder="Filter current folder..." />
          ${
            currentData?.currentPath && !currentData?.isDriveList && stlCount > 0
              ? `<button type="button" class="btn btn-sm btn-accent-outline" id="bulk-import-stl-btn" title="Import all STL files in this folder with their matched Blender images">⚡ Bulk Import STLs (${stlCount})</button>`
              : ''
          }
          ${
            currentData?.currentPath && !currentData?.isDriveList
              ? `<button type="button" class="btn btn-sm btn-primary" id="add-current-folder-btn">+ Add Current Folder</button>`
              : ''
          }
        </div>
      </div>

      ${
        pinnedTags.length > 0
          ? `<div class="pinned-browse-bar" id="pinned-browse-bar">
              <span class="small muted">📌 Auto-applying tags to next item:</span>
              <div class="pinned-browse-chips">
                ${pinnedTags
                  .map(
                    (tag) => `
                  <span class="filter-chip filter-chip-include" data-tag="${escapeHtml(tag)}">
                    ${escapeHtml(tag)}
                    <button type="button" class="unpin-browse-chip" title="Unpin ${escapeHtml(tag)}">×</button>
                  </span>
                `
                  )
                  .join('')}
              </div>
              <button type="button" class="btn btn-xs btn-secondary" id="clear-browse-pins-btn">Clear</button>
            </div>`
          : ''
      }

      <div class="fs-list" id="fs-list">
        ${
          entries.length === 0
            ? `<div class="empty-state">No matching folders or files here.</div>`
            : entries
                .map(
                  (entry) => `
              <div class="fs-row ${entry.inLibrary ? 'fs-row-added' : ''}" data-path="${escapeHtml(
                entry.fullPath
              )}" data-type="${entry.type}">
                <button type="button" class="fs-row-main" ${
                  entry.type === 'folder' ? 'title="Open folder"' : 'title="Select file to add"'
                }>
                  <span class="fs-icon">${entry.type === 'folder' ? '📁' : '🧊'}</span>
                  <span class="fs-name">${escapeHtml(entry.name)}</span>
                </button>
                <div class="fs-row-meta">
                  ${entry.size !== null ? `<span class="muted small">${formatBytes(entry.size)}</span>` : ''}
                  ${
                    entry.inLibrary
                      ? `<span class="badge badge-success">In Library</span>`
                      : `<button type="button" class="btn btn-sm btn-primary fs-add-btn">Add ${
                          entry.type === 'folder' ? 'Folder' : 'File'
                        }</button>`
                  }
                </div>
              </div>
            `
                )
                .join('')
        }
      </div>
    `;

    bodyEl.querySelectorAll('.crumb-btn').forEach((btn) => {
      btn.addEventListener('click', () => loadDirectory(btn.dataset.path));
    });

    const upBtn = bodyEl.querySelector('#fs-up-btn');
    if (upBtn) {
      upBtn.addEventListener('click', () => {
        if (currentData && currentData.parentPath !== null) {
          loadDirectory(currentData.parentPath);
        }
      });
    }

    const rootBtn = bodyEl.querySelector('#fs-root-btn');
    if (rootBtn) {
      rootBtn.addEventListener('click', () => loadDirectory(cfg.oneDriveRoot));
    }

    const useDetectedBtn = bodyEl.querySelector('#use-detected-root-btn');
    if (useDetectedBtn) {
      useDetectedBtn.addEventListener('click', async () => {
        try {
          const updated = await api.updateConfig(cfg.suggestedOneDriveRoot);
          onConfigUpdated(updated);
          showToast('OneDrive root saved', 'success');
          loadDirectory(updated.oneDriveRoot);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    const setCurrentRootBtn = bodyEl.querySelector('#set-current-root-btn');
    if (setCurrentRootBtn) {
      setCurrentRootBtn.addEventListener('click', async () => {
        try {
          const updated = await api.updateConfig(currentData.currentPath);
          onConfigUpdated(updated);
          showToast('OneDrive root updated', 'success');
          renderBrowser();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    const pathForm = bodyEl.querySelector('#fs-path-form');
    pathForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = bodyEl.querySelector('#fs-path-input').value.trim();
      if (!val) {
        loadDirectory('');
        return;
      }
      try {
        const info = await api.inspectFs(val);
        if (info.type === 'file') {
          startInspect(info);
        } else {
          loadDirectory(val);
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    const filterInput = bodyEl.querySelector('#fs-filter-input');
    filterInput.addEventListener('input', (e) => {
      filterText = e.target.value;
      const list = bodyEl.querySelector('#fs-list');
      const visible = (currentData?.entries || []).filter((item) =>
        filterText ? item.name.toLowerCase().includes(filterText.toLowerCase()) : true
      );
      list.innerHTML =
        visible.length === 0
          ? `<div class="empty-state">No matching folders or files here.</div>`
          : visible
              .map(
                (entry) => `
            <div class="fs-row ${entry.inLibrary ? 'fs-row-added' : ''}" data-path="${escapeHtml(
              entry.fullPath
            )}" data-type="${entry.type}">
              <button type="button" class="fs-row-main">
                <span class="fs-icon">${entry.type === 'folder' ? '📁' : '🧊'}</span>
                <span class="fs-name">${escapeHtml(entry.name)}</span>
              </button>
              <div class="fs-row-meta">
                ${entry.size !== null ? `<span class="muted small">${formatBytes(entry.size)}</span>` : ''}
                ${
                  entry.inLibrary
                    ? `<span class="badge badge-success">In Library</span>`
                    : `<button type="button" class="btn btn-sm btn-primary fs-add-btn">Add ${
                        entry.type === 'folder' ? 'Folder' : 'File'
                      }</button>`
                }
              </div>
            </div>
          `
              )
              .join('');
      bindFsRows();
    });

    const bulkStlBtn = bodyEl.querySelector('#bulk-import-stl-btn');
    if (bulkStlBtn) {
      bulkStlBtn.addEventListener('click', () => openBulkImportView(currentData.currentPath));
    }

    const addCurrentBtn = bodyEl.querySelector('#add-current-folder-btn');
    if (addCurrentBtn) {
      addCurrentBtn.addEventListener('click', () => inspectAndOpenForm(currentData.currentPath));
    }

    const pinnedBar = bodyEl.querySelector('#pinned-browse-bar');
    if (pinnedBar) {
      pinnedBar.querySelectorAll('.unpin-browse-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const chip = btn.closest('[data-tag]');
          const tag = chip?.dataset.tag;
          if (!tag) return;
          pinnedTags = pinnedTags.filter((p) => p.toLowerCase() !== tag.toLowerCase());
          chip.remove();
          if (pinnedTags.length === 0) pinnedBar.remove();
        });
      });
      pinnedBar.querySelector('#clear-browse-pins-btn').addEventListener('click', () => {
        pinnedTags = [];
        pinnedBar.remove();
      });
    }

    bindFsRows();
  }

  function bindFsRows() {
    bodyEl.querySelectorAll('.fs-row').forEach((row) => {
      const targetPath = row.dataset.path;
      const type = row.dataset.type;
      const mainBtn = row.querySelector('.fs-row-main');
      const addBtn = row.querySelector('.fs-add-btn');

      mainBtn.addEventListener('click', () => {
        if (type === 'folder') {
          loadDirectory(targetPath);
        } else if (!row.classList.contains('fs-row-added')) {
          inspectAndOpenForm(targetPath);
        }
      });

      if (addBtn) {
        addBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          inspectAndOpenForm(targetPath);
        });
      }
    });
  }

  async function inspectAndOpenForm(targetPath) {
    bodyEl.innerHTML = `<div class="loading-state">Inspecting metadata...</div>`;
    try {
      const info = await api.inspectFs(targetPath);
      if (info.inLibrary) {
        showToast('This path is already in your library', 'error');
        renderBrowser();
        return;
      }
      startInspect(info);
    } catch (err) {
      showToast(err.message, 'error');
      renderBrowser();
    }
  }

  function startInspect(info) {
    inspected = info;
    selectedImageRelativePath = '';
    pastedImageDataUrl = '';
    renderInspectForm();
  }

  function updateInspectPreview() {
    const previewBox = bodyEl.querySelector('#add-image-preview');
    if (!previewBox) return;
    if (pastedImageDataUrl) {
      previewBox.innerHTML = `
        <img src="${pastedImageDataUrl}" alt="Selected preview" />
        <button type="button" class="btn btn-sm btn-secondary" id="clear-pasted-img">Clear Selected Image</button>
      `;
      previewBox.querySelector('#clear-pasted-img').addEventListener('click', () => {
        pastedImageDataUrl = '';
        updateInspectPreview();
      });
    } else if (selectedImageRelativePath) {
      previewBox.innerHTML = `
        <div class="selected-candidate-pill">
          <span>🖼️ Will copy from folder: <strong>${escapeHtml(selectedImageRelativePath)}</strong></span>
          <button type="button" class="btn btn-sm btn-secondary" id="clear-cand-img">Clear</button>
        </div>
      `;
      previewBox.querySelector('#clear-cand-img').addEventListener('click', () => {
        selectedImageRelativePath = '';
        bodyEl.querySelectorAll('.candidate-chip').forEach((c) => c.classList.remove('active'));
        updateInspectPreview();
      });
    } else {
      previewBox.innerHTML = `<div class="muted small">No image selected yet (optional — you can also add one later).</div>`;
    }
  }

  function renderInspectForm() {
    titleEl.textContent = `Configure ${inspected.type === 'folder' ? 'Folder' : 'File'}`;
    const snap = inspected.snapshot;
    const candidates = snap.imageCandidates || [];

    bodyEl.innerHTML = `
      <div class="inspect-top">
        <button type="button" class="btn btn-sm btn-secondary" id="back-to-browse-btn">← Back to Browse</button>
        <div class="inspect-path-badge">
          <span class="badge">${inspected.type === 'folder' ? '📁 Folder' : '🧊 File'}</span>
          <code class="path-code">${escapeHtml(inspected.fullPath)}</code>
          <span class="muted small">${snap.fileCount} ${snap.fileCount === 1 ? 'file' : 'files'} • ${formatBytes(
      snap.totalSize
    )}</span>
        </div>
      </div>

      <form id="add-item-form" class="add-item-form">
        <div class="form-group">
          <label for="add-name-input">Display Name</label>
          <input type="text" class="input" id="add-name-input" value="${escapeHtml(
            inspected.suggestedName
          )}" required />
        </div>

        <div class="form-group">
          <label>Tags</label>
          <div id="add-tags-container"></div>
          <div id="batch-tag-helper" class="batch-tag-helper hidden"></div>
          <small class="muted">Type any tag (creator, character, race, class, universe, or Printed). Near-duplicates are flagged automatically.</small>
        </div>

        <div class="form-group">
          <label>Preview Image <small class="muted">(optional)</small></label>
          ${
            candidates.length > 0
              ? `<div class="candidate-list-wrap">
                  <div class="small muted">Images found in this folder (clicking copies only that image locally):</div>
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
          <div class="image-dropzone" id="add-image-dropzone">
            <div>Drag &amp; drop an image here, press <kbd>Ctrl+V</kbd> to paste a screenshot, or</div>
            <label class="btn btn-sm btn-secondary upload-label">
              Choose Image File
              <input type="file" accept="image/*" id="add-image-file-input" hidden />
            </label>
          </div>
          <div id="add-image-preview" class="add-image-preview"></div>
        </div>

        <div class="form-group">
          <label for="add-notes-input">Notes <small class="muted">(optional — print settings, scale, source link)</small></label>
          <textarea class="input textarea" id="add-notes-input" rows="3" placeholder="Optional notes..."></textarea>
        </div>

        <div class="modal-footer-actions">
          <button type="button" class="btn btn-secondary" id="cancel-add-btn">Cancel</button>
          <button type="submit" class="btn btn-secondary" data-mode="another">Save &amp; Add Another</button>
          <button type="submit" class="btn btn-primary" data-mode="done">Add to Library</button>
        </div>
      </form>
    `;

    function renderBatchTagHelper() {
      const helperEl = bodyEl.querySelector('#batch-tag-helper');
      if (!helperEl || !tagWidget) return;

      const currentTags = tagWidget.getTags();
      const pinCandidates = [];
      const seenPin = new Set();
      for (const t of [...currentTags, ...pinnedTags]) {
        const lower = t.toLowerCase();
        if (!seenPin.has(lower)) {
          seenPin.add(lower);
          pinCandidates.push(t);
        }
      }

      const unusedFromLast = lastAddedTags.filter(
        (t) => !currentTags.some((c) => c.toLowerCase() === t.toLowerCase())
      );

      if (pinCandidates.length === 0 && unusedFromLast.length === 0) {
        helperEl.classList.add('hidden');
        helperEl.innerHTML = '';
        return;
      }

      const hasUnpinnedCurrent = currentTags.some(
        (t) => !pinnedTags.some((p) => p.toLowerCase() === t.toLowerCase())
      );

      helperEl.classList.remove('hidden');
      helperEl.innerHTML = `
        ${
          pinCandidates.length > 0
            ? `<div class="batch-tag-row">
                <span class="batch-tag-label muted small">Pin for next:</span>
                <div class="batch-tag-chips">
                  ${pinCandidates
                    .map((t) => {
                      const isPinned = pinnedTags.some((p) => p.toLowerCase() === t.toLowerCase());
                      return `<button type="button" class="pin-chip${
                        isPinned ? ' pinned' : ''
                      }" data-tag="${escapeHtml(t)}" title="${
                        isPinned
                          ? 'Pinned for Save & Add Another (click to unpin)'
                          : 'Click to keep this tag on the next item'
                      }">${isPinned ? '📌 ' : ''}${escapeHtml(t)}</button>`;
                    })
                    .join('')}
                  ${
                    hasUnpinnedCurrent
                      ? `<button type="button" class="btn-link small" id="pin-all-tags-btn">Pin all</button>`
                      : ''
                  }
                  ${
                    pinnedTags.length > 0
                      ? `<button type="button" class="btn-link small" id="clear-pinned-tags-btn">Clear pins</button>`
                      : ''
                  }
                </div>
              </div>`
            : ''
        }
        ${
          unusedFromLast.length > 0
            ? `<div class="batch-tag-row">
                <span class="batch-tag-label muted small">From last item:</span>
                <div class="batch-tag-chips">
                  ${unusedFromLast
                    .map(
                      (t) =>
                        `<button type="button" class="quick-add-chip" data-tag="${escapeHtml(
                          t
                        )}">+ ${escapeHtml(t)}</button>`
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }
      `;

      helperEl.querySelectorAll('.pin-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tag = btn.dataset.tag;
          const lower = tag.toLowerCase();
          const isPinned = pinnedTags.some((p) => p.toLowerCase() === lower);
          if (isPinned) {
            pinnedTags = pinnedTags.filter((p) => p.toLowerCase() !== lower);
          } else {
            pinnedTags = [...pinnedTags, tag];
          }
          renderBatchTagHelper();
        });
      });

      const pinAllBtn = helperEl.querySelector('#pin-all-tags-btn');
      if (pinAllBtn) {
        pinAllBtn.addEventListener('click', () => {
          for (const t of currentTags) {
            if (!pinnedTags.some((p) => p.toLowerCase() === t.toLowerCase())) {
              pinnedTags = [...pinnedTags, t];
            }
          }
          renderBatchTagHelper();
        });
      }

      const clearPinsBtn = helperEl.querySelector('#clear-pinned-tags-btn');
      if (clearPinsBtn) {
        clearPinsBtn.addEventListener('click', () => {
          pinnedTags = [];
          renderBatchTagHelper();
        });
      }

      helperEl.querySelectorAll('.quick-add-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tag = btn.dataset.tag;
          const existing = tagWidget.getTags();
          if (!existing.some((t) => t.toLowerCase() === tag.toLowerCase())) {
            tagWidget.setTags([...existing, tag]);
          }
          renderBatchTagHelper();
        });
      });
    }

    tagWidget = createTagInput({
      container: bodyEl.querySelector('#add-tags-container'),
      getExistingTags,
      initialTags: [...pinnedTags],
      onChange: () => renderBatchTagHelper()
    });
    renderBatchTagHelper();

    bodyEl.querySelector('#back-to-browse-btn').addEventListener('click', () => {
      inspected = null;
      renderBrowser();
    });
    bodyEl.querySelector('#cancel-add-btn').addEventListener('click', cleanup);

    bodyEl.querySelectorAll('.candidate-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        bodyEl.querySelectorAll('.candidate-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        selectedImageRelativePath = chip.dataset.rel;
        pastedImageDataUrl = '';
        updateInspectPreview();
      });
    });

    const dropzone = bodyEl.querySelector('#add-image-dropzone');
    const fileInput = bodyEl.querySelector('#add-image-file-input');

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', async (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      const file = extractImageFileFromDataTransfer(e.dataTransfer);
      if (!file) return;
      pastedImageDataUrl = await fileToDataUrl(file);
      selectedImageRelativePath = '';
      bodyEl.querySelectorAll('.candidate-chip').forEach((c) => c.classList.remove('active'));
      updateInspectPreview();
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      pastedImageDataUrl = await fileToDataUrl(file);
      selectedImageRelativePath = '';
      bodyEl.querySelectorAll('.candidate-chip').forEach((c) => c.classList.remove('active'));
      updateInspectPreview();
    });

    updateInspectPreview();

    let submitMode = 'done';
    bodyEl.querySelectorAll('button[type="submit"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        submitMode = btn.dataset.mode || 'done';
      });
    });

    bodyEl.querySelector('#add-item-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isBusy) return;
      const name = bodyEl.querySelector('#add-name-input').value.trim();
      if (!name) return;
      const notes = bodyEl.querySelector('#add-notes-input').value;
      const tags = tagWidget.getTags();

      isBusy = true;
      try {
        const res = await api.createItem({
          path: inspected.fullPath,
          name,
          tags,
          notes,
          imageFromRelativePath: selectedImageRelativePath || undefined,
          imageDataUrl: pastedImageDataUrl || undefined
        });
        onItemAdded(res.item);
        lastAddedTags = [...(res.item.tags || [])];
        showToast(`Added "${res.item.name}"`, 'success');
        if (submitMode === 'another') {
          await loadDirectory(currentData?.currentPath || '');
        } else {
          cleanup();
          if (onNavigateToItem) onNavigateToItem(res.item.id);
        }
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        isBusy = false;
      }
    });

    bodyEl.querySelector('#add-name-input').focus();
  }

  async function openBulkImportView(folderPath) {
    titleEl.textContent = 'Bulk Import STLs';
    bodyEl.innerHTML = `<div class="loading-state">Scanning STLs and matching angle images...</div>`;
    try {
      const scan = await api.scanBulkStl(folderPath);
      renderBulkImportForm(scan);
    } catch (err) {
      showToast(err.message, 'error');
      renderBrowser();
    }
  }

  function renderBulkImportForm(scan) {
    titleEl.textContent = 'Bulk Import STLs';
    const items = scan.items || [];
    const newItems = items.filter((it) => !it.inLibrary);
    const existingCount = items.length - newItems.length;
    const totalImages = newItems.reduce((sum, it) => sum + (it.matchedImages?.length || 0), 0);

    const selectedFiles = new Set(newItems.map((it) => it.fileName));

    bodyEl.innerHTML = `
      <div class="inspect-top">
        <button type="button" class="btn btn-sm btn-secondary" id="bulk-back-btn">← Back to Browse</button>
        <div class="inspect-path-badge">
          <span class="badge">⚡ Bulk STL Import</span>
          <code class="path-code">${escapeHtml(scan.folderPath)}</code>
        </div>
      </div>

      <div class="bulk-summary-bar">
        <span><strong>${newItems.length}</strong> new ${newItems.length === 1 ? 'STL' : 'STLs'} ready</span>
        ${existingCount > 0 ? `<span class="muted">• ${existingCount} already in library (skipped)</span>` : ''}
        <span class="muted">• ${totalImages} matched ${totalImages === 1 ? 'image' : 'images'} (excluding <code>_dungeondraft</code>)</span>
      </div>

      <form id="bulk-stl-form" class="add-item-form">
        <div class="form-group">
          <label>Shared Tags <small class="muted">(applied to all imported STLs)</small></label>
          <div id="bulk-tags-container"></div>
          <small class="muted">e.g. Terrain, Tile, Dungeon, Fantasy — you can add specific tags like Door or Wall in bulk from List view afterward.</small>
        </div>

        <div class="form-group">
          <label for="bulk-notes-input">Shared Notes <small class="muted">(optional)</small></label>
          <textarea class="input textarea" id="bulk-notes-input" rows="2" placeholder="Optional notes applied to every imported STL..."></textarea>
        </div>

        <div class="form-group">
          <div class="bulk-list-header">
            <label class="bulk-select-all-label">
              <input type="checkbox" id="bulk-select-all" ${newItems.length > 0 ? 'checked' : 'disabled'} />
              <span>Select all new STLs (${newItems.length})</span>
            </label>
            <span class="muted small">Cover defaults to <code>_iso_se</code> • Underscores become spaces</span>
          </div>

          <div class="bulk-preview-list" id="bulk-preview-list">
            ${
              items.length === 0
                ? `<div class="empty-state">No .stl files found in this folder.</div>`
                : items
                    .map((entry) => {
                      const imgCount = entry.matchedImages?.length || 0;
                      return `
                        <label class="bulk-preview-row ${entry.inLibrary ? 'bulk-row-existing' : ''}">
                          <input
                            type="checkbox"
                            class="bulk-stl-checkbox"
                            data-filename="${escapeHtml(entry.fileName)}"
                            ${entry.inLibrary ? 'disabled' : 'checked'}
                          />
                          <div class="bulk-preview-info">
                            <div class="bulk-preview-title-line">
                              <span class="bulk-preview-name">${escapeHtml(entry.displayName)}</span>
                              <span class="muted small">${formatBytes(entry.size)}</span>
                              ${
                                entry.inLibrary
                                  ? `<span class="badge badge-success">In Library</span>`
                                  : ''
                              }
                            </div>
                            <div class="bulk-preview-meta">
                              ${
                                imgCount > 0
                                  ? `<span class="bulk-cover-pill">★ Cover: ${escapeHtml(entry.coverLabel || 'Preview')}</span>
                                     ${entry.matchedImages
                                       .map(
                                         (img) =>
                                           `<span class="bulk-angle-pill${img.isCover ? ' is-cover' : ''}">${escapeHtml(img.label)}</span>`
                                       )
                                       .join('')}`
                                  : `<span class="muted small">No matched images</span>`
                              }
                            </div>
                          </div>
                        </label>
                      `;
                    })
                    .join('')
            }
          </div>
        </div>

        <div class="modal-footer-actions">
          <button type="button" class="btn btn-secondary" id="bulk-cancel-btn">Cancel</button>
          <button type="submit" class="btn btn-primary" id="bulk-submit-btn" ${
            selectedFiles.size === 0 ? 'disabled' : ''
          }>Import ${selectedFiles.size} ${selectedFiles.size === 1 ? 'STL' : 'STLs'}</button>
        </div>
      </form>
    `;

    const bulkTagWidget = createTagInput({
      container: bodyEl.querySelector('#bulk-tags-container'),
      getExistingTags,
      initialTags: [...pinnedTags],
      placeholder: 'Add shared tags (e.g. Terrain, Tile, Dungeon, Fantasy)...'
    });

    const selectAllCb = bodyEl.querySelector('#bulk-select-all');
    const submitBtn = bodyEl.querySelector('#bulk-submit-btn');
    const checkboxes = [...bodyEl.querySelectorAll('.bulk-stl-checkbox:not(:disabled)')];

    function syncBulkSelectionUI() {
      const count = selectedFiles.size;
      submitBtn.disabled = count === 0 || isBusy;
      submitBtn.textContent = isBusy
        ? `Importing ${count} ${count === 1 ? 'STL' : 'STLs'}...`
        : `Import ${count} ${count === 1 ? 'STL' : 'STLs'}`;
      if (checkboxes.length > 0) {
        selectAllCb.checked = count === checkboxes.length;
        selectAllCb.indeterminate = count > 0 && count < checkboxes.length;
      }
    }

    selectAllCb.addEventListener('change', () => {
      checkboxes.forEach((cb) => {
        cb.checked = selectAllCb.checked;
        if (selectAllCb.checked) {
          selectedFiles.add(cb.dataset.filename);
        } else {
          selectedFiles.delete(cb.dataset.filename);
        }
      });
      syncBulkSelectionUI();
    });

    checkboxes.forEach((cb) => {
      cb.addEventListener('change', () => {
        if (cb.checked) {
          selectedFiles.add(cb.dataset.filename);
        } else {
          selectedFiles.delete(cb.dataset.filename);
        }
        syncBulkSelectionUI();
      });
    });

    bodyEl.querySelector('#bulk-back-btn').addEventListener('click', () => {
      if (!isBusy) renderBrowser();
    });
    bodyEl.querySelector('#bulk-cancel-btn').addEventListener('click', () => {
      if (!isBusy) cleanup();
    });

    bodyEl.querySelector('#bulk-stl-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isBusy || selectedFiles.size === 0) return;

      isBusy = true;
      syncBulkSelectionUI();
      try {
        const res = await api.bulkImportStls({
          folderPath: scan.folderPath,
          fileNames: [...selectedFiles],
          tags: bulkTagWidget.getTags(),
          notes: bodyEl.querySelector('#bulk-notes-input').value
        });

        if (res.created && res.created.length > 0) {
          if (onItemsAdded) {
            onItemsAdded(res.created);
          } else if (onItemAdded) {
            res.created.forEach((it) => onItemAdded(it));
          }
        }

        const msg =
          res.totalSkipped > 0
            ? `Imported ${res.totalCreated} ${res.totalCreated === 1 ? 'STL' : 'STLs'} (${res.totalSkipped} skipped)`
            : `Imported ${res.totalCreated} ${res.totalCreated === 1 ? 'STL' : 'STLs'}`;
        showToast(msg, 'success');
        cleanup();
      } catch (err) {
        showToast(err.message, 'error');
        isBusy = false;
        syncBulkSelectionUI();
      }
    });
  }

  const cfg = getConfig();
  loadDirectory(cfg.oneDriveRoot || '');
}
