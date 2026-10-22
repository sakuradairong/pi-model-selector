export interface SelectorLayout {
  width: number;
  height: number;
  canInteract: boolean;
  listRows: number;
  detailsRows: number;
  metaWidth: number;
}

/** Shared by the overlay options and the view, so cropping is never the layout policy. */
export function panelSize(columns: number, rows: number): { width: number; height: number } {
  const width = Math.max(1, Math.floor(columns));
  const height = Math.max(1, Math.floor(rows));
  return {
    width: width < 60 ? width : Math.min(96, width - 4),
    height: Math.max(1, Math.min(18, height >= 10 ? height - 2 : height)),
  };
}

export function computeLayout(
  width: number,
  terminalRows: number,
  detailsOpen = false,
): SelectorLayout {
  const height = panelSize(width, terminalRows).height;
  const safeWidth = Math.max(1, Math.floor(width));
  const canInteract = safeWidth >= 44 && height >= 8;
  const detailsRows = canInteract && detailsOpen && height >= 12 ? 2 : 0;
  let metaWidth = 0;
  if (safeWidth >= 80) metaWidth = 24;
  else if (safeWidth >= 60) metaWidth = 10;
  return {
    width: safeWidth,
    height,
    canInteract,
    listRows: canInteract ? height - 7 - detailsRows : 0,
    detailsRows,
    metaWidth,
  };
}

/** Half-open range; no arrow/scroll-info rows are taken away from the list. */
export function visibleWindow(
  total: number,
  selectedIndex: number,
  rows: number,
): { start: number; end: number } {
  const count = Math.max(0, Math.min(total, rows));
  if (count === 0) return { start: 0, end: 0 };
  const index = Math.max(0, Math.min(total - 1, selectedIndex));
  const start = Math.max(0, Math.min(total - count, index - Math.floor(count / 2)));
  return { start, end: start + count };
}
