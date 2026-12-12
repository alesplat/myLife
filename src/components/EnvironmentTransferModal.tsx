import { useState } from 'react';
import { X } from 'lucide-react';
import { M3Select } from './M3Select';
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
  const otherSections = sections.filter((section) => section.id !== 'giornata' && !section.isDefault);
  const [sectionId, setSectionId] = useState(() => source.kind === 'block'
    ? otherSections.find((section) => section.environmentId === environmentId)?.id || ''
    : 'giornata');
  const [noteId, setNoteId] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const targets = source.kind === 'block'
    ? otherSections.filter((section) => section.environmentId === environmentId)
    : sections.filter((section) => section.id === 'giornata' || section.environmentId === environmentId);
  const canTransfer = Boolean(environmentId && (source.kind === 'section' || targets.some((section) => section.id === sectionId)));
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
          if (working || !canTransfer) return;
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
        <div className="field-group">
          <span className="field-label">Azione</span>
          <M3Select label="Azione" value={mode} disabled={working} inline onChange={setMode}
            options={[{ value: 'move', label: 'Sposta' }, { value: 'copy', label: 'Copia indipendente' }]} />
        </div>
        <div className="field-group">
          <span className="field-label">Ambiente di destinazione</span>
          <M3Select label="Ambiente di destinazione" value={environmentId} disabled={working} inline
            options={environments.map((env) => ({ value: env.id, label: env.name }))}
            onChange={(value) => {
              setEnvironmentId(value);
              setSectionId(source.kind === 'block'
                ? otherSections.find((section) => section.environmentId === value)?.id || ''
                : 'giornata');
              setNoteId('');
            }} />
        </div>
        {source.kind !== 'section' && (
          <div className="field-group">
            <span className="field-label">Sezione di destinazione</span>
            <M3Select label="Sezione di destinazione" value={sectionId} disabled={working} inline
              options={targets.map((section) => ({ value: section.id, label: section.name }))}
              onChange={(value) => {
                setSectionId(value);
                setNoteId('');
              }} />
          </div>
        )}
        {source.kind === 'block' && targets.length === 0 && <p>Nessuna sezione disponibile in questo ambiente.</p>}
        {source.kind === 'block' && sectionId && (
          <div className="field-group">
            <span className="field-label">Nota di destinazione</span>
            <M3Select label="Nota di destinazione" value={noteId} disabled={working} inline onChange={setNoteId}
              options={[
                { value: '', label: 'Nuova nota' },
                ...targetNotes.map((note) => ({
                  value: note.id,
                  label: `${note.title.trim() || 'Nota senza titolo'} · ${note.dateIso}`,
                })),
              ]} />
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="pill-btn" disabled={working} onClick={onClose}>Annulla</button>
          <button type="submit" className="pill-btn primary" disabled={working || !canTransfer}>
            {mode === 'move' ? 'Sposta' : 'Copia'}
          </button>
        </div>
      </form>
    </div>
  );
}
