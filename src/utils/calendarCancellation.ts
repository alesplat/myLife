import type { Note } from '../types';

export type CalendarEventLookup = {
  id: string;
  provider: 'google' | 'teams';
  eventId: string;
  calendarId?: string;
};

/** A confirmed cancellation (or its explicit restore) takes precedence over an older unmarked copy. */
export function compareCalendarCancellation(current: Note, incoming: Note): number {
  const currentMarked = Boolean(current.calendarCancelledAt);
  const incomingMarked = Boolean(incoming.calendarCancelledAt);
  if (currentMarked !== incomingMarked) return Number(incomingMarked) - Number(currentMarked);
  if (!currentMarked) return 0;
  return Date.parse(incoming.updatedAt) - Date.parse(current.updatedAt) ||
    Number(Boolean(incoming.deleted)) - Number(Boolean(current.deleted));
}
