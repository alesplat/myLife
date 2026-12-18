import type React from 'react';
import type {
  CalendarEvent,
  GoogleCalendarInfo,
  Note,
  SelectedGoogleCalendar,
  WorkspaceEnvironment,
} from '../types';

export const OFFICIAL_TEAMS_COLOR = '#6264A7';

export interface ResolvedCalendarBadge {
  label: string;
  color?: string;
  dotColor?: string;
  style?: React.CSSProperties;
  isOfficialTeams: boolean;
}

export function findGoogleCalendarForEvent(
  ev: CalendarEvent,
  availableGoogleCalendars: GoogleCalendarInfo[] = []
): GoogleCalendarInfo | undefined {
  if (ev.id.startsWith('teams_') || ev.calendarId === 'ms_teams') {
    return undefined;
  }
  if (ev.calendarId) {
    const exact = availableGoogleCalendars.find(
      (c) => c.id === ev.calendarId || (ev.calendarId === 'primary' && c.primary)
    );
    if (exact) return exact;
  }
  if (ev.id.startsWith('gcal_')) {
    const matchedSecondary = availableGoogleCalendars.find(
      (c) => !c.primary && c.id !== 'primary' && ev.id.startsWith(`gcal_${c.id.slice(0, 10)}_`)
    );
    if (matchedSecondary) return matchedSecondary;
    const primary = availableGoogleCalendars.find((c) => c.id === 'primary' || c.primary);
    if (primary) return primary;
  }
  return undefined;
}

function isPrimaryCalendarMatch(
  calId: string,
  primaryInfo?: GoogleCalendarInfo
): boolean {
  if (calId === 'primary') return true;
  if (!primaryInfo) return false;
  return Boolean(primaryInfo.primary && (calId === primaryInfo.id || (primaryInfo.summary && calId === primaryInfo.summary)));
}

export function eventIdBelongsToCalendar(
  eventId: string,
  calId: string,
  availableGoogleCalendars: GoogleCalendarInfo[] = [],
  notes: Note[] = []
): boolean {
  const primaryInfo = availableGoogleCalendars.find((c) => c.primary || c.id === 'primary');
  const calIsPrimary = isPrimaryCalendarMatch(calId, primaryInfo);
  for (const n of notes) {
    if (n.linkedEvent?.id === eventId && n.linkedEvent.calendarId) {
      if (n.linkedEvent.calendarId === calId) return true;
      if (calIsPrimary && isPrimaryCalendarMatch(n.linkedEvent.calendarId, primaryInfo)) return true;
      return false;
    }
  }
  if (calId === 'ms_teams') {
    return eventId.startsWith('teams_');
  }
  if (!calIsPrimary) {
    return eventId.startsWith(`gcal_${calId.slice(0, 10)}_`);
  }
  if (!eventId.startsWith('gcal_')) return false;
  const matchesOther = availableGoogleCalendars.some(
    (c) => !c.primary && c.id !== 'primary' && eventId.startsWith(`gcal_${c.id.slice(0, 10)}_`)
  );
  return !matchesOther;
}

export function isCalendarEventEnabledInEnvironment(
  ev: CalendarEvent,
  env: WorkspaceEnvironment | undefined,
  defaultEnvironmentId: string,
  globalGoogleCalendars: SelectedGoogleCalendar[],
  availableGoogleCalendars: GoogleCalendarInfo[] = []
): boolean {
  if (!env) return true;
  const isOfficialTeams = ev.id.startsWith('teams_') || ev.calendarId === 'ms_teams';
  if (isOfficialTeams) {
    return env.includeTeams !== false;
  }

  const envCals =
    env.googleCalendars !== undefined
      ? env.googleCalendars
      : env.id === defaultEnvironmentId
        ? globalGoogleCalendars
        : [];
  if (envCals.length === 0) return false;

  const primaryInfo = availableGoogleCalendars.find((c) => c.primary || c.id === 'primary');

  return envCals.some((cal) => {
    if (ev.calendarId) {
      if (ev.calendarId === cal.id) return true;
      if (
        isPrimaryCalendarMatch(cal.id, primaryInfo) &&
        isPrimaryCalendarMatch(ev.calendarId, primaryInfo)
      ) {
        return true;
      }
      return false;
    }
    return eventIdBelongsToCalendar(ev.id, cal.id, availableGoogleCalendars);
  });
}

const SAFE_CSS_COLOR_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\(\s*[\d.%\s,/+-]+\))$/i;

export function buildCalendarBadgeStyle(color?: string): React.CSSProperties | undefined {
  const trimmed = color?.trim();
  if (!trimmed || !SAFE_CSS_COLOR_RE.test(trimmed)) return undefined;
  return {
    background: `color-mix(in srgb, ${trimmed} 18%, var(--surface-sheet))`,
    color: `color-mix(in srgb, ${trimmed} 72%, var(--text-primary))`,
    border: `1px solid color-mix(in srgb, ${trimmed} 34%, transparent)`,
  };
}

export function resolveCalendarBadge(
  ev: CalendarEvent,
  availableGoogleCalendars: GoogleCalendarInfo[] = []
): ResolvedCalendarBadge {
  const isOfficialTeams = ev.id.startsWith('teams_') || ev.calendarId === 'ms_teams';
  if (isOfficialTeams) {
    const color = ev.calendarColor || OFFICIAL_TEAMS_COLOR;
    return {
      label: ev.calendarName || 'Microsoft Teams',
      color,
      dotColor: color,
      style: buildCalendarBadgeStyle(color),
      isOfficialTeams: true,
    };
  }

  const gcal = findGoogleCalendarForEvent(ev, availableGoogleCalendars);
  const label =
    gcal?.summary ||
    ev.calendarName ||
    (ev.provider === 'teams' ? 'Teams' : 'Google Calendar');
  const color = gcal?.backgroundColor || ev.calendarColor;

  return {
    label,
    color,
    dotColor: color,
    style: buildCalendarBadgeStyle(color),
    isOfficialTeams: false,
  };
}
