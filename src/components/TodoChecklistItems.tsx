import React, { useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { TodoRichItemInput } from './TodoRichItemInput';
import { sanitizeNoteHtml } from '../utils/sanitizeHtml';
import {
  type ChecklistItemInfo,
  removeChecklistItem,
  setChecklistItemChecked,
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

  const startEdit = (item: ChecklistItemInfo) => {
    setEditingIndex(item.index);
  };

  const cancelEdit = () => {
    setEditingIndex(null);
  };

  const commitEdit = (index: number, innerHtml: string) => {
    if (innerHtml.trim()) {
      const next = updateChecklistItemHtml(contentHtml, index, innerHtml);
      if (next !== null) {
        onPatchNote(noteId, { contentHtml: next });
      }
    }
    setEditingIndex(null);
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
              <TodoRichItemInput
                noteId={noteId}
                initialHtml={item.html || item.text}
                placeholder="Modifica voce..."
                autoFocus
                mode="edit"
                onSubmitHtml={(innerHtml) => commitEdit(item.index, innerHtml)}
                onCancel={cancelEdit}
              />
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
  );
};
