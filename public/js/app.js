import { api } from './api.js';
import { computeFacetCounts, filterItems, getAllTagCounts } from './tags.js';
import { openAddBrowserModal } from './browser-modal.js';
import { openBulkTagModal } from './bulk-tag-modal.js';
import { renderDetailView } from './detail-view.js';
import { openManageTagsModal } from './manage-tags-modal.js';
import { escapeHtml, getItemImageUrl, showToast } from './utils.js';

const state = {
  items: [],
  config: { oneDriveRoot: '', suggestedOneDriveRoot: '', userHome: '' },
  query: '',
  includeTags: [],
  excludeTags: [],
  tagSearch: '',
  viewMode: localStorage.getItem('viewMode') || 'list',
  sortBy: localStorage.getItem('sortBy') || 'name',
  theme: localStorage.getItem('theme') || 'dark',
  selectedIds: new Set(),
  lastSelectedId: null
};

let cleanupDetailView = null;

const appMain = document.getElementById('app-main');
const globalSearchInput = document.getElementById('global-search');
const hoverPreview = document.getElementById('hover-preview');
const hoverPreviewImg = document.getElementById('hover-preview-img');
const hoverPreviewTitle = document.getElementById('hover-preview-title');
const themeToggleBtn = document.getElementById('theme-toggle-btn');

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('theme', theme);
  themeToggleBtn.textContent = theme === 'dark' ? '☀️' : '🌙';
  themeToggleBtn.title = theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme';
}

function getExistingTagCounts() {
  return getAllTagCounts(state.items);
}

function addIncludeTag(tag) {
  const lower = tag.toLowerCase();
  state.excludeTags = state.excludeTags.filter((t) => t.toLowerCase() !== lower);
  if (!state.includeTags.some((t) => t.toLowerCase() === lower)) {
    state.includeTags = [...state.includeTags, tag];
  }
}

function toggleIncludeTag(tag) {
  const lower = tag.toLowerCase();
  if (state.includeTags.some((t) => t.toLowerCase() === lower)) {
    state.includeTags = state.includeTags.filter((t) => t.toLowerCase() !== lower);
  } else {
    addIncludeTag(tag);
  }
  renderCurrentRoute();
}

function toggleExcludeTag(tag) {
  const lower = tag.toLowerCase();
  state.includeTags = state.includeTags.filter((t) => t.toLowerCase() !== lower);
  if (state.excludeTags.some((t) => t.toLowerCase() === lower)) {
    state.excludeTags = state.excludeTags.filter((t) => t.toLowerCase() !== lower);
  } else {
    state.excludeTags = [...state.excludeTags, tag];
  }
  renderCurrentRoute();
}

function sortItems(items) {
  const copy = [...items];
  if (state.sortBy === 'newest') {
    copy.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } else if (state.sortBy === 'updated') {
    copy.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  } else {
    copy.sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base', numeric: true })
    );
  }
  return copy;
}

function showHoverPreview(item, anchorRect) {
  const url = getItemImageUrl(item);
  if (!url) return;
  hoverPreviewImg.src = url;
  hoverPreviewTitle.textContent = item.name;
  hoverPreview.classList.remove('hidden');

  const previewWidth = 320;
  const previewHeight = 356;
  const pad = 14;

  let left = anchorRect.right + pad;
  if (left + previewWidth > window.innerWidth - 12) {
    left = Math.max(12, anchorRect.left - previewWidth - pad);
  }

  let top = anchorRect.top - 20;
  if (top + previewHeight > window.innerHeight - 12) {
    top = Math.max(12, window.innerHeight - previewHeight - 12);
  }
  if (top < 12) top = 12;

  hoverPreview.style.left = `${left}px`;
  hoverPreview.style.top = `${top}px`;
}

function hideHoverPreview() {
  hoverPreview.classList.add('hidden');
}

async function togglePrintedOnItem(itemId) {
  const item = state.items.find((it) => it.id === itemId);
  if (!item) return;
  const hasPrinted = (item.tags || []).some((t) => t.toLowerCase() === 'printed');
  const nextTags = hasPrinted
    ? item.tags.filter((t) => t.toLowerCase() !== 'printed')
    : [...(item.tags || []), 'Printed'];
  try {
    const res = await api.updateItem(item.id, { tags: nextTags });
    upsertItem(res.item);
    renderCurrentRoute();
    showToast(hasPrinted ? 'Removed Printed tag' : 'Marked as Printed', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function upsertItem(updated) {
  const idx = state.items.findIndex((it) => it.id === updated.id);
  if (idx === -1) {
    state.items = [...state.items, updated];
  } else {
    state.items = state.items.map((it) => (it.id === updated.id ? updated : it));
  }
}

function renderBrowseView() {
  hideHoverPreview();
  const filtered = sortItems(
    filterItems(state.items, {
      query: state.query,
      includeTags: state.includeTags,
      excludeTags: state.excludeTags
    })
  );

  const hasFilters =
    Boolean(state.query.trim()) || state.includeTags.length > 0 || state.excludeTags.length > 0;

  const facets = computeFacetCounts(filtered, { hideUniversal: hasFilters });
  const visibleFacets = state.tagSearch
    ? facets.filter((f) => f.tag.toLowerCase().includes(state.tagSearch.toLowerCase()))
    : facets;

  appMain.innerHTML = `
    <div class="browse-layout">
      <aside class="sidebar">
        <div class="sidebar-header">
          <h2>Filter by Tags</h2>
          <span class="muted small">${facets.length} available</span>
        </div>
        <input
          type="search"
          id="sidebar-tag-search"
          class="input input-sm"
          value="${escapeHtml(state.tagSearch)}"
          placeholder="Filter tags..."
        />
        <div class="sidebar-hint muted small">
          Click a tag to filter (AND). Click <code>−</code> or right-click to exclude.
        </div>
        <div class="facet-list" id="facet-list">
          ${
            visibleFacets.length === 0
              ? `<div class="muted small empty-facets">${
                  hasFilters && !state.tagSearch.trim() && filtered.length > 0
                    ? 'All matching models share the same tags — nothing left to narrow down.'
                    : 'No matching tags in current view.'
                }</div>`
              : visibleFacets
                  .map(({ tag, count }) => {
                    const isIncluded = state.includeTags.some(
                      (t) => t.toLowerCase() === tag.toLowerCase()
                    );
                    return `
                      <div class="facet-row ${isIncluded ? 'facet-active' : ''}" data-tag="${escapeHtml(
                      tag
                    )}">
                        <button type="button" class="facet-include-btn" title="${
                          isIncluded ? 'Remove filter' : `Include "${tag}"`
                        }">
                          <span class="facet-name">${isIncluded ? '✓ ' : ''}${escapeHtml(tag)}</span>
                          <span class="facet-count">${count}</span>
                        </button>
                        ${
                          isIncluded
                            ? ''
                            : `<button type="button" class="facet-exclude-btn" title="Exclude '${escapeHtml(
                                tag
                              )}'">−</button>`
                        }
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>
      </aside>

      <section class="content-pane">
        <div class="content-toolbar">
          <div class="result-summary">
            <strong>${filtered.length}</strong> ${
              filtered.length === 1 ? 'model' : 'models'
            }${state.items.length !== filtered.length ? ` <span class="muted">of ${state.items.length}</span>` : ''}
          </div>

          <div class="toolbar-controls">
            <select id="sort-select" class="input input-sm select-input" aria-label="Sort models">
              <option value="name" ${state.sortBy === 'name' ? 'selected' : ''}>Sort: Name (A–Z)</option>
              <option value="newest" ${state.sortBy === 'newest' ? 'selected' : ''}>Sort: Recently Added</option>
              <option value="updated" ${state.sortBy === 'updated' ? 'selected' : ''}>Sort: Recently Updated</option>
            </select>

            <div class="view-toggle" role="group" aria-label="View mode">
              <button type="button" class="btn btn-sm ${
                state.viewMode === 'list' ? 'btn-primary' : 'btn-secondary'
              }" data-view="list">☰ List</button>
              <button type="button" class="btn btn-sm ${
                state.viewMode === 'gallery' ? 'btn-primary' : 'btn-secondary'
              }" data-view="gallery">⊞ Gallery</button>
            </div>
          </div>
        </div>

        ${
          hasFilters
            ? `<div class="active-filters">
                ${
                  state.query.trim()
                    ? `<span class="filter-chip filter-chip-query">
                        Search: "${escapeHtml(state.query.trim())}"
                        <button type="button" id="clear-query-chip" title="Clear search">×</button>
                      </span>`
                    : ''
                }
                ${state.includeTags
                  .map(
                    (t) => `
                  <span class="filter-chip filter-chip-include" data-tag="${escapeHtml(t)}">
                    + ${escapeHtml(t)}
                    <button type="button" class="remove-inc-chip" title="Remove">×</button>
                  </span>
                `
                  )
                  .join('')}
                ${state.excludeTags
                  .map(
                    (t) => `
                  <span class="filter-chip filter-chip-exclude" data-tag="${escapeHtml(t)}">
                    − ${escapeHtml(t)}
                    <button type="button" class="remove-exc-chip" title="Remove">×</button>
                  </span>
                `
                  )
                  .join('')}
                <button type="button" class="btn btn-xs btn-secondary" id="clear-all-filters-btn">Clear All</button>
              </div>`
            : ''
        }

        <div id="items-container"></div>
      </section>
    </div>
  `;

  // Bind sidebar events
  const tagSearchInput = appMain.querySelector('#sidebar-tag-search');
  tagSearchInput.addEventListener('input', (e) => {
    state.tagSearch = e.target.value;
    const pos = e.target.selectionStart;
    renderBrowseView();
    const nextInp = appMain.querySelector('#sidebar-tag-search');
    if (nextInp) {
      nextInp.focus();
      nextInp.setSelectionRange(pos, pos);
    }
  });

  appMain.querySelectorAll('.facet-row').forEach((row) => {
    const tag = row.dataset.tag;
    row.querySelector('.facet-include-btn').addEventListener('click', () => toggleIncludeTag(tag));
    row.querySelector('.facet-include-btn').addEventListener('contextmenu', (e) => {
      e.preventDefault();
      toggleExcludeTag(tag);
    });
    const excBtn = row.querySelector('.facet-exclude-btn');
    if (excBtn) {
      excBtn.addEventListener('click', () => toggleExcludeTag(tag));
    }
  });

  // Bind toolbar controls
  appMain.querySelector('#sort-select').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    localStorage.setItem('sortBy', state.sortBy);
    renderBrowseView();
  });

  appMain.querySelectorAll('.view-toggle button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.viewMode = btn.dataset.view;
      localStorage.setItem('viewMode', state.viewMode);
      renderBrowseView();
    });
  });

  const clearQueryBtn = appMain.querySelector('#clear-query-chip');
  if (clearQueryBtn) {
    clearQueryBtn.addEventListener('click', () => {
      state.query = '';
      globalSearchInput.value = '';
      renderBrowseView();
    });
  }

  appMain.querySelectorAll('.filter-chip-include').forEach((chip) => {
    chip.querySelector('.remove-inc-chip').addEventListener('click', () => {
      toggleIncludeTag(chip.dataset.tag);
    });
  });

  appMain.querySelectorAll('.filter-chip-exclude').forEach((chip) => {
    chip.querySelector('.remove-exc-chip').addEventListener('click', () => {
      toggleExcludeTag(chip.dataset.tag);
    });
  });

  const clearAllBtn = appMain.querySelector('#clear-all-filters-btn');
  if (clearAllBtn) {
    clearAllBtn.addEventListener('click', () => {
      state.query = '';
      globalSearchInput.value = '';
      state.includeTags = [];
      state.excludeTags = [];
      renderBrowseView();
    });
  }

  // Render items
  const itemsContainer = appMain.querySelector('#items-container');
  if (state.items.length === 0) {
    itemsContainer.innerHTML = `
      <div class="hero-empty">
        <div class="hero-icon">🧊</div>
        <h3>Your 3D print library is empty</h3>
        <p class="muted">Add folders or standalone STL files from your OneDrive collection to start tagging and organizing.</p>
        <button type="button" class="btn btn-primary" id="empty-add-btn">+ Add Your First Folder / File</button>
      </div>
    `;
    itemsContainer.querySelector('#empty-add-btn').addEventListener('click', openAddModal);
    return;
  }

  if (filtered.length === 0) {
    itemsContainer.innerHTML = `
      <div class="empty-state">
        <p>No models match the current search and tag filters.</p>
        <button type="button" class="btn btn-secondary" id="empty-reset-btn">Clear Filters</button>
      </div>
    `;
    itemsContainer.querySelector('#empty-reset-btn').addEventListener('click', () => {
      state.query = '';
      globalSearchInput.value = '';
      state.includeTags = [];
      state.excludeTags = [];
      renderBrowseView();
    });
    return;
  }

  if (state.viewMode === 'gallery') {
    renderGallery(itemsContainer, filtered);
  } else {
    renderList(itemsContainer, filtered);
  }
}

function renderList(container, items) {
  const visibleIds = items.map((it) => it.id);
  const selectedVisibleCount = visibleIds.filter((id) => state.selectedIds.has(id)).length;
  const totalSelectedCount = state.selectedIds.size;
  const allVisibleSelected = items.length > 0 && selectedVisibleCount === items.length;
  const someVisibleSelected = selectedVisibleCount > 0 && selectedVisibleCount < items.length;

  container.innerHTML = `
    ${
      totalSelectedCount > 0
        ? `<div class="bulk-action-bar" id="bulk-action-bar">
            <div class="bulk-action-info">
              <strong>${totalSelectedCount}</strong> ${totalSelectedCount === 1 ? 'model' : 'models'} selected
              ${
                selectedVisibleCount !== totalSelectedCount
                  ? `<span class="muted small">(${selectedVisibleCount} in current view)</span>`
                  : ''
              }
            </div>
            <div class="bulk-action-btns">
              <button type="button" class="btn btn-sm btn-primary" id="bulk-add-tags-btn">+ Add Tags</button>
              <button type="button" class="btn btn-sm btn-secondary" id="bulk-remove-tags-btn">− Remove Tags</button>
              <button type="button" class="btn btn-sm btn-secondary" id="bulk-clear-sel-btn">Clear Selection</button>
            </div>
          </div>`
        : ''
    }
    <div class="list-select-header">
      <label class="list-select-all-label">
        <input type="checkbox" id="list-select-all-cb" ${allVisibleSelected ? 'checked' : ''} />
        <span>Select all visible (${items.length})</span>
      </label>
      <span class="muted small">Shift+Click to select a range</span>
    </div>
    <div class="item-list"></div>
  `;

  const selectAllCb = container.querySelector('#list-select-all-cb');
  if (selectAllCb) {
    selectAllCb.indeterminate = someVisibleSelected;
    selectAllCb.addEventListener('change', () => {
      if (selectAllCb.checked) {
        visibleIds.forEach((id) => state.selectedIds.add(id));
      } else {
        visibleIds.forEach((id) => state.selectedIds.delete(id));
      }
      state.lastSelectedId = null;
      renderBrowseView();
    });
  }

  const bulkAddBtn = container.querySelector('#bulk-add-tags-btn');
  if (bulkAddBtn) {
    bulkAddBtn.addEventListener('click', () => openBulkTagAction('add'));
  }
  const bulkRemoveBtn = container.querySelector('#bulk-remove-tags-btn');
  if (bulkRemoveBtn) {
    bulkRemoveBtn.addEventListener('click', () => openBulkTagAction('remove'));
  }
  const bulkClearBtn = container.querySelector('#bulk-clear-sel-btn');
  if (bulkClearBtn) {
    bulkClearBtn.addEventListener('click', () => {
      state.selectedIds.clear();
      state.lastSelectedId = null;
      renderBrowseView();
    });
  }

  const listEl = container.querySelector('.item-list');

  items.forEach((item, index) => {
    const imgUrl = getItemImageUrl(item);
    const isPrinted = (item.tags || []).some((t) => t.toLowerCase() === 'printed');
    const isSelected = state.selectedIds.has(item.id);
    const fileCount = item.snapshot?.fileCount;

    const row = document.createElement('div');
    row.className = `item-row${isSelected ? ' item-row-selected' : ''}`;
    row.innerHTML = `
      <label class="item-select-wrap" title="Select model (Shift+Click for range)">
        <input type="checkbox" class="item-row-checkbox" ${isSelected ? 'checked' : ''} aria-label="Select ${escapeHtml(
      item.name
    )}" />
      </label>
      <a href="#/item/${encodeURIComponent(item.id)}" class="item-thumb-link">
        ${
          imgUrl
            ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.name)}" class="item-thumb" loading="lazy" />`
            : `<div class="item-thumb item-thumb-placeholder">${
                item.type === 'folder' ? '📁' : '🧊'
              }</div>`
        }
      </a>
      <div class="item-row-body">
        <div class="item-row-header">
          <a href="#/item/${encodeURIComponent(item.id)}" class="item-title-link">${escapeHtml(
      item.name
    )}</a>
          <span class="badge badge-subtle">
            ${item.type === 'folder' ? `📁 Folder${fileCount ? ` (${fileCount})` : ''}` : '🧊 File'}
          </span>
        </div>
        <div class="item-row-tags">
          ${(item.tags || [])
            .map(
              (tag) =>
                `<button type="button" class="tag-chip${
                  tag.toLowerCase() === 'printed' ? ' tag-printed' : ''
                }" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`
            )
            .join('')}
        </div>
      </div>
      <div class="item-row-actions">
        <button type="button" class="btn btn-xs ${
          isPrinted ? 'btn-printed-active' : 'btn-secondary'
        } row-printed-btn" title="Toggle Printed tag">
          ${isPrinted ? '✓ Printed' : 'Mark Printed'}
        </button>
        <button type="button" class="btn btn-xs btn-secondary row-open-btn" title="Open in Windows Explorer">
          📂
        </button>
      </div>
    `;

    const cb = row.querySelector('.item-row-checkbox');
    cb.addEventListener('click', (e) => {
      const checked = cb.checked;
      if (e.shiftKey && state.lastSelectedId) {
        const lastIdx = visibleIds.indexOf(state.lastSelectedId);
        if (lastIdx !== -1) {
          const [start, end] = lastIdx < index ? [lastIdx, index] : [index, lastIdx];
          for (let i = start; i <= end; i++) {
            if (checked) {
              state.selectedIds.add(visibleIds[i]);
            } else {
              state.selectedIds.delete(visibleIds[i]);
            }
          }
        }
      } else if (checked) {
        state.selectedIds.add(item.id);
      } else {
        state.selectedIds.delete(item.id);
      }
      state.lastSelectedId = item.id;
      renderBrowseView();
    });

    const thumbLink = row.querySelector('.item-thumb-link');
    if (imgUrl) {
      thumbLink.addEventListener('mouseenter', () => {
        showHoverPreview(item, thumbLink.getBoundingClientRect());
      });
      thumbLink.addEventListener('mouseleave', hideHoverPreview);
    }

    row.querySelectorAll('.item-row-tags .tag-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        addIncludeTag(chip.dataset.tag);
        renderBrowseView();
      });
    });

    row.querySelector('.row-printed-btn').addEventListener('click', () => togglePrintedOnItem(item.id));
    row.querySelector('.row-open-btn').addEventListener('click', async () => {
      try {
        await api.openInExplorer(item.id);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    listEl.appendChild(row);
  });
}

function openBulkTagAction(mode) {
  const selectedItems = state.items.filter((it) => state.selectedIds.has(it.id));
  if (selectedItems.length === 0) return;
  openBulkTagModal({
    mode,
    selectedItems,
    getExistingTags: getExistingTagCounts,
    onApplied: (updatedItems) => {
      for (const updated of updatedItems) {
        upsertItem(updated);
      }
      renderBrowseView();
    }
  });
}

function renderGallery(container, items) {
  container.innerHTML = `<div class="gallery-grid"></div>`;
  const grid = container.querySelector('.gallery-grid');

  items.forEach((item) => {
    const imgUrl = getItemImageUrl(item);
    const isPrinted = (item.tags || []).some((t) => t.toLowerCase() === 'printed');

    const card = document.createElement('div');
    card.className = 'gallery-card';
    card.innerHTML = `
      <a href="#/item/${encodeURIComponent(item.id)}" class="gallery-img-wrap">
        ${
          imgUrl
            ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.name)}" class="gallery-img" loading="lazy" />`
            : `<div class="gallery-img-placeholder">${item.type === 'folder' ? '📁' : '🧊'}</div>`
        }
        <span class="gallery-type-badge">${item.type === 'folder' ? '📁' : '🧊'}</span>
        ${isPrinted ? `<span class="gallery-printed-badge">✓ Printed</span>` : ''}
      </a>
      <div class="gallery-card-body">
        <a href="#/item/${encodeURIComponent(item.id)}" class="gallery-title">${escapeHtml(
      item.name
    )}</a>
        <div class="gallery-tags">
          ${(item.tags || [])
            .slice(0, 6)
            .map(
              (tag) =>
                `<button type="button" class="tag-chip tag-chip-xs${
                  tag.toLowerCase() === 'printed' ? ' tag-printed' : ''
                }" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`
            )
            .join('')}
          ${
            (item.tags || []).length > 6
              ? `<span class="muted small">+${item.tags.length - 6}</span>`
              : ''
          }
        </div>
      </div>
    `;

    card.querySelectorAll('.gallery-tags .tag-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        addIncludeTag(chip.dataset.tag);
        renderBrowseView();
      });
    });

    grid.appendChild(card);
  });
}

function openSettingsModal() {
  const host = document.getElementById('modal-host');
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal modal-sm" role="dialog" aria-modal="true" aria-label="Settings">
      <div class="modal-header">
        <h2>Settings</h2>
        <button type="button" class="btn-icon modal-close" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <form id="settings-form" class="add-item-form">
          <div class="form-group">
            <label for="settings-onedrive-input">OneDrive 3D Prints Root Folder</label>
            <input
              type="text"
              class="input"
              id="settings-onedrive-input"
              value="${escapeHtml(state.config.oneDriveRoot || '')}"
              placeholder="e.g. C:\\Users\\You\\OneDrive\\3D Prints"
            />
            <small class="muted">
              Items inside this folder are stored with relative paths so your library stays portable.
            </small>
            ${
              state.config.suggestedOneDriveRoot
                ? `<div class="detected-root-row">
                    <span class="small muted">Detected OneDrive: <code>${escapeHtml(
                      state.config.suggestedOneDriveRoot
                    )}</code></span>
                    <button type="button" class="btn btn-xs btn-secondary" id="use-suggested-btn">Fill</button>
                  </div>`
                : ''
            }
          </div>
          <div class="modal-footer-actions">
            <button type="button" class="btn btn-secondary" id="settings-cancel-btn">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Settings</button>
          </div>
        </form>
      </div>
    </div>
  `;

  host.innerHTML = '';
  host.appendChild(overlay);

  const close = () => {
    document.removeEventListener('keydown', onEsc);
    overlay.remove();
  };
  const onEsc = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onEsc);

  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.querySelector('#settings-cancel-btn').addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  const fillBtn = overlay.querySelector('#use-suggested-btn');
  if (fillBtn) {
    fillBtn.addEventListener('click', () => {
      overlay.querySelector('#settings-onedrive-input').value =
        state.config.suggestedOneDriveRoot;
    });
  }

  overlay.querySelector('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const root = overlay.querySelector('#settings-onedrive-input').value.trim();
    try {
      state.config = await api.updateConfig(root);
      const itemsRes = await api.getItems();
      state.items = itemsRes.items || [];
      close();
      showToast('Settings saved', 'success');
      renderCurrentRoute();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function openAddModal() {
  openAddBrowserModal({
    getConfig: () => state.config,
    onConfigUpdated: (cfg) => {
      state.config = cfg;
    },
    getExistingTags: getExistingTagCounts,
    onItemAdded: (item) => {
      upsertItem(item);
      if (location.hash === '' || location.hash === '#/') {
        renderBrowseView();
      }
    },
    onItemsAdded: (newItems) => {
      for (const item of newItems) {
        upsertItem(item);
      }
      if (location.hash === '' || location.hash === '#/') {
        renderBrowseView();
      }
    },
    onNavigateToItem: (id) => {
      location.hash = `#/item/${encodeURIComponent(id)}`;
    }
  });
}

function renderCurrentRoute() {
  if (cleanupDetailView) {
    cleanupDetailView();
    cleanupDetailView = null;
  }

  const hash = location.hash || '#/';
  const detailMatch = /^#\/item\/(.+)$/.exec(hash);

  if (detailMatch) {
    hideHoverPreview();
    const id = decodeURIComponent(detailMatch[1]);
    const item = state.items.find((it) => it.id === id);
    cleanupDetailView = renderDetailView({
      container: appMain,
      item,
      getExistingTags: getExistingTagCounts,
      onItemUpdated: (updated) => {
        upsertItem(updated);
      },
      onItemDeleted: (deletedId) => {
        state.items = state.items.filter((it) => it.id !== deletedId);
        state.selectedIds.delete(deletedId);
        location.hash = '#/';
      },
      onBack: () => {
        location.hash = '#/';
      },
      onTagClick: (tag) => {
        state.includeTags = [tag];
        state.excludeTags = [];
        location.hash = '#/';
      }
    });
    return;
  }

  renderBrowseView();
}

async function init() {
  applyTheme(state.theme);

  themeToggleBtn.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  globalSearchInput.addEventListener('input', (e) => {
    state.query = e.target.value;
    if (location.hash.startsWith('#/item/')) {
      location.hash = '#/';
    } else {
      renderBrowseView();
    }
  });

  document.getElementById('add-item-btn').addEventListener('click', openAddModal);
  document.getElementById('settings-btn').addEventListener('click', openSettingsModal);
  document.getElementById('manage-tags-btn').addEventListener('click', () => {
    openManageTagsModal({
      getItems: () => state.items,
      onItemsReplaced: (nextItems, fromTag, toTag) => {
        state.items = nextItems;
        // Keep active filters synced with renamed/deleted tags
        if (fromTag) {
          const fromLower = fromTag.toLowerCase();
          state.includeTags = state.includeTags
            .map((t) => (t.toLowerCase() === fromLower ? toTag : t))
            .filter(Boolean);
          state.excludeTags = state.excludeTags
            .map((t) => (t.toLowerCase() === fromLower ? toTag : t))
            .filter(Boolean);
        }
        renderCurrentRoute();
      }
    });
  });

  window.addEventListener('hashchange', renderCurrentRoute);

  try {
    const [cfg, itemsRes] = await Promise.all([api.getConfig(), api.getItems()]);
    state.config = cfg;
    state.items = itemsRes.items || [];
    renderCurrentRoute();
  } catch (err) {
    appMain.innerHTML = `<div class="empty-state">Failed to load library: ${escapeHtml(err.message)}</div>`;
  }
}

init();
