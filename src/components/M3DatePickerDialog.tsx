import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { format, isSameMonth, isValid, parseISO, startOfMonth } from 'date-fns';
import { it } from 'date-fns/locale';
import { CalendarClock, CalendarDays, Trash2, X } from 'lucide-react';
import { calendarMonthDays } from '../utils/calendarMonthDays';
import { CalendarMonthNavigation } from './CalendarMonthNavigation';

const WEEKDAYS_IT = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];

interface M3DatePickerDialogProps {
  open: boolean;
  title: string;
  kind?: 'start' | 'due';
  value: string | null;
  allowClear?: boolean;
  onSelect: (dateIso: string | null) => void;
  onClose: () => void;
}

function parseSafe(iso: string | null): Date | null {
  if (!iso) return null;
  const d = parseISO(iso);
  return isValid(d) ? d : null;
}

export const M3DatePickerDialog: React.FC<M3DatePickerDialogProps> = ({
  open,
  title,
  kind = 'start',
  value,
  allowClear = false,
  onSelect,
  onClose,
}) => {
  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const [viewMonth, setViewMonth] = useState<Date>(() =>
    startOfMonth(parseSafe(value) || new Date())
  );

  useEffect(() => {
    if (!open) return;
    setViewMonth(startOfMonth(parseSafe(value) || new Date()));
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  const days = useMemo(() => calendarMonthDays(viewMonth), [viewMonth]);

  if (!open || typeof document === 'undefined') return null;

  const selectedDate = parseSafe(value);
  const headline = selectedDate
    ? format(selectedDate, 'EEE d MMM yyyy', { locale: it })
    : 'Nessuna data';

  return createPortal(
    <div
      className="m3-datepicker-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="m3-datepicker-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="m3-datepicker-header">
          <div className="m3-datepicker-header-top">
            <span className="m3-datepicker-kicker">
              {kind === 'due' ? <CalendarClock size={14} /> : <CalendarDays size={14} />}
              <span>{title}</span>
            </span>
            <button
              type="button"
              className="icon-btn-sm m3-datepicker-close"
              aria-label="Chiudi calendario"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
          <div className={`m3-datepicker-headline ${!selectedDate ? 'empty' : ''}`}>
            {headline}
          </div>
        </div>

        <div className="m3-datepicker-body">
          <CalendarMonthNavigation date={viewMonth} onChange={setViewMonth} />

          <div className="m3-datepicker-weekdays" aria-hidden="true">
            {WEEKDAYS_IT.map((w, idx) => (
              <span key={idx}>{w}</span>
            ))}
          </div>

          <div className="m3-datepicker-grid">
            {days.map((day) => {
              const iso = format(day, 'yyyy-MM-dd');
              const inMonth = isSameMonth(day, viewMonth);
              const isSelected = value === iso;
              const isTodayCell = iso === todayIso;
              return (
                <button
                  key={iso}
                  type="button"
                  className={`m3-datepicker-day ${!inMonth ? 'outside' : ''} ${
                    isTodayCell ? 'today' : ''
                  } ${isSelected ? 'selected' : ''}`}
                  aria-label={format(day, 'd MMMM yyyy', { locale: it })}
                  aria-pressed={isSelected}
                  onClick={() => {
                    onSelect(iso);
                    onClose();
                  }}
                >
                  {day.getDate()}
                </button>
              );
            })}
          </div>
        </div>

        <div className="m3-datepicker-footer">
          <button
            type="button"
            className="m3-datepicker-text-btn"
            onClick={() => {
              onSelect(todayIso);
              onClose();
            }}
          >
            Oggi
          </button>
          <div className="m3-datepicker-footer-right">
            {allowClear && value && (
              <button
                type="button"
                className="m3-datepicker-text-btn danger"
                onClick={() => {
                  onSelect(null);
                  onClose();
                }}
              >
                <Trash2 size={13} />
                <span>Rimuovi</span>
              </button>
            )}
            <button type="button" className="m3-datepicker-text-btn" onClick={onClose}>
              Annulla
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
