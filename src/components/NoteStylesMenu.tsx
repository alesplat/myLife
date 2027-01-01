import { useContext, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { Check, ChevronDown, Heading, ListTree, Plus } from 'lucide-react';
import { ToolbarPopover } from './ToolbarPopover';
import { NoteDisplayContext } from '../utils/noteDisplayContext';
import { DEFAULT_HEADING_STYLES, type HeadingLevel, type NoteHeadingStyle } from '../utils/noteOutline';
import { applyNoteHeading } from '../extensions/NoteHeadings';

export function NoteStylesMenu({ editor }: { editor: Editor | null }) {
  const { headingStyles, onCreateHeadingStyle } = useContext(NoteDisplayContext);
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [level, setLevel] = useState<HeadingLevel>(1);
  const [size, setSize] = useState(24);
  const [bold, setBold] = useState(true);
  const [italic, setItalic] = useState(false);
  const [color, setColor] = useState('');
  const [, tick] = useState(0);
  const selection = useRef<{from:number;to:number} | null>(null);
  const disabled = !editor || editor.isDestroyed;
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const refresh = () => tick(value => value + 1);
    editor.on('selectionUpdate', refresh);
    editor.on('update', refresh);
    return () => { editor.off('selectionUpdate', refresh); editor.off('update', refresh); };
  }, [editor]);
  const active = !disabled && editor.isActive('heading') ? editor.getAttributes('heading') : null;
  const styles = [...DEFAULT_HEADING_STYLES, ...headingStyles];
  const activeName = active ? active.headingName || `Titolo ${active.level}` : 'Stili';

  const close = () => { setOpen(false); setCreating(false); };
  const restoreSelection = () => {
    if (!editor || editor.isDestroyed) return;
    const saved = selection.current;
    if (saved && saved.to <= editor.state.doc.content.size) editor.commands.setTextSelection(saved);
  };
  const applyStyle = (style: NoteHeadingStyle) => {
    if (!editor || editor.isDestroyed) return;
    restoreSelection();
    applyNoteHeading(editor, style);
    close();
  };
  const openMenu = () => {
    if (disabled) return;
    selection.current = { from: editor.state.selection.from, to: editor.state.selection.to };
    setOpen(value => !value);
    setCreating(false);
  };
  const insertIndex = () => {
    if (!editor || editor.isDestroyed) return;
    restoreSelection();
    // Insert at the end of the selected block instead of replacing its text.
    const { $to } = editor.state.selection;
    let pos = $to.pos;
    for (let depth = $to.depth; depth > 0; depth--) {
      if ($to.node(depth).isTextblock) { pos = $to.after(depth); break; }
    }
    editor.chain().focus().insertContentAt(pos, { type: 'noteTableOfContents' }).run();
    close();
  };

  return <div ref={anchor} className="m3-dropdown-anchor note-styles-anchor">
    <button type="button" className={`tb-link-btn note-styles-trigger ${open ? 'active' : ''}`}
      title="Stili e indice" aria-label="Stili e indice" aria-haspopup="menu" aria-expanded={open}
      disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={openMenu}>
      <Heading size={14} /><span>{activeName}</span><ChevronDown size={12} />
    </button>
    <ToolbarPopover open={open && !disabled} anchorRef={anchor} onClose={close}
      className="m3-dropdown-menu note-styles-menu" ariaLabel="Stili e indice" role="menu">
      {!creating ? <>
        <button type="button" role="menuitem" className="m3-dropdown-item" onMouseDown={event => event.preventDefault()}
          onClick={() => { restoreSelection(); editor?.chain().focus().setParagraph().run(); close(); }}>
          <span>Normale</span>{!active && <Check size={14} />}
        </button>
        {styles.map(style => <button key={style.id} type="button" role="menuitem" className="m3-dropdown-item"
          onMouseDown={event => event.preventDefault()} onClick={() => applyStyle(style)}>
          <span className="note-style-sample" style={{ fontSize: Math.min(22, style.fontSize), fontWeight: style.bold ? 700 : 400, fontStyle: style.italic ? 'italic' : 'normal', color: style.color || undefined }}>{style.name}</span>
          {active && (active.headingStyle === style.id || !active.headingStyle && style.id === 'heading-' + active.level) && <Check size={14} />}
        </button>)}
        <div className="sync-copies-divider" />
        <button type="button" role="menuitem" className="m3-dropdown-item" onMouseDown={event => event.preventDefault()}
          onClick={() => { setName(''); setCreating(true); }}><span className="m3-dropdown-item-main"><Plus size={14}/> Crea stile</span></button>
        <button type="button" role="menuitem" className="m3-dropdown-item" onMouseDown={event => event.preventDefault()} onClick={insertIndex}>
          <span className="m3-dropdown-item-main"><ListTree size={14}/> Inserisci indice</span>
        </button>
      </> : <form className="note-style-form" onSubmit={event => {
        event.preventDefault();
        if (!name.trim()) return;
        const style: NoteHeadingStyle = {
          id: 'style-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36)),
          name: name.trim().slice(0, 60), level, fontSize: Math.min(48, Math.max(10, Math.round(size))),
          bold, italic, color,
        };
        onCreateHeadingStyle(style);
        applyStyle(style);
      }}>
        <div className="note-style-form-title">Nuovo stile</div>
        <label>Nome<input autoFocus required maxLength={60} value={name} onChange={event => setName(event.target.value)} placeholder="Es. Capitolo" /></label>
        <label>Livello nell’indice<select value={level} onChange={event => setLevel(Number(event.target.value) as HeadingLevel)}>{[1,2,3,4,5].map(n => <option key={n} value={n}>Titolo {n}</option>)}</select></label>
        <label>Dimensione (px)<input type="number" min={10} max={48} required value={size} onChange={event => setSize(Number(event.target.value))} /></label>
        <div className="note-style-checkboxes"><label><input type="checkbox" checked={bold} onChange={event => setBold(event.target.checked)} /> Grassetto</label><label><input type="checkbox" checked={italic} onChange={event => setItalic(event.target.checked)} /> Corsivo</label></div>
        <label>Colore <span className="note-style-color"><input type="color" aria-label="Colore dello stile" value={color || '#333333'} onChange={event => setColor(event.target.value)} /><button type="button" className="pill-btn" onClick={() => setColor('')}>Automatico</button></span></label>
        <div className="note-style-preview" style={{ fontSize: size, fontWeight: bold ? 700 : 400, fontStyle: italic ? 'italic' : 'normal', color: color || undefined }}>{name.trim() || 'Anteprima'}</div>
        <div className="note-style-form-actions"><button type="button" className="pill-btn" onClick={() => setCreating(false)}>Indietro</button><button type="submit" className="pill-btn primary" disabled={!name.trim()}>Crea e applica</button></div>
      </form>}
    </ToolbarPopover>
  </div>;
}
