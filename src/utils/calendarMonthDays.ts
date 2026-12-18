import { addDays, addMonths, eachDayOfInterval, endOfMonth, format, isValid, parseISO, startOfMonth, startOfWeek } from 'date-fns';

export function calendarMonthDays(date: Date): Date[] {
  const safeDate = isValid(date) ? date : new Date();
  const start = startOfWeek(startOfMonth(safeDate), { weekStartsOn: 1 });
  return eachDayOfInterval({ start, end: addDays(start, 41) });
}

export function giornataCalendarRange(dateIso: string) {
  const parsed = dateIso ? parseISO(dateIso) : new Date();
  const date = isValid(parsed) ? parsed : new Date();
  return {
    start: format(startOfMonth(addMonths(date, -1)), 'yyyy-MM-dd'),
    end: format(endOfMonth(addMonths(date, 1)), 'yyyy-MM-dd'),
  };
}
