import React, { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Ban, ChevronDown, IndentDecrease, IndentIncrease, List } from 'lucide-react';
import {
  BULLET_STYLE_OPTIONS,
  getCurrentBulletStyle,
  type BulletStyleKey,
} from '../extensions/BulletListStyle';
import { ToolbarPopover } from './ToolbarPopover';

interface BulletListButtonProps {
  editor: Editor | null;
  iconSize?: number;
  onApplied?: () => void;
}

const BulletStyleGlyph: React.FC<{ styleKey: BulletStyleKey }> = ({ styleKey }) => {
  switch (styleKey) {
    case 'disc':
      return (
        <svg viewBox="0 0 24 24" className="bullet-tile-svg" aria-hidden="true">
          <circle cx="12" cy="12" r="5" fill="currentColor" />
        </svg>
      );
    case 'circle':
      return (
        <svg viewBox="0 0 24 24" className="bullet-tile-svg" aria-hidden="true">
          <circle cx="12" cy="12" r="5" fill="none" stroke="currentColor" strokeWidth="2.1" />
        </svg>
      );
    case 'square':
      return (
        <svg viewBox="0 0 24 24" className="bullet-tile-svg" aria-hidden="true">
          <rect x="7.2" y="7.2" width="9.6" height="9.6" rx="1.2" fill="currentColor" />
        </svg>
      );
    case 'dash':
      return (
        <svg viewBox="0 0 24 24" className="bullet-tile-svg" aria-hidden="true">
          <line
            x1="5.5"
            y1="12"
            x2="18.5"
            y2="12"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'arrow':
      return (
        <svg viewBox="0 0 24 24" className="bullet-tile-svg" aria-hidden="true">
          <path d="M5.5 6.8L19 12L5.5 17.2L8.9 12L5.5 6.8Z" fill="currentColor" />
        </svg>
      );
    case 'diamond':
      return (
        <svg viewBox="0 0 24 24" className="bullet-tile-svg" aria-hidden="true">
          <polygon points="12,4.5 14.9,7.4 12,10.3 9.1,7.4" fill="currentColor" />
          <polygon points="16.6,9.1 19.5,12 16.6,14.9 13.7,12" fill="currentColor" />
          <polygon points="12,13.7 14.9,16.6 12,19.5 9.1,16.6" fill="currentColor" />
          <polygon points="7.4,9.1 10.3,12 7.4,14.9 4.5,12" fill="currentColor" />
        </svg>
      );
    case 'check':
      return (
        <svg viewBox="0 0 24 24" className="bullet-tile-svg" aria-hidden="true">
          <path
            d="M5.5 12.6L9.8 16.9L18.6 7.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
};

export const BulletListButton: React.FC<BulletListButtonProps> = ({
  editor,
  iconSize = 14,
  onApplied,
}) => {
  const [open, setOpen] = useState(false);
  const [lastStyle, setLastStyle] = useState<BulletStyleKey>('disc');
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const ready = Boolean(editor && !editor.isDestroyed);

  useEffect(() => {
    if (!ready && open) setOpen(false);
  }, [ready, open]);

  const currentBulletStyle = getCurrentBulletStyle(editor);
  const isBulletActive = ready && currentBulletStyle !== null;
  const activeStyle: BulletStyleKey = currentBulletStyle ?? lastStyle;

  const handleToggleDefault = () => {
    if (!editor || editor.isDestroyed) return;
    if (getCurrentBulletStyle(editor) !== null) {
      editor.chain().focus().exitBulletList(true).run();
    } else {
      editor.chain().focus().setBulletListStyle(lastStyle).run();
    }
    onApplied?.();
  };

  const handleSelectStyle = (style: BulletStyleKey) => {
    if (!editor || editor.isDestroyed) return;
    setLastStyle(style);
    editor.chain().focus().setBulletListStyle(style).run();
    setOpen(false);
    onApplied?.();
  };

  const handleRemoveBullets = () => {
    if (!editor || editor.isDestroyed) return;
    if (getCurrentBulletStyle(editor) !== null) {
      editor.chain().focus().exitBulletList(true).run();
    }
    setOpen(false);
    onApplied?.();
  };

  const handleIndent = (increase: boolean) => {
    if (!editor || editor.isDestroyed) return;
    const chain = editor.chain().focus();
    if (increase) chain.indentBulletList().run();
    else chain.exitBulletList().run();
    setOpen(false);
    onApplied?.();
  };

  return (
    <div ref={wrapRef} className="m3-dropdown-anchor tb-split-anchor">
      <div
        className={`tb-split-group ${isBulletActive || open ? 'active' : ''} ${
          !ready ? 'disabled' : ''
        }`}
      >
        <button
          type="button"
          className={`tb-btn tb-split-main ${isBulletActive ? 'active' : ''}`}
          disabled={!ready}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleToggleDefault}
          title="Elenco puntato"
        >
          <List size={iconSize} />
        </button>
        <span className="tb-split-sep" aria-hidden="true" />
        <button
          type="button"
          className={`tb-btn tb-split-caret ${open ? 'active' : ''}`}
          disabled={!ready}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (!ready) return;
            setOpen((v) => !v);
          }}
          title="Scegli stile punto elenco"
          aria-label="Scegli stile punto elenco"
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <ChevronDown size={10} />
        </button>
      </div>

      <ToolbarPopover
        open={open}
        anchorRef={wrapRef}
        onClose={() => setOpen(false)}
        className="m3-dropdown-menu bullet-picker-menu"
      >
        {() => (
          <>
            <div className="m3-dropdown-header">Stile elenco puntato</div>
            <div className="bullet-picker-grid" role="menu" aria-label="Stili elenco puntato">
              {BULLET_STYLE_OPTIONS.map((opt) => {
                const selected = isBulletActive && activeStyle === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="menuitem"
                    className={`bullet-picker-tile ${selected ? 'active' : ''}`}
                    title={opt.label}
                    aria-label={opt.label}
                    onClick={() => handleSelectStyle(opt.key)}
                  >
                    <BulletStyleGlyph styleKey={opt.key} />
                  </button>
                );
              })}
              <button
                type="button"
                role="menuitem"
                className={`bullet-picker-tile none-tile ${!isBulletActive ? 'muted' : ''}`}
                title="Nessun elenco puntato"
                aria-label="Nessun elenco puntato"
                onClick={handleRemoveBullets}
              >
                <Ban size={18} strokeWidth={2} />
              </button>
            </div>
            {isBulletActive && (
              <>
                <div className="sync-copies-divider" />
                <div role="menu" aria-label="Rientro elenco puntato">
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    disabled={!editor?.can().indentBulletList()}
                    onClick={() => handleIndent(true)}
                  >
                    <span className="m3-dropdown-item-main"><IndentIncrease size={14} /> Aumenta rientro</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    onClick={() => handleIndent(false)}
                  >
                    <span className="m3-dropdown-item-main"><IndentDecrease size={14} /> Riduci rientro</span>
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </ToolbarPopover>
    </div>
  );
};
