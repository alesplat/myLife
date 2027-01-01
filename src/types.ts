import type { NoteHeadingStyle, NoteLayoutMode } from './utils/noteOutline';
import type { SyncedAiPreferences } from './services/aiPreferences';
import type { FinanzeWorkbookData } from './utils/finanzeEngine';
import type { DocumentiSyncedData } from './utils/documentiEngine';

export type SectionColorKey =
  | 'sage'
  | 'blue'
  | 'terracotta'
  | 'lavender'
  | 'ochre'
  | 'rose'
  | 'teal'
  | 'coral'
  | 'amber'
  | 'indigo'
  | 'emerald'
  | 'plum'
  | 'slate'
  | 'sky'
  | 'crimson'
  | 'berry'
  | 'violet'
  | 'cobalt'
  | 'cyan'
  | 'mint'
  | 'olive'
  | 'gold'
  | 'peach'
  | 'espresso';

export type SectionSortMode = 'manual' | 'name-asc' | 'name-desc' | 'created-asc' | 'created-desc';
export type NoteSortMode = 'manual' | 'name-asc' | 'name-desc' | 'created-asc' | 'created-desc';

export type Granularity = 'month' | 'week' | 'day';
export type ThemeMode = 'light' | 'dark';

export interface Section {
  id: string;
  name: string;
  color: SectionColorKey;
  isDefault: boolean;
  sortOrder: number;
  /** Environment ID this section belongs to (undefined defaults to 'env_lavoro') */
  environmentId?: string;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
  deletedAt?: string | null;
}

export interface CalendarEvent {
  id: string;
  provider: 'google' | 'teams';
  title: string;
  dateIso: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  joinUrl?: string | null;
  organizer?: string | null;
  attendees: string[];
  optionalAttendees?: string[];
  calendarId?: string;
  calendarName?: string;
  calendarColor?: string;
}

export type TodoStatus = 'todo' | 'in_progress' | 'done';
export type TodoPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface Note {
  id: string;
  sectionId: string;
  /** Environment ID for Giornata notes (undefined defaults to 'env_lavoro') */
  environmentId?: string;
  dateIso: string; // YYYY-MM-DD
  title: string;
  contentHtml: string;
  linkedEvent?: CalendarEvent | null;
  sortOrder?: number;
  syncGroupId?: string | null;
  /** Pinned at the top of custom sections (ignored in Giornata) */
  pinned?: boolean;
  /** Per-note base typography captured at creation (prevents Settings changes from retroactively altering existing notes) */
  defaultFontSize?: number | null;
  defaultFontFamily?: string | null;
  defaultLineHeight?: string | null;
  /** Optional workflow column in the To-Do board ('todo' | 'in_progress' | 'done') */
  todoStatus?: TodoStatus | null;
  /** Optional due date (YYYY-MM-DD) for To-Do boxes */
  todoDueDate?: string | null;
  /** Priority level for To-Do boxes (defaults to 'medium') */
  todoPriority?: TodoPriority | null;
  /** Optional topic bucket for To-Do boxes (null/undefined = no bucket) */
  todoBucket?: string | null;
  /** True when the box was created from the To-Do board (renders with To-Do card UI in Giornata too) */
  createdInTodo?: boolean;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
  deletedAt?: string | null;
  /** Retained after explicit restore so older copies cannot undo the calendar cancellation. */
  calendarCancelledAt?: string | null;
}

export interface OAuthConfig {
  googleClientId: string;
  googleClientSecret: string;
  microsoftClientId: string;
  oauthWorkerUrl?: string;
}

export interface ProviderAccount {
  connected: boolean;
  email?: string | null;
  name?: string | null;
  avatarUrl?: string | null;
}

export interface AuthStatus {
  google: ProviderAccount;
  microsoft: ProviderAccount;
}

export interface SyncResult {
  syncedAt: string;
  sectionsCount: number;
  notesCount: number;
  driveFileId: string;
  remoteModifiedTime?: string | null;
}

export interface EventTimeOverride {
  startTime: string;
  endTime: string;
}

export interface GoogleCalendarInfo {
  id: string;
  summary: string;
  primary?: boolean;
  backgroundColor?: string;
}

export interface SelectedGoogleCalendar {
  id: string;
  provider: 'google' | 'teams';
}

export type UiFontScale = 'xsmall' | 'small' | 'default' | 'large';
export type UiDensity = 'xcompact' | 'compact' | 'normal' | 'comfortable';
export type SurfaceTintMode = 'dynamic' | 'static';
export type StaticSurfaceColor = 'neutral' | SectionColorKey;

export type GiornataDateVisibility = 'all' | 'notes' | 'notes-and-events';

export type EnvironmentPreferences = Pick<UiSettings,
  'theme' | 'surfaceTintMode' | 'staticSurfaceColor' | 'uiFontScale' | 'uiDensity' |
  'defaultNoteFontSize' | 'defaultNoteFontFamily' | 'defaultNoteLineHeight' | 'sectionSortMode' |
  'hideGiornataDaysWithoutNotes'
> & {
  noteLayoutMode?: NoteLayoutMode;
  noteHeadingStyles?: NoteHeadingStyle[];
  giornataColor?: SectionColorKey;
  todoColor?: SectionColorKey;
  finanzeColor?: SectionColorKey;
  documentiColor?: SectionColorKey;
  hideTodoSection?: boolean;
  hideFinanzeSection?: boolean;
  hideDocumentiSection?: boolean;
  todoBuckets?: string[];
  includeGiornataCalendarOnlyDays?: boolean;
};

export interface WorkspaceEnvironment {
  id: string;
  name: string;
  preferences?: Partial<EnvironmentPreferences>;
  preferencesUpdatedAt?: string;
  /** Google calendars imported in this environment (when undefined on default env, uses global googleCalendars) */
  googleCalendars?: SelectedGoogleCalendar[];
  /** Whether direct Microsoft Teams OAuth events are included in this environment */
  includeTeams?: boolean;
  /** Calendar event IDs hidden/deleted in this environment only */
  hiddenEventIds?: string[];
  /** Local event title overrides scoped to this environment */
  eventTitleOverrides?: Record<string, string>;
  /** Local event time overrides scoped to this environment */
  eventTimeOverrides?: Record<string, EventTimeOverride>;
}

export interface UiSettings {
  updatedAt: string;
  hideGiornataDaysWithoutNotes: boolean;
  aiPreferences?: SyncedAiPreferences;
  finanzeData?: FinanzeWorkbookData;
  documentiData?: DocumentiSyncedData;
  theme: ThemeMode;
  surfaceTintMode?: SurfaceTintMode;
  staticSurfaceColor?: StaticSurfaceColor;
  uiFontScale: UiFontScale;
  uiDensity?: UiDensity;
  defaultNoteFontSize: number;
  defaultNoteFontFamily: string;
  defaultNoteLineHeight: string;
  sectionSortMode: SectionSortMode;
  noteSortModesBySection: Record<string, NoteSortMode>;
  sidebarWidth: number;
  notesColWidth: number;
  eventTitleOverrides: Record<string, string>;
  eventTimeOverrides: Record<string, EventTimeOverride>;
  hiddenEventIds: string[];
  googleCalendars: SelectedGoogleCalendar[];
  environments: WorkspaceEnvironment[];
  activeEnvironmentId: string;
  defaultDesktopEnvironmentId?: string;
  defaultMobileEnvironmentId?: string;
}
