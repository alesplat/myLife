import React from 'react';
import { format, parseISO } from 'date-fns';
import { it } from 'date-fns/locale';
import { Trash2, RotateCcw, Folder, FileText, AlertTriangle } from 'lucide-react';
import { SECTION_PALETTES } from '../theme';
import type { Note, Section } from '../types';

interface TrashViewProps {
  environmentName?: string;
  trashedSections: Section[];
  trashedNotes: Note[];
  allSections: Section[];
  onRestoreSection: (sectionId: string) => void;
  onRestoreNote: (noteId: string) => void;
  onPermanentDeleteSection: (section: Section) => void;
  onPermanentDeleteNote: (note: Note) => void;
  onEmptyTrash: () => void;
}

function daysRemaining(item: { deletedAt?: string | null; updatedAt: string }): number {
  const ts = Date.parse(item.deletedAt || item.updatedAt);
  if (Number.isNaN(ts)) return 30;
  const elapsedDays = Math.floor((Date.now() - ts) / (24 * 60 * 60 * 1000));
  return Math.max(0, Math.min(30, 30 - elapsedDays));
}

function formatDaysRemaining(rem: number): string {
  if (rem <= 0) return 'a breve';
  return `tra ${rem} ${rem === 1 ? 'giorno' : 'giorni'}`;
}

function safeFormatNoteDate(iso: string): string {
  if (!iso) return '';
  try {
    const d = parseISO(iso);
    if (!Number.isNaN(d.getTime())) {
      return format(d, 'd MMM yyyy', { locale: it });
    }
  } catch {
    // ignore
  }
  return iso;
}

function getTrashedTimestamp(item: { deletedAt?: string | null; updatedAt: string }): number {
  const ts = Date.parse(item.deletedAt || item.updatedAt);
  return Number.isNaN(ts) ? 0 : ts;
}

function formatTrashedDateTime(item: { deletedAt?: string | null; updatedAt: string }): string {
  const raw = item.deletedAt || item.updatedAt;
  try {
    const d = parseISO(raw);
    if (!Number.isNaN(d.getTime())) {
      return format(d, "d MMM yyyy 'alle' HH:mm", { locale: it });
    }
  } catch {
    // ignore
  }
  return '';
}

export const TrashView: React.FC<TrashViewProps> = ({
  environmentName,
  trashedSections,
  trashedNotes,
  allSections,
  onRestoreSection,
  onRestoreNote,
  onPermanentDeleteSection,
  onPermanentDeleteNote,
  onEmptyTrash,
}) => {
  const sectionMap = new Map(allSections.map((s) => [s.id, s]));
  const sortedTrashedSections = [...trashedSections].sort(
    (a, b) => getTrashedTimestamp(b) - getTrashedTimestamp(a) || a.id.localeCompare(b.id)
  );
  const sortedTrashedNotes = [...trashedNotes].sort(
    (a, b) => getTrashedTimestamp(b) - getTrashedTimestamp(a) || a.id.localeCompare(b.id)
  );
  const totalItems = sortedTrashedSections.length + sortedTrashedNotes.length;

  return (
    <main className="editor-sheet" style={{ flex: 1 }}>
      <div className="editor-header" style={{ paddingBottom: 14, borderBottom: '1px solid var(--outline-subtle)' }}>
        <div className="editor-breadcrumb-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 12,
                background: 'var(--danger-bg)',
                color: 'var(--danger)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Trash2 size={17} />
            </div>
            <div>
              <h1
                style={{
                  margin: 0,
                  fontFamily: 'var(--font-display)',
                  fontSize: 20,
                  fontWeight: 800,
                }}
              >
                {environmentName ? `Cestino · ${environmentName}` : 'Cestino'}
              </h1>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {environmentName
                  ? `Elementi eliminati nell'ambiente «${environmentName}». Vengono rimossi definitivamente dopo 30 giorni.`
                  : 'Gli elementi nel Cestino vengono eliminati definitivamente in automatico dopo 30 giorni.'}
              </div>
            </div>
          </div>

          {totalItems > 0 && (
            <button
              type="button"
              className="pill-btn"
              style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}
              onClick={onEmptyTrash}
            >
              <Trash2 size={13} /> Svuota cestino
            </button>
          )}
        </div>
      </div>

      <div className="editor-body-scroll" style={{ paddingTop: 18 }}>
        {totalItems === 0 ? (
          <div className="empty-editor" style={{ minHeight: 340 }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 16,
                background: 'var(--surface-container)',
                color: 'var(--text-muted)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Trash2 size={22} />
            </div>
            <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--text-primary)' }}>
              Il Cestino è vuoto
            </div>
            <div style={{ fontSize: 13 }}>
              Le note e le sezioni che elimini compariranno qui e resteranno recuperabili per 30 giorni.
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 820 }}>
            {sortedTrashedSections.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="day-group-label" style={{ paddingLeft: 2 }}>
                  Sezioni cestinate ({sortedTrashedSections.length})
                </div>
                {sortedTrashedSections.map((sec) => {
                  const pal = SECTION_PALETTES[sec.color] || SECTION_PALETTES.sage;
                  const rem = daysRemaining(sec);
                  const trashedAt = formatTrashedDateTime(sec);
                  return (
                    <div key={sec.id} className="account-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <Folder size={16} style={{ color: pal.dot, flexShrink: 0 }} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 13.5 }}>{sec.name}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {trashedAt ? `Cestinata il ${trashedAt} · ` : ''}
                            Eliminazione automatica {formatDaysRemaining(rem)}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="pill-btn tonal"
                          onClick={() => onRestoreSection(sec.id)}
                        >
                          <RotateCcw size={12} /> Ripristina
                        </button>
                        <button
                          type="button"
                          className="pill-btn"
                          style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}
                          onClick={() => onPermanentDeleteSection(sec)}
                          title="Elimina definitivamente"
                          aria-label={`Elimina definitivamente la sezione ${sec.name}`}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {sortedTrashedNotes.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="day-group-label" style={{ paddingLeft: 2 }}>
                  Note cestinate ({sortedTrashedNotes.length})
                </div>
                {sortedTrashedNotes.map((note) => {
                  const sec = sectionMap.get(note.sectionId);
                  const rem = daysRemaining(note);
                  const dateLabel = safeFormatNoteDate(note.dateIso);
                  const trashedAt = formatTrashedDateTime(note);
                  const noteTitle = note.title.trim() || 'Nota senza titolo';
                  return (
                    <div key={note.id} className="account-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <FileText size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontWeight: 700,
                              fontSize: 13.5,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {noteTitle}
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {sec ? sec.name : 'Giornata'}
                            {dateLabel ? ` · Nota del ${dateLabel}` : ''}
                            {trashedAt ? ` · Cestinata il ${trashedAt}` : ''} · Eliminazione{' '}
                            {formatDaysRemaining(rem)}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="pill-btn tonal"
                          onClick={() => onRestoreNote(note.id)}
                        >
                          <RotateCcw size={12} /> Ripristina
                        </button>
                        <button
                          type="button"
                          className="pill-btn"
                          style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}
                          onClick={() => onPermanentDeleteNote(note)}
                          title="Elimina definitivamente"
                          aria-label={`Elimina definitivamente la nota ${noteTitle}`}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div
              className="info-box"
              style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}
            >
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>
                Ripristinando una nota appartenente a una sezione eliminata, la nota verrà spostata
                automaticamente in <strong>Giornata</strong> (oppure ripristina prima la sezione).
              </span>
            </div>
          </div>
        )}
      </div>
    </main>
  );
};
