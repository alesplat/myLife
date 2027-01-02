import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

export interface PaperPage {
  top: number;
  height: number;
}

interface PageBreak {
  pos: number;
  height: number;
}

interface FlowUnit {
  pos: number;
  top: number;
  bottom: number;
}

const paginationKey = new PluginKey<DecorationSet>('notePagination');

export const NotePagination = Extension.create({
  name: 'notePagination',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: paginationKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, previous) {
            const breaks = tr.getMeta(paginationKey) as PageBreak[] | undefined;
            if (!breaks) return previous.map(tr.mapping, tr.doc);
            return DecorationSet.create(tr.doc, breaks.map(({ pos, height }) =>
              Decoration.widget(pos, () => {
                const spacer = document.createElement('span');
                spacer.className = 'note-page-break';
                spacer.style.height = `${height}px`;
                spacer.setAttribute('aria-hidden', 'true');
                spacer.contentEditable = 'false';
                return spacer;
              }, { side: -1, ignoreSelection: true, key: `page-break-${pos}-${height}` })
            ));
          },
        },
        props: {
          decorations: (state) => paginationKey.getState(state),
        },
      }),
    ];
  },
});

// Locate the first character rendered on a particular visual line without
// walking every character in a long pasted paragraph.
function firstOffsetOnLine(text: Text, lineTop: number, range: Range): number {
  let left = 0;
  let right = text.length - 1;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    range.setStart(text, middle);
    range.setEnd(text, middle + 1);
    if (range.getBoundingClientRect().top < lineTop - 0.5) left = middle + 1;
    else right = middle;
  }
  // Never split a UTF-16 surrogate pair.
  const code = text.data.charCodeAt(left);
  return left > 0 && code >= 0xdc00 && code <= 0xdfff ? left - 1 : left;
}

function readParagraphLines(view: EditorView, element: HTMLElement, pos: number, rootTop: number): FlowUnit[] {
  const fragments: FlowUnit[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (!text.length || text.parentElement?.closest('[contenteditable="false"]')) continue;
    range.selectNodeContents(text);
    const rects = Array.from(range.getClientRects());
    for (const rect of rects) {
      if (!rect.height) continue;
      const offset = firstOffsetOnLine(text, rect.top, range);
      fragments.push({
        pos: view.posAtDOM(text, offset),
        top: rect.top - rootTop,
        bottom: rect.bottom - rootTop,
      });
    }
  }

  // Marks can yield several rectangles per line, with slightly different
  // heights for mixed fonts. Merge those rectangles into a single flow unit.
  const lines: FlowUnit[] = [];
  for (const fragment of fragments.sort((a, b) => a.top - b.top || a.pos - b.pos)) {
    const previous = lines[lines.length - 1];
    if (previous && Math.min(previous.bottom, fragment.bottom) - Math.max(previous.top, fragment.top) >
      Math.min(previous.bottom - previous.top, fragment.bottom - fragment.top) / 2) {
      previous.pos = Math.min(previous.pos, fragment.pos);
      previous.top = Math.min(previous.top, fragment.top);
      previous.bottom = Math.max(previous.bottom, fragment.bottom);
    } else {
      lines.push({ ...fragment });
    }
  }

  const rect = element.getBoundingClientRect();
  const marginBottom = Number.parseFloat(getComputedStyle(element).marginBottom) || 0;
  if (!lines.length) return [{ pos, top: rect.top - rootTop, bottom: rect.bottom - rootTop + marginBottom }];
  lines[0].pos = pos;
  lines[0].top = Math.min(lines[0].top, rect.top - rootTop);
  const last = lines[lines.length - 1];
  last.bottom = Math.max(last.bottom, rect.bottom - rootTop + marginBottom);
  return lines;
}

function readFlowUnits(view: EditorView): FlowUnit[] {
  const rootTop = view.dom.getBoundingClientRect().top;
  const units: FlowUnit[] = [];
  const readBlock = (element: HTMLElement, pos: number): FlowUnit => {
    const rect = element.getBoundingClientRect();
    const marginBottom = Number.parseFloat(getComputedStyle(element).marginBottom) || 0;
    return { pos, top: rect.top - rootTop, bottom: rect.bottom - rootTop + marginBottom };
  };
  view.state.doc.forEach((node, pos) => {
    if (node.type.name === 'noteStylePresets') return;
    const element = view.nodeDOM(pos);
    if (!(element instanceof HTMLElement)) return;
    let plainParagraph = node.type.name === 'paragraph';
    node.forEach(child => {
      if (!child.isText && child.type.name !== 'hardBreak') plainParagraph = false;
    });
    if (plainParagraph) {
      units.push(...readParagraphLines(view, element, pos, rootTop));
      return;
    }

    // Break lists between items, preserving the bullet/checkbox and text.
    if (['bulletList', 'orderedList', 'taskList'].includes(node.type.name)) {
      const items: FlowUnit[] = [];
      node.forEach((_item, offset) => {
        const itemPos = pos + 1 + offset;
        const itemElement = view.nodeDOM(itemPos);
        if (itemElement instanceof HTMLElement) items.push(readBlock(itemElement, itemPos));
      });
      if (items.length) {
        const list = readBlock(element, pos);
        items[0].pos = pos;
        items[0].top = Math.min(items[0].top, list.top);
        items[items.length - 1].bottom = Math.max(items[items.length - 1].bottom, list.bottom);
        units.push(...items);
        return;
      }
    }

    // Rich node views and tables remain intact. If a single block
    // exceeds the usable page height, give it a larger sheet.
    units.push(readBlock(element, pos));
  });
  return units;
}

export function planPages(units: FlowUnit[], pageHeight: number, margin: number, gap: number) {
  const pages: PaperPage[] = [{ top: 0, height: pageHeight }];
  const breaks: PageBreak[] = [];
  let page = pages[0];
  let shift = 0;
  let hasContent = false;

  for (const unit of units) {
    // A small clearance accounts for fractional font metrics and caret height.
    if (hasContent && unit.bottom + shift > page.top + page.height - margin - 2) {
      const nextTop = page.top + page.height + gap;
      const height = Math.max(0, Math.ceil(nextTop + margin + 2 - unit.top - shift));
      breaks.push({ pos: unit.pos, height });
      shift += height;
      page = { top: nextTop, height: pageHeight };
      pages.push(page);
    }
    page.height = Math.max(page.height, Math.ceil(unit.bottom + shift + margin + 2 - page.top));
    hasContent = true;
  }
  return { pages, breaks };
}

function applyBreaks(view: EditorView, breaks: PageBreak[]) {
  view.dispatch(view.state.tr
    .setMeta(paginationKey, breaks)
    .setMeta('addToHistory', false));
}

// Inserting a block into a paragraph or between two block elements can
// change the browser's line boxes or collapsed margins by a few pixels.
// Align the first rendered line/block of each new sheet to its top margin,
// compensating for those differences instead of accumulating them.
function alignBreaks(view: EditorView, pages: PaperPage[], breaks: PageBreak[], margin: number) {
  const units = readFlowUnits(view);
  let correction = 0;
  let unitIndex = 0;
  return breaks.map((pageBreak, index) => {
    while (unitIndex < units.length && units[unitIndex].pos < pageBreak.pos) unitIndex++;
    const unit = units[unitIndex];
    if (!unit) return pageBreak;
    const desiredTop = pages[index + 1].top + margin + 2;
    const height = Math.max(0, pageBreak.height + Math.round(desiredTop - unit.top - correction));
    correction += height - pageBreak.height;
    return { ...pageBreak, height };
  });
}

export function observeNotePagination(editor: Editor, onPages: (pages: PaperPage[]) => void): () => void {
  const view = editor.view;
  const root = view.dom;
  const scroller = root.closest('.editor-body-scroll');
  let frame = 0;
  let lastBreaks = '';
  let lastPages = '';

  const measure = () => {
    frame = 0;
    if (editor.isDestroyed || view.composing || !root.isConnected || !root.offsetWidth) return;
    const css = getComputedStyle(root);
    const pageHeight = Number.parseFloat(css.getPropertyValue('--a4-page-min-height'));
    const margin = Number.parseFloat(css.paddingTop);
    const gap = Number.parseFloat(css.getPropertyValue('--a4-page-gap'));
    if (!(pageHeight > 2 * margin) || !(gap >= 0)) return;

    // Measure the natural line layout without the previously inserted visual
    // spacers. All changes happen synchronously before the next browser paint.
    const scrollTop = scroller?.scrollTop ?? 0;
    root.classList.add('note-pagination-measuring');
    let plan: ReturnType<typeof planPages>;
    try {
      plan = planPages(readFlowUnits(view), pageHeight, margin, gap);
    } finally {
      root.classList.remove('note-pagination-measuring');
      if (scroller) scroller.scrollTop = scrollTop;
    }
    const breakKey = JSON.stringify(plan.breaks);
    const pageKey = JSON.stringify(plan.pages);
    if (breakKey !== lastBreaks) {
      lastBreaks = breakKey;
      applyBreaks(view, plan.breaks);
      let breaks = plan.breaks;
      for (let attempt = 0; breaks.length && attempt < 2; attempt++) {
        const aligned = alignBreaks(view, plan.pages, breaks, margin);
        if (aligned.every((item, index) => item.height === breaks[index].height)) break;
        applyBreaks(view, aligned);
        breaks = aligned;
      }
    }
    if (pageKey !== lastPages) {
      lastPages = pageKey;
      onPages(plan.pages);
    }
  };

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure);
  };
  const onTransaction = ({ transaction }: { transaction: typeof view.state.tr }) => {
    if (transaction.docChanged) {
      lastBreaks = '';
      schedule();
    }
  };
  const observer = new ResizeObserver(schedule);
  observer.observe(root);
  editor.on('transaction', onTransaction);
  root.addEventListener('load', schedule, true);
  root.addEventListener('compositionend', schedule);
  document.fonts?.addEventListener('loadingdone', schedule);
  schedule();

  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    editor.off('transaction', onTransaction);
    root.removeEventListener('load', schedule, true);
    root.removeEventListener('compositionend', schedule);
    document.fonts?.removeEventListener('loadingdone', schedule);
    if (!editor.isDestroyed && paginationKey.getState(view.state)?.find().length) {
      applyBreaks(view, []);
    }
  };
}
