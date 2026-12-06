const STORAGE_KEY = 'loot-forge-column-widths-v1';
const MIN_WIDTH = 48;
const MAX_WIDTH = 1200;
const KEYBOARD_STEP = 16;

export function enableColumnResize(table, resetButton) {
  const scrollContainer = table.parentElement;
  const group = document.createElement('colgroup');
  const columns = Array.from(table.tHead.rows[0].cells, (header) => {
    const col = document.createElement('col');
    group.append(col);
    return { header, col, key: header.dataset.sort || 'actions' };
  });
  table.insertBefore(group, table.tHead);

  let widths;
  let totalWidth;
  let drag;

  function measureWidths() {
    return Object.fromEntries(columns.map(({ header, key }) => [key, Math.round(header.getBoundingClientRect().width)]));
  }

  function updateHandle(column, width) {
    column.handle?.setAttribute('aria-valuenow', width);
  }

  function setWidths(nextWidths) {
    widths = nextWidths;
    totalWidth = 0;
    for (const column of columns) {
      const width = widths[column.key];
      column.col.style.width = width + 'px';
      updateHandle(column, width);
      totalWidth += width;
    }
    table.style.width = totalWidth + 'px';
    table.classList.add('has-column-widths');
    resetButton.disabled = false;
  }

  function resizeColumn(column, desiredWidth, startingWidth) {
    const width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, desiredWidth));
    if (width === (widths?.[column.key] ?? startingWidth)) return false;
    if (!widths) setWidths(measureWidths());
    totalWidth += width - widths[column.key];
    widths[column.key] = width;
    column.col.style.width = width + 'px';
    table.style.width = totalWidth + 'px';
    updateHandle(column, width);
    return true;
  }

  function saveWidths() {
    try {
      if (widths) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(widths));
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Resizing still works if browser preferences can't be saved.
    }
  }

  function resetWidths() {
    widths = undefined;
    table.classList.remove('has-column-widths');
    table.style.removeProperty('width');
    for (const { col } of columns) col.style.removeProperty('width');
    resetButton.disabled = true;
    saveWidths();
    const measured = measureWidths();
    for (const column of columns) updateHandle(column, measured[column.key]);
  }

  for (const column of columns) {
    const { header, key } = column;
    if (!header.dataset.sort) continue;
    const label = document.createElement('span');
    label.className = 'column-label';
    label.textContent = header.textContent.trim();
    label.title = label.textContent;
    header.setAttribute('aria-label', label.textContent);

    const handle = document.createElement('span');
    handle.className = 'column-resize-handle';
    handle.title = 'Drag to resize ' + label.textContent;
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-label', 'Resize ' + label.textContent);
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-valuemin', MIN_WIDTH);
    handle.setAttribute('aria-valuemax', MAX_WIDTH);
    column.handle = handle;
    header.replaceChildren(label, handle);

    const columnWidth = () => widths?.[key] ?? Math.round(header.getBoundingClientRect().width);
    handle.addEventListener('focus', () => updateHandle(column, columnWidth()));
    handle.addEventListener('pointerdown', (event) => {
      if (drag || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(event.pointerId);
      drag = {
        pointerId: event.pointerId,
        x: event.clientX + scrollContainer.scrollLeft,
        width: columnWidth(),
        changed: false,
      };
    });
    handle.addEventListener('pointermove', (event) => {
      if (event.pointerId !== drag?.pointerId) return;
      const distance = Math.round(event.clientX + scrollContainer.scrollLeft - drag.x);
      if (!distance && !drag.changed) return;
      if (resizeColumn(column, drag.width + distance, drag.width)) drag.changed = true;
    });
    handle.addEventListener('lostpointercapture', (event) => {
      if (event.pointerId !== drag?.pointerId) return;
      if (drag.changed) saveWidths();
      drag = undefined;
    });
    handle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const width = columnWidth();
      const step = event.key === 'ArrowRight' ? KEYBOARD_STEP : -KEYBOARD_STEP;
      if (resizeColumn(column, width + step, width)) saveWidths();
    });
  }

  resetButton.addEventListener('click', resetWidths);
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
    if (saved && columns.every(({ key }) => Number.isInteger(saved[key]) && saved[key] > 0 && saved[key] <= MAX_WIDTH)) {
      setWidths(saved);
    }
  } catch {
    // Keep the automatic layout when saved preferences can't be read.
  }
  if (!widths) {
    const measured = measureWidths();
    for (const column of columns) updateHandle(column, measured[column.key]);
  }
}
