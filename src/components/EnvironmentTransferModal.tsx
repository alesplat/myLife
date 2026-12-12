import { useState } from 'react';
import { X } from 'lucide-react';
import type { Note, Section, WorkspaceEnvironment } from '../types';

export type EnvironmentTransferSource =
  | { kind: 'section'; id: string }
  | { kind: 'note'; id: string; draft?: Note; saveDraft?: () => Promise<void> | undefined }
  | { kind: 'block'; id: string; blockIndex: number; sourceHtml?: string };

export interface EnvironmentTransferTarget {
  environmentId: string;
  sectionId: string;
  noteId: string;
}

interface Props {
  source: EnvironmentTransferSource;
  title: string;
  environments: WorkspaceEnvironment[];
  sections: Section[];
  notes: Note[];
  onClose: () => void;
  onTransfer: (mode: 'move' | 'copy', target: EnvironmentTransferTarget) => Promise<void>;
}

export function EnvironmentTransferModal({
  source, title, environments, sections, notes, onClose, onTransfer,
}: Props) {
  const [mode, setMode] = useState<'move' | 'copy'>('move');
  const [environmentId, setEnvironmentId] = useState(environments[0]?.id || '');
  const [sectionId, setSectionId] = useState('giornata');
  const [noteId, setNoteId] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const targets = sections.filter((section) => section.id === 'giornata' || section.environmentId === environmentId);
  const targetNotes = sectionId === 'giornata' ? [] : notes.filter((note) => note.sectionId === sectionId);

  return (
    <div className="modal-overlay" onClick={working ? undefined : onClose}>
      <form className="modal-card" role="dialog" aria-modal="true" aria-labelledby="environment-transfer-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !working) {
            event.stopPropagation();
            onClose();
          }
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          if (working || !environmentId) return;
          setWorking(true);
          setError('');
          try {
            await onTransfer(mode, { environmentId, sectionId, noteId });
            onClose();
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
          } finally {
            setWorking(false);
          }
        }}>
        <div className="modal-header">
          <h2 className="modal-title" id="environment-transfer-title">Trasferisci in un altro ambiente</h2>
          <button type="button" className="icon-btn-sm" aria-label="Chiudi" onClick={onClose} disabled={working}><X size={16} /></button>
        </div>
        <p>{title}</p>
        <label className="field-group">
          <span className="field-label" id="transfer-mode-label">Azione</span>
          <select aria-labelledby="transfer-mode-label" className="text-input" value={mode} disabled={working}
            onChange={(event) => setMode(event.target.value === 'copy' ? 'copy' : 'move')}>
            <option value="move">Sposta</option>
            <option value="copy">Copia indipendente</option>
          </select>
        </label>
        <label className="field-group">
          <span className="field-label" id="transfer-env-label">Ambiente di destinazione</span>
          <select aria-labelledby="transfer-env-label" className="text-input" value={environmentId} disabled={working} onChange={(event) => {
            setEnvironmentId(event.target.value);
            setSectionId('giornata');
            setNoteId('');
          }}>
            {environments.map((env) => <option key={env.id} value={env.id}>{env.name}</option>)}
          </select>
        </label>
        {source.kind !== 'section' && (
          <label className="field-group">
            <span className="field-label" id="transfer-section-label">Sezione di destinazione</span>
            <select aria-labelledby="transfer-section-label" className="text-input" value={sectionId} disabled={working} onChange={(event) => {
              setSectionId(event.target.value);
              setNoteId('');
            }}>
              {targets.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
            </select>
          </label>
        )}
        {source.kind === 'block' && sectionId !== 'giornata' && (
          <label className="field-group">
            <span className="field-label" id="transfer-note-label">Nota di destinazione</span>
            <select aria-labelledby="transfer-note-label" className="text-input" value={noteId} disabled={working} onChange={(event) => setNoteId(event.target.value)}>
              <option value="">Nuova nota</option>
              {targetNotes.map((note) => (
                <option key={note.id} value={note.id}>{note.title.trim() || 'Nota senza titolo'} · {note.dateIso}</option>
              ))}
            </select>
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="pill-btn" disabled={working} onClick={onClose}>Annulla</button>
          <button type="submit" className="pill-btn primary" disabled={working || !environmentId}>
            {mode === 'move' ? 'Sposta' : 'Copia'}
          </button>
        </div>
      </form>
    </div>
  );
}
