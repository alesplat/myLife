import { addMonths, format } from 'date-fns';
import { it } from 'date-fns/locale';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const months = Array.from({ length: 12 }, (_, index) =>
  format(new Date(2024, index, 1), 'MMMM', { locale: it })
);

interface CalendarMonthNavigationProps {
  date: Date;
  onChange: (date: Date) => void;
}

export function CalendarMonthNavigation({ date, onChange }: CalendarMonthNavigationProps) {
  const month = date.getMonth();
  const year = date.getFullYear();
  const currentYear = new Date().getFullYear();
  const firstYear = Math.min(currentYear - 100, year);
  const lastYear = Math.max(currentYear + 100, year);
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index);
  const select = (nextYear: number, nextMonth: number) => {
    const next = new Date(date);
    next.setFullYear(nextYear, nextMonth, 1);
    onChange(next);
  };

  return (
    <div className="calendar-month-navigation">
      <button type="button" className="icon-btn-sm" title="Mese precedente" aria-label="Mese precedente"
        onMouseDown={(event) => event.preventDefault()} onClick={() => onChange(addMonths(date, -1))}>
        <ChevronLeft size={15} />
      </button>
      <div className="calendar-month-selectors">
        <select className="cal-month-title" aria-label="Mese" value={month}
          onChange={(event) => select(year, Number(event.target.value))}>
          {months.map((label, index) => <option key={label} value={index}>{label}</option>)}
        </select>
        <select className="cal-month-title" aria-label="Anno" value={year}
          onChange={(event) => select(Number(event.target.value), month)}>
          {years.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <button type="button" className="icon-btn-sm" title="Mese successivo" aria-label="Mese successivo"
        onMouseDown={(event) => event.preventDefault()} onClick={() => onChange(addMonths(date, 1))}>
        <ChevronRight size={15} />
      </button>
    </div>
  );
}
