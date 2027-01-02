import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type MouseEvent } from 'react';
import { Search } from 'lucide-react';
import type { Editor } from '@tiptap/core';
import type { PaperPage } from '../extensions/NotePagination';

const THUMB_WIDTH = 106;
const RAIL_WIDTH = 132;
const RAIL_GAP = 16;

interface ViewportRange { top: number; bottom: number; height: number; available: boolean; width: number }

/** Geometry shared with the actual page layout, never written to the note. */
export function pageViewport(page: PaperPage, top: number, bottom: number) {
  const start = Math.max(page.top, top);
  const end = Math.min(page.top + page.height, bottom);
  return end > start ? { top: (start - page.top) / page.height, height: (end - start) / page.height } : null;
}

function Thumbnail({ editor, page, index, range, revision, railRef, onJump, eager }: {
  editor: Editor; page: PaperPage; index: number; range: ViewportRange; revision: number;
  railRef: RefObject<HTMLDivElement | null>; onJump: (event: MouseEvent<HTMLButtonElement>, page: PaperPage) => void; eager: boolean;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(eager);
  const scale = THUMB_WIDTH / Math.max(1, range.width);
  const region = pageViewport(page, range.top, range.bottom);

  useEffect(() => {
    const target = button.current;
    if (!target || eager || typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const observer = new IntersectionObserver(entries => setNear(entries[0].isIntersecting), {
      root: railRef.current, rootMargin: '220px',
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [eager, railRef]);

  useLayoutEffect(() => {
    const host = content.current;
    if (!host || !near || editor.isDestroyed) return;
    const source = editor.view.dom;
    const clone = source.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    clone.removeAttribute('id');
    clone.removeAttribute('contenteditable');
    clone.querySelectorAll('[contenteditable], [tabindex]').forEach(node => {
      node.removeAttribute('contenteditable');
      node.removeAttribute('tabindex');
    });
    clone.setAttribute('inert', '');
    clone.setAttribute('aria-hidden', 'true');
    clone.classList.remove('ProseMirror-focused');
    clone.querySelectorAll('script,iframe,object,embed,style').forEach(node => node.remove());
    const computed = getComputedStyle(source);
    clone.style.cssText += `;position:relative;margin:0;width:${source.offsetWidth}px;min-height:${source.offsetHeight}px;padding:${computed.padding};box-sizing:border-box;`;
    host.replaceChildren(clone);
    return () => { host.replaceChildren(); };
  }, [editor, near, revision, page.top, page.height, range.width]);

  return <button type="button" ref={button} className={`note-thumbnail ${region ? 'in-view' : ''}`}
    data-page-index={index} aria-label={`Vai a pagina ${index + 1}`}
    onClick={event => onJump(event, page)}>
    <div className="note-thumbnail-crop" style={{ width: THUMB_WIDTH, height: Math.max(1, page.height * scale) }}>
      <div className="note-thumbnail-scale" aria-hidden="true" style={{ width: range.width, height: page.height, transform: `scale(${scale})` }}>
        <div ref={content} className="note-thumbnail-content" style={{ top: -page.top }} />
      </div>
      {region && <div className="note-thumbnail-viewport" aria-hidden="true" style={{
        top: `${region.top * 100}%`, height: `${region.height * 100}%`,
      }}><Search size={15} strokeWidth={2.2} /></div>}
    </div>
    <span className="note-thumbnail-number">{index + 1}</span>
  </button>;
}

export function NotePageNavigator({ editor, pages, scrollRef }: {
  editor: Editor | null; pages: readonly PaperPage[]; scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const [range, setRange] = useState<ViewportRange>({ top: 0, bottom: 0, height: 0, available: false, width: 794 });
  const [revision, setRevision] = useState(0);
  const railRef = useRef<HTMLDivElement>(null);
  const previousActive = useRef(-1);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const root = editor.view.dom;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const measure = () => {
      frame = 0;
      const scrollRect = scroller.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      const top = scrollRect.top - rootRect.top;
      const rightSpace = scrollRect.right - rootRect.right;
      const next = {
        top, bottom: top + scroller.clientHeight, height: scroller.clientHeight,
        available: rootRect.width > 0 && rightSpace >= RAIL_WIDTH + RAIL_GAP + 32,
        width: root.offsetWidth,
      };
      setRange(previous => Object.keys(next).every(key => previous[key as keyof ViewportRange] === next[key as keyof ViewportRange]) ? previous : next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const refresh = () => {
      schedule();
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => setRevision(value => value + 1), 100);
    };
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => { if (transaction.docChanged) refresh(); };
    const observer = new ResizeObserver(refresh);
    observer.observe(scroller); observer.observe(root);
    scroller.addEventListener('scroll', schedule, { passive: true });
    editor.on('transaction', onTransaction);
    root.addEventListener('load', refresh, true);
    document.fonts?.addEventListener('loadingdone', refresh);
    schedule();
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', schedule);
      editor.off('transaction', onTransaction);
      root.removeEventListener('load', refresh, true);
      document.fonts?.removeEventListener('loadingdone', refresh);
      cancelAnimationFrame(frame);
      if (timer !== null) clearTimeout(timer);
    };
  }, [editor, scrollRef]);

  const active = pages.findIndex(page => pageViewport(page, range.top, range.bottom));
  useEffect(() => {
    if (!range.available || active < 0 || previousActive.current === active) return;
    previousActive.current = active;
    const rail = railRef.current;
    const item = rail?.querySelector<HTMLElement>(`[data-page-index="${active}"]`);
    if (!rail || !item) return;
    const top = item.getBoundingClientRect().top - rail.getBoundingClientRect().top + rail.scrollTop;
    if (top < rail.scrollTop) rail.scrollTop = top;
    else if (top + item.offsetHeight > rail.scrollTop + rail.clientHeight) rail.scrollTop = top + item.offsetHeight - rail.clientHeight;
  }, [active, range.available]);

  if (!editor || editor.isDestroyed || !range.available || !pages.length) return null;
  const jump = (event: MouseEvent<HTMLButtonElement>, page: PaperPage) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const crop = event.currentTarget.querySelector('.note-thumbnail-crop')?.getBoundingClientRect();
    const fraction = crop && event.detail > 0 ? Math.max(0, Math.min(1, (event.clientY - crop.top) / crop.height)) : 0;
    const relativeTop = editor.view.dom.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const target = page.top + fraction * page.height - (fraction ? scroller.clientHeight / 2 : 8);
    scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + relativeTop + target), behavior: 'smooth' });
  };

  return <aside className="note-page-navigator" aria-label="Miniature delle pagine">
    <div className="note-page-navigator-scroll" ref={railRef} style={{ maxHeight: Math.max(100, range.height - 30) }}>
      {pages.map((page, index) => <Thumbnail key={index} editor={editor} page={page} index={index} range={range}
        railRef={railRef} revision={revision} onJump={jump} eager={pages.length <= 8} />)}
    </div>
  </aside>;
}
