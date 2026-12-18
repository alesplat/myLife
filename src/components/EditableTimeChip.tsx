import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Clock } from 'lucide-react';

interface EditableTimeChipProps {
  startTime: string;
  endTime?: string;
  onChangeTime?: (nextStart: string, nextEnd: string) => void;
  title?: string;
  readOnly?: boolean;
}

function normalizeTimeForInput(raw: string | undefined): string {
  if (!raw) return '';
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '';
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function parseMinutes(hhmm: string): number | null {
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function isStartAfterEnd(start: string, end: string): boolean {
  const s = parseMinutes(start);
  const e = parseMinutes(end);
  if (s === null || e === null) return false;
  return s > e;
}

export const EditableTimeChip: React.FC<EditableTimeChipProps> = ({
  startTime,
  endTime = '',
  onChangeTime,
  title = 'Clicca per modificare l’orario solo in myLife',
  readOnly = false,
}) => {
  const [editing, setEditing] = useState(false);
  const [draftStart, setDraftStart] = useState(() => normalizeTimeForInput(startTime));
  const [draftEnd, setDraftEnd] = useState(() => normalizeTimeForInput(endTime));
  const [timeError, setTimeError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const endInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!editing) {
      setDraftStart(normalizeTimeForInput(startTime));
      setDraftEnd(normalizeTimeForInput(endTime));
      setTimeError(null);
    }
  }, [startTime, endTime, editing]);

  const commit = () => {
    const normalizedInitialStart = normalizeTimeForInput(startTime) || startTime;
    const normalizedInitialEnd = normalizeTimeForInput(endTime) || endTime.trim();
    const nextStart = draftStart.trim() || normalizedInitialStart;
    const nextEnd = draftEnd.trim();
    if (nextEnd && isStartAfterEnd(nextStart, nextEnd)) {
      setTimeError(
        "L'orario di inizio non può essere successivo a quello di fine: modifica anche l'orario di fine."
      );
      window.requestAnimationFrame(() => {
        endInputRef.current?.focus();
      });
      return;
    }
    setTimeError(null);
    if (nextStart !== normalizedInitialStart || nextEnd !== normalizedInitialEnd) {
      onChangeTime?.(nextStart, nextEnd);
    }
    setEditing(false);
  };

  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    if (!editing) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        commitRef.current();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setTimeError(null);
        setEditing(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        commitRef.current();
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [editing]);

  if (readOnly) {
    return (
      <span className="meta-chip accent">
        <Clock size={10} />
        <span>
          {startTime}
          {endTime ? ` – ${endTime}` : ''}
        </span>
      </span>
    );
  }

  if (editing) {
    const invalidOrder = Boolean(draftEnd && isStartAfterEnd(draftStart, draftEnd));
    return (
      <div
        ref={wrapRef}
        className="editable-time-editor-wrap"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={`editable-time-editor ${invalidOrder || timeError ? 'has-error' : ''}`}>
          <Clock size={10} style={{ opacity: 0.75, flexShrink: 0 }} />
          <input
            type="time"
            className="editable-time-input"
            value={draftStart}
            autoFocus
            aria-label="Orario inizio"
            onChange={(e) => {
              const next = e.target.value;
              setDraftStart(next);
              if (draftEnd && isStartAfterEnd(next, draftEnd)) {
                setTimeError(
                  "L'orario di inizio è successivo a quello di fine: modifica anche l'orario di fine."
                );
              } else {
                setTimeError(null);
              }
            }}
            onBlur={() => {
              if (draftEnd && isStartAfterEnd(draftStart, draftEnd)) {
                setTimeError(
                  "L'orario di inizio è successivo a quello di fine: modifica anche l'orario di fine."
                );
                window.requestAnimationFrame(() => {
                  endInputRef.current?.focus();
                });
              }
            }}
          />
          <span className="editable-time-sep">–</span>
          <input
            ref={endInputRef}
            type="time"
            className={`editable-time-input ${invalidOrder ? 'input-invalid' : ''}`}
            value={draftEnd}
            aria-label="Orario fine"
            onChange={(e) => {
              const next = e.target.value;
              setDraftEnd(next);
              if (next && isStartAfterEnd(draftStart, next)) {
                setTimeError(
                  "L'orario di fine deve essere uguale o successivo all'orario di inizio."
                );
              } else {
                setTimeError(null);
              }
            }}
          />
          <button
            type="button"
            className="editable-time-ok"
            title="Conferma orario"
            onClick={commit}
          >
            <Check size={11} />
          </button>
        </div>
        {timeError && (
          <div className="editable-time-error" role="alert">
            <AlertCircle size={12} style={{ flexShrink: 0 }} />
            <span>{timeError}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      className="meta-chip accent editable-time-chip"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        setDraftStart(normalizeTimeForInput(startTime));
        setDraftEnd(normalizeTimeForInput(endTime));
        setTimeError(null);
        setEditing(true);
      }}
    >
      <Clock size={10} />
      <span>
        {startTime}
        {endTime ? ` – ${endTime}` : ''}
      </span>
    </button>
  );
};
