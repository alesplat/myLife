import { useEffect, useRef, useState } from 'react';
import { backend } from '../services/backend';
import { webListNoteHistory, webReadHistoryNote } from '../services/webOAuth';
import type { Note } from '../types';

interface Props {
  initialNoteId?: string;
  onClose: () => void;
  onRestore: (note: Note) => Promise<void>;
}

type History = Awaited<ReturnType<typeof webListNoteHistory>>;

export function NoteHistoryDialog({ initialNoteId, onClose, onRestore }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [noteId, setNoteId] = useState(initialNoteId ?? '');
  const [history, setHistory] = useState<History>([]);
  const [loading, setLoading] = useState(true);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { dialog.current?.showModal(); }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void backend.getOAuthConfig().then((config) =>
      webListNoteHistory(noteId, config.googleClientId, config.oauthWorkerUrl ?? '')
    ).then((items) => {
      if (!cancelled) setHistory(items);
    }).catch((failure: unknown) => {
      if (!cancelled) setError(String(failure));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [noteId]);

  async function restore(fileId: string) {
    setRestoring(true);
    setError('');
    try {
      const config = await backend.getOAuthConfig();
      const note = await webReadHistoryNote(noteId, fileId, config.googleClientId, config.oauthWorkerUrl ?? '');
      await onRestore(note);
    } catch (failure) {
      setError(String(failure));
      setRestoring(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby="note-history-title"
      style={{ maxHeight: '80vh', overflow: 'auto', margin: 'auto' }}
      onCancel={(event) => {
        event.preventDefault();
        if (!restoring) onClose();
      }}
    >
      <h2 id="note-history-title">Cronologia delle note su Drive</h2>
      <p>Il recupero crea una nuova nota e conserva la versione attuale.</p>
      <button type="button" className="pill-btn" disabled={restoring} onClick={onClose}>Chiudi</button>
      {noteId && (
        <button type="button" className="pill-btn" disabled={restoring} onClick={() => setNoteId('')}>
          Tutte le note
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {loading ? <p role="status">Lettura della cronologia…</p> : (
        history.length ? (
          <ul>
            {history.map((item) => (
              <li key={`${item.noteId}:${item.fileId}`}>
                <button
                  type="button"
                  className="pill-btn"
                  disabled={restoring}
                  onClick={() => noteId ? void restore(item.fileId) : setNoteId(item.noteId)}
                >
                  {noteId ? 'Recupera · ' : ''}{item.title || 'Nota senza titolo'} ·{' '}
                  {new Date(item.updatedAt).toLocaleString('it-IT')}
                  {item.deleted ? ' · Cestino' : ''}
                </button>
              </li>
            ))}
          </ul>
        ) : !error && <p>Nessuna versione disponibile.</p>
      )}
    </dialog>
  );
}
