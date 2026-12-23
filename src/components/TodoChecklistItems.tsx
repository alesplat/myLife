import React, { useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { sanitizeNoteHtml } from '../utils/sanitizeHtml';
import {
  type ChecklistItemInfo,
  removeChecklistItem,
  setChecklistItemChecked,
  updateChecklistItemText,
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

  const startEdit = (item: ChecklistItemInfo) => {
    setEditingIndex(item.index);
    setEditDraft(item.text);
  };

  const cancelEdit = () => {
    setEditingIndex(null);
    setEditDraft('');
  };

  const commitEdit = (index: number) => {
    const next = updateChecklistItemText(contentHtml, index, editDraft);
    if (next !== null) {
      onPatchNote(noteId, { contentHtml: next });
    }
    setEditingIndex(null);
    setEditDraft('');
  };

  return (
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
                className="todo-item-edit-wrap"
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="text"
                  className="todo-item-edit-input"
                  value={editDraft}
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
                  onBlur={() => commitEdit(item.index)}
                />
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
                  title="Modifica voce"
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
  );
};
