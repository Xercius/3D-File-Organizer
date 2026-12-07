import { api } from './api.js';
import { createTagInput } from './tag-input.js';
import { resolveCanonicalTag } from './tags.js';
import { escapeHtml, showToast } from './utils.js';

/**
 * Open a modal to bulk-add or bulk-remove tags across selected items.
 */
export function openBulkTagModal({ mode, selectedItems, getExistingTags, onApplied }) {
  if (!Array.isArray(selectedItems) || selectedItems.length === 0) return;

  const isAdd = mode === 'add';
  const ids = selectedItems.map((it) => it.id);
  const countLabel = `${selectedItems.length} ${selectedItems.length === 1 ? 'model' : 'models'}`;

  const host = document.getElementById('modal-host');
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  // Aggregate tags present across selected items for Remove mode
  const tagMap = new Map();
  for (const item of selectedItems) {
    for (const tag of item.tags || []) {
      const key = tag.toLowerCase();
      if (!tagMap.has(key)) {
        tagMap.set(key, { tag, count: 0 });
      }
      tagMap.get(key).count++;
    }
  }
  const presentTags = [...tagMap.values()].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' });
  });

  overlay.innerHTML = `
    <div class="modal modal-md" role="dialog" aria-modal="true" aria-label="${
      isAdd ? 'Add Tags to Selected Models' : 'Remove Tags from Selected Models'
    }">
      <div class="modal-header">
        <div>
          <h2>${isAdd ? `Add Tags to ${countLabel}` : `Remove Tags from ${countLabel}`}</h2>
          <p class="modal-subtitle">
            ${
              isAdd
                ? 'Choose or create one or more tags to add to all selected models.'
                : 'Click the tags you want to remove from all selected models.'
            }
          </p>
        </div>
        <button type="button" class="btn-icon modal-close" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <form id="bulk-tag-form" class="add-item-form">
          ${
            isAdd
              ? `<div class="form-group">
                  <label>Tags to Add</label>
                  <div id="bulk-add-tags-input"></div>
                  <small class="muted">Press Enter or comma to add multiple tags. Existing tags on each model are preserved.</small>
                </div>`
              : `<div class="form-group">
                  <label>Tags Present on Selected Models</label>
                  ${
                    presentTags.length === 0
                      ? `<div class="empty-state small">None of the selected models currently have any tags.</div>`
                      : `<div class="bulk-remove-chips" id="bulk-remove-chips">
                          ${presentTags
                            .map(
                              (entry) => `
                            <button
                              type="button"
                              class="bulk-remove-chip"
                              data-tag="${escapeHtml(entry.tag)}"
                              title="Click to mark '${escapeHtml(entry.tag)}' for removal"
                            >
                              <span>${escapeHtml(entry.tag)}</span>
                              <span class="bulk-remove-chip-count">${entry.count}</span>
                            </button>
                          `
                            )
                            .join('')}
                        </div>`
                  }
                </div>`
          }

          <div class="modal-footer-actions">
            <button type="button" class="btn btn-secondary" id="bulk-tag-cancel">Cancel</button>
            <button type="submit" class="btn ${isAdd ? 'btn-primary' : 'btn-danger'}" id="bulk-tag-submit" ${
              !isAdd ? 'disabled' : ''
            }>
              ${isAdd ? 'Add Tags' : 'Remove Selected Tags'}
            </button>
          </div>
        </form>
      </div>
    </div>
  `;

  host.innerHTML = '';
  host.appendChild(overlay);

  let isBusy = false;
  let tagWidget = null;
  const tagsToRemove = new Set();

  function close() {
    if (isBusy) return;
    document.removeEventListener('keydown', onEsc);
    overlay.remove();
  }

  function onEsc(e) {
    if (e.key === 'Escape') close();
  }

  document.addEventListener('keydown', onEsc);
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.querySelector('#bulk-tag-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  const submitBtn = overlay.querySelector('#bulk-tag-submit');

  if (isAdd) {
    tagWidget = createTagInput({
      container: overlay.querySelector('#bulk-add-tags-input'),
      getExistingTags,
      initialTags: [],
      placeholder: 'Add tags (e.g. Door, Wall, Corner)...'
    });
    tagWidget.focus();
  } else {
    overlay.querySelectorAll('.bulk-remove-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const tag = chip.dataset.tag;
        if (tagsToRemove.has(tag)) {
          tagsToRemove.delete(tag);
          chip.classList.remove('selected');
        } else {
          tagsToRemove.add(tag);
          chip.classList.add('selected');
        }
        submitBtn.disabled = tagsToRemove.size === 0 || isBusy;
        submitBtn.textContent =
          tagsToRemove.size > 0
            ? `Remove ${tagsToRemove.size} ${tagsToRemove.size === 1 ? 'Tag' : 'Tags'}`
            : 'Remove Selected Tags';
      });
    });
  }

  overlay.querySelector('#bulk-tag-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isBusy) return;

    let payload;
    if (isAdd) {
      const tags = tagWidget.getTags();
      const rawInput = overlay.querySelector('#bulk-add-tags-input .tag-text-input')?.value?.trim();
      if (rawInput) {
        const canonical = resolveCanonicalTag(rawInput, getExistingTags());
        if (canonical && !tags.some((t) => t.toLowerCase() === canonical.toLowerCase())) {
          tags.push(canonical);
        }
      }
      if (tags.length === 0) {
        showToast('Enter at least one tag to add', 'error');
        return;
      }
      payload = { ids, addTags: tags };
    } else {
      if (tagsToRemove.size === 0) return;
      payload = { ids, removeTags: [...tagsToRemove] };
    }

    isBusy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Applying...';

    try {
      const res = await api.bulkUpdateTags(payload);
      onApplied(res.items || []);
      const verb = isAdd ? 'Added tags to' : 'Removed tags from';
      showToast(
        `${verb} ${res.updatedCount} ${res.updatedCount === 1 ? 'model' : 'models'}`,
        'success'
      );
      isBusy = false;
      close();
    } catch (err) {
      showToast(err.message, 'error');
      isBusy = false;
      submitBtn.disabled = false;
      submitBtn.textContent = isAdd ? 'Add Tags' : 'Remove Selected Tags';
    }
  });
}
