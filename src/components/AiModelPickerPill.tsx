import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import type { AiModelOption } from '../services/aiService';

export interface AiModelPickerPillProps {
  prefix?: string;
  value: string;
  displayValue?: string;
  options: AiModelOption[];
  loading?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  title?: string;
  onSelect: (model: string) => void;
}

export const AiModelPickerPill: React.FC<AiModelPickerPillProps> = ({
  prefix,
  value,
  displayValue,
  options,
  loading = false,
  disabled = false,
  ariaLabel,
  title,
  onSelect,
}) => {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    minWidth: number;
    maxHeight: number;
    ready: boolean;
  }>({ top: 0, left: 8, minWidth: 220, maxHeight: 240, ready: false });

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }

    const updatePosition = () => {
      const anchor = triggerRef.current;
      if (!anchor) return;

      const rect = anchor.getBoundingClientRect();
      const vv = window.visualViewport;
      const vpWidth = vv ? vv.width : window.innerWidth;
      const vpHeight = vv ? vv.height : window.innerHeight;
      const vpOffsetTop = vv ? vv.offsetTop : 0;
      const vpOffsetLeft = vv ? vv.offsetLeft : 0;

      const margin = 10;
      const menuWidth = Math.min(Math.max(rect.width, 236), vpWidth - margin * 2);
      const spaceBelow = vpOffsetTop + vpHeight - rect.bottom - margin - 6;
      const spaceAbove = rect.top - vpOffsetTop - margin - 6;

      const openAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
      const availableHeight = openAbove ? spaceAbove : spaceBelow;
      const maxHeight = Math.max(120, Math.min(250, Math.floor(availableHeight)));

      const menuRect = menuRef.current?.getBoundingClientRect();
      const estimatedHeight = menuRect ? Math.min(menuRect.height, maxHeight) : maxHeight;

      const top = openAbove
        ? Math.max(vpOffsetTop + margin, rect.top - estimatedHeight - 6)
        : Math.min(rect.bottom + 6, vpOffsetTop + vpHeight - estimatedHeight - margin);

      const minLeft = vpOffsetLeft + margin;
      const maxLeft = Math.max(minLeft, vpOffsetLeft + vpWidth - menuWidth - margin);
      const left = Math.max(minLeft, Math.min(rect.left, maxLeft));

      setCoords({
        top: Math.round(top),
        left: Math.round(left),
        minWidth: Math.round(menuWidth),
        maxHeight,
        ready: true,
      });
    };

    updatePosition();
    const rafId = window.requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (ev: MouseEvent | TouchEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('mousedown', onOutside, true);
    document.addEventListener('touchstart', onOutside, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onOutside, true);
      document.removeEventListener('touchstart', onOutside, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const effectiveOptions: AiModelOption[] =
    options.some((opt) => opt.value === value) || !value
      ? options
      : [{ value, label: value }, ...options];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`ai-model-inline ai-model-inline-btn ${open ? 'open' : ''}`}
        style={{ maxWidth: '100%' }}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={title}
        disabled={disabled}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
      >
        {prefix && <span className="ai-model-tag-prefix">{prefix}</span>}
        <span className="ai-model-inline-text">{displayValue ?? value}</span>
        <ChevronDown
          size={11}
          className={`ai-model-inline-chevron ${open ? 'open' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            data-ai-model-menu="true"
            data-toolbar-popover="true"
            className="m3-dropdown-menu ai-model-picker-menu"
            role="listbox"
            aria-label={ariaLabel}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              minWidth: coords.minWidth,
              maxWidth: 'min(320px, calc(100vw - 20px))',
              maxHeight: coords.maxHeight,
              zIndex: 4500,
              visibility: coords.ready ? 'visible' : 'hidden',
            }}
          >
            <div className="m3-dropdown-scroll ai-model-picker-scroll">
              {loading && (
                <div className="ai-model-picker-hint">Aggiornamento modelli…</div>
              )}
              {effectiveOptions.map((opt) => {
                const selected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`m3-dropdown-option ai-model-picker-option ${selected ? 'selected' : ''}`}
                    title={opt.value}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onSelect(opt.value);
                      setOpen(false);
                    }}
                  >
                    <span className="ai-model-picker-option-text">{opt.label}</span>
                    {selected && <Check size={13} className="ai-model-picker-check" />}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
