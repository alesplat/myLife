import { useEffect, useRef, useState, type RefObject } from 'react';
import { ListTree } from 'lucide-react';
import type { Editor } from '@tiptap/core';
import { getDocumentOutline, type OutlineEntry } from '../utils/noteOutline';

interface Props {
  editor: Editor | null;
  scrollRef: RefObject<HTMLDivElement | null>;
}

/** A read-only view of the semantic headings. Never enters the editor DOM,
 * note HTML, the undo history or exported PDF. */
export function NoteOutlineNavigator({ editor, scrollRef }: Props) {
  const [entries, setEntries] = useState<OutlineEntry[]>([]);
  const [activePos, setActivePos] = useState<number | null>(null);
  const railRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!editor || editor.isDestroyed) { setEntries([]); setActivePos(null); return; }
    const scroller = scrollRef.current;
    if (!scroller) return;
    let headings = getDocumentOutline(editor.state.doc);
    let frame = 0;
    setEntries(headings);
    const measure = () => {
      frame = 0;
      if (editor.isDestroyed) return;
      const top = scroller.getBoundingClientRect().top + 72;
      let active: number | null = null;
      let firstVisible: number | null = null;
      for (const entry of headings) {
        if (typeof entry.pos !== 'number') continue;
        const el = editor.view.nodeDOM(entry.pos);
        if (!(el instanceof HTMLElement)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= top) active = entry.pos;
        else {
          if (firstVisible === null && rect.top < scroller.getBoundingClientRect().bottom) firstVisible = entry.pos;
          break;
        }
      }
      setActivePos(active ?? firstVisible);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged) return;
      headings = getDocumentOutline(editor.state.doc);
      setEntries(headings);
      schedule();
    };
    const root = editor.view.dom;
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    observer.observe(root);
    editor.on('transaction', onTransaction);
    scroller.addEventListener('scroll', schedule, { passive:true });
    root.addEventListener('load', schedule, true);
    document.fonts?.addEventListener('loadingdone', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      editor.off('transaction', onTransaction);
      scroller.removeEventListener('scroll', schedule);
      root.removeEventListener('load', schedule, true);
      document.fonts?.removeEventListener('loadingdone', schedule);
    };
  }, [editor, scrollRef]);

  useEffect(() => {
    const rail = railRef.current;
    const current = rail?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!rail || !current) return;
    const top = current.getBoundingClientRect().top - rail.getBoundingClientRect().top + rail.scrollTop;
    if (top < rail.scrollTop) rail.scrollTop = top;
    else if (top + current.offsetHeight > rail.scrollTop + rail.clientHeight) rail.scrollTop = top + current.offsetHeight - rail.clientHeight;
  }, [activePos, entries]);

  if (!editor || editor.isDestroyed || !entries.length) return null;
  const jump = (entry: OutlineEntry) => {
    const scroller = scrollRef.current;
    if (!scroller || editor.isDestroyed || typeof entry.pos !== 'number') return;
    const el = editor.view.nodeDOM(entry.pos);
    if (!(el instanceof HTMLElement)) return;
    scroller.scrollTo({
      top: Math.max(0, scroller.scrollTop + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };

  return <aside className="note-outline-nav" aria-label="Indice del documento">
    <div className="note-outline-nav-header"><ListTree size={15}/><span>Indice</span></div>
    <div className="note-outline-nav-list" ref={railRef}>
      {entries.map(entry => <button key={entry.pos} type="button" className="note-outline-nav-row"
        aria-current={entry.pos === activePos ? 'location' : undefined}
        style={{ paddingInlineStart: 8 + (entry.level - 1) * 9 }}
        onClick={() => jump(entry)} title={entry.text}>
        <span className="note-outline-nav-number">{entry.number}</span>
        <span className="note-outline-nav-text">{entry.text}</span>
      </button>)}
    </div>
  </aside>;
}
