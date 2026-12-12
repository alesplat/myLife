import { addDays, addMonths, eachDayOfInterval, endOfMonth, format, parseISO, startOfMonth, startOfWeek } from 'date-fns';

export function calendarMonthDays(date: Date): Date[] {
  const start = startOfWeek(startOfMonth(date), { weekStartsOn: 1 });
  return eachDayOfInterval({ start, end: addDays(start, 41) });
}

export function giornataCalendarRange(dateIso: string) {
  const date = parseISO(dateIso);
  return {
    start: format(startOfMonth(addMonths(date, -1)), 'yyyy-MM-dd'),
    end: format(endOfMonth(addMonths(date, 1)), 'yyyy-MM-dd'),
  };
}
