import { findSimilarTags, resolveCanonicalTag } from './tags.js';
import { escapeHtml } from './utils.js';

/**
 * Reusable Tag Input widget with live autocomplete and near-duplicate warnings.
 */
export function createTagInput({
  container,
  getExistingTags,
  initialTags = [],
  onChange = () => {},
  placeholder = 'Add tag (e.g. Hall of Heroes, Gnome, Druid)...'
}) {
  let tags = [...initialTags];
  let activeIndex = -1;
  let suggestions = [];

  container.innerHTML = `
    <div class="tag-input-box">
      <div class="tag-pills"></div>
      <div class="tag-input-wrap">
        <input type="text" class="tag-text-input" placeholder="${escapeHtml(placeholder)}" autocomplete="off" />
      </div>
      <div class="tag-dropdown hidden"></div>
    </div>
  `;

  const box = container.querySelector('.tag-input-box');
  const pillsEl = container.querySelector('.tag-pills');
  const input = container.querySelector('.tag-text-input');
  const dropdown = container.querySelector('.tag-dropdown');

  function hasTag(tagName) {
    const lower = tagName.toLowerCase();
    return tags.some((t) => t.toLowerCase() === lower);
  }

  function addTag(rawTag) {
    const finalTag = resolveCanonicalTag(rawTag, getExistingTags());
    if (!finalTag) return;

    if (!hasTag(finalTag)) {
      tags = [...tags, finalTag];
      renderPills();
      onChange([...tags]);
    }
    input.value = '';
    closeDropdown();
  }

  function removeTag(index) {
    tags = tags.filter((_, i) => i !== index);
    renderPills();
    onChange([...tags]);
  }

  function renderPills() {
    pillsEl.innerHTML = '';
    tags.forEach((tag, idx) => {
      const pill = document.createElement('span');
      pill.className = `tag-pill${tag.toLowerCase() === 'printed' ? ' tag-printed' : ''}`;

      const label = document.createElement('span');
      label.textContent = tag;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag-pill-remove';
      btn.title = `Remove ${tag}`;
      btn.textContent = '×';
      btn.addEventListener('click', () => removeTag(idx));

      pill.appendChild(label);
      pill.appendChild(btn);
      pillsEl.appendChild(pill);
    });
  }

  function closeDropdown() {
    dropdown.classList.add('hidden');
    dropdown.innerHTML = '';
    suggestions = [];
    activeIndex = -1;
  }

  function renderDropdown() {
    const val = input.value.trim().replace(/\s+/g, ' ');
    const allTagEntries = getExistingTags(); // [{ tag, count }] or string[]
    const tagNames = allTagEntries.map((e) => (typeof e === 'string' ? e : e.tag));
    const countMap = new Map(
      allTagEntries.map((e) =>
        typeof e === 'string' ? [e.toLowerCase(), null] : [e.tag.toLowerCase(), e.count]
      )
    );

    const available = tagNames.filter((t) => !hasTag(t));
    if (!val) {
      // Show top unused tags on focus if any
      const top = available.slice(0, 8);
      if (top.length === 0) {
        closeDropdown();
        return;
      }
      suggestions = top.map((t) => ({ type: 'existing', tag: t, count: countMap.get(t.toLowerCase()) }));
    } else {
      const lowerVal = val.toLowerCase();
      const { exactMatch, similarMatches } = findSimilarTags(val, tagNames);

      const filtered = available.filter(
        (t) =>
          t.toLowerCase().includes(lowerVal) &&
          !similarMatches.some((s) => s.toLowerCase() === t.toLowerCase())
      );

      filtered.sort((a, b) => {
        const aStarts = a.toLowerCase().startsWith(lowerVal) ? 0 : 1;
        const bStarts = b.toLowerCase().startsWith(lowerVal) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.localeCompare(b, undefined, { sensitivity: 'base' });
      });

      suggestions = [];

      // Surface near-duplicate warnings prominently first
      for (const sim of similarMatches) {
        if (!hasTag(sim)) {
          suggestions.push({
            type: 'similar',
            tag: sim,
            count: countMap.get(sim.toLowerCase())
          });
        }
      }

      for (const match of filtered.slice(0, 8)) {
        suggestions.push({
          type: 'existing',
          tag: match,
          count: countMap.get(match.toLowerCase())
        });
      }

      if (!exactMatch && !hasTag(val)) {
        suggestions.push({
          type: 'create',
          tag: val,
          hasSimilarWarning: similarMatches.length > 0
        });
      }
    }

    if (suggestions.length === 0) {
      closeDropdown();
      return;
    }

    if (activeIndex >= suggestions.length) activeIndex = suggestions.length - 1;
    if (activeIndex < 0) activeIndex = 0;

    dropdown.innerHTML = '';
    suggestions.forEach((item, idx) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `tag-option${idx === activeIndex ? ' active' : ''}${
        item.type === 'similar' ? ' tag-option-similar' : ''
      }`;

      if (item.type === 'similar') {
        row.innerHTML = `
          <span class="tag-option-badge warn">Similar exists</span>
          <span class="tag-option-label">Use <strong>${escapeHtml(item.tag)}</strong></span>
          ${item.count !== null && item.count !== undefined ? `<span class="tag-option-count">${item.count}</span>` : ''}
        `;
      } else if (item.type === 'create') {
        row.innerHTML = `
          <span class="tag-option-badge create">+ New</span>
          <span class="tag-option-label">Create "<strong>${escapeHtml(item.tag)}</strong>"${
            item.hasSimilarWarning ? ' <small class="muted">(new distinct tag)</small>' : ''
          }</span>
        `;
      } else {
        row.innerHTML = `
          <span class="tag-option-label">${escapeHtml(item.tag)}</span>
          ${item.count !== null && item.count !== undefined ? `<span class="tag-option-count">${item.count}</span>` : ''}
        `;
      }

      row.addEventListener('mousedown', (e) => {
        e.preventDefault();
        addTag(item.tag);
        input.focus();
      });
      dropdown.appendChild(row);
    });

    dropdown.classList.remove('hidden');
  }

  input.addEventListener('focus', () => {
    activeIndex = 0;
    renderDropdown();
  });

  input.addEventListener('input', () => {
    activeIndex = 0;
    renderDropdown();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      if (suggestions.length > 0) {
        e.preventDefault();
        activeIndex = (activeIndex + 1) % suggestions.length;
        renderDropdown();
      }
    } else if (e.key === 'ArrowUp') {
      if (suggestions.length > 0) {
        e.preventDefault();
        activeIndex = (activeIndex - 1 + suggestions.length) % suggestions.length;
        renderDropdown();
      }
    } else if (e.key === 'Enter' || e.key === ',') {
      if (input.value.trim()) {
        e.preventDefault();
        const chosen = suggestions[activeIndex];
        if (chosen) {
          addTag(chosen.tag);
        } else {
          addTag(input.value);
        }
      } else if (
        e.key === 'Enter' &&
        !dropdown.classList.contains('hidden') &&
        suggestions[activeIndex]
      ) {
        e.preventDefault();
        addTag(suggestions[activeIndex].tag);
      }
    } else if (e.key === 'Escape') {
      closeDropdown();
    } else if (e.key === 'Backspace' && !input.value && tags.length > 0) {
      removeTag(tags.length - 1);
    }
  });

  input.addEventListener('blur', () => {
    setTimeout(closeDropdown, 120);
  });

  box.addEventListener('click', (e) => {
    if (e.target === box || e.target === pillsEl) {
      input.focus();
    }
  });

  renderPills();

  return {
    getTags() {
      return [...tags];
    },
    setTags(nextTags) {
      tags = [...nextTags];
      renderPills();
    },
    focus() {
      input.focus();
    }
  };
}
