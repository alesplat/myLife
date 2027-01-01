import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { useEffect, useState } from 'react';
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
  const readOutline = () => {
    let pos: number | undefined;
    try { pos = typeof getPos === 'function' ? getPos() : undefined; } catch { return []; }
    return getDocumentOutline(editor.state.doc, typeof pos === 'number' ? pos : undefined);
  };
  const [outline, setOutline] = useState(readOutline);
  useEffect(() => {
    const update = () => setOutline(readOutline());
    editor.on('transaction', update);
    update();
    return () => { editor.off('transaction', update); };
  }, [editor, getPos]);
  return (
    <NodeViewWrapper className={`note-toc ${selected ? 'note-toc-selected' : ''}`} data-type="note-toc" contentEditable={false}>
      <div className="note-toc-header"><div className="note-toc-title">Indice</div>
        {selected && <button className="note-toc-action" type="button" onMouseDown={event => event.preventDefault()} onClick={deleteNode} aria-label="Rimuovi indice">Rimuovi</button>}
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
