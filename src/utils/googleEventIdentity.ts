import type { CalendarEvent, Note, UiSettings } from '../types';

const PREFIX = 'gcal_v2:';

/** Full calendar identity; separators cannot be injected into either encoded component. */
export function googleEventId(calendarId: string, providerId: string): string {
  return calendarId === 'primary'
    ? `gcal_${providerId}`
    : `${PREFIX}${encodeURIComponent(calendarId)}:${encodeURIComponent(providerId)}`;
}

export function parseGoogleEventId(id: string): { calendarId: string; eventId: string } | null {
  if (!id.startsWith(PREFIX)) return null;
  const parts = id.slice(PREFIX.length).split(':');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  try { return { calendarId: decodeURIComponent(parts[0]), eventId: decodeURIComponent(parts[1]) }; }
  catch { return null; }
}

export function legacyCalendarMatches(id: string, calendarIds: string[]): string[] {
  return [...new Set(calendarIds)].filter((calendarId) =>
    calendarId !== 'primary' && id.startsWith(`gcal_${calendarId.slice(0, 10)}_`) &&
    id.length > `gcal_${calendarId.slice(0, 10)}_`.length);
}

export function googleProviderEventId(id: string, calendarId: string): string | null {
  const full = parseGoogleEventId(id);
  if (full) return full.calendarId === calendarId ? full.eventId : null;
  if (id.startsWith(PREFIX)) return null;
  const prefix = calendarId === 'primary' ? 'gcal_' : `gcal_${calendarId.slice(0, 10)}_`;
  return id.startsWith(prefix) && id.length > prefix.length ? id.slice(prefix.length) : null;
}

export function canonicalizeGoogleEvent(event: CalendarEvent, knownCalendarIds: string[] = []): CalendarEvent {
  if (!event.id.startsWith('gcal_') || event.id.startsWith(PREFIX)) return event;
  const matches = legacyCalendarMatches(event.id, knownCalendarIds);
  const calendarId = event.calendarId || (matches.length === 1 ? matches[0] : undefined);
  if (!calendarId || calendarId === 'primary') return event;
  const providerId = googleProviderEventId(event.id, calendarId);
  return providerId ? { ...event, id: googleEventId(calendarId, providerId), calendarId } : event;
}

// Update persisted settings only when the old prefix can be attributed uniquely.
// Legacy notes normally include a full calendarId, so even colliding notes migrate
// individually without guessing. Ambiguous old settings remain untouched.
export function migrateGoogleEventIdentities(
  notes: Note[], ui: UiSettings, availableCalendarIds: string[]
): { notes: Note[]; settings: UiSettings; changedNotes: Note[]; settingsChanged: boolean } {
  const known = [...new Set([
    ...availableCalendarIds,
    ...ui.googleCalendars.map((c) => c.id),
    ...ui.environments.flatMap((env) => (env.googleCalendars || []).map((c) => c.id)),
    ...notes.flatMap((note) => note.linkedEvent?.calendarId ? [note.linkedEvent.calendarId] : []),
  ])];
  const changedNotes: Note[] = [];
  const updatedNotes = notes.map((note) => {
    if (!note.linkedEvent) return note;
    // Without an authoritative calendar list, do not guess missing ownership.
    const linkedEvent = canonicalizeGoogleEvent(note.linkedEvent, availableCalendarIds.length ? known : []);
    if (linkedEvent === note.linkedEvent) return note;
    const updated = { ...note, linkedEvent };
    changedNotes.push(updated);
    return updated;
  });
  const primaryIds = new Set(notes.flatMap((note) => note.linkedEvent?.calendarId === 'primary' ? [note.linkedEvent.id] : []));
  const mapId = (id: string) => {
    if (!availableCalendarIds.length || !id.startsWith('gcal_') || parseGoogleEventId(id) || primaryIds.has(id)) return id;
    const matches = legacyCalendarMatches(id, known);
    if (matches.length !== 1) return id;
    const providerId = googleProviderEventId(id, matches[0]);
    return providerId ? googleEventId(matches[0], providerId) : id;
  };
  const mapList = (ids?: string[]) => ids && [...new Set(ids.map(mapId))];
  const mapRecord = <T>(record?: Record<string, T>): Record<string, T> | undefined => {
    if (!record) return undefined;
    const result = { ...record };
    for (const [id, value] of Object.entries(record)) {
      const canonical = mapId(id);
      if (canonical !== id) {
        if (!Object.prototype.hasOwnProperty.call(result, canonical)) result[canonical] = value;
        delete result[id];
      }
    }
    return result;
  };
  const settings = {
    ...ui,
    hiddenEventIds: mapList(ui.hiddenEventIds)!,
    eventTitleOverrides: mapRecord(ui.eventTitleOverrides)!,
    eventTimeOverrides: mapRecord(ui.eventTimeOverrides)!,
    environments: ui.environments.map((env) => ({
      ...env,
      ...(env.hiddenEventIds ? { hiddenEventIds: mapList(env.hiddenEventIds) } : {}),
      ...(env.eventTitleOverrides ? { eventTitleOverrides: mapRecord(env.eventTitleOverrides) } : {}),
      ...(env.eventTimeOverrides ? { eventTimeOverrides: mapRecord(env.eventTimeOverrides) } : {}),
    })),
  };
  return { notes: updatedNotes, settings, changedNotes, settingsChanged: JSON.stringify(settings) !== JSON.stringify(ui) };
}
