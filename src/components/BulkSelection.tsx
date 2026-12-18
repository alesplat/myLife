import { useEffect, useRef, useState } from 'react';
import { Copy, FolderInput, ListChecks, Trash2, X } from 'lucide-react';
import { M3Select } from './M3Select';

export type BulkKind = 'note' | 'section';
export type BulkAction = 'move' | 'copy' | 'trash';

export const bulkCalendarEventKey = (eventId: string): string => `calendar:${eventId}`;

export interface BulkSelectionControls {
  selected: ReadonlySet<string> | null;
  toggleMode: () => void;
  toggleItem: (id: string) => void;
  onAction: (action: BulkAction) => void;
  canMove: boolean;
}

export function BulkSelectionToggle({ kind, controls }: { kind: BulkKind; controls: BulkSelectionControls }) {
  const label = kind === 'note' ? 'Seleziona più note' : 'Seleziona più sezioni';
  return (
    <button type="button" className={`icon-btn-sm ${controls.selected ? 'active' : ''}`}
      title={label} aria-label={label} aria-pressed={controls.selected !== null} onClick={controls.toggleMode}>
      <ListChecks size={15} />
    </button>
  );
}

export function BulkItemCheckbox({ id, label, controls }: {
  id: string;
  label: string;
  controls: BulkSelectionControls;
}) {
  if (!controls.selected) return null;
  return (
    <input type="checkbox" className="bulk-item-checkbox" aria-label={`Seleziona «${label}»`}
      checked={controls.selected.has(id)} onClick={(event) => event.stopPropagation()}
      onChange={() => controls.toggleItem(id)} />
  );
}

const actions = [
  { id: 'move', label: 'Sposta', Icon: FolderInput },
  { id: 'copy', label: 'Copia', Icon: Copy },
  { id: 'trash', label: 'Cestino', Icon: Trash2 },
] as const;

export function BulkSelectionBar({ controls }: { controls: BulkSelectionControls }) {
  if (!controls.selected) return null;
  const count = controls.selected.size;
  return (
    <div className="bulk-selection-bar" role="group" aria-label="Azioni sulla selezione">
      <span className="meta-chip" role="status">{count} {count === 1 ? 'selezionato' : 'selezionati'}</span>
      <div className="bulk-selection-actions">
        {actions.map(({ id, label, Icon }) => (
          <button key={id} type="button" className="icon-btn-sm" aria-label={label}
            title={id === 'move' && !controls.canMove ? 'Nessuna destinazione disponibile' : label}
            disabled={count === 0 || (id === 'move' && !controls.canMove)}
            onClick={() => controls.onAction(id)}>
            <Icon size={15} />
          </button>
        ))}
        <button type="button" className="icon-btn-sm" aria-label="Chiudi selezione" title="Chiudi selezione"
          onClick={controls.toggleMode}>
          <X size={15} />
        </button>
      </div>
    </div>
  );
}

interface Destination {
  environmentId: string;
  label: string;
  sections: { value: string; label: string }[];
}

export function BulkActionDialog({ kind, action, count, destinations, onClose, onConfirm }: {
  kind: BulkKind;
  action: BulkAction;
  count: number;
  destinations: Destination[];
  onClose: () => void;
  onConfirm: (environmentId: string, sectionId?: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [environmentId, setEnvironmentId] = useState(destinations[0]?.environmentId || '');
  const [sectionId, setSectionId] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const destination = destinations.find((item) => item.environmentId === environmentId) ?? destinations[0];
  const sections = destination?.sections ?? [];
  const selectedSection = sections.some((section) => section.value === sectionId)
    ? sectionId : sections[0]?.value;
  const label = action === 'trash' ? 'Sposta nel Cestino' : action === 'move' ? 'Sposta' : 'Copia';
  const items = kind === 'note' ? (count === 1 ? 'nota' : 'note') : (count === 1 ? 'sezione' : 'sezioni');
  const valid = action === 'trash' || Boolean(destination && (kind === 'section' || selectedSection));

  useEffect(() => { ref.current?.showModal(); }, []);

  return (
    <dialog ref={ref} className="modal-card bulk-action-dialog" aria-label={`${label} ${count} ${items}`}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!working) onClose();
      }}>
      <form className="bulk-action-form" onSubmit={async (event) => {
        event.preventDefault();
        if (working || !valid) return;
        setWorking(true);
        setError('');
        try {
          await onConfirm(destination?.environmentId ?? '', selectedSection);
          onClose();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        } finally {
          setWorking(false);
        }
      }}>
        <div className="modal-header">
          <h2 className="modal-title">{label} {count} {items}</h2>
          <button type="button" className="icon-btn-sm" aria-label="Chiudi" disabled={working} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        {action === 'trash' && (
          <p>Potrai recuperare {kind === 'note' ? 'le note selezionate' : 'le sezioni selezionate e le relative note'} dal Cestino.</p>
        )}
        {action === 'copy' && <p>Le copie sono indipendenti dagli originali.</p>}
        {action !== 'trash' && (
          <>
            <div className="field-group">
              <span className="field-label">Ambiente di destinazione</span>
              <M3Select label="Ambiente di destinazione" value={destination?.environmentId || ''} inline
                options={destinations.map((item) => ({ value: item.environmentId, label: item.label }))}
                disabled={working} onChange={(value) => { setEnvironmentId(value); setSectionId(''); }} />
            </div>
            {kind === 'note' && (
              <div className="field-group">
                <span className="field-label">Sezione di destinazione</span>
                <M3Select label="Sezione di destinazione" value={selectedSection ?? ''} inline
                  options={sections} disabled={working} onChange={setSectionId} />
              </div>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="bulk-action-footer">
          <button type="button" className="pill-btn" disabled={working} onClick={onClose}>Annulla</button>
          <button type="submit" className="pill-btn primary" disabled={working || !valid}>{working ? 'Salvataggio…' : label}</button>
        </div>
      </form>
    </dialog>
  );
}
