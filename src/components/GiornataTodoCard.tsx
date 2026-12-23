import React, { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { it } from 'date-fns/locale';
import {
  ArrowDown,
  ArrowRight,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Flag,
  Flame,
  FolderKanban,
  Link2,
  ListTodo,
  Maximize2,
  Minus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Note, TodoPriority, TodoStatus } from '../types';
import type { NotePatch } from './NoteEditor';
import { BulkItemCheckbox, type BulkSelectionControls } from './BulkSelection';
import { M3DatePickerDialog } from './M3DatePickerDialog';
import { NoteCitationPickerModal } from './NoteCitationPickerModal';
import { buildNoteCitationHtml } from '../utils/noteCitation';
import { sanitizeNoteHtml } from '../utils/sanitizeHtml';
import {
  DEFAULT_TODO_PRIORITY,
  TODO_PRIORITY_META,
  TODO_PRIORITY_ORDER,
  TODO_STATUS_META,
  TODO_STATUS_ORDER,
  appendChecklistItem,
  appendChecklistHtmlItem,
  collectTodoBuckets,
  extractChecklistItems,
  getEffectiveTodoStatus,
  normalizeBucketName,
  removeChecklistItem,
  setChecklistItemChecked,
} from '../utils/todoChecklist';

/**
 * Returns true when a Giornata note was created in the To-Do board (or already carries
 * To-Do board metadata like priority from prior versions) so Giornata renders it with
 * the same To-Do card graphic, while regular Giornata date boxes with checkboxes keep
 * their standard Giornata editor card.
 */
export function isTodoCreatedNote(
  note: Pick<Note, 'createdInTodo' | 'todoPriority'>
): boolean {
  return Boolean(note.createdInTodo || note.todoPriority);
}

const PRIORITY_ICON: Record<TodoPriority, React.ReactNode> = {
  low: <ArrowDown size={12} />,
  medium: <Minus size={12} />,
  high: <Flag size={12} />,
  urgent: <Flame size={12} />,
};

const STATUS_ICON: Record<TodoStatus, React.ReactNode> = {
  todo: <Circle size={12} />,
  in_progress: <Clock size={12} />,
  done: <CheckCircle2 size={12} />,
};

function formatDateLabel(dateIso: string): string {
  try {
    return format(parseISO(dateIso), 'EEE d MMM', { locale: it });
  } catch {
    return dateIso;
  }
}

function formatShortDate(dateIso: string): string {
  try {
    return format(parseISO(dateIso), 'd MMM', { locale: it });
  } catch {
    return dateIso;
  }
}

interface GiornataTodoCardProps {
  note: Note;
  allNotes: Note[];
  savedBuckets?: string[];
  isFocused: boolean;
  isSearchJump: boolean;
  isBulkSelecting: boolean;
  bulk: BulkSelectionControls;
  cardRef: (el: HTMLElement | null) => void;
  onDragStart: (e: React.DragEvent<HTMLElement>) => void;
  onSelectCard: () => void;
  onPatchNote: (noteId: string, patch: NotePatch) => void;
  onRequestDeleteNote: (note: Note) => void;
  onOpenFullscreen: () => void;
  onOpenTodo?: () => void;
  onCreateBucket?: (name: string) => string | null;
}

export const GiornataTodoCard: React.FC<GiornataTodoCardProps> = ({
  note,
  allNotes,
  savedBuckets = [],
  isFocused,
  isSearchJump,
  isBulkSelecting,
  bulk,
  cardRef,
  onDragStart,
  onSelectCard,
  onPatchNote,
  onRequestDeleteNote,
  onOpenFullscreen,
  onOpenTodo,
  onCreateBucket,
}) => {
  const [itemDraft, setItemDraft] = useState('');
  const [bucketMenuOpen, setBucketMenuOpen] = useState(false);
  const [bucketDraft, setBucketDraft] = useState('');
  const [datePickerField, setDatePickerField] = useState<'start' | 'due' | null>(null);
  const [citationOpen, setCitationOpen] = useState(false);

  const todayIso = useMemo(() => format(new Date(), 'yyyy-MM-dd'), []);
  const status: TodoStatus = getEffectiveTodoStatus(note) || 'todo';
  const items = useMemo(() => extractChecklistItems(note.contentHtml), [note.contentHtml]);
  const checked = useMemo(() => items.filter((i) => i.checked).length, [items]);
  const pct = items.length ? Math.round((checked / items.length) * 100) : 0;
  const priority: TodoPriority = note.todoPriority || DEFAULT_TODO_PRIORITY;
  const dueIso = note.todoDueDate || null;
  const noteBucket = normalizeBucketName(note.todoBucket);
  const isOverdue = Boolean(dueIso && status !== 'done' && dueIso < todayIso);
  const isDueToday = Boolean(dueIso && status !== 'done' && dueIso === todayIso);
  const allBuckets = useMemo(
    () => collectTodoBuckets(allNotes, savedBuckets),
    [allNotes, savedBuckets]
  );

  const cyclePriority = () => {
    const idx = TODO_PRIORITY_ORDER.indexOf(priority);
    const next = TODO_PRIORITY_ORDER[(idx + 1) % TODO_PRIORITY_ORDER.length];
    onPatchNote(note.id, { todoPriority: next });
  };

  const assignBucket = (bucketName: string | null) => {
    const clean = normalizeBucketName(bucketName);
    const resolved = clean ? onCreateBucket?.(clean) || clean : null;
    onPatchNote(note.id, { todoBucket: resolved });
    setBucketMenuOpen(false);
    setBucketDraft('');
  };

  const submitItem = () => {
    const text = itemDraft.trim();
    if (!text) return;
    const nextHtml = appendChecklistItem(note.contentHtml, text);
    onPatchNote(note.id, { contentHtml: nextHtml });
    setItemDraft('');
  };

  return (
    <>
      <article
        ref={cardRef}
        data-note-id={note.id}
        draggable={!isBulkSelecting}
        onDragStart={onDragStart}
        className={`todo-card giornata-todo-card status-${status} ${
          bulk.selected?.has(note.id) ? 'bulk-item-selected' : ''
        } ${isFocused ? 'focused' : ''} ${isSearchJump ? 'search-jump-card' : ''}`}
        tabIndex={-1}
        onClick={(e) => {
          onSelectCard();
          if (isBulkSelecting) return;
          const target = e.target as HTMLElement | null;
          if (
            target?.closest(
              'button, input, textarea, select, a, label, form, .todo-card-bucket-drawer'
            )
          ) {
            return;
          }
          if (window.getSelection()?.toString()) return;
          onOpenFullscreen();
        }}
      >
        <div className="todo-card-top">
          <div className="giornata-todo-top-left">
            <BulkItemCheckbox
              id={note.id}
              label={note.title.trim() || 'Box senza titolo'}
              controls={bulk}
            />
            <span className={`giornata-todo-status-pill status-${status}`}>
              {STATUS_ICON[status]}
              <span>{TODO_STATUS_META[status].label}</span>
            </span>
            <button
              type="button"
              className="todo-card-date todo-card-date-btn"
              title="Clicca per modificare la data di inizio"
              onClick={() => setDatePickerField('start')}
            >
              <CalendarDays size={12} />
              <span>{formatDateLabel(note.dateIso)}</span>
            </button>
          </div>
          <div className="todo-card-actions">
            {onOpenTodo && (
              <button
                type="button"
                className="icon-btn-sm"
                title="Apri nella sezione To-Do"
                aria-label="Apri nella sezione To-Do"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenTodo();
                }}
              >
                <ListTodo size={13} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn-sm"
              title="Sposta nel Cestino"
              aria-label="Sposta nel Cestino"
              onClick={(e) => {
                e.stopPropagation();
                onRequestDeleteNote(note);
              }}
            >
              <Trash2 size={13} />
            </button>
            <button
              type="button"
              className="icon-btn-sm"
              title="Apri box a tutto schermo"
              aria-label="Apri box a tutto schermo"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenFullscreen();
              }}
            >
              <Maximize2 size={12} />
            </button>
          </div>
        </div>

        <div className="todo-card-title">
          {note.title.trim() || note.linkedEvent?.title || 'Box senza titolo'}
        </div>

        <div className="todo-card-meta-row">
          <button
            type="button"
            className={`todo-priority-badge priority-${priority}`}
            title="Clicca per cambiare priorità"
            onClick={cyclePriority}
          >
            {PRIORITY_ICON[priority]}
            <span>{TODO_PRIORITY_META[priority].label}</span>
          </button>
          <button
            type="button"
            className={`todo-due-badge ${dueIso ? '' : 'is-add'} ${
              isOverdue ? 'overdue' : isDueToday ? 'due-today' : ''
            }`}
            title={
              dueIso
                ? `Scadenza: ${formatDateLabel(dueIso)} (clicca per modificare)`
                : 'Imposta una scadenza'
            }
            onClick={() => setDatePickerField('due')}
          >
            <CalendarClock size={12} />
            <span>{dueIso ? `Scad. ${formatShortDate(dueIso)}` : '+ Scadenza'}</span>
          </button>
          <button
            type="button"
            className={`todo-bucket-badge ${noteBucket ? '' : 'is-add'}`}
            title={
              noteBucket
                ? `Bucket: ${noteBucket} (clicca per cambiare)`
                : 'Assegna a un bucket'
            }
            onClick={() => {
              setBucketMenuOpen((cur) => !cur);
              setBucketDraft('');
            }}
          >
            <FolderKanban size={11} />
            <span>{noteBucket || '+ Bucket'}</span>
          </button>
        </div>

        {bucketMenuOpen && (
          <div className="todo-card-bucket-drawer">
            <div className="todo-bucket-picker-chips">
              <button
                type="button"
                className={`todo-bucket-choice ${!noteBucket ? 'selected' : ''}`}
                onClick={() => assignBucket(null)}
              >
                Nessuno
              </button>
              {allBuckets.map((b) => {
                const isSelected =
                  noteBucket !== null &&
                  noteBucket.toLocaleLowerCase('it') === b.toLocaleLowerCase('it');
                return (
                  <button
                    key={b}
                    type="button"
                    className={`todo-bucket-choice ${isSelected ? 'selected' : ''}`}
                    onClick={() => assignBucket(b)}
                  >
                    {b}
                  </button>
                );
              })}
            </div>
            <form
              className="todo-bucket-create-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (bucketDraft.trim()) assignBucket(bucketDraft);
              }}
            >
              <input
                type="text"
                className="todo-input"
                placeholder="Nuovo bucket..."
                value={bucketDraft}
                maxLength={48}
                onChange={(e) => setBucketDraft(e.target.value)}
              />
              <button
                type="submit"
                className="todo-add-item-btn"
                disabled={!bucketDraft.trim()}
                title="Crea e assegna bucket"
                aria-label="Crea e assegna bucket"
              >
                <Plus size={14} />
              </button>
            </form>
          </div>
        )}

        {items.length > 0 && (
          <div className="todo-progress" aria-label={`${checked} di ${items.length} completate`}>
            <div className="todo-progress-track">
              <div className="todo-progress-fill" style={{ width: `${pct}%` }} />
            </div>
            <span className="todo-progress-label">
              {checked}/{items.length}
            </span>
          </div>
        )}

        <ul className="todo-items">
          {items.map((item) => (
            <li key={item.index} className={item.checked ? 'checked' : ''}>
              <button
                type="button"
                className="todo-check"
                role="checkbox"
                aria-checked={item.checked}
                aria-label={item.text || 'Voce'}
                onClick={() => {
                  const next = setChecklistItemChecked(
                    note.contentHtml,
                    item.index,
                    !item.checked
                  );
                  if (next !== null) onPatchNote(note.id, { contentHtml: next });
                }}
              >
                {item.checked && <Check size={12} strokeWidth={3} />}
              </button>
              {item.html && item.html.includes('<a') ? (
                <span
                  className="todo-item-text"
                  dangerouslySetInnerHTML={{ __html: sanitizeNoteHtml(item.html) }}
                />
              ) : (
                <span className="todo-item-text">{item.text || '—'}</span>
              )}
              <button
                type="button"
                className="todo-item-remove"
                title="Elimina voce"
                aria-label={`Elimina ${item.text || 'voce'}`}
                onClick={() => {
                  const next = removeChecklistItem(note.contentHtml, item.index);
                  if (next !== null) onPatchNote(note.id, { contentHtml: next });
                }}
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>

        <form
          className="todo-add-item"
          onSubmit={(e) => {
            e.preventDefault();
            submitItem();
          }}
        >
          <input
            type="text"
            className="todo-input"
            placeholder="Aggiungi voce"
            value={itemDraft}
            onChange={(e) => setItemDraft(e.target.value)}
          />
          <button
            type="button"
            className="todo-cite-item-btn"
            title="Cita nota o box data"
            aria-label="Cita nota o box data"
            onClick={() => setCitationOpen(true)}
          >
            <Link2 size={14} />
          </button>
          <button
            type="submit"
            className="todo-add-item-btn"
            disabled={!itemDraft.trim()}
            title="Aggiungi voce"
            aria-label="Aggiungi voce"
          >
            <Plus size={15} />
          </button>
        </form>

        <div className="todo-move-chips" aria-label="Sposta in">
          {TODO_STATUS_ORDER.filter((s) => s !== status).map((s) => (
            <button
              key={s}
              type="button"
              className={`todo-move-chip status-${s}`}
              onClick={() => onPatchNote(note.id, { todoStatus: s })}
            >
              <ArrowRight size={11} />
              {TODO_STATUS_META[s].shortLabel}
            </button>
          ))}
        </div>
      </article>

      <M3DatePickerDialog
        open={datePickerField !== null}
        title={datePickerField === 'due' ? 'Scadenza' : 'Data di inizio'}
        value={datePickerField === 'due' ? dueIso : note.dateIso}
        allowClear={datePickerField === 'due'}
        onSelect={(pickedIso) => {
          if (datePickerField === 'start') {
            if (pickedIso) onPatchNote(note.id, { dateIso: pickedIso });
          } else if (datePickerField === 'due') {
            onPatchNote(note.id, { todoDueDate: pickedIso });
          }
          setDatePickerField(null);
        }}
        onClose={() => setDatePickerField(null)}
      />

      <NoteCitationPickerModal
        open={citationOpen}
        excludeNoteId={note.id}
        onSelect={(citedNote) => {
          const prefix = itemDraft.trim();
          const linkHtml = buildNoteCitationHtml(citedNote);
          const itemHtml = prefix
            ? `${prefix
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')} ${linkHtml}`
            : linkHtml;
          const nextHtml = appendChecklistHtmlItem(note.contentHtml, itemHtml);
          onPatchNote(note.id, { contentHtml: nextHtml });
          setItemDraft('');
        }}
        onClose={() => setCitationOpen(false)}
      />
    </>
  );
};
