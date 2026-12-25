import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  AlignCenter,
  AlignHorizontalDistributeCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalDistributeCenter,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Columns3,
  GripHorizontal,
  PanelLeft,
  PanelRight,
  Rows3,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  getPositioningContainer,
  useFloatingToolbarPlacement,
} from './ResizableImage';

export type TableAlign = 'left' | 'center' | 'right' | 'float-left' | 'float-right';
export type CellVerticalAlign = 'top' | 'middle' | 'bottom';

const tableDragPluginKey = new PluginKey<{ dropPos: number | null }>('tableDragReorder');

const MIN_TABLE_WIDTH = 180;
const MIN_TABLE_HEIGHT = 60;
const MIN_COL_PCT = 7;
const MIN_ROW_HEIGHT = 28;

type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

function normalizeTableAlign(raw: unknown): TableAlign {
  if (
    raw === 'left' ||
    raw === 'center' ||
    raw === 'right' ||
    raw === 'float-left' ||
    raw === 'float-right'
  ) {
    return raw;
  }
  return 'left';
}

function equalColWidths(count: number): number[] {
  if (count <= 0) return [];
  const pct = 100 / count;
  return Array.from({ length: count }, () => pct);
}

function normalizeColWidths(raw: number[] | null | undefined, colCount: number): number[] {
  if (colCount <= 0) return [];
  if (!Array.isArray(raw) || raw.length !== colCount) {
    return equalColWidths(colCount);
  }
  const clean = raw.map((v) => (Number.isFinite(v) && v > 0 ? v : 100 / colCount));
  const sum = clean.reduce((a, b) => a + b, 0);
  if (sum <= 0) return equalColWidths(colCount);
  return clean.map((v) => (v / sum) * 100);
}

const ResizableTableNodeView: React.FC<NodeViewProps> = ({
  node,
  selected,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
}) => {
  const storedWidth = typeof node.attrs.width === 'number' ? node.attrs.width : null;
  const storedHeight = typeof node.attrs.height === 'number' ? node.attrs.height : null;
  const storedColWidths = Array.isArray(node.attrs.colWidths)
    ? (node.attrs.colWidths as number[])
    : null;
  const align = normalizeTableAlign(node.attrs.align);

  const colCount = useMemo(() => {
    let maxCols = 0;
    node.forEach((row) => {
      let c = 0;
      row.forEach((cell) => {
        const span = typeof cell.attrs.colspan === 'number' ? cell.attrs.colspan : 1;
        c += span;
      });
      if (c > maxCols) maxCols = c;
    });
    return Math.max(1, maxCols);
  }, [node]);

  const rowCount = node.childCount;

  const frameRef = useRef<HTMLDivElement | null>(null);
  const tableWrapperRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const activePointerCleanupRef = useRef<(() => void) | null>(null);

  const [liveWidth, setLiveWidth] = useState<number | null>(storedWidth);
  const [liveHeight, setLiveHeight] = useState<number | null>(storedHeight);
  const [liveColWidths, setLiveColWidths] = useState<number[]>(() =>
    normalizeColWidths(storedColWidths, colCount)
  );
  const [rowDividerYs, setRowDividerYs] = useState<number[]>([]);
  const [isResizing, setIsResizing] = useState(false);
  const [isResizingInner, setIsResizingInner] = useState(false);
  const [activeColIdx, setActiveColIdx] = useState<number | null>(null);
  const [activeRowIdx, setActiveRowIdx] = useState<number | null>(null);
  const [isDraggingBlock, setIsDraggingBlock] = useState(false);
  const [isFocusedInside, setIsFocusedInside] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activePointerCleanupRef.current?.();
      activePointerCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isResizing) {
      setLiveWidth(storedWidth);
      setLiveHeight(storedHeight);
    }
  }, [storedWidth, storedHeight, isResizing]);

  useEffect(() => {
    if (!isResizingInner) {
      setLiveColWidths(normalizeColWidths(storedColWidths, colCount));
    }
  }, [storedColWidths, colCount, isResizingInner]);

  // Sync <colgroup> directly onto the real <table> element so columns always fill 100% of table width
  useLayoutEffect(() => {
    const wrapper = tableWrapperRef.current;
    if (!wrapper) return;
    const tableEl = wrapper.querySelector('table');
    if (!tableEl) return;

    let colgroup = tableEl.querySelector<HTMLTableColElement>('colgroup[data-giorno-colgroup="true"]');
    if (!colgroup) {
      colgroup = document.createElement('colgroup');
      colgroup.setAttribute('data-giorno-colgroup', 'true');
      tableEl.insertBefore(colgroup, tableEl.firstChild);
    }

    const widths = normalizeColWidths(liveColWidths, colCount);
    while (colgroup.children.length > widths.length) {
      colgroup.removeChild(colgroup.lastChild!);
    }
    while (colgroup.children.length < widths.length) {
      colgroup.appendChild(document.createElement('col'));
    }
    widths.forEach((pct, idx) => {
      const colEl = colgroup!.children[idx] as HTMLElement;
      colEl.style.width = `${pct.toFixed(3)}%`;
    });
  }, [liveColWidths, colCount]);

  // Measure live row bottom offsets for interactive row-height resize handles
  const measureRowDividers = useCallback(() => {
    if (!mountedRef.current) return;
    const wrapper = tableWrapperRef.current;
    if (!wrapper) return;
    const tableEl = wrapper.querySelector('table');
    const rows = Array.from(
      (tableEl || wrapper).querySelectorAll<HTMLTableRowElement>('tr')
    );
    if (rows.length === 0) {
      setRowDividerYs([]);
      return;
    }
    const wrapperRect = wrapper.getBoundingClientRect();
    const ys = rows.map((tr) => {
      const r = tr.getBoundingClientRect();
      return Math.round(r.bottom - wrapperRect.top);
    });
    setRowDividerYs((prev) =>
      prev.length === ys.length && prev.every((v, i) => Math.abs(v - ys[i]) <= 1) ? prev : ys
    );
  }, []);

  useEffect(() => {
    const wrapper = tableWrapperRef.current;
    if (!wrapper) return;
    const ro = new ResizeObserver(() => measureRowDividers());
    ro.observe(wrapper);
    const tableEl = wrapper.querySelector('table');
    if (tableEl) ro.observe(tableEl);
    return () => {
      ro.disconnect();
    };
  }, [measureRowDividers]);

  useEffect(() => {
    const raf = requestAnimationFrame(measureRowDividers);
    return () => cancelAnimationFrame(raf);
  }, [measureRowDividers, rowCount, colCount, liveWidth, liveHeight, liveColWidths]);

  // Track whether editor selection is currently actively focused inside this table (click/tap only, never hover)
  useEffect(() => {
    const updateFocus = () => {
      if (editor.isDestroyed || typeof getPos !== 'function') {
        setIsFocusedInside(false);
        return;
      }
      const hasEditorFocus = Boolean(editor.isFocused || editor.view?.hasFocus?.());
      if (!hasEditorFocus) {
        setIsFocusedInside(false);
        return;
      }
      const pos = getPos();
      if (typeof pos !== 'number') {
        setIsFocusedInside(false);
        return;
      }
      const { from, to } = editor.state.selection;
      const end = pos + node.nodeSize;
      setIsFocusedInside(from >= pos && to <= end);
    };
    const handleBlur = (payload?: { event?: FocusEvent }) => {
      const nextTarget = (payload?.event?.relatedTarget as Element | null) || null;
      if (nextTarget && frameRef.current?.contains(nextTarget)) {
        return;
      }
      requestAnimationFrame(() => {
        if (!mountedRef.current || editor.isDestroyed) return;
        const active = document.activeElement;
        if (active && frameRef.current?.contains(active)) return;
        if (editor.isFocused || editor.view?.hasFocus?.()) {
          updateFocus();
          return;
        }
        setIsFocusedInside(false);
      });
    };
    updateFocus();
    editor.on('selectionUpdate', updateFocus);
    editor.on('focus', updateFocus);
    editor.on('blur', handleBlur);
    return () => {
      editor.off('selectionUpdate', updateFocus);
      editor.off('focus', updateFocus);
      editor.off('blur', handleBlur);
    };
  }, [editor, getPos, node.nodeSize]);

  const getContainerInnerWidth = (containerEl: HTMLElement): number => {
    const style = window.getComputedStyle(containerEl);
    const padL = parseFloat(style.paddingLeft) || 0;
    const padR = parseFloat(style.paddingRight) || 0;
    return Math.max(MIN_TABLE_WIDTH, Math.floor(containerEl.clientWidth - padL - padR));
  };

  // Drag the table vertically to reposition it above or below text/blocks (same animation as DateSectionBlock)
  const startBlockDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (isResizing || isResizingInner || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof getPos !== 'function' || editor.isDestroyed) return;
    const initialFromPos = getPos();
    if (typeof initialFromPos !== 'number') return;

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = null;

    setIsDraggingBlock(true);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';

    let currentDropPos: number | null = null;
    let cleanedUp = false;

    const getLiveTablePos = (): number | null => {
      if (editor.isDestroyed || typeof getPos !== 'function') return null;
      const livePos = getPos();
      if (typeof livePos !== 'number' || livePos < 0 || livePos >= editor.state.doc.content.size) {
        return null;
      }
      const liveNode = editor.state.doc.nodeAt(livePos);
      return liveNode && liveNode.type.name === 'table' ? livePos : null;
    };

    const computeDropPos = (clientY: number): number | null => {
      const liveFromPos = getLiveTablePos();
      if (liveFromPos === null) return null;
      const $livePos = editor.state.doc.resolve(liveFromPos);
      const parentDepth = $livePos.depth;
      const parentNode = $livePos.node(parentDepth);
      const parentStart = parentDepth === 0 ? 0 : $livePos.start(parentDepth);

      let offset = parentStart;
      for (let i = 0; i < parentNode.childCount; i++) {
        const child = parentNode.child(i);
        const dom = editor.view.nodeDOM(offset);
        if (dom instanceof HTMLElement) {
          const rect = dom.getBoundingClientRect();
          if (clientY < rect.top + rect.height / 2) {
            return offset;
          }
        }
        offset += child.nodeSize;
      }
      return parentStart + parentNode.content.size;
    };

    const onPointerMove = (moveEv: PointerEvent) => {
      if (editor.isDestroyed) return;
      const nextDropPos = computeDropPos(moveEv.clientY);
      if (nextDropPos !== null && nextDropPos !== currentDropPos) {
        currentDropPos = nextDropPos;
        editor.view.dispatch(
          editor.state.tr.setMeta(tableDragPluginKey, { dropPos: nextDropPos })
        );
      }
    };

    const cleanup = (clearDropMeta = false) => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (activePointerCleanupRef.current === unmountCleanup) {
        activePointerCleanupRef.current = null;
      }
      if (mountedRef.current) {
        setIsDraggingBlock(false);
      }
      if (clearDropMeta && !editor.isDestroyed) {
        editor.view.dispatch(editor.state.tr.setMeta(tableDragPluginKey, { dropPos: null }));
      }
    };

    const unmountCleanup = () => cleanup(true);
    activePointerCleanupRef.current = unmountCleanup;

    const onPointerCancel = () => {
      cleanup(true);
    };

    const onPointerUp = (upEv: PointerEvent) => {
      cleanup(false);
      if (editor.isDestroyed) return;
      const liveFromPos = getLiveTablePos();
      const doc = editor.state.doc;
      const draggedNode = liveFromPos !== null ? doc.nodeAt(liveFromPos) : null;
      const finalDropPos = computeDropPos(upEv.clientY) ?? currentDropPos;

      if (
        liveFromPos === null ||
        !draggedNode ||
        draggedNode.type.name !== 'table' ||
        finalDropPos === null ||
        finalDropPos < 0 ||
        finalDropPos > doc.content.size ||
        finalDropPos === liveFromPos ||
        finalDropPos === liveFromPos + draggedNode.nodeSize
      ) {
        editor.view.dispatch(editor.state.tr.setMeta(tableDragPluginKey, { dropPos: null }));
        return;
      }

      // Preserve nearest scrollable ancestor position so the viewport doesn't jump
      let scrollContainer: HTMLElement | null = editor.view.dom.parentElement;
      while (scrollContainer && scrollContainer !== document.body) {
        const style = window.getComputedStyle(scrollContainer);
        const overflowY = style.overflowY;
        if (
          (overflowY === 'auto' || overflowY === 'scroll') &&
          scrollContainer.scrollHeight > scrollContainer.clientHeight
        ) {
          break;
        }
        scrollContainer = scrollContainer.parentElement;
      }
      const prevScrollTop = scrollContainer ? scrollContainer.scrollTop : window.scrollY;

      let tr = editor.state.tr.setMeta(tableDragPluginKey, { dropPos: null });
      tr = tr.delete(liveFromPos, liveFromPos + draggedNode.nodeSize);
      const mappedTarget = tr.mapping.map(finalDropPos);
      tr = tr.insert(mappedTarget, draggedNode);
      const selPos = Math.min(mappedTarget + 1, tr.doc.content.size);
      tr = tr.setSelection(TextSelection.near(tr.doc.resolve(selPos), 1));
      editor.view.dispatch(tr);

      if (scrollContainer && scrollContainer !== document.body) {
        scrollContainer.scrollTop = prevScrollTop;
      } else {
        window.scrollTo({ top: prevScrollTop });
      }
      window.requestAnimationFrame(() => {
        if (!mountedRef.current || editor.isDestroyed) return;
        if (scrollContainer && scrollContainer !== document.body) {
          scrollContainer.scrollTop = prevScrollTop;
        }
        if (mappedTarget <= editor.state.doc.content.size) {
          const droppedDom = editor.view.nodeDOM(mappedTarget);
          if (droppedDom instanceof HTMLElement) {
            droppedDom.scrollIntoView({ block: 'nearest' });
          }
        }
      });
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  };

  // Drag vertical divider between column `colIdx` and `colIdx + 1`
  const startColResize = (colIdx: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const wrapper = tableWrapperRef.current;
    if (!wrapper) return;
    const tableWidth = wrapper.getBoundingClientRect().width;
    if (tableWidth <= 0) return;

    const startClientX = e.clientX;
    const startWidths = normalizeColWidths(liveColWidths, colCount);
    if (colIdx < 0 || colIdx + 1 >= startWidths.length) return;
    const pairSum = startWidths[colIdx] + startWidths[colIdx + 1];
    const minPct = Math.min(MIN_COL_PCT, pairSum / 3);

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = null;

    setIsResizingInner(true);
    setActiveColIdx(colIdx);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    let latestWidths = [...startWidths];
    let cleanedUp = false;

    const onMove = (ev: PointerEvent) => {
      const deltaPct = ((ev.clientX - startClientX) / tableWidth) * 100;
      const nextLeft = Math.max(minPct, Math.min(pairSum - minPct, startWidths[colIdx] + deltaPct));
      const nextRight = pairSum - nextLeft;
      latestWidths = [...startWidths];
      latestWidths[colIdx] = Number(nextLeft.toFixed(2));
      latestWidths[colIdx + 1] = Number(nextRight.toFixed(2));
      if (mountedRef.current) {
        setLiveColWidths(latestWidths);
      }
    };

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (activePointerCleanupRef.current === cleanup) {
        activePointerCleanupRef.current = null;
      }
      if (mountedRef.current) {
        setIsResizingInner(false);
        setActiveColIdx(null);
      }
    };

    const onCancel = () => {
      cleanup();
      if (mountedRef.current) {
        setLiveColWidths(normalizeColWidths(storedColWidths, colCount));
      }
    };

    const onUp = () => {
      cleanup();
      if (mountedRef.current && !editor.isDestroyed) {
        updateAttributes({ colWidths: latestWidths });
      }
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  // Drag horizontal divider at the bottom of row `rowIdx` (same smooth live resize as column resize)
  const startRowResize = (rowIdx: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const wrapper = tableWrapperRef.current;
    if (!wrapper) return;
    const tableEl = wrapper.querySelector('table');
    const rows = Array.from(
      (tableEl || wrapper).querySelectorAll<HTMLTableRowElement>('tr')
    );
    const rowEl = rows[rowIdx];
    if (!rowEl) return;

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = null;

    const startClientY = e.clientY;
    const startHeight = Math.round(rowEl.getBoundingClientRect().height);
    const prevRowInlineHeight = rowEl.style.height;
    setIsResizingInner(true);
    setActiveRowIdx(rowIdx);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    let latestHeight = startHeight;
    let cleanedUp = false;

    const onMove = (ev: PointerEvent) => {
      latestHeight = Math.round(Math.max(MIN_ROW_HEIGHT, startHeight + (ev.clientY - startClientY)));
      rowEl.style.height = `${latestHeight}px`;
      measureRowDividers();
    };

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (activePointerCleanupRef.current === cleanup) {
        activePointerCleanupRef.current = null;
      }
      if (mountedRef.current) {
        setIsResizingInner(false);
        setActiveRowIdx(null);
      }
    };

    const onCancel = () => {
      cleanup();
      rowEl.style.height = prevRowInlineHeight;
      requestAnimationFrame(measureRowDividers);
    };

    const onUp = () => {
      cleanup();

      if (!editor.isDestroyed && typeof getPos === 'function') {
        const tablePos = getPos();
        if (
          typeof tablePos === 'number' &&
          tablePos >= 0 &&
          tablePos < editor.state.doc.content.size
        ) {
          const liveTable = editor.state.doc.nodeAt(tablePos);
          if (liveTable && liveTable.type.name === 'table' && rowIdx >= 0 && rowIdx < liveTable.childCount) {
            let rowOffset = tablePos + 1;
            for (let i = 0; i < liveTable.childCount; i++) {
              const child = liveTable.child(i);
              if (i === rowIdx) {
                const tr = editor.state.tr.setNodeMarkup(rowOffset, undefined, {
                  ...child.attrs,
                  height: latestHeight,
                });
                editor.view.dispatch(tr);
                break;
              }
              rowOffset += child.nodeSize;
            }
          }
        }
      }
      requestAnimationFrame(measureRowDividers);
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  // Equalize all column widths across current table width
  const handleEqualizeColumns = () => {
    const eq = equalColWidths(colCount);
    setLiveColWidths(eq);
    updateAttributes({ colWidths: null });
  };

  // Equalize all row heights cleanly (distributes fixed table height if set, or resets to balanced auto height)
  const handleEqualizeRows = () => {
    if (editor.isDestroyed || typeof getPos !== 'function') return;
    const tablePos = getPos();
    if (typeof tablePos !== 'number' || tablePos < 0 || tablePos >= editor.state.doc.content.size) {
      return;
    }
    const liveTable = editor.state.doc.nodeAt(tablePos);
    if (!liveTable || liveTable.type.name !== 'table' || liveTable.childCount === 0) return;

    const targetRowHeight =
      liveHeight && liveTable.childCount > 0
        ? Math.max(MIN_ROW_HEIGHT, Math.round(liveHeight / liveTable.childCount))
        : null;

    let tr = editor.state.tr;
    let rowOffset = tablePos + 1;
    for (let i = 0; i < liveTable.childCount; i++) {
      const child = liveTable.child(i);
      tr = tr.setNodeMarkup(rowOffset, undefined, {
        ...child.attrs,
        height: targetRowHeight,
      });
      rowOffset += child.nodeSize;
    }
    editor.view.dispatch(tr);
    requestAnimationFrame(measureRowDividers);
  };

  const startResize = (dir: ResizeDirection, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const frameEl = frameRef.current;
    const containerEl = getPositioningContainer(frameEl);
    if (!frameEl) return;

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = null;

    const rect = frameEl.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initW = Math.round(rect.width);
    const initH = Math.round(rect.height);
    const innerW = containerEl ? getContainerInnerWidth(containerEl) : 800;

    const resizeE = dir.includes('e');
    const resizeW = dir.includes('w');
    const resizeS = dir.includes('s');
    const resizeN = dir.includes('n');

    setIsResizing(true);
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    let latestW = initW;
    let latestH: number | null = liveHeight;
    let cleanedUp = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;

      if (resizeE) {
        latestW = Math.round(Math.min(innerW, Math.max(MIN_TABLE_WIDTH, initW + dx)));
        if (mountedRef.current) setLiveWidth(latestW);
      } else if (resizeW) {
        latestW = Math.round(Math.min(innerW, Math.max(MIN_TABLE_WIDTH, initW - dx)));
        if (mountedRef.current) setLiveWidth(latestW);
      }

      if (resizeS) {
        latestH = Math.round(Math.max(MIN_TABLE_HEIGHT, initH + dy));
        if (mountedRef.current) setLiveHeight(latestH);
      } else if (resizeN) {
        latestH = Math.round(Math.max(MIN_TABLE_HEIGHT, initH - dy));
        if (mountedRef.current) setLiveHeight(latestH);
      }
    };

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.body.style.userSelect = prevUserSelect;
      if (activePointerCleanupRef.current === cleanup) {
        activePointerCleanupRef.current = null;
      }
      if (mountedRef.current) {
        setIsResizing(false);
      }
    };

    const onCancel = () => {
      cleanup();
      if (mountedRef.current) {
        setLiveWidth(storedWidth);
        setLiveHeight(storedHeight);
      }
    };

    const onUp = () => {
      cleanup();
      if (mountedRef.current && !editor.isDestroyed) {
        const attrs: Record<string, unknown> = { width: latestW };
        if (resizeS || resizeN) attrs.height = latestH;
        updateAttributes(attrs);
      }
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  // Ensure cursor is inside this table before running a ProseMirror table command
  const runTableCommand = (action: () => void) => {
    if (editor.isDestroyed) return;
    if (!isFocusedInside && typeof getPos === 'function') {
      const pos = getPos();
      if (typeof pos === 'number') {
        const innerPos = Math.min(pos + 3, editor.state.doc.content.size);
        editor.view.dispatch(
          editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(innerPos)))
        );
      }
    }
    action();
  };

  const hasHeaderRow = (() => {
    const firstRow = node.firstChild;
    if (!firstRow || firstRow.childCount === 0) return false;
    for (let i = 0; i < firstRow.childCount; i++) {
      if (firstRow.child(i).type.name === 'tableHeader') return true;
    }
    return false;
  })();

  const showControls =
    selected || isFocusedInside || isResizing || isResizingInner || isDraggingBlock;
  const activeAlignBtn = (target: TableAlign) =>
    `note-img-tb-btn ${align === target ? 'active' : ''}`;

  const { placement: toolbarPlacement } = useFloatingToolbarPlacement(
    frameRef,
    showControls,
    460,
    [align, liveWidth, liveHeight, rowCount]
  );

  // Cumulative percentages for column resize handles
  const colDividerLefts = useMemo(() => {
    const widths = normalizeColWidths(liveColWidths, colCount);
    const out: number[] = [];
    let acc = 0;
    for (let i = 0; i < widths.length - 1; i++) {
      acc += widths[i];
      out.push(acc);
    }
    return out;
  }, [liveColWidths, colCount]);

  const frameStyle: React.CSSProperties = {
    width: liveWidth
      ? `${liveWidth}px`
      : align === 'float-left' || align === 'float-right'
        ? '55%'
        : '100%',
    maxWidth: '100%',
  };

  return (
    <NodeViewWrapper
      className={`note-table-node align-${align} ${showControls ? 'is-selected' : ''} ${
        isResizing || isResizingInner ? 'is-resizing' : ''
      } ${isDraggingBlock ? 'is-dragging' : ''}`}
      data-align={align}
    >
      <div
        ref={frameRef}
        className="note-table-frame"
        style={frameStyle}
        onClick={(e) => {
          if (showControls || editor.isDestroyed || typeof getPos !== 'function') return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('.note-table-toolbar')) return;
          const pos = getPos();
          if (typeof pos === 'number') {
            const firstCellContentPos = Math.min(pos + 4, editor.state.doc.content.size);
            editor.commands.focus(firstCellContentPos, { scrollIntoView: false });
          }
        }}
      >
        {/* Floating toolbar at table height (reorder + alignment + row/col/equalize/delete controls) */}
        <div
          className={`note-table-toolbar note-image-toolbar ${showControls ? 'visible' : ''} ${
            toolbarPlacement.below ? 'toolbar-below' : ''
          } toolbar-align-${toolbarPlacement.align}`}
          contentEditable={false}
          onMouseDown={(e) => e.preventDefault()}
        >
          <span
            className="note-img-drag-grip"
            title="Tieni premuto e trascina per spostare la tabella sopra o sotto il testo"
            onPointerDown={startBlockDrag}
          >
            <GripHorizontal size={13} />
          </span>

          <span className="note-img-tb-sep" />

          <button
            type="button"
            className={activeAlignBtn('left')}
            title="Allinea a sinistra"
            onClick={() => updateAttributes({ align: 'left' })}
          >
            <AlignLeft size={12} />
          </button>
          <button
            type="button"
            className={activeAlignBtn('center')}
            title="Centra"
            onClick={() => updateAttributes({ align: 'center' })}
          >
            <AlignCenter size={12} />
          </button>
          <button
            type="button"
            className={activeAlignBtn('right')}
            title="Allinea a destra"
            onClick={() => updateAttributes({ align: 'right' })}
          >
            <AlignRight size={12} />
          </button>
          <button
            type="button"
            className={activeAlignBtn('float-left')}
            title="Affianca a sinistra (il testo scorre a destra)"
            onClick={() => updateAttributes({ align: 'float-left' })}
          >
            <PanelLeft size={12} />
          </button>
          <button
            type="button"
            className={activeAlignBtn('float-right')}
            title="Affianca a destra (il testo scorre a sinistra)"
            onClick={() => updateAttributes({ align: 'float-right' })}
          >
            <PanelRight size={12} />
          </button>

          <span className="note-img-tb-sep" />

          <button
            type="button"
            className="note-img-tb-btn"
            title="Aggiungi riga sopra"
            onClick={() => runTableCommand(() => editor.chain().focus().addRowBefore().run())}
          >
            <ArrowUpToLine size={12} />
          </button>
          <button
            type="button"
            className="note-img-tb-btn"
            title="Aggiungi riga sotto"
            onClick={() => runTableCommand(() => editor.chain().focus().addRowAfter().run())}
          >
            <ArrowDownToLine size={12} />
          </button>
          <button
            type="button"
            className="note-img-tb-btn"
            title="Aggiungi colonna a sinistra"
            onClick={() => runTableCommand(() => editor.chain().focus().addColumnBefore().run())}
          >
            <ArrowLeftToLine size={12} />
          </button>
          <button
            type="button"
            className="note-img-tb-btn"
            title="Aggiungi colonna a destra"
            onClick={() => runTableCommand(() => editor.chain().focus().addColumnAfter().run())}
          >
            <ArrowRightToLine size={12} />
          </button>
          <button
            type="button"
            className={`note-img-tb-btn ${hasHeaderRow ? 'active' : ''}`}
            title="Attiva/disattiva riga di intestazione"
            onClick={() => runTableCommand(() => editor.chain().focus().toggleHeaderRow().run())}
          >
            <Table2 size={12} />
          </button>

          <span className="note-img-tb-sep" />

          <button
            type="button"
            className="note-img-tb-btn"
            title="Rendi tutte le colonne della stessa larghezza"
            onClick={handleEqualizeColumns}
          >
            <AlignHorizontalDistributeCenter size={12} />
          </button>
          <button
            type="button"
            className="note-img-tb-btn"
            title="Rendi tutte le righe della stessa altezza"
            onClick={handleEqualizeRows}
          >
            <AlignVerticalDistributeCenter size={12} />
          </button>

          <span className="note-img-tb-sep" />

          <button
            type="button"
            className="note-img-tb-btn danger"
            title="Elimina riga corrente"
            onClick={() => runTableCommand(() => editor.chain().focus().deleteRow().run())}
          >
            <Rows3 size={12} />
          </button>
          <button
            type="button"
            className="note-img-tb-btn danger"
            title="Elimina colonna corrente"
            onClick={() => runTableCommand(() => editor.chain().focus().deleteColumn().run())}
          >
            <Columns3 size={12} />
          </button>
          <button
            type="button"
            className="note-img-tb-btn danger"
            title="Elimina tabella"
            onClick={() => deleteNode()}
          >
            <Trash2 size={12} />
          </button>
        </div>

        {/* Editable full-width table + interactive column & row resize dividers */}
        <div className="tableWrapper note-table-inner" ref={tableWrapperRef}>
          <NodeViewContent
            as="table"
            className="note-table-el"
            style={liveHeight ? { minHeight: `${liveHeight}px` } : undefined}
          />

          {/* Interactive column width resize dividers */}
          {colDividerLefts.map((leftPct, idx) => (
            <div
              key={`col-resizer-${idx}`}
              className={`note-table-col-resizer ${activeColIdx === idx ? 'is-active' : ''}`}
              contentEditable={false}
              style={{ left: `${leftPct}%` }}
              title="Trascina per regolare la larghezza della colonna"
              onPointerDown={(e) => startColResize(idx, e)}
            />
          ))}

          {/* Interactive row height resize dividers */}
          {rowDividerYs.map((topPx, rIdx) => (
            <div
              key={`row-resizer-${rIdx}`}
              className={`note-table-row-resizer ${activeRowIdx === rIdx ? 'is-active' : ''}`}
              contentEditable={false}
              style={{ top: `${topPx}px` }}
              title="Trascina per regolare l'altezza della riga"
              onPointerDown={(e) => startRowResize(rIdx, e)}
            />
          ))}
        </div>

        {/* 8-direction outer table resize handles */}
        {showControls && (
          <>
            <div
              className="note-image-resize-handle handle-left"
              contentEditable={false}
              title="Trascina per ridimensionare la tabella"
              onPointerDown={(e) => startResize('w', e)}
            />
            <div
              className="note-image-resize-handle handle-right"
              contentEditable={false}
              title="Trascina per ridimensionare la tabella"
              onPointerDown={(e) => startResize('e', e)}
            />
            <div
              className="note-textbox-resize-v handle-top"
              contentEditable={false}
              title="Trascina per ridimensionare la tabella in altezza"
              onPointerDown={(e) => startResize('n', e)}
            />
            <div
              className="note-textbox-resize-v handle-bottom"
              contentEditable={false}
              title="Trascina per ridimensionare la tabella in altezza"
              onPointerDown={(e) => startResize('s', e)}
            />
            <div
              className="note-image-resize-corner corner-tl"
              contentEditable={false}
              title="Trascina per ridimensionare la tabella"
              onPointerDown={(e) => startResize('nw', e)}
            />
            <div
              className="note-image-resize-corner corner-tr"
              contentEditable={false}
              title="Trascina per ridimensionare la tabella"
              onPointerDown={(e) => startResize('ne', e)}
            />
            <div
              className="note-image-resize-corner corner-bl"
              contentEditable={false}
              title="Trascina per ridimensionare la tabella"
              onPointerDown={(e) => startResize('sw', e)}
            />
            <div
              className="note-image-resize-corner corner-br"
              contentEditable={false}
              title="Trascina per ridimensionare la tabella"
              onPointerDown={(e) => startResize('se', e)}
            />
          </>
        )}
      </div>
    </NodeViewWrapper>
  );
};

export const ResizableTableRow = TableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      height: {
        default: null,
        parseHTML: (el) => {
          const h = el.getAttribute('data-row-height') || el.style.height;
          if (!h) return null;
          const n = parseInt(h, 10);
          return Number.isNaN(n) || n <= 0 ? null : n;
        },
        renderHTML: (attrs) =>
          typeof attrs.height === 'number' && attrs.height > 0
            ? { 'data-row-height': String(attrs.height), style: `height: ${attrs.height}px` }
            : {},
      },
    };
  },
});

const verticalAlignAttr = {
  default: 'top' as CellVerticalAlign,
  parseHTML: (el: HTMLElement) => {
    const v = el.getAttribute('data-valign') || el.style.verticalAlign;
    if (v === 'middle' || v === 'bottom' || v === 'top') return v;
    return 'top';
  },
  renderHTML: (attrs: Record<string, unknown>) => {
    const v = attrs.verticalAlign;
    if (v === 'middle' || v === 'bottom') {
      return { 'data-valign': v, style: `vertical-align: ${v}` };
    }
    return {};
  },
};

export const ResizableTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      verticalAlign: verticalAlignAttr,
    };
  },
});

export const ResizableTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      verticalAlign: verticalAlignAttr,
    };
  },
});

export const ResizableTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el) => {
          const w = el.getAttribute('data-width');
          if (!w) return null;
          const n = parseInt(w, 10);
          return Number.isNaN(n) ? null : n;
        },
        renderHTML: (attrs) => (attrs.width ? { 'data-width': String(attrs.width) } : {}),
      },
      height: {
        default: null,
        parseHTML: (el) => {
          const h = el.getAttribute('data-height');
          if (!h) return null;
          const n = parseInt(h, 10);
          return Number.isNaN(n) ? null : n;
        },
        renderHTML: (attrs) => (attrs.height ? { 'data-height': String(attrs.height) } : {}),
      },
      colWidths: {
        default: null,
        parseHTML: (el) => {
          const raw = el.getAttribute('data-col-widths');
          if (!raw) return null;
          const parsed = raw
            .split(',')
            .map((s) => parseFloat(s.trim()))
            .filter((n) => Number.isFinite(n) && n > 0);
          return parsed.length > 0 ? parsed : null;
        },
        renderHTML: (attrs) =>
          Array.isArray(attrs.colWidths) && attrs.colWidths.length > 0
            ? {
                'data-col-widths': (attrs.colWidths as number[])
                  .map((n) => Number(n).toFixed(2))
                  .join(','),
              }
            : {},
      },
      align: {
        default: 'left',
        parseHTML: (el) => normalizeTableAlign(el.getAttribute('data-align')),
        renderHTML: (attrs) => ({ 'data-align': normalizeTableAlign(attrs.align) }),
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ResizableTableNodeView, {
      contentDOMElementTag: 'tbody',
    });
  },

  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() || []),
      new Plugin({
        key: new PluginKey('tableColWidthsReconcile'),
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((t) => t.docChanged)) return null;
          if (transactions.some((t) => Boolean(t.getMeta('history$')))) return null;

          let tr = newState.tr;
          let modified = false;

          newState.doc.descendants((node, pos) => {
            if (node.type.name === 'table') {
              const stored = node.attrs.colWidths;
              if (Array.isArray(stored) && stored.length > 0) {
                let maxCols = 0;
                node.forEach((row) => {
                  let c = 0;
                  row.forEach((cell) => {
                    const span = typeof cell.attrs.colspan === 'number' ? cell.attrs.colspan : 1;
                    c += span;
                  });
                  if (c > maxCols) maxCols = c;
                });
                const actualCols = Math.max(1, maxCols);
                if (stored.length !== actualCols) {
                  tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, colWidths: null });
                  modified = true;
                }
              }
              return false;
            }
            return true;
          });

          if (!modified) return null;
          if (transactions.every((t) => Boolean(t.getMeta('preventUpdate')))) {
            tr = tr.setMeta('preventUpdate', true);
          }
          return tr.setMeta('addToHistory', false);
        },
      }),
      new Plugin<{ dropPos: number | null }>({
        key: tableDragPluginKey,
        state: {
          init: () => ({ dropPos: null }),
          apply(tr, value) {
            const meta = tr.getMeta(tableDragPluginKey) as { dropPos: number | null } | undefined;
            if (meta !== undefined) return meta;
            if (tr.docChanged) return { dropPos: null };
            return value;
          },
        },
        props: {
          decorations(state) {
            const pluginState = tableDragPluginKey.getState(state);
            if (!pluginState || pluginState.dropPos === null) return null;
            const pos = Math.max(0, Math.min(pluginState.dropPos, state.doc.content.size));
            const deco = Decoration.widget(
              pos,
              () => {
                const line = document.createElement('div');
                line.className = 'note-date-drop-indicator';
                return line;
              },
              { side: -1 }
            );
            return DecorationSet.create(state.doc, [deco]);
          },
        },
      }),
    ];
  },
});
