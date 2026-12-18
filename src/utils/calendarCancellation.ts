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
  const incomingMs = Date.parse(incoming.updatedAt);
  const currentMs = Date.parse(current.updatedAt);
  const bothFinite = Number.isFinite(incomingMs) && Number.isFinite(currentMs);

  if (currentMarked !== incomingMarked) {
    if (bothFinite) {
      if (currentMarked && incomingMs > currentMs) return 0;
      if (incomingMarked && currentMs > incomingMs) return 0;
    }
    return Number(incomingMarked) - Number(currentMarked);
  }
  if (!currentMarked) return 0;
  if (bothFinite) {
    if (incomingMs !== currentMs) return incomingMs - currentMs;
  } else if (Number.isFinite(incomingMs) !== Number.isFinite(currentMs)) {
    return Number(Number.isFinite(incomingMs)) - Number(Number.isFinite(currentMs));
  } else if (incoming.updatedAt !== current.updatedAt) {
    return incoming.updatedAt > current.updatedAt ? 1 : -1;
  }
  return Number(Boolean(incoming.deleted)) - Number(Boolean(current.deleted));
}
