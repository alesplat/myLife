import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { Check, ChevronDown, Heading, ListTree, Pencil } from 'lucide-react';
import { ToolbarPopover } from './ToolbarPopover';
import { defaultNoteStyles, getNoteStyles, type NotePresetStyle } from '../utils/noteOutline';
import { applyNotePreset, editNotePreset } from '../extensions/NoteStylePresets';

export function NoteStylesMenu({ editor }: { editor: Editor | null }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<NotePresetStyle | null>(null);
  const [size, setSize] = useState(13);
  const [bold, setBold] = useState(false);
  const [italic, setItalic] = useState(false);
  const [color, setColor] = useState('');
  const [, tick] = useState(0);
  const selection = useRef<{from:number;to:number} | null>(null);
  const disabled = !editor || editor.isDestroyed || !editor.isEditable;
  useEffect(() => {
    setOpen(false);
    setEditing(null);
    if (!editor || editor.isDestroyed) return;
    const refresh = () => tick(value => value + 1);
    editor.on('transaction', refresh);
    return () => { editor.off('transaction', refresh); };
  }, [editor]);

  const baseFontSize = !disabled ? parseFloat(getComputedStyle(editor.view.dom).getPropertyValue('--note-default-font-size')) || 13 : 13;
  const styles = !disabled ? getNoteStyles(editor.state.doc, baseFontSize) : defaultNoteStyles(baseFontSize);
  const activeLevel = !disabled && editor.isActive('heading') ? Number(editor.getAttributes('heading').level) : 0;
  const activeStyle = styles.find(style => style.level === activeLevel);
  const close = () => { setOpen(false); setEditing(null); };
  const restoreSelection = () => {
    if (!editor || editor.isDestroyed) return;
    const saved = selection.current;
    if (saved && saved.to <= editor.state.doc.content.size) editor.commands.setTextSelection(saved);
  };
  const applyStyle = (style: NotePresetStyle) => {
    if (!editor || editor.isDestroyed) return;
    restoreSelection();
    applyNotePreset(editor, style);
    close();
  };
  const openMenu = () => {
    if (disabled) return;
    selection.current = { from: editor.state.selection.from, to: editor.state.selection.to };
    setOpen(value => !value);
    setEditing(null);
  };
  const beginEdit = (style: NotePresetStyle) => {
    setEditing(style); setSize(style.fontSize); setBold(style.bold); setItalic(style.italic); setColor(style.color);
  };
  const resetFields = () => {
    const original = defaultNoteStyles(baseFontSize).find(style => style.id === editing?.id);
    if (original) { setSize(original.fontSize); setBold(original.bold); setItalic(original.italic); setColor(original.color); }
  };
  const insertIndex = () => {
    if (!editor || editor.isDestroyed) return;
    restoreSelection();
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
      <Heading size={14} /><span>{disabled ? 'Stili' : activeStyle?.name ?? 'Testo'}</span><ChevronDown size={12} />
    </button>
    <ToolbarPopover open={open && !disabled} anchorRef={anchor} onClose={close}
      className="m3-dropdown-menu note-styles-menu" ariaLabel="Stili e indice" role="menu">
      {!editing ? <>
        {styles.map(style => <div key={style.id} className="note-preset-row">
          <button type="button" role="menuitem" className="m3-dropdown-item note-preset-apply"
            onMouseDown={event => event.preventDefault()} onClick={() => applyStyle(style)}>
            <span className="note-style-sample" style={{ fontSize: Math.min(22, style.fontSize), fontWeight: style.bold ? 700 : 400, fontStyle: style.italic ? 'italic' : 'normal', color: style.color || undefined }}>{style.name}</span>
            {activeLevel === style.level && <Check size={14} />}
          </button>
          <button type="button" role="menuitem" className="note-preset-edit" aria-label={`Modifica ${style.name}`} title={`Modifica ${style.name} in questa nota`}
            onMouseDown={event => event.preventDefault()} onClick={() => beginEdit(style)}><Pencil size={14} /></button>
        </div>)}
        <div className="sync-copies-divider" />
        <button type="button" role="menuitem" className="m3-dropdown-item" onMouseDown={event => event.preventDefault()} onClick={insertIndex}>
          <span className="m3-dropdown-item-main"><ListTree size={14}/> Inserisci indice</span>
        </button>
      </> : <form className="note-style-form" onSubmit={event => {
        event.preventDefault();
        if (!editor || editor.isDestroyed || !Number.isFinite(size) || size < 10 || size > 48) return;
        restoreSelection();
        editNotePreset(editor, { ...editing, fontSize: size, bold, italic, color });
        close();
      }}>
        <div className="note-style-form-title">Modifica {editing.name}</div>
        <div className="note-style-scope">Solo per questa nota</div>
        <label>Dimensione (px)<input autoFocus type="number" min={10} max={48} required value={size} onChange={event => setSize(Number(event.target.value))} /></label>
        <div className="note-style-checkboxes"><label><input type="checkbox" checked={bold} onChange={event => setBold(event.target.checked)} /> Grassetto</label><label><input type="checkbox" checked={italic} onChange={event => setItalic(event.target.checked)} /> Corsivo</label></div>
        <label>Colore <span className="note-style-color"><input type="color" aria-label="Colore dello stile" value={color || '#333333'} onChange={event => setColor(event.target.value)} /><button type="button" className="pill-btn" onClick={() => setColor('')}>Automatico</button></span></label>
        <div className="note-style-preview" style={{ fontSize: size, fontWeight: bold ? 700 : 400, fontStyle: italic ? 'italic' : 'normal', color: color || undefined }}>{editing.name}</div>
        <button type="button" className="note-style-reset" onClick={resetFields}>Ripristina predefinito</button>
        <div className="note-style-form-actions"><button type="button" className="pill-btn" onClick={() => setEditing(null)}>Indietro</button><button type="submit" className="pill-btn primary">Salva</button></div>
      </form>}
    </ToolbarPopover>
  </div>;
}
