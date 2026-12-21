import React, { useMemo, useState } from 'react';
import { format, parseISO, isValid } from 'date-fns';
import { it } from 'date-fns/locale';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  ExternalLink,
  Flame,
  ListTodo,
  Loader,
  Minus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Note, TodoPriority, TodoStatus } from '../types';
import {
  DEFAULT_TODO_PRIORITY,
  TODO_PRIORITY_META,
  TODO_PRIORITY_ORDER,
  TODO_STATUS_META,
  TODO_STATUS_ORDER,
  appendChecklistItem,
  extractChecklistItems,
  getEffectiveTodoStatus,
  removeChecklistItem,
  setChecklistItemChecked,
} from '../utils/todoChecklist';

const TODO_DRAG_MIME = 'application/x-mylife-todo-note-id';

const STATUS_ICON: Record<TodoStatus, React.ReactNode> = {
  todo: <Circle size={15} />,
  in_progress: <Loader size={15} />,
  done: <CheckCircle2 size={15} />,
};

const PRIORITY_ICON: Record<TodoPriority, React.ReactNode> = {
  low: <ArrowDown size={12} />,
  medium: <Minus size={12} />,
  high: <ArrowUp size={12} />,
  urgent: <Flame size={12} />,
};

export interface CreateTodoPayload {
  status: TodoStatus;
  title: string;
  dateIso: string;
  todoDueDate: string | null;
  todoPriority: TodoPriority;
}

interface TodoBoardViewProps {
  notes: Note[];
  environmentId: string;
  defaultEnvironmentId: string;
  onPatchNote: (
    noteId: string,
    patch: {
      contentHtml?: string;
      todoStatus?: TodoStatus | null;
      todoDueDate?: string | null;
      todoPriority?: TodoPriority | null;
    }
  ) => void;
  onCreateTodo: (payload: CreateTodoPayload) => void;
  onOpenInGiornata: (note: Note) => void;
  onRequestDeleteNote: (note: Note) => void;
}

function formatDateLabel(dateIso: string): string {
  const d = parseISO(dateIso);
  if (!isValid(d)) return dateIso;
  return format(d, 'EEE d MMM yyyy', { locale: it });
}

function formatShortDate(dateIso: string): string {
  const d = parseISO(dateIso);
  if (!isValid(d)) return dateIso;
  return format(d, 'd MMM', { locale: it });
}

export const TodoBoardView: React.FC<TodoBoardViewProps> = ({
  notes,
  environmentId,
  defaultEnvironmentId,
  onPatchNote,
  onCreateTodo,
  onOpenInGiornata,
  onRequestDeleteNote,
}) => {
  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const [dragOver, setDragOver] = useState<TodoStatus | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [creatingIn, setCreatingIn] = useState<TodoStatus | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newStartDate, setNewStartDate] = useState(todayIso);
  const [newDueDate, setNewDueDate] = useState('');
  const [newPriority, setNewPriority] = useState<TodoPriority>(DEFAULT_TODO_PRIORITY);
  const [itemDrafts, setItemDrafts] = useState<Record<string, string>>({});
  const [mobileColumn, setMobileColumn] = useState<TodoStatus>('todo');

  const columns = useMemo(() => {
    const map: Record<TodoStatus, Note[]> = { todo: [], in_progress: [], done: [] };
    for (const n of notes) {
      if (n.deleted) continue;
      if ((n.environmentId || defaultEnvironmentId) !== environmentId) continue;
      const status = getEffectiveTodoStatus(n);
      if (status) map[status].push(n);
    }
    for (const key of TODO_STATUS_ORDER) {
      map[key].sort(
        (a, b) => b.dateIso.localeCompare(a.dateIso) || b.updatedAt.localeCompare(a.updatedAt)
      );
    }
    return map;
  }, [notes, environmentId, defaultEnvironmentId]);

  const moveTo = (noteId: string, status: TodoStatus) => {
    const note = notes.find((n) => n.id === noteId);
    if (!note || note.todoStatus === status) return;
    onPatchNote(noteId, { todoStatus: status });
  };

  const openCreator = (status: TodoStatus) => {
    setCreatingIn(status);
    setNewTitle('');
    setNewStartDate(format(new Date(), 'yyyy-MM-dd'));
    setNewDueDate('');
    setNewPriority(DEFAULT_TODO_PRIORITY);
  };

  const submitNew = (status: TodoStatus) => {
    const title = newTitle.trim();
    onCreateTodo({
      status,
      title,
      dateIso: newStartDate || format(new Date(), 'yyyy-MM-dd'),
      todoDueDate: newDueDate.trim() || null,
      todoPriority: newPriority,
    });
    setNewTitle('');
    setNewDueDate('');
    setNewPriority(DEFAULT_TODO_PRIORITY);
    setCreatingIn(null);
  };

  const cyclePriority = (note: Note) => {
    const current: TodoPriority = note.todoPriority || DEFAULT_TODO_PRIORITY;
    const idx = TODO_PRIORITY_ORDER.indexOf(current);
    const next = TODO_PRIORITY_ORDER[(idx + 1) % TODO_PRIORITY_ORDER.length];
    onPatchNote(note.id, { todoPriority: next });
  };

  const submitItem = (note: Note) => {
    const text = (itemDrafts[note.id] || '').trim();
    if (!text) return;
    onPatchNote(note.id, { contentHtml: appendChecklistItem(note.contentHtml, text) });
    setItemDrafts((d) => ({ ...d, [note.id]: '' }));
  };

  return (
    <main className="editor-sheet todo-board-view" style={{ flex: 1 }}>
      <div className="todo-board-header">
        <div className="todo-board-title">
          <ListTodo size={20} />
          <h2>To-Do</h2>
        </div>
        <p className="todo-board-subtitle">
          I box data con checklist della Giornata compaiono qui. Trascinali tra le colonne: quando
          tutte le voci sono spuntate passano da soli in «Completate».
        </p>
        <div className="todo-board-tabs" role="tablist" aria-label="Colonne To-Do">
          {TODO_STATUS_ORDER.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={mobileColumn === s}
              className={`todo-board-tab status-${s} ${mobileColumn === s ? 'active' : ''}`}
              onClick={() => setMobileColumn(s)}
            >
              {TODO_STATUS_META[s].shortLabel}
              <span className="todo-col-count">{columns[s].length}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="todo-board-columns">
        {TODO_STATUS_ORDER.map((status) => {
          const meta = TODO_STATUS_META[status];
          const list = columns[status];
          return (
            <section
              key={status}
              className={`todo-column status-${status} ${dragOver === status ? 'drag-over' : ''} ${
                mobileColumn === status ? 'mobile-active' : ''
              }`}
              aria-label={meta.label}
              onDragOver={(e) => {
                if (!Array.from(e.dataTransfer.types).includes(TODO_DRAG_MIME)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOver !== status) setDragOver(status);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setDragOver((cur) => (cur === status ? null : cur));
              }}
              onDrop={(e) => {
                const id = e.dataTransfer.getData(TODO_DRAG_MIME);
                setDragOver(null);
                setDraggingId(null);
                if (!id) return;
                e.preventDefault();
                moveTo(id, status);
              }}
            >
              <header className="todo-column-header">
                <span className="todo-column-icon">{STATUS_ICON[status]}</span>
                <span className="todo-column-label">{meta.label}</span>
                <span className="todo-col-count">{list.length}</span>
                <button
                  type="button"
                  className="icon-btn-sm todo-column-add"
                  title={`Nuovo box in «${meta.label}»`}
                  aria-label={`Nuovo box in ${meta.label}`}
                  onClick={() => openCreator(status)}
                >
                  <Plus size={15} />
                </button>
              </header>

              <div className="todo-column-body">
                {creatingIn === status && (
                  <form
                    className="todo-new-card"
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitNew(status);
                    }}
                  >
                    <input
                      autoFocus
                      type="text"
                      className="todo-input"
                      placeholder="Titolo del box"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setCreatingIn(null);
                      }}
                    />

                    <div className="todo-new-dates-grid">
                      <label className="todo-field">
                        <span className="todo-field-label">
                          <CalendarDays size={12} />
                          Data di inizio
                        </span>
                        <input
                          type="date"
                          className="todo-input todo-date-input"
                          value={newStartDate}
                          onChange={(e) => setNewStartDate(e.target.value)}
                        />
                      </label>
                      <label className="todo-field">
                        <span className="todo-field-label">
                          <CalendarClock size={12} />
                          Scadenza
                        </span>
                        <input
                          type="date"
                          className={`todo-input todo-date-input ${!newDueDate ? 'is-empty' : ''}`}
                          value={newDueDate}
                          min={newStartDate || undefined}
                          onChange={(e) => setNewDueDate(e.target.value)}
                        />
                      </label>
                    </div>

                    <div className="todo-field">
                      <span className="todo-field-label">Priorità</span>
                      <div className="todo-priority-picker" role="radiogroup" aria-label="Livello di priorità">
                        {TODO_PRIORITY_ORDER.map((p) => {
                          const selected = newPriority === p;
                          return (
                            <button
                              key={p}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              className={`todo-priority-option priority-${p} ${selected ? 'selected' : ''}`}
                              onClick={() => setNewPriority(p)}
                            >
                              {PRIORITY_ICON[p]}
                              <span>{TODO_PRIORITY_META[p].label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="todo-new-card-actions">
                      <button type="button" className="pill-btn" onClick={() => setCreatingIn(null)}>
                        Annulla
                      </button>
                      <button type="submit" className="pill-btn primary">
                        Crea
                      </button>
                    </div>
                  </form>
                )}

                {list.length === 0 && creatingIn !== status && (
                  <div className="todo-empty">{meta.emptyHint}</div>
                )}

                {list.map((note) => {
                  const items = extractChecklistItems(note.contentHtml);
                  const checked = items.filter((i) => i.checked).length;
                  const pct = items.length ? Math.round((checked / items.length) * 100) : 0;
                  const priority: TodoPriority = note.todoPriority || DEFAULT_TODO_PRIORITY;
                  const dueIso = note.todoDueDate || null;
                  const isOverdue = Boolean(dueIso && status !== 'done' && dueIso < todayIso);
                  const isDueToday = Boolean(dueIso && status !== 'done' && dueIso === todayIso);

                  return (
                    <article
                      key={note.id}
                      className={`todo-card ${draggingId === note.id ? 'dragging' : ''}`}
                      draggable
                      onDragStart={(e) => {
                        setDraggingId(note.id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData(TODO_DRAG_MIME, note.id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDragOver(null);
                      }}
                    >
                      <div className="todo-card-top">
                        <span className="todo-card-date" title="Data di inizio">
                          <CalendarDays size={12} />
                          {formatDateLabel(note.dateIso)}
                        </span>
                        <div className="todo-card-actions">
                          <button
                            type="button"
                            className="icon-btn-sm"
                            title="Apri nella Giornata"
                            aria-label="Apri nella Giornata"
                            onClick={() => onOpenInGiornata(note)}
                          >
                            <ExternalLink size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn-sm"
                            title="Sposta nel Cestino"
                            aria-label="Sposta nel Cestino"
                            onClick={() => onRequestDeleteNote(note)}
                          >
                            <Trash2 size={13} />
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
                          onClick={() => cyclePriority(note)}
                        >
                          {PRIORITY_ICON[priority]}
                          <span>{TODO_PRIORITY_META[priority].label}</span>
                        </button>
                        {dueIso && (
                          <span
                            className={`todo-due-badge ${isOverdue ? 'overdue' : isDueToday ? 'due-today' : ''}`}
                            title={`Scadenza: ${formatDateLabel(dueIso)}`}
                          >
                            <CalendarClock size={12} />
                            <span>Scad. {formatShortDate(dueIso)}</span>
                          </span>
                        )}
                      </div>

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
                            <span className="todo-item-text">{item.text || '—'}</span>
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
                          submitItem(note);
                        }}
                      >
                        <input
                          type="text"
                          className="todo-input"
                          placeholder="Aggiungi voce"
                          value={itemDrafts[note.id] || ''}
                          onChange={(e) =>
                            setItemDrafts((d) => ({ ...d, [note.id]: e.target.value }))
                          }
                        />
                        <button
                          type="submit"
                          className="todo-add-item-btn"
                          disabled={!(itemDrafts[note.id] || '').trim()}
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
                            onClick={() => moveTo(note.id, s)}
                          >
                            <ArrowRight size={11} />
                            {TODO_STATUS_META[s].shortLabel}
                          </button>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </main>
  );
};
