import { parseGoogleEventId } from '../utils/googleEventIdentity';
import type { NoteLayoutMode } from '../utils/noteOutline';
import { M3Select } from './M3Select';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  isValid,
  parseISO,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
} from 'date-fns';
import { it } from 'date-fns/locale';
import {
  X,
  Search,
  Cloud,
  RefreshCw,
  LogOut,
  Video,
  Calendar,
  Sun,
  Moon,
  SlidersHorizontal,
  Type,
  AlignJustify,
  RotateCcw,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Monitor,
  Smartphone,
  Layers,
  Users,
  Pin,
  FileText,
  Download,
  ExternalLink,
  Info,
  Sparkles,
  Palette,
  ListTodo,
  Landmark,
} from 'lucide-react';
import { SECTION_COLOR_LIST, SECTION_PALETTES } from '../theme';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE,
  FONT_FAMILY_OPTIONS,
  FONT_SIZES,
  LINE_HEIGHT_OPTIONS,
  resolveFontFamilyCss,
} from '../extensions/editorExtensions';
import { DEFAULT_LINE_HEIGHT } from '../extensions/LineHeight';
import {
  OFFICIAL_TEAMS_COLOR,
  isCalendarEventEnabledInEnvironment,
  resolveCalendarBadge,
} from '../utils/calendarBadge';
import { backend, isTauriRuntime } from '../services/backend';
import { AiSettingsPanel } from './AiSettingsPanel';
import {
  APP_ALL_RELEASES_URL,
  APP_VERSION,
  APP_VERSION_LABEL,
  fetchLatestDesktopRelease,
  getAppRuntimeChannel,
  type DesktopReleaseInfo,
} from '../version';
import type {
  GiornataDateVisibility,
  AuthStatus,
  CalendarEvent,
  GoogleCalendarInfo,
  Note,
  OAuthConfig,
  Section,
  SectionColorKey,
  SelectedGoogleCalendar,
  StaticSurfaceColor,
  SurfaceTintMode,
  ThemeMode,
  UiDensity,
  UiFontScale,
  WorkspaceEnvironment,
} from '../types';

/* ==================== COMMAND PALETTE & ADVANCED SEARCH (Ctrl+K) ==================== */
const SEARCH_WEEKDAYS_IT = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];

function safeParseIso(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const parsed = parseISO(iso);
  return isValid(parsed) ? parsed : null;
}

function safeFormatIso(iso: string | null | undefined, pattern: string): string {
  const parsed = safeParseIso(iso);
  if (!parsed) return iso || '';
  return format(parsed, pattern, { locale: it });
}

type OpenSearchFilterMenu =
  | 'env'
  | 'section'
  | 'note'
  | 'calendar'
  | 'dateFrom'
  | 'dateTo'
  | null;

interface CommandPaletteModalProps {
  notes: Note[];
  sections: Section[];
  environments: WorkspaceEnvironment[];
  activeEnvironmentId: string;
  defaultEnvironmentId: string;
  events: CalendarEvent[];
  availableGoogleCalendars?: GoogleCalendarInfo[];
  globalGoogleCalendars?: SelectedGoogleCalendar[];
  microsoftConnected?: boolean;
  eventTitleOverrides?: Record<string, string>;
  onClose: () => void;
  onJumpToNote: (note: Note, query?: string, targetEnvironmentId?: string) => void;
  onJumpToEvent?: (event: CalendarEvent, targetEnvironmentId?: string) => void;
}

interface SearchResultItem {
  key: string;
  kind: 'note' | 'event';
  note?: Note;
  event?: CalendarEvent;
  title: string;
  dateIso: string;
  sectionId: string;
  sectionName: string;
  sectionColor: SectionColorKey;
  envId: string;
  envName: string;
  provider?: 'google' | 'teams';
  calendarLabel?: string;
  calendarColor?: string;
  calendarStyle?: React.CSSProperties;
  people: string[];
  matchedPeople: string[];
  snippet?: string;
  pinned?: boolean;
  isCalendarEvent?: boolean;
  hasNotes?: boolean;
}

const DATA_URI_ATTR_RE = /\b(?:src|href)\s*=\s*(?:"data:[^"]*"|'data:[^']*')/gi;

function extractSearchPlainText(html: string | undefined | null): string {
  if (!html) return '';
  const withoutDataUris = html.includes('data:') ? html.replace(DATA_URI_ATTR_RE, '') : html;
  return withoutDataUris
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasRealNoteContent(html: string | undefined | null, precomputedPlainText?: string): boolean {
  if (!html) return false;
  if (/<img\b/i.test(html) || /<table\b/i.test(html) || /data-note-textbox/i.test(html)) {
    return true;
  }
  const plain =
    precomputedPlainText !== undefined
      ? precomputedPlainText.replace(/\u200B/g, '').trim()
      : extractSearchPlainText(html).replace(/\u200B/g, '').trim();
  return plain.length > 0;
}

function extractEmbeddedDateIsos(html: string): string[] {
  if (!html || !html.includes('data-date')) return [];
  const matches = html.matchAll(/data-date(?:-iso)?="(\d{4}-\d{2}-\d{2})"/g);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    if (m[1] && !seen.has(m[1])) {
      seen.add(m[1]);
      out.push(m[1]);
    }
  }
  return out;
}

function getEventAllPeople(ev?: CalendarEvent | null): string[] {
  if (!ev) return [];
  const list: string[] = [];
  const seen = new Set<string>();
  const add = (p?: string | null) => {
    const clean = (p || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      list.push(clean);
    }
  };
  add(ev.organizer);
  (ev.attendees || []).forEach(add);
  (ev.optionalAttendees || []).forEach(add);
  return list;
}

function matchesCalendarFilter(ev: CalendarEvent | null | undefined, filter: string): boolean {
  if (filter === '__all__') return true;
  if (!ev) return false;
  if (filter.startsWith('cal:')) {
    const targetCalId = filter.slice(4);
    if (ev.calendarId) return ev.calendarId === targetCalId;
    const full = parseGoogleEventId(ev.id);
    if (full) return full.calendarId === targetCalId;
    if (targetCalId === 'ms_teams') return ev.id.startsWith('teams_');
    if (targetCalId === 'primary') {
      return ev.id.startsWith('gcal_') && !ev.id.slice(5).includes('_');
    }
    const prefix = `gcal_${targetCalId.slice(0, 10)}_`;
    return ev.id.startsWith(prefix);
  }
  return true;
}

function buildTextSnippet(
  plainText: string,
  plainTextLower: string,
  queryLower: string
): string | undefined {
  if (!queryLower || !plainText) return undefined;
  const idx = plainTextLower.indexOf(queryLower);
  if (idx === -1) return undefined;
  const start = Math.max(0, idx - 42);
  const end = Math.min(plainText.length, idx + queryLower.length + 72);
  const slice = plainText.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${slice}${end < plainText.length ? '…' : ''}`;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  notes,
  sections,
  environments,
  activeEnvironmentId,
  defaultEnvironmentId,
  events,
  availableGoogleCalendars = [],
  globalGoogleCalendars = [{ id: 'primary', provider: 'google' }],
  microsoftConnected = false,
  eventTitleOverrides = {},
  onClose,
  onJumpToNote,
  onJumpToEvent,
}) => {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [showFilters, setShowFilters] = useState(false);
  const [openMenu, setOpenMenu] = useState<OpenSearchFilterMenu>(null);
  const filtersPanelRef = useRef<HTMLDivElement | null>(null);

  // Filters (default environment = currently active environment)
  const [envFilter, setEnvFilter] = useState<string>(activeEnvironmentId);
  const [sectionFilter, setSectionFilter] = useState<string>('__all__');
  const [noteFilter, setNoteFilter] = useState<string>('__all__');
  const [selectedCalendars, setSelectedCalendars] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [calMonthDate, setCalMonthDate] = useState<Date>(() => new Date());

  // Multi-select meeting people
  const [selectedPeople, setSelectedPeople] = useState<string[]>([]);
  const [personInput, setPersonInput] = useState<string>('');
  const [peopleMatchMode, setPeopleMatchMode] = useState<'all' | 'any'>('all');

  const todayIso = useMemo(() => format(new Date(), 'yyyy-MM-dd'), []);
  const datePresetRanges = useMemo(() => {
    const now = new Date();
    const to = format(now, 'yyyy-MM-dd');
    return {
      today: { from: to, to },
      '7d': { from: format(subDays(now, 6), 'yyyy-MM-dd'), to },
      month: { from: format(startOfMonth(now), 'yyyy-MM-dd'), to },
      '30d': { from: format(subDays(now, 29), 'yyyy-MM-dd'), to },
    };
  }, []);

  // Close open M3 dropdown / mini calendar on outside click or Escape, or modal on Escape
  useEffect(() => {
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (!openMenu) return;
      if (filtersPanelRef.current && !filtersPanelRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (openMenu) {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
      } else {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    if (openMenu) {
      document.addEventListener('mousedown', onOutside);
      document.addEventListener('touchstart', onOutside);
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [openMenu, onClose]);

  const envMap = useMemo(() => {
    const m = new Map<string, WorkspaceEnvironment>();
    environments.forEach((e) => m.set(e.id, e));
    return m;
  }, [environments]);

  const sectionMap = useMemo(() => {
    const m = new Map<string, Section>();
    sections.forEach((s) => m.set(s.id, s));
    return m;
  }, [sections]);

  const liveEventById = useMemo(() => {
    const m = new Map<string, CalendarEvent>();
    events.forEach((ev) => m.set(ev.id, ev));
    return m;
  }, [events]);

  const googleCalNameById = useMemo(() => {
    const m = new Map<string, string>();
    availableGoogleCalendars.forEach((c) => {
      m.set(c.id, c.summary || (c.primary ? 'Calendario principale' : c.id));
    });
    if (!m.has('primary')) {
      const primaryCal = availableGoogleCalendars.find((c) => c.primary);
      m.set('primary', primaryCal?.summary || 'Calendario principale');
    }
    return m;
  }, [availableGoogleCalendars]);

  const getNoteEnvironmentId = (n: Note): string => {
    if (n.sectionId === 'giornata') {
      return n.environmentId || defaultEnvironmentId;
    }
    const sec = sectionMap.get(n.sectionId);
    return sec?.environmentId || n.environmentId || defaultEnvironmentId;
  };

  // Sections visible for the chosen environment(s)
  const scopedSections = useMemo(() => {
    return sections
      .filter((s) => !s.deleted)
      .filter((s) => {
        if (s.isDefault || s.id === 'giornata') return true;
        if (envFilter === '__all__') return true;
        return (s.environmentId || defaultEnvironmentId) === envFilter;
      })
      .sort((a, b) => {
        const aPin = a.isDefault || a.id === 'giornata';
        const bPin = b.isDefault || b.id === 'giornata';
        if (aPin !== bPin) return aPin ? -1 : 1;
        return a.name.localeCompare(b.name, 'it');
      });
  }, [sections, envFilter, defaultEnvironmentId]);

  useEffect(() => {
    if (sectionFilter !== '__all__' && !scopedSections.some((s) => s.id === sectionFilter)) {
      setSectionFilter('__all__');
    }
  }, [scopedSections, sectionFilter]);

  // Notes visible in the selected environment & section (for the optional specific-note picker)
  const scopedNotesForPicker = useMemo(() => {
    return notes
      .filter((n) => !n.deleted)
      .filter((n) => {
        const nEnv = getNoteEnvironmentId(n);
        if (envFilter !== '__all__' && nEnv !== envFilter) return false;
        if (sectionFilter !== '__all__' && n.sectionId !== sectionFilter) return false;
        return true;
      })
      .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || a.title.localeCompare(b.title, 'it'));
  }, [notes, envFilter, sectionFilter, sectionMap, defaultEnvironmentId]);

  useEffect(() => {
    if (noteFilter !== '__all__' && !scopedNotesForPicker.some((n) => n.id === noteFilter)) {
      setNoteFilter('__all__');
    }
  }, [scopedNotesForPicker, noteFilter]);

  // Calendar options: ONLY calendars imported in the selected environment(s) (with real name + color)
  const calendarFilterOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string; color?: string }> = [];
    const seenCalIds = new Set<string>();
    const targetEnvs =
      envFilter === '__all__'
        ? environments
        : environments.filter((e) => e.id === envFilter);

    for (const env of targetEnvs) {
      const cals =
        env.googleCalendars !== undefined
          ? env.googleCalendars
          : env.id === defaultEnvironmentId
            ? globalGoogleCalendars
            : [];
      for (const cal of cals) {
        if (seenCalIds.has(cal.id)) continue;
        seenCalIds.add(cal.id);
        const meta = availableGoogleCalendars.find(
          (c) => c.id === cal.id || (cal.id === 'primary' && c.primary)
        );
        const name =
          meta?.summary ||
          googleCalNameById.get(cal.id) ||
          (cal.id === 'primary' ? 'Calendario principale' : cal.id);
        opts.push({
          value: `cal:${cal.id}`,
          label: name,
          color: meta?.backgroundColor,
        });
      }
    }

    const teamsImportedInScope = targetEnvs.some((e) => e.includeTeams !== false);
    const hasOfficialTeamsEvents = events.some((ev) => ev.id.startsWith('teams_'));
    if (
      teamsImportedInScope &&
      (microsoftConnected || hasOfficialTeamsEvents) &&
      !seenCalIds.has('ms_teams')
    ) {
      seenCalIds.add('ms_teams');
      opts.push({
        value: 'cal:ms_teams',
        label: 'Microsoft Teams',
        color: OFFICIAL_TEAMS_COLOR,
      });
    }

    return opts;
  }, [
    availableGoogleCalendars,
    envFilter,
    environments,
    defaultEnvironmentId,
    globalGoogleCalendars,
    googleCalNameById,
    microsoftConnected,
    events,
  ]);

  useEffect(() => {
    const valid = new Set(calendarFilterOptions.map((o) => o.value));
    setSelectedCalendars((prev) => {
      const next = prev.filter((v) => valid.has(v));
      return next.length === prev.length ? prev : next;
    });
  }, [calendarFilterOptions]);

  const toggleCalendarSelection = (val: string) => {
    setSelectedCalendars((prev) =>
      prev.includes(val) ? prev.filter((v) => v !== val) : [...prev, val]
    );
  };

  // Unique people across scoped notes & events for multi-select suggestions
  const knownPeople = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    const addList = (people: string[]) => {
      for (const p of people) {
        const key = p.toLowerCase();
        const cur = counts.get(key);
        if (cur) cur.count += 1;
        else counts.set(key, { label: p, count: 1 });
      }
    };

    for (const n of notes) {
      if (n.deleted) continue;
      if (envFilter !== '__all__' && getNoteEnvironmentId(n) !== envFilter) continue;
      if (n.linkedEvent) {
        const live = liveEventById.get(n.linkedEvent.id);
        addList(getEventAllPeople(live || n.linkedEvent));
        if (live && n.linkedEvent) {
          addList(getEventAllPeople(n.linkedEvent));
        }
      }
    }
    if (envFilter === '__all__' || envFilter === activeEnvironmentId) {
      for (const ev of events) {
        addList(getEventAllPeople(ev));
      }
    }

    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'it'))
      .map((x) => x.label);
  }, [notes, events, envFilter, activeEnvironmentId, liveEventById, sectionMap, defaultEnvironmentId]);

  const selectedPeopleLower = useMemo(
    () => new Set(selectedPeople.map((p) => p.toLowerCase())),
    [selectedPeople]
  );

  const suggestedPeople = useMemo(() => {
    const pq = personInput.trim().toLowerCase();
    return knownPeople
      .filter((p) => !selectedPeopleLower.has(p.toLowerCase()))
      .filter((p) => (!pq ? true : p.toLowerCase().includes(pq)))
      .slice(0, 10);
  }, [knownPeople, personInput, selectedPeopleLower]);

  const addPersonFilter = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (!selectedPeopleLower.has(clean.toLowerCase())) {
      setSelectedPeople((prev) => [...prev, clean]);
    }
    setPersonInput('');
  };

  const removePersonFilter = (target: string) => {
    setSelectedPeople((prev) => prev.filter((p) => p.toLowerCase() !== target.toLowerCase()));
  };

  // Custom M3 Mini-Calendar days grid
  const calMonthDays = useMemo(() => {
    const safeMonth = isValid(calMonthDate) ? calMonthDate : new Date();
    const start = startOfWeek(startOfMonth(safeMonth), { weekStartsOn: 1 });
    const end = endOfWeek(endOfMonth(safeMonth), { weekStartsOn: 1 });
    return eachDayOfInterval({ start, end });
  }, [calMonthDate]);

  const openDatePicker = (which: 'dateFrom' | 'dateTo') => {
    if (openMenu === which) {
      setOpenMenu(null);
      return;
    }
    const seedIso = which === 'dateFrom' ? dateFrom || dateTo : dateTo || dateFrom;
    setCalMonthDate(safeParseIso(seedIso) ?? new Date());
    setOpenMenu(which);
  };

  const handlePickDate = (iso: string) => {
    if (openMenu === 'dateFrom') {
      setDateFrom(iso);
      if (dateTo && iso > dateTo) setDateTo(iso);
    } else if (openMenu === 'dateTo') {
      setDateTo(iso);
      if (dateFrom && iso < dateFrom) setDateFrom(iso);
    }
    setOpenMenu(null);
  };

  // Active filter count (excluding default activeEnvironmentId)
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (envFilter !== activeEnvironmentId) count += 1;
    if (sectionFilter !== '__all__') count += 1;
    if (noteFilter !== '__all__') count += 1;
    if (selectedCalendars.length > 0) count += 1;
    if (dateFrom || dateTo) count += 1;
    if (selectedPeople.length > 0 || personInput.trim()) count += 1;
    return count;
  }, [
    envFilter,
    activeEnvironmentId,
    sectionFilter,
    noteFilter,
    selectedCalendars,
    dateFrom,
    dateTo,
    selectedPeople,
    personInput,
  ]);

  const resetAllFilters = () => {
    setEnvFilter(activeEnvironmentId);
    setSectionFilter('__all__');
    setNoteFilter('__all__');
    setSelectedCalendars([]);
    setDateFrom('');
    setDateTo('');
    setSelectedPeople([]);
    setPersonInput('');
    setOpenMenu(null);
  };

  const applyDatePreset = (preset: 'today' | '7d' | 'month' | '30d') => {
    const { from, to } = datePresetRanges[preset];

    if (dateFrom === from && dateTo === to) {
      setDateFrom('');
      setDateTo('');
    } else {
      setDateFrom(from);
      setDateTo(to);
    }
  };

  // Pre-index notes once per data change so typing in Ctrl+K does zero HTML regex stripping per keystroke
  const noteSearchIndex = useMemo(() => {
    const hiddenByEnv = new Map<string, Set<string>>();
    for (const env of environments) {
      if (env.hiddenEventIds && env.hiddenEventIds.length > 0) {
        hiddenByEnv.set(env.id, new Set(env.hiddenEventIds));
      }
    }

    const linkedEventIdsInActiveEnv = new Set<string>();
    const entries: Array<{
      note: Note;
      envId: string;
      envName: string;
      secName: string;
      secNameLower: string;
      secColor: SectionColorKey;
      mergedEv: CalendarEvent | null;
      mergedEvTitleLower: string;
      embeddedDates: string[];
      people: string[];
      peopleLower: string[];
      plainText: string;
      plainTextLower: string;
      displayTitle: string;
      displayTitleLower: string;
      resolvedBadge?: ReturnType<typeof resolveCalendarBadge>;
      hasNotes: boolean;
    }> = [];

    for (const n of notes) {
      if (n.deleted) continue;

      const nEnvId =
        n.sectionId === 'giornata'
          ? n.environmentId || defaultEnvironmentId
          : sectionMap.get(n.sectionId)?.environmentId || n.environmentId || defaultEnvironmentId;

      if (n.linkedEvent?.id && nEnvId === activeEnvironmentId) {
        linkedEventIdsInActiveEnv.add(n.linkedEvent.id);
      }

      const liveEv = n.linkedEvent ? liveEventById.get(n.linkedEvent.id) : undefined;
      const mergedEv: CalendarEvent | null = n.linkedEvent
        ? {
            ...n.linkedEvent,
            ...(liveEv
              ? {
                  organizer: liveEv.organizer || n.linkedEvent.organizer,
                  attendees:
                    liveEv.attendees && liveEv.attendees.length > 0
                      ? liveEv.attendees
                      : n.linkedEvent.attendees,
                  optionalAttendees:
                    liveEv.optionalAttendees && liveEv.optionalAttendees.length > 0
                      ? liveEv.optionalAttendees
                      : n.linkedEvent.optionalAttendees,
                  calendarId: liveEv.calendarId || n.linkedEvent.calendarId,
                  calendarName: liveEv.calendarName || n.linkedEvent.calendarName,
                  calendarColor: liveEv.calendarColor || n.linkedEvent.calendarColor,
                }
              : {}),
          }
        : null;

      const envObjForNote = envMap.get(nEnvId);
      if (mergedEv && n.sectionId === 'giornata') {
        if (hiddenByEnv.get(nEnvId)?.has(mergedEv.id)) continue;
        if (
          !isCalendarEventEnabledInEnvironment(
            mergedEv,
            envObjForNote,
            defaultEnvironmentId,
            globalGoogleCalendars,
            availableGoogleCalendars
          )
        ) {
          continue;
        }
      }

      const sec = sectionMap.get(n.sectionId);
      const secName = sec?.name || 'Giornata';
      const embeddedDates = extractEmbeddedDateIsos(n.contentHtml);
      const people = getEventAllPeople(mergedEv);
      const plainText = extractSearchPlainText(n.contentHtml);
      const displayTitle =
        (mergedEv?.id && eventTitleOverrides[mergedEv.id]?.trim()) ||
        n.title.trim() ||
        mergedEv?.title?.trim() ||
        'Nota senza titolo';
      const resolvedBadge = mergedEv
        ? resolveCalendarBadge(mergedEv, availableGoogleCalendars)
        : undefined;

      entries.push({
        note: n,
        envId: nEnvId,
        envName: envObjForNote?.name || 'Lavoro',
        secName,
        secNameLower: secName.toLowerCase(),
        secColor: sec?.color || 'sage',
        mergedEv,
        mergedEvTitleLower: mergedEv?.title ? mergedEv.title.toLowerCase() : '',
        embeddedDates,
        people,
        peopleLower: people.map((p) => p.toLowerCase()),
        plainText,
        plainTextLower: plainText.toLowerCase(),
        displayTitle,
        displayTitleLower: displayTitle.toLowerCase(),
        resolvedBadge,
        hasNotes: hasRealNoteContent(n.contentHtml, plainText),
      });
    }

    return { entries, linkedEventIdsInActiveEnv, hiddenByEnv };
  }, [
    notes,
    environments,
    sectionMap,
    envMap,
    liveEventById,
    activeEnvironmentId,
    defaultEnvironmentId,
    globalGoogleCalendars,
    availableGoogleCalendars,
    eventTitleOverrides,
  ]);

  const results = useMemo<SearchResultItem[]>(() => {
    const q = deferredQuery.trim().toLowerCase();
    const activePeopleTokens = [
      ...selectedPeople.map((p) => p.trim().toLowerCase()).filter(Boolean),
      ...(personInput.trim() ? [personInput.trim().toLowerCase()] : []),
    ];
    const items: SearchResultItem[] = [];

    const matchesSelectedCalendars = (ev: CalendarEvent | null | undefined): boolean => {
      if (selectedCalendars.length === 0) return true;
      if (!ev) return false;
      return selectedCalendars.some((f) => matchesCalendarFilter(ev, f));
    };

    const matchesDateRange = (primaryIso: string, extraIsos: string[] = []): boolean => {
      if (!dateFrom && !dateTo) return true;
      const inRange = (d: string) => {
        if (!d) return false;
        if (dateFrom && d < dateFrom) return false;
        if (dateTo && d > dateTo) return false;
        return true;
      };
      if (inRange(primaryIso)) return true;
      for (let i = 0; i < extraIsos.length; i++) {
        if (inRange(extraIsos[i])) return true;
      }
      return false;
    };

    const matchPeopleList = (
      people: string[],
      lowerPeople: string[]
    ): { ok: boolean; matched: string[] } => {
      if (activePeopleTokens.length === 0) {
        if (!q || people.length === 0) return { ok: true, matched: [] };
        const qMatched: string[] = [];
        for (let i = 0; i < people.length; i++) {
          if (lowerPeople[i].includes(q)) qMatched.push(people[i]);
        }
        return { ok: true, matched: qMatched };
      }
      const tokenMatches = activePeopleTokens.map((tok) =>
        lowerPeople.some((lp) => lp.includes(tok))
      );
      const ok =
        peopleMatchMode === 'all' ? tokenMatches.every(Boolean) : tokenMatches.some(Boolean);
      if (!ok) return { ok: false, matched: [] };
      const matched: string[] = [];
      for (let i = 0; i < people.length; i++) {
        const lp = lowerPeople[i];
        if (activePeopleTokens.some((tok) => lp.includes(tok))) {
          matched.push(people[i]);
        }
      }
      return { ok: true, matched };
    };

    // 1. Search Pre-Indexed Notes
    for (const entry of noteSearchIndex.entries) {
      const n = entry.note;
      if (envFilter !== '__all__' && entry.envId !== envFilter) continue;
      if (sectionFilter !== '__all__' && n.sectionId !== sectionFilter) continue;
      if (noteFilter !== '__all__' && n.id !== noteFilter) continue;
      if (!matchesSelectedCalendars(entry.mergedEv)) continue;
      if (!matchesDateRange(n.dateIso, entry.embeddedDates)) continue;

      const peopleCheck = matchPeopleList(entry.people, entry.peopleLower);
      if (!peopleCheck.ok) continue;

      if (q) {
        const hit =
          entry.displayTitleLower.includes(q) ||
          entry.plainTextLower.includes(q) ||
          n.dateIso.includes(q) ||
          entry.embeddedDates.some((d) => d.includes(q)) ||
          entry.secNameLower.includes(q) ||
          entry.mergedEvTitleLower.includes(q) ||
          entry.peopleLower.some((p) => p.includes(q));
        if (!hit) continue;
      }

      items.push({
        key: `note_${n.id}`,
        kind: 'note',
        note: n,
        event: entry.mergedEv || undefined,
        title: entry.displayTitle,
        dateIso: n.dateIso,
        sectionId: n.sectionId,
        sectionName: entry.secName,
        sectionColor: entry.secColor,
        envId: entry.envId,
        envName: entry.envName,
        provider: entry.mergedEv?.provider,
        calendarLabel: entry.resolvedBadge?.label,
        calendarColor: entry.resolvedBadge?.dotColor,
        calendarStyle: entry.resolvedBadge?.style,
        people: entry.people,
        matchedPeople: peopleCheck.matched,
        snippet: q ? buildTextSnippet(entry.plainText, entry.plainTextLower, q) : undefined,
        pinned: Boolean(n.pinned),
        isCalendarEvent: Boolean(entry.mergedEv),
        hasNotes: entry.hasNotes,
      });
    }

    // 2. Search live Calendar Events (without a note yet)
    const includeLiveEvents =
      (envFilter === '__all__' || envFilter === activeEnvironmentId) &&
      (sectionFilter === '__all__' || sectionFilter === 'giornata') &&
      noteFilter === '__all__';

    if (includeLiveEvents) {
      const giornataSec = sectionMap.get('giornata');
      const activeEnvObj = envMap.get(activeEnvironmentId);
      const hiddenActive = noteSearchIndex.hiddenByEnv.get(activeEnvironmentId);
      for (const ev of events) {
        if (noteSearchIndex.linkedEventIdsInActiveEnv.has(ev.id)) continue;
        if (hiddenActive?.has(ev.id)) continue;
        if (
          !isCalendarEventEnabledInEnvironment(
            ev,
            activeEnvObj,
            defaultEnvironmentId,
            globalGoogleCalendars,
            availableGoogleCalendars
          )
        ) {
          continue;
        }
        if (!matchesSelectedCalendars(ev)) continue;
        if (!matchesDateRange(ev.dateIso)) continue;

        const people = getEventAllPeople(ev);
        const peopleLower = people.map((p) => p.toLowerCase());
        const peopleCheck = matchPeopleList(people, peopleLower);
        if (!peopleCheck.ok) continue;

        const displayTitle = eventTitleOverrides[ev.id]?.trim() || ev.title || '(Senza titolo)';
        const resolvedBadge = resolveCalendarBadge(ev, availableGoogleCalendars);

        if (q) {
          const hit =
            displayTitle.toLowerCase().includes(q) ||
            ev.dateIso.includes(q) ||
            resolvedBadge.label.toLowerCase().includes(q) ||
            peopleLower.some((p) => p.includes(q));
          if (!hit) continue;
        }

        items.push({
          key: `ev_${ev.id}`,
          kind: 'event',
          event: ev,
          title: displayTitle,
          dateIso: ev.dateIso,
          sectionId: 'giornata',
          sectionName: giornataSec?.name || 'Giornata',
          sectionColor: giornataSec?.color || 'sage',
          envId: activeEnvironmentId,
          envName: activeEnvObj?.name || 'Lavoro',
          provider: ev.provider,
          calendarLabel: resolvedBadge.label,
          calendarColor: resolvedBadge.dotColor,
          calendarStyle: resolvedBadge.style,
          people,
          matchedPeople: peopleCheck.matched,
          isCalendarEvent: true,
          hasNotes: false,
        });
      }
    }

    return items
      .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || a.title.localeCompare(b.title, 'it'))
      .slice(0, 60);
  }, [
    noteSearchIndex,
    events,
    deferredQuery,
    selectedPeople,
    personInput,
    peopleMatchMode,
    envFilter,
    sectionFilter,
    noteFilter,
    selectedCalendars,
    dateFrom,
    dateTo,
    activeEnvironmentId,
    defaultEnvironmentId,
    sectionMap,
    envMap,
    globalGoogleCalendars,
    availableGoogleCalendars,
    eventTitleOverrides,
  ]);

  const handleSelectItem = (item: SearchResultItem) => {
    if (item.kind === 'note' && item.note) {
      onJumpToNote(item.note, query.trim(), item.envId);
      onClose();
    } else if (item.kind === 'event' && item.event) {
      onJumpToEvent?.(item.event, item.envId);
      onClose();
    }
  };

  const activeEnvLabel =
    envFilter === '__all__'
      ? 'Tutti gli ambienti'
      : envMap.get(envFilter)?.name || 'Ambiente corrente';

  const activeSectionLabel =
    sectionFilter === '__all__'
      ? 'Tutte le sezioni'
      : sectionMap.get(sectionFilter)?.name || 'Sezione';

  const activeNoteLabel = useMemo(() => {
    if (noteFilter === '__all__') return 'Tutte le note';
    const found = notes.find((n) => n.id === noteFilter);
    if (!found) return 'Tutte le note';
    return (
      (found.linkedEvent?.id && eventTitleOverrides[found.linkedEvent.id]?.trim()) ||
      found.title.trim() ||
      found.linkedEvent?.title?.trim() ||
      'Nota senza titolo'
    );
  }, [noteFilter, notes, eventTitleOverrides]);

  const selectedCalendarOptions = useMemo(
    () => calendarFilterOptions.filter((o) => selectedCalendars.includes(o.value)),
    [calendarFilterOptions, selectedCalendars]
  );

  const activeCalendarLabel =
    selectedCalendarOptions.length === 0
      ? 'Tutti i calendari'
      : selectedCalendarOptions.length === 1
        ? selectedCalendarOptions[0].label
        : `${selectedCalendarOptions.length} calendari`;

  const isGlobalEnv = envFilter === '__all__';

  const renderDateCalendarPopover = (which: 'dateFrom' | 'dateTo') => {
    const selectedIso = which === 'dateFrom' ? dateFrom : dateTo;
    return (
      <div
        className="cmd-cal-popover"
        role="dialog"
        aria-label={which === 'dateFrom' ? 'Scegli data iniziale' : 'Scegli data finale'}
      >
        <div className="mini-cal-header">
          <div className="cal-nav-group">
            <button
              type="button"
              className="icon-btn-sm"
              title="Mese precedente"
              onClick={() => setCalMonthDate((d) => subMonths(d, 1))}
            >
              <ChevronLeft size={14} />
            </button>
            <span className="cal-month-title">
              {format(calMonthDate, 'MMMM yyyy', { locale: it })}
            </span>
            <button
              type="button"
              className="icon-btn-sm"
              title="Mese successivo"
              onClick={() => setCalMonthDate((d) => addMonths(d, 1))}
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="oggi-btn"
              onClick={() => handlePickDate(todayIso)}
            >
              Oggi
            </button>
            {selectedIso && (
              <button
                type="button"
                className="icon-btn-sm"
                title="Rimuovi data"
                onClick={() => {
                  if (which === 'dateFrom') setDateFrom('');
                  else setDateTo('');
                  setOpenMenu(null);
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="cal-weekdays">
          {SEARCH_WEEKDAYS_IT.map((d, idx) => (
            <span key={idx}>{d}</span>
          ))}
        </div>

        <div className="cal-grid">
          {calMonthDays.map((day) => {
            const iso = format(day, 'yyyy-MM-dd');
            const isSelected = iso === dateFrom || iso === dateTo;
            const inRange = Boolean(dateFrom && dateTo && iso > dateFrom && iso < dateTo);
            const isToday = iso === todayIso;
            const inMonth = isSameMonth(day, calMonthDate);
            return (
              <button
                key={iso}
                type="button"
                className={`cal-day ${!inMonth ? 'other-month' : ''} ${
                  isToday ? 'is-today' : ''
                } ${isSelected ? 'selected' : ''} ${inRange ? 'in-range' : ''}`}
                onClick={() => handlePickDate(iso)}
              >
                <span>{format(day, 'd')}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className={`modal-card cmd-modal-card cmd-advanced-modal ${
          showFilters ? 'filters-open' : ''
        }`}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Search Input Row */}
        <div className="cmd-search-bar">
          <Search size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            autoFocus
            className="text-input cmd-search-input"
            placeholder="Cerca note, riunioni, persone, date..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results.length > 0) {
                e.preventDefault();
                handleSelectItem(results[0]);
              }
            }}
          />
          {query && (
            <button
              type="button"
              className="icon-btn-sm"
              title="Cancella testo"
              onClick={() => setQuery('')}
            >
              <X size={13} />
            </button>
          )}
          <button
            type="button"
            className={`cmd-filter-toggle-btn ${showFilters || activeFilterCount > 0 ? 'active' : ''}`}
            onClick={() => {
              setShowFilters((v) => !v);
              setOpenMenu(null);
            }}
            aria-expanded={showFilters}
            title="Apri o chiudi i filtri di ricerca avanzata"
          >
            <SlidersHorizontal size={13} />
            <span>Filtri</span>
            {activeFilterCount > 0 && (
              <span className="cmd-filter-count-badge">{activeFilterCount}</span>
            )}
          </button>
          <button type="button" className="icon-btn-sm" onClick={onClose} aria-label="Chiudi ricerca">
            <X size={15} />
          </button>
        </div>

        {/* Quick Scope & Active Filter Chips Row (hidden when Filters panel is open and no extra filters are active to maximize results space) */}
        {(!showFilters || activeFilterCount > 0) && (
          <div className="cmd-quick-chips">
            {environments.length > 1 && (
              <button
                type="button"
                className={`cmd-chip ${isGlobalEnv ? 'active' : ''}`}
                onClick={() =>
                  setEnvFilter((cur) => (cur === '__all__' ? activeEnvironmentId : '__all__'))
                }
                title="Passa tra l'ambiente attuale e la ricerca globale in tutti gli ambienti"
              >
                <Layers size={11} />
                <span>{activeEnvLabel}</span>
              </button>
            )}

            {sectionFilter !== '__all__' && (
              <button
                type="button"
                className="cmd-chip active"
                onClick={() => setSectionFilter('__all__')}
              >
                <span>Sezione: {activeSectionLabel}</span>
                <X size={11} />
              </button>
            )}

            {noteFilter !== '__all__' && (
              <button
                type="button"
                className="cmd-chip active"
                onClick={() => setNoteFilter('__all__')}
              >
                <FileText size={11} />
                <span>
                  Nota:{' '}
                  {activeNoteLabel.length > 24 ? `${activeNoteLabel.slice(0, 24)}…` : activeNoteLabel}
                </span>
                <X size={11} />
              </button>
            )}

            {selectedCalendarOptions.map((calOpt) => (
              <button
                key={calOpt.value}
                type="button"
                className="cmd-chip active"
                onClick={() => toggleCalendarSelection(calOpt.value)}
              >
                {calOpt.color ? (
                  <span
                    className="section-dot"
                    style={{ background: calOpt.color, width: 7, height: 7, flexShrink: 0 }}
                  />
                ) : (
                  <Calendar size={11} />
                )}
                <span>{calOpt.label}</span>
                <X size={11} />
              </button>
            ))}

            {(dateFrom || dateTo) && (
              <button
                type="button"
                className="cmd-chip active"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                }}
              >
                <Calendar size={11} />
                <span>
                  {dateFrom && dateTo
                    ? `${safeFormatIso(dateFrom, 'd MMM')} – ${safeFormatIso(dateTo, 'd MMM yy')}`
                    : dateFrom
                      ? `Dal ${safeFormatIso(dateFrom, 'd MMM yy')}`
                      : `Fino al ${safeFormatIso(dateTo, 'd MMM yy')}`}
                </span>
                <X size={11} />
              </button>
            )}

            {selectedPeople.map((person) => (
              <button
                key={person}
                type="button"
                className="cmd-chip active"
                onClick={() => removePersonFilter(person)}
              >
                <Users size={11} />
                <span>{person}</span>
                <X size={11} />
              </button>
            ))}

            {activeFilterCount > 0 && (
              <button type="button" className="cmd-chip cmd-chip-reset" onClick={resetAllFilters}>
                <RotateCcw size={11} />
                <span>Azzera</span>
              </button>
            )}
          </div>
        )}

        {/* Collapsible Advanced Filters Panel (Compact 2-row Material 3 Expressive layout) */}
        {showFilters && (
          <div className="cmd-filters-panel" ref={filtersPanelRef}>
            {/* Row 1: 4 M3 Dropdowns */}
            <div className="cmd-filters-grid">
              {/* 1. Ambiente */}
              <div className="cmd-filter-field">
                <span className="cmd-filter-label">Ambiente</span>
                <div className="m3-dropdown-anchor" style={{ width: '100%' }}>
                  <button
                    type="button"
                    className={`m3-select-trigger cmd-m3-select ${openMenu === 'env' ? 'open' : ''}`}
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'env'}
                    onClick={() => setOpenMenu((cur) => (cur === 'env' ? null : 'env'))}
                  >
                    <span className="cmd-m3-select-left">
                      <Layers size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                      <span className="m3-select-trigger-label">{activeEnvLabel}</span>
                    </span>
                    <ChevronDown
                      size={13}
                      className={`m3-dropdown-chevron ${openMenu === 'env' ? 'open' : ''}`}
                    />
                  </button>
                  {openMenu === 'env' && (
                    <div className="m3-dropdown-menu cmd-filter-dropdown" role="listbox">
                      <button
                        type="button"
                        role="option"
                        aria-selected={envFilter === '__all__'}
                        className={`m3-dropdown-item ${envFilter === '__all__' ? 'selected' : ''}`}
                        onClick={() => {
                          setEnvFilter('__all__');
                          setOpenMenu(null);
                        }}
                      >
                        <span className="m3-dropdown-item-main">Tutti gli ambienti (globale)</span>
                        {envFilter === '__all__' && <Check size={13} className="m3-dropdown-check" />}
                      </button>
                      {environments.map((env) => {
                        const isSel = envFilter === env.id;
                        return (
                          <button
                            key={env.id}
                            type="button"
                            role="option"
                            aria-selected={isSel}
                            className={`m3-dropdown-item ${isSel ? 'selected' : ''}`}
                            onClick={() => {
                              setEnvFilter(env.id);
                              setOpenMenu(null);
                            }}
                          >
                            <span className="m3-dropdown-item-main">
                              {env.name}
                              {env.id === activeEnvironmentId ? ' (attuale)' : ''}
                            </span>
                            {isSel && <Check size={13} className="m3-dropdown-check" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* 2. Sezione */}
              <div className="cmd-filter-field">
                <span className="cmd-filter-label">Sezione</span>
                <div className="m3-dropdown-anchor" style={{ width: '100%' }}>
                  <button
                    type="button"
                    className={`m3-select-trigger cmd-m3-select ${openMenu === 'section' ? 'open' : ''}`}
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'section'}
                    onClick={() => setOpenMenu((cur) => (cur === 'section' ? null : 'section'))}
                  >
                    <span className="cmd-m3-select-left">
                      {sectionFilter !== '__all__' && (
                        <span
                          className="section-dot"
                          style={{
                            background:
                              SECTION_PALETTES[sectionMap.get(sectionFilter)?.color || 'sage'].dot,
                            width: 7,
                            height: 7,
                            flexShrink: 0,
                          }}
                        />
                      )}
                      <span className="m3-select-trigger-label">{activeSectionLabel}</span>
                    </span>
                    <ChevronDown
                      size={13}
                      className={`m3-dropdown-chevron ${openMenu === 'section' ? 'open' : ''}`}
                    />
                  </button>
                  {openMenu === 'section' && (
                    <div className="m3-dropdown-menu cmd-filter-dropdown" role="listbox">
                      <button
                        type="button"
                        role="option"
                        aria-selected={sectionFilter === '__all__'}
                        className={`m3-dropdown-item ${sectionFilter === '__all__' ? 'selected' : ''}`}
                        onClick={() => {
                          setSectionFilter('__all__');
                          setOpenMenu(null);
                        }}
                      >
                        <span className="m3-dropdown-item-main">Tutte le sezioni</span>
                        {sectionFilter === '__all__' && (
                          <Check size={13} className="m3-dropdown-check" />
                        )}
                      </button>
                      {scopedSections.map((sec) => {
                        const isSel = sectionFilter === sec.id;
                        const pal = SECTION_PALETTES[sec.color] || SECTION_PALETTES.sage;
                        const secEnvName =
                          envFilter === '__all__' && !sec.isDefault && sec.id !== 'giornata'
                            ? envMap.get(sec.environmentId || defaultEnvironmentId)?.name
                            : null;
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            role="option"
                            aria-selected={isSel}
                            className={`m3-dropdown-item ${isSel ? 'selected' : ''}`}
                            onClick={() => {
                              setSectionFilter(sec.id);
                              setOpenMenu(null);
                            }}
                          >
                            <span className="m3-dropdown-item-main">
                              <span
                                className="section-dot"
                                style={{ background: pal.dot, width: 7, height: 7, flexShrink: 0 }}
                              />
                              <span>
                                {sec.name}
                                {secEnvName ? ` (${secEnvName})` : ''}
                              </span>
                            </span>
                            {isSel && <Check size={13} className="m3-dropdown-check" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* 3. Nota specifica */}
              <div className="cmd-filter-field">
                <span className="cmd-filter-label">Nota specifica</span>
                <div className="m3-dropdown-anchor" style={{ width: '100%' }}>
                  <button
                    type="button"
                    className={`m3-select-trigger cmd-m3-select ${openMenu === 'note' ? 'open' : ''}`}
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'note'}
                    onClick={() => setOpenMenu((cur) => (cur === 'note' ? null : 'note'))}
                  >
                    <span className="cmd-m3-select-left">
                      <FileText size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                      <span className="m3-select-trigger-label">{activeNoteLabel}</span>
                    </span>
                    <ChevronDown
                      size={13}
                      className={`m3-dropdown-chevron ${openMenu === 'note' ? 'open' : ''}`}
                    />
                  </button>
                  {openMenu === 'note' && (
                    <div className="m3-dropdown-menu cmd-filter-dropdown" role="listbox">
                      <button
                        type="button"
                        role="option"
                        aria-selected={noteFilter === '__all__'}
                        className={`m3-dropdown-item ${noteFilter === '__all__' ? 'selected' : ''}`}
                        onClick={() => {
                          setNoteFilter('__all__');
                          setOpenMenu(null);
                        }}
                      >
                        <span className="m3-dropdown-item-main">Tutte le note</span>
                        {noteFilter === '__all__' && (
                          <Check size={13} className="m3-dropdown-check" />
                        )}
                      </button>
                      {scopedNotesForPicker.map((n) => {
                        const isSel = noteFilter === n.id;
                        const label =
                          (n.linkedEvent?.id && eventTitleOverrides[n.linkedEvent.id]?.trim()) ||
                          n.title.trim() ||
                          n.linkedEvent?.title?.trim() ||
                          'Nota senza titolo';
                        return (
                          <button
                            key={n.id}
                            type="button"
                            role="option"
                            aria-selected={isSel}
                            className={`m3-dropdown-item ${isSel ? 'selected' : ''}`}
                            onClick={() => {
                              setNoteFilter(n.id);
                              setOpenMenu(null);
                            }}
                          >
                            <span className="m3-dropdown-item-main" style={{ minWidth: 0 }}>
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {label}
                              </span>
                            </span>
                            <span className="m3-dropdown-badge">{n.dateIso}</span>
                            {isSel && <Check size={13} className="m3-dropdown-check" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* 4. Calendario / Tipo evento (multi-select solo calendari importati) */}
              <div className="cmd-filter-field">
                <span className="cmd-filter-label">Calendario / Evento</span>
                <div className="m3-dropdown-anchor" style={{ width: '100%' }}>
                  <button
                    type="button"
                    className={`m3-select-trigger cmd-m3-select ${openMenu === 'calendar' ? 'open' : ''}`}
                    aria-haspopup="listbox"
                    aria-expanded={openMenu === 'calendar'}
                    onClick={() => setOpenMenu((cur) => (cur === 'calendar' ? null : 'calendar'))}
                  >
                    <span className="cmd-m3-select-left">
                      {selectedCalendarOptions.length === 0 ? (
                        <Calendar size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                      ) : (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 3,
                            flexShrink: 0,
                          }}
                        >
                          {selectedCalendarOptions.slice(0, 3).map((opt) => (
                            <span
                              key={opt.value}
                              className="section-dot"
                              style={{
                                background: opt.color || 'var(--accent)',
                                width: 8,
                                height: 8,
                                flexShrink: 0,
                              }}
                            />
                          ))}
                        </span>
                      )}
                      <span className="m3-select-trigger-label">{activeCalendarLabel}</span>
                    </span>
                    <ChevronDown
                      size={13}
                      className={`m3-dropdown-chevron ${openMenu === 'calendar' ? 'open' : ''}`}
                    />
                  </button>
                  {openMenu === 'calendar' && (
                    <div
                      className="m3-dropdown-menu right-aligned cmd-filter-dropdown"
                      role="listbox"
                      aria-multiselectable="true"
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={selectedCalendars.length === 0}
                        className={`m3-dropdown-item ${selectedCalendars.length === 0 ? 'selected' : ''}`}
                        onClick={() => {
                          setSelectedCalendars([]);
                          setOpenMenu(null);
                        }}
                      >
                        <span className="m3-dropdown-item-main">
                          <Calendar size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                          <span>Tutti i calendari</span>
                        </span>
                        {selectedCalendars.length === 0 && (
                          <Check size={13} className="m3-dropdown-check" />
                        )}
                      </button>

                      {calendarFilterOptions.length === 0 ? (
                        <div className="m3-dropdown-empty">
                          Nessun calendario importato in questo ambiente
                        </div>
                      ) : (
                        <>
                          <div className="sync-copies-divider" />
                          {calendarFilterOptions.map((opt) => {
                            const isSel = selectedCalendars.includes(opt.value);
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                role="option"
                                aria-selected={isSel}
                                className={`m3-dropdown-item ${isSel ? 'selected' : ''}`}
                                onClick={() => toggleCalendarSelection(opt.value)}
                              >
                                <span className="m3-dropdown-item-main">
                                  <span
                                    className={`link-sync-check ${isSel ? 'checked' : ''}`}
                                    style={{ width: 15, height: 15, flexShrink: 0 }}
                                  >
                                    {isSel && <Check size={10} strokeWidth={3} />}
                                  </span>
                                  {opt.color && (
                                    <span
                                      className="section-dot"
                                      style={{
                                        background: opt.color,
                                        width: 8,
                                        height: 8,
                                        flexShrink: 0,
                                      }}
                                    />
                                  )}
                                  <span>{opt.label}</span>
                                </span>
                              </button>
                            );
                          })}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Row 2: Date Range (left) + Multi-select Meeting People (right) */}
            <div className="cmd-filters-row-2">
              {/* 5. Range di date */}
              <div className="cmd-filter-field">
                <div className="cmd-people-header-row">
                  <span className="cmd-filter-label">Range di date</span>
                  <div className="cmd-date-presets">
                    <button
                      type="button"
                      className={`cmd-preset-btn ${
                        dateFrom === datePresetRanges.today.from &&
                        dateTo === datePresetRanges.today.to
                          ? 'active'
                          : ''
                      }`}
                      onClick={() => applyDatePreset('today')}
                    >
                      Oggi
                    </button>
                    <button
                      type="button"
                      className={`cmd-preset-btn ${
                        dateFrom === datePresetRanges['7d'].from &&
                        dateTo === datePresetRanges['7d'].to
                          ? 'active'
                          : ''
                      }`}
                      onClick={() => applyDatePreset('7d')}
                    >
                      7g
                    </button>
                    <button
                      type="button"
                      className={`cmd-preset-btn ${
                        dateFrom === datePresetRanges.month.from &&
                        dateTo === datePresetRanges.month.to
                          ? 'active'
                          : ''
                      }`}
                      onClick={() => applyDatePreset('month')}
                    >
                      Mese
                    </button>
                    <button
                      type="button"
                      className={`cmd-preset-btn ${
                        dateFrom === datePresetRanges['30d'].from &&
                        dateTo === datePresetRanges['30d'].to
                          ? 'active'
                          : ''
                      }`}
                      onClick={() => applyDatePreset('30d')}
                    >
                      30g
                    </button>
                  </div>
                </div>
                <div className="cmd-date-inputs">
                  <div className="m3-dropdown-anchor cmd-date-field">
                    <button
                      type="button"
                      className={`m3-select-trigger cmd-m3-select ${openMenu === 'dateFrom' ? 'open' : ''}`}
                      onClick={() => openDatePicker('dateFrom')}
                    >
                      <span className="cmd-m3-select-left">
                        <Calendar size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                        <span
                          className="m3-select-trigger-label"
                          style={{
                            textTransform: dateFrom ? 'capitalize' : undefined,
                            color: dateFrom ? 'var(--text-primary)' : 'var(--text-muted)',
                          }}
                        >
                          {dateFrom ? safeFormatIso(dateFrom, 'd MMM yyyy') : 'Dal...'}
                        </span>
                      </span>
                      <ChevronDown
                        size={13}
                        className={`m3-dropdown-chevron ${openMenu === 'dateFrom' ? 'open' : ''}`}
                      />
                    </button>
                    {openMenu === 'dateFrom' && renderDateCalendarPopover('dateFrom')}
                  </div>

                  <div className="m3-dropdown-anchor cmd-date-field">
                    <button
                      type="button"
                      className={`m3-select-trigger cmd-m3-select ${openMenu === 'dateTo' ? 'open' : ''}`}
                      onClick={() => openDatePicker('dateTo')}
                    >
                      <span className="cmd-m3-select-left">
                        <Calendar size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                        <span
                          className="m3-select-trigger-label"
                          style={{
                            textTransform: dateTo ? 'capitalize' : undefined,
                            color: dateTo ? 'var(--text-primary)' : 'var(--text-muted)',
                          }}
                        >
                          {dateTo ? safeFormatIso(dateTo, 'd MMM yyyy') : 'Al...'}
                        </span>
                      </span>
                      <ChevronDown
                        size={13}
                        className={`m3-dropdown-chevron ${openMenu === 'dateTo' ? 'open' : ''}`}
                      />
                    </button>
                    {openMenu === 'dateTo' && renderDateCalendarPopover('dateTo')}
                  </div>
                </div>
              </div>

              {/* 6. Persone riunione (Multi-select) */}
              <div className="cmd-filter-field">
                <div className="cmd-people-header-row">
                  <span className="cmd-filter-label">
                    Persone riunione (organizzatore / invitati)
                  </span>
                  {selectedPeople.length >= 2 && (
                    <div
                      className="cmd-people-mode-toggle"
                      role="group"
                      aria-label="Modalità filtro persone"
                    >
                      <button
                        type="button"
                        className={`cmd-mode-pill ${peopleMatchMode === 'all' ? 'active' : ''}`}
                        onClick={() => setPeopleMatchMode('all')}
                        title="Mostra riunioni in cui erano presenti tutte le persone selezionate"
                      >
                        Tutte
                      </button>
                      <button
                        type="button"
                        className={`cmd-mode-pill ${peopleMatchMode === 'any' ? 'active' : ''}`}
                        onClick={() => setPeopleMatchMode('any')}
                        title="Mostra riunioni in cui era presente almeno una delle persone selezionate"
                      >
                        Almeno una
                      </button>
                    </div>
                  )}
                </div>

                <div className="cmd-people-multi-box">
                  {selectedPeople.map((person) => (
                    <span key={person} className="cmd-selected-person-pill">
                      <Users size={11} />
                      <span>{person}</span>
                      <button
                        type="button"
                        className="cmd-pill-remove-btn"
                        aria-label={`Rimuovi ${person}`}
                        onClick={() => removePersonFilter(person)}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  <input
                    type="text"
                    className="cmd-people-inline-input"
                    placeholder={
                      selectedPeople.length > 0
                        ? 'Aggiungi persona...'
                        : 'Cerca o seleziona una o più persone...'
                    }
                    value={personInput}
                    onChange={(e) => setPersonInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && personInput.trim()) {
                        e.preventDefault();
                        addPersonFilter(suggestedPeople[0] || personInput);
                      } else if (e.key === 'Backspace' && !personInput && selectedPeople.length > 0) {
                        setSelectedPeople((prev) => prev.slice(0, -1));
                      }
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Single compact horizontally scrollable people suggestions row */}
            {suggestedPeople.length > 0 && (
              <div className="cmd-people-suggestions">
                <span className="cmd-filter-sublabel">
                  <Users size={11} /> Aggiungi:
                </span>
                {suggestedPeople.map((person) => (
                  <button
                    key={person}
                    type="button"
                    className="cmd-suggestion-chip"
                    onClick={() => addPersonFilter(person)}
                  >
                    + {person}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Result Count Header */}
        <div className="cmd-results-meta">
          <span>
            {results.length === 0
              ? 'Nessun risultato'
              : results.length === 1
                ? '1 risultato'
                : `${results.length} risultati`}
            {results.length === 60 ? ' (primi 60)' : ''}
          </span>
          {!isGlobalEnv && environments.length > 1 && (
            <button
              type="button"
              className="cmd-global-link"
              onClick={() => setEnvFilter('__all__')}
            >
              Cerca in tutti gli ambienti →
            </button>
          )}
        </div>

        {/* Results List */}
        <div className="cmd-list">
          {results.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
              Nessun risultato trovato con i filtri selezionati.
            </div>
          ) : (
            results.map((item) => {
              const pal = SECTION_PALETTES[item.sectionColor] || SECTION_PALETTES.sage;
              const showEnvBadge = isGlobalEnv || item.envId !== activeEnvironmentId;
              return (
                <button
                  key={item.key}
                  type="button"
                  className="cmd-item cmd-result-item"
                  onClick={() => handleSelectItem(item)}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="cmd-result-title-row">
                      {item.pinned && (
                        <Pin size={11} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                      )}
                      <span className="cmd-result-title">{item.title}</span>
                    </div>
                    <div className="cmd-result-sub">
                      <span
                        className="section-dot"
                        style={{ background: pal.dot, width: 7, height: 7, flexShrink: 0 }}
                      />
                      <span>{item.sectionName}</span>
                      <span>·</span>
                      <span style={{ textTransform: 'capitalize' }}>
                        {safeFormatIso(item.dateIso, 'd MMM yyyy')}
                      </span>
                      {item.isCalendarEvent && (
                        <>
                          <span>·</span>
                          <span style={{ opacity: 0.85 }}>Evento calendario</span>
                          {item.hasNotes && (
                            <span className="cmd-notes-pill">Con appunti</span>
                          )}
                        </>
                      )}
                      {showEnvBadge && <span className="cmd-env-pill">{item.envName}</span>}
                    </div>
                    {item.matchedPeople.length > 0 && (
                      <div className="cmd-result-people">
                        <Users size={10} />
                        <span>{item.matchedPeople.slice(0, 4).join(', ')}</span>
                      </div>
                    )}
                    {item.snippet && <div className="cmd-result-snippet">{item.snippet}</div>}
                  </div>
                  <div className="cmd-result-badges">
                    {item.isCalendarEvent && item.calendarLabel && (
                      <span
                        className={`provider-badge ${item.provider || 'google'}`}
                        style={item.calendarStyle}
                      >
                        {item.calendarColor && (
                          <span
                            className="provider-badge-dot"
                            style={{ background: item.calendarColor }}
                          />
                        )}
                        <span>{item.calendarLabel}</span>
                      </span>
                    )}
                    {item.people.length > 0 && (
                      <span className="cmd-people-count" title={item.people.join(', ')}>
                        <Users size={10} /> {item.people.length}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

/* ==================== NEW SECTION MODAL ==================== */
interface NewSectionModalProps {
  onClose: () => void;
  onCreate: (name: string, color: SectionColorKey) => void;
}

export const NewSectionModal: React.FC<NewSectionModalProps> = ({ onClose, onCreate }) => {
  const [name, setName] = useState('');
  const [color, setColor] = useState<SectionColorKey>('blue');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onCreate(name.trim(), color);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <form
        className="modal-card"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="modal-header">
          <h2 className="modal-title">Nuova sezione personalizzata</h2>
          <button type="button" className="icon-btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
          Ogni sezione personalizzata avrà il proprio calendario interno (Mese / Sett. / Giorno) per
          organizzare gli appunti per data.
        </p>

        <div className="field-group">
          <label className="field-label">Nome sezione</label>
          <input
            autoFocus
            className="text-input"
            placeholder="es. Progetto Alpha, Clienti, Formazione..."
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label">Colore tonale</label>
          <div className="color-swatches">
            {SECTION_COLOR_LIST.map((c) => (
              <button
                key={c.key}
                type="button"
                className={`color-swatch ${color === c.key ? 'selected' : ''}`}
                onClick={() => setColor(c.key)}
              >
                <span className="section-dot" style={{ background: c.dot }} />
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button type="button" className="pill-btn" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="pill-btn primary" disabled={!name.trim()}>
            Crea sezione
          </button>
        </div>
      </form>
    </div>
  );
};

/* ==================== SETTINGS & OAUTH MODAL ==================== */
export type SettingsModalTab = 'preferences' | 'account' | 'ai';

interface SettingsModalProps {
  giornataDateVisibility: GiornataDateVisibility;
  onChangeGiornataDateVisibility: (visibility: GiornataDateVisibility) => void;
  initialTab?: SettingsModalTab;
  theme: ThemeMode;
  surfaceTintMode: SurfaceTintMode;
  staticSurfaceColor: StaticSurfaceColor;
  uiFontScale: UiFontScale;
  uiDensity: UiDensity;
  defaultNoteFontSize: number;
  defaultNoteFontFamily: string;
  defaultNoteLineHeight: string;
  noteLayoutMode: NoteLayoutMode;
  onChangeNoteLayoutMode: (layout: NoteLayoutMode) => void;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeSurfaceTintMode: (mode: SurfaceTintMode) => void;
  onChangeStaticSurfaceColor: (color: StaticSurfaceColor) => void;
  onChangeUiFontScale: (scale: UiFontScale) => void;
  onChangeUiDensity: (density: UiDensity) => void;
  onChangeDefaultNoteFontSize: (size: number) => void;
  onChangeDefaultNoteFontFamily: (family: string) => void;
  onChangeDefaultNoteLineHeight: (lineHeight: string) => void;
  auth: AuthStatus;
  oauthConfig: OAuthConfig;
  online?: boolean;
  syncState: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncedLabel: string | null;
  lastSyncedFullLabel?: string | null;
  pendingSyncSummary?: {
    notesCount: number;
    sectionsCount: number;
    purgedCount: number;
    hasUiChanges: boolean;
    total: number;
  };
  syncDiagnostics?: {
    driveFileId: string;
    sectionsCount: number;
    notesCount: number;
  } | null;
  error: string | null;
  loadingProvider: 'google' | 'microsoft' | null;
  onClose: () => void;
  onSaveOAuthConfig: (cfg: OAuthConfig) => Promise<void>;
  onLoginGoogle: () => Promise<void>;
  onLoginMicrosoft: () => Promise<void>;
  onLogout: (provider: 'google' | 'microsoft') => Promise<void>;
  onSyncNow: () => Promise<void>;
  onForcePushToDrive?: () => Promise<void>;
  onForcePullFromDrive?: () => Promise<void>;
  availableGoogleCalendars?: GoogleCalendarInfo[];
  activeEnvironmentId?: string;
  activeEnvironmentName?: string;
  onSelectEnvironment?: (envId: string) => void;
  selectedGoogleCalendars?: SelectedGoogleCalendar[];
  loadingGoogleCalendars?: boolean;
  onRefreshGoogleCalendars?: () => Promise<void>;
  onChangeGoogleCalendars?: (next: SelectedGoogleCalendar[]) => void;
  environments?: WorkspaceEnvironment[];
  defaultDesktopEnvironmentId?: string;
  defaultMobileEnvironmentId?: string;
  onChangeDefaultEnvironment?: (device: 'desktop' | 'mobile', envId: string) => void;
  hideTodoSection?: boolean;
  hideFinanzeSection?: boolean;
  hideDocumentiSection?: boolean;
  onToggleHideTodoSection?: (hidden: boolean) => void;
  onToggleHideFinanzeSection?: (hidden: boolean) => void;
  onToggleHideDocumentiSection?: (hidden: boolean) => void;
}

const NOTE_GAP_PREVIEW: Record<string, string> = {
  '1.2': '4px',
  '1.5': '8px',
  '1.85': '12px',
  '2.15': '16px',
};


export const SettingsModal: React.FC<SettingsModalProps> = ({
  giornataDateVisibility,
  onChangeGiornataDateVisibility,
  initialTab = 'preferences',
  theme,
  surfaceTintMode,
  staticSurfaceColor,
  uiFontScale,
  uiDensity,
  defaultNoteFontSize,
  defaultNoteFontFamily,
  defaultNoteLineHeight,
  noteLayoutMode,
  onChangeNoteLayoutMode,
  onChangeTheme,
  onChangeSurfaceTintMode,
  onChangeStaticSurfaceColor,
  onChangeUiFontScale,
  onChangeUiDensity,
  onChangeDefaultNoteFontSize,
  onChangeDefaultNoteFontFamily,
  onChangeDefaultNoteLineHeight,
  auth,
  oauthConfig,
  online = true,
  syncState,
  lastSyncedLabel,
  lastSyncedFullLabel,
  pendingSyncSummary,
  error,
  loadingProvider,
  onClose,
  onSaveOAuthConfig,
  onLoginGoogle,
  onLoginMicrosoft,
  onLogout,
  onSyncNow,
  availableGoogleCalendars = [],
  activeEnvironmentId,
  activeEnvironmentName = 'Lavoro',
  onSelectEnvironment,
  selectedGoogleCalendars = [{ id: 'primary', provider: 'google' }],
  loadingGoogleCalendars = false,
  onRefreshGoogleCalendars,
  onChangeGoogleCalendars,
  environments = [],
  defaultDesktopEnvironmentId,
  defaultMobileEnvironmentId,
  onChangeDefaultEnvironment,
  hideTodoSection = false,
  hideFinanzeSection = false,
  hideDocumentiSection = false,
  onToggleHideTodoSection,
  onToggleHideFinanzeSection,
  onToggleHideDocumentiSection,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsModalTab>(initialTab);
  const [envMenuOpen, setEnvMenuOpen] = useState(false);
  const envMenuRef = useRef<HTMLDivElement | null>(null);
  const [openPrefMenu, setOpenPrefMenu] = useState<
    'fontFamily' | 'fontSize' | 'lineHeight' | 'desktopEnv' | 'mobileEnv' | null
  >(null);
  const prefSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!envMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (envMenuRef.current && !envMenuRef.current.contains(e.target as Node)) {
        setEnvMenuOpen(false);
      }
    };
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setEnvMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onDocKey, true);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onDocKey, true);
    };
  }, [envMenuOpen]);
  const [googleClientId, setGoogleClientId] = useState(oauthConfig.googleClientId);
  const googleClientSecret = oauthConfig.googleClientSecret;
  const [microsoftClientId, setMicrosoftClientId] = useState(oauthConfig.microsoftClientId);
  const [oauthWorkerUrl, setOauthWorkerUrl] = useState(oauthConfig.oauthWorkerUrl || '');
  const [saved, setSaved] = useState(false);

  const mountedRef = useRef(true);
  const savedTimerRef = useRef<number | null>(null);
  const updateCheckIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      updateCheckIdRef.current += 1;
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
        savedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setGoogleClientId(oauthConfig.googleClientId);
    setMicrosoftClientId(oauthConfig.microsoftClientId);
    setOauthWorkerUrl(oauthConfig.oauthWorkerUrl || '');
  }, [oauthConfig.googleClientId, oauthConfig.microsoftClientId, oauthConfig.oauthWorkerUrl]);

  const isDesktopApp = isTauriRuntime();
  const runtimeChannel = useMemo(() => getAppRuntimeChannel(), []);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [latestRelease, setLatestRelease] = useState<DesktopReleaseInfo | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const checkDesktopUpdates = async () => {
    if (!isDesktopApp) return;
    const reqId = ++updateCheckIdRef.current;
    setCheckingUpdates(true);
    setUpdateError(null);
    try {
      const info = await fetchLatestDesktopRelease();
      if (!mountedRef.current || reqId !== updateCheckIdRef.current) return;
      setLatestRelease(info);
    } catch (err) {
      if (!mountedRef.current || reqId !== updateCheckIdRef.current) return;
      setUpdateError(
        err instanceof Error ? err.message : 'Impossibile controllare gli aggiornamenti.'
      );
    } finally {
      if (mountedRef.current && reqId === updateCheckIdRef.current) {
        setCheckingUpdates(false);
      }
    }
  };

  useEffect(() => {
    if (!isDesktopApp) return;
    const reqId = ++updateCheckIdRef.current;
    setCheckingUpdates(true);
    fetchLatestDesktopRelease()
      .then((info) => {
        if (mountedRef.current && reqId === updateCheckIdRef.current) {
          setLatestRelease(info);
          setUpdateError(null);
        }
      })
      .catch((err) => {
        if (mountedRef.current && reqId === updateCheckIdRef.current) {
          setUpdateError(
            err instanceof Error ? err.message : 'Impossibile controllare gli aggiornamenti.'
          );
        }
      })
      .finally(() => {
        if (mountedRef.current && reqId === updateCheckIdRef.current) {
          setCheckingUpdates(false);
        }
      });
    return () => {
      updateCheckIdRef.current += 1;
    };
  }, [isDesktopApp]);

  useEffect(() => {
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (!openPrefMenu) return;
      const target = e.target;
      if (
        target instanceof Element &&
        (target.closest('.m3-dropdown-anchor') || target.closest('.settings-model-portal-menu'))
      ) {
        return;
      }
      setOpenPrefMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (openPrefMenu) {
        e.preventDefault();
        e.stopPropagation();
        setOpenPrefMenu(null);
      } else {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    if (openPrefMenu) {
      document.addEventListener('mousedown', onOutside);
      document.addEventListener('touchstart', onOutside);
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [openPrefMenu, onClose]);

  const persistConfig = async () => {
    await onSaveOAuthConfig({
      googleClientId: googleClientId.trim(),
      googleClientSecret: googleClientSecret.trim(),
      microsoftClientId: microsoftClientId.trim(),
      oauthWorkerUrl: oauthWorkerUrl.trim().replace(/\/+$/, ''),
    });
    if (!mountedRef.current) return;
    setSaved(true);
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = window.setTimeout(() => {
      savedTimerRef.current = null;
      if (mountedRef.current) setSaved(false);
    }, 1800);
  };

  const hasNonDefaultPrefs =
    theme !== 'light' ||
    surfaceTintMode !== 'dynamic' ||
    staticSurfaceColor !== 'neutral' ||
    uiFontScale !== 'default' ||
    uiDensity !== 'normal' ||
    defaultNoteFontSize !== DEFAULT_FONT_SIZE ||
    defaultNoteFontFamily !== DEFAULT_FONT_FAMILY ||
    defaultNoteLineHeight !== DEFAULT_LINE_HEIGHT;

  const resetPreferences = () => {
    onChangeTheme('light');
    onChangeSurfaceTintMode('dynamic');
    onChangeStaticSurfaceColor('neutral');
    onChangeUiFontScale('default');
    onChangeUiDensity('normal');
    onChangeDefaultNoteFontSize(DEFAULT_FONT_SIZE);
    onChangeDefaultNoteFontFamily(DEFAULT_FONT_FAMILY);
    onChangeDefaultNoteLineHeight(DEFAULT_LINE_HEIGHT);
  };

  const headerMeta =
    activeTab === 'preferences'
      ? {
          icon: <SlidersHorizontal size={17} />,
          title: 'Impostazioni',
          subtitle: 'Aspetto, tipografia e preferenze di Giornata',
        }
      : activeTab === 'account'
        ? {
            icon: <Cloud size={17} />,
            title: 'Account & Sync',
            subtitle: 'Google Drive, Google Calendar e Microsoft Teams',
          }
        : {
            icon: <Sparkles size={17} />,
            title: 'Assistente AI',
            subtitle: 'Configura Groq e Google Gemini per note e box data',
          };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card settings-modal-card"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky M3 Expressive Top Shell */}
        <div className="settings-modal-top">
          <div className="settings-modal-header">
            <div className="settings-header-lead">
              <span className="settings-header-badge">{headerMeta.icon}</span>
              <div className="settings-header-titles">
                <div className="settings-header-title-row">
                  <h2 className="modal-title" style={{ margin: 0 }}>
                    {headerMeta.title}
                  </h2>
                  <span
                    className={`settings-version-pill ${runtimeChannel === 'Dev' ? 'dev' : ''}`}
                    title={`myLife ${APP_VERSION_LABEL} (${APP_VERSION}) · ${runtimeChannel}`}
                  >
                    {APP_VERSION_LABEL} · {runtimeChannel}
                  </span>
                </div>
                <span className="settings-header-subtitle">{headerMeta.subtitle}</span>
              </div>
            </div>
            <button type="button" className="icon-btn-sm" onClick={onClose} aria-label="Chiudi">
              <X size={16} />
            </button>
          </div>

          <div className="settings-tabs" role="tablist" aria-label="Sezioni impostazioni">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'preferences'}
              className={`settings-tab ${activeTab === 'preferences' ? 'active' : ''}`}
              onClick={() => {
                setOpenPrefMenu(null);
                setActiveTab('preferences');
              }}
            >
              <SlidersHorizontal size={14} />
              Aspetto &amp; Note
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'account'}
              className={`settings-tab ${activeTab === 'account' ? 'active' : ''}`}
              onClick={() => {
                setOpenPrefMenu(null);
                setActiveTab('account');
              }}
            >
              <Cloud size={14} />
              Account &amp; Sync
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'ai'}
              className={`settings-tab ${activeTab === 'ai' ? 'active' : ''}`}
              onClick={() => {
                setOpenPrefMenu(null);
                setActiveTab('ai');
              }}
            >
              <Sparkles size={14} />
              AI
            </button>
          </div>
          <div className="settings-environment-anchor" ref={envMenuRef}>
            {environments.length > 1 && onSelectEnvironment ? (
              <>
                <button
                  type="button"
                  className={`settings-environment-scope interactive ${envMenuOpen ? 'open' : ''}`}
                  aria-haspopup="menu"
                  aria-expanded={envMenuOpen}
                  title="Clicca per cambiare ambiente e modificarne le impostazioni"
                  onClick={() => setEnvMenuOpen((v) => !v)}
                >
                  <span className="settings-environment-icon">
                    <Layers size={17} aria-hidden="true" />
                  </span>
                  <div>
                    <span>Ambiente in modifica</span>
                    <strong>{activeEnvironmentName}</strong>
                  </div>
                  <ChevronDown
                    size={16}
                    className={`settings-environment-chevron m3-dropdown-chevron ${envMenuOpen ? 'open' : ''}`}
                    aria-hidden="true"
                  />
                </button>
                {envMenuOpen && (
                  <div
                    className="m3-dropdown-menu settings-env-dropdown"
                    role="menu"
                    aria-label="Scegli ambiente da modificare"
                  >
                    <div className="m3-dropdown-header">Scegli ambiente</div>
                    {environments.map((env) => {
                      const isCurrent =
                        activeEnvironmentId
                          ? env.id === activeEnvironmentId
                          : env.name === activeEnvironmentName;
                      return (
                        <button
                          key={env.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isCurrent}
                          className={`m3-dropdown-item ${isCurrent ? 'active' : ''}`}
                          onClick={() => {
                            onSelectEnvironment(env.id);
                            setEnvMenuOpen(false);
                          }}
                        >
                          <span className="m3-dropdown-item-main">
                            <Layers size={13} style={{ flexShrink: 0, opacity: isCurrent ? 1 : 0.65 }} />
                            <span>{env.name}</span>
                          </span>
                          {isCurrent && <Check size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <div className="settings-environment-scope">
                <span className="settings-environment-icon">
                  <Layers size={17} aria-hidden="true" />
                </span>
                <div>
                  <span>Ambiente in modifica</span>
                  <strong>{activeEnvironmentName}</strong>
                </div>
              </div>
            )}
          </div>
        </div>

        <div ref={prefSectionRef} className="settings-modal-body">
        {activeTab === 'preferences' ? (
          <>
            <div className="settings-group">
              <div className="settings-group-label">Giornata</div>
              <div className="settings-section-card">
                <div className="settings-row settings-row-date-visibility">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon"><Calendar size={15} /></span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">Date visibili</div>
                      <div className="settings-row-desc">Oggi resta sempre visibile.</div>
                    </div>
                  </div>
                  <M3Select
                    triggerClassName="settings-m3-trigger"
                    label="Date visibili"
                    value={giornataDateVisibility}
                    onChange={onChangeGiornataDateVisibility}
                    options={[
                      { value: 'all', label: 'Tutte le date' },
                      { value: 'notes', label: 'Solo date con note', triggerLabel: 'Solo note' },
                      { value: 'notes-and-events', label: 'Date con note o appuntamenti', triggerLabel: 'Note o eventi' },
                    ]}
                  />
                </div>
              </div>
            </div>

            {/* Built-in Sections Visibility (To-Do, Finanze, Documenti) */}
            {(onToggleHideTodoSection || onToggleHideFinanzeSection || onToggleHideDocumentiSection) && (
              <div className="settings-group">
                <div className="settings-group-label">Sezioni visibili</div>
                <div className="settings-section-card">
                  {onToggleHideTodoSection && (
                    <div className="settings-row">
                      <div className="settings-row-lead">
                        <span className="settings-row-icon">
                          <ListTodo size={15} />
                        </span>
                        <div className="settings-row-info">
                          <div className="settings-row-title">To-Do</div>
                          <div className="settings-row-desc">
                            Mostra la sezione To-Do nella barra laterale
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!hideTodoSection}
                        aria-label="Mostra sezione To-Do"
                        className={`m3-switch ${!hideTodoSection ? 'checked' : ''}`}
                        onClick={() => onToggleHideTodoSection(!hideTodoSection)}
                      >
                        <span className="m3-switch-thumb" />
                      </button>
                    </div>
                  )}

                  {onToggleHideFinanzeSection && (
                    <div className="settings-row">
                      <div className="settings-row-lead">
                        <span className="settings-row-icon">
                          <Landmark size={15} />
                        </span>
                        <div className="settings-row-info">
                          <div className="settings-row-title">Finanze</div>
                          <div className="settings-row-desc">
                            Mostra la sezione Finanze nella barra laterale
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!hideFinanzeSection}
                        aria-label="Mostra sezione Finanze"
                        className={`m3-switch ${!hideFinanzeSection ? 'checked' : ''}`}
                        onClick={() => onToggleHideFinanzeSection(!hideFinanzeSection)}
                      >
                        <span className="m3-switch-thumb" />
                      </button>
                    </div>
                  )}

                  {onToggleHideDocumentiSection && (
                    <div className="settings-row">
                      <div className="settings-row-lead">
                        <span className="settings-row-icon">
                          <FileText size={15} />
                        </span>
                        <div className="settings-row-info">
                          <div className="settings-row-title">Documenti</div>
                          <div className="settings-row-desc">
                            Mostra il lettore PDF Documenti nella barra laterale
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!hideDocumentiSection}
                        aria-label="Mostra sezione Documenti"
                        className={`m3-switch ${!hideDocumentiSection ? 'checked' : ''}`}
                        onClick={() => onToggleHideDocumentiSection(!hideDocumentiSection)}
                      >
                        <span className="m3-switch-thumb" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Theme & UI Font Scale */}
            <div className="settings-group">
              <div className="settings-group-label">Aspetto</div>
              <div className="settings-section-card">
                <div className="settings-row">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon">
                      {theme === 'dark' ? <Moon size={15} /> : <Sun size={15} />}
                    </span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">Tema</div>
                      <div className="settings-row-desc">
                        Scegli tra aspetto chiaro (predefinito) o scuro
                      </div>
                    </div>
                  </div>
                  <div className="settings-segmented" role="radiogroup" aria-label="Tema">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={theme === 'light'}
                      className={`settings-seg-btn ${theme === 'light' ? 'active' : ''}`}
                      onClick={() => onChangeTheme('light')}
                    >
                      <Sun size={13} />
                      Chiaro
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={theme === 'dark'}
                      className={`settings-seg-btn ${theme === 'dark' ? 'active' : ''}`}
                      onClick={() => onChangeTheme('dark')}
                    >
                      <Moon size={13} />
                      Scuro
                    </button>
                  </div>
                </div>

                <div className="settings-row settings-row-surface-color">
                  <div className="settings-row-top">
                    <div className="settings-row-lead">
                      <span className="settings-row-icon">
                        <Palette size={15} />
                      </span>
                      <div className="settings-row-info">
                        <div className="settings-row-title">Colore interfaccia</div>
                        <div className="settings-row-desc">
                          {surfaceTintMode === 'dynamic'
                            ? 'Si adatta automaticamente al colore della sezione attiva'
                            : 'Mantiene fisso il colore scelto per barra superiore e menu'}
                        </div>
                      </div>
                    </div>
                    <div
                      className="settings-segmented"
                      role="radiogroup"
                      aria-label="Modalità colore interfaccia"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={surfaceTintMode === 'dynamic'}
                        className={`settings-seg-btn ${
                          surfaceTintMode === 'dynamic' ? 'active' : ''
                        }`}
                        onClick={() => onChangeSurfaceTintMode('dynamic')}
                      >
                        Adattivo
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={surfaceTintMode === 'static'}
                        className={`settings-seg-btn ${
                          surfaceTintMode === 'static' ? 'active' : ''
                        }`}
                        onClick={() => onChangeSurfaceTintMode('static')}
                      >
                        Fisso
                      </button>
                    </div>
                  </div>

                  {surfaceTintMode === 'static' && (
                    <div
                      className="settings-surface-swatches"
                      role="radiogroup"
                      aria-label="Colore fisso interfaccia"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={staticSurfaceColor === 'neutral'}
                        className={`settings-surface-swatch neutral ${
                          staticSurfaceColor === 'neutral' ? 'active' : ''
                        }`}
                        title="Grigio neutro (classico)"
                        onClick={() => onChangeStaticSurfaceColor('neutral')}
                      >
                        {staticSurfaceColor === 'neutral' && <Check size={12} />}
                      </button>
                      {SECTION_COLOR_LIST.map((pal) => {
                        const isSelected = staticSurfaceColor === pal.key;
                        return (
                          <button
                            key={pal.key}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            className={`settings-surface-swatch ${isSelected ? 'active' : ''}`}
                            style={{ background: pal.dot }}
                            title={pal.label}
                            onClick={() => onChangeStaticSurfaceColor(pal.key)}
                          >
                            {isSelected && <Check size={12} />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="settings-row settings-row-stacked">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon">
                      <Type size={15} />
                    </span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">
                        Dimensione font interfaccia
                        <span className="settings-scope-badge">Solo PC</span>
                      </div>
                      <div className="settings-row-desc">
                        Adatta la grandezza dei testi di menu, barre e liste su PC (su mobile resta sempre Piccolo)
                      </div>
                    </div>
                  </div>
                  <div
                    className="settings-segmented settings-segmented-full"
                    role="radiogroup"
                    aria-label="Dimensione font interfaccia (Solo PC)"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={uiFontScale === 'xsmall'}
                      className={`settings-seg-btn ${uiFontScale === 'xsmall' ? 'active' : ''}`}
                      onClick={() => onChangeUiFontScale('xsmall')}
                    >
                      Molto piccolo
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={uiFontScale === 'small'}
                      className={`settings-seg-btn ${uiFontScale === 'small' ? 'active' : ''}`}
                      onClick={() => onChangeUiFontScale('small')}
                    >
                      Piccolo
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={uiFontScale === 'default'}
                      className={`settings-seg-btn ${uiFontScale === 'default' ? 'active' : ''}`}
                      onClick={() => onChangeUiFontScale('default')}
                    >
                      Predefinito
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={uiFontScale === 'large'}
                      className={`settings-seg-btn ${uiFontScale === 'large' ? 'active' : ''}`}
                      onClick={() => onChangeUiFontScale('large')}
                    >
                      Grande
                    </button>
                  </div>
                </div>

                <div className="settings-row settings-row-stacked">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon">
                      <SlidersHorizontal size={15} />
                    </span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">
                        Compattezza interfaccia
                        <span className="settings-scope-badge">Solo PC</span>
                      </div>
                      <div className="settings-row-desc">
                        Regola spaziature, margini e densità di menu, card e liste su PC (su mobile resta sempre Normale)
                      </div>
                    </div>
                  </div>
                  <div
                    className="settings-segmented settings-segmented-full"
                    role="radiogroup"
                    aria-label="Compattezza interfaccia (Solo PC)"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={uiDensity === 'xcompact'}
                      className={`settings-seg-btn ${uiDensity === 'xcompact' ? 'active' : ''}`}
                      onClick={() => onChangeUiDensity('xcompact')}
                    >
                      Molto stretto
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={uiDensity === 'compact'}
                      className={`settings-seg-btn ${uiDensity === 'compact' ? 'active' : ''}`}
                      onClick={() => onChangeUiDensity('compact')}
                    >
                      Stretto
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={uiDensity === 'normal'}
                      className={`settings-seg-btn ${uiDensity === 'normal' ? 'active' : ''}`}
                      onClick={() => onChangeUiDensity('normal')}
                    >
                      Normale
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={uiDensity === 'comfortable'}
                      className={`settings-seg-btn ${uiDensity === 'comfortable' ? 'active' : ''}`}
                      onClick={() => onChangeUiDensity('comfortable')}
                    >
                      Largo
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Default Environment per Device */}
            {environments.length > 0 && onChangeDefaultEnvironment && (
              <div className="settings-group">
                <div className="settings-group-label">Ambienti all&apos;avvio</div>
                <div className="settings-section-card">
                  <div className="settings-row">
                    <div className="settings-row-lead">
                      <span className="settings-row-icon">
                        <Monitor size={15} />
                      </span>
                      <div className="settings-row-info">
                        <div className="settings-row-title">Ambiente all&apos;avvio su PC</div>
                        <div className="settings-row-desc">
                          Ambiente aperto automaticamente quando accedi da desktop
                        </div>
                      </div>
                    </div>
                    <div className="m3-dropdown-anchor">
                      <button
                        type="button"
                        className={`m3-dropdown-trigger settings-m3-trigger ${
                          openPrefMenu === 'desktopEnv' ? 'open' : ''
                        }`}
                        style={{ minWidth: 152 }}
                        aria-haspopup="listbox"
                        aria-expanded={openPrefMenu === 'desktopEnv'}
                        onClick={() =>
                          setOpenPrefMenu((cur) => (cur === 'desktopEnv' ? null : 'desktopEnv'))
                        }
                      >
                        <span className="m3-select-trigger-label">
                          {environments.find((e) => e.id === defaultDesktopEnvironmentId)?.name ||
                            environments[0]?.name ||
                            'Lavoro'}
                        </span>
                        <ChevronDown
                          size={13}
                          className={`m3-dropdown-chevron ${
                            openPrefMenu === 'desktopEnv' ? 'open' : ''
                          }`}
                        />
                      </button>
                      {openPrefMenu === 'desktopEnv' && (
                        <div
                          className="m3-dropdown-menu right-aligned"
                          role="listbox"
                          aria-label="Ambiente predefinito su PC"
                          style={{ minWidth: 175 }}
                        >
                          {environments.map((env) => {
                            const isSelected = env.id === defaultDesktopEnvironmentId;
                            return (
                              <button
                                key={env.id}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                className={`m3-dropdown-item ${isSelected ? 'active' : ''}`}
                                onClick={() => {
                                  onChangeDefaultEnvironment('desktop', env.id);
                                  setOpenPrefMenu(null);
                                }}
                              >
                                <span className="m3-dropdown-item-main">{env.name}</span>
                                {isSelected && <Check size={12} />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div className="settings-row-lead">
                      <span className="settings-row-icon">
                        <Smartphone size={15} />
                      </span>
                      <div className="settings-row-info">
                        <div className="settings-row-title">Ambiente all&apos;avvio su Mobile</div>
                        <div className="settings-row-desc">
                          Ambiente aperto automaticamente quando accedi da smartphone
                        </div>
                      </div>
                    </div>
                    <div className="m3-dropdown-anchor">
                      <button
                        type="button"
                        className={`m3-dropdown-trigger settings-m3-trigger ${
                          openPrefMenu === 'mobileEnv' ? 'open' : ''
                        }`}
                        style={{ minWidth: 152 }}
                        aria-haspopup="listbox"
                        aria-expanded={openPrefMenu === 'mobileEnv'}
                        onClick={() =>
                          setOpenPrefMenu((cur) => (cur === 'mobileEnv' ? null : 'mobileEnv'))
                        }
                      >
                        <span className="m3-select-trigger-label">
                          {environments.find((e) => e.id === defaultMobileEnvironmentId)?.name ||
                            environments[0]?.name ||
                            'Personale'}
                        </span>
                        <ChevronDown
                          size={13}
                          className={`m3-dropdown-chevron ${
                            openPrefMenu === 'mobileEnv' ? 'open' : ''
                          }`}
                        />
                      </button>
                      {openPrefMenu === 'mobileEnv' && (
                        <div
                          className="m3-dropdown-menu right-aligned"
                          role="listbox"
                          aria-label="Ambiente predefinito su Mobile"
                          style={{ minWidth: 175 }}
                        >
                          {environments.map((env) => {
                            const isSelected = env.id === defaultMobileEnvironmentId;
                            return (
                              <button
                                key={env.id}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                className={`m3-dropdown-item ${isSelected ? 'active' : ''}`}
                                onClick={() => {
                                  onChangeDefaultEnvironment('mobile', env.id);
                                  setOpenPrefMenu(null);
                                }}
                              >
                                <span className="m3-dropdown-item-main">{env.name}</span>
                                {isSelected && <Check size={12} />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="settings-group">
              <div className="settings-group-label">Layout delle note</div>
              <div className="settings-section-card">
                <div className="settings-row">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon"><Type size={15} /></span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">Modalità note e box data</div>
                      <div className="settings-row-desc">Documento A4 con margini e pagine, oppure nota continua a larghezza variabile.</div>
                    </div>
                  </div>
                  <div className="note-layout-options" role="group" aria-label="Modalità note e box data">
                    <button type="button" className={`pill-btn ${noteLayoutMode === 'document' ? 'tonal' : ''}`} aria-pressed={noteLayoutMode === 'document'} onClick={() => onChangeNoteLayoutMode('document')}>Documento</button>
                    <button type="button" className={`pill-btn ${noteLayoutMode === 'note' ? 'tonal' : ''}`} aria-pressed={noteLayoutMode === 'note'} onClick={() => onChangeNoteLayoutMode('note')}>Nota</button>
                  </div>
                </div>
              </div>
            </div>

            {/* Default Note Typography */}
            <div className="settings-group">
              <div className="settings-group-label">Tipografia predefinita</div>
              <div className="settings-section-card">
                <div className="settings-row">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon">
                      <Type size={15} />
                    </span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">Carattere (font) predefinito</div>
                      <div className="settings-row-desc">
                        Stile del carattere applicato di default alle nuove note
                      </div>
                    </div>
                  </div>
                  <div className="m3-dropdown-anchor">
                    <button
                      type="button"
                      className={`m3-dropdown-trigger settings-m3-trigger ${
                        openPrefMenu === 'fontFamily' ? 'open' : ''
                      }`}
                      aria-label="Carattere predefinito delle note"
                      aria-haspopup="listbox"
                      aria-expanded={openPrefMenu === 'fontFamily'}
                      onClick={() =>
                        setOpenPrefMenu((m) => (m === 'fontFamily' ? null : 'fontFamily'))
                      }
                    >
                      <span
                        style={{
                          fontFamily: resolveFontFamilyCss(defaultNoteFontFamily),
                          maxWidth: 130,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {(
                          FONT_FAMILY_OPTIONS.find((o) => o.value === defaultNoteFontFamily) ||
                          FONT_FAMILY_OPTIONS[0]
                        ).label}
                      </span>
                      <ChevronDown
                        size={13}
                        className={`m3-dropdown-chevron ${
                          openPrefMenu === 'fontFamily' ? 'open' : ''
                        }`}
                      />
                    </button>

                    {openPrefMenu === 'fontFamily' && (
                      <div
                        className="m3-dropdown-menu right-aligned"
                        style={{ minWidth: 195 }}
                        role="listbox"
                        aria-label="Carattere predefinito"
                      >
                        <div className="m3-dropdown-header">Carattere</div>
                        <div className="m3-dropdown-scroll" style={{ maxHeight: 220 }}>
                          {FONT_FAMILY_OPTIONS.map((opt) => {
                            const isSelected = defaultNoteFontFamily === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                className={`m3-dropdown-item ${isSelected ? 'active' : ''}`}
                                onClick={() => {
                                  onChangeDefaultNoteFontFamily(opt.value);
                                  setOpenPrefMenu(null);
                                }}
                              >
                                <span className="m3-dropdown-item-main">
                                  <span style={{ fontFamily: opt.cssFamily }}>{opt.label}</span>
                                  {opt.value === DEFAULT_FONT_FAMILY && (
                                    <span className="m3-dropdown-badge">Default</span>
                                  )}
                                </span>
                                {isSelected && <Check size={12} />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon">
                      <Type size={15} />
                    </span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">Dimensione font delle note</div>
                      <div className="settings-row-desc">
                        Dimensione base applicata al testo delle nuove note
                      </div>
                    </div>
                  </div>
                  <div className="m3-dropdown-anchor">
                    <button
                      type="button"
                      className={`m3-dropdown-trigger settings-m3-trigger ${
                        openPrefMenu === 'fontSize' ? 'open' : ''
                      }`}
                      aria-label="Dimensione font predefinito delle note"
                      aria-haspopup="listbox"
                      aria-expanded={openPrefMenu === 'fontSize'}
                      onClick={() =>
                        setOpenPrefMenu((m) => (m === 'fontSize' ? null : 'fontSize'))
                      }
                    >
                      <span>{defaultNoteFontSize} px</span>
                      <ChevronDown
                        size={13}
                        className={`m3-dropdown-chevron ${openPrefMenu === 'fontSize' ? 'open' : ''}`}
                      />
                    </button>

                    {openPrefMenu === 'fontSize' && (
                      <div
                        className="m3-dropdown-menu font-size-menu right-aligned"
                        role="listbox"
                        aria-label="Dimensione font"
                      >
                        <div className="m3-dropdown-header">Dimensione testo</div>
                        <div className="m3-dropdown-scroll" style={{ maxHeight: 220 }}>
                          {FONT_SIZES.map((sz) => {
                            const isSelected = defaultNoteFontSize === sz;
                            return (
                              <button
                                key={sz}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                className={`m3-dropdown-item ${isSelected ? 'active' : ''}`}
                                onClick={() => {
                                  onChangeDefaultNoteFontSize(sz);
                                  setOpenPrefMenu(null);
                                }}
                              >
                                <span className="m3-dropdown-item-main">
                                  <span style={{ fontWeight: 700 }}>{sz} px</span>
                                  {sz === DEFAULT_FONT_SIZE && (
                                    <span className="m3-dropdown-badge">Default</span>
                                  )}
                                </span>
                                {isSelected && <Check size={12} />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon">
                      <AlignJustify size={15} />
                    </span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">Interlinea predefinita delle note</div>
                      <div className="settings-row-desc">
                        Spaziatura tra righe e paragrafi per le nuove note
                      </div>
                    </div>
                  </div>
                  <div className="m3-dropdown-anchor">
                    <button
                      type="button"
                      className={`m3-dropdown-trigger settings-m3-trigger ${
                        openPrefMenu === 'lineHeight' ? 'open' : ''
                      }`}
                      aria-label="Interlinea predefinita delle note"
                      aria-haspopup="listbox"
                      aria-expanded={openPrefMenu === 'lineHeight'}
                      onClick={() =>
                        setOpenPrefMenu((m) => (m === 'lineHeight' ? null : 'lineHeight'))
                      }
                    >
                      <span>
                        {(
                          LINE_HEIGHT_OPTIONS.find((o) => o.value === defaultNoteLineHeight) ||
                          LINE_HEIGHT_OPTIONS[0]
                        ).label}
                      </span>
                      <ChevronDown
                        size={13}
                        className={`m3-dropdown-chevron ${
                          openPrefMenu === 'lineHeight' ? 'open' : ''
                        }`}
                      />
                    </button>

                    {openPrefMenu === 'lineHeight' && (
                      <div
                        className="m3-dropdown-menu line-height-menu right-aligned"
                        role="listbox"
                        aria-label="Opzioni interlinea"
                      >
                        <div className="m3-dropdown-header">Interlinea</div>
                        {LINE_HEIGHT_OPTIONS.map((opt) => {
                          const isSelected = defaultNoteLineHeight === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className={`m3-dropdown-item ${isSelected ? 'active' : ''}`}
                              onClick={() => {
                                onChangeDefaultNoteLineHeight(opt.value);
                                setOpenPrefMenu(null);
                              }}
                            >
                              <span className="m3-dropdown-item-main">
                                <span>{opt.label}</span>
                                <span className="m3-dropdown-badge">{opt.value}</span>
                              </span>
                              {isSelected && <Check size={12} />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div
                  className="settings-note-preview"
                  style={{
                    fontFamily: resolveFontFamilyCss(defaultNoteFontFamily),
                    fontSize: `${defaultNoteFontSize}px`,
                    lineHeight: defaultNoteLineHeight,
                  }}
                >
                  <p style={{ marginBottom: NOTE_GAP_PREVIEW[defaultNoteLineHeight] || '4px' }}>
                    Anteprima del testo delle note con font {defaultNoteFontSize} px e interlinea{' '}
                    {defaultNoteLineHeight}.
                  </p>
                  <p>
                    Le preferenze vengono salvate e sincronizzate automaticamente su tutti i tuoi
                    dispositivi.
                  </p>
                </div>
              </div>
            </div>

            {/* Version & Desktop Updates */}
            <div className="settings-group">
              <div className="settings-group-label">Informazioni</div>
              <div className="settings-section-card">
                <div className="settings-row">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon">
                      <Info size={15} />
                    </span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">Versione dell&apos;applicazione</div>
                      <div className="settings-row-desc">
                        myLife <strong>{APP_VERSION_LABEL}</strong> ({APP_VERSION}) ·{' '}
                        {runtimeChannel === 'Desktop'
                          ? 'App Desktop Windows'
                          : runtimeChannel === 'Dev'
                            ? 'Web App (Anteprima Dev)'
                            : 'Web App'}
                      </div>
                    </div>
                  </div>
                  {isDesktopApp && (
                    <button
                      type="button"
                      className="pill-btn tonal"
                      onClick={checkDesktopUpdates}
                      disabled={checkingUpdates}
                    >
                      <RefreshCw size={12} className={checkingUpdates ? 'spin' : ''} />
                      {checkingUpdates ? 'Controllo...' : 'Controlla aggiornamenti'}
                    </button>
                  )}
                </div>

                {isDesktopApp && (
                  <>
                    {updateError && (
                      <div className="error-banner" style={{ margin: '0 0 10px', fontSize: 12 }}>
                        {updateError}
                      </div>
                    )}

                    {latestRelease && latestRelease.isNewer ? (
                      <div className="settings-update-banner">
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                          Nuova versione disponibile: {latestRelease.versionLabel}
                          {latestRelease.name && latestRelease.name !== latestRelease.tagName
                            ? ` — ${latestRelease.name}`
                            : ''}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          Scarica l&apos;installer aggiornato e avvialo per aggiornare myLife Desktop
                          mantenendo tutte le note e impostazioni locali.
                        </div>
                        <div className="settings-update-actions">
                          {latestRelease.exeInstallerUrl && (
                            <button
                              type="button"
                              className="pill-btn primary"
                              onClick={() => backend.openExternalUrl(latestRelease.exeInstallerUrl!)}
                            >
                              <Download size={13} />
                              Scarica installer .exe
                            </button>
                          )}
                          {latestRelease.msiInstallerUrl && (
                            <button
                              type="button"
                              className="pill-btn tonal"
                              onClick={() => backend.openExternalUrl(latestRelease.msiInstallerUrl!)}
                            >
                              <Download size={13} />
                              Scarica installer .msi
                            </button>
                          )}
                          {latestRelease.portableExeUrl && (
                            <button
                              type="button"
                              className="pill-btn"
                              onClick={() => backend.openExternalUrl(latestRelease.portableExeUrl!)}
                            >
                              <Download size={13} />
                              .exe portatile
                            </button>
                          )}
                          <button
                            type="button"
                            className="pill-btn"
                            onClick={() => backend.openExternalUrl(latestRelease.htmlUrl)}
                          >
                            <ExternalLink size={12} />
                            Pagina Release
                          </button>
                        </div>
                      </div>
                    ) : latestRelease && !latestRelease.isNewer ? (
                      <div className="settings-update-banner up-to-date">
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            flexWrap: 'wrap',
                          }}
                        >
                          <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                            Stai usando l&apos;ultima versione disponibile ({latestRelease.versionLabel}).
                          </span>
                          <button
                            type="button"
                            className="pill-btn"
                            onClick={() => backend.openExternalUrl(APP_ALL_RELEASES_URL)}
                          >
                            <ExternalLink size={12} />
                            Tutte le release
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </div>

            {hasNonDefaultPrefs && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="pill-btn" onClick={resetPreferences}>
                  <RotateCcw size={13} />
                  Ripristina valori predefiniti
                </button>
              </div>
            )}
          </>
        ) : activeTab === 'account' ? (
          <>
            {error && <div className="error-banner" style={{ margin: 0 }}>{error}</div>}

            {/* Google Account (Drive + Calendar) */}
            <div className="settings-group">
              <div className="settings-group-label">Google Drive &amp; Calendar</div>
              <div className="settings-section-card">
                <div className="settings-row">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon">
                      <Calendar size={15} />
                    </span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">Google (Drive + Calendar)</div>
                      <div className="settings-row-desc">
                        {auth.google.connected
                          ? `${auth.google.name || 'Connesso'} (${auth.google.email || 'Account Google'})`
                          : 'Sincronizza le note su Google Drive e importa Google Calendar'}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    {auth.google.connected ? (
                      <>
                        <button
                          type="button"
                          className="pill-btn tonal"
                          onClick={onSyncNow}
                          disabled={syncState === 'syncing'}
                        >
                          <RefreshCw size={12} className={syncState === 'syncing' ? 'spin' : ''} />
                          {syncState === 'syncing' ? 'Sync...' : 'Sync Drive'}
                        </button>
                        <button
                          type="button"
                          className="pill-btn"
                          onClick={() => onLogout('google')}
                          title="Disconnetti Google"
                        >
                          <LogOut size={12} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="pill-btn primary"
                        disabled={loadingProvider !== null}
                        onClick={async () => {
                          await persistConfig();
                          await onLoginGoogle();
                        }}
                      >
                        <Cloud size={13} />
                        {loadingProvider === 'google' ? 'Attesa browser...' : 'Accedi Google'}
                      </button>
                    )}
                  </div>
                </div>

                {auth.google.connected && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 6,
                      paddingBottom: 12,
                      paddingLeft: 44,
                    }}
                  >
                    <span className="settings-diag-chip">
                      Rete: <strong>{online ? 'Online' : 'Offline'}</strong>
                    </span>
                    <span className="settings-diag-chip">
                      Coda locale:{' '}
                      <strong>
                        {pendingSyncSummary && pendingSyncSummary.total > 0
                          ? `${pendingSyncSummary.total} ${pendingSyncSummary.total === 1 ? 'modifica in attesa' : 'modifiche in attesa'}`
                          : 'Tutto sincronizzato'}
                      </strong>
                    </span>
                    {(lastSyncedFullLabel || lastSyncedLabel) && (
                      <span className="settings-diag-chip">
                        Ultimo sync: <strong>{lastSyncedFullLabel || lastSyncedLabel}</strong>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {auth.google.connected && onChangeGoogleCalendars && (
              <div className="settings-group">
                <div className="settings-group-label">
                  Calendari · Ambiente «{activeEnvironmentName}»
                </div>
                <div className="gcal-selector-card" style={{ borderRadius: 20, padding: '14px 16px' }}>
                  <div className="gcal-selector-head">
                    <div>
                      <div className="gcal-selector-title">
                        <Calendar size={13} />
                        Calendari Google importati
                      </div>
                      <div className="gcal-selector-desc">
                        Scegli quali calendari mostrare nell&apos;ambiente «{activeEnvironmentName}»
                      </div>
                    </div>
                    {onRefreshGoogleCalendars && (
                      <button
                        type="button"
                        className="icon-btn-sm"
                        title="Aggiorna elenco calendari Google"
                        disabled={loadingGoogleCalendars}
                        onClick={() => onRefreshGoogleCalendars()}
                      >
                        <RefreshCw size={13} className={loadingGoogleCalendars ? 'spin' : ''} />
                      </button>
                    )}
                  </div>

                  {loadingGoogleCalendars && availableGoogleCalendars.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 2px' }}>
                      Caricamento calendari Google...
                    </div>
                  ) : availableGoogleCalendars.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 2px' }}>
                      Nessun calendario trovato. Clicca il pulsante aggiorna qui sopra.
                    </div>
                  ) : (
                    <div className="gcal-selector-list">
                      {availableGoogleCalendars.map((cal) => {
                        const matchesCal = (c: SelectedGoogleCalendar) =>
                          c.id === cal.id || (Boolean(cal.primary) && c.id === 'primary');
                        const isEnabled = selectedGoogleCalendars.some(matchesCal);
                        const toggleCal = () => {
                          if (isEnabled) {
                            onChangeGoogleCalendars(
                              selectedGoogleCalendars.filter((c) => !matchesCal(c))
                            );
                          } else {
                            onChangeGoogleCalendars([
                              ...selectedGoogleCalendars.filter((c) => !matchesCal(c)),
                              { id: cal.id, provider: 'google' },
                            ]);
                          }
                        };
                        return (
                          <div
                            key={cal.id}
                            className={`gcal-selector-row ${isEnabled ? 'enabled' : ''}`}
                          >
                            <button
                              type="button"
                              className="gcal-selector-main"
                              onClick={toggleCal}
                              aria-pressed={isEnabled}
                            >
                              <span className={`link-sync-check ${isEnabled ? 'checked' : ''}`}>
                                {isEnabled && <Check size={11} strokeWidth={3} />}
                              </span>
                              <span
                                className="section-dot"
                                style={{
                                  background: cal.backgroundColor || 'var(--accent)',
                                  width: 9,
                                  height: 9,
                                }}
                              />
                              <span className="gcal-selector-name">{cal.summary}</span>
                              {cal.primary && <span className="m3-dropdown-badge">Principale</span>}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Microsoft Teams Account */}
            <div className="settings-group">
              <div className="settings-group-label">Microsoft 365</div>
              <div className="settings-section-card">
                <div className="settings-row">
                  <div className="settings-row-lead">
                    <span className="settings-row-icon">
                      <Video size={15} />
                    </span>
                    <div className="settings-row-info">
                      <div className="settings-row-title">Microsoft Teams (Graph API OAuth)</div>
                      <div className="settings-row-desc">
                        {auth.microsoft.connected
                          ? `${auth.microsoft.name || 'Connesso'} (${auth.microsoft.email || 'Account Microsoft'})`
                          : 'Importa direttamente le riunioni Teams dal tuo calendario Microsoft 365'}
                      </div>
                    </div>
                  </div>
                  <div style={{ flexShrink: 0 }}>
                    {auth.microsoft.connected ? (
                      <button
                        type="button"
                        className="pill-btn"
                        onClick={() => onLogout('microsoft')}
                        title="Disconnetti Microsoft Teams"
                      >
                        <LogOut size={12} /> Disconnetti
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="pill-btn tonal"
                        disabled={loadingProvider !== null}
                        onClick={async () => {
                          await persistConfig();
                          await onLoginMicrosoft();
                        }}
                      >
                        {loadingProvider === 'microsoft' ? 'Attesa browser...' : 'Collega Teams'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Advanced OAuth Configuration */}
            <details className="settings-disclosure">
              <summary>
                <span>Impostazioni avanzate OAuth (Google / Microsoft Azure)</span>
                <ChevronDown size={15} className="settings-disclosure-chevron" />
              </summary>
              <div className="settings-disclosure-body">
                <div className="field-group">
                  <label className="field-label">Google OAuth Client ID</label>
                  <input
                    className="text-input"
                    placeholder="123456789-xxxx.apps.googleusercontent.com"
                    value={googleClientId}
                    onChange={(e) => setGoogleClientId(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Cloudflare Worker URL (login Google permanente)</label>
                  <input
                    className="text-input"
                    placeholder="https://giorno-oauth-worker.tuo-subdominio.workers.dev"
                    value={oauthWorkerUrl}
                    onChange={(e) => setOauthWorkerUrl(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Microsoft Azure App Client ID (per Teams)</label>
                  <input
                    className="text-input"
                    placeholder="00000000-0000-0000-0000-000000000000"
                    value={microsoftClientId}
                    onChange={(e) => setMicrosoftClientId(e.target.value)}
                  />
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', wordBreak: 'break-all' }}>
                    Redirect URI:{' '}
                    <code>
                      {typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)
                        ? `${window.location.origin}${window.location.pathname}`
                        : 'http://127.0.0.1:14285/callback'}
                    </code>
                  </span>
                  <button
                    type="button"
                    className="pill-btn tonal"
                    onClick={persistConfig}
                    style={{ flexShrink: 0 }}
                  >
                    {saved ? 'Salvato!' : 'Salva'}
                  </button>
                </div>
              </div>
            </details>
          </>
        ) : (
          <AiSettingsPanel />
        )}
        </div>
      </div>
    </div>
  );
};

/* ==================== CONFIRM MODAL ==================== */
interface ConfirmModalProps {
  title: string;
  message: string;
  confirmLabel?: string;
  secondaryLabel?: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
  onSecondary?: () => void | Promise<void>;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  title,
  message,
  confirmLabel = 'Conferma',
  secondaryLabel,
  danger = true,
  onCancel,
  onConfirm,
  onSecondary,
}) => {
  const runningRef = useRef(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = () => { if (!runningRef.current) onCancel(); };
  const run = async (action: () => void | Promise<void>) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setError(null);
    try {
      await action();
      onCancel();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure || 'Operazione non riuscita.'));
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        if (!runningRef.current) onCancel();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="modal-overlay" onClick={cancel}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 460 }}
      >
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="icon-btn-sm" aria-label="Chiudi" disabled={running} onClick={cancel}>
            <X size={16} />
          </button>
        </div>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          {message}
        </p>
        {error && <p role="alert" style={{ color: 'var(--danger)', fontSize: 13 }}>{error}</p>}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            flexWrap: 'wrap',
            gap: 8,
            marginTop: 6,
          }}
        >
          <button type="button" className="pill-btn" disabled={running} onClick={cancel}>
            Annulla
          </button>
          {secondaryLabel && onSecondary && (
            <button
              type="button"
              className="pill-btn tonal"
              disabled={running}
              onClick={() => void run(onSecondary)}
            >
              {secondaryLabel}
            </button>
          )}
          <button
            type="button"
            className="pill-btn primary"
            style={danger ? { background: 'var(--danger)', color: '#fff' } : undefined}
            disabled={running}
            onClick={() => void run(onConfirm)}
          >
            {running ? 'Operazione in corso…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
