import { addDays, eachDayOfInterval, startOfMonth, startOfWeek } from 'date-fns';

export function calendarMonthDays(date: Date): Date[] {
  const start = startOfWeek(startOfMonth(date), { weekStartsOn: 1 });
  return eachDayOfInterval({ start, end: addDays(start, 41) });
}
