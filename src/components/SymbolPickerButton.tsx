import React, { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { ToolbarPopover } from './ToolbarPopover';

const SYMBOL_GROUPS: Array<{ title: string; symbols: string[] }> = [
  {
    title: 'Frecce',
    symbols: ['→', '←', '↑', '↓', '↔', '⇒', '⇐', '⇔', '↗', '↘', '↵', '↻'],
  },
  {
    title: 'Stato & Punti',
    symbols: ['✓', '✔', '✗', '★', '☆', '●', '○', '▪', '▸', '⚠', 'ℹ', '⚡'],
  },
  {
    title: 'Matematica & Valute',
    symbols: ['±', '×', '÷', '≈', '≠', '≤', '≥', '∞', '°', '€', '$', '£'],
  },
  {
    title: 'Testo & Simboli',
    symbols: ['•', '·', '—', '–', '…', '§', '©', '®', '™', '«', '»', '¶'],
  },
];

interface SymbolPickerButtonProps {
  editor: Editor | null;
}

export const SymbolPickerButton: React.FC<SymbolPickerButtonProps> = ({ editor }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const ready = Boolean(editor && !editor.isDestroyed);

  useEffect(() => {
    if (!ready && open) setOpen(false);
  }, [ready, open]);

  const toggleMenu = () => {
    if (!ready) return;
    setOpen((prev) => !prev);
  };

  const insertSymbol = (sym: string) => {
    if (!editor || editor.isDestroyed) return;
    editor.chain().focus().insertContent(sym).run();
    setOpen(false);
  };

  return (
    <div ref={wrapRef} className="m3-dropdown-anchor">
      <button
        type="button"
        className={`tb-btn ${open ? 'active' : ''}`}
        disabled={!ready}
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggleMenu}
        title="Inserisci simbolo (frecce, check, matematica, valute...)"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span style={{ fontSize: 14, fontWeight: 700, lineHeight: 1 }}>Ω</span>
      </button>

      <ToolbarPopover
        open={open}
        anchorRef={wrapRef}
        onClose={() => setOpen(false)}
        align="end"
        className="m3-dropdown-menu symbol-picker-menu"
      >
        {() =>
          SYMBOL_GROUPS.map((grp) => (
            <div key={grp.title} className="symbol-picker-group">
              <div className="m3-dropdown-header">{grp.title}</div>
              <div className="symbol-picker-grid">
                {grp.symbols.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    className="symbol-picker-cell"
                    title={`Inserisci ${sym}`}
                    onClick={() => insertSymbol(sym)}
                  >
                    {sym}
                  </button>
                ))}
              </div>
            </div>
          ))
        }
      </ToolbarPopover>
    </div>
  );
};
