import { addMonths, format, isValid, startOfMonth } from 'date-fns';
import { it } from 'date-fns/locale';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { M3Select } from './M3Select';

const months = Array.from({ length: 12 }, (_, value) => ({
  value,
  label: format(new Date(2024, value, 1), 'LLLL', { locale: it }),
}));

interface CalendarMonthNavigationProps {
  date: Date;
  onChange: (date: Date) => void;
}

export function CalendarMonthNavigation({ date, onChange }: CalendarMonthNavigationProps) {
  const safeDate = isValid(date) ? date : new Date();
  const month = safeDate.getMonth();
  const year = safeDate.getFullYear();
  const currentYear = new Date().getFullYear();
  const firstYear = Math.min(currentYear - 100, year);
  const lastYear = Math.max(currentYear + 100, year);
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => {
    const value = firstYear + index;
    return { value, label: String(value) };
  });
  const select = (nextYear: number, nextMonth: number) => {
    onChange(new Date(nextYear, nextMonth, 1));
  };

  return (
    <div className="calendar-month-navigation">
      <button type="button" className="icon-btn-sm" title="Mese precedente" aria-label="Mese precedente"
        onMouseDown={(event) => event.preventDefault()} onClick={() => onChange(startOfMonth(addMonths(safeDate, -1)))}>
        <ChevronLeft size={15} />
      </button>
      <div className="calendar-month-selectors">
        <M3Select label="Mese" value={month} options={months} onChange={(value) => select(year, value)} />
        <M3Select label="Anno" value={year} options={years} onChange={(value) => select(value, month)} />
      </div>
      <button type="button" className="icon-btn-sm" title="Mese successivo" aria-label="Mese successivo"
        onMouseDown={(event) => event.preventDefault()} onClick={() => onChange(startOfMonth(addMonths(safeDate, 1)))}>
        <ChevronRight size={15} />
      </button>
    </div>
  );
}
