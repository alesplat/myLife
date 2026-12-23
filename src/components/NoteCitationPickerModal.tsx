import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, FileText, Link2, Search, X } from 'lucide-react';
import { SECTION_PALETTES } from '../theme';
import { useDateBlockContext } from '../utils/dateBlockContext';
import { formatCitationShortDate, formatNoteCitationLabel } from '../utils/noteCitation';
import type { Note, Section } from '../types';

interface NoteCitationPickerModalProps {
  open: boolean;
  excludeNoteId?: string | null;
  onSelect: (note: Note) => void;
  onClose: () => void;
}

type CitationScopeFilter = 'all' | 'giornata' | 'sections';

export const NoteCitationPickerModal: React.FC<NoteCitationPickerModalProps> = ({
  open,
  excludeNoteId,
  onSelect,
  onClose,
}) => {
  const { notes, sections } = useDateBlockContext({ needsLiveLists: open });
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<CitationScopeFilter>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setScope('all');
    setActiveIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const sectionsById = useMemo(() => {
    const map = new Map<string, Section>();
    for (const s of sections) map.set(s.id, s);
    return map;
  }, [sections]);

  const filteredNotes = useMemo(() => {
    if (!open) return [];
    const q = query.trim().toLocaleLowerCase('it');
    const items = notes.filter((n) => {
      if (n.deleted) return false;
      if (excludeNoteId && n.id === excludeNoteId) return false;
      const isGiornata = n.sectionId === 'giornata';
      if (scope === 'giornata' && !isGiornata) return false;
      if (scope === 'sections' && isGiornata) return false;
      // Only include notes belonging to currently visible sections (active environment)
      if (!isGiornata && !sectionsById.has(n.sectionId)) return false;

      if (!q) return true;
      const secName = sectionsById.get(n.sectionId)?.name || '';
      const label = formatNoteCitationLabel(n);
      const dateStr = formatCitationShortDate(n.dateIso);
      const haystack = `${label} ${n.title} ${n.linkedEvent?.title || ''} ${secName} ${dateStr} ${n.dateIso}`.toLocaleLowerCase('it');
      return haystack.includes(q);
    });

    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return items.slice(0, 60);
  }, [open, notes, excludeNoteId, scope, sectionsById, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, scope, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((idx) => (filteredNotes.length ? (idx + 1) % filteredNotes.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((idx) =>
          filteredNotes.length ? (idx - 1 + filteredNotes.length) % filteredNotes.length : 0
        );
      } else if (e.key === 'Enter' && filteredNotes[activeIndex]) {
        e.preventDefault();
        onSelect(filteredNotes[activeIndex]);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, filteredNotes, activeIndex, onSelect, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="m3-datepicker-backdrop note-citation-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="note-citation-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Cita nota o box data"
      >
        <div className="note-citation-header">
          <div className="note-citation-title">
            <Link2 size={16} />
            <span>Cita nota o box data</span>
          </div>
          <button
            type="button"
            className="icon-btn-sm"
            aria-label="Chiudi"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="note-citation-search-wrap">
          <Search size={14} className="note-citation-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="note-citation-search-input"
            placeholder="Cerca per titolo, data o sezione..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="icon-btn-sm"
              aria-label="Pulisci ricerca"
              onClick={() => setQuery('')}
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="note-citation-tabs" role="tablist" aria-label="Tipo di elemento">
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'all'}
            className={`note-citation-tab ${scope === 'all' ? 'active' : ''}`}
            onClick={() => setScope('all')}
          >
            Tutte
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'giornata'}
            className={`note-citation-tab ${scope === 'giornata' ? 'active' : ''}`}
            onClick={() => setScope('giornata')}
          >
            <CalendarDays size={12} />
            <span>Box data (Giornata)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'sections'}
            className={`note-citation-tab ${scope === 'sections' ? 'active' : ''}`}
            onClick={() => setScope('sections')}
          >
            <FileText size={12} />
            <span>Note sezioni</span>
          </button>
        </div>

        <div className="note-citation-list" role="listbox" aria-label="Risultati">
          {filteredNotes.length === 0 ? (
            <div className="note-citation-empty">
              Nessuna nota o box data trovato.
            </div>
          ) : (
            filteredNotes.map((note, idx) => {
              const isGiornata = note.sectionId === 'giornata';
              const sec = sectionsById.get(note.sectionId);
              const pal = SECTION_PALETTES[sec?.color || 'slate'] || SECTION_PALETTES.slate;
              const titleText =
                (note.title || note.linkedEvent?.title || '').trim() ||
                (isGiornata ? `Box ${formatCitationShortDate(note.dateIso)}` : 'Nota senza titolo');
              return (
                <button
                  key={note.id}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`note-citation-item ${idx === activeIndex ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onSelect(note);
                    onClose();
                  }}
                >
                  <span
                    className="note-citation-item-icon"
                    style={{ color: pal.dot }}
                  >
                    {isGiornata ? <CalendarDays size={14} /> : <FileText size={14} />}
                  </span>
                  <span className="note-citation-item-main">
                    <span className="note-citation-item-title">{titleText}</span>
                    <span className="note-citation-item-meta">
                      <span>{sec?.name || (isGiornata ? 'Giornata' : 'Sezione')}</span>
                      {note.dateIso && (
                        <>
                          <span>·</span>
                          <span>{formatCitationShortDate(note.dateIso)}</span>
                        </>
                      )}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
