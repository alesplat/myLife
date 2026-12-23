import React, { useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO, isValid } from 'date-fns';
import { it } from 'date-fns/locale';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  ExternalLink,
  Flame,
  FolderKanban,
  Link2,
  ListTodo,
  Loader,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { Note, TodoPriority, TodoStatus } from '../types';
import {
  DEFAULT_TODO_PRIORITY,
  DEFAULT_TODO_SORT_MODE,
  EMPTY_TODO_FILTERS,
  NO_BUCKET_FILTER,
  TODO_PRIORITY_META,
  TODO_PRIORITY_ORDER,
  TODO_STATUS_META,
  TODO_STATUS_ORDER,
  appendChecklistHtmlItem,
  appendChecklistItem,
  collectTodoBuckets,
  extractChecklistItems,
  getEffectiveTodoStatus,
  hasActiveTodoFilters,
  matchesTodoFilters,
  normalizeBucketName,
  removeChecklistItem,
  setChecklistItemChecked,
  sortTodoNotes,
  type TodoDateFilterField,
  type TodoFilters,
  type TodoSortMode,
} from '../utils/todoChecklist';
import { buildNoteCitationHtml } from '../utils/noteCitation';
import { sanitizeNoteHtml } from '../utils/sanitizeHtml';
import { M3DatePickerDialog } from './M3DatePickerDialog';
import { NoteCitationPickerModal } from './NoteCitationPickerModal';

const TODO_DRAG_MIME = 'application/x-mylife-todo-note-id';
const LS_TODO_COLUMN_SORT = 'mylife_todo_column_sort_v1';

type TodoSortGroupKey = 'start' | 'due' | 'priority';

const SORT_GROUPS: Array<{
  key: TodoSortGroupKey;
  label: string;
  options: Array<{ mode: TodoSortMode; label: string; dir: 'asc' | 'desc' }>;
}> = [
  {
    key: 'start',
    label: 'Data di inizio',
    options: [
      { mode: 'start-desc', label: 'Decrescente (più recenti)', dir: 'desc' },
      { mode: 'start-asc', label: 'Crescente (meno recenti)', dir: 'asc' },
    ],
  },
  {
    key: 'due',
    label: 'Scadenza',
    options: [
      { mode: 'due-asc', label: 'Crescente (più vicina)', dir: 'asc' },
      { mode: 'due-desc', label: 'Decrescente (più lontana)', dir: 'desc' },
    ],
  },
  {
    key: 'priority',
    label: 'Urgenza',
    options: [
      { mode: 'priority-desc', label: 'Decrescente (Urgente → Basso)', dir: 'desc' },
      { mode: 'priority-asc', label: 'Crescente (Basso → Urgente)', dir: 'asc' },
    ],
  },
];

const VALID_SORT_MODES = new Set<TodoSortMode>(
  SORT_GROUPS.flatMap((g) => g.options.map((o) => o.mode))
);

function loadColumnSort(): Record<TodoStatus, TodoSortMode> {
  const defaults: Record<TodoStatus, TodoSortMode> = {
    todo: DEFAULT_TODO_SORT_MODE,
    in_progress: DEFAULT_TODO_SORT_MODE,
    done: DEFAULT_TODO_SORT_MODE,
  };
  try {
    const raw = localStorage.getItem(LS_TODO_COLUMN_SORT);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<TodoStatus, TodoSortMode>>;
    for (const key of TODO_STATUS_ORDER) {
      if (parsed[key] && VALID_SORT_MODES.has(parsed[key]!)) defaults[key] = parsed[key]!;
    }
  } catch {
    // ignore storage errors
  }
  return defaults;
}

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
  todoBucket: string | null;
}

interface TodoBoardViewProps {
  notes: Note[];
  environmentId: string;
  defaultEnvironmentId: string;
  savedBuckets?: string[];
  onCreateBucket?: (name: string) => string | null;
  onDeleteBucket?: (name: string) => void;
  onPatchNote: (
    noteId: string,
    patch: {
      title?: string;
      dateIso?: string;
      contentHtml?: string;
      todoStatus?: TodoStatus | null;
      todoDueDate?: string | null;
      todoPriority?: TodoPriority | null;
      todoBucket?: string | null;
    }
  ) => void;
  onCreateTodo: (payload: CreateTodoPayload) => void;
  onOpenInGiornata: (note: Note) => void;
  onRequestDeleteNote: (note: Note) => void;
}

type DatePickerTarget =
  | { scope: 'create'; field: 'start' | 'due' }
  | { scope: 'note'; noteId: string; field: 'start' | 'due' }
  | { scope: 'filter'; bound: 'from' | 'to' };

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

function formatPickerButtonDate(dateIso: string | null, emptyLabel = 'Nessuna'): string {
  if (!dateIso) return emptyLabel;
  const d = parseISO(dateIso);
  if (!isValid(d)) return dateIso;
  return format(d, 'd MMM yyyy', { locale: it });
}

export const TodoBoardView: React.FC<TodoBoardViewProps> = ({
  notes,
  environmentId,
  defaultEnvironmentId,
  savedBuckets = [],
  onCreateBucket,
  onDeleteBucket,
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
  const [newDueDate, setNewDueDate] = useState<string | null>(null);
  const [newPriority, setNewPriority] = useState<TodoPriority>(DEFAULT_TODO_PRIORITY);
  const [newBucket, setNewBucket] = useState<string | null>(null);
  const [newBucketDraft, setNewBucketDraft] = useState('');
  const [itemDrafts, setItemDrafts] = useState<Record<string, string>>({});
  const [mobileColumn, setMobileColumn] = useState<TodoStatus>('todo');
  const [datePickerTarget, setDatePickerTarget] = useState<DatePickerTarget | null>(null);
  const [filters, setFilters] = useState<TodoFilters>(EMPTY_TODO_FILTERS);
  const [creatingBarBucket, setCreatingBarBucket] = useState(false);
  const [barBucketDraft, setBarBucketDraft] = useState('');
  const [bucketMenuNoteId, setBucketMenuNoteId] = useState<string | null>(null);
  const [cardBucketDraft, setCardBucketDraft] = useState('');
  const [columnSort, setColumnSort] = useState<Record<TodoStatus, TodoSortMode>>(loadColumnSort);
  const [openSortCol, setOpenSortCol] = useState<TodoStatus | null>(null);
  const [activeSortGroup, setActiveSortGroup] = useState<TodoSortGroupKey | null>(null);
  const [fullscreenNoteId, setFullscreenNoteId] = useState<string | null>(null);
  const [citationTargetNoteId, setCitationTargetNoteId] = useState<string | null>(null);
  const sortPopoverRef = useRef<HTMLDivElement | null>(null);

  const fullscreenNote = useMemo(
    () => (fullscreenNoteId ? notes.find((n) => n.id === fullscreenNoteId && !n.deleted) || null : null),
    [fullscreenNoteId, notes]
  );

  useEffect(() => {
    if (fullscreenNoteId && !fullscreenNote) {
      setFullscreenNoteId(null);
    }
  }, [fullscreenNoteId, fullscreenNote]);

  useEffect(() => {
    if (!fullscreenNoteId || datePickerTarget || citationTargetNoteId) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        setFullscreenNoteId(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [fullscreenNoteId, datePickerTarget, citationTargetNoteId]);

  useEffect(() => {
    if (!openSortCol) {
      setActiveSortGroup(null);
      return;
    }
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (sortPopoverRef.current && !sortPopoverRef.current.contains(target)) {
        setOpenSortCol(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpenSortCol(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openSortCol]);

  const setSortForColumn = (status: TodoStatus, mode: TodoSortMode) => {
    setColumnSort((prev) => {
      const next = { ...prev, [status]: mode };
      try {
        localStorage.setItem(LS_TODO_COLUMN_SORT, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setOpenSortCol(null);
    setActiveSortGroup(null);
  };

  const activeBucketView = filters.bucket ?? null;
  const filtersActive = hasActiveTodoFilters(filters);

  const envTodoNotes = useMemo(() => {
    const list: Array<{ note: Note; status: TodoStatus }> = [];
    for (const n of notes) {
      if (n.deleted) continue;
      if ((n.environmentId || defaultEnvironmentId) !== environmentId) continue;
      const status = getEffectiveTodoStatus(n);
      if (status) list.push({ note: n, status });
    }
    return list;
  }, [notes, environmentId, defaultEnvironmentId]);

  const allBuckets = useMemo(
    () =>
      collectTodoBuckets(
        envTodoNotes.map((entry) => entry.note),
        savedBuckets
      ),
    [envTodoNotes, savedBuckets]
  );

  // If the currently viewed bucket gets deleted, smoothly return to "Tutti"
  useEffect(() => {
    if (!activeBucketView || activeBucketView === NO_BUCKET_FILTER) return;
    const stillExists = allBuckets.some(
      (b) => b.toLocaleLowerCase('it') === activeBucketView.toLocaleLowerCase('it')
    );
    if (!stillExists) {
      setFilters((prev) => ({ ...prev, bucket: null }));
    }
  }, [activeBucketView, allBuckets]);

  const bucketCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let withoutBucket = 0;
    for (const { note } of envTodoNotes) {
      const b = normalizeBucketName(note.todoBucket);
      if (!b) {
        withoutBucket += 1;
      } else {
        const key = b.toLocaleLowerCase('it');
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return { counts, withoutBucket, total: envTodoNotes.length };
  }, [envTodoNotes]);

  const { columns, totalUnfilteredCount, totalFilteredCount } = useMemo(() => {
    const map: Record<TodoStatus, Note[]> = { todo: [], in_progress: [], done: [] };
    let totalInBucket = 0;
    let totalShown = 0;
    const bucketOnlyFilter: TodoFilters = { ...EMPTY_TODO_FILTERS, bucket: filters.bucket ?? null };
    for (const { note, status } of envTodoNotes) {
      if (!matchesTodoFilters(note, bucketOnlyFilter)) continue;
      totalInBucket += 1;
      if (!matchesTodoFilters(note, filters)) continue;
      totalShown += 1;
      map[status].push(note);
    }
    for (const key of TODO_STATUS_ORDER) {
      map[key] = sortTodoNotes(map[key], columnSort[key]);
    }
    return {
      columns: map,
      totalUnfilteredCount: totalInBucket,
      totalFilteredCount: totalShown,
    };
  }, [envTodoNotes, filters, columnSort]);

  const togglePriorityFilter = (prio: TodoPriority) => {
    setFilters((prev) => ({
      ...prev,
      priorities: prev.priorities.includes(prio)
        ? prev.priorities.filter((p) => p !== prio)
        : [...prev.priorities, prio],
    }));
  };

  const setDateFilterField = (field: TodoDateFilterField) => {
    setFilters((prev) => ({ ...prev, dateField: field }));
  };

  const selectBucketView = (bucket: string | null) => {
    setFilters((prev) => ({ ...prev, bucket }));
  };

  const resetFilters = () =>
    setFilters((prev) => ({ ...EMPTY_TODO_FILTERS, bucket: prev.bucket ?? null }));

  const moveTo = (noteId: string, status: TodoStatus) => {
    const note = notes.find((n) => n.id === noteId);
    if (!note || note.todoStatus === status) return;
    onPatchNote(noteId, { todoStatus: status });
  };

  const openCreator = (status: TodoStatus) => {
    setCreatingIn(status);
    setNewTitle('');
    setNewStartDate(format(new Date(), 'yyyy-MM-dd'));
    setNewDueDate(null);
    setNewPriority(DEFAULT_TODO_PRIORITY);
    // By default new To-Do boxes belong to no bucket
    setNewBucket(null);
    setNewBucketDraft('');
  };

  const addInlineBucketForCreator = () => {
    const clean = normalizeBucketName(newBucketDraft);
    if (!clean) return;
    const saved = onCreateBucket ? onCreateBucket(clean) : clean;
    setNewBucket(saved || clean);
    setNewBucketDraft('');
  };

  const submitNew = (status: TodoStatus) => {
    const title = newTitle.trim();
    const pendingNewBucket = normalizeBucketName(newBucketDraft);
    const chosenBucket = pendingNewBucket
      ? (onCreateBucket ? onCreateBucket(pendingNewBucket) : pendingNewBucket)
      : newBucket;
    onCreateTodo({
      status,
      title,
      dateIso: newStartDate || format(new Date(), 'yyyy-MM-dd'),
      todoDueDate: newDueDate || null,
      todoPriority: newPriority,
      todoBucket: chosenBucket || null,
    });
    setNewTitle('');
    setNewDueDate(null);
    setNewPriority(DEFAULT_TODO_PRIORITY);
    setNewBucket(null);
    setNewBucketDraft('');
    setCreatingIn(null);
  };

  const submitBarBucket = () => {
    const clean = normalizeBucketName(barBucketDraft);
    if (clean) {
      const saved = onCreateBucket ? onCreateBucket(clean) : clean;
      if (saved) selectBucketView(saved);
    }
    setBarBucketDraft('');
    setCreatingBarBucket(false);
  };

  const assignCardBucket = (noteId: string, rawBucket: string | null) => {
    const clean = normalizeBucketName(rawBucket);
    const resolved = clean ? (onCreateBucket ? onCreateBucket(clean) : clean) : null;
    onPatchNote(noteId, { todoBucket: resolved });
    setBucketMenuNoteId(null);
    setCardBucketDraft('');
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

  const activePickerNote =
    datePickerTarget?.scope === 'note'
      ? notes.find((n) => n.id === datePickerTarget.noteId) || null
      : null;

  const activePickerValue: string | null = !datePickerTarget
    ? null
    : datePickerTarget.scope === 'create'
      ? datePickerTarget.field === 'start'
        ? newStartDate
        : newDueDate
      : datePickerTarget.scope === 'filter'
        ? datePickerTarget.bound === 'from'
          ? filters.dateFrom
          : filters.dateTo
        : datePickerTarget.field === 'start'
          ? activePickerNote?.dateIso || todayIso
          : activePickerNote?.todoDueDate || null;

  const activePickerTitle = !datePickerTarget
    ? ''
    : datePickerTarget.scope === 'filter'
      ? `${filters.dateField === 'due' ? 'Scadenza' : 'Data di inizio'} — ${
          datePickerTarget.bound === 'from' ? 'Dal' : 'Al'
        }`
      : datePickerTarget.field === 'due'
        ? 'Scadenza'
        : 'Data di inizio';

  const activePickerKind: 'start' | 'due' = !datePickerTarget
    ? 'start'
    : datePickerTarget.scope === 'filter'
      ? filters.dateField
      : datePickerTarget.field;

  const activePickerAllowClear = Boolean(
    datePickerTarget &&
      (datePickerTarget.scope === 'filter' || datePickerTarget.field === 'due')
  );

  const handleDatePicked = (pickedIso: string | null) => {
    if (!datePickerTarget) return;
    if (datePickerTarget.scope === 'create') {
      if (datePickerTarget.field === 'start') {
        if (pickedIso) setNewStartDate(pickedIso);
      } else {
        setNewDueDate(pickedIso);
      }
      return;
    }
    if (datePickerTarget.scope === 'filter') {
      setFilters((prev) => {
        if (datePickerTarget.bound === 'from') {
          const nextTo = prev.dateTo && pickedIso && pickedIso > prev.dateTo ? pickedIso : prev.dateTo;
          return { ...prev, dateFrom: pickedIso, dateTo: nextTo };
        }
        const nextFrom = prev.dateFrom && pickedIso && pickedIso < prev.dateFrom ? pickedIso : prev.dateFrom;
        return { ...prev, dateFrom: nextFrom, dateTo: pickedIso };
      });
      return;
    }
    if (datePickerTarget.field === 'start') {
      if (pickedIso) onPatchNote(datePickerTarget.noteId, { dateIso: pickedIso });
    } else {
      onPatchNote(datePickerTarget.noteId, { todoDueDate: pickedIso });
    }
  };

  return (
    <main className="editor-sheet todo-board-view" style={{ flex: 1 }}>
      <div className="todo-board-header">
        <div className="todo-board-header-row">
          <div className="todo-board-title">
            <ListTodo size={18} />
            <h2>To-Do</h2>
          </div>

          <div className="todo-filters-bar" role="region" aria-label="Filtri To-Do">
            <div className="todo-filter-prio-chips" role="group" aria-label="Filtra per priorità">
              {TODO_PRIORITY_ORDER.map((p) => {
                const selected = filters.priorities.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={selected}
                    className={`todo-priority-option priority-${p} ${selected ? 'selected' : ''}`}
                    onClick={() => togglePriorityFilter(p)}
                  >
                    {PRIORITY_ICON[p]}
                    <span>{TODO_PRIORITY_META[p].label}</span>
                  </button>
                );
              })}
            </div>

            <span className="todo-filter-sep" aria-hidden="true" />

            <div className="todo-filter-date-inline">
              <div className="todo-date-field-segment" role="group" aria-label="Tipo di data da filtrare">
                <button
                  type="button"
                  aria-pressed={filters.dateField === 'start'}
                  className={filters.dateField === 'start' ? 'active' : ''}
                  onClick={() => setDateFilterField('start')}
                  title="Filtra per Data di inizio"
                >
                  <CalendarDays size={11} />
                  <span>Inizio</span>
                </button>
                <button
                  type="button"
                  aria-pressed={filters.dateField === 'due'}
                  className={filters.dateField === 'due' ? 'active' : ''}
                  onClick={() => setDateFilterField('due')}
                  title="Filtra per Scadenza"
                >
                  <CalendarClock size={11} />
                  <span>Scad.</span>
                </button>
              </div>
              <button
                type="button"
                className={`todo-filter-date-chip ${!filters.dateFrom ? 'is-empty' : ''}`}
                onClick={() => setDatePickerTarget({ scope: 'filter', bound: 'from' })}
                title="Data iniziale intervallo"
              >
                <span className="todo-range-prefix">Dal</span>
                <span>{filters.dateFrom ? formatShortDate(filters.dateFrom) : '—'}</span>
              </button>
              <button
                type="button"
                className={`todo-filter-date-chip ${!filters.dateTo ? 'is-empty' : ''}`}
                onClick={() => setDatePickerTarget({ scope: 'filter', bound: 'to' })}
                title="Data finale intervallo"
              >
                <span className="todo-range-prefix">Al</span>
                <span>{filters.dateTo ? formatShortDate(filters.dateTo) : '—'}</span>
              </button>
            </div>

            {filtersActive && (
              <button
                type="button"
                className="todo-filter-reset-pill"
                onClick={resetFilters}
                title={`Azzera filtri (${totalFilteredCount} di ${totalUnfilteredCount} box)`}
              >
                <RotateCcw size={11} />
                <span>
                  {totalFilteredCount}/{totalUnfilteredCount}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Bucket navigation strip: Tutti + singoli Bucket + Senza bucket + Nuovo bucket */}
        <div className="todo-buckets-bar" role="tablist" aria-label="Bucket To-Do">
          <button
            type="button"
            role="tab"
            aria-selected={activeBucketView === null}
            className={`todo-bucket-pill ${activeBucketView === null ? 'active' : ''}`}
            onClick={() => selectBucketView(null)}
          >
            <span>Tutti</span>
            <span className="todo-bucket-count">{bucketCounts.total}</span>
          </button>

          {allBuckets.map((bucket) => {
            const count = bucketCounts.counts.get(bucket.toLocaleLowerCase('it')) || 0;
            const isSelected =
              activeBucketView !== null &&
              activeBucketView !== NO_BUCKET_FILTER &&
              activeBucketView.toLocaleLowerCase('it') === bucket.toLocaleLowerCase('it');
            return (
              <div
                key={bucket}
                className={`todo-bucket-pill-wrap ${isSelected ? 'active' : ''}`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className="todo-bucket-pill-main"
                  onClick={() => selectBucketView(bucket)}
                >
                  <FolderKanban size={12} />
                  <span>{bucket}</span>
                  <span className="todo-bucket-count">{count}</span>
                </button>
                {onDeleteBucket && (
                  <button
                    type="button"
                    className="todo-bucket-delete-btn"
                    title={`Elimina bucket «${bucket}»`}
                    aria-label={`Elimina bucket ${bucket}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteBucket(bucket);
                    }}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            );
          })}

          {allBuckets.length > 0 && bucketCounts.withoutBucket > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={activeBucketView === NO_BUCKET_FILTER}
              className={`todo-bucket-pill muted ${
                activeBucketView === NO_BUCKET_FILTER ? 'active' : ''
              }`}
              onClick={() => selectBucketView(NO_BUCKET_FILTER)}
            >
              <span>Senza bucket</span>
              <span className="todo-bucket-count">{bucketCounts.withoutBucket}</span>
            </button>
          )}

          {creatingBarBucket ? (
            <form
              className="todo-bucket-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                submitBarBucket();
              }}
            >
              <input
                autoFocus
                type="text"
                className="todo-bucket-inline-input"
                placeholder="Nome bucket..."
                value={barBucketDraft}
                maxLength={48}
                onChange={(e) => setBarBucketDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setCreatingBarBucket(false);
                    setBarBucketDraft('');
                  }
                }}
              />
              <button
                type="submit"
                className="todo-bucket-inline-ok"
                disabled={!barBucketDraft.trim()}
                title="Crea bucket"
                aria-label="Crea bucket"
              >
                <Check size={12} />
              </button>
              <button
                type="button"
                className="todo-bucket-inline-cancel"
                onClick={() => {
                  setCreatingBarBucket(false);
                  setBarBucketDraft('');
                }}
                title="Annulla"
                aria-label="Annulla"
              >
                <X size={12} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="todo-bucket-pill add"
              onClick={() => setCreatingBarBucket(true)}
              title="Crea un nuovo bucket"
            >
              <Plus size={12} />
              <span>Nuovo bucket</span>
            </button>
          )}
        </div>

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
                <div className="todo-column-header-actions">
                  <div
                    className="todo-column-sort-wrap"
                    ref={openSortCol === status ? sortPopoverRef : undefined}
                  >
                    <button
                      type="button"
                      className={`icon-btn-sm todo-column-sort-btn ${
                        columnSort[status] !== DEFAULT_TODO_SORT_MODE ? 'has-custom-sort' : ''
                      }`}
                      title={`Ordina «${meta.label}»`}
                      aria-label={`Ordina ${meta.label}`}
                      aria-expanded={openSortCol === status}
                      aria-haspopup="menu"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenSortCol((cur) => (cur === status ? null : status));
                      }}
                    >
                      <ArrowUpDown size={13} />
                    </button>
                    {openSortCol === status && (
                      <div
                        className="sort-popover todo-sort-popover"
                        role="menu"
                        aria-label={`Opzioni ordinamento ${meta.label}`}
                        onMouseLeave={() => setActiveSortGroup(null)}
                      >
                        <div className="sort-popover-header">Ordina «{meta.label}»</div>
                        {SORT_GROUPS.map((group) => {
                          const groupHasActive = group.options.some(
                            (o) => o.mode === columnSort[status]
                          );
                          const isSubOpen = activeSortGroup === group.key;
                          return (
                            <div
                              key={group.key}
                              className="todo-sort-group-row"
                              onMouseEnter={() => setActiveSortGroup(group.key)}
                            >
                              <button
                                type="button"
                                role="menuitem"
                                aria-haspopup="menu"
                                aria-expanded={isSubOpen}
                                className={`sort-popover-item todo-sort-group-trigger ${
                                  groupHasActive ? 'active' : ''
                                }`}
                                onClick={() =>
                                  setActiveSortGroup((cur) =>
                                    cur === group.key ? null : group.key
                                  )
                                }
                              >
                                <span className="sort-popover-item-left">
                                  {group.key === 'start' ? (
                                    <CalendarDays size={13} />
                                  ) : group.key === 'due' ? (
                                    <CalendarClock size={13} />
                                  ) : (
                                    <Flame size={13} />
                                  )}
                                  <span>{group.label}</span>
                                </span>
                                <span className="todo-sort-group-right">
                                  {groupHasActive && <Check size={12} />}
                                  <ChevronRight size={13} />
                                </span>
                              </button>

                              {isSubOpen && (
                                <div
                                  className={`todo-sort-submenu ${
                                    status === 'done' ? 'open-left' : ''
                                  }`}
                                  role="menu"
                                  aria-label={`Direzione ${group.label}`}
                                >
                                  {group.options.map((opt) => {
                                    const active = columnSort[status] === opt.mode;
                                    return (
                                      <button
                                        key={opt.mode}
                                        type="button"
                                        role="menuitem"
                                        className={`sort-popover-item ${active ? 'active' : ''}`}
                                        onClick={() => setSortForColumn(status, opt.mode)}
                                      >
                                        <span className="sort-popover-item-left">
                                          {opt.dir === 'asc' ? (
                                            <ArrowUp size={13} />
                                          ) : (
                                            <ArrowDown size={13} />
                                          )}
                                          <span>{opt.label}</span>
                                        </span>
                                        {active && <Check size={12} />}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="icon-btn-sm todo-column-add"
                    title={`Nuovo box in «${meta.label}»`}
                    aria-label={`Nuovo box in ${meta.label}`}
                    onClick={() => openCreator(status)}
                  >
                    <Plus size={15} />
                  </button>
                </div>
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
                      <div className="todo-field">
                        <span className="todo-field-label">
                          <CalendarDays size={12} />
                          Data di inizio
                        </span>
                        <button
                          type="button"
                          className="todo-date-picker-btn"
                          onClick={() => setDatePickerTarget({ scope: 'create', field: 'start' })}
                        >
                          <CalendarDays size={13} />
                          <span>{formatPickerButtonDate(newStartDate)}</span>
                        </button>
                      </div>
                      <div className="todo-field">
                        <span className="todo-field-label">
                          <CalendarClock size={12} />
                          Scadenza
                        </span>
                        <button
                          type="button"
                          className={`todo-date-picker-btn ${!newDueDate ? 'is-empty' : ''}`}
                          onClick={() => setDatePickerTarget({ scope: 'create', field: 'due' })}
                        >
                          <CalendarClock size={13} />
                          <span>{formatPickerButtonDate(newDueDate)}</span>
                        </button>
                      </div>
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

                    <div className="todo-field">
                      <span className="todo-field-label">
                        <FolderKanban size={12} />
                        Bucket (opzionale)
                      </span>
                      <div className="todo-bucket-picker-chips">
                        <button
                          type="button"
                          className={`todo-bucket-choice ${newBucket === null && !newBucketDraft.trim() ? 'selected' : ''}`}
                          onClick={() => {
                            setNewBucket(null);
                            setNewBucketDraft('');
                          }}
                        >
                          Nessuno
                        </button>
                        {allBuckets.map((b) => {
                          const isSelected =
                            newBucket !== null &&
                            newBucket.toLocaleLowerCase('it') === b.toLocaleLowerCase('it');
                          return (
                            <button
                              key={b}
                              type="button"
                              className={`todo-bucket-choice ${isSelected ? 'selected' : ''}`}
                              onClick={() => {
                                setNewBucket(b);
                                setNewBucketDraft('');
                              }}
                            >
                              {b}
                            </button>
                          );
                        })}
                      </div>
                      <div className="todo-bucket-create-row">
                        <input
                          type="text"
                          className="todo-input"
                          placeholder="Oppure crea nuovo bucket..."
                          value={newBucketDraft}
                          maxLength={48}
                          onChange={(e) => setNewBucketDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && newBucketDraft.trim()) {
                              e.preventDefault();
                              addInlineBucketForCreator();
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="todo-add-item-btn"
                          disabled={!newBucketDraft.trim()}
                          title="Crea e seleziona bucket"
                          aria-label="Crea e seleziona bucket"
                          onClick={addInlineBucketForCreator}
                        >
                          <Plus size={14} />
                        </button>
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
                  <div className="todo-empty">
                    {filtersActive || activeBucketView
                      ? 'Nessun box in questa vista.'
                      : meta.emptyHint}
                  </div>
                )}

                {list.map((note) => {
                  const items = extractChecklistItems(note.contentHtml);
                  const checked = items.filter((i) => i.checked).length;
                  const pct = items.length ? Math.round((checked / items.length) * 100) : 0;
                  const priority: TodoPriority = note.todoPriority || DEFAULT_TODO_PRIORITY;
                  const dueIso = note.todoDueDate || null;
                  const noteBucket = normalizeBucketName(note.todoBucket);
                  const isOverdue = Boolean(dueIso && status !== 'done' && dueIso < todayIso);
                  const isDueToday = Boolean(dueIso && status !== 'done' && dueIso === todayIso);
                  const isBucketMenuOpen = bucketMenuNoteId === note.id;

                  return (
                    <article
                      key={note.id}
                      className={`todo-card ${draggingId === note.id ? 'dragging' : ''}`}
                      draggable
                      onClick={(e) => {
                        if (draggingId) return;
                        const target = e.target as HTMLElement | null;
                        if (
                          target?.closest(
                            'button, input, textarea, select, a, label, form, .todo-card-bucket-drawer'
                          )
                        ) {
                          return;
                        }
                        if (window.getSelection()?.toString()) return;
                        setFullscreenNoteId(note.id);
                      }}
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
                        <button
                          type="button"
                          className="todo-card-date todo-card-date-btn"
                          title="Clicca per modificare la data di inizio"
                          onClick={() =>
                            setDatePickerTarget({ scope: 'note', noteId: note.id, field: 'start' })
                          }
                        >
                          <CalendarDays size={12} />
                          <span>{formatDateLabel(note.dateIso)}</span>
                        </button>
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
                          <button
                            type="button"
                            className="icon-btn-sm"
                            title="Apri box a tutto schermo"
                            aria-label="Apri box a tutto schermo"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setFullscreenNoteId(note.id);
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
                          onClick={() => cyclePriority(note)}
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
                          onClick={() =>
                            setDatePickerTarget({ scope: 'note', noteId: note.id, field: 'due' })
                          }
                        >
                          <CalendarClock size={12} />
                          <span>{dueIso ? `Scad. ${formatShortDate(dueIso)}` : '+ Scadenza'}</span>
                        </button>
                        <button
                          type="button"
                          className={`todo-bucket-badge ${noteBucket ? '' : 'is-add'}`}
                          title={noteBucket ? `Bucket: ${noteBucket} (clicca per cambiare)` : 'Assegna a un bucket'}
                          onClick={() => {
                            setBucketMenuNoteId((cur) => (cur === note.id ? null : note.id));
                            setCardBucketDraft('');
                          }}
                        >
                          <FolderKanban size={11} />
                          <span>{noteBucket || '+ Bucket'}</span>
                        </button>
                      </div>

                      {isBucketMenuOpen && (
                        <div className="todo-card-bucket-drawer">
                          <div className="todo-bucket-picker-chips">
                            <button
                              type="button"
                              className={`todo-bucket-choice ${!noteBucket ? 'selected' : ''}`}
                              onClick={() => assignCardBucket(note.id, null)}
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
                                  onClick={() => assignCardBucket(note.id, b)}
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
                              if (cardBucketDraft.trim()) assignCardBucket(note.id, cardBucketDraft);
                            }}
                          >
                            <input
                              type="text"
                              className="todo-input"
                              placeholder="Nuovo bucket..."
                              value={cardBucketDraft}
                              maxLength={48}
                              onChange={(e) => setCardBucketDraft(e.target.value)}
                            />
                            <button
                              type="submit"
                              className="todo-add-item-btn"
                              disabled={!cardBucketDraft.trim()}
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
                          type="button"
                          className="todo-cite-item-btn"
                          title="Cita nota o box data"
                          aria-label="Cita nota o box data"
                          onClick={() => setCitationTargetNoteId(note.id)}
                        >
                          <Link2 size={14} />
                        </button>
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

      {fullscreenNote && (() => {
        const fsStatus: TodoStatus = getEffectiveTodoStatus(fullscreenNote) || 'todo';
        const fsItems = extractChecklistItems(fullscreenNote.contentHtml);
        const fsChecked = fsItems.filter((i) => i.checked).length;
        const fsPct = fsItems.length ? Math.round((fsChecked / fsItems.length) * 100) : 0;
        const fsPriority: TodoPriority = fullscreenNote.todoPriority || DEFAULT_TODO_PRIORITY;
        const fsDueIso = fullscreenNote.todoDueDate || null;
        const fsBucket = normalizeBucketName(fullscreenNote.todoBucket);
        const fsOverdue = Boolean(fsDueIso && fsStatus !== 'done' && fsDueIso < todayIso);
        const fsDueToday = Boolean(fsDueIso && fsStatus !== 'done' && fsDueIso === todayIso);
        const fsBucketDrawerOpen = bucketMenuNoteId === `fs:${fullscreenNote.id}`;

        return (
          <div
            className="giornata-fullscreen-overlay"
            role="dialog"
            aria-modal="true"
            aria-label={fullscreenNote.title || 'Box To-Do a tutto schermo'}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setFullscreenNoteId(null);
            }}
          >
            <div className={`giornata-fullscreen-sheet todo-fullscreen-sheet status-${fsStatus}`}>
              <div className="giornata-fullscreen-top">
                <div className="todo-fullscreen-top-left">
                  <button
                    type="button"
                    className="todo-card-date todo-card-date-btn"
                    title="Clicca per modificare la data di inizio"
                    onClick={() =>
                      setDatePickerTarget({
                        scope: 'note',
                        noteId: fullscreenNote.id,
                        field: 'start',
                      })
                    }
                  >
                    <CalendarDays size={13} />
                    <span>{formatDateLabel(fullscreenNote.dateIso)}</span>
                  </button>
                  <div className="todo-fullscreen-status-bar" role="group" aria-label="Stato del box">
                    {TODO_STATUS_ORDER.map((s) => (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={fsStatus === s}
                        className={`todo-fullscreen-status-btn ${fsStatus === s ? 'active' : ''}`}
                        onClick={() => moveTo(fullscreenNote.id, s)}
                      >
                        {STATUS_ICON[s]}
                        <span>{TODO_STATUS_META[s].shortLabel}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="todo-fullscreen-top-actions">
                  <button
                    type="button"
                    className="icon-btn-sm"
                    title="Apri nella Giornata"
                    aria-label="Apri nella Giornata"
                    onClick={() => {
                      setFullscreenNoteId(null);
                      onOpenInGiornata(fullscreenNote);
                    }}
                  >
                    <ExternalLink size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn-sm"
                    title="Sposta nel Cestino"
                    aria-label="Sposta nel Cestino"
                    onClick={() => onRequestDeleteNote(fullscreenNote)}
                  >
                    <Trash2 size={14} />
                  </button>
                  <button
                    type="button"
                    className="pill-btn tonal"
                    style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                    onClick={() => setFullscreenNoteId(null)}
                    title="Esci da tutto schermo (Esc)"
                  >
                    <Minimize2 size={12} /> Chiudi tutto schermo
                  </button>
                </div>
              </div>

              <div className="giornata-fullscreen-header">
                <input
                  type="text"
                  className="todo-fullscreen-title-input"
                  placeholder="Titolo del box..."
                  value={fullscreenNote.title}
                  onChange={(e) => onPatchNote(fullscreenNote.id, { title: e.target.value })}
                />

                <div className="todo-card-meta-row">
                  <button
                    type="button"
                    className={`todo-priority-badge priority-${fsPriority}`}
                    title="Clicca per cambiare priorità"
                    onClick={() => cyclePriority(fullscreenNote)}
                  >
                    {PRIORITY_ICON[fsPriority]}
                    <span>{TODO_PRIORITY_META[fsPriority].label}</span>
                  </button>
                  <button
                    type="button"
                    className={`todo-due-badge ${fsDueIso ? '' : 'is-add'} ${
                      fsOverdue ? 'overdue' : fsDueToday ? 'due-today' : ''
                    }`}
                    title={
                      fsDueIso
                        ? `Scadenza: ${formatDateLabel(fsDueIso)} (clicca per modificare)`
                        : 'Imposta una scadenza'
                    }
                    onClick={() =>
                      setDatePickerTarget({
                        scope: 'note',
                        noteId: fullscreenNote.id,
                        field: 'due',
                      })
                    }
                  >
                    <CalendarClock size={12} />
                    <span>{fsDueIso ? `Scad. ${formatShortDate(fsDueIso)}` : '+ Scadenza'}</span>
                  </button>
                  <button
                    type="button"
                    className={`todo-bucket-badge ${fsBucket ? '' : 'is-add'}`}
                    title={fsBucket ? `Bucket: ${fsBucket} (clicca per cambiare)` : 'Assegna a un bucket'}
                    onClick={() => {
                      setBucketMenuNoteId((cur) =>
                        cur === `fs:${fullscreenNote.id}` ? null : `fs:${fullscreenNote.id}`
                      );
                      setCardBucketDraft('');
                    }}
                  >
                    <FolderKanban size={11} />
                    <span>{fsBucket || '+ Bucket'}</span>
                  </button>
                </div>

                {fsBucketDrawerOpen && (
                  <div className="todo-card-bucket-drawer">
                    <div className="todo-bucket-picker-chips">
                      <button
                        type="button"
                        className={`todo-bucket-choice ${!fsBucket ? 'selected' : ''}`}
                        onClick={() => assignCardBucket(fullscreenNote.id, null)}
                      >
                        Nessuno
                      </button>
                      {allBuckets.map((b) => {
                        const isSelected =
                          fsBucket !== null &&
                          fsBucket.toLocaleLowerCase('it') === b.toLocaleLowerCase('it');
                        return (
                          <button
                            key={b}
                            type="button"
                            className={`todo-bucket-choice ${isSelected ? 'selected' : ''}`}
                            onClick={() => assignCardBucket(fullscreenNote.id, b)}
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
                        if (cardBucketDraft.trim()) assignCardBucket(fullscreenNote.id, cardBucketDraft);
                      }}
                    >
                      <input
                        type="text"
                        className="todo-input"
                        placeholder="Nuovo bucket..."
                        value={cardBucketDraft}
                        maxLength={48}
                        onChange={(e) => setCardBucketDraft(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="todo-add-item-btn"
                        disabled={!cardBucketDraft.trim()}
                        title="Crea e assegna bucket"
                        aria-label="Crea e assegna bucket"
                      >
                        <Plus size={14} />
                      </button>
                    </form>
                  </div>
                )}

                {fsItems.length > 0 && (
                  <div className="todo-progress" aria-label={`${fsChecked} di ${fsItems.length} completate`}>
                    <div className="todo-progress-track">
                      <div className="todo-progress-fill" style={{ width: `${fsPct}%` }} />
                    </div>
                    <span className="todo-progress-label">
                      {fsChecked}/{fsItems.length}
                    </span>
                  </div>
                )}
              </div>

              <div className="giornata-fullscreen-body todo-fullscreen-body">
                <ul className="todo-items">
                  {fsItems.map((item) => (
                    <li key={item.index} className={item.checked ? 'checked' : ''}>
                      <button
                        type="button"
                        className="todo-check"
                        role="checkbox"
                        aria-checked={item.checked}
                        aria-label={item.text || 'Voce'}
                        onClick={() => {
                          const next = setChecklistItemChecked(
                            fullscreenNote.contentHtml,
                            item.index,
                            !item.checked
                          );
                          if (next !== null) onPatchNote(fullscreenNote.id, { contentHtml: next });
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
                          const next = removeChecklistItem(fullscreenNote.contentHtml, item.index);
                          if (next !== null) onPatchNote(fullscreenNote.id, { contentHtml: next });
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
                    submitItem(fullscreenNote);
                  }}
                >
                  <input
                    type="text"
                    className="todo-input"
                    placeholder="Aggiungi voce"
                    value={itemDrafts[fullscreenNote.id] || ''}
                    onChange={(e) =>
                      setItemDrafts((d) => ({ ...d, [fullscreenNote.id]: e.target.value }))
                    }
                  />
                  <button
                    type="button"
                    className="todo-cite-item-btn"
                    title="Cita nota o box data"
                    aria-label="Cita nota o box data"
                    onClick={() => setCitationTargetNoteId(fullscreenNote.id)}
                  >
                    <Link2 size={14} />
                  </button>
                  <button
                    type="submit"
                    className="todo-add-item-btn"
                    disabled={!(itemDrafts[fullscreenNote.id] || '').trim()}
                    title="Aggiungi voce"
                    aria-label="Aggiungi voce"
                  >
                    <Plus size={15} />
                  </button>
                </form>
              </div>
            </div>
          </div>
        );
      })()}

      <NoteCitationPickerModal
        open={Boolean(citationTargetNoteId)}
        excludeNoteId={citationTargetNoteId}
        onSelect={(citedNote) => {
          if (!citationTargetNoteId) return;
          const target = notes.find((n) => n.id === citationTargetNoteId);
          if (!target) return;
          const prefixText = (itemDrafts[citationTargetNoteId] || '').trim();
          const escapedPrefix = prefixText
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
          const citationHtml = buildNoteCitationHtml(citedNote);
          const innerHtml = escapedPrefix ? `${escapedPrefix} ${citationHtml}` : citationHtml;
          onPatchNote(target.id, {
            contentHtml: appendChecklistHtmlItem(target.contentHtml, innerHtml),
          });
          setItemDrafts((d) => ({ ...d, [citationTargetNoteId]: '' }));
        }}
        onClose={() => setCitationTargetNoteId(null)}
      />

      <M3DatePickerDialog
        open={Boolean(datePickerTarget)}
        title={activePickerTitle}
        kind={activePickerKind}
        value={activePickerValue}
        allowClear={activePickerAllowClear}
        onSelect={handleDatePicked}
        onClose={() => setDatePickerTarget(null)}
      />
    </main>
  );
};
