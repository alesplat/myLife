import { BulkItemCheckbox, BulkSelectionBar, BulkSelectionToggle, type BulkSelectionControls } from './BulkSelection';
import React, { useEffect, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { it } from 'date-fns/locale';
import {
  ArrowDownAZ,
  ArrowUpDown,
  ArrowUpZA,
  Check,
  Clock,
  GripVertical,
  Menu,
  Pin,
  PinOff,
  Plus,
  Trash2,
  Video,
} from 'lucide-react';
import { resolveCalendarBadge } from '../utils/calendarBadge';
import type { GoogleCalendarInfo, Note, NoteSortMode, Section } from '../types';

export const NOTE_DRAG_MIME = 'application/x-giorno-note-id';

interface CalendarColumnProps {
  bulk: BulkSelectionControls;
  activeSection: Section;
  notesInSection: Note[];
  activeNoteId: string | null;
  availableGoogleCalendars?: GoogleCalendarInfo[];
  sortMode: NoteSortMode;
  onSortNotes: (mode: Exclude<NoteSortMode, 'manual'>) => void;
  onReorderNotes: (draggedId: string, targetId: string, position: 'before' | 'after') => void;
  onSelectNote: (noteId: string) => void;
  onCreateFreeNote: () => void;
  onRequestDeleteNote: (note: Note) => void;
  onTogglePinNote: (noteId: string) => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const CalendarColumn: React.FC<CalendarColumnProps> = ({
  bulk,
  activeSection,
  notesInSection,
  activeNoteId,
  availableGoogleCalendars = [],
  sortMode,
  onSortNotes,
  onReorderNotes,
  onSelectNote,
  onCreateFreeNote,
  onRequestDeleteNote,
  onTogglePinNote,
  collapsed = false,
  onToggleCollapse,
}) => {
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);

  const sortMenuRef = useRef<HTMLDivElement | null>(null);

  const draggedPinned = draggedId
    ? Boolean(notesInSection.find((n) => n.id === draggedId)?.pinned)
    : false;
  const pinnedCount = notesInSection.filter((n) => n.pinned).length;
  const hasUnpinned = notesInSection.length > pinnedCount;

  useEffect(() => {
    if (!showSortMenu) return;
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setShowSortMenu(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setShowSortMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleKey, true);
    };
  }, [showSortMenu]);

  const formatNoteDateIso = (iso: string): string => {
    if (!iso) return '';
    try {
      const parsed = parseISO(iso);
      if (!Number.isNaN(parsed.getTime())) {
        return format(parsed, 'd MMM yyyy', { locale: it });
      }
    } catch {
      // ignore
    }
    return iso;
  };

  return (
    <>
      {collapsed && onToggleCollapse && (
        <button
          type="button"
          className="collapsed-pane-rail collapsed-notes-rail"
          onClick={onToggleCollapse}
          title={`Mostra colonna «Note · ${activeSection.name}»`}
          aria-label={`Mostra colonna Note ${activeSection.name}`}
          aria-expanded={false}
        >
          <span className="collapsed-pane-icon" aria-hidden="true">
            <Menu size={16} />
          </span>
          <span className="collapsed-pane-label">Note</span>
        </button>
      )}
      <section className={`calendar-col ${collapsed ? 'desktop-collapsed' : ''}`}>
        <div className="day-pane">
          {/* Header with section name, Sort button, and Collapse button */}
          <div className="sidebar-header-row notes-col-header" ref={sortMenuRef}>
            <div className="sidebar-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Note · {activeSection.name}
            </div>
            <div className="pane-header-actions">
              <BulkSelectionToggle kind="note" controls={bulk} />
              <button
                type="button"
                className={`icon-btn-sm sidebar-sort-btn ${showSortMenu || sortMode !== 'manual' ? 'active' : ''}`}
                title="Ordina note"
                aria-label="Ordina note"
                onClick={() => setShowSortMenu((v) => !v)}
              >
                <ArrowUpDown size={13} />
              </button>
              {onToggleCollapse && (
                <button
                  type="button"
                  className="icon-btn-sm pane-collapse-btn notes-collapse-btn"
                  title="Chiudi colonna note"
                  aria-label="Chiudi colonna note"
                  aria-expanded={!collapsed}
                  onClick={onToggleCollapse}
                >
                  <Menu size={14} />
                </button>
              )}
            </div>

          {showSortMenu && (
            <div className="sort-popover" role="menu" aria-label="Opzioni ordinamento note">
              <div className="sort-popover-header">Ordina note</div>
              <button
                type="button"
                role="menuitem"
                className={`sort-popover-item ${sortMode === 'name-asc' ? 'active' : ''}`}
                onClick={() => {
                  onSortNotes('name-asc');
                  setShowSortMenu(false);
                }}
              >
                <span className="sort-popover-item-left">
                  <ArrowDownAZ size={13} />
                  <span>Titolo (A → Z)</span>
                </span>
                {sortMode === 'name-asc' && <Check size={12} />}
              </button>
              <button
                type="button"
                role="menuitem"
                className={`sort-popover-item ${sortMode === 'name-desc' ? 'active' : ''}`}
                onClick={() => {
                  onSortNotes('name-desc');
                  setShowSortMenu(false);
                }}
              >
                <span className="sort-popover-item-left">
                  <ArrowUpZA size={13} />
                  <span>Titolo (Z → A)</span>
                </span>
                {sortMode === 'name-desc' && <Check size={12} />}
              </button>
              <button
                type="button"
                role="menuitem"
                className={`sort-popover-item ${sortMode === 'created-desc' ? 'active' : ''}`}
                onClick={() => {
                  onSortNotes('created-desc');
                  setShowSortMenu(false);
                }}
              >
                <span className="sort-popover-item-left">
                  <Clock size={13} />
                  <span>Data (più recenti)</span>
                </span>
                {sortMode === 'created-desc' && <Check size={12} />}
              </button>
              <button
                type="button"
                role="menuitem"
                className={`sort-popover-item ${sortMode === 'created-asc' ? 'active' : ''}`}
                onClick={() => {
                  onSortNotes('created-asc');
                  setShowSortMenu(false);
                }}
              >
                <span className="sort-popover-item-left">
                  <Clock size={13} />
                  <span>Data (meno recenti)</span>
                </span>
                {sortMode === 'created-asc' && <Check size={12} />}
              </button>
              <div className="sort-popover-hint">
                L'ordinamento vale solo per le note non fissate. Trascina le note per riordinarle,
                oppure su una sezione a sinistra per spostarle.
              </div>
            </div>
          )}
        </div>

        <BulkSelectionBar controls={bulk} />

        {/* Full scrollable list of all notes in this custom section */}
        <div className="day-items-scroll">
          {notesInSection.length === 0 ? (
            <div
              style={{
                padding: '18px 12px',
                fontSize: 12,
                color: 'var(--text-muted)',
                textAlign: 'center',
              }}
            >
              Nessuna nota in questa sezione
            </div>
          ) : (
            notesInSection.map((note, idx) => {
              const isPinned = Boolean(note.pinned);
              const showPinnedHeader = isPinned && idx === 0;
              const showOthersHeader = !isPinned && idx === pinnedCount && pinnedCount > 0;
              const canDropHere = Boolean(draggedId) && draggedPinned === isPinned;
              const isSelected = note.id === activeNoteId;
              const isDragging = draggedId === note.id;
              const isDropBefore = dropTarget?.id === note.id && dropTarget.position === 'before';
              const isDropAfter = dropTarget?.id === note.id && dropTarget.position === 'after';

              return (
                <React.Fragment key={note.id}>
                {showPinnedHeader && (
                  <div className="notes-group-label">
                    <Pin size={11} />
                    <span>Fissate</span>
                  </div>
                )}
                {showOthersHeader && hasUnpinned && (
                  <div className="notes-group-label">
                    <span>Altre note</span>
                  </div>
                )}
                <div
                  role="button"
                  tabIndex={0}
                  draggable={!bulk.selected}
                  onDragStart={(e) => {
                    setDraggedId(note.id);
                    e.dataTransfer.effectAllowed = 'copyMove';
                    e.dataTransfer.setData(NOTE_DRAG_MIME, note.id);
                    e.dataTransfer.setData('text/plain', note.id);
                  }}
                  onDragOver={(e) => {
                    if (!draggedId || draggedId === note.id || !canDropHere) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    const rect = e.currentTarget.getBoundingClientRect();
                    const midY = rect.top + rect.height / 2;
                    const position = e.clientY < midY ? 'before' : 'after';
                    setDropTarget((prev) =>
                      prev?.id === note.id && prev.position === position
                        ? prev
                        : { id: note.id, position }
                    );
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    setDropTarget((prev) => (prev?.id === note.id ? null : prev));
                  }}
                  onDrop={(e) => {
                    if (!draggedId || draggedId === note.id || !canDropHere) return;
                    e.preventDefault();
                    const sourceId = draggedId;
                    const position = dropTarget?.id === note.id ? dropTarget.position : 'before';
                    setDraggedId(null);
                    setDropTarget(null);
                    onReorderNotes(sourceId, note.id, position);
                  }}
                  onDragEnd={() => {
                    setDraggedId(null);
                    setDropTarget(null);
                  }}
                  onClick={() => bulk.selected ? bulk.toggleItem(note.id) : onSelectNote(note.id)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (bulk.selected) bulk.toggleItem(note.id);
                      else onSelectNote(note.id);
                    }
                  }}
                  title={bulk.selected ? undefined : 'Trascina per riordinare, oppure su una sezione a sinistra per spostare (Alt/Ctrl per copiare)'}
                  className={`day-card note-sortable-card ${bulk.selected?.has(note.id) ? 'bulk-item-selected' : ''} ${isPinned ? 'pinned' : ''} ${isSelected ? 'selected' : ''} ${
                    isDragging ? 'dragging' : ''
                  } ${isDropBefore ? 'drop-before' : ''} ${isDropAfter ? 'drop-after' : ''}`}
                >
                  <div className="day-card-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      {bulk.selected
                        ? <BulkItemCheckbox id={note.id} label={note.title.trim() || 'Nota senza titolo'} controls={bulk} />
                        : <GripVertical size={12} className="note-drag-handle" aria-hidden="true" />}
                      <span className="day-card-title">
                        {note.title.trim() || 'Nota senza titolo'}
                      </span>
                    </div>
                    {!bulk.selected && <div className="note-card-actions">
                    <button
                      type="button"
                      className={`note-card-pin-btn ${isPinned ? 'active' : ''}`}
                      title={isPinned ? 'Rimuovi dalle note fissate' : 'Fissa la nota in alto'}
                      aria-label={isPinned ? 'Rimuovi dalle note fissate' : 'Fissa la nota in alto'}
                      aria-pressed={isPinned}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePinNote(note.id);
                      }}
                    >
                      {isPinned ? <PinOff size={12} /> : <Pin size={12} />}
                    </button>
                    <button
                      type="button"
                      className="note-card-delete-btn"
                      title="Sposta nota nel Cestino"
                      aria-label={`Sposta «${note.title.trim() || 'Nota senza titolo'}» nel Cestino`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRequestDeleteNote(note);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                    </div>}
                  </div>
                  <div className="day-card-meta" style={{ paddingLeft: 18 }}>
                    <span className="day-card-time" style={{ textTransform: 'capitalize' }}>
                      {formatNoteDateIso(note.dateIso)}
                    </span>
                    {note.linkedEvent && (() => {
                      const badge = resolveCalendarBadge(note.linkedEvent, availableGoogleCalendars);
                      return (
                        <span
                          className={`provider-badge ${note.linkedEvent.provider}`}
                          style={badge.style}
                        >
                          {badge.isOfficialTeams ? (
                            <Video size={10} />
                          ) : badge.dotColor ? (
                            <span
                              className="provider-badge-dot"
                              style={{ background: badge.dotColor }}
                            />
                          ) : null}
                          {badge.label}
                        </span>
                      );
                    })()}
                  </div>
                </div>
                </React.Fragment>
              );
            })
          )}
        </div>

        <button type="button" className="new-note-btn" onClick={onCreateFreeNote}>
          <Plus size={15} />
          <span>Nuova nota</span>
        </button>
        </div>
      </section>
    </>
  );
};
