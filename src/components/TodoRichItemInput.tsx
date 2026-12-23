import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Link2, Plus, X } from 'lucide-react';
import { NoteCitationPickerModal } from './NoteCitationPickerModal';
import { buildNoteCitationHref, formatNoteCitationLabel } from '../utils/noteCitation';
import { sanitizeNoteHtml } from '../utils/sanitizeHtml';

interface TodoRichItemInputProps {
  noteId: string;
  initialHtml?: string;
  placeholder?: string;
  autoFocus?: boolean;
  mode: 'add' | 'edit';
  onSubmitHtml: (innerHtml: string) => void;
  onCancel?: () => void;
}

/** Converts saved checklist item HTML into contentEditable-ready inline HTML (atomic link pills). */
function toEditableHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  const clean = sanitizeNoteHtml(rawHtml);
  const container = document.createElement('div');
  container.innerHTML = clean;
  container.querySelectorAll('a[href]').forEach((a) => {
    a.setAttribute('contenteditable', 'false');
    a.setAttribute('tabindex', '-1');
  });
  return container.innerHTML;
}

/** Extracts clean, single-line sanitized inline HTML from the contentEditable element. */
function serializeEditableHtml(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('br').forEach((br) => br.replaceWith(document.createTextNode(' ')));
  clone.querySelectorAll('a[href]').forEach((a) => {
    a.removeAttribute('contenteditable');
    a.removeAttribute('tabindex');
  });
  // Unwrap any stray block wrappers browsers occasionally insert
  clone.querySelectorAll('div, p').forEach((block) => {
    const frag = document.createDocumentFragment();
    while (block.firstChild) frag.appendChild(block.firstChild);
    block.replaceWith(frag);
  });
  const sanitized = sanitizeNoteHtml(clone.innerHTML)
    .replace(/&nbsp;/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Verify there is either visible text or an anchor link
  const check = document.createElement('div');
  check.innerHTML = sanitized;
  const hasText = Boolean((check.textContent || '').trim());
  const hasLink = Boolean(check.querySelector('a[href]'));
  if (!hasText && !hasLink) return '';
  return sanitized;
}

/** Finds an adjacent atomic <a> citation link immediately before (backward) or after (forward) a collapsed caret. */
function findAdjacentAnchor(
  root: HTMLElement,
  range: Range,
  direction: 'backward' | 'forward'
): HTMLAnchorElement | null {
  if (!range.collapsed) return null;
  const { startContainer, startOffset } = range;

  const isEmptyText = (node: globalThis.Node | null): boolean =>
    Boolean(node && node.nodeType === globalThis.Node.TEXT_NODE && (node.textContent || '').length === 0);

  if (startContainer.nodeType === globalThis.Node.TEXT_NODE) {
    const text = startContainer.textContent || '';
    if (direction === 'backward' && startOffset === 0) {
      let prev: globalThis.Node | null = startContainer.previousSibling;
      while (isEmptyText(prev)) prev = prev!.previousSibling;
      if (prev instanceof HTMLAnchorElement) return prev;
    } else if (direction === 'forward' && startOffset === text.length) {
      let next: globalThis.Node | null = startContainer.nextSibling;
      while (isEmptyText(next)) next = next!.nextSibling;
      if (next instanceof HTMLAnchorElement) return next;
    }
    return null;
  }

  if (startContainer === root || startContainer instanceof HTMLElement) {
    const children = startContainer.childNodes;
    if (direction === 'backward') {
      let idx = startOffset - 1;
      while (idx >= 0 && isEmptyText(children[idx])) idx -= 1;
      const candidate = idx >= 0 ? children[idx] : null;
      if (candidate instanceof HTMLAnchorElement) return candidate;
    } else {
      let idx = startOffset;
      while (idx < children.length && isEmptyText(children[idx])) idx += 1;
      const candidate = idx < children.length ? children[idx] : null;
      if (candidate instanceof HTMLAnchorElement) return candidate;
    }
  }
  return null;
}

export const TodoRichItemInput: React.FC<TodoRichItemInputProps> = ({
  noteId,
  initialHtml = '',
  placeholder = 'Aggiungi voce',
  autoFocus = false,
  mode,
  onSubmitHtml,
  onCancel,
}) => {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const citationOpenRef = useRef(false);
  const [citationOpen, setCitationOpen] = useState(false);
  const [hasContent, setHasContent] = useState(() => Boolean(initialHtml.trim()));

  const syncHasContent = useCallback(() => {
    const el = editorRef.current;
    if (!el) {
      setHasContent(false);
      return;
    }
    const text = (el.textContent || '').replace(/\u00a0/g, ' ').trim();
    const hasLink = Boolean(el.querySelector('a[href]'));
    setHasContent(Boolean(text || hasLink));
  }, []);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    el.innerHTML = toEditableHtml(initialHtml);
    syncHasContent();
    if (autoFocus) {
      el.focus();
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }, [initialHtml, autoFocus, syncHasContent]);

  const captureSelectionRange = useCallback(() => {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  }, []);

  const submit = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const serialized = serializeEditableHtml(el);
    if (mode === 'add') {
      if (!serialized) return;
      onSubmitHtml(serialized);
      el.innerHTML = '';
      savedRangeRef.current = null;
      setHasContent(false);
      return;
    }
    onSubmitHtml(serialized);
  }, [mode, onSubmitHtml]);

  const insertCitationAtCursor = useCallback(
    (href: string, label: string) => {
      const el = editorRef.current;
      if (!el) return;
      el.focus();

      const sel = window.getSelection();
      let range: Range;
      if (savedRangeRef.current && el.contains(savedRangeRef.current.commonAncestorContainer)) {
        range = savedRangeRef.current.cloneRange();
      } else if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        range = sel.getRangeAt(0).cloneRange();
      } else {
        range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
      }

      range.deleteContents();

      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.className = 'note-link note-citation-link';
      anchor.setAttribute('contenteditable', 'false');
      anchor.setAttribute('tabindex', '-1');
      anchor.textContent = label;

      const spaceAfter = document.createTextNode('\u00a0');
      const frag = document.createDocumentFragment();
      frag.appendChild(anchor);
      frag.appendChild(spaceAfter);
      range.insertNode(frag);

      // Place caret immediately after the trailing space so typing continues smoothly
      const afterRange = document.createRange();
      afterRange.setStartAfter(spaceAfter);
      afterRange.collapse(true);
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(afterRange);
      }
      savedRangeRef.current = afterRange.cloneRange();
      syncHasContent();
    },
    [syncHasContent]
  );

  return (
    <>
      <div
        className={mode === 'add' ? 'todo-add-item todo-rich-add-item' : 'todo-item-edit-wrap'}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-label={mode === 'add' ? placeholder : 'Modifica voce checklist'}
          aria-multiline="false"
          data-placeholder={placeholder}
          className={`todo-rich-input ${mode === 'edit' ? 'is-edit' : ''} ${
            hasContent ? 'has-content' : 'is-empty'
          }`}
          onInput={() => {
            captureSelectionRange();
            syncHasContent();
          }}
          onKeyUp={captureSelectionRange}
          onMouseUp={captureSelectionRange}
          onClick={(e) => {
            e.stopPropagation();
            const clickedAnchor = (e.target as HTMLElement | null)?.closest('a');
            if (clickedAnchor && editorRef.current?.contains(clickedAnchor)) {
              e.preventDefault();
              const sel = window.getSelection();
              if (sel) {
                const after = document.createRange();
                after.setStartAfter(clickedAnchor);
                after.collapse(true);
                sel.removeAllRanges();
                sel.addRange(after);
                savedRangeRef.current = after.cloneRange();
              }
              return;
            }
            captureSelectionRange();
          }}
          onPaste={(e) => {
            e.preventDefault();
            const text = e.clipboardData.getData('text/plain').replace(/\r?\n+/g, ' ');
            if (text) {
              document.execCommand('insertText', false, text);
              syncHasContent();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              submit();
              return;
            }
            if (e.key === 'Escape' && mode === 'edit') {
              e.preventDefault();
              e.stopPropagation();
              onCancel?.();
              return;
            }
            if ((e.key === 'Backspace' || e.key === 'Delete') && editorRef.current) {
              const sel = window.getSelection();
              if (sel && sel.rangeCount > 0) {
                const range = sel.getRangeAt(0);
                const adjacent = findAdjacentAnchor(
                  editorRef.current,
                  range,
                  e.key === 'Backspace' ? 'backward' : 'forward'
                );
                if (adjacent) {
                  e.preventDefault();
                  e.stopPropagation();
                  const parent = adjacent.parentNode;
                  const nextSibling = adjacent.nextSibling;
                  adjacent.remove();
                  if (parent) {
                    const newRange = document.createRange();
                    if (nextSibling && parent.contains(nextSibling)) {
                      newRange.setStartBefore(nextSibling);
                    } else {
                      newRange.selectNodeContents(editorRef.current);
                      newRange.collapse(false);
                    }
                    newRange.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(newRange);
                    savedRangeRef.current = newRange.cloneRange();
                  }
                  syncHasContent();
                }
              }
            }
          }}
          onBlur={(e) => {
            captureSelectionRange();
            if (mode !== 'edit') return;
            if (citationOpenRef.current) return;
            const nextEl = e.relatedTarget as HTMLElement | null;
            if (nextEl?.closest('.todo-item-edit-wrap, .note-citation-backdrop')) {
              return;
            }
            submit();
          }}
        />

        <button
          type="button"
          className={mode === 'add' ? 'todo-cite-item-btn' : 'todo-item-cite-btn'}
          title="Cita nota o box data nel testo"
          aria-label="Cita nota o box data nel testo"
          onMouseDown={(e) => {
            e.preventDefault();
            captureSelectionRange();
          }}
          onClick={(e) => {
            e.stopPropagation();
            captureSelectionRange();
            citationOpenRef.current = true;
            setCitationOpen(true);
          }}
        >
          <Link2 size={mode === 'add' ? 14 : 13} />
        </button>

        {mode === 'add' ? (
          <button
            type="button"
            className="todo-add-item-btn"
            disabled={!hasContent}
            title="Aggiungi voce"
            aria-label="Aggiungi voce"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              submit();
            }}
          >
            <Plus size={15} />
          </button>
        ) : (
          <>
            <button
              type="button"
              className="todo-item-confirm"
              title="Salva modifica"
              aria-label="Salva modifica"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                submit();
              }}
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              className="todo-item-cancel"
              title="Annulla modifica"
              aria-label="Annulla modifica"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onCancel?.();
              }}
            >
              <X size={13} />
            </button>
          </>
        )}
      </div>

      <NoteCitationPickerModal
        open={citationOpen}
        excludeNoteId={noteId}
        onSelect={(citedNote) => {
          const href = buildNoteCitationHref(citedNote.id);
          const label = formatNoteCitationLabel(citedNote);
          // Close modal first, then insert into focused rich input
          citationOpenRef.current = false;
          setCitationOpen(false);
          requestAnimationFrame(() => {
            insertCitationAtCursor(href, label);
          });
        }}
        onClose={() => {
          citationOpenRef.current = false;
          setCitationOpen(false);
          requestAnimationFrame(() => editorRef.current?.focus());
        }}
      />
    </>
  );
};
