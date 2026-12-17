import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, History, LoaderCircle, RotateCcw, X } from 'lucide-react';
import { backend } from '../services/backend';
import { webListNoteHistory, webReadHistoryNote } from '../services/webOAuth';
import type { Note } from '../types';

interface Props {
  initialNoteId?: string;
  onClose: () => void;
  onRestore: (note: Note) => Promise<void>;
}

type HistoryEntry = Awaited<ReturnType<typeof webListNoteHistory>>[number];

const formatRevisionTime = new Intl.DateTimeFormat('it-IT', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});

export function NoteHistoryDialog({ initialNoteId, onClose, onRestore }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const mountedRef = useRef(true);
  const [noteId, setNoteId] = useState(initialNoteId ?? '');
  const [revisionList, setRevisionList] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [restoring, setRestoring] = useState<HistoryEntry | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setNoteId(initialNoteId ?? '');
  }, [initialNoteId]);

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) {
      el.showModal();
    }
    return () => {
      if (el?.open) {
        el.close();
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setRevisionList([]);
    void backend.getOAuthConfig().then((config) =>
      webListNoteHistory(noteId, config.googleClientId, config.oauthWorkerUrl ?? '')
    ).then((items) => {
      if (!cancelled) setRevisionList(items);
    }).catch((failure: unknown) => {
      if (!cancelled) setError(failure instanceof Error ? failure.message : String(failure));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [noteId, reload]);

  async function restore(entry: HistoryEntry) {
    if (restoring) return;
    setRestoring(entry);
    setError('');
    try {
      const config = await backend.getOAuthConfig();
      const note = await webReadHistoryNote(
        entry.noteId, entry.fileId, config.googleClientId, config.oauthWorkerUrl ?? '', entry.updatedAt
      );
      await onRestore(note);
    } catch (failure) {
      if (mountedRef.current) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    } finally {
      if (mountedRef.current) {
        setRestoring(null);
      }
    }
  }

  return (
    <dialog
      ref={dialog}
      className="modal-card note-history-dialog"
      aria-labelledby="note-history-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !restoring) {
          onClose();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!restoring) onClose();
      }}
    >
      <div className="modal-header note-history-header">
        <span className="note-history-icon" aria-hidden="true"><History size={20} /></span>
        <div className="note-history-heading">
          <h2 className="modal-title" id="note-history-title">Cronologia delle note su Drive</h2>
          <p>Recupera una versione come nuova nota.</p>
        </div>
        <button type="button" className="icon-btn-sm note-history-close" aria-label="Chiudi" title="Chiudi"
          disabled={Boolean(restoring)} onClick={onClose}>
          <X size={17} />
        </button>
      </div>
      <div className="note-history-content" aria-busy={loading}>
        {noteId && (
          <button type="button" className="pill-btn note-history-back" disabled={Boolean(restoring)}
            onClick={() => setNoteId('')}>
            <ArrowLeft size={14} /> Tutte le note
          </button>
        )}
        {error && (
          <div className="note-history-error" role="alert">
            <span>{error}</span>
            <button type="button" className="pill-btn" onClick={() => setReload((count) => count + 1)}>
              Riprova
            </button>
          </div>
        )}
        {loading && (
          <div className="note-history-placeholder" role="status">
            <LoaderCircle size={17} className="spin" /> Lettura delle versioni…
          </div>
        )}
        {!loading && revisionList.length === 0 && !error && (
          <p className="note-history-placeholder">Nessuna versione disponibile.</p>
        )}
        {revisionList.length > 0 && (
          <ul className="note-history-list" aria-label={noteId ? 'Versioni della nota' : 'Note con cronologia'}>
            {revisionList.map((item) => {
              const title = item.title.trim() || 'Nota senza titolo';
              const timestamp = new Date(item.updatedAt);
              const timestampLabel = Number.isNaN(timestamp.getTime())
                ? item.updatedAt
                : formatRevisionTime.format(timestamp);
              const active = restoring === item;
              return (
                <li key={`${item.fileId}:${item.noteId}:${item.updatedAt}`} className="note-history-row">
                  <div className="note-history-row-detail">
                    <span className="note-history-row-title">{title}</span>
                    <time dateTime={item.updatedAt}>
                      {timestampLabel}
                    </time>
                  </div>
                  {item.deleted && <span className="meta-chip">Cestino</span>}
                  <button
                    type="button"
                    className={noteId ? 'pill-btn tonal note-history-restore' : 'icon-btn-sm note-history-next'}
                    aria-label={noteId ? `Recupera ${title}, ${timestampLabel}` : `Vedi versioni di ${title}`}
                    disabled={Boolean(restoring)}
                    onClick={() => noteId ? void restore(item) : setNoteId(item.noteId)}
                  >
                    {noteId ? (
                      <>{active ? <LoaderCircle size={14} className="spin" /> : <RotateCcw size={14} />}
                        {active ? 'Recupero…' : 'Recupera'}</>
                    ) : <ChevronRight size={17} />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </dialog>
  );
}
