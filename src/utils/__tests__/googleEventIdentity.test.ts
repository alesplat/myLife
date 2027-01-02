import { describe, expect, it } from 'vitest';
import { canonicalizeGoogleEvent, googleEventId, googleProviderEventId, migrateGoogleEventIdentities, parseGoogleEventId } from '../googleEventIdentity';
import { eventIdBelongsToCalendar } from '../calendarBadge';
import type { CalendarEvent, Note, UiSettings } from '../../types';

const a = 'abcdefghij-first@group.calendar.google.com';
const b = 'abcdefghij-second@group.calendar.google.com';
const oldId = 'gcal_abcdefghij_event_1';
const makeEvent = (calendarId: string): CalendarEvent => ({
  id: oldId, calendarId, provider: 'google', title: 'Riunione', dateIso: '2026-01-01',
  startTime: '10:00', endTime: '11:00', attendees: [], optionalAttendees: [],
});
const note = (id: string, calendarId: string): Note => ({
  id, title: id, dateIso: '2026-01-01', sectionId: 'giornata', contentHtml: '<p>test</p>',
  createdAt: '2026-01-01', updatedAt: '2026-01-01', linkedEvent: makeEvent(calendarId),
});
const settings = (ids: string[]) => ({
  googleCalendars: ids.map((id) => ({ id, provider: 'google' })),
  environments: [{ id: 'env_lavoro', name: 'Lavoro', hiddenEventIds: [oldId] }],
  hiddenEventIds: [oldId], eventTitleOverrides: { [oldId]: 'Titolo' }, eventTimeOverrides: {},
} as unknown as UiSettings);

describe('Google calendar identity', () => {
  it('distinguishes calendars with the same ten-character prefix', () => {
    const idA = googleEventId(a, 'event_1');
    const idB = googleEventId(b, 'event_1');
    expect(idA).not.toBe(idB);
    expect(parseGoogleEventId(idA)).toEqual({ calendarId: a, eventId: 'event_1' });
    expect(googleProviderEventId(idA, b)).toBeNull();
    expect(eventIdBelongsToCalendar(idA, a)).toBe(true);
    expect(eventIdBelongsToCalendar(idA, b)).toBe(false);
  });

  it('migrates existing notes separately and does not guess ambiguous legacy overrides', () => {
    const result = migrateGoogleEventIdentities([note('1', a), note('2', b)], settings([a,b]), [a,b]);
    expect(result.notes.map((item) => item.linkedEvent?.id)).toEqual([googleEventId(a,'event_1'), googleEventId(b,'event_1')]);
    expect(result.settings.hiddenEventIds).toEqual([oldId]);
    expect(result.settings.eventTitleOverrides[oldId]).toBe('Titolo');
  });

  it('migrates unambiguous preferences and keeps primary event IDs intact', () => {
    const result = migrateGoogleEventIdentities([note('1', a)], settings([a]), [a]);
    const id = googleEventId(a,'event_1');
    expect(result.settings.hiddenEventIds).toEqual([id]);
    expect(result.settings.environments[0].hiddenEventIds).toEqual([id]);
    expect(result.settings.eventTitleOverrides[id]).toBe('Titolo');
    const primary = { ...makeEvent('primary'), id: 'gcal_primary_event' };
    expect(canonicalizeGoogleEvent(primary, [a])).toEqual(primary);
    expect(googleProviderEventId(primary.id,'primary')).toBe('primary_event');
  });
});
