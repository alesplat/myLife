import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Check, ChevronDown, Minus, Plus } from 'lucide-react';
import {
  FONT_FAMILY_OPTIONS,
  FONT_SIZES,
  LINE_HEIGHT_OPTIONS,
} from '../extensions/editorExtensions';
import { ToolbarPopover } from './ToolbarPopover';

function normalizeFontFamily(family: string): string {
  return family.toLowerCase().replace(/["']/g, '').replace(/\s*,\s*/g, ',').trim();
}

interface TypographyMenuButtonProps {
  selectionFontFamily: string;
  selectionFontSize: number;
  selectionLineHeight: string;
  baseFontFamily: string;
  baseFontSize: number;
  baseLineHeight: string;
  disabled?: boolean;
  onChangeFontFamily: (family: string) => void;
  onChangeFontSize: (size: number) => void;
  onChangeLineHeight: (lineHeight: string) => void;
}

export const TypographyMenuButton: React.FC<TypographyMenuButtonProps> = ({
  selectionFontFamily,
  selectionFontSize,
  selectionLineHeight,
  baseFontFamily,
  baseFontSize,
  baseLineHeight,
  disabled = false,
  onChangeFontFamily,
  onChangeFontSize,
  onChangeLineHeight,
}) => {
  const [openMenu, setOpenMenu] = useState<'fontFamily' | 'fontSize' | 'lineHeight' | null>(null);
  const fontFamilyAnchorRef = useRef<HTMLDivElement | null>(null);
  const fontSizeAnchorRef = useRef<HTMLDivElement | null>(null);
  const lineHeightAnchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (disabled && openMenu) {
      setOpenMenu(null);
    }
  }, [disabled, openMenu]);

  const selectedFamily = normalizeFontFamily(selectionFontFamily);
  const activeFontOpt = FONT_FAMILY_OPTIONS.find(
    (option) => [option.value, option.cssFamily].some((family) => normalizeFontFamily(family) === selectedFamily)
  );
  const fontLabel = activeFontOpt?.label ?? selectionFontFamily.split(',')[0].replace(/["']/g, '').trim();
  const activeLhOpt = LINE_HEIGHT_OPTIONS.find((option) => option.value === selectionLineHeight);
  const lineHeightLabel = activeLhOpt?.label ?? selectionLineHeight;
  const lineHeightTitle = activeLhOpt ? `${lineHeightLabel} (${selectionLineHeight})` : lineHeightLabel;

  return (
    <>
      {/* Carattere (Font Family) */}
      <div ref={fontFamilyAnchorRef} className="m3-dropdown-anchor">
        <button
          type="button"
          className={`m3-dropdown-trigger ${openMenu === 'fontFamily' ? 'open' : ''} ${
            !disabled && (activeFontOpt?.value ?? selectionFontFamily) !== baseFontFamily ? 'tonal' : ''
          }`}
          disabled={disabled}
          aria-label="Carattere testo selezionato"
          aria-haspopup="listbox"
          aria-expanded={openMenu === 'fontFamily'}
          title={`Carattere: ${fontLabel}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (disabled) return;
            setOpenMenu((m) => (m === 'fontFamily' ? null : 'fontFamily'));
          }}
        >
          <span className="tb-font-label">{fontLabel}</span>
          <ChevronDown
            size={12}
            className={`m3-dropdown-chevron ${openMenu === 'fontFamily' ? 'open' : ''}`}
          />
        </button>

        <ToolbarPopover
          open={openMenu === 'fontFamily'}
          anchorRef={fontFamilyAnchorRef}
          onClose={() => setOpenMenu((m) => (m === 'fontFamily' ? null : m))}
          className="m3-dropdown-menu"
          style={{ minWidth: 180 }}
          role="listbox"
          ariaLabel="Carattere"
        >
          {() => (
            <>
              <div className="m3-dropdown-header">Carattere</div>
              <div className="m3-dropdown-scroll">
                {FONT_FAMILY_OPTIONS.map((opt) => {
                  const isSelected = activeFontOpt?.value === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`m3-dropdown-item ${isSelected ? 'active' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        onChangeFontFamily(opt.value);
                        setOpenMenu(null);
                      }}
                    >
                      <span className="m3-dropdown-item-main">
                        <span style={{ fontFamily: opt.cssFamily }}>{opt.label}</span>
                        {opt.value === baseFontFamily && (
                          <span className="m3-dropdown-badge">Default</span>
                        )}
                      </span>
                      {isSelected && <Check size={12} />}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </ToolbarPopover>
      </div>

      <span className="tb-divider" />

      {/* Dimensione carattere (− / valore / +) */}
      <button
        type="button"
        className="tb-btn"
        disabled={disabled || selectionFontSize <= FONT_SIZES[0]}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (disabled) return;
          const minSize = FONT_SIZES[0];
          const maxSize = FONT_SIZES[FONT_SIZES.length - 1];
          onChangeFontSize(Math.max(minSize, Math.min(maxSize, selectionFontSize - 2)));
        }}
        title="Riduci dimensione testo selezionato"
      >
        <Minus size={12} />
      </button>

      <div ref={fontSizeAnchorRef} className="m3-dropdown-anchor">
        <button
          type="button"
          className={`m3-dropdown-trigger ${openMenu === 'fontSize' ? 'open' : ''}`}
          disabled={disabled}
          aria-label="Dimensione testo selezionato"
          aria-haspopup="listbox"
          aria-expanded={openMenu === 'fontSize'}
          title="Dimensione testo selezionato"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (disabled) return;
            setOpenMenu((m) => (m === 'fontSize' ? null : 'fontSize'));
          }}
        >
          <span>{selectionFontSize}</span>
          <ChevronDown
            size={12}
            className={`m3-dropdown-chevron ${openMenu === 'fontSize' ? 'open' : ''}`}
          />
        </button>

        <ToolbarPopover
          open={openMenu === 'fontSize'}
          anchorRef={fontSizeAnchorRef}
          onClose={() => setOpenMenu((m) => (m === 'fontSize' ? null : m))}
          className="m3-dropdown-menu font-size-menu"
          role="listbox"
          ariaLabel="Dimensione testo"
        >
          {() => (
            <>
              <div className="m3-dropdown-header">Dimensione testo</div>
              <div className="m3-dropdown-scroll">
                {FONT_SIZES.map((sz) => {
                  const isSelected = selectionFontSize === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`m3-dropdown-item ${isSelected ? 'active' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        onChangeFontSize(sz);
                        setOpenMenu(null);
                      }}
                    >
                      <span className="m3-dropdown-item-main">
                        <span style={{ fontWeight: 700 }}>{sz}</span>
                        {sz === baseFontSize && <span className="m3-dropdown-badge">Default</span>}
                      </span>
                      {isSelected && <Check size={12} />}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </ToolbarPopover>
      </div>

      <button
        type="button"
        className="tb-btn"
        disabled={disabled || selectionFontSize >= FONT_SIZES[FONT_SIZES.length - 1]}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (disabled) return;
          const minSize = FONT_SIZES[0];
          const maxSize = FONT_SIZES[FONT_SIZES.length - 1];
          onChangeFontSize(Math.max(minSize, Math.min(maxSize, selectionFontSize + 2)));
        }}
        title="Aumenta dimensione testo selezionato"
      >
        <Plus size={12} />
      </button>

      <span className="tb-divider" />

      {/* Interlinea */}
      <div ref={lineHeightAnchorRef} className="m3-dropdown-anchor">
        <button
          type="button"
          className={`m3-dropdown-trigger ${openMenu === 'lineHeight' ? 'open' : ''} ${
            !disabled && selectionLineHeight !== baseLineHeight ? 'tonal' : ''
          }`}
          disabled={disabled}
          aria-label="Interlinea righe selezionate"
          aria-haspopup="listbox"
          aria-expanded={openMenu === 'lineHeight'}
          title={`Interlinea: ${lineHeightTitle}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (disabled) return;
            setOpenMenu((m) => (m === 'lineHeight' ? null : 'lineHeight'));
          }}
        >
          <ArrowUpDown size={12} style={{ opacity: 0.8 }} />
          <span>{lineHeightLabel}</span>
          <ChevronDown
            size={12}
            className={`m3-dropdown-chevron ${openMenu === 'lineHeight' ? 'open' : ''}`}
          />
        </button>

        <ToolbarPopover
          open={openMenu === 'lineHeight'}
          anchorRef={lineHeightAnchorRef}
          onClose={() => setOpenMenu((m) => (m === 'lineHeight' ? null : m))}
          className="m3-dropdown-menu line-height-menu"
          role="listbox"
          ariaLabel="Interlinea selezione"
        >
          {() => (
            <>
              <div className="m3-dropdown-header">Interlinea selezione</div>
              {LINE_HEIGHT_OPTIONS.map((opt) => {
                const isSelected = selectionLineHeight === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`m3-dropdown-item ${isSelected ? 'active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChangeLineHeight(opt.value);
                      setOpenMenu(null);
                    }}
                  >
                    <span className="m3-dropdown-item-main">
                      <span>{opt.label}</span>
                      <span className="m3-dropdown-badge">{opt.value}</span>
                    </span>
                    {isSelected && <Check size={12} />}
                  </button>
                );
              })}
            </>
          )}
        </ToolbarPopover>
      </div>
    </>
  );
};
