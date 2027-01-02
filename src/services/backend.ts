import { migrateGoogleEventIdentities } from '../utils/googleEventIdentity';
import type { CalendarEventLookup } from '../utils/calendarCancellation';
import { SECTION_PALETTES } from '../theme';
import { invoke } from '@tauri-apps/api/core';
import { format } from 'date-fns';
import type {
  AuthStatus,
  CalendarEvent,
  EventTimeOverride,
  GoogleCalendarInfo,
  Note,
  NoteSortMode,
  OAuthConfig,
  Section,
  SectionSortMode,
  SelectedGoogleCalendar,
  StaticSurfaceColor,
  SyncResult,
  ThemeMode,
  UiSettings,
  EnvironmentPreferences,
  WorkspaceEnvironment,
} from '../types';
import {
  DRIVE_SYNC_FILENAME,
  DriveSyncError,
  clearGoogleCalendarMetaCache,
  clearStoredWebToken,
  ensureFreshGoogleToken,
  getStoredWebSession,
  isAuthExpiredError,
  isDevWebChannel,
  webStoragePrefix,
  assertWebAccountContext,
  isGoogleTokenNearExpiry,
  preloadGoogleIdentityServices,
  probeOAuthWorker,
  webCheckRemoteDriveModifiedTime,
  webFetchCalendarEventsWithMeta,
  webCheckCalendarCancellations,
  webListGoogleCalendars,
  webListGoogleDriveFolders,
  webCreateGoogleDriveFolder,
  webUploadPdfToGoogleDrive,
  webUploadAppDataPdf,
  webDownloadAppDataPdf,
  webDeleteAppDataPdf,
  webLoginGoogle,
  webLoginMicrosoft,
  webReconnectGoogleInteractive,
  webSyncGoogleDrive,
  type CalendarFetchResult,
  type DriveSyncMode,
  type GoogleDriveFolder,
  type GoogleDriveUploadResult,
  type NoteSyncBase,
} from './webOAuth';
import {
  AI_CONFIG_UPDATED_EVENT,
  normalizeSyncedAiPreferences,
  readLegacyAiPreferences,
  readLocalAiKeys,
  saveLocalAiKeys,
} from './aiPreferences';
import {
  computeSyncedNotePatches,
  normalizeHtmlForEditorCompare,
  reconcileSyncedNotes,
  remapDateBlockLinks,
} from '../utils/dateBlockSync';
import { normalizeFinanzeData } from '../utils/finanzeEngine';
import { drivePdfArchiveName, normalizeDocumentiData, type DocumentiSavedDocumentMeta, type DocumentiSyncedData } from '../utils/documentiEngine';
import { clearAllDocumentPdfBytes, listPendingDocumentPdfs, markDocumentPdfUploaded, queueDocumentPdfDeletion, markDocumentPdfDeleted } from '../utils/documentiPdfStorage';

import { createWebNoteStore } from './webNoteStore';
import { clearAttachmentCache } from './noteAttachments';
import { createId } from '../utils/createId';
import { recoverNoteAfterRemotePurge } from './noteRevisions';

export {
  DRIVE_SYNC_FILENAME,
  DriveSyncError,
  isAuthExpiredError,
  isDevWebChannel,
  webStoragePrefix,
  assertWebAccountContext,
  preloadGoogleIdentityServices,
  type CalendarFetchResult,
  type DriveSyncMode,
  type GoogleDriveFolder,
  type GoogleDriveUploadResult,
};

export interface PendingSyncSummary {
  notesCount: number;
  sectionsCount: number;
  purgedCount: number;
  hasUiChanges: boolean;
  total: number;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

let desktopDrivePending = false;

async function invokeDrive<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    const message = String(error);
    const temporary = /^MYLIFE_DRIVE_TEMPORARY:(\d+)$/.exec(message);
    if (temporary) {
      throw new DriveSyncError(
        'temporary',
        'Google Drive è temporaneamente indisponibile. La sincronizzazione riprenderà automaticamente.',
        Number(temporary[1])
      );
    }
    if (message === 'MYLIFE_DRIVE_PERMISSION') {
      throw new DriveSyncError('permission', 'Autorizzazione Google Drive mancante. Consenti l’accesso a Drive per sincronizzare.');
    }
    throw error;
  }
}

let tauriWriteQueue: Promise<unknown> = Promise.resolve();

function enqueueTauriWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = tauriWriteQueue.then(task, task);
  tauriWriteQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

const STORAGE_PREFIX = webStoragePrefix;

const LS_SECTIONS = `${STORAGE_PREFIX}sections_v1`;
const LS_NOTES = `${STORAGE_PREFIX}notes_v1`;
const LS_OAUTH_CFG = 'giorno_oauth_cfg_v1';
const LS_PURGED = `${STORAGE_PREFIX}purged_ids_v1`;
const LS_UI_SETTINGS = `${STORAGE_PREFIX}ui_settings_v1`;
const LS_DIRTY_SYNC = `${STORAGE_PREFIX}dirty_sync_v1`;
const LS_LAST_SYNCED_AT = `${STORAGE_PREFIX}last_synced_at_v1`;
const LS_THEME = `${STORAGE_PREFIX}theme`;
const LS_SECTION_SORT = `${STORAGE_PREFIX}section_sort_mode`;
const LS_NOTE_SORT_MODES = `${STORAGE_PREFIX}note_sort_modes_v1`;
const LS_SIDEBAR_WIDTH = `${STORAGE_PREFIX}sidebar_width`;
const LS_NOTES_COL_WIDTH = `${STORAGE_PREFIX}notes_col_width`;
const LS_EVENT_TITLE_OVERRIDES = `${STORAGE_PREFIX}event_title_overrides`;
const LS_EVENT_TIME_OVERRIDES = `${STORAGE_PREFIX}event_time_overrides`;
export const LS_OFFLINE_OK = `${STORAGE_PREFIX}offline_ok`;

let lastIssuedTimestampMs = 0;

/**
 * Generates a strictly monotonic ISO-8601 UTC timestamp guaranteed to be greater than
 * Date.now(), any previously issued local timestamp, and any existing item timestamps.
 * Prevents cross-device clock skew or same-millisecond edits from ever reverting content.
 */
export function nextUpdatedAt(...previousIsos: Array<string | null | undefined>): string {
  let candidate = Math.max(Date.now(), lastIssuedTimestampMs + 1);
  for (const iso of previousIsos) {
    if (!iso) continue;
    const parsed = Date.parse(iso);
    if (!Number.isNaN(parsed) && parsed >= candidate) {
      candidate = parsed + 1;
    }
  }
  lastIssuedTimestampMs = candidate;
  return new Date(candidate).toISOString();
}

export interface PurgedIdsStore {
  sections: string[];
  notes: string[];
}

interface DirtyRevisionsStore {
  sections: Record<string, number>;
  notes: Record<string, number>;
  purgedSections: Record<string, number>;
  purgedNotes: Record<string, number>;
  uiSettingsRev: number;
}

function emptyDirtyStore(): DirtyRevisionsStore {
  return {
    sections: {},
    notes: {},
    purgedSections: {},
    purgedNotes: {},
    uiSettingsRev: 0,
  };
}

function todayIso(): string {
  return format(new Date(), 'yyyy-MM-dd');
}

const DEFAULT_SEED_EPOCH = '1970-01-01T00:00:00.000Z';

function getDefaultBrowserSeed(): { sections: Section[]; notes: Note[] } {
  const now = nextUpdatedAt();
  const today = todayIso();
  const sections: Section[] = [
    {
      id: 'giornata',
      name: 'Giornata',
      color: 'slate',
      isDefault: true,
      sortOrder: 0,
      createdAt: DEFAULT_SEED_EPOCH,
      updatedAt: DEFAULT_SEED_EPOCH,
    },
    {
      id: 'progetto-alpha',
      name: 'Progetto Alpha',
      color: 'blue',
      isDefault: false,
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'clienti',
      name: 'Clienti',
      color: 'terracotta',
      isDefault: false,
      sortOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const notes: Note[] = [
    {
      id: 'note-welcome-teams',
      sectionId: 'giornata',
      dateIso: today,
      title: 'Benvenuto in myLife',
      contentHtml:
        '<p><strong>La tua giornata lavorativa in ordine</strong></p><p>Usa la barra qui sopra per formattare il testo in <strong>grassetto</strong>, <em>corsivo</em>, <u>sottolineato</u> o <s>barrato</s>.</p><p><strong>Primi passi</strong></p><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Installa myLife come app desktop da Edge o Chrome</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Collega Google Drive &amp; Calendar dalle Impostazioni</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Crea la tua prima sezione personalizzata</p></div></li></ul>',
      linkedEvent: null,
      createdAt: now,
      updatedAt: now,
    },
  ];
  return { sections, notes };
}

function buildCleanDefaultUiSettings(): UiSettings {
  return {
    updatedAt: DEFAULT_SEED_EPOCH,
    hideGiornataDaysWithoutNotes: false,
    theme: 'light',
    surfaceTintMode: 'dynamic',
    staticSurfaceColor: 'neutral',
    uiFontScale: 'default',
    uiDensity: 'normal',
    defaultNoteFontSize: 13,
    defaultNoteFontFamily: 'default',
    defaultNoteLineHeight: '1.2',
    sectionSortMode: 'manual',
    noteSortModesBySection: {},
    sidebarWidth: 196,
    notesColWidth: 266,
    eventTitleOverrides: {},
    eventTimeOverrides: {},
    hiddenEventIds: [],
    googleCalendars: [{ id: 'primary', provider: 'google' }],
    environments: DEFAULT_ENVIRONMENTS.map((e) => ({ ...e })),
    activeEnvironmentId: DEFAULT_ENVIRONMENT_ID,
  };
}

function readOptionalUiPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function buildDefaultUiSettings(): UiSettings {
  let theme: ThemeMode = 'light';
  let sectionSortMode: SectionSortMode = 'manual';
  let noteSortModesBySection: Record<string, NoteSortMode> = {};
  let sidebarWidth = 196;
  let notesColWidth = 266;
  let eventTitleOverrides: Record<string, string> = {};
  let eventTimeOverrides: Record<string, EventTimeOverride> = {};

  if (typeof window !== 'undefined') {
    if (readOptionalUiPreference(LS_THEME) === 'dark') theme = 'dark';
    const savedSecSort = readOptionalUiPreference(LS_SECTION_SORT);
    if (
      savedSecSort === 'name-asc' ||
      savedSecSort === 'name-desc' ||
      savedSecSort === 'created-asc' ||
      savedSecSort === 'created-desc'
    ) {
      sectionSortMode = savedSecSort;
    }
    try {
      const rawNoteSorts = readOptionalUiPreference(LS_NOTE_SORT_MODES);
      if (rawNoteSorts) noteSortModesBySection = JSON.parse(rawNoteSorts);
    } catch {
      // ignore
    }
    const sw = Number(readOptionalUiPreference(LS_SIDEBAR_WIDTH));
    if (Number.isFinite(sw) && sw >= 150 && sw <= 360) sidebarWidth = sw;
    const nw = Number(readOptionalUiPreference(LS_NOTES_COL_WIDTH));
    if (Number.isFinite(nw) && nw >= 200 && nw <= 480) notesColWidth = nw;
    try {
      const rawTitles = readOptionalUiPreference(LS_EVENT_TITLE_OVERRIDES);
      if (rawTitles) eventTitleOverrides = JSON.parse(rawTitles);
    } catch {
      // ignore
    }
    try {
      const rawTimes = readOptionalUiPreference(LS_EVENT_TIME_OVERRIDES);
      if (rawTimes) eventTimeOverrides = JSON.parse(rawTimes);
    } catch {
      // ignore
    }
  }

  return {
    ...buildCleanDefaultUiSettings(),
    theme,
    sectionSortMode,
    noteSortModesBySection,
    sidebarWidth,
    notesColWidth,
    eventTitleOverrides,
    eventTimeOverrides,
  };
}

export const DEFAULT_ENVIRONMENT_ID = 'env_lavoro';

export const DEFAULT_ENVIRONMENTS: WorkspaceEnvironment[] = [
  { id: 'env_lavoro', name: 'Lavoro', includeTeams: true },
  { id: 'env_casa', name: 'Casa', googleCalendars: [], includeTeams: false },
];

export function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth <= 768;
}

export function resolveDefaultEnvironmentId(
  environments: WorkspaceEnvironment[],
  preferredId: string | undefined,
  isMobile: boolean
): string {
  const list = environments.length > 0 ? environments : DEFAULT_ENVIRONMENTS;
  if (preferredId && list.some((e) => e.id === preferredId)) {
    return preferredId;
  }
  if (isMobile) {
    const personal =
      list.find((e) => /personale|personal|casa/i.test(e.name)) ||
      list.find((e) => e.id === 'env_casa') ||
      (list.length > 1 ? list[1] : list[0]);
    return personal.id;
  }
  const work =
    list.find((e) => /lavoro|work/i.test(e.name)) ||
    list.find((e) => e.id === DEFAULT_ENVIRONMENT_ID) ||
    list[0];
  return work.id;
}

function normalizeEnvironmentPreferences(raw: Partial<EnvironmentPreferences>): Partial<EnvironmentPreferences> {
  const values: Partial<EnvironmentPreferences> = {};
  if (raw.noteLayoutMode === 'document' || raw.noteLayoutMode === 'note') {
    values.noteLayoutMode = raw.noteLayoutMode;
  }
  if (typeof raw.hideGiornataDaysWithoutNotes === 'boolean') {
    values.hideGiornataDaysWithoutNotes = raw.hideGiornataDaysWithoutNotes;
  }
  if (typeof raw.includeGiornataCalendarOnlyDays === 'boolean') {
    values.includeGiornataCalendarOnlyDays = raw.includeGiornataCalendarOnlyDays;
  }
  if (raw.theme === 'light' || raw.theme === 'dark') values.theme = raw.theme;
  if (raw.surfaceTintMode === 'static' || raw.surfaceTintMode === 'dynamic') values.surfaceTintMode = raw.surfaceTintMode;
  if (raw.staticSurfaceColor === 'neutral' || (raw.staticSurfaceColor &&
      Object.prototype.hasOwnProperty.call(SECTION_PALETTES, raw.staticSurfaceColor))) {
    values.staticSurfaceColor = raw.staticSurfaceColor;
  }
  if (raw.giornataColor && Object.prototype.hasOwnProperty.call(SECTION_PALETTES, raw.giornataColor)) {
    values.giornataColor = raw.giornataColor;
  }
  if (raw.todoColor && Object.prototype.hasOwnProperty.call(SECTION_PALETTES, raw.todoColor)) {
    values.todoColor = raw.todoColor;
  }
  if (raw.finanzeColor && Object.prototype.hasOwnProperty.call(SECTION_PALETTES, raw.finanzeColor)) {
    values.finanzeColor = raw.finanzeColor;
  }
  if (raw.documentiColor && Object.prototype.hasOwnProperty.call(SECTION_PALETTES, raw.documentiColor)) {
    values.documentiColor = raw.documentiColor;
  }
  if (typeof raw.hideTodoSection === 'boolean') {
    values.hideTodoSection = raw.hideTodoSection;
  }
  if (typeof raw.hideFinanzeSection === 'boolean') {
    values.hideFinanzeSection = raw.hideFinanzeSection;
  }
  if (typeof raw.hideDocumentiSection === 'boolean') {
    values.hideDocumentiSection = raw.hideDocumentiSection;
  }
  if (Array.isArray(raw.todoBuckets)) {
    const seen = new Set<string>();
    const clean: string[] = [];
    for (const item of raw.todoBuckets) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim().replace(/\s+/g, ' ').slice(0, 48);
      if (!trimmed) continue;
      const key = trimmed.toLocaleLowerCase('it');
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push(trimmed);
    }
    values.todoBuckets = clean;
  }
  if (
    raw.uiFontScale === 'xsmall' ||
    raw.uiFontScale === 'small' ||
    raw.uiFontScale === 'default' ||
    raw.uiFontScale === 'large'
  ) {
    values.uiFontScale = raw.uiFontScale;
  }
  if (
    raw.uiDensity === 'xcompact' ||
    raw.uiDensity === 'compact' ||
    raw.uiDensity === 'normal' ||
    raw.uiDensity === 'comfortable'
  ) {
    values.uiDensity = raw.uiDensity;
  }
  const size = raw.defaultNoteFontSize;
  if (typeof size === 'number' && size >= 11 && size <= 32) values.defaultNoteFontSize = Math.round(size);
  if (typeof raw.defaultNoteFontFamily === 'string' && raw.defaultNoteFontFamily.trim()) {
    values.defaultNoteFontFamily = raw.defaultNoteFontFamily.trim();
  }
  if (raw.defaultNoteLineHeight && VALID_LINE_HEIGHTS.has(raw.defaultNoteLineHeight)) {
    values.defaultNoteLineHeight = raw.defaultNoteLineHeight;
  }
  if (raw.sectionSortMode && ['manual', 'name-asc', 'name-desc', 'created-asc', 'created-desc'].includes(raw.sectionSortMode)) {
    values.sectionSortMode = raw.sectionSortMode;
  }
  return values;
}

function normalizeEnvironments(raw: unknown): WorkspaceEnvironment[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_ENVIRONMENTS.map((e) => ({ ...e }));
  }
  const seen = new Set<string>();
  const out: WorkspaceEnvironment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<WorkspaceEnvironment>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const env: WorkspaceEnvironment = {
      id,
      name,
      includeTeams:
        typeof obj.includeTeams === 'boolean'
          ? obj.includeTeams
          : id === DEFAULT_ENVIRONMENT_ID,
    };
    if (obj.preferences && typeof obj.preferences === 'object') {
      env.preferences = normalizeEnvironmentPreferences(obj.preferences);
      if (typeof obj.preferencesUpdatedAt === 'string') env.preferencesUpdatedAt = obj.preferencesUpdatedAt;
    }
    if (Array.isArray(obj.googleCalendars)) {
      env.googleCalendars = normalizeGoogleCalendars(obj.googleCalendars, []);
    }
    if (Array.isArray(obj.hiddenEventIds)) {
      env.hiddenEventIds = Array.from(
        new Set(obj.hiddenEventIds.filter((eid): eid is string => typeof eid === 'string' && Boolean(eid)))
      );
    }
    if (obj.eventTitleOverrides && typeof obj.eventTitleOverrides === 'object') {
      env.eventTitleOverrides = { ...obj.eventTitleOverrides };
    }
    if (obj.eventTimeOverrides && typeof obj.eventTimeOverrides === 'object') {
      env.eventTimeOverrides = { ...obj.eventTimeOverrides };
    }
    out.push(env);
  }
  return out.length > 0 ? out : DEFAULT_ENVIRONMENTS.map((e) => ({ ...e }));
}

const VALID_LINE_HEIGHTS = new Set(['1.2', '1.5', '1.85', '2.15']);

function normalizeGoogleCalendars(
  raw: unknown,
  fallback: SelectedGoogleCalendar[]
): SelectedGoogleCalendar[] {
  if (!Array.isArray(raw)) return fallback;
  const seen = new Set<string>();
  const out: SelectedGoogleCalendar[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof (item as { id?: unknown }).id === 'string' ? (item as { id: string }).id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const provider = (item as { provider?: unknown }).provider === 'teams' ? 'teams' : 'google';
    out.push({ id, provider });
  }
  return out;
}

function normalizeUiSettings(raw: Partial<UiSettings> | null | undefined): UiSettings {
  const base = buildCleanDefaultUiSettings();
  if (!raw || typeof raw !== 'object') return base;
  const sw = Number(raw.sidebarWidth);
  const nw = Number(raw.notesColWidth);
  const nfs = Number(raw.defaultNoteFontSize);
  const isValidStaticColor = (val: unknown): val is StaticSurfaceColor =>
    val === 'neutral' ||
    (typeof val === 'string' && Object.prototype.hasOwnProperty.call(SECTION_PALETTES, val));
  return {
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : base.updatedAt,
    aiPreferences: normalizeSyncedAiPreferences(raw.aiPreferences),
    ...(raw.finanzeData ? { finanzeData: normalizeFinanzeData(raw.finanzeData) } : {}),
    ...(raw.documentiData ? { documentiData: normalizeDocumentiData(raw.documentiData) } : {}),
    hideGiornataDaysWithoutNotes: raw.hideGiornataDaysWithoutNotes === true,
    theme: raw.theme === 'dark' ? 'dark' : raw.theme === 'light' ? 'light' : base.theme,
    surfaceTintMode:
      raw.surfaceTintMode === 'static' || raw.surfaceTintMode === 'dynamic'
        ? raw.surfaceTintMode
        : base.surfaceTintMode,
    staticSurfaceColor: isValidStaticColor(raw.staticSurfaceColor)
      ? raw.staticSurfaceColor
      : base.staticSurfaceColor,
    uiFontScale:
      raw.uiFontScale === 'xsmall' ||
      raw.uiFontScale === 'small' ||
      raw.uiFontScale === 'default' ||
      raw.uiFontScale === 'large'
        ? raw.uiFontScale
        : base.uiFontScale,
    uiDensity:
      raw.uiDensity === 'xcompact' ||
      raw.uiDensity === 'compact' ||
      raw.uiDensity === 'normal' ||
      raw.uiDensity === 'comfortable'
        ? raw.uiDensity
        : base.uiDensity || 'normal',
    defaultNoteFontSize:
      Number.isFinite(nfs) && nfs >= 11 && nfs <= 32 ? Math.round(nfs) : base.defaultNoteFontSize,
    defaultNoteFontFamily:
      typeof raw.defaultNoteFontFamily === 'string' && raw.defaultNoteFontFamily.trim()
        ? raw.defaultNoteFontFamily.trim()
        : base.defaultNoteFontFamily,
    defaultNoteLineHeight:
      typeof raw.defaultNoteLineHeight === 'string' &&
      VALID_LINE_HEIGHTS.has(raw.defaultNoteLineHeight)
        ? raw.defaultNoteLineHeight
        : base.defaultNoteLineHeight,
    sectionSortMode:
      raw.sectionSortMode === 'manual' ||
      raw.sectionSortMode === 'name-asc' ||
      raw.sectionSortMode === 'name-desc' ||
      raw.sectionSortMode === 'created-asc' ||
      raw.sectionSortMode === 'created-desc'
        ? raw.sectionSortMode
        : base.sectionSortMode,
    noteSortModesBySection:
      raw.noteSortModesBySection && typeof raw.noteSortModesBySection === 'object'
        ? { ...raw.noteSortModesBySection }
        : base.noteSortModesBySection,
    sidebarWidth: Number.isFinite(sw) && sw >= 150 && sw <= 360 ? sw : base.sidebarWidth,
    notesColWidth: Number.isFinite(nw) && nw >= 200 && nw <= 480 ? nw : base.notesColWidth,
    eventTitleOverrides:
      raw.eventTitleOverrides && typeof raw.eventTitleOverrides === 'object'
        ? { ...raw.eventTitleOverrides }
        : base.eventTitleOverrides,
    eventTimeOverrides:
      raw.eventTimeOverrides && typeof raw.eventTimeOverrides === 'object'
        ? { ...raw.eventTimeOverrides }
        : base.eventTimeOverrides,
    hiddenEventIds: Array.isArray(raw.hiddenEventIds)
      ? Array.from(new Set(raw.hiddenEventIds.filter((id): id is string => typeof id === 'string' && Boolean(id))))
      : base.hiddenEventIds,
    googleCalendars: normalizeGoogleCalendars(raw.googleCalendars, base.googleCalendars),
    ...(() => {
      const environments = normalizeEnvironments(raw.environments);
      const activeId =
        typeof raw.activeEnvironmentId === 'string' &&
        environments.some((e) => e.id === raw.activeEnvironmentId)
          ? raw.activeEnvironmentId
          : environments[0].id;
      const defaultDesktopEnvironmentId =
        typeof raw.defaultDesktopEnvironmentId === 'string' &&
        environments.some((e) => e.id === raw.defaultDesktopEnvironmentId)
          ? raw.defaultDesktopEnvironmentId
          : undefined;
      const defaultMobileEnvironmentId =
        typeof raw.defaultMobileEnvironmentId === 'string' &&
        environments.some((e) => e.id === raw.defaultMobileEnvironmentId)
          ? raw.defaultMobileEnvironmentId
          : undefined;
      return {
        environments,
        activeEnvironmentId: activeId,
        ...(defaultDesktopEnvironmentId ? { defaultDesktopEnvironmentId } : {}),
        ...(defaultMobileEnvironmentId ? { defaultMobileEnvironmentId } : {}),
      };
    })(),
  };
}

/* ==================== AUTHORITATIVE WEB STORE ==================== */
interface WebArchiveMetadata {
  sections: Section[];
  purged: PurgedIdsStore;
  dirty: DirtyRevisionsStore;
  uiSettings: UiSettings;
  revision: number;
  lastSyncedAt: string | null;
  syncedNotes: Record<string, NoteSyncBase>;
  accountEpoch: number;
}

let webGeneration = 0;
let lastSyncedAt: string | null = null;
let syncedNotes: Record<string, NoteSyncBase> = {};
let accountEpoch = 0;
let legacyVerified = false;
let storagePersistenceRequested = false;
const webNoteStore = createWebNoteStore<WebArchiveMetadata>(`${STORAGE_PREFIX}archive`);
let webArchiveQueue: Promise<unknown> = Promise.resolve();
let pendingWebWrites = 0;
let archiveChannel: BroadcastChannel | undefined;
let memSections: Section[] = [];
let memNotes: Note[] = [];
let memPurged: PurgedIdsStore = { sections: [], notes: [] };
let memUiSettings: UiSettings = buildDefaultUiSettings();
let committedUiSettings: UiSettings = memUiSettings;
const pendingDesktopUiPatches = new Set<Partial<UiSettings>>();
let memDirty: DirtyRevisionsStore = emptyDirtyStore();
let localRevision = 1;
let lastKnownDriveModifiedTime: string | null = null;

const storageListeners = new Set<() => void | Promise<void>>();
export const UI_SETTINGS_SAVE_FAILED_EVENT = 'mylife:ui-settings-save-failed';
export const ARCHIVE_READ_FAILED_EVENT = 'mylife:archive-read-failed';

export function onExternalStorageChange(listener: () => void | Promise<void>): () => void {
  storageListeners.add(listener);
  return () => {
    storageListeners.delete(listener);
  };
}

function parseJsonArray<T>(raw: string | null): T[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

function parsePurgedStore(raw: string | null): PurgedIdsStore {
  if (!raw) return { sections: [], notes: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<PurgedIdsStore>;
    return {
      sections: Array.isArray(parsed.sections)
        ? parsed.sections.filter((id) => id !== 'giornata')
        : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
    };
  } catch {
    return { sections: [], notes: [] };
  }
}

function parseDirtyStore(raw: string | null): DirtyRevisionsStore {
  if (!raw) return emptyDirtyStore();
  try {
    const parsed = JSON.parse(raw) as Partial<DirtyRevisionsStore>;
    return {
      sections: parsed.sections && typeof parsed.sections === 'object' ? { ...parsed.sections } : {},
      notes: parsed.notes && typeof parsed.notes === 'object' ? { ...parsed.notes } : {},
      purgedSections:
        parsed.purgedSections && typeof parsed.purgedSections === 'object'
          ? { ...parsed.purgedSections }
          : {},
      purgedNotes:
        parsed.purgedNotes && typeof parsed.purgedNotes === 'object'
          ? { ...parsed.purgedNotes }
          : {},
      uiSettingsRev: typeof parsed.uiSettingsRev === 'number' ? parsed.uiSettingsRev : 0,
    };
  } catch {
    return emptyDirtyStore();
  }
}

function ensureDefaultGiornata(sections: Section[]): Section[] {
  const hasGiornata = sections.some((s) => s.isDefault || s.id === 'giornata');
  if (hasGiornata) {
    return sections.map((s) =>
      s.isDefault || s.id === 'giornata'
        ? {
            ...s,
            color: s.color || 'slate',
            isDefault: true,
            deleted: false,
            deletedAt: null,
          }
        : s
    );
  }
  return [
    {
      id: 'giornata',
      name: 'Giornata',
      color: 'slate',
      isDefault: true,
      sortOrder: 0,
      createdAt: DEFAULT_SEED_EPOCH,
      updatedAt: DEFAULT_SEED_EPOCH,
    },
    ...sections,
  ];
}

function sortNotesStable(list: Note[]): Note[] {
  return [...list].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
  );
}

function persistUiSettingsMirrors(settings: UiSettings): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LS_UI_SETTINGS, JSON.stringify(settings));
    localStorage.setItem(LS_THEME, settings.theme);
    localStorage.setItem(LS_SECTION_SORT, settings.sectionSortMode);
    localStorage.setItem(
      LS_NOTE_SORT_MODES,
      JSON.stringify(settings.noteSortModesBySection)
    );
    localStorage.setItem(LS_SIDEBAR_WIDTH, String(settings.sidebarWidth));
    localStorage.setItem(LS_NOTES_COL_WIDTH, String(settings.notesColWidth));
    localStorage.setItem(
      LS_EVENT_TITLE_OVERRIDES,
      JSON.stringify(settings.eventTitleOverrides)
    );
    localStorage.setItem(
      LS_EVENT_TIME_OVERRIDES,
      JSON.stringify(settings.eventTimeOverrides)
    );
  } catch {
    // ignore storage quota errors
  }
}

function bumpRevision(): number {
  localRevision += 1;
  return localRevision;
}

function markSectionsDirty(ids: string[]): void {
  const rev = bumpRevision();
  for (const id of ids) {
    if (id) memDirty.sections[id] = rev;
  }
}

function markNotesDirty(ids: string[]): void {
  const rev = bumpRevision();
  for (const id of ids) {
    if (id) memDirty.notes[id] = rev;
  }
}

function markUiSettingsDirty(): void {
  memDirty.uiSettingsRev = bumpRevision();
}

let memUiHydrated = false;

function hydrateUiSettingsMirrorIfNeeded(): void {
  if (memUiHydrated || typeof window === 'undefined') return;
  memUiHydrated = true;
  try {
    const rawUi = localStorage.getItem(LS_UI_SETTINGS);
    memUiSettings = normalizeUiSettings(rawUi ? JSON.parse(rawUi) : null);
    committedUiSettings = memUiSettings;
  } catch {
    memUiSettings = buildDefaultUiSettings();
    committedUiSettings = memUiSettings;
  }
}

function updateLocalRevisionFromDirtyStore(): void {
  // Ensure localRevision starts strictly above any persisted dirty revision
  let maxPersistedRev = memDirty.uiSettingsRev || 0;
  for (const r of Object.values(memDirty.sections)) if (r > maxPersistedRev) maxPersistedRev = r;
  for (const r of Object.values(memDirty.notes)) if (r > maxPersistedRev) maxPersistedRev = r;
  for (const r of Object.values(memDirty.purgedSections)) if (r > maxPersistedRev) maxPersistedRev = r;
  for (const r of Object.values(memDirty.purgedNotes)) if (r > maxPersistedRev) maxPersistedRev = r;
  localRevision = Math.max(localRevision, maxPersistedRev + 1);
}

function archiveMetadata(): WebArchiveMetadata {
  return {
    sections: memSections, purged: memPurged, dirty: memDirty, uiSettings: memUiSettings,
    revision: localRevision, lastSyncedAt, syncedNotes, accountEpoch,
  };
}

function applyArchive(metadata: WebArchiveMetadata, notes: Note[]): void {
  memSections = ensureDefaultGiornata(metadata.sections);
  memNotes = sortNotesStable(notes);
  memPurged = metadata.purged;
  memDirty = metadata.dirty;
  memUiSettings = normalizeUiSettings(metadata.uiSettings);
  committedUiSettings = memUiSettings;
  localRevision = metadata.revision;
  lastSyncedAt = metadata.lastSyncedAt;
  syncedNotes = metadata.syncedNotes ?? {};
  accountEpoch = metadata.accountEpoch ?? 0;
}

function readLegacyStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    throw new Error('Il browser non consente di leggere l’archivio locale. Abilita la memorizzazione dei dati del sito e ricarica myLife.');
  }
}

function readLegacyArray<T extends { id: string }>(key: string): T[] {
  const raw = readLegacyStorage(key);
  if (raw === null) return [];
  const items = parseJsonArray<T>(raw);
  if (!items || items.some((item) => !item || typeof item.id !== 'string') ||
      new Set(items.map((item) => item.id)).size !== items.length) {
    throw new Error('Impossibile migrare l’archivio locale. I dati originali sono ancora disponibili.');
  }
  return items;
}

async function refreshWebArchive(): Promise<void> {
  hydrateUiSettingsMirrorIfNeeded();
  const current = await webNoteStore.read(webGeneration || undefined);
  if (current.state && current.notes) {
    applyArchive(current.state.metadata, current.notes);
    webGeneration = current.state.generation;
  }
  if (current.state && !current.notes) memUiSettings = committedUiSettings;
  if (!current.state) {
    const notes = readLegacyArray<Note>(LS_NOTES);
    memSections = ensureDefaultGiornata(readLegacyArray<Section>(LS_SECTIONS));
    memNotes = sortNotesStable(notes);
    memPurged = parsePurgedStore(readLegacyStorage(LS_PURGED));
    memDirty = parseDirtyStore(readLegacyStorage(LS_DIRTY_SYNC));
    lastSyncedAt = readLegacyStorage(LS_LAST_SYNCED_AT);
    updateLocalRevisionFromDirtyStore();
    if (notes.length) markNotesDirty(notes.filter((note) => !['progetto-alpha', 'clienti', 'note-welcome-teams'].includes(note.id)).map((note) => note.id));
    if (memSections.length > 1) markSectionsDirty(memSections.filter((section) => !['giornata', 'progetto-alpha', 'clienti'].includes(section.id)).map((section) => section.id));
    await webNoteStore.write(0, archiveMetadata(), memNotes, []);
    const migrated = await webNoteStore.read();
    if (!migrated.state || !migrated.notes) throw new Error('Migrazione delle note non completata.');
    applyArchive(migrated.state.metadata, migrated.notes);
    webGeneration = migrated.state.generation;
  }
  if (!legacyVerified) {
    // Drop the bulky legacy value only after all notes (including trash) have been read back.
    // If an older build wrote different content, retain that value for recovery.
    try {
      const legacy = parseJsonArray<Note>(localStorage.getItem(LS_NOTES));
      const byId = new Map(memNotes.map((note) => [note.id, note]));
      if (legacy?.every((note) => {
        const currentNote = byId.get(note?.id);
        return currentNote && currentNote.updatedAt === note.updatedAt &&
          currentNote.title === note.title && currentNote.contentHtml === note.contentHtml;
      })) {
        localStorage.removeItem(LS_NOTES);
      }
      legacyVerified = true;
    } catch {
      // The durable archive is already available. Leave the legacy value untouched.
    }
  }
  if (!archiveChannel && typeof BroadcastChannel !== 'undefined') {
    archiveChannel = new BroadcastChannel(`${STORAGE_PREFIX}archive`);
    archiveChannel.onmessage = () => {
      void readWebArchive().then(async () => {
        await Promise.all([...storageListeners].map((listener) => Promise.resolve().then(listener)));
      }).catch((error: unknown) => {
        window.dispatchEvent(new CustomEvent(ARCHIVE_READ_FAILED_EVENT, { detail: error }));
      });
    };
  }
}

const pendingWebUiPatches = new Set<Partial<UiSettings>>();
let lastProactiveRefreshFailedAt = 0;

function queueWebArchive<T>(run: () => Promise<T>): Promise<T> {
  const pending = webArchiveQueue.then(run);
  webArchiveQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function readWebArchive(): Promise<void> {
  return queueWebArchive(async () => { assertWebAccountContext(); await refreshWebArchive(); });
}

function shallowNumberRecordEqual(
  a: Record<string, number>,
  b: Record<string, number>
): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i++) {
    const k = aKeys[i];
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function writeWebArchive<T>(apply: () => T, clear = false): Promise<T> {
  pendingWebWrites += 1;
  return queueWebArchive(async () => {
    for (let attempt = 0; attempt < 12; attempt++) {
      assertWebAccountContext();
      await refreshWebArchive();
      assertWebAccountContext();
      const saved: WebArchiveMetadata = {
        sections: memSections,
        purged: memPurged,
        dirty: {
          sections: { ...memDirty.sections },
          notes: { ...memDirty.notes },
          purgedSections: { ...memDirty.purgedSections },
          purgedNotes: { ...memDirty.purgedNotes },
          uiSettingsRev: memDirty.uiSettingsRev,
        },
        uiSettings: memUiSettings,
        revision: localRevision,
        lastSyncedAt,
        syncedNotes,
        accountEpoch,
      };
      const previousNotes = memNotes;
      try {
        const value = apply();
        const previousById = new Map(previousNotes.map((note) => [note.id, note]));
        const currentIds = new Set(memNotes.map((note) => note.id));
        const changed = memNotes.filter((note) => previousById.get(note.id) !== note);
        const removed = previousNotes.filter((note) => !currentIds.has(note.id)).map((note) => note.id);
        const metadata = archiveMetadata();
        const dirtyChanged =
          saved.dirty.uiSettingsRev !== metadata.dirty.uiSettingsRev ||
          !shallowNumberRecordEqual(saved.dirty.sections, metadata.dirty.sections) ||
          !shallowNumberRecordEqual(saved.dirty.notes, metadata.dirty.notes) ||
          !shallowNumberRecordEqual(saved.dirty.purgedSections, metadata.dirty.purgedSections) ||
          !shallowNumberRecordEqual(saved.dirty.purgedNotes, metadata.dirty.purgedNotes);
        const metaChanged =
          saved.revision !== metadata.revision ||
          saved.sections !== metadata.sections ||
          saved.uiSettings !== metadata.uiSettings ||
          saved.purged !== metadata.purged ||
          saved.lastSyncedAt !== metadata.lastSyncedAt ||
          saved.syncedNotes !== metadata.syncedNotes ||
          saved.accountEpoch !== metadata.accountEpoch ||
          dirtyChanged;
        if (!clear && !changed.length && !removed.length && !metaChanged) return value;
        assertWebAccountContext();
        if (await webNoteStore.write(webGeneration, metadata, changed, removed, clear)) {
          webGeneration += 1;
          committedUiSettings = normalizeUiSettings(metadata.uiSettings);
          archiveChannel?.postMessage(webGeneration);
          return value;
        }
      } catch (error) {
        applyArchive(saved, previousNotes);
        throw error;
      }
      applyArchive(saved, previousNotes);
      webGeneration = 0;
      await new Promise((r) => setTimeout(r, Math.min(200, 15 * (attempt + 1))));
    }
    throw new Error('Impossibile completare il salvataggio locale per conflitto tra schede. Riprova.');
  }).finally(() => { pendingWebWrites -= 1; });
}

const MAX_PURGED_IDS = 1000;

function capPurgedList(ids: string[]): string[] {
  const unique = Array.from(new Set(ids));
  return unique.length > MAX_PURGED_IDS ? unique.slice(unique.length - MAX_PURGED_IDS) : unique;
}

function recordPurgedIds(sectionIds: string[], noteIds: string[]): void {
  const validSecs = sectionIds.filter((id) => id && id !== 'giornata');
  const validNotes = noteIds.filter(Boolean);
  if (validSecs.length === 0 && validNotes.length === 0) return;
  const rev = bumpRevision();
  for (const sId of validSecs) {
    delete memDirty.sections[sId];
    memDirty.purgedSections[sId] = rev;
  }
  for (const nId of validNotes) {
    delete memDirty.notes[nId];
    memDirty.purgedNotes[nId] = rev;
  }
  memPurged = {
    sections: capPurgedList([...memPurged.sections, ...validSecs]),
    notes: capPurgedList([...memPurged.notes, ...validNotes]),
  };
}

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function isExpiredTrashItem(item: {
  deleted?: boolean;
  deletedAt?: string | null;
  updatedAt: string;
}): boolean {
  if (!item.deleted) return false;
  const ts = Date.parse(item.deletedAt || item.updatedAt);
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts >= TRASH_RETENTION_MS;
}

export interface ExtendedSyncResult extends SyncResult {
  dirtyDuringUpload?: boolean;
  uiSettings?: UiSettings;
}

function replaceSyncedUiSettings(raw: UiSettings, persist = true, previousAiOverride?: string): void {
  const previousAi = previousAiOverride ?? JSON.stringify(memUiSettings.aiPreferences);
  committedUiSettings = normalizeUiSettings(raw);
  memUiSettings = normalizeUiSettings(
    Object.assign({}, raw, ...pendingDesktopUiPatches, ...pendingWebUiPatches)
  );
  if (persist) persistUiSettingsMirrors(committedUiSettings);
  if (typeof window !== 'undefined' && previousAi !== JSON.stringify(memUiSettings.aiPreferences)) {
    window.dispatchEvent(new Event(AI_CONFIG_UPDATED_EVENT));
  }
}

function migrateLegacyAiPreferences(settings: UiSettings): UiSettings | null {
  const legacy = readLegacyAiPreferences();
  if (!legacy) return null;
  if (settings.aiPreferences) {
    saveLocalAiKeys(readLocalAiKeys());
    return null;
  }
  return normalizeUiSettings({
    ...settings,
    aiPreferences: { ...legacy, updatedAt: nextUpdatedAt() },
  });
}

export const backend = {
  getPurgedIds(): PurgedIdsStore {
    return {
      sections: [...memPurged.sections],
      notes: [...memPurged.notes],
    };
  },

  markDesktopDrivePending(): void {
    if (isTauriRuntime()) desktopDrivePending = true;
  },

  hasDirtyChanges(): boolean {
    if (isTauriRuntime()) return desktopDrivePending;
    return (
      pendingWebWrites > 0 ||
      memDirty.uiSettingsRev > 0 ||
      Object.keys(memDirty.sections).length > 0 ||
      Object.keys(memDirty.notes).length > 0 ||
      Object.keys(memDirty.purgedSections).length > 0 ||
      Object.keys(memDirty.purgedNotes).length > 0
    );
  },

  getPendingSyncSummary(): PendingSyncSummary {
    if (isTauriRuntime()) {
      return {
        notesCount: 0,
        sectionsCount: 0,
        purgedCount: 0,
        hasUiChanges: false,
        total: desktopDrivePending ? 1 : 0,
      };
    }
    const notesCount = Object.keys(memDirty.notes).length;
    const sectionsCount = Object.keys(memDirty.sections).length;
    const purgedCount =
      Object.keys(memDirty.purgedNotes).length + Object.keys(memDirty.purgedSections).length;
    const hasUiChanges = memDirty.uiSettingsRev > 0;
    const rawTotal = notesCount + sectionsCount + purgedCount + (hasUiChanges ? 1 : 0);
    return {
      notesCount,
      sectionsCount,
      purgedCount,
      hasUiChanges,
      total: rawTotal > 0 ? rawTotal : pendingWebWrites > 0 ? 1 : 0,
    };
  },

  getUiSettings(): UiSettings {
    hydrateUiSettingsMirrorIfNeeded();
    return normalizeUiSettings(memUiSettings);
  },

  async loadUiSettings(): Promise<UiSettings> {
    hydrateUiSettingsMirrorIfNeeded();
    if (isTauriRuntime()) {
      try {
        const stored = await invoke<UiSettings | null>('get_ui_settings');
        if (stored) {
          replaceSyncedUiSettings(stored);
        }
      } catch {
        // fallback to localStorage mirror
      }
    } else {
      await readWebArchive();
    }
    return normalizeUiSettings(memUiSettings);
  },

  patchUiSettings(patch: Partial<Omit<UiSettings, 'updatedAt'>>): UiSettings {
    hydrateUiSettingsMirrorIfNeeded();
    const changesGeneralSettings = Object.keys(patch).some(
      (key) => key !== 'aiPreferences' && key !== 'finanzeData' && key !== 'documentiData'
    );
    const updated: UiSettings = normalizeUiSettings({
      ...memUiSettings,
      ...patch,
      updatedAt: changesGeneralSettings ? nextUpdatedAt(memUiSettings.updatedAt) : memUiSettings.updatedAt,
    });
    memUiSettings = updated;
    if (isTauriRuntime()) {
      desktopDrivePending = true;
      const optimisticPatch = changesGeneralSettings ? { ...patch, updatedAt: updated.updatedAt } : patch;
      pendingDesktopUiPatches.add(optimisticPatch);
      void enqueueTauriWrite(async () => {
        try {
          const stored = await invoke<UiSettings | null>('get_ui_settings');
          const next = normalizeUiSettings({
            ...(stored ?? updated),
            ...patch,
            updatedAt: changesGeneralSettings
              ? nextUpdatedAt(stored?.updatedAt, updated.updatedAt)
              : (stored?.updatedAt ?? updated.updatedAt),
          });
          await invoke('save_ui_settings', { settings: next });
          pendingDesktopUiPatches.delete(optimisticPatch);
          desktopDrivePending = true;
          replaceSyncedUiSettings(next);
        } finally {
          pendingDesktopUiPatches.delete(optimisticPatch);
        }
      }).catch((error: unknown) => {
        replaceSyncedUiSettings(committedUiSettings);
        if ('aiPreferences' in patch) window.dispatchEvent(new Event(AI_CONFIG_UPDATED_EVENT));
        window.dispatchEvent(new CustomEvent(UI_SETTINGS_SAVE_FAILED_EVENT, { detail: { error, keys: Object.keys(patch) } }));
      });
    } else {
      const optimisticPatch = changesGeneralSettings ? { ...patch, updatedAt: updated.updatedAt } : patch;
      pendingWebUiPatches.add(optimisticPatch);
      void writeWebArchive(() => {
        memUiSettings = normalizeUiSettings({
          ...memUiSettings,
          ...patch,
          updatedAt: changesGeneralSettings ? nextUpdatedAt(memUiSettings.updatedAt) : memUiSettings.updatedAt,
        });
        markUiSettingsDirty();
      })
        .then(() => {
          pendingWebUiPatches.delete(optimisticPatch);
          replaceSyncedUiSettings(committedUiSettings);
        })
        .catch((error: unknown) => {
          pendingWebUiPatches.delete(optimisticPatch);
          replaceSyncedUiSettings(committedUiSettings);
          if ('aiPreferences' in patch) window.dispatchEvent(new Event(AI_CONFIG_UPDATED_EVENT));
          window.dispatchEvent(new CustomEvent(UI_SETTINGS_SAVE_FAILED_EVENT, { detail: { error, keys: Object.keys(patch) } }));
        });
    }
    return updated;
  },

  async seedOfflineDemoIfEmpty(): Promise<void> {
    if (isTauriRuntime()) return;
    return writeWebArchive(() => {
      if (memNotes.length === 0 && memSections.length <= 1) {
        const seed = getDefaultBrowserSeed();
        memSections = ensureDefaultGiornata(seed.sections);
        memNotes = sortNotesStable(seed.notes);
      }
    });
  },

  async purgeExpiredTrash(): Promise<boolean> {
    if (isDevWebChannel()) return false;
    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        try {
          return await invoke<boolean>('purge_expired_trash');
        } catch {
          return false;
        }
      });
    }
    return writeWebArchive(() => {
      let changed = false;
      const purgedSecIds: string[] = [];
      const purgedNoteIds: string[] = [];

      const keptSecs: Section[] = [];
      for (const s of memSections) {
        if (!s.isDefault && s.id !== 'giornata' && isExpiredTrashItem(s)) {
          purgedSecIds.push(s.id);
        } else {
          keptSecs.push(s);
        }
      }
      if (keptSecs.length !== memSections.length) {
        memSections = ensureDefaultGiornata(keptSecs);

        changed = true;
      }

      const keptNotes: Note[] = [];
      for (const n of memNotes) {
        if (isExpiredTrashItem(n)) {
          purgedNoteIds.push(n.id);
        } else {
          keptNotes.push(n);
        }
      }
      if (keptNotes.length !== memNotes.length) {
        memNotes = sortNotesStable(keptNotes);

        changed = true;
      }

      recordPurgedIds(purgedSecIds, purgedNoteIds);
      return changed;
    });
  },

  async listAllSections(): Promise<Section[]> {
    if (isTauriRuntime()) {
      return invoke<Section[]>('list_sections');
    }
    await readWebArchive();
    return memSections.map((s) => ({ ...s }));
  },

  async listSections(): Promise<Section[]> {
    const all = await this.listAllSections();
    return all.filter((s) => !s.deleted);
  },

  async upsertSection(section: Section): Promise<Section> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(() => invoke<Section>('upsert_section', { section }));
    }
    return writeWebArchive(() => {
      const idx = memSections.findIndex((s) => s.id === section.id);
      const updated: Section = {
        ...section,
        updatedAt: nextUpdatedAt(idx >= 0 ? memSections[idx].updatedAt : undefined, section.updatedAt),
      };
      if (idx >= 0) {
        memSections = memSections.map((s, i) => (i === idx ? updated : s));
      } else {
        memSections = [...memSections, updated];
      }
      memSections = ensureDefaultGiornata(memSections);
      markSectionsDirty([updated.id]);
      return updated;
    });
  },

  async deleteWorkspaceEnvironment(
    envId: string,
    expectedSectionIds: string[],
    expectedNoteIds: string[],
    activeId: string
  ): Promise<UiSettings> {
    const plan = (sections: Section[], notes: Note[], settings: UiSettings) => {
      if (settings.environments.length <= 1 || !settings.environments.some((env) => env.id === envId)) {
        throw new Error('L’ambiente non è più disponibile o è l’ultimo rimasto.');
      }
      const sectionIds = new Set(sections.filter((section) =>
        !section.isDefault && section.id !== 'giornata' && (section.environmentId || DEFAULT_ENVIRONMENT_ID) === envId
      ).map((section) => section.id));
      const sectionEnvs = new Map(sections.map((section) => [section.id, section.environmentId || DEFAULT_ENVIRONMENT_ID]));
      const noteIds = new Set(notes.filter((note) => sectionIds.has(note.sectionId) ||
        (note.sectionId === 'giornata' ? note.environmentId || DEFAULT_ENVIRONMENT_ID
          : sectionEnvs.get(note.sectionId) || note.environmentId || DEFAULT_ENVIRONMENT_ID) === envId
      ).map((note) => note.id));
      if (sectionIds.size !== expectedSectionIds.length || noteIds.size !== expectedNoteIds.length ||
          expectedSectionIds.some((id) => !sectionIds.has(id)) || expectedNoteIds.some((id) => !noteIds.has(id))) {
        throw new Error('Il contenuto dell’ambiente è cambiato. Riapri la conferma di eliminazione.');
      }
      const environments = settings.environments.filter((env) => env.id !== envId);
      const next = normalizeUiSettings({ ...settings, environments,
        activeEnvironmentId: activeId === envId ? environments[0].id : activeId,
        updatedAt: nextUpdatedAt(settings.updatedAt),
      });
      return { sectionIds, noteIds, next };
    };
    if (isTauriRuntime()) {
      // Retain the environment until all native deletions have succeeded.
      return enqueueTauriWrite(async () => {
        const sections = await invoke<Section[]>('list_all_sections');
        const notes = await invoke<Note[]>('list_all_notes');
        const settings = normalizeUiSettings(await invoke<UiSettings | null>('get_ui_settings'));
        const { sectionIds, noteIds, next } = plan(sections, notes, settings);
        for (const id of sectionIds) await invoke('permanently_delete_section', { sectionId: id });
        for (const note of notes) if (noteIds.has(note.id) && !sectionIds.has(note.sectionId)) {
          await invoke('permanently_delete_note', { noteId: note.id });
        }
        await invoke('save_ui_settings', { settings: next });
        desktopDrivePending = true;
        replaceSyncedUiSettings(next);
        return next;
      });
    }
    const result = await writeWebArchive(() => {
      const { sectionIds, noteIds, next } = plan(memSections, memNotes, memUiSettings);
      memSections = ensureDefaultGiornata(memSections.filter((section) => !sectionIds.has(section.id)));
      memNotes = memNotes.filter((note) => !noteIds.has(note.id));
      recordPurgedIds([...sectionIds], [...noteIds]);
      memUiSettings = next;
      markUiSettingsDirty();
      return next;
    });
    replaceSyncedUiSettings(result);
    return result;
  },

  async saveTransferredContent(
    sections: Section[],
    notes: Note[],
    versions: { sections: [string, string][]; notes: [string, string][]; environmentIds?: string[] } = { sections: [], notes: [] }
  ): Promise<void> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(() => invoke<void>('save_transferred_content', {
        sections, notes, expectedSections: versions.sections, expectedNotes: versions.notes,
      }));
    }
    return writeWebArchive(() => {
      const currentSections = new Map(memSections.map((section) => [section.id, section]));
      const currentNotes = new Map(memNotes.map((note) => [note.id, note]));
      if (versions.environmentIds?.some((id) => !memUiSettings.environments.some((env) => env.id === id)) ||
          versions.sections.some(([id, revision]) => currentSections.get(id)?.updatedAt !== revision) ||
          versions.notes.some(([id, revision]) => currentNotes.get(id)?.updatedAt !== revision)) {
        throw new Error('La selezione è cambiata. Riprova per applicare le modifiche alla versione più recente.');
      }
      if (sections.length) {
        const updated = new Set(sections.map((section) => section.id));
        const safeSections = sections.map((section) => ({
          ...section,
          updatedAt: nextUpdatedAt(currentSections.get(section.id)?.updatedAt, section.updatedAt),
        }));
        memSections = ensureDefaultGiornata([
          ...memSections.filter((section) => !updated.has(section.id)),
          ...safeSections,
        ]);
        markSectionsDirty([...updated]);
      }
      if (notes.length) {
        const safeNotes = notes.map((note) => ({
          ...note,
          updatedAt: nextUpdatedAt(currentNotes.get(note.id)?.updatedAt, note.updatedAt),
        }));
        const updated = new Set(safeNotes.map((note) => note.id));
        memNotes = sortNotesStable([
          ...memNotes.filter((note) => !updated.has(note.id)),
          ...safeNotes,
        ]);
        markNotesDirty(safeNotes.map((note) => note.id));
      }
    });
  },

  async transferNoteContentAndPurge(source: Note, target: Note, contentHtml: string): Promise<void> {
    if (source.id === target.id) throw new Error('La nota di destinazione non è valida.');
    if (isTauriRuntime()) {
      const current = await this.listAllNotes();
      if (![source, target].every((note) => current.some((n) => n.id === note.id &&
          n.updatedAt === note.updatedAt && Boolean(n.deleted) === Boolean(note.deleted))) || target.deleted) {
        throw new Error('La selezione è cambiata. Riprova.');
      }
      const updated = await this.patchNote(target.id, { contentHtml, updatedAt: nextUpdatedAt(target.updatedAt) });
      if (!updated) throw new Error('La nota di destinazione non esiste più.');
      await this.permanentlyDeleteNote(source.id);
      return;
    }
    await writeWebArchive(() => {
      const currentSource = memNotes.find((note) => note.id === source.id);
      const currentTarget = memNotes.find((note) => note.id === target.id);
      if (!currentSource || !currentTarget || currentTarget.deleted ||
          Boolean(currentSource.deleted) !== Boolean(source.deleted) ||
          currentSource.updatedAt !== source.updatedAt || currentTarget.updatedAt !== target.updatedAt) {
        throw new Error('La selezione è cambiata. Riprova.');
      }
      const { nextNotes, touchedNotes, primaryNote } = computeSyncedNotePatches(
        memNotes, target.id, { contentHtml }, nextUpdatedAt(target.updatedAt), nextUpdatedAt
      );
      if (!primaryNote) throw new Error('La nota di destinazione non esiste più.');
      memNotes = sortNotesStable(nextNotes.filter((note) => note.id !== source.id));
      markNotesDirty(touchedNotes.filter((note) => note.id !== source.id).map((note) => note.id));
      recordPurgedIds([], [source.id]);
    });
  },

  async saveSectionsOrder(orderedSections: Section[]): Promise<void> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        for (const section of orderedSections) {
          await invoke<Section>('upsert_section', { section });
        }
      });
    }
    return writeWebArchive(() => {
      const updatedById = new Map(orderedSections.map((s) => [s.id, s]));
      const touchedIds: string[] = [];
      memSections = ensureDefaultGiornata(
        memSections.map((s) => {
          const incoming = updatedById.get(s.id);
          if (!incoming) return s;
          touchedIds.push(s.id);
          return {
            ...incoming,
            updatedAt: nextUpdatedAt(s.updatedAt, incoming.updatedAt),
          };
        })
      );
      if (touchedIds.length > 0) markSectionsDirty(touchedIds);
    });
  },

  async deleteSection(sectionId: string): Promise<void> {
    if (sectionId === 'giornata') return;
    if (isTauriRuntime()) {
      return enqueueTauriWrite(() => invoke<void>('delete_section', { sectionId }));
    }
    return writeWebArchive(() => {
      const now = nextUpdatedAt();
      let sectionTouched = false;
      const touchedNoteIds: string[] = [];
      memSections = memSections.map((s) => {
        if (s.id === sectionId && !s.isDefault) {
          sectionTouched = true;
          return {
            ...s,
            deleted: true,
            deletedAt: now,
            updatedAt: nextUpdatedAt(s.updatedAt, now),
          };
        }
        return s;
      });
      memNotes = memNotes.map((n) => {
        if (n.sectionId === sectionId && !n.deleted) {
          touchedNoteIds.push(n.id);
          return {
            ...n,
            deleted: true,
            deletedAt: now,
            updatedAt: nextUpdatedAt(n.updatedAt, now),
          };
        }
        return n;
      });
      if (sectionTouched) markSectionsDirty([sectionId]);
      if (touchedNoteIds.length > 0) markNotesDirty(touchedNoteIds);
    });
  },

  async restoreSection(sectionId: string): Promise<void> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(() => invoke<void>('restore_section', { sectionId }));
    }
    return writeWebArchive(() => {
      const targetSec = memSections.find((s) => s.id === sectionId);
      if (!targetSec) return;
      const targetDeletedAt = targetSec.deletedAt;
      const now = nextUpdatedAt(targetSec.updatedAt);
      const touchedNoteIds: string[] = [];

      memSections = memSections.map((s) =>
        s.id === sectionId
          ? {
              ...s,
              deleted: false,
              deletedAt: null,
              updatedAt: nextUpdatedAt(s.updatedAt, now),
            }
          : s
      );
      memNotes = memNotes.map((n) => {
        if (
          n.sectionId === sectionId &&
          n.deleted &&
          (!targetDeletedAt || n.deletedAt === targetDeletedAt)
        ) {
          touchedNoteIds.push(n.id);
          return {
            ...n,
            linkedEvent: n.calendarCancelledAt && n.linkedEvent
              ? { ...n.linkedEvent, id: `local_${n.id}`, calendarId: undefined, calendarName: undefined, calendarColor: undefined }
              : n.linkedEvent,
            deleted: false,
            deletedAt: null,
            updatedAt: nextUpdatedAt(n.updatedAt, now),
          };
        }
        return n;
      });
      markSectionsDirty([sectionId]);
      if (touchedNoteIds.length > 0) markNotesDirty(touchedNoteIds);
    });
  },

  async permanentlyDeleteSection(sectionId: string): Promise<void> {
    if (sectionId === 'giornata') return;
    if (isTauriRuntime()) {
      return enqueueTauriWrite(() => invoke<void>('permanently_delete_section', { sectionId }));
    }
    return writeWebArchive(() => {
      const removedNoteIds = memNotes
        .filter((n) => n.sectionId === sectionId)
        .map((n) => n.id);
      memSections = ensureDefaultGiornata(memSections.filter((s) => s.id !== sectionId));
      memNotes = memNotes.filter((n) => n.sectionId !== sectionId);
      recordPurgedIds([sectionId], removedNoteIds);
    });
  },

  async listAllNotes(): Promise<Note[]> {
    if (isTauriRuntime()) {
      return invoke<Note[]>('list_all_notes');
    }
    await readWebArchive();
    return memNotes.map((n) => ({ ...n }));
  },

  async listNotes(): Promise<Note[]> {
    const all = await this.listAllNotes();
    return all.filter((n) => !n.deleted);
  },

  async upsertNote(note: Note): Promise<Note> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        const existingList = await this.listAllNotes();
        const prev = existingList.find((n) => n.id === note.id);
        const safeNote: Note = {
          ...note,
          updatedAt: nextUpdatedAt(prev?.updatedAt, note.updatedAt),
        };
        return invoke<Note>('upsert_note', { note: safeNote });
      });
    }
    return writeWebArchive(() => {
      const idx = memNotes.findIndex((n) => n.id === note.id);
      const safeNote: Note = {
        ...note,
        updatedAt: nextUpdatedAt(idx >= 0 ? memNotes[idx].updatedAt : undefined, note.updatedAt),
      };
      if (idx >= 0) {
        memNotes = memNotes.map((n, i) => (i === idx ? safeNote : n));
      } else {
        memNotes = sortNotesStable([safeNote, ...memNotes]);
      }
      markNotesDirty([safeNote.id]);
      return safeNote;
    });
  },

  /**
   * Atomically patches specific fields of a single note without ever overwriting
   * concurrent edits to other fields. Keeps ALL active synced copies (both standalone
   * notes sharing `syncGroupId` and embedded `DateSectionBlock`s) atomically aligned
   * in a single transaction/revision so Drive sync can never see half-propagated state.
   */
  async patchNote(
    noteId: string,
    patch: Partial<Omit<Note, 'id' | 'createdAt'>>,
    editorBase?: Pick<Note, 'title' | 'contentHtml'>
  ): Promise<Note | null> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        const all = await this.listAllNotes();
        const previous = all.find((note) => note.id === noteId);
        const updatedAt = nextUpdatedAt(patch.updatedAt);
        const { touchedNotes, primaryNote } = computeSyncedNotePatches(
          all,
          noteId,
          patch,
          updatedAt,
          nextUpdatedAt
        );
        if (!primaryNote) return null;
        if (previous && editorBase) {
          const previousHtml = normalizeHtmlForEditorCompare(previous.contentHtml);
          const concurrent =
            (patch.title !== undefined && previous.title !== editorBase.title && previous.title !== patch.title) ||
            (patch.contentHtml !== undefined &&
              previousHtml !== normalizeHtmlForEditorCompare(editorBase.contentHtml) &&
              previousHtml !== normalizeHtmlForEditorCompare(patch.contentHtml));
          if (concurrent) {
            const conflictTs = nextUpdatedAt(previous.updatedAt, updatedAt);
            const conflict: Note = {
              ...previous,
              id: createId('note'),
              title: `${previous.title} (versione in conflitto)`,
              contentHtml: remapDateBlockLinks(previous.contentHtml, () => null),
              syncGroupId: null,
              linkedEvent: null,
              pinned: false,
              deleted: false,
              deletedAt: null,
              calendarCancelledAt: null,
              updatedAt: conflictTs,
            };
            await invoke<Note>('upsert_note', { note: conflict });
          }
        }
        for (const noteToSave of touchedNotes) {
          await invoke<Note>('upsert_note', { note: noteToSave });
        }
        return primaryNote;
      });
    }

    if (!storagePersistenceRequested && navigator.storage?.persist) {
      storagePersistenceRequested = true;
      void navigator.storage.persist().catch(() => {});
    }
    return writeWebArchive(() => {
      const updatedAt = nextUpdatedAt(patch.updatedAt);
      const { nextNotes, touchedNotes, primaryNote } = computeSyncedNotePatches(
        memNotes,
        noteId,
        patch,
        updatedAt,
        nextUpdatedAt
      );
      if (!primaryNote) return null;
      const previous = memNotes.find((note) => note.id === noteId)!;
      const previousHtml = normalizeHtmlForEditorCompare(previous.contentHtml);
      const concurrent = editorBase && (
        (patch.title !== undefined && previous.title !== editorBase.title && previous.title !== patch.title) ||
        (patch.contentHtml !== undefined &&
          previousHtml !== normalizeHtmlForEditorCompare(editorBase.contentHtml) &&
          previousHtml !== normalizeHtmlForEditorCompare(patch.contentHtml))
      );
      memNotes = nextNotes;
      if (concurrent) {
        const newId = createId('note');
        const conflictTs = nextUpdatedAt(previous.updatedAt, updatedAt);
        const conflict: Note = {
          ...previous,
          id: newId,
          title: `${previous.title} (versione in conflitto)`,
          contentHtml: remapDateBlockLinks(previous.contentHtml, () => null),
          syncGroupId: null,
          linkedEvent: null,
          pinned: false,
          deleted: false,
          deletedAt: null,
          calendarCancelledAt: null,
          updatedAt: conflictTs,
        };
        memNotes = sortNotesStable([...memNotes, conflict]);
        markNotesDirty([newId]);
      }
      markNotesDirty(touchedNotes.map((n) => n.id));
      return primaryNote;
    });
  },

  /**
   * Freezes the previous global typography default onto any existing notes that do not
   * yet store their own per-note base typography, so changing default font/size/line-height
   * in Settings only affects newly created notes from this point forward.
   */
  async freezeLegacyNotesTypography(defaults: {
    defaultFontSize?: number;
    defaultFontFamily?: string;
    defaultLineHeight?: string;
  }, noteIds: ReadonlySet<string>): Promise<void> {
    if (noteIds.size === 0) return;
    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        const all = await this.listAllNotes();
        for (const n of all) {
          if (!noteIds.has(n.id)) continue;
          let changed = false;
          const next: Note = { ...n };
          if (defaults.defaultFontSize !== undefined && next.defaultFontSize == null) {
            next.defaultFontSize = defaults.defaultFontSize;
            changed = true;
          }
          if (defaults.defaultFontFamily !== undefined && next.defaultFontFamily == null) {
            next.defaultFontFamily = defaults.defaultFontFamily;
            changed = true;
          }
          if (defaults.defaultLineHeight !== undefined && next.defaultLineHeight == null) {
            next.defaultLineHeight = defaults.defaultLineHeight;
            changed = true;
          }
          if (changed) {
            next.updatedAt = nextUpdatedAt(next.updatedAt);
            await invoke<Note>('upsert_note', { note: next });
          }
        }
      });
    }

    return writeWebArchive(() => {
      const touchedIds: string[] = [];
      memNotes = memNotes.map((n) => {
        if (!noteIds.has(n.id)) return n;
        let changed = false;
        const next: Note = { ...n };
        if (defaults.defaultFontSize !== undefined && next.defaultFontSize == null) {
          next.defaultFontSize = defaults.defaultFontSize;
          changed = true;
        }
        if (defaults.defaultFontFamily !== undefined && next.defaultFontFamily == null) {
          next.defaultFontFamily = defaults.defaultFontFamily;
          changed = true;
        }
        if (defaults.defaultLineHeight !== undefined && next.defaultLineHeight == null) {
          next.defaultLineHeight = defaults.defaultLineHeight;
          changed = true;
        }
        if (changed) {
          next.updatedAt = nextUpdatedAt(next.updatedAt);
          touchedIds.push(next.id);
          return next;
        }
        return n;
      });
      if (touchedIds.length > 0) {
        markNotesDirty(touchedIds);
      }
    });
  },

  async saveNotesOrder(orderedNotes: Note[]): Promise<void> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        const all = await this.listAllNotes();
        const currentById = new Map(all.map((n) => [n.id, n]));
        for (const incoming of orderedNotes) {
          const cur = currentById.get(incoming.id);
          if (!cur) continue;
          const patched: Note = {
            ...cur,
            sortOrder: incoming.sortOrder,
            pinned: Boolean(incoming.pinned),
            updatedAt: nextUpdatedAt(cur.updatedAt, incoming.updatedAt),
          };
          await invoke<Note>('upsert_note', { note: patched });
        }
      });
    }
    return writeWebArchive(() => {
      const updatedById = new Map(orderedNotes.map((n) => [n.id, n]));
      const touchedIds: string[] = [];
      memNotes = memNotes.map((n) => {
        const incoming = updatedById.get(n.id);
        if (!incoming) return n;
        touchedIds.push(n.id);
        return {
          ...n,
          sortOrder: incoming.sortOrder,
          pinned: Boolean(incoming.pinned),
          updatedAt: nextUpdatedAt(n.updatedAt, incoming.updatedAt),
        };
      });
      if (touchedIds.length > 0) markNotesDirty(touchedIds);
    });
  },

  async deleteNote(noteId: string): Promise<void> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(() => invoke<void>('delete_note', { noteId }));
    }
    return writeWebArchive(() => {
      const now = nextUpdatedAt();
      let touched = false;
      memNotes = memNotes.map((n) => {
        if (n.id === noteId) {
          touched = true;
          return {
            ...n,
            deleted: true,
            deletedAt: now,
            updatedAt: nextUpdatedAt(n.updatedAt, now),
          };
        }
        return n;
      });
      if (touched) markNotesDirty([noteId]);
    });
  },

  async restoreNote(noteId: string): Promise<void> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(() => invoke<void>('restore_note', { noteId }));
    }
    return writeWebArchive(() => {
      const activeSecIds = new Set(memSections.filter((s) => !s.deleted).map((s) => s.id));
      const now = nextUpdatedAt();
      let touched = false;
      memNotes = memNotes.map((n) => {
        if (n.id !== noteId) return n;
        touched = true;
        const targetSectionId = activeSecIds.has(n.sectionId) ? n.sectionId : 'giornata';
        return {
          ...n,
          sectionId: targetSectionId,
          linkedEvent: n.calendarCancelledAt && n.linkedEvent
            ? { ...n.linkedEvent, id: `local_${n.id}`, calendarId: undefined, calendarName: undefined, calendarColor: undefined }
            : n.linkedEvent,
          deleted: false,
          deletedAt: null,
          updatedAt: nextUpdatedAt(n.updatedAt, now),
        };
      });
      if (touched) markNotesDirty([noteId]);
    });
  },

  async permanentlyDeleteNote(noteId: string): Promise<void> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(() => invoke<void>('permanently_delete_note', { noteId }));
    }
    return writeWebArchive(() => {
      memNotes = memNotes.filter((n) => n.id !== noteId);
      recordPurgedIds([], [noteId]);
    });
  },

  async emptyTrash(environmentId?: string): Promise<void> {
    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        if (!environmentId) {
          return invoke<void>('empty_trash');
        }
        const [allSecs, allNts] = await Promise.all([
          invoke<Section[]>('list_all_sections'),
          invoke<Note[]>('list_all_notes'),
        ]);
        const secEnvMap = new Map(
          allSecs.map((s) => [s.id, s.environmentId || DEFAULT_ENVIRONMENT_ID])
        );
        for (const s of allSecs) {
          if (
            s.deleted &&
            !s.isDefault &&
            s.id !== 'giornata' &&
            (s.environmentId || DEFAULT_ENVIRONMENT_ID) === environmentId
          ) {
            await invoke<void>('permanently_delete_section', { sectionId: s.id });
          }
        }
        for (const n of allNts) {
          const noteEnv =
            n.sectionId === 'giornata'
              ? n.environmentId || DEFAULT_ENVIRONMENT_ID
              : secEnvMap.get(n.sectionId) || n.environmentId || DEFAULT_ENVIRONMENT_ID;
          if (n.deleted && noteEnv === environmentId) {
            await invoke<void>('permanently_delete_note', { noteId: n.id });
          }
        }
      });
    }
    return writeWebArchive(() => {
      const purgedSecIds: string[] = [];
      const purgedNoteIds: string[] = [];
      const secEnvMap = new Map(
        memSections.map((s) => [s.id, s.environmentId || DEFAULT_ENVIRONMENT_ID])
      );

      const keptSecs: Section[] = [];
      for (const s of memSections) {
        const envMatch =
          !environmentId || (s.environmentId || DEFAULT_ENVIRONMENT_ID) === environmentId;
        if (s.deleted && !s.isDefault && s.id !== 'giornata' && envMatch) {
          purgedSecIds.push(s.id);
        } else {
          keptSecs.push(s);
        }
      }
      const keptNotes: Note[] = [];
      for (const n of memNotes) {
        const noteEnv =
          n.sectionId === 'giornata'
            ? n.environmentId || DEFAULT_ENVIRONMENT_ID
            : secEnvMap.get(n.sectionId) || n.environmentId || DEFAULT_ENVIRONMENT_ID;
        const envMatch = !environmentId || noteEnv === environmentId;
        if (n.deleted && envMatch) {
          purgedNoteIds.push(n.id);
        } else {
          keptNotes.push(n);
        }
      }
      memSections = ensureDefaultGiornata(keptSecs);
      memNotes = sortNotesStable(keptNotes);
      recordPurgedIds(purgedSecIds, purgedNoteIds);
    });
  },

  async getOAuthConfig(): Promise<OAuthConfig> {
    const defaultGoogleClientId =
      '373246705745-6orft54279bn4n01uqvtfac5ql6qkend.apps.googleusercontent.com';
    const legacyGoogleClientId =
      '852899967093-mkg8e8c9cghp464gi7jf1uavuvqq2eh6.apps.googleusercontent.com';
    const defaultOAuthWorkerUrl = 'https://giorno-oauth-worker.alesplat98.workers.dev';
    if (isTauriRuntime()) {
      const cfg = await invoke<OAuthConfig>('get_oauth_config');
      const resolvedClientId =
        !cfg.googleClientId || cfg.googleClientId.trim() === legacyGoogleClientId
          ? defaultGoogleClientId
          : cfg.googleClientId;
      return {
        ...cfg,
        googleClientId: resolvedClientId,
        oauthWorkerUrl: (cfg.oauthWorkerUrl || '').trim() || defaultOAuthWorkerUrl,
      };
    }
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(LS_OAUTH_CFG);
    } catch {
      raw = null;
    }
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as OAuthConfig;
        const storedId = (parsed.googleClientId || '').trim();
        const resolvedWorkerUrl = (parsed.oauthWorkerUrl || '').trim() || defaultOAuthWorkerUrl;
        if (!storedId || storedId === legacyGoogleClientId) {
          const migrated: OAuthConfig = {
            ...parsed,
            googleClientId: defaultGoogleClientId,
            oauthWorkerUrl: resolvedWorkerUrl,
          };
          try {
            localStorage.setItem(LS_OAUTH_CFG, JSON.stringify(migrated));
          } catch {
            // ignore storage quota errors
          }
          if (storedId === legacyGoogleClientId) {
            // Token was issued for the old Google Cloud Project's appDataFolder
            clearStoredWebToken('google');
          }
          return migrated;
        }
        return {
          ...parsed,
          googleClientId: storedId,
          oauthWorkerUrl: resolvedWorkerUrl,
        };
      } catch {
        // ignore invalid json
      }
    }
    return {
      googleClientId: defaultGoogleClientId,
      googleClientSecret: '',
      microsoftClientId: '',
      oauthWorkerUrl: defaultOAuthWorkerUrl,
    };
  },

  async saveOAuthConfig(config: OAuthConfig): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>('save_oauth_config', { config });
    }
    try {
      const prevRaw = localStorage.getItem(LS_OAUTH_CFG);
      if (prevRaw) {
        const prev = JSON.parse(prevRaw) as Partial<OAuthConfig>;
        const prevId = (prev.googleClientId || '').trim();
        const nextId = (config.googleClientId || '').trim();
        if (prevId && nextId && prevId !== nextId) {
          clearStoredWebToken('google');
        }
      }
    } catch {
      // ignore
    }
    try {
      localStorage.setItem(LS_OAUTH_CFG, JSON.stringify(config));
    } catch {
      // ignore storage quota errors
    }
  },

  async getAuthStatus(): Promise<AuthStatus> {
    if (isTauriRuntime()) {
      const status = await invoke<AuthStatus>('get_auth_status');
      desktopDrivePending = status.google.connected &&
        await invoke<boolean>('has_pending_drive_changes').catch(() => desktopDrivePending);
      return status;
    }
    const gTok = getStoredWebSession('google');
    const mTok = getStoredWebSession('microsoft');
    return {
      google: gTok
        ? { connected: true, email: gTok.email, name: gTok.name, avatarUrl: gTok.avatarUrl }
        : { connected: false, email: null, name: null, avatarUrl: null },
      microsoft: mTok
        ? { connected: true, email: mTok.email, name: mTok.name, avatarUrl: mTok.avatarUrl }
        : { connected: false, email: null, name: null, avatarUrl: null },
    };
  },

  async refreshGoogleSessionIfNeeded(): Promise<boolean> {
    if (isTauriRuntime()) return true;
    const cfg = await this.getOAuthConfig();
    const tok = await ensureFreshGoogleToken(cfg.googleClientId, false, cfg.oauthWorkerUrl || '');
    return Boolean(tok);
  },

  async probeOAuthWorker(force = false): Promise<boolean> {
    if (isTauriRuntime()) return true;
    const cfg = await this.getOAuthConfig();
    if (!cfg.oauthWorkerUrl) return false;
    return probeOAuthWorker(cfg.oauthWorkerUrl, force);
  },

  proactiveRefreshOnUserGesture(): void {
    if (isTauriRuntime()) return;
    if (Date.now() - lastProactiveRefreshFailedAt < 60_000) return;
    if (!isGoogleTokenNearExpiry(20 * 60 * 1000)) return;
    this.getOAuthConfig()
      .then((cfg) => ensureFreshGoogleToken(cfg.googleClientId, true, cfg.oauthWorkerUrl || ''))
      .then((tok) => {
        lastProactiveRefreshFailedAt = tok ? 0 : Date.now();
      })
      .catch(() => {
        lastProactiveRefreshFailedAt = Date.now();
      });
  },

  async hasRemoteDriveChanged(): Promise<boolean> {
    if (isTauriRuntime()) {
      const mod = await invokeDrive<string | null>('check_remote_drive_modified_time');
      if (!mod) return false;
      return mod !== lastKnownDriveModifiedTime;
    }
    const cfg = await this.getOAuthConfig();
    assertWebAccountContext();
    const meta = await webCheckRemoteDriveModifiedTime(
      cfg.googleClientId,
      cfg.oauthWorkerUrl || ''
    );
    if (!meta.modifiedTime) return false;
    if (!lastKnownDriveModifiedTime) return true;
    return meta.modifiedTime !== lastKnownDriveModifiedTime;
  },

  async saveImportedDocumentMeta(meta: DocumentiSavedDocumentMeta): Promise<DocumentiSyncedData> {
    const add = (settings: UiSettings): DocumentiSyncedData => {
      const current = normalizeDocumentiData(settings.documentiData);
      if (current.savedDocuments.some((document) => document.id === meta.id)) return current;
      return {
        ...current,
        updatedAt: nextUpdatedAt(current.updatedAt, meta.updatedAt),
        savedDocuments: [meta, ...current.savedDocuments],
      };
    };
    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        const settings = normalizeUiSettings(await invoke<UiSettings | null>('get_ui_settings'));
        const documentiData = add(settings);
        const next = { ...settings, documentiData };
        await invoke('save_ui_settings', { settings: next });
        desktopDrivePending = true;
        replaceSyncedUiSettings(next);
        return documentiData;
      });
    }
    return writeWebArchive(() => {
      const documentiData = add(memUiSettings);
      if (!memUiSettings.documentiData?.savedDocuments.some((document) => document.id === meta.id)) {
        memUiSettings = { ...memUiSettings, documentiData };
        markUiSettingsDirty();
      }
      return documentiData;
    });
  },

  async markSavedDocumentDeleted(docId: string): Promise<DocumentiSyncedData> {
    const remove = (settings: UiSettings): DocumentiSyncedData => {
      const current = normalizeDocumentiData(settings.documentiData);
      const doc = current.savedDocuments.find((item) => item.id === docId);
      if (!doc || doc.deleted) return current;
      const now = nextUpdatedAt(doc.updatedAt, current.updatedAt);
      return { ...current, updatedAt: now, savedDocuments: current.savedDocuments.map((item) =>
        item.id === docId ? { ...item, annotations: [], deleted: true, deletedAt: now, updatedAt: now } : item) };
    };
    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        const settings = normalizeUiSettings(await invoke<UiSettings | null>('get_ui_settings'));
        const documentiData = remove(settings);
        const next = { ...settings, documentiData };
        await invoke('save_ui_settings', { settings: next });
        desktopDrivePending = true;
        replaceSyncedUiSettings(next);
        return documentiData;
      });
    }
    const result = await writeWebArchive(() => {
      const documentiData = remove(memUiSettings);
      if (memUiSettings.documentiData?.savedDocuments.some((doc) => doc.id === docId && !doc.deleted)) {
        memUiSettings = { ...memUiSettings, documentiData };
        markUiSettingsDirty();
      }
      return documentiData;
    });
    replaceSyncedUiSettings(committedUiSettings);
    return result;
  },

  async queueSavedDocumentDeletion(docId: string): Promise<DocumentiSyncedData> {
    // The intent survives a reload or failure between the PDF and metadata archives.
    await queueDocumentPdfDeletion(docId);
    return this.markSavedDocumentDeleted(docId);
  },

  async recoverPendingDocumentMetadata(): Promise<void> {
    for (const record of await listPendingDocumentPdfs()) {
      if (record.pendingDelete) await this.markSavedDocumentDeleted(record.id);
      else if (record.pendingMetadata) await this.saveImportedDocumentMeta(record.pendingMetadata);
    }
  },

  async hasPendingDocumentPdfs(): Promise<boolean> {
    return (await listPendingDocumentPdfs()).length > 0;
  },

  async flushPendingDocumentPdfs(): Promise<void> {
    for (const record of await listPendingDocumentPdfs()) {
      assertWebAccountContext();
      if (record.pendingDelete) {
        await this.markSavedDocumentDeleted(record.id);
        await this.deleteDocumentPdfFromSync(record.id);
        await markDocumentPdfDeleted(record);
        continue;
      }
      // Recover an interrupted import: the same IndexedDB record contains both
      // the original PDF and its initial metadata. Existing tombstones win.
      const current = record.pendingMetadata
        ? await this.saveImportedDocumentMeta(record.pendingMetadata)
        : normalizeDocumentiData((await this.loadUiSettings()).documentiData);
      if (!current.savedDocuments.some((doc) => doc.id === record.id && doc.deleted)) {
        await this.uploadDocumentPdfToSync(record.id, new Uint8Array(record.data));
      }
      await markDocumentPdfUploaded(record);
    }
  },

  async clearLocalAccountData(): Promise<void> {
    if (await this.hasPendingDocumentPdfs()) {
      throw new Error('Completa il caricamento dei PDF prima di disconnetterti.');
    }
    if (isTauriRuntime()) {
      await enqueueTauriWrite(async () => {
        await invoke<void>('clear_local_account_data');
        desktopDrivePending = false;
        pendingDesktopUiPatches.clear();
        memUiSettings = buildCleanDefaultUiSettings();
      });
    } else {
      await writeWebArchive(() => {
        if ([memDirty.sections, memDirty.notes, memDirty.purgedSections, memDirty.purgedNotes]
          .some((revisions) => Object.keys(revisions).length > 0) || memDirty.uiSettingsRev) {
          throw new Error('Completa la sincronizzazione prima di disconnetterti.');
        }
        memSections = ensureDefaultGiornata([]);
        memNotes = [];
        memPurged = { sections: [], notes: [] };
        memDirty = emptyDirtyStore();
        syncedNotes = {};
        pendingWebUiPatches.clear();
        memUiSettings = buildCleanDefaultUiSettings();
        lastSyncedAt = null;
        accountEpoch += 1;
        localRevision += 1;
      }, true);
    }
    lastKnownDriveModifiedTime = null;
    clearGoogleCalendarMetaCache();
    clearAttachmentCache();
    await clearAllDocumentPdfBytes();
    try {
      localStorage.removeItem(LS_SECTIONS);
      localStorage.removeItem(LS_NOTES);
      localStorage.removeItem(LS_PURGED);
      localStorage.removeItem(LS_DIRTY_SYNC);
      localStorage.removeItem(LS_LAST_SYNCED_AT);
      localStorage.removeItem(LS_UI_SETTINGS);
      localStorage.removeItem(LS_THEME);
      localStorage.removeItem(LS_SECTION_SORT);
      localStorage.removeItem(LS_NOTE_SORT_MODES);
      localStorage.removeItem(LS_SIDEBAR_WIDTH);
      localStorage.removeItem(LS_NOTES_COL_WIDTH);
      localStorage.removeItem(LS_EVENT_TITLE_OVERRIDES);
      localStorage.removeItem(LS_EVENT_TIME_OVERRIDES);
      localStorage.removeItem(LS_OFFLINE_OK);
      localStorage.removeItem(`${STORAGE_PREFIX}seen_cal_events_v1`);
    } catch {
      // ignore storage errors
    }
  },

  async loginGoogle(): Promise<AuthStatus> {
    if (isTauriRuntime()) {
      return invoke<AuthStatus>('login_google');
    }
    const cfg = await this.getOAuthConfig();
    await webLoginGoogle(cfg.googleClientId, {
      forceAccountSelect: true,
      workerUrl: cfg.oauthWorkerUrl || '',
    });
    return this.getAuthStatus();
  },

  async reconnectGoogleInteractive(requestConsent = false): Promise<AuthStatus> {
    if (isTauriRuntime()) {
      return invoke<AuthStatus>('login_google');
    }
    const cfg = await this.getOAuthConfig();
    if (requestConsent) {
      await webLoginGoogle(cfg.googleClientId, {
        forceAccountSelect: false,
        workerUrl: cfg.oauthWorkerUrl || '',
        requestConsent: true,
      });
    } else {
      await webReconnectGoogleInteractive(cfg.googleClientId, cfg.oauthWorkerUrl || '');
    }
    return this.getAuthStatus();
  },

  async loginMicrosoft(): Promise<AuthStatus> {
    if (isTauriRuntime()) {
      return invoke<AuthStatus>('login_microsoft');
    }
    const cfg = await this.getOAuthConfig();
    await webLoginMicrosoft(cfg.microsoftClientId);
    return this.getAuthStatus();
  },

  async logoutProvider(provider: 'google' | 'microsoft'): Promise<AuthStatus> {
    if (isTauriRuntime()) {
      if (provider === 'google') {
        lastKnownDriveModifiedTime = null;
        clearGoogleCalendarMetaCache();
      }
      return invoke<AuthStatus>('logout_provider', { provider });
    }
    if (provider !== 'google') {
      clearStoredWebToken(provider);
      return this.getAuthStatus();
    }
    const logout = async () => {
      const cfg = await this.getOAuthConfig();
      const session = getStoredWebSession('google');
      await this.clearLocalAccountData();
      assertWebAccountContext();
      clearStoredWebToken('microsoft');
      clearStoredWebToken('google');
      const workerBase = (cfg.oauthWorkerUrl || '').trim().replace(/\/+$/, '');
      if (workerBase) {
        void fetch(`${workerBase}/oauth/logout`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ encrypted_session: session?.encryptedSession || undefined }),
        }).catch(() => {});
      }
      return this.getAuthStatus();
    };
    return navigator.locks
      ? navigator.locks.request(`${STORAGE_PREFIX}drive_sync`, logout)
      : logout();
  },

  async getWorkerSession(): Promise<string | null> {
    if (isTauriRuntime()) {
      return invoke<string | null>('get_worker_session').catch(() => null);
    }
    return getStoredWebSession('google')?.encryptedSession || null;
  },

  async syncGoogleDrive(mode: DriveSyncMode = 'normal'): Promise<ExtendedSyncResult> {
    if (isTauriRuntime()) {
      await this.flushPendingDocumentPdfs();
      return enqueueTauriWrite(async () => {
        const res = await invokeDrive<SyncResult>('sync_google_drive', { mode }).catch(async (error) => {
          desktopDrivePending = await invoke<boolean>('has_pending_drive_changes').catch(() => desktopDrivePending);
          throw error;
        });
        try {
          const allNotes = await invoke<Note[]>('list_all_notes');
          const { notes: reconciled, changedIds } = reconcileSyncedNotes(allNotes, nextUpdatedAt);
          if (changedIds.length > 0) {
            const changedSet = new Set(changedIds);
            for (const n of reconciled) {
              if (changedSet.has(n.id)) {
                await invoke<Note>('upsert_note', { note: n });
              }
            }
          }
        } catch {
          // ignore reconciliation errors on older binaries
        }
        const remoteUi = await invoke<UiSettings | null>('get_ui_settings');
        if (remoteUi) {
          replaceSyncedUiSettings(remoteUi);
        }
        const migrated = mode === 'normal'
          ? migrateLegacyAiPreferences(normalizeUiSettings(remoteUi))
          : null;
        if (migrated) {
          await invoke('save_ui_settings', { settings: migrated });
          saveLocalAiKeys(readLocalAiKeys());
          replaceSyncedUiSettings(migrated);
        }
        lastKnownDriveModifiedTime = res.remoteModifiedTime ?? null;
        desktopDrivePending = await invoke<boolean>('has_pending_drive_changes').catch(() => desktopDrivePending);
        return { ...res, dirtyDuringUpload: desktopDrivePending, uiSettings: memUiSettings };
      });
    }

    const synchronize = async (): Promise<ExtendedSyncResult> => {
      await readWebArchive();
      await this.flushPendingDocumentPdfs();
      const cfg = await this.getOAuthConfig();
      assertWebAccountContext();
      const hasSyncedBefore = Boolean(lastSyncedAt);
      const syncAccountEpoch = accountEpoch;

      const readFresh = () => ({
        revision: localRevision,
        hasSyncedBefore,
        syncedNotes,
        dirtySectionIds: Object.keys(memDirty.sections),
        dirtyNoteIds: Object.keys(memDirty.notes),
        dirtyPurgedSectionIds: Object.keys(memDirty.purgedSections),
        dirtyPurgedNoteIds: Object.keys(memDirty.purgedNotes),
        uiSettingsDirty: memDirty.uiSettingsRev > 0,
        sections: memSections.map((s) => ({ ...s })),
        notes: memNotes.map((n) => ({ ...n })),
        purgedSectionIds: [...memPurged.sections],
        purgedNoteIds: [...memPurged.notes],
        uiSettings: normalizeUiSettings(memUiSettings),
      });

      const outcome = await webSyncGoogleDrive(
        readFresh,
        cfg.googleClientId,
        mode,
        cfg.oauthWorkerUrl || '',
        () => this.flushPendingDocumentPdfs()
      );

      const writeRes = await writeWebArchive(() => {
        if (accountEpoch !== syncAccountEpoch) throw new Error('Account cambiato durante la sincronizzazione.');
        const previousAiJson = JSON.stringify(memUiSettings.aiPreferences);
        const upRev = outcome.uploadedRevision;
        for (const revisions of [memDirty.sections, memDirty.notes, memDirty.purgedSections, memDirty.purgedNotes]) {
          for (const [id, rev] of Object.entries(revisions)) {
            if (rev <= upRev) delete revisions[id];
          }
        }
        if (memDirty.uiSettingsRev <= upRev) memDirty.uiSettingsRev = 0;

        const purgedSections = new Set([...outcome.purgedSectionIds, ...Object.keys(memDirty.purgedSections)]);
        const purgedNotes = new Set([...outcome.purgedNoteIds, ...Object.keys(memDirty.purgedNotes)]);
        const sections = new Map(outcome.sections.map((section) => [section.id, section]));
        const notes = new Map(outcome.notes.map((note) => [note.id, note]));
        const sectionEnvMap = new Map(
          [...memSections, ...outcome.sections].map((s) => [s.id, s.environmentId || DEFAULT_ENVIRONMENT_ID])
        );
        for (const section of memSections) if (memDirty.sections[section.id]) sections.set(section.id, section);
        for (const note of memNotes) {
          if (!memDirty.notes[note.id]) continue;
          if (!note.deleted && (purgedNotes.has(note.id) || purgedSections.has(note.sectionId))) {
            const envId =
              note.sectionId === 'giornata'
                ? note.environmentId || DEFAULT_ENVIRONMENT_ID
                : sectionEnvMap.get(note.sectionId) || note.environmentId || DEFAULT_ENVIRONMENT_ID;
            const copy = recoverNoteAfterRemotePurge(note, envId);
            notes.set(copy.id, copy);
            delete memDirty.notes[note.id];
            markNotesDirty([copy.id]);
          } else {
            notes.set(note.id, note);
          }
        }

        memSections = ensureDefaultGiornata([...sections.values()].filter((section) => !purgedSections.has(section.id)));
        const filteredNotes = [...notes.values()].filter(
          (note) => !purgedNotes.has(note.id) && !purgedSections.has(note.sectionId)
        );
        const { notes: reconciledNotes, changedIds: reconciledIds } = reconcileSyncedNotes(
          filteredNotes,
          nextUpdatedAt
        );
        if (reconciledIds.length > 0) {
          markNotesDirty(reconciledIds);
        }
        memNotes = sortNotesStable(reconciledNotes);
        memPurged = { sections: [...purgedSections].filter((id) => id !== 'giornata'), notes: [...purgedNotes] };
        if (!memDirty.uiSettingsRev) memUiSettings = normalizeUiSettings(outcome.uiSettings);
        for (const entry of outcome.syncedNoteBases) syncedNotes[entry.id] = entry.base;
        const activeNoteIds = new Set(memNotes.map((n) => n.id));
        for (const id of Object.keys(syncedNotes)) {
          if (purgedNotes.has(id) || !activeNoteIds.has(id)) delete syncedNotes[id];
        }
        lastSyncedAt = outcome.result.syncedAt;

        const migrated = mode === 'normal' ? migrateLegacyAiPreferences(memUiSettings) : null;
        let migratedAi = false;
        if (migrated) {
          memUiSettings = migrated;
          markUiSettingsDirty();
          migratedAi = true;
        }
        return {
          result: {
            ...outcome.result,
            dirtyDuringUpload: [memDirty.sections, memDirty.notes, memDirty.purgedSections, memDirty.purgedNotes]
              .some((revisions) => Object.keys(revisions).length > 0) || memDirty.uiSettingsRev > 0,
            uiSettings: memUiSettings,
          },
          previousAiJson,
          migratedAi,
        };
      });
      if (writeRes.migratedAi) {
        saveLocalAiKeys(readLocalAiKeys());
      }
      if (outcome.remoteModifiedTime) lastKnownDriveModifiedTime = outcome.remoteModifiedTime;
      replaceSyncedUiSettings(writeRes.result.uiSettings!, true, writeRes.previousAiJson);
      return writeRes.result;
    };
    return navigator.locks
      ? navigator.locks.request(`${STORAGE_PREFIX}drive_sync`, synchronize)
      : synchronize();

  },

  async listGoogleCalendars(): Promise<GoogleCalendarInfo[]> {
    if (isTauriRuntime()) {
      return invoke<GoogleCalendarInfo[]>('list_google_calendars');
    }
    const cfg = await this.getOAuthConfig();
    assertWebAccountContext();
    return webListGoogleCalendars(cfg.googleClientId, cfg.oauthWorkerUrl || '');
  },

  async checkCalendarCancellations(lookups: CalendarEventLookup[]): Promise<string[]> {
    if (lookups.length === 0) return [];
    if (isTauriRuntime()) return invoke<string[]>('check_calendar_cancellations', { lookups });
    const cfg = await this.getOAuthConfig();
    return webCheckCalendarCancellations(
      lookups, cfg.googleClientId, cfg.microsoftClientId, cfg.oauthWorkerUrl || ''
    );
  },

  async migrateCalendarEventIds(availableCalendarIds: string[]): Promise<{
    notes: Note[]; uiSettings: UiSettings; changed: boolean; settingsChanged: boolean;
  } | null> {
    // dev is a web PWA. Native clients still emit legacy IDs.
    if (isTauriRuntime()) return null;
    const result = await writeWebArchive(() => {
      const migrated = migrateGoogleEventIdentities(memNotes, memUiSettings, availableCalendarIds);
      const changedIds = new Set(migrated.changedNotes.map((note) => note.id));
      if (changedIds.size) {
        memNotes = sortNotesStable(migrated.notes.map((note) => changedIds.has(note.id)
          ? { ...note, updatedAt: nextUpdatedAt(note.updatedAt) } : note));
        markNotesDirty([...changedIds]);
      }
      if (migrated.settingsChanged) {
        memUiSettings = { ...migrated.settings, updatedAt: nextUpdatedAt(memUiSettings.updatedAt) };
        markUiSettingsDirty();
      }
      return { notes: memNotes, uiSettings: memUiSettings,
        changed: changedIds.size > 0 || migrated.settingsChanged, settingsChanged: migrated.settingsChanged };
    });
    if (result.settingsChanged) replaceSyncedUiSettings(committedUiSettings);
    return result;
  },

  async applyCalendarCancellations(environmentId: string, events: CalendarEvent[]): Promise<Note[]> {
    if (events.length === 0) return [];

    const collectChanges = (notes: Note[], purgedIds: Set<string>) => {
      const remaining = new Map(events.map((event) => [event.id, event]));
      const cancelledIds = new Set(remaining.keys());
      const now = nextUpdatedAt();
      const changes: Note[] = [];
      for (const note of notes) {
        const linkedId = note.linkedEvent?.id;
        if (!linkedId || !cancelledIds.has(linkedId) || note.sectionId !== 'giornata' ||
            (note.environmentId || DEFAULT_ENVIRONMENT_ID) !== environmentId) continue;
        remaining.delete(linkedId);
        if (!note.calendarCancelledAt) {
          changes.push({
            ...note,
            deleted: true,
            deletedAt: note.deletedAt || now,
            calendarCancelledAt: now,
            updatedAt: nextUpdatedAt(note.updatedAt, now),
          });
        }
      }
      for (const event of remaining.values()) {
        const id = `calendar-trash:${encodeURIComponent(environmentId)}:${encodeURIComponent(event.id)}`;
        if (purgedIds.has(id)) continue;
        changes.push({
          id,
          sectionId: 'giornata',
          environmentId,
          dateIso: event.dateIso,
          title: event.title,
          contentHtml: '',
          linkedEvent: event,
          deleted: true,
          deletedAt: now,
          calendarCancelledAt: now,
          createdAt: now,
          updatedAt: now,
        });
      }
      return changes;
    };

    if (isTauriRuntime()) {
      return enqueueTauriWrite(async () => {
        const [notes, purgedIds] = await Promise.all([
          this.listAllNotes(),
          invoke<string[]>('list_purged_note_ids'),
        ]);
        const changes = collectChanges(notes, new Set(purgedIds));
        if (changes.length > 0) {
          await invoke('save_transferred_content', {
            sections: [], notes: changes, expectedSections: [], expectedNotes: [],
          });
        }
        return changes;
      });
    }

    return writeWebArchive(() => {
      const changes = collectChanges(memNotes, new Set(memPurged.notes));
      if (changes.length === 0) return [];
      const updatedIds = new Set(changes.map((note) => note.id));
      const nextNotes = sortNotesStable([...memNotes.filter((note) => !updatedIds.has(note.id)), ...changes]);
      memNotes = nextNotes;
      markNotesDirty([...updatedIds]);
      return changes;
    });
  },

  async fetchCalendarEventsWithMeta(
    startIso: string,
    endIso: string,
    environmentId?: string
  ): Promise<CalendarFetchResult> {
    hydrateUiSettingsMirrorIfNeeded();
    const targetEnvId = environmentId || memUiSettings.activeEnvironmentId;
    const activeEnv =
      memUiSettings.environments.find((e) => e.id === targetEnvId) ||
      memUiSettings.environments[0];
    const effectiveGoogleCals =
      activeEnv && activeEnv.googleCalendars !== undefined
        ? activeEnv.googleCalendars
        : memUiSettings.googleCalendars;
    const includeTeams = activeEnv ? activeEnv.includeTeams !== false : true;

    if (isTauriRuntime()) {
      return invoke<CalendarFetchResult>('fetch_calendar_events', {
        startIso,
        endIso,
        selectedGoogleCalendars: effectiveGoogleCals,
        includeTeams,
      });
    }
    const cfg = await this.getOAuthConfig();
    assertWebAccountContext();
    const res = await webFetchCalendarEventsWithMeta(
      startIso,
      endIso,
      cfg.googleClientId,
      includeTeams ? cfg.microsoftClientId : '',
      cfg.oauthWorkerUrl || '',
      effectiveGoogleCals
    );
    return {
      events: includeTeams ? res.events : res.events.filter((e) => !e.id.startsWith('teams_')),
      succeededGoogleCalendarIds: res.succeededGoogleCalendarIds,
      succeededTeams: includeTeams && res.succeededTeams,
    };
  },

  async fetchCalendarEvents(
    startIso: string,
    endIso: string,
    environmentId?: string
  ): Promise<CalendarEvent[]> {
    const res = await this.fetchCalendarEventsWithMeta(startIso, endIso, environmentId);
    return res.events;
  },

  async openExternalUrl(url: string): Promise<void> {
    const trimmed = (url || '').trim();
    if (!trimmed) return;
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error('URL non valido.');
    }
    if (!['https:', 'http:', 'mailto:', 'msteams:'].includes(parsed.protocol)) {
      throw new Error(`Protocollo non consentito: ${parsed.protocol}`);
    }
    if (isTauriRuntime()) {
      await invoke<void>('open_external_url', { url: parsed.toString() });
      return;
    }
    if (typeof window !== 'undefined') {
      window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
    }
  },

  async listGoogleDriveFolders(
    parentId = 'root',
    searchQuery = ''
  ): Promise<GoogleDriveFolder[]> {
    if (isTauriRuntime()) {
      return invokeDrive<GoogleDriveFolder[]>('list_google_drive_folders', {
        parentId,
        searchQuery,
      });
    }
    const cfg = await this.getOAuthConfig();
    assertWebAccountContext();
    return webListGoogleDriveFolders(
      cfg.googleClientId,
      cfg.oauthWorkerUrl || '',
      parentId,
      searchQuery
    );
  },

  async createGoogleDriveFolder(
    name: string,
    parentId = 'root'
  ): Promise<GoogleDriveFolder> {
    if (isTauriRuntime()) {
      return invokeDrive<GoogleDriveFolder>('create_google_drive_folder', {
        name,
        parentId,
      });
    }
    const cfg = await this.getOAuthConfig();
    assertWebAccountContext();
    return webCreateGoogleDriveFolder(
      cfg.googleClientId,
      cfg.oauthWorkerUrl || '',
      name,
      parentId
    );
  },

  async uploadPdfToGoogleDrive(
    name: string,
    parentId: string,
    pdfBytes: Uint8Array
  ): Promise<GoogleDriveUploadResult> {
    if (isTauriRuntime()) {
      return invokeDrive<GoogleDriveUploadResult>('upload_pdf_to_google_drive', {
        name,
        parentId: parentId || 'root',
        dataBase64: bytesToBase64(pdfBytes),
      });
    }
    const cfg = await this.getOAuthConfig();
    assertWebAccountContext();
    return webUploadPdfToGoogleDrive(
      cfg.googleClientId,
      cfg.oauthWorkerUrl || '',
      name,
      parentId || 'root',
      pdfBytes
    );
  },

  async uploadDocumentPdfToSync(docId: string, pdfBytes: Uint8Array): Promise<void> {
    if (isTauriRuntime()) {
      const fileName = drivePdfArchiveName(docId, false);
      await invokeDrive<void>('upload_app_data_binary', {
        name: fileName,
        mimeType: 'application/pdf',
        dataBase64: bytesToBase64(pdfBytes),
      });
      return;
    }
    const cfg = await this.getOAuthConfig();
    assertWebAccountContext();
    await webUploadAppDataPdf(cfg.googleClientId, cfg.oauthWorkerUrl || '', docId, pdfBytes);
  },

  async downloadDocumentPdfFromSync(docId: string): Promise<Uint8Array | null> {
    if (isTauriRuntime()) {
      const fileName = drivePdfArchiveName(docId, false);
      const b64 = await invokeDrive<string | null>('download_app_data_binary', {
        name: fileName,
      });
      return b64 ? base64ToBytes(b64) : null;
    }
    const cfg = await this.getOAuthConfig();
    assertWebAccountContext();
    return webDownloadAppDataPdf(cfg.googleClientId, cfg.oauthWorkerUrl || '', docId);
  },

  async deleteDocumentPdfFromSync(docId: string): Promise<void> {
    if (isTauriRuntime()) {
      const fileName = drivePdfArchiveName(docId, false);
      await invokeDrive<void>('delete_app_data_binary', { name: fileName });
      return;
    }
    const cfg = await this.getOAuthConfig();
    assertWebAccountContext();
    await webDeleteAppDataPdf(cfg.googleClientId, cfg.oauthWorkerUrl || '', docId);
  },
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
