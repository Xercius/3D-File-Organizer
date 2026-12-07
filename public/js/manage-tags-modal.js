import { api } from './api.js';
import { getAllTagCounts } from './tags.js';
import { escapeHtml, showToast } from './utils.js';

export function openManageTagsModal({ getItems, onItemsReplaced }) {
  const host = document.getElementById('modal-host');
  let search = '';
  let editingTag = null;
  let confirmDeleteTag = null;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal modal-md" role="dialog" aria-modal="true" aria-label="Manage Tags">
      <div class="modal-header">
        <div>
          <h2>Manage Tags</h2>
          <p class="modal-subtitle">Rename a tag, merge two similar tags together, or delete unused/unwanted tags.</p>
        </div>
        <button type="button" class="btn-icon modal-close" aria-label="Close">✕</button>
      </div>
      <div class="modal-body" id="manage-tags-body"></div>
    </div>
  `;

  host.innerHTML = '';
  host.appendChild(overlay);
  const bodyEl = overlay.querySelector('#manage-tags-body');

  function close() {
    document.removeEventListener('keydown', handleEsc);
    overlay.remove();
  }

  function handleEsc(e) {
    if (e.key === 'Escape') close();
  }
  document.addEventListener('keydown', handleEsc);
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  function render() {
    const allTags = getAllTagCounts(getItems());
    const filtered = search
      ? allTags.filter((t) => t.tag.toLowerCase().includes(search.toLowerCase()))
      : allTags;

    bodyEl.innerHTML = `
      <div class="manage-tags-toolbar">
        <input type="search" class="input" id="manage-tags-search" value="${escapeHtml(
          search
        )}" placeholder="Filter tags (${allTags.length} total)..." />
      </div>
      <div class="manage-tags-list">
        ${
          filtered.length === 0
            ? `<div class="empty-state">No tags found.</div>`
            : filtered
                .map(({ tag, count }) => {
                  const isEditing = editingTag === tag;
                  const isConfirmingDel = confirmDeleteTag === tag;
                  return `
                    <div class="manage-tag-row" data-tag="${escapeHtml(tag)}">
                      ${
                        isEditing
                          ? `<form class="manage-tag-edit-form">
                              <input type="text" class="input input-sm manage-tag-input" value="${escapeHtml(
                                tag
                              )}" required />
                              <span class="small merge-hint muted"></span>
                              <button type="submit" class="btn btn-sm btn-primary">Save</button>
                              <button type="button" class="btn btn-sm btn-secondary manage-cancel-btn">Cancel</button>
                            </form>`
                          : `<div class="manage-tag-info">
                              <span class="tag-chip">${escapeHtml(tag)}</span>
                              <span class="muted small">${count} ${count === 1 ? 'item' : 'items'}</span>
                            </div>
                            <div class="manage-tag-actions">
                              ${
                                isConfirmingDel
                                  ? `<span class="small danger-text">Delete from ${count} items?</span>
                                     <button type="button" class="btn btn-sm btn-danger manage-del-confirm">Yes, Delete</button>
                                     <button type="button" class="btn btn-sm btn-secondary manage-del-cancel">Cancel</button>`
                                  : `<button type="button" class="btn btn-sm btn-secondary manage-rename-btn">Rename / Merge</button>
                                     <button type="button" class="btn btn-sm btn-danger-outline manage-del-btn">Delete</button>`
                              }
                            </div>`
                      }
                    </div>
                  `;
                })
                .join('')
        }
      </div>
    `;

    const searchInput = bodyEl.querySelector('#manage-tags-search');
    searchInput.addEventListener('input', (e) => {
      search = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const nextInput = bodyEl.querySelector('#manage-tags-search');
      nextInput.focus();
      nextInput.setSelectionRange(pos, pos);
    });

    bodyEl.querySelectorAll('.manage-tag-row').forEach((row) => {
      const tag = row.dataset.tag;

      const renameBtn = row.querySelector('.manage-rename-btn');
      if (renameBtn) {
        renameBtn.addEventListener('click', () => {
          editingTag = tag;
          confirmDeleteTag = null;
          render();
          const inp = bodyEl.querySelector('.manage-tag-input');
          if (inp) {
            inp.focus();
            inp.select();
          }
        });
      }

      const cancelBtn = row.querySelector('.manage-cancel-btn');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          editingTag = null;
          render();
        });
      }

      const editForm = row.querySelector('.manage-tag-edit-form');
      if (editForm) {
        const inp = editForm.querySelector('.manage-tag-input');
        const hint = editForm.querySelector('.merge-hint');

        const updateHint = () => {
          const val = inp.value.trim();
          const willMerge =
            val &&
            val.toLowerCase() !== tag.toLowerCase() &&
            allTags.some((t) => t.tag.toLowerCase() === val.toLowerCase());
          hint.textContent = willMerge ? `Will merge into existing "${val}"` : '';
        };
        inp.addEventListener('input', updateHint);

        editForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const nextName = inp.value.trim();
          if (!nextName || nextName === tag) {
            editingTag = null;
            render();
            return;
          }
          try {
            const res = await api.renameTag(tag, nextName);
            onItemsReplaced(res.items, tag, nextName);
            editingTag = null;
            showToast(`Updated tag "${tag}" → "${nextName}" (${res.updatedCount} items)`, 'success');
            render();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }

      const delBtn = row.querySelector('.manage-del-btn');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          confirmDeleteTag = tag;
          editingTag = null;
          render();
        });
      }

      const delCancel = row.querySelector('.manage-del-cancel');
      if (delCancel) {
        delCancel.addEventListener('click', () => {
          confirmDeleteTag = null;
          render();
        });
      }

      const delConfirm = row.querySelector('.manage-del-confirm');
      if (delConfirm) {
        delConfirm.addEventListener('click', async () => {
          try {
            const res = await api.deleteTag(tag);
            onItemsReplaced(res.items, tag, null);
            confirmDeleteTag = null;
            showToast(`Deleted tag "${tag}" from ${res.updatedCount} items`, 'success');
            render();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    });
  }

  render();
}
