import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Trash2 } from 'lucide-react';
import { outlineMoveContext, outlineMovePlan, moveOutlineTransaction } from '../utils/noteOutlineMove';
import { DEFAULT_HEADING_STYLES, getDocumentOutline, type NoteHeadingStyle } from '../utils/noteOutline';

export function headingAttributes(style: NoteHeadingStyle) {
  return {
    level: style.level,
    headingStyle: style.id,
    headingName: style.name,
    headingSize: style.fontSize,
    headingBold: style.bold,
    headingItalic: style.italic,
    headingColor: style.color || null,
  };
}

export function applyNoteHeading(editor: Editor, style: NoteHeadingStyle): boolean {
  if (editor.isDestroyed) return false;
  return editor.chain().focus().setNode('heading', headingAttributes(style)).run();
}

/** Semantic HTML headings carry their style with the note, so the appearance
 * survives syncing, copying to another environment and exporting. */
export const NoteHeading = Node.create({
  name: 'heading',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes() {
    return {
      level: { default: 1, rendered: false },
      headingStyle: { default: null, parseHTML: el => el.getAttribute('data-heading-style'), rendered: false },
      headingName: { default: null, parseHTML: el => el.getAttribute('data-heading-name'), rendered: false },
      headingSize: { default: null, parseHTML: el => {
        const value = el.style.fontSize;
        const size = parseFloat(value);
        return /^\d+(?:\.\d+)?px$/.test(value) && size >= 10 && size <= 48 ? size : null;
      }, rendered: false },
      headingBold: { default: null, parseHTML: el => el.style.fontWeight ? el.style.fontWeight === 'bold' || Number(el.style.fontWeight) >= 600 : null, rendered: false },
      headingItalic: { default: null, parseHTML: el => el.style.fontStyle ? el.style.fontStyle === 'italic' : null, rendered: false },
      headingColor: { default: null, parseHTML: el => el.style.color || null, rendered: false },
    };
  },
  parseHTML() {
    return [1, 2, 3, 4, 5, 6].map(level => ({ tag: `h${level}`, attrs: { level: Math.min(5, level) } }));
  },
  renderHTML({ node, HTMLAttributes }) {
    const level = Math.min(5, Math.max(1, Number(node.attrs.level) || 1));
    const style = DEFAULT_HEADING_STYLES[level - 1];
    const fontSize = node.attrs.headingSize ?? style.fontSize;
    const bold = node.attrs.headingBold ?? style.bold;
    const italic = node.attrs.headingItalic ?? style.italic;
    const color = node.attrs.headingColor;
    return [`h${level}`, mergeAttributes(HTMLAttributes, {
      'data-heading-style': node.attrs.headingStyle || style.id,
      'data-heading-name': node.attrs.headingName || style.name,
      style: `font-size:${fontSize}px;font-weight:${bold ? 700 : 400};font-style:${italic ? 'italic' : 'normal'};${color ? `color:${color};` : ''}`,
    }), 0];
  },
});

function TableOfContentsView({ editor, getPos, selected, deleteNode }: NodeViewProps) {
  const position = (): number | undefined => {
    try { return typeof getPos === 'function' ? getPos() : undefined; } catch { return undefined; }
  };
  const readOutline = () => getDocumentOutline(editor.state.doc, position());
  const [outline, setOutline] = useState(readOutline);
  const [dragging, setDragging] = useState(false);
  const dragCleanup = useRef<(() => void) | null>(null);
  useEffect(() => {
    const update = () => setOutline(readOutline());
    editor.on('transaction', update);
    update();
    return () => { editor.off('transaction', update); dragCleanup.current?.(); };
  }, [editor, getPos]);

  const pos = position();
  const context = typeof pos === 'number' ? outlineMoveContext(editor.state.doc, pos) : null;
  const canMoveUp = !!context && !!outlineMovePlan(editor.state.doc, pos!, context.index - 1);
  const canMoveDown = !!context && !!outlineMovePlan(editor.state.doc, pos!, context.index + 2);

  const moveTo = (gap: number) => {
    const currentPos = position();
    if (editor.isDestroyed || !editor.isEditable || typeof currentPos !== 'number') return;
    const transaction = moveOutlineTransaction(editor.state, currentPos, gap);
    if (transaction) editor.view.dispatch(transaction);
  };
  const moveOne = (direction: -1 | 1) => {
    const currentPos = position();
    if (typeof currentPos !== 'number') return;
    const current = outlineMoveContext(editor.state.doc, currentPos);
    if (current) moveTo(current.index + (direction < 0 ? -1 : 2));
  };
  const startDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || editor.isDestroyed || !editor.isEditable || !context || context.blocks.length < 2) return;
    event.preventDefault();
    event.stopPropagation();
    dragCleanup.current?.();
    const pointer = event.pointerId;
    const element = event.currentTarget;
    const initialX = event.clientX;
    const initialY = event.clientY;
    let moved = false;
    let gap: number | null = null;
    const guide = document.createElement('div');
    guide.className = 'note-toc-drop-guide';
    guide.setAttribute('aria-hidden', 'true');
    guide.hidden = true;
    document.body.append(guide);
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';
    setDragging(true);
    element.setPointerCapture?.(pointer);
    let frame = 0;
    let latestY = initialY;
    let latestX = initialX;
    let scrollContainer: HTMLElement | null = null;
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor.scrollHeight > ancestor.clientHeight + 4 &&
          /auto|scroll/.test(getComputedStyle(ancestor).overflowY)) {
        scrollContainer = ancestor;
        break;
      }
    }
    let dirty = false;
    const compute = () => {
      if (editor.isDestroyed) return;
      const livePos = position();
      const current = typeof livePos === 'number' ? outlineMoveContext(editor.state.doc, livePos) : null;
      if (!current) { gap = null; guide.hidden = true; return; }
      const rects = current.blocks.map(block => {
        const dom = editor.view.nodeDOM(block.pos);
        return dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
      });
      const first = rects.find(rect => rect !== null);
      const last = [...rects].reverse().find(rect => rect !== null);
      if (!first || !last) { gap = null; guide.hidden = true; return; }
      let target = rects.findIndex(rect => rect && latestY < rect.top + rect.height / 2);
      if (target < 0) target = rects.length;
      const plan = outlineMovePlan(editor.state.doc, livePos!, target);
      if (!plan) { gap = null; guide.hidden = true; return; }
      gap = target;
      const next = rects[target];
      const prev = rects[target - 1];
      const y = next && prev ? (prev.bottom + next.top) / 2 : next ? next.top : last.bottom;
      const bounds = scrollContainer?.getBoundingClientRect();
      guide.hidden = y < (bounds?.top ?? 0) || y > (bounds?.bottom ?? window.innerHeight);
      guide.style.top = `${y - 1}px`;
      guide.style.left = `${first.left}px`;
      guide.style.width = `${Math.max(first.width, 40)}px`;
    };
    const animate = () => {
      frame = 0;
      if (!moved) return;
      const bounds = scrollContainer?.getBoundingClientRect();
      const top = bounds?.top ?? 0, bottom = bounds?.bottom ?? window.innerHeight;
      const delta = latestY < top + 44 ? -12 : latestY > bottom - 44 ? 12 : 0;
      if (delta) {
        if (scrollContainer) scrollContainer.scrollTop += delta;
        else window.scrollBy(0, delta);
      }
      if (delta || dirty) { compute(); dirty = false; }
      frame = requestAnimationFrame(animate);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      latestY = e.clientY; latestX = e.clientX;
      if (!moved && Math.hypot(latestX - initialX, latestY - initialY) < 5) return;
      moved = true;
      dirty = true;
      e.preventDefault();
      if (!frame) frame = requestAnimationFrame(animate);
    };
    const cleanup = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      element.removeEventListener('lostpointercapture', cleanup);
      if (element.hasPointerCapture?.(pointer)) element.releasePointerCapture(pointer);
      guide.remove();
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      if (dragCleanup.current === cleanup) dragCleanup.current = null;
      setDragging(false);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      latestY = e.clientY;
      if (moved) compute();
      const destination = moved ? gap : null;
      cleanup();
      if (destination !== null) moveTo(destination);
    };
    const onCancel = (e: PointerEvent) => { if (e.pointerId === pointer) cleanup(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cleanup(); } };
    dragCleanup.current = cleanup;
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    element.addEventListener('lostpointercapture', cleanup, { once:true });
  };

  return (
    <NodeViewWrapper className={`note-toc ${selected ? 'note-toc-selected' : ''} ${dragging ? 'is-dragging' : ''}`} data-type="note-toc" contentEditable={false}>
      <div className="note-toc-header">
        <div className="note-toc-title-group">
          {editor.isEditable && <button className="note-toc-action note-toc-control note-toc-drag-handle" type="button"
            onPointerDown={startDrag} onMouseDown={event => event.preventDefault()}
            title="Trascina l’indice sopra o sotto il testo" aria-label="Trascina indice"
            disabled={!canMoveUp && !canMoveDown}>
            <GripVertical size={16} />
          </button>}
          <div className="note-toc-title">Indice</div>
        </div>
        {editor.isEditable && <div className="note-toc-controls">
          <button type="button" className="note-toc-action note-toc-control" disabled={!canMoveUp}
            onMouseDown={event => event.preventDefault()} onClick={() => moveOne(-1)} title="Sposta indice in alto" aria-label="Sposta indice in alto"><ArrowUp size={15} /></button>
          <button type="button" className="note-toc-action note-toc-control" disabled={!canMoveDown}
            onMouseDown={event => event.preventDefault()} onClick={() => moveOne(1)} title="Sposta indice in basso" aria-label="Sposta indice in basso"><ArrowDown size={15} /></button>
          {selected && <button className="note-toc-action note-toc-control" type="button" onMouseDown={event => event.preventDefault()} onClick={deleteNode} title="Rimuovi indice" aria-label="Rimuovi indice"><Trash2 size={15} /></button>}
        </div>}
      </div>
      {outline.length ? outline.map(item => (
        <button type="button" key={item.pos} className="note-toc-row"
          style={{ marginLeft: (item.level - 1) * 16 }}
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            if (typeof item.pos !== 'number' || editor.isDestroyed) return;
            editor.commands.setTextSelection(item.pos + 1);
            const target = editor.view.nodeDOM(item.pos);
            if (target instanceof HTMLElement) target.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }}>
          <span className="note-toc-number">{item.number}</span><span>{item.text}</span>
        </button>
      )) : <p className="note-toc-empty">Aggiungi titoli per compilare l’indice.</p>}
    </NodeViewWrapper>
  );
}

export const NoteTableOfContents = Node.create({
  name: 'noteTableOfContents',
  group: 'block',
  atom: true,
  selectable: true,
  parseHTML() { return [{ tag: 'div[data-type="note-toc"]' }]; },
  renderHTML() { return ['div', { 'data-type': 'note-toc' }]; },
  addNodeView() { return ReactNodeViewRenderer(TableOfContentsView); },
});
