import React, { useRef, useState } from 'react';
import { Check, Link2, Pencil, X } from 'lucide-react';
import { NoteCitationPickerModal } from './NoteCitationPickerModal';
import { buildNoteCitationHref, buildNoteCitationHtml, formatNoteCitationLabel } from '../utils/noteCitation';
import { sanitizeNoteHtml } from '../utils/sanitizeHtml';
import {
  type ChecklistItemInfo,
  type ChecklistLinkToken,
  composeChecklistItemHtml,
  removeChecklistItem,
  setChecklistItemChecked,
  splitChecklistItemHtml,
  updateChecklistItemHtml,
} from '../utils/todoChecklist';

interface TodoChecklistItemsProps {
  noteId: string;
  contentHtml: string;
  items: ChecklistItemInfo[];
  onPatchNote: (noteId: string, patch: { contentHtml: string }) => void;
}

export const TodoChecklistItems: React.FC<TodoChecklistItemsProps> = ({
  noteId,
  contentHtml,
  items,
  onPatchNote,
}) => {
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editLinks, setEditLinks] = useState<ChecklistLinkToken[]>([]);
  const [citationOpen, setCitationOpen] = useState(false);
  const citationOpenRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const startEdit = (item: ChecklistItemInfo) => {
    const parsed = splitChecklistItemHtml(item.html || item.text);
    setEditingIndex(item.index);
    setEditDraft(parsed.text);
    setEditLinks(parsed.links);
  };

  const cancelEdit = () => {
    setEditingIndex(null);
    setEditDraft('');
    setEditLinks([]);
    setCitationOpen(false);
    citationOpenRef.current = false;
  };

  const commitEdit = (
    index: number,
    textValue: string = editDraft,
    linksValue: ChecklistLinkToken[] = editLinks
  ) => {
    const composed = composeChecklistItemHtml(textValue, linksValue);
    if (composed) {
      const next = updateChecklistItemHtml(contentHtml, index, composed);
      if (next !== null) {
        onPatchNote(noteId, { contentHtml: next });
      }
    }
    setEditingIndex(null);
    setEditDraft('');
    setEditLinks([]);
  };

  return (
    <>
      <ul className="todo-items">
        {items.map((item) => {
          const isEditing = editingIndex === item.index;
          return (
            <li
              key={item.index}
              className={`${item.checked ? 'checked' : ''}${isEditing ? ' editing' : ''}`}
            >
              <button
                type="button"
                className="todo-check"
                role="checkbox"
                aria-checked={item.checked}
                aria-label={item.text || 'Voce'}
                onClick={(e) => {
                  e.stopPropagation();
                  const next = setChecklistItemChecked(
                    contentHtml,
                    item.index,
                    !item.checked
                  );
                  if (next !== null) onPatchNote(noteId, { contentHtml: next });
                }}
              >
                {item.checked && <Check size={12} strokeWidth={3} />}
              </button>

              {isEditing ? (
                <div
                  className="todo-item-edit-box"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="todo-item-edit-wrap">
                    <input
                      ref={inputRef}
                      type="text"
                      className="todo-item-edit-input"
                      value={editDraft}
                      placeholder={
                        editLinks.length > 0 ? 'Testo opzionale...' : 'Modifica voce...'
                      }
                      autoFocus
                      aria-label="Modifica voce checklist"
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          commitEdit(item.index);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          cancelEdit();
                        }
                      }}
                      onBlur={(e) => {
                        if (citationOpenRef.current) return;
                        const nextEl = e.relatedTarget as HTMLElement | null;
                        if (nextEl?.closest('.todo-item-edit-box, .note-citation-backdrop')) {
                          return;
                        }
                        commitEdit(item.index);
                      }}
                    />
                    <button
                      type="button"
                      className="todo-item-cite-btn"
                      title="Collega nota o box data"
                      aria-label="Collega nota o box data"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        citationOpenRef.current = true;
                        setCitationOpen(true);
                      }}
                    >
                      <Link2 size={13} />
                    </button>
                    <button
                      type="button"
                      className="todo-item-confirm"
                      title="Salva modifica"
                      aria-label="Salva modifica"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        commitEdit(item.index);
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
                        cancelEdit();
                      }}
                    >
                      <X size={13} />
                    </button>
                  </div>

                  {editLinks.length > 0 && (
                    <div className="todo-item-edit-links" aria-label="Collegamenti nella voce">
                      {editLinks.map((link, linkIdx) => (
                        <span key={`${link.href}-${linkIdx}`} className="todo-item-edit-link-chip">
                          <Link2 size={11} />
                          <span className="todo-item-edit-link-label">{link.label}</span>
                          <button
                            type="button"
                            className="todo-item-edit-link-remove"
                            title="Rimuovi collegamento"
                            aria-label={`Rimuovi collegamento ${link.label}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditLinks((prev) => prev.filter((_, i) => i !== linkIdx));
                            }}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {item.html && item.html.includes('<a') ? (
                    <span
                      className="todo-item-text todo-item-editable"
                      title="Clicca per modificare la voce"
                      onClick={(e) => {
                        if ((e.target as HTMLElement | null)?.closest('a')) return;
                        if (window.getSelection()?.toString()) return;
                        e.stopPropagation();
                        startEdit(item);
                      }}
                      dangerouslySetInnerHTML={{ __html: sanitizeNoteHtml(item.html) }}
                    />
                  ) : (
                    <span
                      className="todo-item-text todo-item-editable"
                      title="Clicca per modificare la voce"
                      onClick={(e) => {
                        if (window.getSelection()?.toString()) return;
                        e.stopPropagation();
                        startEdit(item);
                      }}
                    >
                      {item.text || '—'}
                    </span>
                  )}
                  <button
                    type="button"
                    className="todo-item-edit"
                    title="Modifica voce o collegamenti"
                    aria-label={`Modifica ${item.text || 'voce'}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      startEdit(item);
                    }}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    className="todo-item-remove"
                    title="Elimina voce"
                    aria-label={`Elimina ${item.text || 'voce'}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = removeChecklistItem(contentHtml, item.index);
                      if (next !== null) onPatchNote(noteId, { contentHtml: next });
                    }}
                  >
                    <X size={13} />
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>

      <NoteCitationPickerModal
        open={citationOpen}
        excludeNoteId={noteId}
        onSelect={(citedNote) => {
          const href = buildNoteCitationHref(citedNote.id);
          const label = formatNoteCitationLabel(citedNote);
          const html = buildNoteCitationHtml(citedNote);
          setEditLinks((prev) =>
            prev.some((l) => l.href === href) ? prev : [...prev, { href, label, html }]
          );
        }}
        onClose={() => {
          setCitationOpen(false);
          citationOpenRef.current = false;
          requestAnimationFrame(() => inputRef.current?.focus());
        }}
      />
    </>
  );
};
