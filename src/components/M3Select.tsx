import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';

interface M3SelectProps<Value extends string | number> {
  label: string;
  value: Value;
  options: readonly { label: string; value: Value; triggerLabel?: string }[];
  onChange: (value: Value) => void;
  disabled?: boolean;
  inline?: boolean;
  triggerClassName?: string;
}

export function M3Select<Value extends string | number>({
  label, value, options, onChange, disabled, inline, triggerClassName,
}: M3SelectProps<Value>) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selectedOption = options[selectedIndex];
  const selectedLabel = selectedOption?.label;

  function focusOption(index: number) {
    const option = listRef.current?.children[index];
    if (option instanceof HTMLElement) {
      option.focus({ preventScroll: true });
      option.scrollIntoView({ block: 'nearest' });
    }
  }

  useLayoutEffect(() => {
    if (open) focusOption(Math.max(0, selectedIndex));
  }, [open, selectedIndex]);

  useEffect(() => {
    if (open && (disabled || options.length === 0)) {
      setOpen(false);
    }
  }, [open, disabled, options.length]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  function handleOptionKeys(event: KeyboardEvent, index: number) {
    const last = options.length - 1;
    const next = {
      ArrowDown: Math.min(last, index + 1),
      ArrowUp: Math.max(0, index - 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    focusOption(next);
  }

  function closeAndRestoreFocus() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  return (
    <div
      ref={rootRef}
      className={`m3-option-picker${inline ? ' inline' : ''}`}
      onMouseDown={(event) => {
        // Keep the surrounding editor from reclaiming focus inside a date block or on menu scrollbar drags.
        event.stopPropagation();
        if (
          event.target instanceof Element &&
          (event.target.closest('button') || event.target.closest('.m3-dropdown-menu'))
        ) {
          event.preventDefault();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
        closeAndRestoreFocus();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`m3-dropdown-trigger${triggerClassName ? ' ' + triggerClassName : ''}${open ? ' open' : ''}`}
        aria-label={selectedLabel ? `${label}: ${selectedLabel}` : label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled || options.length === 0}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        <span>{selectedOption?.triggerLabel ?? selectedLabel ?? label}</span>
        <ChevronDown size={14} className={`m3-dropdown-chevron${open ? ' open' : ''}`} />
      </button>
      {open && (
        <div className="m3-dropdown-menu">
          <div className="m3-dropdown-scroll" ref={listRef} role="listbox" aria-label={label} id={listId}>
            {options.map((option, index) => {
              const selected = index === selectedIndex;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  tabIndex={-1}
                  className={`m3-dropdown-item${selected ? ' active' : ''}`}
                  onKeyDown={(event) => handleOptionKeys(event, index)}
                  onClick={() => {
                    closeAndRestoreFocus();
                    onChange(option.value);
                  }}
                >
                  <span>{option.label}</span>
                  {selected && <Check size={14} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
