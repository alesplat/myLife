import { canonicalizeGoogleEvent, googleProviderEventId } from './utils/googleEventIdentity';
import { hasWebAccountContextChanged, LS_GOOGLE_TOKEN, webStoragePrefix } from './services/webOAuth';
import { NoteDisplayContext } from './utils/noteDisplayContext';
import { BulkActionDialog, bulkCalendarEventKey, type BulkAction, type BulkKind, type BulkSelectionControls } from './components/BulkSelection';
import { exportRecoveryNote } from './utils/exportNotes';
import type { CalendarEventLookup } from './utils/calendarCancellation';
import { giornataCalendarRange } from './utils/calendarMonthDays';
import { AI_PREFERENCES_SAVED_EVENT } from './services/aiPreferences';
import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  format,
  isToday,
  parseISO,
  subDays,
} from 'date-fns';
import { RefreshCw, AlertTriangle, Cloud, CloudOff, History, LogOut, ArrowLeft, X } from 'lucide-react';
import {
  backend,
  isTauriRuntime,
  DriveSyncError,
  DEFAULT_ENVIRONMENT_ID,
  DEFAULT_ENVIRONMENTS,
  isAuthExpiredError,
  isMobileViewport,
  LS_OFFLINE_OK,
  nextUpdatedAt,
  onExternalStorageChange,
  UI_SETTINGS_SAVE_FAILED_EVENT,
  ARCHIVE_READ_FAILED_EVENT,
  preloadGoogleIdentityServices,
  resolveDefaultEnvironmentId,
  type CalendarFetchResult,
  type DriveSyncMode,
} from './services/backend';
import { SECTION_PALETTES, buildSurfaceThemeVars } from './theme';
import {
  appendDateBlockToHtml,
  computeSyncedNotePatches,
  encodeTrashedDateBlockContent,
  extractAllDateBlocksWithIndex,
  normalizeHtmlForEditorCompare,
  insertDateBlockAtIndexInHtml,
  parseTrashedDateBlockContent,
  remapDateBlockLinks,
  removeDateBlockAtIndex,
  updateDateBlockAtIndexInHtml,
} from './utils/dateBlockSync';
import { createId } from './utils/createId';
import { isNoteContentEmpty } from './utils/noteContent';
import { publishDateBlockContext } from './utils/dateBlockContext';
import type {
  DateBlockActionEventDetail,
  DeleteDateBlockEventDetail,
  OpenDateBlockLinkSyncEventDetail,
} from './extensions/DateSectionBlock';
import { LoginScreen } from './components/LoginScreen';
import { TopBar } from './components/TopBar';
import { DesktopWindowTitleBar } from './components/DesktopWindowControls';
import { Sidebar } from './components/Sidebar';
import { CalendarColumn } from './components/CalendarColumn';
import { NoteEditor, type NotePatch } from './components/NoteEditor';
import { GiornataFeedView } from './components/GiornataFeedView';
import { TrashView } from './components/TrashView';
import { TodoBoardView, type CreateTodoPayload } from './components/TodoBoardView';
import { FinanzeView } from './components/FinanzeView';
import { DocumentiView } from './components/DocumentiView';
import {
  createDefaultFinanzeData,
  normalizeFinanzeData,
  type FinanzeWorkbookData,
} from './utils/finanzeEngine';
import {
  createDefaultDocumentiData,
  normalizeDocumentiData,
  type DocumentiSyncedData,
  type DocumentiSavedDocumentMeta,
} from './utils/documentiEngine';
import {
  DEFAULT_TODO_CHECKLIST_HTML,
  getEffectiveTodoStatus,
  resolveAutoTodoStatusOnEdit,
} from './utils/todoChecklist';
import {
  EnvironmentTransferModal,
  type EnvironmentTransferSource,
  type EnvironmentTransferTarget,
} from './components/EnvironmentTransferModal';
import { LinkSyncModal, type SyncLinkItem } from './components/LinkSyncModal';
import { NoteHistoryDialog } from './components/NoteHistoryDialog';
import {
  CommandPaletteModal,
  ConfirmModal,
  NewSectionModal,
  SettingsModal,
  type SettingsModalTab,
} from './components/Modals';
import {
  eventIdBelongsToCalendar,
  isCalendarEventEnabledInEnvironment,
} from './utils/calendarBadge';
import type {
  AuthStatus,
  CalendarEvent,
  EventTimeOverride,
  EnvironmentPreferences,
  GiornataDateVisibility,
  GoogleCalendarInfo,
  Note,
  NoteSortMode,
  OAuthConfig,
  Section,
  SectionColorKey,
  SectionSortMode,
  SelectedGoogleCalendar,
  StaticSurfaceColor,
  SurfaceTintMode,
  ThemeMode,
  UiDensity,
  UiFontScale,
  UiSettings,
  WorkspaceEnvironment,
} from './types';

function isPinnedSection(section: Section): boolean {
  return section.isDefault || section.id === 'giornata';
}

function sortNotesDeterministic(list: Note[]): Note[] {
  return [...list].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
  );
}

function readOfflinePreference(): boolean {
  try {
    return localStorage.getItem(LS_OFFLINE_OK) === '1';
  } catch {
    return false;
  }
}

const LS_SEEN_CAL_EVENTS = `${webStoragePrefix}seen_cal_events_v1`;

type SeenCalEventsStore = Record<string, Record<string, CalendarEvent>>;

function readSeenCalEventsStore(): SeenCalEventsStore {
  try {
    const raw = localStorage.getItem(LS_SEEN_CAL_EVENTS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SeenCalEventsStore) : {};
  } catch {
    return {};
  }
}

function writeSeenCalEventsStore(store: SeenCalEventsStore): void {
  try {
    localStorage.setItem(LS_SEEN_CAL_EVENTS, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}

interface ConfirmDialogState {
  title: string;
  message: string;
  confirmLabel: string;
  secondaryLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onSecondary?: () => void | Promise<void>;
}

interface ToastBannerState {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface CitationReturnSnapshot {
  environmentId: string;
  sectionId: string;
  isTodoView: boolean;
  isFinanzeView?: boolean;
  isDocumentiView?: boolean;
  isTrashView: boolean;
  selectedDateIso: string;
  activeNoteId: string | null;
  mobileNavOpen: boolean;
  mobileEditorOpen: boolean;
  originLabel: string;
}

type CloudBootStage = 'booting' | 'syncing' | 'reauth' | 'network-error' | 'ready';

interface DriveSyncIssue {
  kind: 'auth' | 'temporary' | 'permission' | 'request';
  message: string;
  retryAt: number | null;
}

export const App: React.FC = () => {
  const initialUi = useMemo(() => backend.getUiSettings(), []);

  const [legacyPreferences, setLegacyPreferences] = useState(initialUi);
  const [finanzeData, setFinanzeData] = useState<FinanzeWorkbookData>(() =>
    initialUi.finanzeData ? normalizeFinanzeData(initialUi.finanzeData) : createDefaultFinanzeData()
  );
  const [documentiData, setDocumentiData] = useState<DocumentiSyncedData>(() =>
    initialUi.documentiData ? normalizeDocumentiData(initialUi.documentiData) : createDefaultDocumentiData()
  );
  const [cloudBootStage, setCloudBootStage] = useState<CloudBootStage>('booting');
  const [cloudBootError, setCloudBootError] = useState<string | null>(null);
  const [offlineBypass, setOfflineBypass] = useState<boolean>(
    readOfflinePreference
  );

  // Store ALL sections and notes (including trashed ones so Cestino stays in sync)
  const [allSections, setAllSections] = useState<Section[]>([]);
  const [allNotes, setAllNotes] = useState<Note[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [oauthConfig, setOAuthConfig] = useState<OAuthConfig>({
    googleClientId: '',
    googleClientSecret: '',
    microsoftClientId: '',
  });
  const [auth, setAuth] = useState<AuthStatus>({
    google: { connected: false },
    microsoft: { connected: false },
  });

  const [bulkSelection, setBulkSelection] = useState<{ kind: BulkKind; scope: string; ids: Set<string> } | null>(null);
  const [bulkRequest, setBulkRequest] = useState<{
    kind: BulkKind; action: BulkAction; ids: string[]; environmentId: string; sectionId: string;
  } | null>(null);
  const [activeSectionId, setActiveSectionId] = useState<string>('giornata');
  const [isTrashView, setIsTrashViewRaw] = useState<boolean>(false);
  const [isTodoView, setIsTodoView] = useState<boolean>(false);
  const [isFinanzeView, setIsFinanzeView] = useState<boolean>(false);
  const [isDocumentiView, setIsDocumentiView] = useState<boolean>(false);
  // Every navigation path already resets the trash view: reuse it to leave To-Do, Finanze, and Documenti too.
  const setIsTrashView = useCallback((value: boolean) => {
    setIsTodoView(false);
    setIsFinanzeView(false);
    setIsDocumentiView(false);
    setIsTrashViewRaw(value);
  }, []);
  const [selectedDateIso, setSelectedDateIso] = useState<string>(() =>
    format(new Date(), 'yyyy-MM-dd')
  );
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);

  const [showSearch, setShowSearch] = useState(false);
  const [showNewSection, setShowNewSection] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsModalTab>('preferences');
  useEffect(() => {
    const onOpenAiSettings = () => {
      setSettingsInitialTab('ai');
      setShowSettings(true);
    };
    window.addEventListener('giorno:open-ai-settings', onOpenAiSettings);
    return () => window.removeEventListener('giorno:open-ai-settings', onOpenAiSettings);
  }, []);
  const [transferSource, setTransferSource] = useState<EnvironmentTransferSource | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [toast, setToast] = useState<ToastBannerState | null>(null);
  const [citationBackStack, setCitationBackStack] = useState<CitationReturnSnapshot[]>([]);

  const [authLoading, setAuthLoading] = useState<'google' | 'microsoft' | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [driveSyncIssue, setDriveSyncIssue] = useState<DriveSyncIssue | null>(null);
  const googleSessionExpired = driveSyncIssue?.kind === 'auth';
  const [online, setOnline] = useState(navigator.onLine);
  const localDrafts = useRef(new Map<string, {
    note: Note;
    error: string | null;
    retry: () => void;
  }>());
  const uncreatedNotes = useRef(new Set<string>());
  const [localWrites, setLocalWrites] = useState<Record<string, 'saving' | 'error'>>({});
  const localWriteTimersRef = useRef<Map<string, number>>(new Map());
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ noteId?: string } | null>(null);
  const historyAvailable = !isTauriRuntime() && auth.google.connected;
  const openNoteHistory = useCallback((noteId: string) => setHistoryTarget({ noteId }), []);

  useEffect(() => {
    const timers = localWriteTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const changed = () => setOnline(navigator.onLine);
    window.addEventListener('online', changed);
    window.addEventListener('offline', changed);
    return () => {
      window.removeEventListener('online', changed);
      window.removeEventListener('offline', changed);
    };
  }, []);

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (!localDrafts.current.size) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, []);

  const withLocalDrafts = useCallback((notes: Note[]) => {
    const byId = new Map(notes.map((note) => [note.id, note]));
    for (const [id, draft] of localDrafts.current) byId.set(id, draft.note);
    return [...byId.values()];
  }, []);

  const [lastSyncedAtIso, setLastSyncedAtIso] = useState<string | null>(null);
  const lastSyncedLabel = useMemo(() => {
    if (!lastSyncedAtIso) return null;
    try {
      const d = parseISO(lastSyncedAtIso);
      return isToday(d) ? format(d, 'HH:mm:ss') : format(d, 'dd/MM HH:mm');
    } catch {
      return null;
    }
  }, [lastSyncedAtIso]);
  const lastSyncedFullLabel = useMemo(() => {
    if (!lastSyncedAtIso) return null;
    try {
      return format(parseISO(lastSyncedAtIso), 'dd/MM/yyyy HH:mm:ss');
    } catch {
      return null;
    }
  }, [lastSyncedAtIso]);
  const [syncDiagnostics, setSyncDiagnostics] = useState<{
    driveFileId: string;
    sectionsCount: number;
    notesCount: number;
  } | null>(null);

  const [noteSortModesBySection, setNoteSortModesBySection] = useState<
    Record<string, NoteSortMode>
  >(initialUi.noteSortModesBySection);
  const [sidebarWidth, setSidebarWidth] = useState<number>(initialUi.sidebarWidth);
  const [notesColWidth, setNotesColWidth] = useState<number>(initialUi.notesColWidth);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mylife_sidebar_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const [notesColCollapsed, setNotesColCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mylife_notes_col_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('mylife_sidebar_collapsed_v1', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const toggleNotesColCollapsed = useCallback(() => {
    setNotesColCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('mylife_notes_col_collapsed_v1', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const [eventTitleOverrides, setEventTitleOverrides] = useState<Record<string, string>>(
    initialUi.eventTitleOverrides
  );
  const [eventTimeOverrides, setEventTimeOverrides] = useState<Record<string, EventTimeOverride>>(
    initialUi.eventTimeOverrides
  );

  const [resizingPane, setResizingPane] = useState<'sidebar' | 'notes' | null>(null);
  const [focusTitleNoteId, setFocusTitleNoteId] = useState<string | null>(null);
  const [linkSyncSource, setLinkSyncSource] = useState<SyncLinkItem | null>(null);
  const [searchJumpTarget, setSearchJumpTarget] = useState<{
    noteId: string;
    query: string;
    syncGroupId?: string | null;
    token: number;
  } | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const resetMobileTopBarRef = useRef<(() => void) | null>(null);

  // On mobile, smoothly slide TopBar + active section shutter ("tapparella") on GPU over the static content
  useEffect(() => {
    const MOBILE_TOPBAR_HEIGHT = 62;
    const SCROLL_COUPLING = 0.92;
    const REVERSAL_HYSTERESIS_PX = 9;
    const root = document.documentElement;
    const lastTopByEl = new WeakMap<HTMLElement, number>();

    let hidePx = 0;
    let currentMaxHide = MOBILE_TOPBAR_HEIGHT;
    let lastDirection: 1 | -1 = 1;
    let reversalAccum = 0;
    let reversalDir: 1 | -1 | 0 = 0;
    let wasHiddenFull = false;

    let snapTimer: number | null = null;
    let glideRafId = 0;
    let activeScroller: HTMLElement | null = null;

    let cachedTopBar: HTMLElement | null = null;
    let cachedSubShutter: HTMLElement | null = null;
    let cachedListCol: HTMLElement | null = null;
    let cachedBanner: HTMLElement | null = null;

    let activeTouch: {
      scroller: HTMLElement;
      startX: number;
      startY: number;
      lastY: number;
      lockedAxis: 'v' | 'h' | null;
    } | null = null;

    const clearSnapTimer = () => {
      if (snapTimer !== null) {
        window.clearTimeout(snapTimer);
        snapTimer = null;
      }
    };

    const stopGlide = () => {
      if (glideRafId) {
        window.cancelAnimationFrame(glideRafId);
        glideRafId = 0;
      }
    };

    const isDocTarget = (scroller: HTMLElement): boolean => scroller === root;
    const getScrollTop = (scroller: HTMLElement): number =>
      isDocTarget(scroller) ? window.scrollY : scroller.scrollTop;
    const getMaxScroll = (scroller: HTMLElement): number =>
      isDocTarget(scroller)
        ? Math.max(0, root.scrollHeight - window.innerHeight)
        : Math.max(0, scroller.scrollHeight - scroller.clientHeight);

    const refreshShutterTargets = (scroller: HTMLElement | null) => {
      cachedTopBar = document.querySelector('.top-bar') as HTMLElement | null;
      cachedBanner = document.querySelector('.app-shell > .sync-reauth-banner') as HTMLElement | null;
      cachedSubShutter = null;
      cachedListCol = null;

      if (!scroller) {
        currentMaxHide = MOBILE_TOPBAR_HEIGHT;
        return;
      }
      if (isDocTarget(scroller)) {
        const candidates = document.querySelectorAll<HTMLElement>(
          '.giornata-sticky-header, .editor-top-shutter'
        );
        for (const el of candidates) {
          if (el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none') {
            cachedSubShutter = el;
            break;
          }
        }
      } else if (scroller.classList.contains('giornata-feed-scroll')) {
        cachedSubShutter = (scroller
          .closest('.giornata-sheet')
          ?.querySelector('.giornata-sticky-header') as HTMLElement | null) ?? null;
      } else if (scroller.classList.contains('editor-body-scroll')) {
        cachedSubShutter = (scroller
          .closest('.editor-sheet')
          ?.querySelector('.editor-top-shutter, .editor-header') as HTMLElement | null) ?? null;
      } else if (scroller.classList.contains('day-items-scroll')) {
        cachedListCol = (scroller.closest('.calendar-col') as HTMLElement | null) ?? null;
      }

      if (cachedSubShutter) {
        const headerH = Math.ceil(cachedSubShutter.offsetHeight || cachedSubShutter.getBoundingClientRect().height || 108);
        currentMaxHide = MOBILE_TOPBAR_HEIGHT + Math.max(48, headerH) + 4;
      } else {
        currentMaxHide = MOBILE_TOPBAR_HEIGHT;
      }
    };

    // Write GPU transform directly onto the 1-2 cached shutter layers — NEVER mutate CSS variables
    // on <html>, avoiding 2,000-node full-document style recalculations on every scroll frame.
    const writeShutterTransform = (val: number) => {
      const clamped = Math.max(0, Math.min(currentMaxHide, val));
      hidePx = clamped;
      const tx =
        clamped <= 0.05
          ? 'translate3d(0, 0px, 0)'
          : `translate3d(0, ${(-clamped).toFixed(2)}px, 0)`;

      if (cachedTopBar) {
        cachedTopBar.style.transform = tx;
      }
      if (cachedSubShutter) {
        cachedSubShutter.style.transform = tx;
      }
      if (cachedListCol) {
        cachedListCol.style.marginTop = `${Math.max(0, MOBILE_TOPBAR_HEIGHT - clamped).toFixed(1)}px`;
      }
      if (cachedBanner) {
        cachedBanner.style.marginTop = `${Math.max(0, MOBILE_TOPBAR_HEIGHT - clamped).toFixed(1)}px`;
      }

      const isFull = clamped >= currentMaxHide - 0.5;
      if (isFull !== wasHiddenFull) {
        wasHiddenFull = isFull;
        root.classList.toggle('mobile-topbar-hidden-full', isFull);
      }
    };

    const glideTo = (targetVal: number, durationMs = 210) => {
      stopGlide();
      const clampedTarget = Math.max(0, Math.min(currentMaxHide, targetVal));
      const startVal = hidePx;
      const dist = clampedTarget - startVal;
      if (Math.abs(dist) < 0.3) {
        writeShutterTransform(clampedTarget);
        return;
      }
      const startTs = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, Math.max(0, (now - startTs) / durationMs));
        // Smooth cubic ease-out
        const eased = 1 - Math.pow(1 - t, 3);
        writeShutterTransform(startVal + dist * eased);
        if (t < 1) {
          glideRafId = window.requestAnimationFrame(step);
        } else {
          glideRafId = 0;
          writeShutterTransform(clampedTarget);
        }
      };
      glideRafId = window.requestAnimationFrame(step);
    };

    const clearAllInlineShutterTransforms = () => {
      document
        .querySelectorAll<HTMLElement>('.top-bar, .giornata-sticky-header, .editor-top-shutter, .editor-header')
        .forEach((el) => {
          el.style.transform = '';
        });
      document
        .querySelectorAll<HTMLElement>('.calendar-col, .app-shell > .sync-reauth-banner')
        .forEach((el) => {
          el.style.marginTop = '';
        });
    };

    const resetTopBar = () => {
      clearSnapTimer();
      stopGlide();
      activeTouch = null;
      activeScroller = null;
      reversalAccum = 0;
      reversalDir = 0;
      currentMaxHide = MOBILE_TOPBAR_HEIGHT;
      hidePx = 0;
      clearAllInlineShutterTransforms();
      if (wasHiddenFull) {
        wasHiddenFull = false;
      }
      root.classList.remove('mobile-topbar-hidden-full');
    };
    resetMobileTopBarRef.current = resetTopBar;

    const findMobileScrollContainer = (el: EventTarget | null): HTMLElement | null => {
      if (!(el instanceof Element)) return null;
      if (
        el.closest(
          '.modal-overlay, .m3-dropdown-menu, .sidebar, .giornata-sticky-header, .editor-top-shutter, .editor-header, .toolbar-wrap, .editor-toolbar-wrap'
        )
      ) {
        return null;
      }
      if (root.classList.contains('mobile-doc-scroll')) {
        if (el.closest('.giornata-feed-scroll, .editor-body-scroll')) {
          return root;
        }
      }
      return el.closest(
        '.giornata-feed-scroll, .editor-body-scroll, .day-items-scroll'
      ) as HTMLElement | null;
    };

    const canScrollerCollapseTopBar = (scroller: HTMLElement): boolean =>
      isDocTarget(scroller)
        ? root.scrollHeight > window.innerHeight + 20
        : scroller.scrollHeight > scroller.clientHeight + 20;

    const scheduleSnapSettle = (scroller: HTMLElement) => {
      clearSnapTimer();
      snapTimer = window.setTimeout(() => {
        snapTimer = null;
        if (activeTouch) return;
        if (hidePx <= 0.5) {
          if (hidePx > 0) writeShutterTransform(0);
          return;
        }
        if (hidePx >= currentMaxHide - 0.5) {
          if (hidePx < currentMaxHide) writeShutterTransform(currentMaxHide);
          return;
        }
        if (lastDirection < 0 && getScrollTop(scroller) <= 16) {
          glideTo(0, 200);
        } else if (lastDirection > 0) {
          glideTo(hidePx >= currentMaxHide * 0.28 ? currentMaxHide : 0, 200);
        } else {
          glideTo(hidePx <= currentMaxHide * 0.72 ? 0 : currentMaxHide, 200);
        }
      }, 190);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (window.innerWidth > 768 || root.classList.contains('mobile-kbd-open')) {
        if (hidePx > 0) resetTopBar();
        return;
      }
      if (e.touches.length !== 1) return;
      const scroller = findMobileScrollContainer(e.target);
      if (!scroller) return;

      clearSnapTimer();
      stopGlide();
      if (activeScroller !== scroller || !cachedTopBar) {
        activeScroller = scroller;
        refreshShutterTargets(scroller);
      }
      lastTopByEl.set(scroller, getScrollTop(scroller));
      activeTouch = {
        scroller,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        lastY: e.touches[0].clientY,
        lockedAxis: null,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!activeTouch || e.touches.length !== 1) return;
      if (window.innerWidth > 768 || root.classList.contains('mobile-kbd-open')) {
        resetTopBar();
        return;
      }
      const x = e.touches[0].clientX;
      const y = e.touches[0].clientY;
      if (!activeTouch.lockedAxis) {
        const dx = Math.abs(x - activeTouch.startX);
        const dy = Math.abs(y - activeTouch.startY);
        if (dx < 7 && dy < 7) return;
        activeTouch.lockedAxis = dx > dy * 1.15 ? 'h' : 'v';
        activeTouch.lastY = y;
        return;
      }
      if (activeTouch.lockedAxis !== 'v') return;

      const fingerDy = activeTouch.lastY - y;
      activeTouch.lastY = y;

      // Rescue reveal when already pinned at top with shutter hidden and user pulls down
      if (getScrollTop(activeTouch.scroller) <= 1 && fingerDy < -0.5 && hidePx > 0) {
        lastDirection = -1;
        reversalAccum = 0;
        reversalDir = 0;
        writeShutterTransform(hidePx + fingerDy * SCROLL_COUPLING);
      }
    };

    const onTouchEnd = () => {
      if (!activeTouch) return;
      const { scroller, lockedAxis } = activeTouch;
      activeTouch = null;
      lastTopByEl.set(scroller, getScrollTop(scroller));
      if (lockedAxis !== 'v') return;
      if (getScrollTop(scroller) <= 6 && lastDirection < 0 && hidePx > 0) {
        glideTo(0, 190);
        return;
      }
      scheduleSnapSettle(scroller);
    };

    // Synchronous scroll-step update: runs inside WebKit's scroll rendering step right before composite,
    // keeping the GPU shutter 100% phase-locked with native 60Hz/120Hz scrolling across both finger & momentum.
    const onScroll = (e: Event) => {
      let target: HTMLElement | null = null;
      if (
        root.classList.contains('mobile-doc-scroll') &&
        (e.target === document || e.target === root || e.target === window)
      ) {
        target = root;
      } else if (e.target instanceof HTMLElement) {
        if (
          e.target.classList.contains('day-items-scroll') ||
          (!root.classList.contains('mobile-doc-scroll') &&
            (e.target.classList.contains('giornata-feed-scroll') ||
              e.target.classList.contains('editor-body-scroll')))
        ) {
          target = e.target;
        }
      }
      if (!target) return;

      if (window.innerWidth > 768 || root.classList.contains('mobile-kbd-open')) {
        if (hidePx > 0) resetTopBar();
        return;
      }

      const top = getScrollTop(target);
      const prevTop = lastTopByEl.get(target);
      lastTopByEl.set(target, top);

      // Ignore programmatic scroll jumps (calendar date switch, Oggi, search jump)
      const ignoreUntil = Number(target.dataset.ignoreTopbarScrollUntil || 0);
      if (ignoreUntil > performance.now()) return;

      if (activeScroller !== target || !cachedTopBar) {
        activeScroller = target;
        refreshShutterTargets(target);
      }

      if (!canScrollerCollapseTopBar(target)) {
        if (hidePx > 0) glideTo(0, 180);
        return;
      }

      if (prevTop === undefined) return;
      const maxScroll = getMaxScroll(target);

      // Top overscroll / reaching very top while scrolling up -> cleanly reveal full shutter
      if (top <= 2 && prevTop > top) {
        lastDirection = -1;
        reversalAccum = 0;
        reversalDir = 0;
        if (!activeTouch) {
          clearSnapTimer();
          glideTo(0, 180);
        } else {
          writeShutterTransform(hidePx + (top - prevTop) * SCROLL_COUPLING);
        }
        return;
      }

      // Ignore iOS elastic rubber-band bounce outside [0, maxScroll]
      if (top < 0 || prevTop < 0) return;
      if (maxScroll > 0 && (top > maxScroll || prevTop > maxScroll)) return;

      const delta = top - prevTop;
      if (Math.abs(delta) < 0.05) return;

      stopGlide();
      const dir: 1 | -1 = delta > 0 ? 1 : -1;
      let appliedDelta = delta;

      if (dir !== lastDirection) {
        if (reversalDir !== dir) {
          reversalDir = dir;
          reversalAccum = Math.abs(delta);
        } else {
          reversalAccum += Math.abs(delta);
        }
        if (reversalAccum < REVERSAL_HYSTERESIS_PX) {
          if (!activeTouch) scheduleSnapSettle(target);
          return;
        }
        const excess = reversalAccum - REVERSAL_HYSTERESIS_PX;
        lastDirection = dir;
        reversalDir = 0;
        reversalAccum = 0;
        appliedDelta = dir * excess;
      } else {
        reversalDir = 0;
        reversalAccum = 0;
      }

      if (Math.abs(appliedDelta) > 0.01) {
        writeShutterTransform(hidePx + appliedDelta * SCROLL_COUPLING);
      }

      if (!activeTouch) {
        scheduleSnapSettle(target);
      }
    };

    const onResize = () => {
      if (window.innerWidth > 768) {
        if (hidePx > 0) resetTopBar();
      } else if (activeScroller) {
        refreshShutterTargets(activeScroller);
      }
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      clearSnapTimer();
      stopGlide();
      resetMobileTopBarRef.current = null;
      clearAllInlineShutterTransforms();
      root.classList.remove('mobile-topbar-snapping', 'mobile-topbar-hidden-full');
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // iOS Safari visualViewport tracking + smart auto-framing so active note/date-box/caret stays clearly visible above keyboard
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;

    let docScrollMode = false;
    let prevKbdOpen = false;
    let prevVvHeight = vv ? vv.height : window.innerHeight;
    let prevVvTop = vv ? Math.round(vv.offsetTop) : 0;
    let pendingKbdUntil = 0;
    let lastVvh = -1;
    let lastVvt = -1;
    let kbdTimers: number[] = [];
    let frameTimers: number[] = [];
    let docFrameTimers: number[] = [];
    let exitDocScrollTimer: number | null = null;
    let lastUserTouchMoveAt = 0;
    let lastToolbarInteractAt = 0;
    let lastEditableTap: { el: HTMLElement; at: number } | null = null;

    const BLOCK_ANCHOR_SELECTOR =
      'p, li, h1, h2, h3, h4, blockquote, tr, .giornata-note-card, .giornata-event-card';
    const CARD_ANCHOR_SELECTOR = '.giornata-note-card, .giornata-event-card';

    const clearFrameTimers = () => {
      frameTimers.forEach((id) => window.clearTimeout(id));
      frameTimers = [];
    };

    const clearDocFrameTimers = () => {
      docFrameTimers.forEach((id) => window.clearTimeout(id));
      docFrameTimers = [];
    };

    const clearExitDocScrollTimer = () => {
      if (exitDocScrollTimer !== null) {
        window.clearTimeout(exitDocScrollTimer);
        exitDocScrollTimer = null;
      }
    };

    const setVvVars = (vvh: number | null, vvt: number | null) => {
      if (vvh === null) {
        if (lastVvh !== -1) {
          root.style.removeProperty('--vvh');
          lastVvh = -1;
        }
      } else if (vvh !== lastVvh) {
        root.style.setProperty('--vvh', `${vvh}px`);
        lastVvh = vvh;
      }

      if (vvt === null) {
        if (lastVvt !== -1) {
          root.style.removeProperty('--vvt');
          lastVvt = -1;
        }
      } else if (vvt !== lastVvt) {
        root.style.setProperty('--vvt', `${vvt}px`);
        lastVvt = vvt;
      }
    };

    const isSheetEditable = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && !el.isContentEditable) {
        return false;
      }
      if (el.classList.contains('mobile-kbd-bridge')) return false;
      if (el.closest('.modal-overlay, .top-bar, .giornata-fullscreen-body')) return false;
      return Boolean(el.closest('.giornata-sheet, .editor-sheet'));
    };

    const getSelectionAnchorElement = (): HTMLElement | null => {
      const sel = window.getSelection();
      if (!sel || !sel.anchorNode) return null;
      return sel.anchorNode.nodeType === Node.ELEMENT_NODE
        ? (sel.anchorNode as HTMLElement)
        : sel.anchorNode.parentElement;
    };

    const findAnchorInScroller = (
      scroller: HTMLElement,
      preferredEl?: HTMLElement | null
    ): HTMLElement | null => {
      const selAnchor = getSelectionAnchorElement();
      if (selAnchor && scroller.contains(selAnchor)) {
        const block = selAnchor.closest(BLOCK_ANCHOR_SELECTOR) as HTMLElement | null;
        const candidate = block && scroller.contains(block) ? block : selAnchor;
        if (candidate.getBoundingClientRect().height > 0) return candidate;
      }

      if (
        lastEditableTap &&
        Date.now() - lastEditableTap.at < 600 &&
        lastEditableTap.el.isConnected &&
        scroller.contains(lastEditableTap.el)
      ) {
        const block = lastEditableTap.el.closest(BLOCK_ANCHOR_SELECTOR) as HTMLElement | null;
        const candidate = block && scroller.contains(block) ? block : lastEditableTap.el;
        if (candidate.getBoundingClientRect().height > 0) return candidate;
      }

      if (preferredEl && preferredEl.isConnected && scroller.contains(preferredEl)) {
        const card = preferredEl.closest(CARD_ANCHOR_SELECTOR) as HTMLElement | null;
        const candidate = card && scroller.contains(card) ? card : preferredEl;
        if (candidate.getBoundingClientRect().height > 0) return candidate;
      }

      const fallbacks = scroller.querySelectorAll<HTMLElement>(
        '.giornata-note-card, .giornata-event-card, .giornata-day-block, .ProseMirror > *'
      );
      for (const el of fallbacks) {
        const rect = el.getBoundingClientRect();
        if (rect.height > 0 && rect.bottom > 80 && rect.top < window.innerHeight) {
          return el;
        }
      }
      return null;
    };

    const getCaretRect = (active: HTMLElement): DOMRect | null => {
      if (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') {
        return active.getBoundingClientRect();
      }
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0).cloneRange();
        range.collapse(true);
        const rects = range.getClientRects();
        if (rects.length > 0 && rects[0].height > 0) {
          return rects[0];
        }
        const rect = range.getBoundingClientRect();
        if (rect.height > 0) {
          return rect;
        }
        if (rect.top > 0) {
          return new DOMRect(rect.left, rect.top, 2, 24);
        }
        const anchorEl = getSelectionAnchorElement();
        if (anchorEl && active.contains(anchorEl)) {
          const r = anchorEl.getBoundingClientRect();
          if (r.height > 0) {
            return new DOMRect(r.left, r.top, Math.max(2, r.width), Math.min(r.height, 26));
          }
        }
      }
      return active.getBoundingClientRect();
    };

    const ensureActiveEditorVisible = (smooth: boolean, forceFrame: boolean) => {
      if (window.innerWidth > 768) return;
      if (Date.now() - lastUserTouchMoveAt < 750) return;
      const domSel = window.getSelection();
      if (domSel && !domSel.isCollapsed) return;

      const curVv = window.visualViewport;
      const curVvHeight = curVv ? curVv.height : window.innerHeight;
      const curVvTop = curVv ? curVv.offsetTop : 0;
      const kbdOpen = window.innerHeight - curVvHeight > 110;
      if (!kbdOpen) return;

      const active = document.activeElement as HTMLElement | null;
      if (!active) return;
      if (
        active.classList.contains('mobile-kbd-bridge') ||
        active.closest('.modal-overlay')
      ) {
        return;
      }
      if (
        active.tagName !== 'INPUT' &&
        active.tagName !== 'TEXTAREA' &&
        !active.isContentEditable
      ) {
        return;
      }

      // Giornata & NoteEditor switch to native document scrolling when keyboard is open
      // (so iOS 26 WebKit handles hold-Backspace, selection & caret framing natively).
      const scroller = active.closest('.giornata-fullscreen-body') as HTMLElement | null;
      if (!scroller) return;

      const sRect = scroller.getBoundingClientRect();
      const vvBottom = curVvTop + curVvHeight;
      const visibleBottom = vvBottom - 12;

      let visibleTop = sRect.top + 10;
      if (scroller.classList.contains('giornata-feed-scroll')) {
        const dayHeader = active
          .closest('.giornata-day-block')
          ?.querySelector('.giornata-day-header') as HTMLElement | null;
        const dayHeaderH = dayHeader
          ? Math.round(dayHeader.getBoundingClientRect().height || dayHeader.offsetHeight)
          : 48;
        visibleTop = sRect.top + dayHeaderH + 8;
      }

      const visibleHeight = Math.max(64, visibleBottom - visibleTop);
      const giornataCard = active.closest(
        '.giornata-note-card, .giornata-event-card'
      ) as HTMLElement | null;
      const anchorEl = getSelectionAnchorElement();
      const dateBlock = (anchorEl?.closest('.note-date-block') ||
        active.closest('.note-date-block')) as HTMLElement | null;
      const box = giornataCard || dateBlock;
      const caretRect = getCaretRect(active);

      let diff = 0;

      if (box) {
        const boxRect = box.getBoundingClientRect();
        // When forceFrame is false (user simply tapped inside an already-open editor to move caret
        // or double-tap-select a word), NEVER scroll unless the caret itself is obscured!
        if (!forceFrame) {
          if (caretRect) {
            if (caretRect.bottom > visibleBottom - 8) {
              diff = caretRect.bottom - (visibleBottom - 20);
            } else if (caretRect.top < visibleTop + 2) {
              diff = caretRect.top - (visibleTop + 12);
            }
          }
        } else if (boxRect.height <= visibleHeight - 6) {
          const desiredTop =
            visibleTop + Math.min(12, Math.max(4, (visibleHeight - boxRect.height) * 0.25));
          const outsideBounds =
            boxRect.top < visibleTop + 2 || boxRect.bottom > visibleBottom - 2;
          const offTarget = forceFrame && Math.abs(boxRect.top - desiredTop) > 18;
          if (outsideBounds || offTarget) {
            diff = boxRect.top - desiredTop;
          }
        } else if (caretRect) {
          const caretNearBoxTop = caretRect.bottom - boxRect.top <= visibleHeight - 16;
          if (caretNearBoxTop) {
            const desiredTop = visibleTop + 6;
            if (
              boxRect.top < visibleTop + 2 ||
              caretRect.bottom > visibleBottom - 14 ||
              (forceFrame && Math.abs(boxRect.top - desiredTop) > 18)
            ) {
              diff = boxRect.top - desiredTop;
            }
          } else {
            const desiredCaretTop = visibleTop + visibleHeight * 0.42;
            if (
              caretRect.top < visibleTop + 16 ||
              caretRect.bottom > visibleBottom - 18 ||
              (forceFrame &&
                (caretRect.top < visibleTop + 18 || caretRect.bottom > visibleBottom - 24))
            ) {
              diff = caretRect.top - desiredCaretTop;
            }
          }
        }
      } else if (caretRect) {
        if (!forceFrame) {
          if (caretRect.bottom > visibleBottom - 8) {
            diff = caretRect.bottom - (visibleBottom - 22);
          } else if (caretRect.top < visibleTop + 2) {
            diff = caretRect.top - (visibleTop + 14);
          }
        } else {
          const desiredCaretTop = visibleTop + visibleHeight * 0.42;
          if (
            caretRect.top < visibleTop + 16 ||
            caretRect.bottom > visibleBottom - 20 ||
            (forceFrame &&
              (caretRect.top < visibleTop + 20 || caretRect.bottom > visibleBottom - 26))
          ) {
            diff = caretRect.top - desiredCaretTop;
          }
        }
      }

      if (Math.abs(diff) > 3) {
        const nextTop = Math.max(0, Math.round(scroller.scrollTop + diff));
        scroller.scrollTo({
          top: nextTop,
          behavior: smooth ? 'smooth' : 'auto',
        });
      }
    };

    const scheduleAutoFrame = (delays: number[], forceFrame: boolean) => {
      clearFrameTimers();
      frameTimers = delays.map((ms) =>
        window.setTimeout(() => {
          window.requestAnimationFrame(() => ensureActiveEditorVisible(true, forceFrame));
        }, ms)
      );
    };

    const findVisibleMobileScroller = (): HTMLElement | null => {
      const candidates = document.querySelectorAll<HTMLElement>(
        '.giornata-feed-scroll, .editor-body-scroll'
      );
      for (const el of candidates) {
        if (el.offsetParent !== null && el.getBoundingClientRect().width > 0) {
          return el;
        }
      }
      return null;
    };

    const enterNativeDocScroll = (preferredEl?: HTMLElement | null) => {
      if (docScrollMode || root.classList.contains('mobile-kbd-open')) return;
      clearExitDocScrollTimer();

      resetMobileTopBarRef.current?.();
      docScrollMode = true;

      if (root.classList.contains('mobile-doc-scroll')) {
        root.classList.add('mobile-kbd-open');
        return;
      }

      const scroller = findVisibleMobileScroller();
      const savedScrollTop = scroller ? scroller.scrollTop : 0;
      const anchor = scroller ? findAnchorInScroller(scroller, preferredEl) : null;
      const beforeTop = anchor ? anchor.getBoundingClientRect().top : null;

      root.classList.add('mobile-kbd-open');
      void document.body.offsetHeight;

      if (anchor && beforeTop !== null) {
        const afterTop = anchor.getBoundingClientRect().top;
        const targetWinY = Math.max(0, Math.round(window.scrollY + (afterTop - beforeTop)));
        window.scrollTo(0, targetWinY);
      } else if (savedScrollTop > 0) {
        window.scrollTo(0, savedScrollTop);
      }
    };

    const exitNativeDocScroll = () => {
      clearDocFrameTimers();
      clearExitDocScrollTimer();

      if (root.classList.contains('mobile-doc-scroll')) {
        root.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
        resetMobileTopBarRef.current?.();
        docScrollMode = false;
        pendingKbdUntil = 0;
        root.classList.remove('mobile-kbd-open');
        setVvVars(null, null);
        return;
      }

      if (!docScrollMode && !root.classList.contains('mobile-kbd-open')) {
        if (window.scrollY !== 0 || window.scrollX !== 0) {
          window.scrollTo(0, 0);
        }
        setVvVars(null, null);
        return;
      }

      const scroller = findVisibleMobileScroller();
      const active = document.activeElement as HTMLElement | null;
      const savedWinY = window.scrollY;
      const anchor = scroller ? findAnchorInScroller(scroller, active) : null;
      const beforeTop = anchor ? anchor.getBoundingClientRect().top : null;

      docScrollMode = false;
      pendingKbdUntil = 0;
      root.classList.remove('mobile-kbd-open');
      setVvVars(null, null);
      void document.body.offsetHeight;
      window.scrollTo(0, 0);

      if (scroller) {
        scroller.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
        if (savedWinY <= 4) {
          scroller.scrollTop = 0;
        } else if (anchor && beforeTop !== null) {
          const afterTop = anchor.getBoundingClientRect().top;
          scroller.scrollTop = Math.max(0, Math.round(scroller.scrollTop + (afterTop - beforeTop)));
        } else {
          scroller.scrollTop = savedWinY;
        }
      }
    };

    const frameActiveCaretInDocument = () => {
      if (!root.classList.contains('mobile-kbd-open')) return;
      if (Date.now() - lastUserTouchMoveAt < 750) return;
      const domSel = window.getSelection();
      if (domSel && !domSel.isCollapsed) return;

      const curVv = window.visualViewport;
      const vvTop = curVv ? curVv.offsetTop : 0;
      const vvHeight = curVv ? curVv.height : window.innerHeight;
      if (window.innerHeight - vvHeight <= 110) return;

      const active = document.activeElement as HTMLElement | null;
      if (!isSheetEditable(active) || !active) return;
      if (active.closest('.editor-top-shutter, .giornata-sticky-header')) return;

      const rect = getCaretRect(active);
      if (!rect || (rect.top === 0 && rect.bottom === 0 && rect.height === 0)) return;

      const headerCandidates = document.querySelectorAll<HTMLElement>(
        '.giornata-sticky-header, .editor-top-shutter'
      );
      let headerBottomOnScreen = 58;
      for (const h of headerCandidates) {
        const cs = getComputedStyle(h);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const hr = h.getBoundingClientRect();
        if (hr.height > 0 && hr.width > 0) {
          headerBottomOnScreen = Math.max(hr.height, hr.bottom - vvTop);
          break;
        }
      }

      const screenTop = rect.top - vvTop;
      const screenBottom = rect.bottom - vvTop;
      const screenVisTop = headerBottomOnScreen + 16;
      const screenVisBottom = vvHeight - 24;
      const visibleBandH = screenVisBottom - screenVisTop;
      if (visibleBandH <= 24) return;

      const caretDocTop = window.scrollY + rect.top;
      const caretDocBottom = window.scrollY + rect.bottom;
      let nextY: number | null = null;

      if (screenTop < screenVisTop) {
        const topPad = Math.min(44, Math.round(visibleBandH * 0.22));
        nextY = Math.max(0, Math.round(caretDocTop - vvTop - (screenVisTop + topPad)));
      } else if (screenBottom > screenVisBottom) {
        const breathingRoom = Math.min(56, Math.round(visibleBandH * 0.24));
        const caretH = Math.min(Math.max(rect.height, 22), 36);
        const targetScreenBottom = Math.max(
          screenVisTop + caretH + 12,
          screenVisBottom - breathingRoom
        );
        nextY = Math.max(0, Math.round(caretDocBottom - targetScreenBottom));
      }

      if (nextY !== null && Math.abs(nextY - window.scrollY) > 4) {
        root.dataset.ignoreTopbarScrollUntil = String(performance.now() + 700);
        window.scrollTo({ top: nextY, behavior: 'auto' });
      }
    };

    const scheduleDocCaretFrame = (delays: number[]) => {
      clearDocFrameTimers();
      docFrameTimers = delays.map((ms) =>
        window.setTimeout(() => {
          frameActiveCaretInDocument();
        }, ms)
      );
    };

    const shouldKeepDocScrollWhileKbdClosed = (): boolean => {
      if (performance.now() <= pendingKbdUntil) return true;
      if (isSheetEditable(document.activeElement as HTMLElement | null)) return true;
      if (Date.now() - lastToolbarInteractAt < 650) return true;
      if (document.querySelector('[data-toolbar-popover="true"]')) return true;
      return false;
    };

    const syncVisualViewport = () => {
      const isInstalledPwa =
        window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches ||
        Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
      root.classList.toggle('pwa-standalone', isInstalledPwa);

      if (window.innerWidth > 768 || !vv) {
        docScrollMode = false;
        pendingKbdUntil = 0;
        clearExitDocScrollTimer();
        setVvVars(null, null);
        root.classList.remove('mobile-kbd-open');
        prevKbdOpen = false;
        prevVvHeight = window.innerHeight;
        prevVvTop = 0;
        clearFrameTimers();
        clearDocFrameTimers();
        return;
      }

      const nextHeight = Math.round(vv.height);
      const nextTop = Math.round(vv.offsetTop);
      const kbdOpen = window.innerHeight - vv.height > 110;
      const heightShrank = nextHeight < prevVvHeight - 20;
      const vvTopChanged = nextTop !== prevVvTop;

      if (kbdOpen) {
        pendingKbdUntil = 0;
        clearExitDocScrollTimer();
        setVvVars(nextHeight, nextTop);
        if (!docScrollMode) {
          enterNativeDocScroll(document.activeElement as HTMLElement | null);
        }
        if (!prevKbdOpen || heightShrank) {
          scheduleDocCaretFrame([240, 520]);
          scheduleAutoFrame([30, 170, 340], true);
        } else if (vvTopChanged && Date.now() - lastUserTouchMoveAt > 750) {
          scheduleDocCaretFrame([180]);
        }
      } else {
        clearDocFrameTimers();
        if (prevKbdOpen) {
          exitNativeDocScroll();
        } else if (docScrollMode) {
          if (shouldKeepDocScrollWhileKbdClosed()) {
            setVvVars(null, nextTop);
          } else {
            exitNativeDocScroll();
          }
        } else {
          if (!root.classList.contains('mobile-doc-scroll') && (window.scrollY !== 0 || window.scrollX !== 0)) {
            window.scrollTo(0, 0);
          }
          // When keyboard is closed, clear --vvh/--vvt so installed iOS PWAs use true 100vh full-screen height
          setVvVars(null, null);
        }
        clearFrameTimers();
      }
      prevKbdOpen = kbdOpen;
      prevVvHeight = nextHeight;
      prevVvTop = nextTop;
    };

    const onPointerOrTouchCapture = (e: Event) => {
      if (window.innerWidth > 768) return;
      const t = e.target as HTMLElement | null;
      if (!t || typeof t.closest !== 'function') return;
      if (t.closest('.giornata-sticky-header, .editor-top-shutter, [data-toolbar-popover="true"]')) {
        lastToolbarInteractAt = Date.now();
      } else if (t.closest('.giornata-feed-scroll, .editor-body-scroll')) {
        lastEditableTap = { el: t, at: Date.now() };
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      if (window.innerWidth > 768) return;
      const t = e.target as HTMLElement | null;
      if (!t || (t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA' && !t.isContentEditable)) return;
      if (t.classList.contains('mobile-kbd-bridge') || t.closest('.modal-overlay, .top-bar')) return;

      if (isSheetEditable(t) && !docScrollMode) {
        pendingKbdUntil = performance.now() + 750;
        enterNativeDocScroll(t);
      }

      kbdTimers.forEach((id) => window.clearTimeout(id));
      kbdTimers = [
        window.setTimeout(syncVisualViewport, 80),
        window.setTimeout(syncVisualViewport, 220),
        window.setTimeout(syncVisualViewport, 380),
      ];
      if (!prevKbdOpen) {
        scheduleAutoFrame([40, 190, 360], true);
      } else {
        scheduleAutoFrame([360], false);
      }
    };

    const onEditorTap = (e: Event) => {
      if (window.innerWidth > 768) return;
      if (Date.now() - lastUserTouchMoveAt < 350) return;
      const t = e.target as HTMLElement | null;
      if (!t || t.closest('.modal-overlay')) return;
      if (t.closest('.giornata-fullscreen-body')) {
        scheduleAutoFrame([360], false);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (window.innerWidth > 768) return;
      const t = e.target as HTMLElement | null;
      if (
        (root.classList.contains('mobile-kbd-open') && t?.closest('.app-shell')) ||
        t?.closest('.giornata-feed-scroll, .editor-body-scroll, .giornata-fullscreen-body')
      ) {
        lastUserTouchMoveAt = Date.now();
        clearFrameTimers();
        clearDocFrameTimers();
      }
    };

    const onFocusOut = () => {
      if (window.innerWidth > 768) return;
      kbdTimers.forEach((id) => window.clearTimeout(id));
      kbdTimers = [window.setTimeout(syncVisualViewport, 120)];
      if (docScrollMode && !prevKbdOpen) {
        clearExitDocScrollTimer();
        exitDocScrollTimer = window.setTimeout(() => {
          exitDocScrollTimer = null;
          if (
            !prevKbdOpen &&
            docScrollMode &&
            !isSheetEditable(document.activeElement as HTMLElement | null) &&
            Date.now() - lastToolbarInteractAt >= 650 &&
            !document.querySelector('[data-toolbar-popover="true"]')
          ) {
            exitNativeDocScroll();
          }
        }, 240);
      }
    };

    syncVisualViewport();
    vv?.addEventListener('resize', syncVisualViewport);
    vv?.addEventListener('scroll', syncVisualViewport);
    window.addEventListener('resize', syncVisualViewport);
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    document.addEventListener('touchstart', onPointerOrTouchCapture, { capture: true, passive: true });
    document.addEventListener('pointerdown', onPointerOrTouchCapture, { capture: true, passive: true });
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('click', onEditorTap);

    return () => {
      kbdTimers.forEach((id) => window.clearTimeout(id));
      clearFrameTimers();
      clearDocFrameTimers();
      clearExitDocScrollTimer();
      vv?.removeEventListener('resize', syncVisualViewport);
      vv?.removeEventListener('scroll', syncVisualViewport);
      window.removeEventListener('resize', syncVisualViewport);
      window.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchstart', onPointerOrTouchCapture, { capture: true });
      document.removeEventListener('pointerdown', onPointerOrTouchCapture, { capture: true });
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('click', onEditorTap);
    };
  }, []);

  const [mobileEditorOpen, setMobileEditorOpen] = useState(false);

  useEffect(() => {
    if (!searchJumpTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchJumpTarget(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [searchJumpTarget]);

  const driveSyncTimerRef = useRef<number | null>(null);
  const driveSyncIssueRef = useRef<DriveSyncIssue | null>(null);
  const driveRetryAttemptRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const isSyncingRef = useRef<boolean>(false);
  const syncQueuedRef = useRef<boolean>(false);
  const lastSyncCompletedMsRef = useRef<number>(0);

  const [hiddenEventIds, setHiddenEventIds] = useState<string[]>(initialUi.hiddenEventIds || []);
  const hiddenEventIdsRef = useRef<string[]>(hiddenEventIds);
  hiddenEventIdsRef.current = hiddenEventIds;
  const [googleCalendars, setGoogleCalendars] = useState<SelectedGoogleCalendar[]>(
    initialUi.googleCalendars || [{ id: 'primary', provider: 'google' }]
  );
  const [environments, setEnvironments] = useState<WorkspaceEnvironment[]>(
    initialUi.environments && initialUi.environments.length > 0
      ? initialUi.environments
      : DEFAULT_ENVIRONMENTS
  );
  const [defaultDesktopEnvironmentId, setDefaultDesktopEnvironmentId] = useState<string | undefined>(
    initialUi.defaultDesktopEnvironmentId
  );
  const [defaultMobileEnvironmentId, setDefaultMobileEnvironmentId] = useState<string | undefined>(
    initialUi.defaultMobileEnvironmentId
  );
  const userSwitchedEnvInSessionRef = useRef<boolean>(false);
  const [activeEnvironmentId, setActiveEnvironmentId] = useState<string>(() => {
    const envs =
      initialUi.environments && initialUi.environments.length > 0
        ? initialUi.environments
        : DEFAULT_ENVIRONMENTS;
    const isMobile = isMobileViewport();
    return resolveDefaultEnvironmentId(
      envs,
      isMobile ? initialUi.defaultMobileEnvironmentId : initialUi.defaultDesktopEnvironmentId,
      isMobile
    );
  });
  const [availableGoogleCalendars, setAvailableGoogleCalendars] = useState<GoogleCalendarInfo[]>(
    []
  );
  const [loadingGoogleCalendars, setLoadingGoogleCalendars] = useState<boolean>(false);
  const [calendarRefreshTick, setCalendarRefreshTick] = useState<number>(0);

  // Live refs so callbacks never read stale closures
  const allNotesRef = useRef<Note[]>(allNotes);
  allNotesRef.current = allNotes;
  const allSectionsRef = useRef<Section[]>(allSections);
  allSectionsRef.current = allSections;
  const eventsRef = useRef<CalendarEvent[]>(events);
  eventsRef.current = events;
  const eventTitleOverridesRef = useRef<Record<string, string>>(eventTitleOverrides);
  eventTitleOverridesRef.current = eventTitleOverrides;
  const environmentsRef = useRef<WorkspaceEnvironment[]>(environments);
  environmentsRef.current = environments;
  const noteSortModesBySectionRef = useRef<Record<string, NoteSortMode>>(noteSortModesBySection);
  noteSortModesBySectionRef.current = noteSortModesBySection;

  // Resolve the effective display title of a note (including calendar event name & Giornata overrides)
  const getEffectiveNoteTitle = useCallback((note: Note): string => {
    const evId = note.linkedEvent?.id;
    if (evId) {
      const override = eventTitleOverridesRef.current[evId];
      if (typeof override === 'string' && override.trim()) return override.trim();
    }
    if (note.title.trim()) return note.title.trim();
    if (note.linkedEvent?.title?.trim()) return note.linkedEvent.title.trim();
    if (evId) {
      const liveEv = eventsRef.current.find((e) => e.id === evId);
      if (liveEv?.title?.trim()) return liveEv.title.trim();
    }
    return '';
  }, []);

  const applyUiSettingsToState = useCallback((ui: UiSettings) => {
    setLegacyPreferences(ui);
    setFinanzeData(ui.finanzeData ? normalizeFinanzeData(ui.finanzeData) : createDefaultFinanzeData());
    setDocumentiData(ui.documentiData ? normalizeDocumentiData(ui.documentiData) : createDefaultDocumentiData());
    setNoteSortModesBySection(ui.noteSortModesBySection);
    setSidebarWidth(ui.sidebarWidth);
    setNotesColWidth(ui.notesColWidth);
    setEventTitleOverrides(ui.eventTitleOverrides);
    setEventTimeOverrides(ui.eventTimeOverrides);
    setHiddenEventIds(ui.hiddenEventIds || []);
    setGoogleCalendars(ui.googleCalendars || [{ id: 'primary', provider: 'google' }]);
    const nextEnvs =
      ui.environments && ui.environments.length > 0 ? ui.environments : DEFAULT_ENVIRONMENTS;
    setEnvironments(nextEnvs);
    setDefaultDesktopEnvironmentId(ui.defaultDesktopEnvironmentId);
    setDefaultMobileEnvironmentId(ui.defaultMobileEnvironmentId);
    if (!userSwitchedEnvInSessionRef.current) {
      const isMobile = isMobileViewport();
      setActiveEnvironmentId(
        resolveDefaultEnvironmentId(
          nextEnvs,
          isMobile ? ui.defaultMobileEnvironmentId : ui.defaultDesktopEnvironmentId,
          isMobile
        )
      );
    } else {
      setActiveEnvironmentId((cur) =>
        nextEnvs.some((e) => e.id === cur) ? cur : nextEnvs[0].id
      );
    }
  }, []);

  const showToast = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      const id = Date.now();
      setToast({ id, message, actionLabel, onAction });
      toastTimerRef.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
      }, 4200);
    },
    []
  );

  useEffect(() => {
    const onSettingsFailure = () => {
      const current = backend.getUiSettings();
      applyUiSettingsToState(current);
      showToast('Salvataggio delle impostazioni non riuscito. Sono stati ripristinati i valori salvati.');
    };
    const onArchiveFailure = () => {
      showToast('Impossibile aggiornare i dati da un’altra scheda. Riprova.');
    };
    window.addEventListener(UI_SETTINGS_SAVE_FAILED_EVENT, onSettingsFailure);
    window.addEventListener(ARCHIVE_READ_FAILED_EVENT, onArchiveFailure);
    return () => {
      window.removeEventListener(UI_SETTINGS_SAVE_FAILED_EVENT, onSettingsFailure);
      window.removeEventListener(ARCHIVE_READ_FAILED_EVENT, onArchiveFailure);
    };
  }, [applyUiSettingsToState, showToast]);

  const activeEnvironment = useMemo(
    () => environments.find((e) => e.id === activeEnvironmentId) || environments[0] || DEFAULT_ENVIRONMENTS[0],
    [environments, activeEnvironmentId]
  );

  const {
    theme, surfaceTintMode = 'dynamic', staticSurfaceColor = 'neutral', uiFontScale, uiDensity = 'normal',
    defaultNoteFontSize, defaultNoteFontFamily, defaultNoteLineHeight, sectionSortMode,
    hideGiornataDaysWithoutNotes,
  } = { ...legacyPreferences, ...activeEnvironment.preferences };

  const noteLayoutMode = activeEnvironment.preferences?.noteLayoutMode ?? 'document';
  useLayoutEffect(() => {
    document.documentElement.dataset.noteLayout = noteLayoutMode;
  }, [noteLayoutMode]);

  const giornataDateVisibility: GiornataDateVisibility = !hideGiornataDaysWithoutNotes
    ? 'all'
    : activeEnvironment.preferences?.includeGiornataCalendarOnlyDays
      ? 'notes-and-events'
      : 'notes';

  const activeEnvGoogleCalendars = useMemo(
    () =>
      activeEnvironment.googleCalendars !== undefined
        ? activeEnvironment.googleCalendars
        : googleCalendars,
    [activeEnvironment, googleCalendars]
  );

  const activeEnvHiddenEventIds = useMemo(
    () =>
      activeEnvironment.hiddenEventIds !== undefined
        ? activeEnvironment.hiddenEventIds
        : activeEnvironment.id === DEFAULT_ENVIRONMENT_ID
          ? hiddenEventIds
          : [],
    [activeEnvironment, hiddenEventIds]
  );
  const activeEnvHiddenEventIdsRef = useRef<string[]>(activeEnvHiddenEventIds);
  activeEnvHiddenEventIdsRef.current = activeEnvHiddenEventIds;

  const activeEnvEventTitleOverrides = useMemo(
    () =>
      activeEnvironment.eventTitleOverrides !== undefined
        ? activeEnvironment.eventTitleOverrides
        : activeEnvironment.id === DEFAULT_ENVIRONMENT_ID
          ? eventTitleOverrides
          : {},
    [activeEnvironment, eventTitleOverrides]
  );
  eventTitleOverridesRef.current = activeEnvEventTitleOverrides;

  const activeEnvEventTimeOverrides = useMemo(
    () =>
      activeEnvironment.eventTimeOverrides !== undefined
        ? activeEnvironment.eventTimeOverrides
        : activeEnvironment.id === DEFAULT_ENVIRONMENT_ID
          ? eventTimeOverrides
          : {},
    [activeEnvironment, eventTimeOverrides]
  );

  const sectionEnvMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of allSections) {
      map.set(s.id, s.environmentId || DEFAULT_ENVIRONMENT_ID);
    }
    return map;
  }, [allSections]);

  const getNoteEnvironmentId = useCallback(
    (n: Note): string => {
      if (n.sectionId === 'giornata') {
        return n.environmentId || DEFAULT_ENVIRONMENT_ID;
      }
      return sectionEnvMap.get(n.sectionId) || n.environmentId || DEFAULT_ENVIRONMENT_ID;
    },
    [sectionEnvMap]
  );

  // Derived active & trashed lists — Giornata is ALWAYS pinned at index 0, custom sections & Trash scoped to activeEnvironment
  const sections = useMemo(() => {
    const active = allSections.filter(
      (s) =>
        !s.deleted &&
        (isPinnedSection(s) || (s.environmentId || DEFAULT_ENVIRONMENT_ID) === activeEnvironment.id)
    ).map((s) => isPinnedSection(s) && activeEnvironment.preferences?.giornataColor
      ? { ...s, color: activeEnvironment.preferences.giornataColor }
      : s
    );
    return [...active].sort((a, b) => {
      const aPinned = isPinnedSection(a);
      const bPinned = isPinnedSection(b);
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }, [allSections, activeEnvironment.id, activeEnvironment.preferences?.giornataColor]);
  const notes = useMemo(() => allNotes.filter((n) => !n.deleted), [allNotes]);
  const trashedSections = useMemo(
    () =>
      allSections.filter(
        (s) => s.deleted && (s.environmentId || DEFAULT_ENVIRONMENT_ID) === activeEnvironment.id
      ),
    [allSections, activeEnvironment.id]
  );
  const trashedNotes = useMemo(
    () => allNotes.filter((n) => n.deleted && getNoteEnvironmentId(n) === activeEnvironment.id),
    [allNotes, activeEnvironment.id, getNoteEnvironmentId]
  );

  // Apply light/dark theme attribute
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Apply UI font scale on root (per-note typography is applied individually per note so
  // changing default font/size/line-height in Settings never alters already existing notes)
  useEffect(() => {
    const root = document.documentElement;
    if (uiFontScale === 'default') {
      root.removeAttribute('data-ui-scale');
    } else {
      root.setAttribute('data-ui-scale', uiFontScale);
    }
  }, [uiFontScale]);

  useEffect(() => {
    const root = document.documentElement;
    if (!uiDensity || uiDensity === 'normal') {
      root.removeAttribute('data-ui-density');
    } else {
      root.setAttribute('data-ui-density', uiDensity);
    }
  }, [uiDensity]);

  // Preload Google Identity Services script eagerly and probe OAuth Worker health
  // so login/renewal never blocks on a VPN-dropped worker request.
  useEffect(() => {
    preloadGoogleIdentityServices();
    backend.probeOAuthWorker().catch(() => {});
  }, []);

  const clearDriveSyncIssue = useCallback(() => {
    driveRetryAttemptRef.current = 0;
    driveSyncIssueRef.current = null;
    setDriveSyncIssue(null);
  }, []);

  const reportDriveSyncIssue = useCallback((error: unknown) => {
    const kind = isAuthExpiredError(error)
      ? 'auth'
      : error instanceof DriveSyncError ? error.kind
        : error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name) ? 'temporary' : 'request';
    const message = kind === 'auth'
      ? 'Sessione Google scaduta. Riconnetti Google Drive per sincronizzare i dati.'
      : error instanceof Error ? error.message : String(error);
    let retryAt: number | null = null;
    if (kind === 'temporary') {
      const delay = Math.min(120_000, 5_000 * 2 ** driveRetryAttemptRef.current);
      driveRetryAttemptRef.current = Math.min(5, driveRetryAttemptRef.current + 1);
      retryAt = Date.now() + Math.max(delay, error instanceof DriveSyncError ? error.retryAfterMs : 0);
    }
    const issue: DriveSyncIssue = { kind, message, retryAt };
    driveSyncIssueRef.current = issue;
    setDriveSyncIssue(issue);
    setSyncState('error');
    return issue;
  }, []);

  // Single-flight race-free Google Drive sync (100% online-authoritative)
  const runGoogleDriveSync = useCallback(
    async (opts?: { force?: boolean; mode?: DriveSyncMode }): Promise<boolean> => {
      if (!navigator.onLine || (!auth.google.connected && !opts?.force)) return false;
      const issue = driveSyncIssueRef.current;
      if (!opts?.force && issue && (issue.retryAt === null || Date.now() < issue.retryAt)) {
        return false;
      }
      if (isSyncingRef.current) {
        syncQueuedRef.current = true;
        return false;
      }
      isSyncingRef.current = true;
      setSyncState('syncing');
      try {
        await backend.purgeExpiredTrash();
        const res = await backend.syncGoogleDrive(opts?.mode || 'normal');
        lastSyncCompletedMsRef.current = Date.now();
        setSyncState('synced');
        clearDriveSyncIssue();
        setAuthError(null);
        setCloudBootError(null);
        setLastSyncedAtIso(res.syncedAt);
        setSyncDiagnostics({
          driveFileId: res.driveFileId,
          sectionsCount: res.sectionsCount,
          notesCount: res.notesCount,
        });
        if (res.dirtyDuringUpload) {
          syncQueuedRef.current = true;
        }

        const [secList, noteList] = await Promise.all([
          backend.listAllSections(),
          backend.listAllNotes(),
        ]);

        setAllSections(secList);
        setAllNotes(sortNotesDeterministic(withLocalDrafts(noteList)));
        if (res.uiSettings) {
          applyUiSettingsToState(res.uiSettings);
        }
        setActiveSectionId((prevId) => {
          const activeSecs = secList.filter((s) => !s.deleted);
          if (activeSecs.length > 0 && !activeSecs.some((s) => s.id === prevId)) {
            return activeSecs[0].id;
          }
          return prevId;
        });
        return true;
      } catch (err) {
        const issue = reportDriveSyncIssue(err);
        setAuthError(issue.message);
        throw err;
      } finally {
        isSyncingRef.current = false;
        if (syncQueuedRef.current) {
          syncQueuedRef.current = false;
          if (!driveSyncIssueRef.current) {
            driveSyncTimerRef.current = window.setTimeout(() => {
              runGoogleDriveSync().catch(() => {});
            }, 400);
          }
        }
      }
    },
    [auth.google.connected, applyUiSettingsToState, clearDriveSyncIssue, reportDriveSyncIssue, withLocalDrafts]
  );

  const scheduleDriveSync = useCallback(
    (delayMs = 400) => {
      backend.markDesktopDrivePending();
      if (!auth.google.connected || driveSyncIssueRef.current) return;
      if (driveSyncTimerRef.current) window.clearTimeout(driveSyncTimerRef.current);
      if (isSyncingRef.current) {
        syncQueuedRef.current = true;
        return;
      }
      driveSyncTimerRef.current = window.setTimeout(() => {
        runGoogleDriveSync().catch(() => {});
      }, delayMs);
    },
    [auth.google.connected, runGoogleDriveSync]
  );

  useEffect(() => {
    const retryAt = driveSyncIssue?.retryAt;
    if (cloudBootStage !== 'ready' || !auth.google.connected || retryAt == null) return;
    let timer: number | undefined;
    const retry = () => {
      const remaining = retryAt - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(retry, Math.min(remaining, 2_147_483_647));
      } else {
        void runGoogleDriveSync().catch(() => {});
      }
    };
    timer = window.setTimeout(retry, Math.min(Math.max(0, retryAt - Date.now()), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [auth.google.connected, cloudBootStage, driveSyncIssue, runGoogleDriveSync]);

  useEffect(() => {
    const onAiPreferencesSaved = () => scheduleDriveSync();
    window.addEventListener(AI_PREFERENCES_SAVED_EVENT, onAiPreferencesSaved);
    return () => window.removeEventListener(AI_PREFERENCES_SAVED_EVENT, onAiPreferencesSaved);
  }, [scheduleDriveSync]);

  const updateEnvironmentPreferences = useCallback((patch: Partial<EnvironmentPreferences>) => {
    const next = backend.getUiSettings().environments.map((env) =>
      env.id === activeEnvironment.id
        ? {
            ...env,
            preferences: { ...env.preferences, ...patch },
            preferencesUpdatedAt: nextUpdatedAt(env.preferencesUpdatedAt),
          }
        : env
    );
    backend.patchUiSettings({ environments: next });
    setEnvironments(next);
    scheduleDriveSync();
  }, [activeEnvironment.id, scheduleDriveSync]);

  const handleToggleTheme = (nextTheme: ThemeMode) => updateEnvironmentPreferences({ theme: nextTheme });
  const handleChangeSurfaceTintMode = (mode: SurfaceTintMode) => updateEnvironmentPreferences({ surfaceTintMode: mode });
  const handleChangeStaticSurfaceColor = (color: StaticSurfaceColor) => updateEnvironmentPreferences({ staticSurfaceColor: color });
  const handleChangeUiFontScale = (scale: UiFontScale) => updateEnvironmentPreferences({ uiFontScale: scale });
  const handleChangeUiDensity = (density: UiDensity) => updateEnvironmentPreferences({ uiDensity: density });

  // Serialize typography changes (including the three changes made by "reset").
  // Do not change the default until the previous typography is durably saved.
  const typographyQueueRef = useRef<Promise<void>>(Promise.resolve());
  const changeDefaultNoteTypography = useCallback((
    patch: Pick<Partial<EnvironmentPreferences>,
      'defaultNoteFontSize' | 'defaultNoteFontFamily' | 'defaultNoteLineHeight'>
  ) => {
    typographyQueueRef.current = typographyQueueRef.current.then(async () => {
      const ui = backend.getUiSettings();
      const environment = ui.environments.find((env) => env.id === activeEnvironment.id);
      if (!environment) throw new Error('L’ambiente non è più disponibile.');
      const current = { ...ui, ...environment.preferences };
      const defaults = {
        ...(patch.defaultNoteFontSize !== undefined && patch.defaultNoteFontSize !== current.defaultNoteFontSize
          ? { defaultFontSize: current.defaultNoteFontSize } : {}),
        ...(patch.defaultNoteFontFamily !== undefined && patch.defaultNoteFontFamily !== current.defaultNoteFontFamily
          ? { defaultFontFamily: current.defaultNoteFontFamily } : {}),
        ...(patch.defaultNoteLineHeight !== undefined && patch.defaultNoteLineHeight !== current.defaultNoteLineHeight
          ? { defaultLineHeight: current.defaultNoteLineHeight } : {}),
      };
      if (!Object.keys(defaults).length) return;
      const noteIds = new Set(allNotesRef.current
        .filter((note) => getNoteEnvironmentId(note) === environment.id)
        .map((note) => note.id));
      const hasDrafts = () => [...localDrafts.current.values()]
        .some((draft) => getNoteEnvironmentId(draft.note) === environment.id);
      if (hasDrafts()) throw new Error('Attendi il salvataggio delle note e riprova.');
      await backend.freezeLegacyNotesTypography(defaults, noteIds);
      const notes = await backend.listAllNotes();
      if (hasDrafts()) throw new Error('Attendi il salvataggio delle note e riprova.');
      const next = sortNotesDeterministic(withLocalDrafts(notes));
      allNotesRef.current = next;
      setAllNotes(next);
      updateEnvironmentPreferences(patch);
    }).catch((error: unknown) => {
      showToast(error instanceof Error ? error.message : 'Salvataggio della tipografia non riuscito. Riprova.');
    });
  }, [activeEnvironment.id, getNoteEnvironmentId, showToast, updateEnvironmentPreferences, withLocalDrafts]);

  const handleChangeDefaultNoteFontSize = useCallback(
    (nextSize: number) => changeDefaultNoteTypography({ defaultNoteFontSize: nextSize }),
    [changeDefaultNoteTypography]
  );
  const handleChangeDefaultNoteFontFamily = useCallback(
    (nextFamily: string) => changeDefaultNoteTypography({ defaultNoteFontFamily: nextFamily }),
    [changeDefaultNoteTypography]
  );
  const handleChangeDefaultNoteLineHeight = useCallback(
    (nextLineHeight: string) => changeDefaultNoteTypography({ defaultNoteLineHeight: nextLineHeight }),
    [changeDefaultNoteTypography]
  );

  const paneResizeCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => paneResizeCleanupRef.current?.(), []);

  const startPaneResize = useCallback(
    (pane: 'sidebar' | 'notes', e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      paneResizeCleanupRef.current?.();
      const startX = e.clientX;
      const startWidth = pane === 'sidebar' ? sidebarWidth : notesColWidth;
      const minW = pane === 'sidebar' ? 150 : 200;
      const maxW = pane === 'sidebar' ? 360 : 480;
      const cssVar = pane === 'sidebar' ? '--sidebar-width' : '--notes-col-width';
      let latestWidth = startWidth;
      let rafId = 0;

      setResizingPane(pane);
      document.body.classList.add('is-resizing-pane');

      const applyLiveWidth = () => {
        rafId = 0;
        if (workspaceRef.current) {
          workspaceRef.current.style.setProperty(cssVar, `${latestWidth}px`);
        } else if (pane === 'sidebar') {
          setSidebarWidth(latestWidth);
        } else {
          setNotesColWidth(latestWidth);
        }
      };

      const onMove = (ev: PointerEvent) => {
        const next = Math.round(Math.min(maxW, Math.max(minW, startWidth + (ev.clientX - startX))));
        if (next === latestWidth) return;
        latestWidth = next;
        if (!rafId) {
          rafId = window.requestAnimationFrame(applyLiveWidth);
        }
      };

      const cleanup = () => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        document.body.classList.remove('is-resizing-pane');
        paneResizeCleanupRef.current = null;
      };

      const onUp = () => {
        cleanup();
        if (pane === 'sidebar') setSidebarWidth(latestWidth);
        else setNotesColWidth(latestWidth);
        setResizingPane(null);
        backend.patchUiSettings(
          pane === 'sidebar' ? { sidebarWidth: latestWidth } : { notesColWidth: latestWidth }
        );
        scheduleDriveSync();
      };

      paneResizeCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [sidebarWidth, notesColWidth, scheduleDriveSync]
  );

  const reloadLocalData = useCallback(async () => {
    await backend.purgeExpiredTrash();
    const [secList, noteList, cfg, authSt, ui] = await Promise.all([
      backend.listAllSections(),
      backend.listAllNotes(),
      backend.getOAuthConfig(),
      backend.getAuthStatus(),
      backend.loadUiSettings(),
    ]);
    setAllSections(secList);
    setAllNotes(sortNotesDeterministic(withLocalDrafts(noteList)));
    applyUiSettingsToState(ui);
    setOAuthConfig(cfg);
    setAuth(authSt);
    setActiveSectionId((prevId) => {
      const activeSecs = secList.filter((s) => !s.deleted);
      if (activeSecs.length > 0 && !activeSecs.some((s) => s.id === prevId)) {
        return activeSecs[0].id;
      }
      return prevId;
    });
  }, [applyUiSettingsToState, withLocalDrafts]);

  const bootRanRef = useRef(false);
  const bootCompletedRef = useRef(false);
  const runGoogleDriveSyncRef = useRef(runGoogleDriveSync);
  runGoogleDriveSyncRef.current = runGoogleDriveSync;

  // Load the durable local archive immediately for instant startup, then sync Google Drive in background.
  useEffect(() => {
    if (bootRanRef.current) return;
    bootRanRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const [cfg, authSt] = await Promise.all([
          backend.getOAuthConfig(),
          backend.getAuthStatus(),
        ]);
        if (cancelled) return;
        setOAuthConfig(cfg);
        setAuth(authSt);

        if (authSt.google.connected || readOfflinePreference()) {
          try {
            await backend.recoverPendingDocumentMetadata();
          } catch (error) {
            if (!cancelled) showToast(error instanceof Error ? error.message : 'Recupero dei PDF locali non riuscito.');
          }
          const ui = await backend.loadUiSettings();
          if (cancelled) return;
          applyUiSettingsToState(ui);
        }

        if (authSt.google.connected) {
          try { localStorage.removeItem(LS_OFFLINE_OK); } catch { /* preference is optional */ }
          setOfflineBypass(false);

          // Load durable local IndexedDB cache immediately so returning users see the UI in ~50-100ms
          const [localSections, localNotes] = await Promise.all([
            backend.listAllSections(),
            backend.listAllNotes(),
          ]);
          if (cancelled) return;

          const hasLocalCache =
            localNotes.length > 0 ||
            localSections.some((s) => s.id !== 'giornata');

          if (hasLocalCache || !navigator.onLine) {
            setAllSections(localSections);
            setAllNotes(sortNotesDeterministic(withLocalDrafts(localNotes)));
            setActiveSectionId((prevId) => {
              const activeSecs = localSections.filter((s) => !s.deleted);
              if (activeSecs.length > 0 && !activeSecs.some((s) => s.id === prevId)) {
                return activeSecs[0].id;
              }
              return prevId;
            });
            setCloudBootStage('ready');

            if (!navigator.onLine) return;

            // Run initial Drive sync silently in background under the single-flight lock
            void runGoogleDriveSyncRef.current({ force: true }).catch(() => {});
            return;
          }

          // Brand-new empty device: wait for initial Drive hydration before showing workspace
          setCloudBootStage('syncing');
          try {
            await backend.purgeExpiredTrash();
            const res = await backend.syncGoogleDrive();
            if (cancelled) return;
            lastSyncCompletedMsRef.current = Date.now();
            setSyncState('synced');
            clearDriveSyncIssue();
            setLastSyncedAtIso(res.syncedAt);
            setSyncDiagnostics({
              driveFileId: res.driveFileId,
              sectionsCount: res.sectionsCount,
              notesCount: res.notesCount,
            });

            const [secList, noteList] = await Promise.all([
              backend.listAllSections(),
              backend.listAllNotes(),
            ]);
            if (cancelled) return;
            setAllSections(secList);
            setAllNotes(sortNotesDeterministic(withLocalDrafts(noteList)));
            if (res.uiSettings) applyUiSettingsToState(res.uiSettings);
            setActiveSectionId((prevId) => {
              const activeSecs = secList.filter((s) => !s.deleted);
              if (activeSecs.length > 0 && !activeSecs.some((s) => s.id === prevId)) {
                return activeSecs[0].id;
              }
              return prevId;
            });
            setCloudBootStage('ready');
          } catch (err) {
            if (cancelled) return;
            reportDriveSyncIssue(err);
            await reloadLocalData();
            if (!cancelled) setCloudBootStage('ready');
          }
        } else {
          if (readOfflinePreference()) {
            await reloadLocalData();
          }
          if (!cancelled) setCloudBootStage('ready');
        }
      } catch (err) {
        if (!cancelled) {
          setCloudBootError(String(err));
          setCloudBootStage('ready');
        }
      } finally {
        if (!cancelled) {
          bootCompletedRef.current = true;
        }
      }
    })();
    return () => {
      cancelled = true;
      if (!bootCompletedRef.current) {
        bootRanRef.current = false;
      }
    };
  }, [applyUiSettingsToState, clearDriveSyncIssue, reloadLocalData, reportDriveSyncIssue, withLocalDrafts]);

  // Cross-tab storage synchronization so multiple open windows never diverge
  useEffect(() => {
    return onExternalStorageChange(async () => {
      const [secList, noteList] = await Promise.all([
        backend.listAllSections(),
        backend.listAllNotes(),
      ]);
      setAllSections(secList);
      setAllNotes(sortNotesDeterministic(withLocalDrafts(noteList)));
      applyUiSettingsToState(backend.getUiSettings());
    });
  }, [applyUiSettingsToState, withLocalDrafts]);

  const refreshAvailableGoogleCalendars = useCallback(async () => {
    if (!auth.google.connected) {
      setAvailableGoogleCalendars([]);
      return;
    }
    setLoadingGoogleCalendars(true);
    try {
      const list = await backend.listGoogleCalendars();
      setAvailableGoogleCalendars(list);
    } catch {
      // ignore
    } finally {
      setLoadingGoogleCalendars(false);
    }
  }, [auth.google.connected]);

  const updateEnvHiddenEventIds = useCallback(
    (targetEnvId: string, updater: (prev: string[]) => string[]) => {
      let computedNext: string[] = [];
      const nextEnvs = environmentsRef.current.map((env) => {
        if (env.id !== targetEnvId) return env;
        const baseHidden =
          env.hiddenEventIds !== undefined
            ? env.hiddenEventIds
            : env.id === DEFAULT_ENVIRONMENT_ID
              ? hiddenEventIdsRef.current
              : [];
        computedNext = Array.from(new Set(updater(baseHidden)));
        return { ...env, hiddenEventIds: computedNext };
      });
      environmentsRef.current = nextEnvs;
      setEnvironments(nextEnvs);
      if (targetEnvId === DEFAULT_ENVIRONMENT_ID) {
        hiddenEventIdsRef.current = computedNext;
        setHiddenEventIds(computedNext);
        backend.patchUiSettings({ hiddenEventIds: computedNext, environments: nextEnvs });
      } else {
        backend.patchUiSettings({ environments: nextEnvs });
      }
      scheduleDriveSync();
    },
    [scheduleDriveSync]
  );

  const handleChangeGoogleCalendars = useCallback(
    (next: SelectedGoogleCalendar[]) => {
      const prevIds = new Set(activeEnvGoogleCalendars.map((c) => c.id));
      const nextIds = new Set(next.map((c) => c.id));
      const addedCal = next.find((c) => !prevIds.has(c.id));
      const removedCal = activeEnvGoogleCalendars.find((c) => !nextIds.has(c.id));

      const restoreTrashedNotesForCalendar = async (calId: string) => {
        const trashedToRestore = allNotesRef.current.filter(
          (n) =>
            n.deleted &&
            getNoteEnvironmentId(n) === activeEnvironment.id &&
            n.linkedEvent &&
            eventIdBelongsToCalendar(
              n.linkedEvent.id,
              calId,
              availableGoogleCalendars,
              allNotesRef.current
            )
        );
        if (trashedToRestore.length === 0) return 0;
        for (const n of trashedToRestore) {
          await backend.restoreNote(n.id);
        }
        const refreshed = await backend.listAllNotes();
        setAllNotes(sortNotesDeterministic(refreshed));
        return trashedToRestore.length;
      };

      const applyCalendarChange = async (
        restoreHiddenIds: string[] = [],
        alsoRestoreTrashedForCalId?: string
      ) => {
        const restoreSet = new Set(restoreHiddenIds);
        const nextHidden =
          restoreSet.size > 0
            ? activeEnvHiddenEventIdsRef.current.filter((id) => !restoreSet.has(id))
            : undefined;
        const nextEnvs = environments.map((env) => {
          if (env.id !== activeEnvironment.id) return env;
          return {
            ...env,
            googleCalendars: next,
            ...(nextHidden !== undefined ? { hiddenEventIds: nextHidden } : {}),
          };
        });
        setEnvironments(nextEnvs);
        if (activeEnvironment.id === DEFAULT_ENVIRONMENT_ID) {
          setGoogleCalendars(next);
          if (nextHidden !== undefined) {
            setHiddenEventIds(nextHidden);
            backend.patchUiSettings({
              googleCalendars: next,
              hiddenEventIds: nextHidden,
              environments: nextEnvs,
            });
          } else {
            backend.patchUiSettings({ googleCalendars: next, environments: nextEnvs });
          }
        } else {
          backend.patchUiSettings({ environments: nextEnvs });
        }
        if (alsoRestoreTrashedForCalId) {
          await restoreTrashedNotesForCalendar(alsoRestoreTrashedForCalId);
        }
        scheduleDriveSync();
        if (restoreSet.size > 0) {
          showToast(
            `${restoreSet.size} ${restoreSet.size === 1 ? 'evento nascosto ripristinato' : 'eventi nascosti ripristinati'}`
          );
        }
      };

      // Removing a calendar: apply immediately and auto-restore any trashed notes of that calendar
      // (while keeping hiddenEventIds so re-adding later asks whether to restore them).
      if (removedCal && !addedCal) {
        void applyCalendarChange([], removedCal.id).catch((error) => showToast(error instanceof Error ? error.message : 'Aggiornamento del calendario non riuscito.'));
        return;
      }

      // Re-adding a calendar: ask whether to restore previously hidden events
      if (addedCal) {
        const matchingHidden = activeEnvHiddenEventIdsRef.current.filter((evId) =>
          eventIdBelongsToCalendar(evId, addedCal.id, availableGoogleCalendars, allNotesRef.current)
        );
        const matchingTrashedCount = allNotesRef.current.filter(
          (n) =>
            n.deleted &&
            getNoteEnvironmentId(n) === activeEnvironment.id &&
            n.linkedEvent &&
            eventIdBelongsToCalendar(
              n.linkedEvent.id,
              addedCal.id,
              availableGoogleCalendars,
              allNotesRef.current
            )
        ).length;
        const totalHidden = Math.max(matchingHidden.length, matchingTrashedCount);

        if (totalHidden > 0) {
          const calInfo = availableGoogleCalendars.find(
            (c) => c.id === addedCal.id || (addedCal.id === 'primary' && c.primary)
          );
          const calName =
            calInfo?.summary ||
            (addedCal.id === 'primary' ? 'Calendario principale' : addedCal.id);
          const countPhrase =
            totalHidden === 1
              ? "c'è 1 evento nascosto"
              : `ci sono ${totalHidden} eventi nascosti`;
          setConfirmDialog({
            title: `Ripristinare gli eventi nascosti di «${calName}»?`,
            message: `Stai riaggiungendo il calendario «${calName}» nell'ambiente «${activeEnvironment.name}». Nell'ambiente ${countPhrase} in precedenza: vuoi ripristinarli così rivedi tutti gli eventi?`,
            confirmLabel: 'Ripristina eventi nascosti',
            secondaryLabel: 'Mantieni nascosti',
            danger: false,
            onConfirm: () => applyCalendarChange(matchingHidden, addedCal.id),
            onSecondary: () => applyCalendarChange([]),
          });
          return;
        }
      }

      void applyCalendarChange([]).catch((error) => showToast(error instanceof Error ? error.message : 'Aggiornamento del calendario non riuscito.'));
    },
    [
      activeEnvGoogleCalendars,
      environments,
      activeEnvironment.id,
      activeEnvironment.name,
      availableGoogleCalendars,
      getNoteEnvironmentId,
      scheduleDriveSync,
      showToast,
    ]
  );

  const handleSwitchEnvironment = useCallback(
    (envId: string) => {
      if (envId === activeEnvironment.id) return;
      if (!environments.some((e) => e.id === envId)) return;
      userSwitchedEnvInSessionRef.current = true;
      setActiveEnvironmentId(envId);
      setIsTrashView(false);
      setActiveSectionId('giornata');
      setMobileEditorOpen(false);
    },
    [activeEnvironment.id, environments]
  );

  const handleChangeDefaultEnvironment = useCallback(
    (device: 'desktop' | 'mobile', envId: string) => {
      if (!environments.some((e) => e.id === envId)) return;
      if (device === 'desktop') {
        setDefaultDesktopEnvironmentId(envId);
        backend.patchUiSettings({ defaultDesktopEnvironmentId: envId });
      } else {
        setDefaultMobileEnvironmentId(envId);
        backend.patchUiSettings({ defaultMobileEnvironmentId: envId });
      }
      scheduleDriveSync();
    },
    [environments, scheduleDriveSync]
  );

  const handleRenameEnvironment = useCallback(
    (envId: string, nextName: string) => {
      const trimmed = nextName.trim();
      if (!trimmed) return;
      const nextEnvs = environments.map((e) => (e.id === envId ? { ...e, name: trimmed } : e));
      setEnvironments(nextEnvs);
      backend.patchUiSettings({ environments: nextEnvs });
      scheduleDriveSync();
      showToast(`Ambiente rinominato in «${trimmed}»`);
    },
    [environments, scheduleDriveSync, showToast]
  );

  const handleCreateEnvironment = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const newEnv: WorkspaceEnvironment = {
        id: createId('env'),
        name: trimmed,
        googleCalendars: [],
        includeTeams: false,
      };
      const nextEnvs = [...environments, newEnv];
      setEnvironments(nextEnvs);
      setActiveEnvironmentId(newEnv.id);
      setIsTrashView(false);
      setActiveSectionId('giornata');
      setMobileEditorOpen(false);
      backend.patchUiSettings({ environments: nextEnvs, activeEnvironmentId: newEnv.id });
      scheduleDriveSync();
      showToast(`Ambiente «${trimmed}» creato`);
    },
    [environments, scheduleDriveSync, showToast]
  );

  const handleDeleteEnvironment = useCallback(
    (envId: string) => {
      const currentEnvs = environmentsRef.current;
      if (currentEnvs.length <= 1) return;
      const target = currentEnvs.find((e) => e.id === envId);
      if (!target) return;

      const secInEnv = allSectionsRef.current.filter(
        (s) => !s.isDefault && s.id !== 'giornata' && (s.environmentId || DEFAULT_ENVIRONMENT_ID) === envId
      );
      const secInEnvIds = new Set(secInEnv.map((s) => s.id));
      const notesInEnv = allNotesRef.current.filter((n) => getNoteEnvironmentId(n) === envId);
      const performDelete = async () => {
        if (notesInEnv.some((note) => localDrafts.current.has(note.id)) ||
            [...localDrafts.current.values()].some((draft) => getNoteEnvironmentId(draft.note) === envId)) {
          throw new Error('Attendi il salvataggio delle note dell’ambiente prima di eliminarlo.');
        }
        const ui = await backend.deleteWorkspaceEnvironment(
          envId, [...secInEnvIds], notesInEnv.map((note) => note.id), activeEnvironmentId
        );
        const [sections, notes] = await Promise.all([backend.listAllSections(), backend.listAllNotes()]);
        for (const note of notesInEnv) uncreatedNotes.current.delete(note.id);
        setAllSections(sections);
        setAllNotes(sortNotesDeterministic(withLocalDrafts(notes)));
        applyUiSettingsToState(ui);
        environmentsRef.current = ui.environments;
        setActiveEnvironmentId(ui.activeEnvironmentId);
        setIsTrashView(false);
        setActiveSectionId('giornata');
        scheduleDriveSync();
        showToast(`Ambiente «${target.name}» eliminato`);
      };

      const activeSecCount = secInEnv.filter((s) => !s.deleted).length;
      const activeNoteCount = notesInEnv.filter((n) => !n.deleted).length;
      if (secInEnv.length > 0 || notesInEnv.length > 0) {
        setConfirmDialog({
          title: `Eliminare l'ambiente «${target.name}»?`,
          message: `L'ambiente contiene ${activeSecCount} sezioni e ${activeNoteCount} note (oltre a eventuali elementi nel Cestino) che verranno eliminati definitivamente.`,
          confirmLabel: 'Elimina ambiente',
          danger: true,
          onConfirm: performDelete,
        });
      } else {
        void performDelete().catch((error) => showToast(error instanceof Error ? error.message : 'Eliminazione non riuscita.'));
      }
    },
    [activeEnvironmentId, getNoteEnvironmentId, scheduleDriveSync, showToast, withLocalDrafts, applyUiSettingsToState]
  );

  // Load Google Calendar list when Google is connected (and whenever Settings modal opens)
  useEffect(() => {
    if (cloudBootStage !== 'ready' || !auth.google.connected) return;
    if (showSettings || availableGoogleCalendars.length === 0) {
      refreshAvailableGoogleCalendars();
    }
  }, [
    cloudBootStage,
    auth.google.connected,
    showSettings,
    availableGoogleCalendars.length,
    refreshAvailableGoogleCalendars,
  ]);

  const availableGoogleCalendarsRef = useRef(availableGoogleCalendars);
  availableGoogleCalendarsRef.current = availableGoogleCalendars;
  const activeEnvironmentRef = useRef(activeEnvironment);
  activeEnvironmentRef.current = activeEnvironment;
  const googleCalendarsRef = useRef(googleCalendars);
  googleCalendarsRef.current = googleCalendars;

  const reconcileCancelledCalendarEvents = useCallback(
    async (res: CalendarFetchResult, startIso: string, endIso: string, targetEnvId: string, isCurrent: () => boolean) => {
      const env = activeEnvironmentRef.current;
      if (env.id !== targetEnvId || !isCurrent()) return;

      // Trim collection boundaries to leave room for provider and local timezone differences.
      const safeStartIso = format(addDays(parseISO(startIso), 1), 'yyyy-MM-dd');
      const safeEndIso = format(subDays(parseISO(endIso), 1), 'yyyy-MM-dd');
      const liveIds = new Set(res.events.map((event) => event.id));
      const available = availableGoogleCalendarsRef.current;
      const hidden = new Set(activeEnvHiddenEventIdsRef.current);
      const notes = allNotesRef.current;
      const seen: Record<string, CalendarEvent> = {};
      for (const event of Object.values(readSeenCalEventsStore()[targetEnvId] || {})) {
        const canonical = isTauriRuntime() ? event : canonicalizeGoogleEvent(event,
          available.filter((calendar) => !calendar.primary).map((calendar) => calendar.id));
        seen[canonical.id] = canonical;
      }
      const pruneBeforeIso = format(subDays(parseISO(startIso), 120), 'yyyy-MM-dd');
      for (const [id, event] of Object.entries(seen)) {
        if (event.dateIso < pruneBeforeIso || hidden.has(id)) delete seen[id];
      }
      for (const event of res.events) seen[event.id] = event;
      writeSeenCalEventsStore({ ...readSeenCalEventsStore(), [targetEnvId]: seen });

      const candidates = new Map(Object.entries(seen));
      const alreadyMarked = new Set<string>();
      for (const note of notes) {
        if (note.sectionId !== 'giornata' || (note.environmentId || DEFAULT_ENVIRONMENT_ID) !== targetEnvId) continue;
        const event = note.linkedEvent;
        if (!event) continue;
        if (note.calendarCancelledAt && note.deleted) alreadyMarked.add(event.id);
        else if (!candidates.has(event.id)) candidates.set(event.id, event);
      }

      const lookups: CalendarEventLookup[] = [];
      const confirmedEvents = new Map<string, CalendarEvent>();
      for (const [id, event] of candidates) {
        if (liveIds.has(id) || hidden.has(id) || id.startsWith('local_')) continue;
        if (alreadyMarked.has(id)) {
          confirmedEvents.set(id, event);
          continue;
        }
        if (event.dateIso < safeStartIso || event.dateIso > safeEndIso ||
            !isCalendarEventEnabledInEnvironment(event, env, DEFAULT_ENVIRONMENT_ID, googleCalendarsRef.current, available)) continue;

        // A missing event in a date window could have been rescheduled. Check its provider ID directly.
        if (id.startsWith('teams_') && res.succeededTeams) {
          lookups.push({ id, provider: 'teams', eventId: id.slice('teams_'.length) });
        } else if (id.startsWith('gcal_')) {
          const calendarId = event.calendarId
            ? res.succeededGoogleCalendarIds.find((candidate) => candidate === event.calendarId)
            : res.succeededGoogleCalendarIds.find((candidate) => eventIdBelongsToCalendar(id, candidate, available, notes));
          if (!calendarId) continue;
          const providerId = googleProviderEventId(id, calendarId);
          if (providerId) {
            lookups.push({ id, provider: 'google', calendarId, eventId: providerId });
          }
        }
      }

      const confirmedIds = await backend.checkCalendarCancellations(lookups);
      if (!isCurrent() || activeEnvironmentRef.current.id !== targetEnvId) return;
      for (const id of confirmedIds) {
        const event = candidates.get(id);
        if (event) confirmedEvents.set(id, event);
      }
      if (confirmedEvents.size > 0) {
        const changes = await backend.applyCalendarCancellations(targetEnvId, [...confirmedEvents.values()]);
        if (changes.length > 0) {
          const updatedIds = new Set(changes.map((note) => note.id));
          setAllNotes((prev) => sortNotesDeterministic([...prev.filter((note) => !updatedIds.has(note.id)), ...changes]));
          scheduleDriveSync();
        }
        for (const id of confirmedEvents.keys()) delete seen[id];
        if (confirmedIds.length === 1) showToast('Evento cancellato dal calendario spostato nel Cestino');
        else if (confirmedIds.length > 1) showToast(`${confirmedIds.length} eventi cancellati dal calendario spostati nel Cestino`);
      }

      if (isCurrent()) writeSeenCalEventsStore({ ...readSeenCalEventsStore(), [targetEnvId]: seen });
    },
    [scheduleDriveSync, showToast]
  );

  const [giornataRange, setGiornataRange] = useState<ReturnType<typeof giornataCalendarRange> | null>(null);
  const { start: calendarStartIso, end: calendarEndIso } =
    giornataRange && selectedDateIso >= giornataRange.start && selectedDateIso <= giornataRange.end
      ? giornataRange
      : giornataCalendarRange(selectedDateIso);
  const activeCalendarFetchKey = useMemo(() => {
    const cals =
      activeEnvironment.googleCalendars !== undefined
        ? activeEnvironment.googleCalendars
        : activeEnvironment.id === DEFAULT_ENVIRONMENT_ID
          ? googleCalendars
          : [];
    const calIds = cals.map((c) => `${c.provider}:${c.id}`).sort().join(',');
    const includeTeams = activeEnvironment.includeTeams !== false ? '1' : '0';
    return `${activeEnvironment.id}|${includeTeams}|${calIds}`;
  }, [
    activeEnvironment.id,
    activeEnvironment.googleCalendars,
    activeEnvironment.includeTeams,
    googleCalendars,
  ]);
  useEffect(() => {
    if (cloudBootStage !== 'ready') return;
    let cancelled = false;
    let retryTimer: number | undefined;
    const targetEnvId = activeEnvironment.id;
    backend
      .fetchCalendarEventsWithMeta(calendarStartIso, calendarEndIso, targetEnvId)
      .then(async (res) => {
        if (cancelled) return;
        // Don't migrate while an editor has an unsaved draft: a later write could
        // overwrite the new linked-event identity with its previous version.
        if (!isTauriRuntime() && auth.google.connected && !localDrafts.current.size) {
          let available = availableGoogleCalendarsRef.current;
          if (!available.length) {
            available = await backend.listGoogleCalendars().catch(() => []);
            if (cancelled) return;
          }
          if (!localDrafts.current.size) {
            const migrated = await backend.migrateCalendarEventIds(
              available.filter((calendar) => !calendar.primary).map((calendar) => calendar.id)
            );
            if (cancelled) return;
            if (migrated?.changed) {
              const nextNotes = sortNotesDeterministic(withLocalDrafts(migrated.notes));
              allNotesRef.current = nextNotes;
              setAllNotes(nextNotes);
              if (migrated.settingsChanged) {
                applyUiSettingsToState(migrated.uiSettings);
                activeEnvHiddenEventIdsRef.current = migrated.uiSettings.environments.find((env) => env.id === targetEnvId)?.hiddenEventIds ??
                  (targetEnvId === DEFAULT_ENVIRONMENT_ID ? migrated.uiSettings.hiddenEventIds : []);
              }
              scheduleDriveSync();
            }
          }
        }
        setEvents(res.events);
        // Do not infer cancellations while old identifiers may still be attached
        // to unsaved notes. The next refresh will reconcile them safely.
        if (!isTauriRuntime() && localDrafts.current.size) return;
        return reconcileCancelledCalendarEvents(res, calendarStartIso, calendarEndIso, targetEnvId, () => !cancelled);
      })
      .catch(() => {
        if (!cancelled) retryTimer = window.setTimeout(() => setCalendarRefreshTick((tick) => tick + 1), 15000);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
  }, [
    cloudBootStage,
    calendarStartIso,
    calendarEndIso,
    auth.google.connected,
    auth.microsoft.connected,
    activeEnvironment.id,
    activeCalendarFetchKey,
    calendarRefreshTick,
    reconcileCancelledCalendarEvents,
    applyUiSettingsToState,
    withLocalDrafts,
    scheduleDriveSync,
  ]);

  useEffect(() => {
    if (cloudBootStage !== 'ready' || (!auth.google.connected && !auth.microsoft.connected)) return;

    let lastRefresh = Date.now();
    const refresh = () => {
      lastRefresh = Date.now();
      setCalendarRefreshTick((tick) => tick + 1);
    };
    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRefresh >= 10000) refresh();
    };
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastRefresh >= 4 * 60 * 1000) refresh();
    }, 5 * 60 * 1000);

    window.addEventListener('focus', refreshOnReturn);
    window.addEventListener('pageshow', refreshOnReturn);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshOnReturn);
      window.removeEventListener('pageshow', refreshOnReturn);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [cloudBootStage, auth.google.connected, auth.microsoft.connected]);

  // Continuous live cloud sync: focus, visibility, online, 15s remote watcher, hidden/unload flush, and user-gesture token keepalive
  useEffect(() => {
    if (cloudBootStage !== 'ready' || !auth.google.connected) return;

    const syncImmediatelyOnReturn = () => {
      if (document.visibilityState === 'visible') {
        const currentIssue = driveSyncIssueRef.current;
        if (currentIssue?.kind === 'temporary') {
          backend.probeOAuthWorker(true).catch(() => {});
          runGoogleDriveSync({ force: true }).catch(() => {});
          return;
        }
        if (Date.now() - lastSyncCompletedMsRef.current >= 1500) {
          runGoogleDriveSync().catch(() => {});
        }
      }
    };

    const flushOnHide = () => {
      if (document.visibilityState === 'hidden' && backend.hasDirtyChanges()) {
        if (driveSyncTimerRef.current) {
          window.clearTimeout(driveSyncTimerRef.current);
          driveSyncTimerRef.current = null;
        }
        runGoogleDriveSync().catch(() => {});
      }
    };

    const onPageHide = () => {
      if (backend.hasDirtyChanges()) {
        if (driveSyncTimerRef.current) {
          window.clearTimeout(driveSyncTimerRef.current);
          driveSyncTimerRef.current = null;
        }
        runGoogleDriveSync().catch(() => {});
      }
    };

    const onOnline = () => {
      backend.probeOAuthWorker(true).catch(() => {});
      runGoogleDriveSync({ force: true }).catch(() => {});
    };

    const onUserGestureKeepAlive = () => {
      if (!driveSyncIssueRef.current) backend.proactiveRefreshOnUserGesture();
    };

    let stopped = false;
    let checkingDrive = false;
    // Check remote metadata only when a sync or a scheduled retry is not already handling Drive.
    const pollInterval = window.setInterval(async () => {
      if (stopped || checkingDrive || document.visibilityState !== 'visible' ||
          isSyncingRef.current || driveSyncIssueRef.current) return;
      if (backend.hasDirtyChanges()) {
        void runGoogleDriveSync().catch(() => {});
        return;
      }
      const lastSync = lastSyncCompletedMsRef.current;
      checkingDrive = true;
      try {
        const changed = await backend.hasRemoteDriveChanged();
        if (changed && !stopped) void runGoogleDriveSync().catch(() => {});
      } catch (err) {
        if (!stopped && !isSyncingRef.current && !driveSyncIssueRef.current &&
            lastSync === lastSyncCompletedMsRef.current) {
          reportDriveSyncIssue(err);
        }
      } finally {
        checkingDrive = false;
      }
    }, 15000);

    // Background token renewal every 15 minutes (keeps standard 60m Google tokens alive when worker is blocked)
    const tokenInterval = window.setInterval(() => {
      if (!driveSyncIssueRef.current) backend.refreshGoogleSessionIfNeeded().catch(() => {});
    }, 15 * 60 * 1000);

    // Periodically re-probe the Cloudflare OAuth Worker every 5 minutes in case VPN/network changed
    const workerProbeInterval = window.setInterval(() => {
      if (stopped || document.visibilityState !== 'visible') return;
      backend.probeOAuthWorker().catch(() => {});
    }, 5 * 60 * 1000);

    window.addEventListener('focus', syncImmediatelyOnReturn);
    window.addEventListener('pageshow', syncImmediatelyOnReturn);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pointerdown', onUserGestureKeepAlive, { passive: true });
    window.addEventListener('keydown', onUserGestureKeepAlive, { passive: true });
    document.addEventListener('visibilitychange', syncImmediatelyOnReturn);
    document.addEventListener('visibilitychange', flushOnHide);

    return () => {
      stopped = true;
      window.clearInterval(pollInterval);
      window.clearInterval(tokenInterval);
      window.clearInterval(workerProbeInterval);
      window.removeEventListener('focus', syncImmediatelyOnReturn);
      window.removeEventListener('pageshow', syncImmediatelyOnReturn);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pointerdown', onUserGestureKeepAlive);
      window.removeEventListener('keydown', onUserGestureKeepAlive);
      document.removeEventListener('visibilitychange', syncImmediatelyOnReturn);
      document.removeEventListener('visibilitychange', flushOnHide);
    };
  }, [cloudBootStage, auth.google.connected, reportDriveSyncIssue, runGoogleDriveSync]);

  // Global keyboard shortcuts (Ctrl+K for search)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearch((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const activeSection = useMemo(
    () =>
      sections.find((s) => s.id === activeSectionId) ||
      sections[0] || {
        id: 'giornata',
        name: 'Giornata',
        color: 'slate' as SectionColorKey,
        isDefault: true,
        sortOrder: 0,
        createdAt: '',
        updatedAt: '',
      },
    [sections, activeSectionId]
  );

  useEffect(() => {
    setBulkSelection((current) => {
      if (!current) return current;
      const scope = current.kind === 'section' ? activeEnvironment.id : `${activeEnvironment.id}/${activeSection.id}`;
      return !isTrashView && current.scope === scope ? current : null;
    });
  }, [activeEnvironment.id, activeSection.id, isTrashView]);

  const activeTodoColor: SectionColorKey = activeEnvironment.preferences?.todoColor || 'teal';
  const activeFinanzeColor: SectionColorKey = activeEnvironment.preferences?.finanzeColor || 'emerald';
  const activeDocumentiColor: SectionColorKey = activeEnvironment.preferences?.documentiColor || 'indigo';
  const hideTodoSection = activeEnvironment.preferences?.hideTodoSection === true;
  const hideFinanzeSection = activeEnvironment.preferences?.hideFinanzeSection === true;
  const hideDocumentiSection = activeEnvironment.preferences?.hideDocumentiSection === true;

  const documentiSavedCount = useMemo(
    () => (documentiData.savedDocuments || []).filter((d) => !d.deleted).length,
    [documentiData.savedDocuments]
  );

  // Leave a built-in section immediately if the user hides it or switches to an environment where it's hidden
  useEffect(() => {
    if (isTodoView && hideTodoSection) setIsTodoView(false);
    if (isFinanzeView && hideFinanzeSection) setIsFinanzeView(false);
    if (isDocumentiView && hideDocumentiSection) setIsDocumentiView(false);
  }, [
    isTodoView,
    isFinanzeView,
    isDocumentiView,
    hideTodoSection,
    hideFinanzeSection,
    hideDocumentiSection,
  ]);

  const activeThemeColor: SectionColorKey = isDocumentiView
    ? activeDocumentiColor
    : isFinanzeView
    ? activeFinanzeColor
    : isTodoView
    ? activeTodoColor
    : activeSection.color;

  // Dynamic M3 Expressive section tonal CSS variables
  const accentVars = useMemo(() => {
    const pal = SECTION_PALETTES[activeThemeColor] || SECTION_PALETTES.slate;
    const mode = theme === 'dark' ? pal.dark : pal.light;
    return {
      '--accent': mode.primary,
      '--accent-container': mode.container,
      '--accent-on-container': mode.onContainer,
      '--accent-subtle': mode.subtle,
    } as React.CSSProperties;
  }, [activeThemeColor, theme]);

  // Apply adaptive (active section) or static tonal surface colors + active section accent to root
  // so top bar, sidebar, cards, modals AND portaled popovers (AI bubble, menus) always match
  useEffect(() => {
    const effectiveSurfaceColor: StaticSurfaceColor =
      surfaceTintMode === 'static' ? staticSurfaceColor : activeThemeColor;
    const vars = buildSurfaceThemeVars(effectiveSurfaceColor, theme);
    const root = document.documentElement;
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
    }
    for (const [k, v] of Object.entries(accentVars as Record<string, string>)) {
      root.style.setProperty(k, v);
    }
    const surfaceBg = vars['--surface'];
    if (surfaceBg) {
      root.style.backgroundColor = surfaceBg;
      document.body.style.backgroundColor = surfaceBg;
      document
        .querySelectorAll('meta[name="theme-color"]')
        .forEach((el) => el.remove());
      const themeMeta = document.createElement('meta');
      themeMeta.name = 'theme-color';
      themeMeta.content = surfaceBg;
      document.head.appendChild(themeMeta);
    }
  }, [surfaceTintMode, staticSurfaceColor, activeThemeColor, theme, accentVars]);

  const isGiornataActive = isPinnedSection(activeSection);
  const isMobileDocScrollView =
    !isTrashView && !isTodoView && !isFinanzeView && !isDocumentiView && (isGiornataActive || mobileEditorOpen);

  useLayoutEffect(() => {
    const syncDocScrollClass = () => {
      const shouldEnable = window.innerWidth <= 768 && isMobileDocScrollView;
      const root = document.documentElement;
      const wasEnabled = root.classList.contains('mobile-doc-scroll');
      root.classList.toggle('mobile-doc-scroll', shouldEnable);
      if (wasEnabled && !shouldEnable && (window.scrollY !== 0 || window.scrollX !== 0)) {
        window.scrollTo(0, 0);
      }
    };
    syncDocScrollClass();
    window.addEventListener('resize', syncDocScrollClass);
    return () => {
      window.removeEventListener('resize', syncDocScrollClass);
    };
  }, [isMobileDocScrollView]);

  const mobileTopBarViewKey = `${activeEnvironment.id}|${isTrashView ? 'trash' : isTodoView ? 'todo' : isFinanzeView ? 'finanze' : isDocumentiView ? 'documenti' : activeSection.id}|${mobileNavOpen ? 'nav' : ''}|${mobileEditorOpen ? 'ed' : ''}|${isGiornataActive || isTodoView || isFinanzeView || isDocumentiView || isTrashView ? '' : (activeNoteId ?? '')}`;
  useEffect(() => {
    resetMobileTopBarRef.current?.();
  }, [mobileTopBarViewKey]);

  const notesInActiveSection = useMemo(() => {
    const hiddenSet =
      activeEnvHiddenEventIds.length > 0 ? new Set(activeEnvHiddenEventIds) : null;
    const list = notes.filter((n) => {
      if (n.sectionId !== activeSection.id) return false;
      if (isGiornataActive) {
        if ((n.environmentId || DEFAULT_ENVIRONMENT_ID) !== activeEnvironment.id) return false;
        if (n.linkedEvent) {
          if (hiddenSet && hiddenSet.has(n.linkedEvent.id)) return false;
          if (n.linkedEvent.id.startsWith('local_')) return true;
          if (
            !isCalendarEventEnabledInEnvironment(
              n.linkedEvent,
              activeEnvironment,
              DEFAULT_ENVIRONMENT_ID,
              googleCalendars,
              availableGoogleCalendars
            )
          ) {
            return false;
          }
        }
        return true;
      }
      return true;
    });
    if (isGiornataActive) return list;
    return [...list].sort((a, b) => {
      const aPinned = Boolean(a.pinned);
      const bPinned = Boolean(b.pinned);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      const aHas = typeof a.sortOrder === 'number';
      const bHas = typeof b.sortOrder === 'number';
      if (aHas && bHas && a.sortOrder !== b.sortOrder) {
        return (a.sortOrder as number) - (b.sortOrder as number);
      }
      if (aHas && !bHas) return -1;
      if (!aHas && bHas) return 1;
      return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
    });
  }, [
    notes,
    activeSection.id,
    isGiornataActive,
    activeEnvironment,
    activeEnvHiddenEventIds,
    googleCalendars,
    availableGoogleCalendars,
  ]);

  const visibleEvents = useMemo(() => {
    const hiddenSet =
      activeEnvHiddenEventIds.length > 0 ? new Set(activeEnvHiddenEventIds) : null;
    return events.filter((e) => {
      if (hiddenSet && hiddenSet.has(e.id)) return false;
      return isCalendarEventEnabledInEnvironment(
        e,
        activeEnvironment,
        DEFAULT_ENVIRONMENT_ID,
        googleCalendars,
        availableGoogleCalendars
      );
    });
  }, [
    events,
    activeEnvHiddenEventIds,
    activeEnvironment,
    googleCalendars,
    availableGoogleCalendars,
  ]);

  const selectableCalendarEvents = useMemo(() => {
    const unannotated = new Map<string, CalendarEvent>();
    if (!isGiornataActive) return unannotated;
    const linkedEvents = new Set(notesInActiveSection.flatMap((note) =>
      note.linkedEvent ? [`${note.dateIso}/${note.linkedEvent.id}`] : []));
    for (const event of visibleEvents) {
      if (!linkedEvents.has(`${event.dateIso}/${event.id}`)) {
        unannotated.set(bulkCalendarEventKey(event.id), event);
      }
    }
    return unannotated;
  }, [isGiornataActive, notesInActiveSection, visibleEvents]);

  // Synchronously resolve the active note with ZERO render lag
  const activeNote = useMemo(() => {
    if (isGiornataActive) {
      if (activeNoteId) {
        const directMatch = notesInActiveSection.find((n) => n.id === activeNoteId);
        if (directMatch) return directMatch;
      }
      const dayNotes = notesInActiveSection.filter((n) => n.dateIso === selectedDateIso);
      return dayNotes[0] || null;
    }
    if (notesInActiveSection.length === 0) return null;
    if (activeNoteId) {
      const match = notesInActiveSection.find((n) => n.id === activeNoteId);
      if (match) return match;
    }
    return notesInActiveSection[0];
  }, [isGiornataActive, notesInActiveSection, selectedDateIso, activeNoteId]);

  const resolvedActiveNoteId = activeNote?.id ?? null;

  useEffect(() => {
    if (activeNoteId !== resolvedActiveNoteId) {
      setActiveNoteId(resolvedActiveNoteId);
    }
  }, [activeNoteId, resolvedActiveNoteId]);

  const activeNoteSortMode: NoteSortMode = noteSortModesBySection[activeSection.id] || 'manual';

  const setActiveSectionNoteSortMode = useCallback(
    (sectionId: string, mode: NoteSortMode) => {
      const next = { ...noteSortModesBySectionRef.current, [sectionId]: mode };
      noteSortModesBySectionRef.current = next;
      setNoteSortModesBySection(next);
      backend.patchUiSettings({ noteSortModesBySection: next });
      scheduleDriveSync();
    },
    [scheduleDriveSync]
  );

  const persistNoteDraft = useCallback(async (
    note: Note,
    write: () => Promise<Note | null>
  ): Promise<void> => {
    const draft = {
      note,
      error: null as string | null,
      retry: () => { void persistNoteDraft(note, write).catch(() => {}); },
    };
    localDrafts.current.set(note.id, draft);
    const prevTimer = localWriteTimersRef.current.get(note.id);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      localWriteTimersRef.current.delete(note.id);
    }
    // If recovering from an error, reflect saving immediately; otherwise delay indicator 180ms
    // so fast local writes avoid triggering two extra full App re-renders per keystroke.
    setLocalWrites((current) =>
      current[note.id] === 'error' ? { ...current, [note.id]: 'saving' } : current
    );
    const savingTimer = window.setTimeout(() => {
      localWriteTimersRef.current.delete(note.id);
      if (localDrafts.current.get(note.id) === draft) {
        setLocalWrites((current) =>
          current[note.id] === 'saving' ? current : { ...current, [note.id]: 'saving' }
        );
      }
    }, 180);
    localWriteTimersRef.current.set(note.id, savingTimer);
    try {
      if (!await write()) throw new Error('La nota non è più disponibile nell’archivio locale.');
      if (localDrafts.current.get(note.id) === draft) {
        window.clearTimeout(savingTimer);
        if (localWriteTimersRef.current.get(note.id) === savingTimer) {
          localWriteTimersRef.current.delete(note.id);
        }
        localDrafts.current.delete(note.id);
        setLocalWrites((current) => {
          if (!(note.id in current)) return current;
          const { [note.id]: _saved, ...rest } = current;
          return rest;
        });
      }
      scheduleDriveSync(450);
    } catch (error) {
      if (localDrafts.current.get(note.id) === draft) {
        window.clearTimeout(savingTimer);
        if (localWriteTimersRef.current.get(note.id) === savingTimer) {
          localWriteTimersRef.current.delete(note.id);
        }
        draft.error = error instanceof Error ? error.message : String(error);
        setLocalWrites((current) =>
          current[note.id] === 'error' ? current : { ...current, [note.id]: 'error' }
        );
      }
      throw error;
    }
  }, [scheduleDriveSync]);

  // Handlers
  const handleCreateNote = useCallback(
    async (
      linkedEvent?: CalendarEvent,
      overrideDateIso?: string,
      initialComment?: Pick<Note, 'id' | 'contentHtml'>
    ) => {
      const targetDateIso = overrideDateIso || linkedEvent?.dateIso || format(new Date(), 'yyyy-MM-dd');
      const now = nextUpdatedAt();
      const existingInSec = allNotesRef.current.filter(
        (n) => !n.deleted && n.sectionId === activeSection.id
      );
      const minOrder = existingInSec.reduce(
        (min, n) => (typeof n.sortOrder === 'number' ? Math.min(min, n.sortOrder) : min),
        1
      );
      const newNote: Note = {
        id: initialComment?.id ?? createId('note'),
        sectionId: activeSection.id,
        environmentId: activeEnvironment.id,
        dateIso: targetDateIso,
        title: linkedEvent ? linkedEvent.title : '',
        contentHtml: initialComment?.contentHtml ?? '',
        linkedEvent: linkedEvent || null,
        sortOrder: isPinnedSection(activeSection) ? undefined : minOrder - 1,
        defaultFontSize: defaultNoteFontSize,
        defaultFontFamily: defaultNoteFontFamily,
        defaultLineHeight: defaultNoteLineHeight,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        deletedAt: null,
      };
      const nextNotes = sortNotesDeterministic([newNote, ...allNotesRef.current]);
      allNotesRef.current = nextNotes;
      setAllNotes(nextNotes);
      if (!initialComment) {
        setSelectedDateIso(targetDateIso);
        setActiveNoteId(newNote.id);
        setMobileEditorOpen(true);
        if (!linkedEvent) setFocusTitleNoteId(newNote.id);
      }
      uncreatedNotes.current.add(newNote.id);
      await persistNoteDraft(newNote, async () => {
        const saved = await backend.upsertNote(newNote);
        uncreatedNotes.current.delete(newNote.id);
        return saved;
      });
    },
    [
      activeSection,
      activeEnvironment.id,
      defaultNoteFontSize,
      defaultNoteFontFamily,
      defaultNoteLineHeight,
      persistNoteDraft,
    ]
  );

  const handleCreateTodoBucket = useCallback(
    (rawName: string): string | null => {
      const clean = rawName.trim().replace(/\s+/g, ' ').slice(0, 48);
      if (!clean) return null;
      const existing = activeEnvironmentRef.current.preferences?.todoBuckets || [];
      const match = existing.find(
        (b) => b.toLocaleLowerCase('it') === clean.toLocaleLowerCase('it')
      );
      if (match) return match;
      updateEnvironmentPreferences({ todoBuckets: [...existing, clean] });
      return clean;
    },
    [updateEnvironmentPreferences]
  );

  const handleCreateTodo = useCallback(
    async ({ status, title, dateIso, todoDueDate, todoPriority, todoBucket }: CreateTodoPayload) => {
      const resolvedBucket = todoBucket ? handleCreateTodoBucket(todoBucket) : null;
      const now = nextUpdatedAt();
      const newNote: Note = {
        id: createId('note'),
        sectionId: 'giornata',
        environmentId: activeEnvironment.id,
        dateIso: dateIso || format(new Date(), 'yyyy-MM-dd'),
        title,
        contentHtml: DEFAULT_TODO_CHECKLIST_HTML,
        linkedEvent: null,
        todoStatus: status,
        todoDueDate: todoDueDate || null,
        todoPriority: todoPriority || 'medium',
        todoBucket: resolvedBucket,
        createdInTodo: true,
        defaultFontSize: defaultNoteFontSize,
        defaultFontFamily: defaultNoteFontFamily,
        defaultLineHeight: defaultNoteLineHeight,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        deletedAt: null,
      };
      const nextNotes = sortNotesDeterministic([newNote, ...allNotesRef.current]);
      allNotesRef.current = nextNotes;
      setAllNotes(nextNotes);
      uncreatedNotes.current.add(newNote.id);
      await persistNoteDraft(newNote, async () => {
        const saved = await backend.upsertNote(newNote);
        uncreatedNotes.current.delete(newNote.id);
        return saved;
      });
    },
    [
      activeEnvironment.id,
      defaultNoteFontSize,
      defaultNoteFontFamily,
      defaultNoteLineHeight,
      handleCreateTodoBucket,
      persistNoteDraft,
    ]
  );

  const todoCount = useMemo(
    () =>
      notes.filter(
        (n) =>
          (n.environmentId || DEFAULT_ENVIRONMENT_ID) === activeEnvironment.id &&
          getEffectiveTodoStatus(n) !== null &&
          getEffectiveTodoStatus(n) !== 'done'
      ).length,
    [notes, activeEnvironment.id]
  );

  const handleSortNotes = useCallback(
    async (mode: Exclude<NoteSortMode, 'manual'>) => {
      // The chosen sort applies ONLY to unpinned notes; pinned notes keep their manual order
      const sorted = notesInActiveSection.filter((n) => !n.pinned).sort((a, b) => {
        if (mode === 'name-asc') {
          return (a.title.trim() || 'Nota senza titolo').localeCompare(
            b.title.trim() || 'Nota senza titolo',
            'it',
            { sensitivity: 'base' }
          );
        }
        if (mode === 'name-desc') {
          return (b.title.trim() || 'Nota senza titolo').localeCompare(
            a.title.trim() || 'Nota senza titolo',
            'it',
            { sensitivity: 'base' }
          );
        }
        if (mode === 'created-asc') {
          return a.createdAt.localeCompare(b.createdAt);
        }
        return b.createdAt.localeCompare(a.createdAt);
      });

      const updatedNotes: Note[] = sorted.map((n, idx) => ({
        ...n,
        sortOrder: idx + 1,
        updatedAt: nextUpdatedAt(n.updatedAt),
      }));

      const updatedById = new Map(updatedNotes.map((n) => [n.id, n]));
      setAllNotes((prev) => prev.map((n) => updatedById.get(n.id) || n));
      setActiveSectionNoteSortMode(activeSection.id, mode);
      await backend.saveNotesOrder(updatedNotes);
      scheduleDriveSync();
    },
    [notesInActiveSection, activeSection.id, setActiveSectionNoteSortMode, scheduleDriveSync]
  );

  const handleReorderNotes = useCallback(
    async (draggedId: string, targetId: string, position: 'before' | 'after') => {
      if (draggedId === targetId) return;
      const dragged = notesInActiveSection.find((n) => n.id === draggedId);
      const target = notesInActiveSection.find((n) => n.id === targetId);
      if (!dragged || !target) return;
      // Pinned notes can only be reordered among pinned notes (and unpinned among unpinned)
      const draggedPinned = Boolean(dragged.pinned);
      if (draggedPinned !== Boolean(target.pinned)) return;

      const remaining = notesInActiveSection.filter(
        (n) => n.id !== draggedId && Boolean(n.pinned) === draggedPinned
      );
      const targetIdx = remaining.findIndex((n) => n.id === targetId);
      if (targetIdx < 0) return;

      const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
      remaining.splice(insertIdx, 0, dragged);

      const updatedNotes: Note[] = remaining.map((n, idx) => ({
        ...n,
        sortOrder: idx + 1,
        updatedAt: nextUpdatedAt(n.updatedAt),
      }));

      const updatedById = new Map(updatedNotes.map((n) => [n.id, n]));
      setAllNotes((prev) => prev.map((n) => updatedById.get(n.id) || n));
      // Reordering pinned notes doesn't affect the sort mode of the unpinned ones
      if (!draggedPinned) setActiveSectionNoteSortMode(activeSection.id, 'manual');
      await backend.saveNotesOrder(updatedNotes);
      scheduleDriveSync();
    },
    [notesInActiveSection, activeSection.id, setActiveSectionNoteSortMode, scheduleDriveSync]
  );

  // Pin / unpin a note at the top of a custom section
  const handleTogglePinNote = useCallback(
    async (noteId: string) => {
      const note = notesInActiveSection.find((n) => n.id === noteId);
      if (!note) return;
      const willPin = !note.pinned;
      const pinnedList = notesInActiveSection.filter((n) => n.pinned && n.id !== noteId);
      let unpinnedList = notesInActiveSection.filter((n) => !n.pinned && n.id !== noteId);

      let updatedNotes: Note[];
      if (willPin) {
        // Newly pinned notes go at the bottom of the pinned group
        updatedNotes = [...pinnedList, { ...note, pinned: true }].map((n, idx) => ({
          ...n,
          sortOrder: idx + 1,
          updatedAt: nextUpdatedAt(n.updatedAt),
        }));
      } else {
        const unpinned = { ...note, pinned: false };
        if (activeNoteSortMode === 'manual') {
          unpinnedList = [unpinned, ...unpinnedList];
        } else {
          unpinnedList = [...unpinnedList, unpinned].sort((a, b) => {
            const ta = a.title.trim() || 'Nota senza titolo';
            const tb = b.title.trim() || 'Nota senza titolo';
            if (activeNoteSortMode === 'name-asc') return ta.localeCompare(tb, 'it', { sensitivity: 'base' });
            if (activeNoteSortMode === 'name-desc') return tb.localeCompare(ta, 'it', { sensitivity: 'base' });
            if (activeNoteSortMode === 'created-asc') return a.createdAt.localeCompare(b.createdAt);
            return b.createdAt.localeCompare(a.createdAt);
          });
        }
        updatedNotes = unpinnedList.map((n, idx) => ({
          ...n,
          sortOrder: idx + 1,
          updatedAt: nextUpdatedAt(n.updatedAt),
        }));
      }

      const updatedById = new Map(updatedNotes.map((n) => [n.id, n]));
      setAllNotes((prev) => prev.map((n) => updatedById.get(n.id) || n));
      await backend.saveNotesOrder(updatedNotes);
      showToast(willPin ? 'Nota fissata in alto' : 'Nota rimossa dalle fissate');
      scheduleDriveSync();
    },
    [notesInActiveSection, activeNoteSortMode, scheduleDriveSync, showToast]
  );

  // Atomic field-level patch: computes all mirrored updates synchronously BEFORE setAllNotes
  // (avoiding React 18/19 batched-updater races) and persists all touched notes in one atomic
  // backend revision so Google Drive sync can never upload half-propagated state.
  const handlePatchNote = useCallback(
    (noteId: string, rawPatch: NotePatch) => {
      const cur = allNotesRef.current.find((n) => n.id === noteId);
      const updatedAt = nextUpdatedAt(cur?.updatedAt);
      let patch = rawPatch;
      if (cur && rawPatch.contentHtml !== undefined && rawPatch.todoStatus === undefined) {
        const autoStatus = resolveAutoTodoStatusOnEdit(cur, rawPatch.contentHtml);
        if (autoStatus) patch = { ...rawPatch, todoStatus: autoStatus };
      }

      const { nextNotes, primaryNote } = computeSyncedNotePatches(
        allNotesRef.current,
        noteId,
        patch,
        updatedAt,
        nextUpdatedAt
      );
      if (!primaryNote) return;

      allNotesRef.current = nextNotes;
      setAllNotes(nextNotes);
      const previousDraft = localDrafts.current.get(noteId);
      const patchToSave = previousDraft ? {
        title: primaryNote.title, contentHtml: primaryNote.contentHtml, ...patch, updatedAt,
      } : { ...patch, updatedAt };
      void persistNoteDraft(primaryNote, async () => {
        if (!uncreatedNotes.current.has(noteId)) return backend.patchNote(noteId, patchToSave, cur);
        const saved = await backend.upsertNote(primaryNote);
        uncreatedNotes.current.delete(noteId);
        return saved;
      }).catch(() => {});
    },
    [persistNoteDraft]
  );

  const handleRequestDeleteTodoBucket = useCallback(
    (bucketName: string) => {
      const targetKey = bucketName.trim().toLocaleLowerCase('it');
      if (!targetKey) return;
      const envId = activeEnvironmentRef.current.id;
      const linkedNotes = allNotesRef.current.filter(
        (n) =>
          !n.deleted &&
          (n.environmentId || DEFAULT_ENVIRONMENT_ID) === envId &&
          (n.todoBucket || '').trim().toLocaleLowerCase('it') === targetKey
      );
      const count = linkedNotes.length;
      const msg =
        count > 0
          ? `${count === 1 ? 'Il box collegato resterà' : `I ${count} box collegati resteranno`} nel To-Do senza alcun bucket assegnato.`
          : 'Il bucket è vuoto e verrà rimosso da questo ambiente.';
      setConfirmDialog({
        title: `Eliminare il bucket «${bucketName}»?`,
        message: msg,
        confirmLabel: 'Elimina bucket',
        danger: true,
        onConfirm: () => {
          const existing = activeEnvironmentRef.current.preferences?.todoBuckets || [];
          const nextBuckets = existing.filter(
            (b) => b.trim().toLocaleLowerCase('it') !== targetKey
          );
          updateEnvironmentPreferences({ todoBuckets: nextBuckets });
          for (const n of linkedNotes) {
            handlePatchNote(n.id, { todoBucket: null });
          }
          showToast(`Bucket «${bucketName}» eliminato`);
        },
      });
    },
    [handlePatchNote, showToast, updateEnvironmentPreferences]
  );

  // Move Note to another section seamlessly
  const handleMoveNoteToSection = useCallback(
    async (noteId: string, targetSectionId: string) => {
      const sourceNote = allNotesRef.current.find((n) => n.id === noteId && !n.deleted);
      const targetSec = allSectionsRef.current.find((s) => s.id === targetSectionId && !s.deleted);
      if (!sourceNote || !targetSec) return;
      if (sourceNote.sectionId === targetSectionId) {
        showToast(`La nota si trova già in «${targetSec.name}»`);
        return;
      }

      const updatedAt = nextUpdatedAt(sourceNote.updatedAt);
      setAllNotes((prev) =>
        prev.map((n) =>
          n.id === noteId
            ? {
                ...n,
                sectionId: targetSectionId,
                pinned: false,
                updatedAt: nextUpdatedAt(n.updatedAt, updatedAt),
              }
            : n
        )
      );
      setIsTrashView(false);
      setActiveSectionId(targetSectionId);
      setSelectedDateIso(sourceNote.dateIso);
      setActiveNoteId(sourceNote.id);

      await backend.patchNote(noteId, { sectionId: targetSectionId, pinned: false, updatedAt });
      showToast(`Nota spostata in «${targetSec.name}»`);
      scheduleDriveSync();
    },
    [scheduleDriveSync, showToast]
  );

  // Move a note directly into another existing note as a DateSectionBlock
  const handleMoveNoteIntoNote = useCallback(
    async (sourceNoteId: string, targetNoteId: string) => {
      const sourceNote = allNotesRef.current.find((n) => n.id === sourceNoteId && !n.deleted);
      const targetNote = allNotesRef.current.find((n) => n.id === targetNoteId && !n.deleted);
      if (!sourceNote || !targetNote || sourceNote.id === targetNote.id) return;

      const targetSec = allSectionsRef.current.find((s) => s.id === targetNote.sectionId);
      try {
        if (localDrafts.current.size) {
          throw new Error('Attendi il salvataggio delle note prima di riprovare.');
        }
        // Build from the durable versions, not optimistic UI timestamps.
        const stored = await backend.listAllNotes();
        const source = stored.find((note) => note.id === sourceNote.id && !note.deleted);
        const target = stored.find((note) => note.id === targetNote.id && !note.deleted);
        if (!source || !target || localDrafts.current.size) {
          throw new Error('La selezione è cambiata. Riprova.');
        }
        const nextTargetHtml = appendDateBlockToHtml(target.contentHtml, {
          dateIso: source.dateIso,
          title: getEffectiveNoteTitle(source),
          innerHtml: source.contentHtml,
          syncGroupId: source.syncGroupId || null,
          startTime: source.linkedEvent?.startTime || null,
          endTime: source.linkedEvent?.endTime || null,
        });
        await backend.transferNoteContentAndPurge(source, target, nextTargetHtml);
        setAllNotes(sortNotesDeterministic(withLocalDrafts(await backend.listAllNotes())));
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Spostamento della nota non riuscito.');
        return;
      }

      const environmentId = getNoteEnvironmentId(targetNote);
      if (environmentId !== activeEnvironment.id) {
        userSwitchedEnvInSessionRef.current = true;
        setActiveEnvironmentId(environmentId);
      }
      setIsTrashView(false);
      setActiveSectionId(targetNote.sectionId);
      setSelectedDateIso(targetNote.dateIso);
      setActiveNoteId(targetNote.id);
      setMobileNavOpen(false);
      setMobileEditorOpen(true);

      const label = targetNote.title.trim() || targetSec?.name || 'Nota';
      showToast(`Nota spostata come box data in «${label}»`);
      scheduleDriveSync();
    },
    [activeEnvironment.id, getNoteEnvironmentId, scheduleDriveSync, showToast, withLocalDrafts]
  );

  // Move a note into a brand-new empty note created on the spot inside a target section as a DateSectionBlock
  const handleMoveNoteIntoNewNoteInSection = useCallback(
    async (sourceNoteId: string, targetSectionId: string) => {
      const sourceNote = allNotesRef.current.find((n) => n.id === sourceNoteId && !n.deleted);
      const targetSec = allSectionsRef.current.find((s) => s.id === targetSectionId && !s.deleted);
      if (!sourceNote || !targetSec) return;

      const now = nextUpdatedAt(sourceNote.updatedAt);
      const blockTitle = getEffectiveNoteTitle(sourceNote);
      const contentHtml = appendDateBlockToHtml('', {
        dateIso: sourceNote.dateIso,
        title: blockTitle,
        innerHtml: sourceNote.contentHtml,
        syncGroupId: sourceNote.syncGroupId || null,
        startTime: sourceNote.linkedEvent?.startTime || null,
        endTime: sourceNote.linkedEvent?.endTime || null,
      });

      const newNote: Note = {
        id: createId('note'),
        sectionId: targetSectionId,
        dateIso: sourceNote.dateIso,
        title: '',
        contentHtml,
        linkedEvent: null,
        syncGroupId: null,
        defaultFontSize: sourceNote.defaultFontSize ?? defaultNoteFontSize,
        defaultFontFamily: sourceNote.defaultFontFamily ?? defaultNoteFontFamily,
        defaultLineHeight: sourceNote.defaultLineHeight ?? defaultNoteLineHeight,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        deletedAt: null,
      };

      setAllNotes((prev) =>
        sortNotesDeterministic([newNote, ...prev.filter((n) => n.id !== sourceNote.id)])
      );
      setIsTrashView(false);
      setActiveSectionId(targetSectionId);
      setSelectedDateIso(newNote.dateIso);
      setActiveNoteId(newNote.id);
      setFocusTitleNoteId(newNote.id);
      setMobileNavOpen(false);
      setMobileEditorOpen(true);

      await backend.upsertNote(newNote);
      await backend.permanentlyDeleteNote(sourceNote.id);
      showToast(`Nuova nota creata in «${targetSec.name}» con il box data spostato`);
      scheduleDriveSync();
    },
    [
      defaultNoteFontSize,
      defaultNoteFontFamily,
      defaultNoteLineHeight,
      scheduleDriveSync,
      showToast,
    ]
  );

  // Copy/Duplicate Note as a live-synced copy (editing any copy keeps all copies aligned)
  const handleCopyNoteToSection = useCallback(
    async (noteId: string, targetSectionId: string) => {
      const sourceNote = allNotesRef.current.find((n) => n.id === noteId && !n.deleted);
      const targetSec = allSectionsRef.current.find((s) => s.id === targetSectionId && !s.deleted);
      if (!sourceNote || !targetSec) return;

      const isSameSection = sourceNote.sectionId === targetSectionId;
      const now = nextUpdatedAt(sourceNote.updatedAt);
      const groupId = sourceNote.syncGroupId || createId('syncgrp');
      const needsGroupAttach = !sourceNote.syncGroupId;

      const effectiveTitle = getEffectiveNoteTitle(sourceNote);
      const copiedNote: Note = {
        id: createId('note'),
        sectionId: targetSectionId,
        dateIso: sourceNote.dateIso,
        title: effectiveTitle,
        contentHtml: sourceNote.contentHtml,
        linkedEvent: sourceNote.linkedEvent ? { ...sourceNote.linkedEvent } : null,
        syncGroupId: groupId,
        defaultFontSize: sourceNote.defaultFontSize ?? defaultNoteFontSize,
        defaultFontFamily: sourceNote.defaultFontFamily ?? defaultNoteFontFamily,
        defaultLineHeight: sourceNote.defaultLineHeight ?? defaultNoteLineHeight,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        deletedAt: null,
      };

      setAllNotes((prev) => {
        const updatedPrev = needsGroupAttach
          ? prev.map((n) =>
              n.id === sourceNote.id
                ? { ...n, syncGroupId: groupId, updatedAt: nextUpdatedAt(n.updatedAt, now) }
                : n
            )
          : prev;
        return sortNotesDeterministic([copiedNote, ...updatedPrev]);
      });

      if (isSameSection) {
        setActiveNoteId(copiedNote.id);
        showToast(`Copia sincronizzata creata in «${targetSec.name}»`);
      } else {
        showToast(`Copia sincronizzata creata in «${targetSec.name}»`, 'Apri', () => {
          setIsTrashView(false);
          setActiveSectionId(targetSectionId);
          setSelectedDateIso(copiedNote.dateIso);
          setActiveNoteId(copiedNote.id);
          setToast(null);
        });
      }

      if (needsGroupAttach) {
        await backend.patchNote(sourceNote.id, { syncGroupId: groupId, updatedAt: now });
      }
      await backend.upsertNote(copiedNote);
      scheduleDriveSync();
    },
    [
      defaultNoteFontSize,
      defaultNoteFontFamily,
      defaultNoteLineHeight,
      scheduleDriveSync,
      showToast,
    ]
  );

  // Copy a Giornata note into an existing note inside a custom section as a live-synced DateSectionBlock
  const handleCopyNoteIntoNote = useCallback(
    async (sourceNoteId: string, targetNoteId: string) => {
      const sourceNote = allNotesRef.current.find((n) => n.id === sourceNoteId && !n.deleted);
      const targetNote = allNotesRef.current.find((n) => n.id === targetNoteId && !n.deleted);
      if (!sourceNote || !targetNote || sourceNote.id === targetNote.id) return;

      const targetSec = allSectionsRef.current.find((s) => s.id === targetNote.sectionId);
      const now = nextUpdatedAt(sourceNote.updatedAt, targetNote.updatedAt);
      const groupId = sourceNote.syncGroupId || createId('syncgrp');
      const needsGroupAttach = !sourceNote.syncGroupId;
      const blockTitle = getEffectiveNoteTitle(sourceNote);

      const nextTargetHtml = appendDateBlockToHtml(targetNote.contentHtml, {
        dateIso: sourceNote.dateIso,
        title: blockTitle,
        innerHtml: sourceNote.contentHtml,
        syncGroupId: groupId,
        startTime: sourceNote.linkedEvent?.startTime || null,
        endTime: sourceNote.linkedEvent?.endTime || null,
      });

      setAllNotes((prev) =>
        prev.map((n) => {
          if (n.id === sourceNote.id && needsGroupAttach) {
            return { ...n, syncGroupId: groupId, updatedAt: nextUpdatedAt(n.updatedAt, now) };
          }
          if (n.id === targetNote.id) {
            return {
              ...n,
              contentHtml: nextTargetHtml,
              updatedAt: nextUpdatedAt(n.updatedAt, now),
            };
          }
          return n;
        })
      );

      if (needsGroupAttach) {
        await backend.patchNote(sourceNote.id, { syncGroupId: groupId, updatedAt: now });
      }
      await backend.patchNote(targetNote.id, { contentHtml: nextTargetHtml, updatedAt: now });
      scheduleDriveSync();

      const label = targetNote.title.trim() || targetSec?.name || 'Nota';
      showToast(`Box data sincronizzato inserito in «${label}»`, 'Apri', () => {
        setIsTrashView(false);
        setActiveSectionId(targetNote.sectionId);
        setSelectedDateIso(targetNote.dateIso);
        setActiveNoteId(targetNote.id);
        setMobileNavOpen(false);
        setMobileEditorOpen(true);
        setToast(null);
      });
    },
    [scheduleDriveSync, showToast]
  );

  // Copy a note into a brand-new empty note created on the spot inside a target section as a synced DateSectionBlock
  const handleCopyNoteIntoNewNoteInSection = useCallback(
    async (sourceNoteId: string, targetSectionId: string) => {
      const sourceNote = allNotesRef.current.find((n) => n.id === sourceNoteId && !n.deleted);
      const targetSec = allSectionsRef.current.find((s) => s.id === targetSectionId && !s.deleted);
      if (!sourceNote || !targetSec) return;

      const now = nextUpdatedAt(sourceNote.updatedAt);
      const groupId = sourceNote.syncGroupId || createId('syncgrp');
      const needsGroupAttach = !sourceNote.syncGroupId;
      const blockTitle = getEffectiveNoteTitle(sourceNote);

      const contentHtml = appendDateBlockToHtml('', {
        dateIso: sourceNote.dateIso,
        title: blockTitle,
        innerHtml: sourceNote.contentHtml,
        syncGroupId: groupId,
        startTime: sourceNote.linkedEvent?.startTime || null,
        endTime: sourceNote.linkedEvent?.endTime || null,
      });

      const newNote: Note = {
        id: createId('note'),
        sectionId: targetSectionId,
        dateIso: sourceNote.dateIso,
        title: '',
        contentHtml,
        linkedEvent: null,
        syncGroupId: null,
        defaultFontSize: defaultNoteFontSize,
        defaultFontFamily: defaultNoteFontFamily,
        defaultLineHeight: defaultNoteLineHeight,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        deletedAt: null,
      };

      const updatedPrev = needsGroupAttach
        ? allNotesRef.current.map((n) =>
            n.id === sourceNote.id
              ? { ...n, syncGroupId: groupId, updatedAt: nextUpdatedAt(n.updatedAt, now) }
              : n
          )
        : allNotesRef.current;
      const nextNotes = sortNotesDeterministic([newNote, ...updatedPrev]);
      allNotesRef.current = nextNotes;
      setAllNotes(nextNotes);
      uncreatedNotes.current.add(newNote.id);

      setIsTrashView(false);
      setActiveSectionId(targetSectionId);
      setSelectedDateIso(newNote.dateIso);
      setActiveNoteId(newNote.id);
      setFocusTitleNoteId(newNote.id);
      setMobileNavOpen(false);
      setMobileEditorOpen(true);

      if (needsGroupAttach) {
        await backend.patchNote(sourceNote.id, { syncGroupId: groupId, updatedAt: now });
      }
      if (uncreatedNotes.current.has(newNote.id)) {
        const latest = allNotesRef.current.find((n) => n.id === newNote.id) ?? newNote;
        await persistNoteDraft(latest, async () => {
          const saved = await backend.upsertNote(latest);
          uncreatedNotes.current.delete(newNote.id);
          return saved;
        });
      }
      showToast(`Nuova nota creata in «${targetSec.name}» con box data sincronizzato`);
      scheduleDriveSync();
    },
    [
      defaultNoteFontSize,
      defaultNoteFontFamily,
      defaultNoteLineHeight,
      persistNoteDraft,
      scheduleDriveSync,
      showToast,
    ]
  );

  const openLinkSyncForNote = useCallback((note: Note) => {
    const sec = allSectionsRef.current.find((s) => s.id === note.sectionId);
    const isPinned = Boolean(sec && isPinnedSection(sec));
    setLinkSyncSource({
      key: `note:${note.id}`,
      kind: 'note',
      noteId: note.id,
      sectionId: note.sectionId,
      sectionName: sec?.name || 'Giornata',
      sectionColor: sec?.color || 'slate',
      isPinnedSection: isPinned,
      dateIso: note.dateIso,
      title: getEffectiveNoteTitle(note),
      contentHtml: note.contentHtml || '',
      syncGroupId: note.syncGroupId || null,
      startTime: note.linkedEvent?.startTime || null,
      endTime: note.linkedEvent?.endTime || null,
    });
  }, []);

  // Link & synchronize 2+ existing notes and/or date blocks using the user's chosen winning version
  const handleConfirmLinkSync = useCallback(
    async (items: SyncLinkItem[], winner: SyncLinkItem) => {
      if (items.length < 2) return;

      const targetGroupId =
        winner.syncGroupId ||
        items.find((i) => i.syncGroupId)?.syncGroupId ||
        createId('syncgrp');

      const absorbedGroupIds = new Set<string>([targetGroupId]);
      for (const it of items) {
        if (it.syncGroupId) absorbedGroupIds.add(it.syncGroupId);
      }

      const selectedStandaloneNoteIds = new Set<string>(
        items.filter((i) => i.kind === 'note').map((i) => i.noteId)
      );

      const selectedBlocksByNoteId = new Map<string, Set<number>>();
      for (const it of items) {
        if (it.kind === 'date-block' && typeof it.blockIndex === 'number') {
          const set = selectedBlocksByNoteId.get(it.noteId) || new Set<number>();
          set.add(it.blockIndex);
          selectedBlocksByNoteId.set(it.noteId, set);
        }
      }

      const now = nextUpdatedAt();
      const winnerTitle = winner.title || '';
      const winnerHtml = winner.contentHtml || '';
      const backendPatches: Array<{
        id: string;
        patch: Partial<Pick<Note, 'title' | 'contentHtml' | 'syncGroupId' | 'linkedEvent'>>;
      }> = [];

      const nextAllNotes = allNotesRef.current.map((n) => {
        if (n.deleted) return n;

        const isStandaloneInvolved =
          selectedStandaloneNoteIds.has(n.id) ||
          Boolean(n.syncGroupId && absorbedGroupIds.has(n.syncGroupId));

        if (isStandaloneInvolved) {
          const nextLinkedEvent =
            n.linkedEvent && (winnerTitle || winner.startTime)
              ? {
                  ...n.linkedEvent,
                  title: winnerTitle || n.linkedEvent.title,
                  startTime: winner.startTime || n.linkedEvent.startTime,
                  endTime: winner.startTime ? (winner.endTime ?? '') : n.linkedEvent.endTime,
                }
              : n.linkedEvent;

          const patch: Partial<
            Pick<Note, 'title' | 'contentHtml' | 'syncGroupId' | 'linkedEvent'>
          > = {
            title: winnerTitle,
            contentHtml: winnerHtml,
            syncGroupId: targetGroupId,
          };
          if (nextLinkedEvent !== n.linkedEvent) {
            patch.linkedEvent = nextLinkedEvent;
          }
          backendPatches.push({ id: n.id, patch });
          return {
            ...n,
            ...patch,
            updatedAt: nextUpdatedAt(n.updatedAt, now),
          };
        }

        // Check embedded date blocks inside this note (both explicitly selected & existing synced siblings)
        const explicitIndices = selectedBlocksByNoteId.get(n.id);
        const allBlocks = extractAllDateBlocksWithIndex(n.contentHtml);
        const matchingIndices = new Set<number>(explicitIndices ? Array.from(explicitIndices) : []);
        for (const blk of allBlocks) {
          if (blk.syncGroupId && absorbedGroupIds.has(blk.syncGroupId)) {
            matchingIndices.add(blk.blockIndex);
          }
        }

        if (matchingIndices.size > 0) {
          let nextHtml = n.contentHtml || '';
          for (const idx of matchingIndices) {
            const updated = updateDateBlockAtIndexInHtml(nextHtml, idx, {
              title: winnerTitle,
              innerHtml: winnerHtml,
              syncGroupId: targetGroupId,
              startTime: winner.startTime !== undefined ? winner.startTime : undefined,
              endTime: winner.endTime !== undefined ? winner.endTime : undefined,
            });
            if (updated !== null) {
              nextHtml = updated;
            }
          }
          if (nextHtml !== n.contentHtml) {
            backendPatches.push({ id: n.id, patch: { contentHtml: nextHtml } });
            return {
              ...n,
              contentHtml: nextHtml,
              updatedAt: nextUpdatedAt(n.updatedAt, now),
            };
          }
        }

        return n;
      });
      allNotesRef.current = nextAllNotes;
      setAllNotes(nextAllNotes);

      for (const entry of backendPatches) {
        await backend.patchNote(entry.id, { ...entry.patch, updatedAt: now });
      }
      scheduleDriveSync();
      showToast(`${items.length} elementi collegati e sincronizzati`);
    },
    [scheduleDriveSync, showToast]
  );

  // Detach a single copy from its synced group so future edits remain independent
  const handleUnlinkSyncedCopy = useCallback(
    async (noteId: string) => {
      const target = allNotesRef.current.find((n) => n.id === noteId && !n.deleted);
      if (!target || !target.syncGroupId) return;
      const groupId = target.syncGroupId;
      const remainingSiblings = allNotesRef.current.filter(
        (n) => !n.deleted && n.id !== noteId && n.syncGroupId === groupId
      );
      const orphanSiblingId = remainingSiblings.length === 1 ? remainingSiblings[0].id : null;
      const now = nextUpdatedAt(target.updatedAt);

      setAllNotes((prev) =>
        prev.map((n) => {
          if (n.id === noteId || (orphanSiblingId && n.id === orphanSiblingId)) {
            return { ...n, syncGroupId: null, updatedAt: nextUpdatedAt(n.updatedAt, now) };
          }
          return n;
        })
      );

      await backend.patchNote(noteId, { syncGroupId: null, updatedAt: now });
      if (orphanSiblingId) {
        await backend.patchNote(orphanSiblingId, { syncGroupId: null, updatedAt: now });
      }
      showToast('Copia scollegata: le modifiche ora restano indipendenti');
      scheduleDriveSync();
    },
    [scheduleDriveSync, showToast]
  );

  const handleJumpToNote = useCallback(
    (targetNote: Note, syncGroupId?: string | null) => {
      const targetEnvId = getNoteEnvironmentId(targetNote);
      if (targetEnvId !== activeEnvironment.id) {
        userSwitchedEnvInSessionRef.current = true;
        setActiveEnvironmentId(targetEnvId);
      }
      setIsTrashView(false);
      setActiveSectionId(targetNote.sectionId);
      setSelectedDateIso(targetNote.dateIso);
      setActiveNoteId(targetNote.id);
      setMobileNavOpen(false);
      setMobileEditorOpen(true);
      setSearchJumpTarget({
        noteId: targetNote.id,
        query: '',
        syncGroupId: syncGroupId || targetNote.syncGroupId || null,
        token: Date.now(),
      });
    },
    [activeEnvironment.id, getNoteEnvironmentId]
  );

  const citationNavContextRef = useRef({
    environmentId: activeEnvironment.id,
    sectionId: activeSectionId,
    isTodoView,
    isFinanzeView,
    isDocumentiView,
    isTrashView,
    selectedDateIso,
    activeNoteId,
    mobileNavOpen,
    mobileEditorOpen,
    activeSectionName: activeSection.name,
  });
  citationNavContextRef.current = {
    environmentId: activeEnvironment.id,
    sectionId: activeSectionId,
    isTodoView,
    isFinanzeView,
    isDocumentiView,
    isTrashView,
    selectedDateIso,
    activeNoteId,
    mobileNavOpen,
    mobileEditorOpen,
    activeSectionName: activeSection.name,
  };

  const handleCitationGoBack = useCallback(() => {
    if (citationBackStack.length === 0) return;
    const target = citationBackStack[citationBackStack.length - 1];
    setCitationBackStack((prev) => prev.slice(0, -1));

    if (target.environmentId !== activeEnvironment.id) {
      userSwitchedEnvInSessionRef.current = true;
      setActiveEnvironmentId(target.environmentId);
    }
    if (target.isDocumentiView) {
      setIsTrashViewRaw(false);
      setIsTodoView(false);
      setIsFinanzeView(false);
      setIsDocumentiView(true);
    } else if (target.isFinanzeView) {
      setIsTrashViewRaw(false);
      setIsTodoView(false);
      setIsDocumentiView(false);
      setIsFinanzeView(true);
    } else if (target.isTodoView) {
      setIsTrashViewRaw(false);
      setIsFinanzeView(false);
      setIsDocumentiView(false);
      setIsTodoView(true);
    } else if (target.isTrashView) {
      setIsTodoView(false);
      setIsFinanzeView(false);
      setIsDocumentiView(false);
      setIsTrashViewRaw(true);
    } else {
      setIsTrashView(false);
    }
    setActiveSectionId(target.sectionId);
    setSelectedDateIso(target.selectedDateIso);
    setActiveNoteId(target.activeNoteId);
    setMobileNavOpen(target.mobileNavOpen);
    setMobileEditorOpen(target.mobileEditorOpen);
    if (!target.isTodoView && !target.isFinanzeView && !target.isDocumentiView && !target.isTrashView && target.activeNoteId) {
      setSearchJumpTarget({
        noteId: target.activeNoteId,
        query: '',
        token: Date.now(),
      });
    }
  }, [activeEnvironment.id, citationBackStack, setIsTrashView]);

  // Global handler for clickable internal note/date-box citations (#mylife-note=<id>)
  // and external links inside contentEditable ProseMirror editors (where native <a> navigation is disabled).
  useEffect(() => {
    const handleCitationClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.shiftKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const rawHref = (anchor.getAttribute('href') || '').trim();
      if (!rawHref) return;

      if (rawHref.startsWith('#mylife-note=')) {
        e.preventDefault();
        e.stopPropagation();
        const rawId = rawHref.slice('#mylife-note='.length);
        if (!rawId) return;
        let noteId = rawId;
        try {
          noteId = decodeURIComponent(rawId);
        } catch {
          // keep rawId
        }
        const found = allNotesRef.current.find((n) => n.id === noteId);
        if (!found || found.deleted) {
          showToast('La nota citata è stata eliminata o si trova nel Cestino');
          return;
        }

        const ctx = citationNavContextRef.current;
        const originDomNoteId =
          anchor.closest('[data-note-id]')?.getAttribute('data-note-id') || null;
        const originNoteId =
          ctx.isTodoView || ctx.isFinanzeView || ctx.isDocumentiView || ctx.isTrashView
            ? ctx.activeNoteId
            : originDomNoteId || ctx.activeNoteId;
        const originNote = originNoteId
          ? allNotesRef.current.find((n) => n.id === originNoteId && !n.deleted) || null
          : null;
        const targetEnvId = getNoteEnvironmentId(found);
        const isSameSpot =
          !ctx.isTodoView &&
          !ctx.isFinanzeView &&
          !ctx.isDocumentiView &&
          !ctx.isTrashView &&
          targetEnvId === ctx.environmentId &&
          found.sectionId === ctx.sectionId &&
          found.id === originNoteId;

        if (!isSameSpot) {
          let originLabel = ctx.activeSectionName || 'Nota';
          if (ctx.isDocumentiView) {
            originLabel = 'Documenti';
          } else if (ctx.isFinanzeView) {
            originLabel = 'Finanze';
          } else if (ctx.isTodoView) {
            originLabel = 'To-Do';
          } else if (ctx.isTrashView) {
            originLabel = 'Cestino';
          } else if (ctx.sectionId === 'giornata') {
            if (originNote?.title?.trim()) {
              originLabel = originNote.title.trim();
            } else if (originNote?.dateIso) {
              try {
                originLabel = `Giornata (${format(parseISO(originNote.dateIso), 'dd/MM/yyyy')})`;
              } catch {
                originLabel = 'Giornata';
              }
            } else {
              originLabel = 'Giornata';
            }
          } else if (originNote?.title?.trim()) {
            originLabel = originNote.title.trim();
          }

          setCitationBackStack((prev) => [
            ...prev.slice(-19),
            {
              environmentId: ctx.environmentId,
              sectionId: ctx.sectionId,
              isTodoView: ctx.isTodoView,
              isFinanzeView: ctx.isFinanzeView,
              isDocumentiView: ctx.isDocumentiView,
              isTrashView: ctx.isTrashView,
              selectedDateIso: originNote?.dateIso || ctx.selectedDateIso,
              activeNoteId: originNoteId,
              mobileNavOpen: ctx.mobileNavOpen,
              mobileEditorOpen: ctx.mobileEditorOpen,
              originLabel,
            },
          ]);
        }

        handleJumpToNote(found);
        return;
      }

      // Preserve opening external links when clicking inside TipTap (contentEditable suppresses default <a> navigation)
      if (anchor.closest('.ProseMirror[contenteditable="true"]')) {
        if (window.getSelection()?.toString()) return;
        const lower = rawHref.toLowerCase();
        if (
          lower.startsWith('https://') ||
          lower.startsWith('http://') ||
          lower.startsWith('mailto:') ||
          lower.startsWith('tel:') ||
          lower.startsWith('msteams:')
        ) {
          e.preventDefault();
          e.stopPropagation();
          window.open(rawHref, '_blank', 'noopener,noreferrer');
        }
      }
    };
    document.addEventListener('click', handleCitationClick, true);
    return () => document.removeEventListener('click', handleCitationClick, true);
  }, [getNoteEnvironmentId, handleJumpToNote, showToast]);

  const handleEnvironmentTransfer = async (
    source: EnvironmentTransferSource,
    mode: 'move' | 'copy',
    target: EnvironmentTransferTarget
  ) => {
    if (source.kind === 'note' && source.saveDraft) await source.saveDraft();
    const [storedSections, storedNotes] = await Promise.all([backend.listAllSections(), backend.listAllNotes()]);
    const expectedSections = new Map<string, string>();
    const expectedNotes = new Map<string, string>();
    const expectSection = (section: Section) => expectedSections.set(section.id, section.updatedAt);
    const expectNote = (note: Note) => {
      if (localDrafts.current.has(note.id)) throw new Error('Attendi il salvataggio delle note prima di trasferirle.');
      expectedNotes.set(note.id, note.updatedAt);
    };
    const destination = backend.getUiSettings().environments.find((env) => env.id === target.environmentId);
    if (!destination || destination.id === activeEnvironment.id) {
      throw new Error('Scegli un altro ambiente di destinazione.');
    }

    const sourceTypography = { ...legacyPreferences, ...activeEnvironment.preferences };
    const keepTypography = (note: Note) => ({
      defaultFontSize: note.defaultFontSize ?? sourceTypography.defaultNoteFontSize,
      defaultFontFamily: note.defaultFontFamily ?? sourceTypography.defaultNoteFontFamily,
      defaultLineHeight: note.defaultLineHeight ?? sourceTypography.defaultNoteLineHeight,
    });
    let updatedSection: Section | null = null;
    let updatedNotes: Note[] = [];
    let openedNote: Note | null = null;
    let sourceCalendarEventId: string | undefined;

    if (source.kind === 'section') {
      const current = storedSections.find((section) => section.id === source.id && !section.deleted);
      if (!current || isPinnedSection(current)) throw new Error('La sezione non è più disponibile.');
      expectSection(current);
      const now = nextUpdatedAt(current.updatedAt);
      const isCopy = mode === 'copy';
      const lastOrder = storedSections.reduce((order, section) =>
        (section.environmentId || DEFAULT_ENVIRONMENT_ID) === destination.id
          ? Math.max(order, section.sortOrder) : order, 0);
      updatedSection = {
        ...current,
        id: isCopy ? createId('sec') : current.id,
        environmentId: destination.id,
        sortOrder: lastOrder + 1,
        createdAt: isCopy ? now : current.createdAt,
        updatedAt: now,
      };
      const groups = new Map<string, string>();
      const copyGroup = (id: string) => {
        const existing = groups.get(id);
        if (existing) return existing;
        const next = createId('syncgrp');
        groups.set(id, next);
        return next;
      };
      const sectionId = updatedSection.id;
      updatedNotes = storedNotes
        .filter((note) => note.sectionId === current.id && (!isCopy || !note.deleted))
        .map((note) => { expectNote(note); return note; })
        .map((note) => ({
          ...note,
          ...keepTypography(note),
          id: isCopy ? createId('note') : note.id,
          sectionId,
          environmentId: destination.id,
          syncGroupId: isCopy && note.syncGroupId ? copyGroup(note.syncGroupId) : note.syncGroupId,
          contentHtml: isCopy ? remapDateBlockLinks(note.contentHtml, copyGroup) : note.contentHtml,
          createdAt: isCopy ? now : note.createdAt,
          updatedAt: nextUpdatedAt(note.updatedAt, now),
        }));
    } else {
      const section = storedSections.find((item) => item.id === target.sectionId && !item.deleted);
      if (!section || (!isPinnedSection(section) &&
        (section.environmentId || DEFAULT_ENVIRONMENT_ID) !== destination.id)) {
        throw new Error('La sezione di destinazione non è più disponibile.');
      }
      expectSection(section);
      const current = storedNotes.find((note) => note.id === source.id && !note.deleted);
      if (source.kind === 'block' && isPinnedSection(section)) {
        throw new Error('Scegli una sezione diversa da Giornata per il box data.');
      }
      if (!current) throw new Error('La nota di origine non è più disponibile.');
      expectNote(current);
      const now = nextUpdatedAt(current.updatedAt);
      if (source.kind === 'note') {
        const isCopy = mode === 'copy';
        const isCalendarDestination = isPinnedSection(section);
        const title = getEffectiveNoteTitle(current);
        const linkedEvent = current.linkedEvent && isCalendarDestination
          ? { ...current.linkedEvent, id: createId('local'), calendarId: undefined, title }
          : current.linkedEvent;
        openedNote = {
          ...current,
          ...keepTypography(current),
          id: isCopy ? createId('note') : current.id,
          sectionId: section.id,
          environmentId: destination.id,
          title,
          linkedEvent,
          pinned: false,
          sortOrder: undefined,
          syncGroupId: isCopy ? null : current.syncGroupId,
          contentHtml: isCopy ? remapDateBlockLinks(current.contentHtml, () => null) : current.contentHtml,
          createdAt: isCopy ? now : current.createdAt,
          updatedAt: now,
        };
        updatedNotes = [openedNote];
        if (!isCopy && current.sectionId === 'giornata' &&
          current.linkedEvent && !current.linkedEvent.id.startsWith('local_')) {
          sourceCalendarEventId = current.linkedEvent.id;
        }
      } else {
        if (normalizeHtmlForEditorCompare(source.sourceHtml) !== normalizeHtmlForEditorCompare(current.contentHtml)) {
          throw new Error('La nota di origine è cambiata. Riapri il menu del box data.');
        }
        const block = extractAllDateBlocksWithIndex(current.contentHtml)[source.blockIndex];
        if (!block) throw new Error('Il box data di origine non è più disponibile.');
        const transferableBlock = mode === 'copy'
          ? { ...block, syncGroupId: null, innerHtml: remapDateBlockLinks(block.innerHtml, () => null) }
          : block;
        const existing = target.noteId
          ? storedNotes.find((note) => note.id === target.noteId && note.sectionId === section.id && !note.deleted)
          : undefined;
        if (target.noteId && !existing) {
          throw new Error('La nota di destinazione non è più disponibile.');
        }

        if (existing) {
          expectNote(existing);
          openedNote = {
            ...existing,
            contentHtml: appendDateBlockToHtml(existing.contentHtml, transferableBlock),
            updatedAt: nextUpdatedAt(existing.updatedAt),
          };
        } else {
          openedNote = {
            id: createId('note'),
            sectionId: section.id,
            environmentId: destination.id,
            dateIso: block.dateIso || current.dateIso,
            title: block.title.trim() || 'Box data',
            contentHtml: appendDateBlockToHtml('', transferableBlock),
            ...keepTypography(current),
            createdAt: now,
            updatedAt: now,
          };
        }
        updatedNotes = [openedNote];
        if (mode === 'move') {
          const remainingHtml = removeDateBlockAtIndex(current.contentHtml, source.blockIndex);
          if (remainingHtml === null) throw new Error('Il box data di origine non è più disponibile.');
          updatedNotes.push({ ...current, contentHtml: remainingHtml, updatedAt: now });
        }
      }
    }

    await backend.saveTransferredContent(updatedSection ? [updatedSection] : [], updatedNotes, {
      sections: [...expectedSections],
      notes: [...expectedNotes],
      environmentIds: [activeEnvironment.id, destination.id],
    });
    const [persistedSections, persistedNotes] = await Promise.all([backend.listAllSections(), backend.listAllNotes()]);
    setAllSections(persistedSections);
    const nextNotes = sortNotesDeterministic(withLocalDrafts(persistedNotes));
    allNotesRef.current = nextNotes;
    setAllNotes(nextNotes);
    if (sourceCalendarEventId) {
      const eventId = sourceCalendarEventId;
      updateEnvHiddenEventIds(activeEnvironment.id, (ids) =>
        ids.includes(eventId) ? ids : [...ids, eventId]
      );
    }
    scheduleDriveSync();

    if (updatedSection) {
      const sectionId = updatedSection.id;
      showToast(`Sezione ${mode === 'move' ? 'spostata' : 'copiata'} in «${destination.name}»`, 'Apri', () => {
        handleSwitchEnvironment(destination.id);
        setActiveSectionId(sectionId);
        setToast(null);
      });
    } else if (openedNote) {
      const note = openedNote;
      showToast(`${mode === 'move' ? 'Spostamento' : 'Copia'} completato in «${destination.name}»`, 'Apri', () => {
        handleJumpToNote(note);
        setToast(null);
      });
    }
  };

  function getBulkDestinations(kind: BulkKind, action: BulkAction, sourceEnvironmentId: string, sourceSectionId: string) {
    return environments.flatMap((env) => {
      if (kind === 'section' && action === 'move' && env.id === sourceEnvironmentId) return [];
      const targets = kind === 'note' ? allSections.filter((section) => (
        !section.deleted &&
        (isPinnedSection(section) || (section.environmentId || DEFAULT_ENVIRONMENT_ID) === env.id) &&
        !(action === 'move' && env.id === sourceEnvironmentId && section.id === sourceSectionId)
      )) : [];
      if (kind === 'note' && targets.length === 0) return [];
      return [{
        environmentId: env.id,
        label: env.name,
        sections: targets.map((section) => ({ value: section.id, label: section.name })),
      }];
    });
  }

  function getBulkControls(kind: BulkKind, availableIds: string[]): BulkSelectionControls {
    const scope = kind === 'section' ? activeEnvironment.id : `${activeEnvironment.id}/${activeSection.id}`;
    const current = bulkSelection?.kind === kind && bulkSelection.scope === scope && !isTrashView
      ? bulkSelection : null;
    const available = current ? new Set(availableIds) : null;
    const selected = current ? new Set([...current.ids].filter((id) => available?.has(id))) : null;
    return {
      selected,
      toggleMode: () => setBulkSelection(current ? null : { kind, scope, ids: new Set<string>() }),
      toggleItem: (id) => {
        if (!available?.has(id)) return;
        setBulkSelection((previous) => {
          if (previous?.kind !== kind || previous.scope !== scope) return previous;
          const ids = new Set(previous.ids);
          if (ids.has(id)) ids.delete(id);
          else ids.add(id);
          return { ...previous, ids };
        });
      },
      onAction: (action) => {
        if (selected?.size) {
          setBulkRequest({ kind, action, ids: [...selected], environmentId: activeEnvironment.id, sectionId: activeSection.id });
        }
      },
      canMove: getBulkDestinations(kind, 'move', activeEnvironment.id, activeSection.id).length > 0,
    };
  }

  async function applyBulkAction(request: NonNullable<typeof bulkRequest>, environmentId: string, sectionId?: string) {
    const { kind, action, ids } = request;
    const [storedSections, storedNotes] = await Promise.all([backend.listAllSections(), backend.listAllNotes()]);
    const selectedIds = new Set(ids);
    const now = nextUpdatedAt();
    const activeGiornataNotes = kind === 'note' && request.sectionId === 'giornata'
      ? storedNotes.filter((note) => !note.deleted && note.sectionId === request.sectionId &&
          (note.environmentId || DEFAULT_ENVIRONMENT_ID) === request.environmentId)
      : [];
    const calendarBlocks: Note[] = [];
    for (const id of ids) {
      const event = selectableCalendarEvents.get(id);
      if (!event || request.environmentId !== activeEnvironment.id ||
          activeGiornataNotes.some((note) => note.dateIso === event.dateIso && note.linkedEvent?.id === event.id)) continue;
      const title = activeEnvEventTitleOverrides[event.id]?.trim() || event.title;
      calendarBlocks.push({
        id: createId('note'),
        sectionId: request.sectionId,
        environmentId: request.environmentId,
        dateIso: event.dateIso,
        title,
        contentHtml: '',
        linkedEvent: { ...event, title },
        createdAt: now,
        updatedAt: now,
      });
    }
    const sourceSections = kind === 'section'
      ? storedSections.filter((section) => selectedIds.has(section.id) && !section.deleted &&
          !isPinnedSection(section) && (section.environmentId || DEFAULT_ENVIRONMENT_ID) === request.environmentId)
      : [];
    const sourceNotes = kind === 'section'
      ? storedNotes.filter((note) => selectedIds.has(note.sectionId) && (action === 'move' || !note.deleted))
      : storedNotes.filter((note) => selectedIds.has(note.id) && !note.deleted && note.sectionId === request.sectionId &&
          (note.sectionId !== 'giornata' || (note.environmentId || DEFAULT_ENVIRONMENT_ID) === request.environmentId));

    if ((kind === 'section' ? sourceSections.length : sourceNotes.length + calendarBlocks.length) !== ids.length) {
      throw new Error('La selezione è cambiata. Chiudi la finestra e seleziona di nuovo gli elementi.');
    }
    if (sourceNotes.some((note) => localDrafts.current.has(note.id))) {
      throw new Error('Attendi il salvataggio delle note o risolvi eventuali errori prima di riprovare.');
    }

    const destination = storedSections.find((section) => section.id === sectionId && !section.deleted);
    if (action !== 'trash' && (!backend.getUiSettings().environments.some((env) => env.id === environmentId) ||
      (kind === 'section' && action === 'move' && environmentId === request.environmentId) ||
      (kind === 'note' && (!destination || (!isPinnedSection(destination) &&
        (destination.environmentId || DEFAULT_ENVIRONMENT_ID) !== environmentId) ||
        (action === 'move' && environmentId === request.environmentId && sectionId === request.sectionId))))) {
      throw new Error('La destinazione non è più disponibile.');
    }

    const isCopy = action === 'copy';
    const trash = <T extends Section | Note>(item: T): T => ({
      ...item, deleted: true, deletedAt: now, updatedAt: nextUpdatedAt(item.updatedAt, now),
    });
    let lastOrder = storedSections.reduce((max, section) =>
      (section.environmentId || DEFAULT_ENVIRONMENT_ID) === environmentId ? Math.max(max, section.sortOrder) : max, 0);
    const updatedSections = sourceSections.map((section) => action === 'trash' ? trash(section) : {
      ...section,
      id: isCopy ? createId('sec') : section.id,
      name: isCopy && environmentId === request.environmentId ? `${section.name} (copia)` : section.name,
      environmentId,
      sortOrder: ++lastOrder,
      createdAt: isCopy ? now : section.createdAt,
      updatedAt: nextUpdatedAt(section.updatedAt, now),
    });
    const targetSectionIds = new Map(sourceSections.map((section, index) => [section.id, updatedSections[index].id]));
    const groupIds = new Map<string, string>();
    const copyLink = (id: string) => {
      if (kind === 'note') return null;
      const group = groupIds.get(id) ?? createId('syncgrp');
      groupIds.set(id, group);
      return group;
    };
    const updatedNotes = [...sourceNotes, ...calendarBlocks].map((note) => {
      if (action === 'trash') return trash(note);
      const linkedEvent = kind === 'note' && destination && isPinnedSection(destination) &&
        note.linkedEvent && (isCopy || environmentId !== request.environmentId)
        ? { ...note.linkedEvent, id: createId('local'), calendarId: undefined }
        : note.linkedEvent;
      return {
        ...note,
        id: isCopy ? createId('note') : note.id,
        sectionId: targetSectionIds.get(note.sectionId) ?? destination?.id ?? note.sectionId,
        environmentId,
        linkedEvent,
        pinned: kind === 'section' ? note.pinned : false,
        sortOrder: kind === 'section' ? note.sortOrder : undefined,
        defaultFontSize: note.defaultFontSize ?? defaultNoteFontSize,
        defaultFontFamily: note.defaultFontFamily ?? defaultNoteFontFamily,
        defaultLineHeight: note.defaultLineHeight ?? defaultNoteLineHeight,
        syncGroupId: isCopy && note.syncGroupId ? copyLink(note.syncGroupId) : note.syncGroupId,
        contentHtml: isCopy ? remapDateBlockLinks(note.contentHtml, copyLink) : note.contentHtml,
        calendarCancelledAt: isCopy ? null : note.calendarCancelledAt,
        createdAt: isCopy ? now : note.createdAt,
        updatedAt: nextUpdatedAt(note.updatedAt, now),
      };
    });

    await backend.saveTransferredContent(updatedSections, updatedNotes, {
      sections: [...sourceSections, ...(destination && action !== 'trash' ? [destination] : [])]
        .map((section) => [section.id, section.updatedAt]),
      notes: sourceNotes.map((note) => [note.id, note.updatedAt]),
    });

    if (kind === 'note' && request.sectionId === 'giornata' && !isCopy) {
      const remainingEvents = new Set(activeGiornataNotes.filter((note) => !selectedIds.has(note.id))
        .map((note) => note.linkedEvent?.id));
      const eventsToHide = [...sourceNotes, ...calendarBlocks].flatMap((note) =>
        note.linkedEvent && !note.linkedEvent.id.startsWith('local_') && !remainingEvents.has(note.linkedEvent.id)
          ? [note.linkedEvent.id] : []);
      if (eventsToHide.length) {
        updateEnvHiddenEventIds(request.environmentId, (current) => [...new Set([...current, ...eventsToHide])]);
      }
    }
    const [nextSections, nextNotes] = await Promise.all([backend.listAllSections(), backend.listAllNotes()]);
    setAllSections(nextSections);
    setAllNotes(sortNotesDeterministic(withLocalDrafts(nextNotes)));
    if (!isCopy) {
      if (kind === 'section') setActiveSectionId((id) => selectedIds.has(id) ? 'giornata' : id);
      setActiveNoteId((id) => id && sourceNotes.some((note) => note.id === id) ? null : id);
    }
    setBulkSelection(null);
    scheduleDriveSync();
    showToast(action === 'trash' ? 'Selezione spostata nel Cestino' : isCopy ? 'Copia completata' : 'Spostamento completato');
  }

  // Keep embedded DateSectionBlocks in sync with live sections & notes list
  useEffect(() => {
    publishDateBlockContext({
      sections,
      notes,
      activeSectionId: activeSection.id,
      activeNoteId: resolvedActiveNoteId,
      canTransferBetweenEnvironments: environments.length > 1,
      onShowNoteHistory: historyAvailable ? openNoteHistory : undefined,
    });
  }, [sections, notes, activeSection.id, resolvedActiveNoteId, environments.length, historyAvailable, openNoteHistory]);

  // Opening a note always starts from its top
  useEffect(() => {
    if (!resolvedActiveNoteId) return;
    const toTop = () => {
      document
        .querySelectorAll<HTMLElement>('.editor-body-scroll')
        .forEach((el) => { el.scrollTop = 0; });
      window.scrollTo({ top: 0 });
    };
    toTop();
    const raf = requestAnimationFrame(toTop);
    const t = window.setTimeout(toTop, 120);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(t); };
  }, [resolvedActiveNoteId]);

  // Handle inline DateSectionBlock actions: confirm -> move to Trash, move/copy to section or note, jump, unlink
  useEffect(() => {
    const onDeleteDateBlock = (ev: Event) => {
      const detail = (ev as CustomEvent<DeleteDateBlockEventDetail>).detail;
      if (!detail) return;
      const expectedParent = allNotesRef.current.find((n) => n.id === detail.parentNoteId && !n.deleted);
      const displayLabel = detail.title.trim()
        ? `${detail.title.trim()} (${detail.dateHeading})`
        : detail.dateHeading;

      setConfirmDialog({
        title: 'Spostare il blocco data nel Cestino?',
        message: `Il blocco «${displayLabel}» verrà spostato nel Cestino. Potrai recuperarlo entro 30 giorni prima della cancellazione automatica.`,
        confirmLabel: 'Sposta nel Cestino',
        onConfirm: async () => {
          try {
            if (!expectedParent || !detail.parentNoteId || detail.dateBlockIndex < 0 ||
                !detail.isCurrent() || localDrafts.current.has(detail.parentNoteId)) {
              throw new Error('Attendi il salvataggio della nota e riprova.');
            }
            const storedNotes = await backend.listAllNotes();
            const parent = storedNotes.find((n) => n.id === detail.parentNoteId && !n.deleted);
            if (!parent ||
                normalizeHtmlForEditorCompare(parent.contentHtml) !== normalizeHtmlForEditorCompare(expectedParent.contentHtml) ||
                !detail.isCurrent() || localDrafts.current.has(parent.id)) {
              throw new Error('La nota è cambiata. Riapri il blocco e riprova.');
            }
            const remainingHtml = removeDateBlockAtIndex(detail.expectedHtml, detail.dateBlockIndex);
            if (remainingHtml === null) throw new Error('Il blocco data non è più disponibile.');
            const now = nextUpdatedAt(parent.updatedAt);
            const encodedContent = encodeTrashedDateBlockContent({
              parentNoteId: parent.id,
              blockIndex: detail.blockIndex,
              dateIso: detail.dateIso,
              title: detail.title,
              syncGroupId: detail.syncGroupId,
              startTime: detail.startTime || null,
              endTime: detail.endTime || null,
            }, detail.contentHtml || '');
            const trashedNote: Note = {
              id: createId('note'),
              sectionId: parent.sectionId,
              environmentId: parent.environmentId,
              dateIso: detail.dateIso,
              title: detail.title.trim() || `Blocco data · ${detail.dateHeading}`,
              contentHtml: encodedContent,
              linkedEvent: null,
              createdAt: now,
              updatedAt: now,
              deleted: true,
              deletedAt: now,
            };
            const { touchedNotes, primaryNote } = computeSyncedNotePatches(
              storedNotes, parent.id, { contentHtml: remainingHtml }, now, nextUpdatedAt
            );
            if (!primaryNote || touchedNotes.some((note) => localDrafts.current.has(note.id))) {
              throw new Error('Attendi il salvataggio delle note collegate e riprova.');
            }
            const touchedIds = new Set(touchedNotes.map((note) => note.id));
            await backend.saveTransferredContent([], [...touchedNotes, trashedNote], {
              sections: [],
              notes: storedNotes.filter((note) => touchedIds.has(note.id)).map((note) => [note.id, note.updatedAt]),
            });
            setAllNotes(sortNotesDeterministic(withLocalDrafts(await backend.listAllNotes())));
          } catch (error) {
            throw error instanceof Error ? error : new Error('Impossibile spostare il blocco nel Cestino.');
          }
          scheduleDriveSync();
        },
      });
    };

    const resolveBlockTitle = (detail: DateBlockActionEventDetail): string => {
      if (detail.title && detail.title.trim()) return detail.title.trim();
      if (detail.syncGroupId) {
        const sibling = allNotesRef.current.find(
          (n) => !n.deleted && n.syncGroupId === detail.syncGroupId
        );
        if (sibling) {
          const sibTitle = getEffectiveNoteTitle(sibling);
          if (sibTitle) return sibTitle;
        }
      }
      return '';
    };

    const resolveBlockLinkedEvent = (detail: DateBlockActionEventDetail): CalendarEvent | null => {
      if (!detail.startTime) return null;
      const siblingWithEvent = detail.syncGroupId
        ? allNotesRef.current.find(
            (n) => !n.deleted && n.syncGroupId === detail.syncGroupId && n.linkedEvent
          )
        : undefined;
      if (siblingWithEvent?.linkedEvent) {
        return {
          ...siblingWithEvent.linkedEvent,
          title: detail.title.trim() || siblingWithEvent.linkedEvent.title,
          dateIso: detail.dateIso,
          startTime: detail.startTime,
          endTime: detail.endTime || '',
        };
      }
      return {
        id: createId('ev'),
        provider: 'google',
        title: detail.title.trim() || 'Appuntamento',
        dateIso: detail.dateIso,
        startTime: detail.startTime,
        endTime: detail.endTime || '',
        attendees: [],
      };
    };

    const onDateBlockAction = async (ev: Event) => {
      const detail = (ev as CustomEvent<DateBlockActionEventDetail>).detail;
      if (!detail) return;

      if (detail.action === 'move-to-section' && detail.targetSectionId) {
        const targetSec = allSectionsRef.current.find(
          (s) => s.id === detail.targetSectionId && !s.deleted
        );
        if (!targetSec || isPinnedSection(targetSec)) return;
        const now = nextUpdatedAt();
        const movedNote: Note = {
          id: createId('note'),
          sectionId: targetSec.id,
          dateIso: detail.dateIso,
          title: resolveBlockTitle(detail),
          contentHtml: detail.contentHtml || '',
          linkedEvent: resolveBlockLinkedEvent(detail),
          syncGroupId: detail.syncGroupId || null,
          createdAt: now,
          updatedAt: now,
          deleted: false,
          deletedAt: null,
        };
        detail.onRemoveBlock();
        setAllNotes((prev) => sortNotesDeterministic([movedNote, ...prev]));
        await backend.upsertNote(movedNote);
        scheduleDriveSync();
        showToast(`Blocco spostato in «${targetSec.name}»`, 'Apri', () => {
          handleJumpToNote(movedNote);
          setToast(null);
        });
        return;
      }

      if (detail.action === 'move-into-note' && detail.targetNoteId) {
        const targetNote = allNotesRef.current.find(
          (n) => n.id === detail.targetNoteId && !n.deleted
        );
        if (!targetNote || targetNote.sectionId === 'giornata' ||
            allSectionsRef.current.some((section) => section.id === targetNote.sectionId && isPinnedSection(section))) return;
        const now = nextUpdatedAt(targetNote.updatedAt);
        const nextHtml = appendDateBlockToHtml(targetNote.contentHtml, {
          dateIso: detail.dateIso,
          title: resolveBlockTitle(detail),
          innerHtml: detail.contentHtml || '',
          syncGroupId: detail.syncGroupId || null,
          startTime: detail.startTime || null,
          endTime: detail.endTime || null,
        });
        detail.onRemoveBlock();
        setAllNotes((prev) =>
          prev.map((n) =>
            n.id === targetNote.id
              ? { ...n, contentHtml: nextHtml, updatedAt: nextUpdatedAt(n.updatedAt, now) }
              : n
          )
        );
        await backend.patchNote(targetNote.id, { contentHtml: nextHtml, updatedAt: now });
        scheduleDriveSync();
        showToast(
          `Blocco spostato in «${targetNote.title.trim() || 'Nota senza titolo'}»`,
          'Apri',
          () => {
            handleJumpToNote(targetNote);
            setToast(null);
          }
        );
        return;
      }

      if (detail.action === 'move-into-new-note' && detail.targetSectionId) {
        const targetSec = allSectionsRef.current.find(
          (s) => s.id === detail.targetSectionId && !s.deleted
        );
        if (!targetSec || isPinnedSection(targetSec)) return;
        const now = nextUpdatedAt();
        const contentHtml = appendDateBlockToHtml('', {
          dateIso: detail.dateIso,
          title: resolveBlockTitle(detail),
          innerHtml: detail.contentHtml || '',
          syncGroupId: detail.syncGroupId || null,
          startTime: detail.startTime || null,
          endTime: detail.endTime || null,
        });
        const newNote: Note = {
          id: createId('note'),
          sectionId: targetSec.id,
          dateIso: detail.dateIso,
          title: '',
          contentHtml,
          linkedEvent: null,
          syncGroupId: null,
          defaultFontSize: defaultNoteFontSize,
          defaultFontFamily: defaultNoteFontFamily,
          defaultLineHeight: defaultNoteLineHeight,
          createdAt: now,
          updatedAt: now,
          deleted: false,
          deletedAt: null,
        };
        detail.onRemoveBlock();
        setAllNotes((prev) => sortNotesDeterministic([newNote, ...prev]));
        setIsTrashView(false);
        setActiveSectionId(targetSec.id);
        setSelectedDateIso(newNote.dateIso);
        setActiveNoteId(newNote.id);
        setFocusTitleNoteId(newNote.id);
        setMobileNavOpen(false);
        setMobileEditorOpen(true);
        await backend.upsertNote(newNote);
        scheduleDriveSync();
        showToast(`Nuova nota creata in «${targetSec.name}» con il box data spostato`);
        return;
      }

      if (detail.action === 'copy-to-section' && detail.targetSectionId) {
        const targetSec = allSectionsRef.current.find(
          (s) => s.id === detail.targetSectionId && !s.deleted
        );
        if (!targetSec || isPinnedSection(targetSec)) return;
        const now = nextUpdatedAt();
        const groupId = detail.syncGroupId || createId('syncgrp');
        if (!detail.syncGroupId) {
          detail.onAttachSyncGroup(groupId);
        }
        const copiedNote: Note = {
          id: createId('note'),
          sectionId: targetSec.id,
          dateIso: detail.dateIso,
          title: resolveBlockTitle(detail),
          contentHtml: detail.contentHtml || '',
          linkedEvent: resolveBlockLinkedEvent(detail),
          syncGroupId: groupId,
          defaultFontSize: defaultNoteFontSize,
          defaultFontFamily: defaultNoteFontFamily,
          defaultLineHeight: defaultNoteLineHeight,
          createdAt: now,
          updatedAt: now,
          deleted: false,
          deletedAt: null,
        };
        setAllNotes((prev) => sortNotesDeterministic([copiedNote, ...prev]));
        await backend.upsertNote(copiedNote);
        scheduleDriveSync();
        showToast(`Copia sincronizzata creata in «${targetSec.name}»`, 'Apri', () => {
          handleJumpToNote(copiedNote);
          setToast(null);
        });
        return;
      }

      if (detail.action === 'copy-into-note' && detail.targetNoteId) {
        const targetNote = allNotesRef.current.find(
          (n) => n.id === detail.targetNoteId && !n.deleted
        );
        if (!targetNote || targetNote.sectionId === 'giornata' ||
            allSectionsRef.current.some((section) => section.id === targetNote.sectionId && isPinnedSection(section))) return;
        const now = nextUpdatedAt(targetNote.updatedAt);
        const groupId = detail.syncGroupId || createId('syncgrp');
        if (!detail.syncGroupId) {
          detail.onAttachSyncGroup(groupId);
        }
        const nextHtml = appendDateBlockToHtml(targetNote.contentHtml, {
          dateIso: detail.dateIso,
          title: resolveBlockTitle(detail),
          innerHtml: detail.contentHtml || '',
          syncGroupId: groupId,
          startTime: detail.startTime || null,
          endTime: detail.endTime || null,
        });
        setAllNotes((prev) =>
          prev.map((n) =>
            n.id === targetNote.id
              ? { ...n, contentHtml: nextHtml, updatedAt: nextUpdatedAt(n.updatedAt, now) }
              : n
          )
        );
        await backend.patchNote(targetNote.id, { contentHtml: nextHtml, updatedAt: now });
        scheduleDriveSync();
        showToast(
          `Box data sincronizzato inserito in «${targetNote.title.trim() || 'Nota senza titolo'}»`,
          'Apri',
          () => {
            handleJumpToNote(targetNote);
            setToast(null);
          }
        );
        return;
      }

      if (detail.action === 'copy-into-new-note' && detail.targetSectionId) {
        const targetSec = allSectionsRef.current.find(
          (s) => s.id === detail.targetSectionId && !s.deleted
        );
        if (!targetSec || isPinnedSection(targetSec)) return;
        const now = nextUpdatedAt();
        const groupId = detail.syncGroupId || createId('syncgrp');
        if (!detail.syncGroupId) {
          detail.onAttachSyncGroup(groupId);
        }
        const contentHtml = appendDateBlockToHtml('', {
          dateIso: detail.dateIso,
          title: resolveBlockTitle(detail),
          innerHtml: detail.contentHtml || '',
          syncGroupId: groupId,
          startTime: detail.startTime || null,
          endTime: detail.endTime || null,
        });
        const newNote: Note = {
          id: createId('note'),
          sectionId: targetSec.id,
          dateIso: detail.dateIso,
          title: '',
          contentHtml,
          linkedEvent: null,
          syncGroupId: null,
          defaultFontSize: defaultNoteFontSize,
          defaultFontFamily: defaultNoteFontFamily,
          defaultLineHeight: defaultNoteLineHeight,
          createdAt: now,
          updatedAt: now,
          deleted: false,
          deletedAt: null,
        };
        const nextNotes = sortNotesDeterministic([newNote, ...allNotesRef.current]);
        allNotesRef.current = nextNotes;
        setAllNotes(nextNotes);
        uncreatedNotes.current.add(newNote.id);
        setIsTrashView(false);
        setActiveSectionId(targetSec.id);
        setSelectedDateIso(newNote.dateIso);
        setActiveNoteId(newNote.id);
        setFocusTitleNoteId(newNote.id);
        setMobileNavOpen(false);
        setMobileEditorOpen(true);
        if (uncreatedNotes.current.has(newNote.id)) {
          const latest = allNotesRef.current.find((n) => n.id === newNote.id) ?? newNote;
          await persistNoteDraft(latest, async () => {
            const saved = await backend.upsertNote(latest);
            uncreatedNotes.current.delete(newNote.id);
            return saved;
          });
        }
        scheduleDriveSync();
        showToast(`Nuova nota creata in «${targetSec.name}» con box data sincronizzato`);
      }
    };

    const onOpenLinkSync = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenDateBlockLinkSyncEventDetail>).detail;
      if (!detail) return;
      const parentId = detail.parentNoteId || resolvedActiveNoteId;
      if (!parentId) return;
      const parentNote = allNotesRef.current.find((n) => n.id === parentId && !n.deleted);
      if (!parentNote) return;
      const sec = allSectionsRef.current.find((s) => s.id === parentNote.sectionId);
      const isPinned = Boolean(sec && isPinnedSection(sec));
      setLinkSyncSource({
        key: `block:${parentNote.id}:${detail.blockIndex}`,
        kind: 'date-block',
        noteId: parentNote.id,
        blockIndex: detail.blockIndex,
        sectionId: parentNote.sectionId,
        sectionName: sec?.name || 'Sezione',
        sectionColor: sec?.color || 'slate',
        isPinnedSection: isPinned,
        parentNoteTitle: parentNote.title.trim() || 'Nota senza titolo',
        dateIso: detail.dateIso || parentNote.dateIso,
        title: detail.title || '',
        contentHtml: detail.contentHtml || '',
        syncGroupId: detail.syncGroupId || null,
        startTime: detail.startTime || null,
        endTime: detail.endTime || null,
      });
    };

    const onJumpSyncGroup = (ev: Event) => {
      const groupId = (ev as CustomEvent<{ syncGroupId?: string }>).detail?.syncGroupId;
      if (!groupId) return;
      const candidates = allNotesRef.current.filter(
        (n) => !n.deleted && n.syncGroupId === groupId
      );
      if (candidates.length === 0) return;
      const giornataNote = candidates.find((n) => n.sectionId === 'giornata') || candidates[0];
      handleJumpToNote(giornataNote, groupId);
    };

    const onJumpSyncNote = (ev: Event) => {
      const detail = (ev as CustomEvent<{ noteId?: string; syncGroupId?: string | null }>).detail;
      const targetId = detail?.noteId;
      if (!targetId) return;
      const targetNote = allNotesRef.current.find((n) => !n.deleted && n.id === targetId);
      if (targetNote) {
        handleJumpToNote(targetNote, detail?.syncGroupId || null);
      }
    };

    const onDateBlockUnlinked = () => {
      showToast('Box data scollegato: le modifiche ora restano indipendenti');
    };

    const onTransferDateBlock = (event: Event) => {
      const detail = (event as CustomEvent<Extract<EnvironmentTransferSource, { kind: 'block' }>>).detail;
      if (!detail) return;
      const note = allNotesRef.current.find((item) => item.id === detail.id && !item.deleted);
      if (note) setTransferSource({ ...detail, sourceHtml: note.contentHtml });
    };
    window.addEventListener('giorno:transfer-date-block', onTransferDateBlock);
    window.addEventListener('giorno:delete-date-block', onDeleteDateBlock);
    window.addEventListener('giorno:date-block-action', onDateBlockAction);
    window.addEventListener('giorno:open-link-sync', onOpenLinkSync);
    window.addEventListener('giorno:jump-sync-group', onJumpSyncGroup);
    window.addEventListener('giorno:jump-sync-note', onJumpSyncNote);
    window.addEventListener('giorno:date-block-unlinked', onDateBlockUnlinked);
    return () => {
      window.removeEventListener('giorno:transfer-date-block', onTransferDateBlock);
      window.removeEventListener('giorno:delete-date-block', onDeleteDateBlock);
      window.removeEventListener('giorno:date-block-action', onDateBlockAction);
      window.removeEventListener('giorno:open-link-sync', onOpenLinkSync);
      window.removeEventListener('giorno:jump-sync-group', onJumpSyncGroup);
      window.removeEventListener('giorno:jump-sync-note', onJumpSyncNote);
      window.removeEventListener('giorno:date-block-unlinked', onDateBlockUnlinked);
    };
  }, [
    activeSection.id,
    resolvedActiveNoteId,
    defaultNoteFontSize,
    defaultNoteFontFamily,
    defaultNoteLineHeight,
    handleJumpToNote,
    persistNoteDraft,
    scheduleDriveSync,
    showToast,
  ]);

  const handleRequestDeleteNote = useCallback(
    (note: Note, discardDraft?: () => void) => {
      const trashNoteOnly = async () => {
        if (discardDraft && !allNotesRef.current.some((n) => n.id === note.id)) {
          discardDraft?.();
          return;
        }
        localDrafts.current.delete(note.id);
        uncreatedNotes.current.delete(note.id);
        setLocalWrites(({ [note.id]: _removed, ...cur }) => cur);
        const now = nextUpdatedAt(note.updatedAt);
        setAllNotes((prev) =>
          prev.map((n) =>
            n.id === note.id
              ? { ...n, deleted: true, deletedAt: now, updatedAt: nextUpdatedAt(n.updatedAt, now) }
              : n
          )
        );
        if (resolvedActiveNoteId === note.id) setActiveNoteId(null);
        await backend.deleteNote(note.id);
        scheduleDriveSync();
      };

      if (note.linkedEvent && note.sectionId === 'giornata') {
        const eventId = note.linkedEvent.id;
        const isNewCalendarBlock = !allNotesRef.current.some((n) => n.id === note.id);
        const environmentId = note.environmentId || activeEnvironment.id;
        const label = note.title.trim() || note.linkedEvent.title || 'Appuntamento';
        const trashCalendarBlock = async () => {
          if (isNewCalendarBlock && !allNotesRef.current.some((n) => n.id === note.id)) {
            discardDraft?.();
            const now = nextUpdatedAt(note.updatedAt);
            const trashedNote = { ...note, environmentId, deleted: true, deletedAt: now, updatedAt: now };
            await backend.upsertNote(trashedNote);
            setAllNotes((prev) => sortNotesDeterministic([...prev, trashedNote]));
          } else {
            await trashNoteOnly();
          }
          updateEnvHiddenEventIds(environmentId, (cur) =>
            cur.includes(eventId) ? cur : [...cur, eventId]
          );
          scheduleDriveSync();
        };

        if (isNoteContentEmpty(note.contentHtml)) {
          setConfirmDialog({
            title: 'Spostare il blocco data nel Cestino?',
            message: `Il blocco «${label}» verrà rimosso dalla Giornata.`,
            confirmLabel: 'Continua',
            onConfirm: () => setConfirmDialog({
              title: 'Confermi lo spostamento nel Cestino?',
              message: `Potrai recuperare «${label}» dal Cestino entro 30 giorni.`,
              confirmLabel: 'Sposta nel Cestino',
              onConfirm: trashCalendarBlock,
            }),
          });
        } else {
          setConfirmDialog({
            title: 'Eliminare la nota del calendario?',
            message: `Per «${label}» puoi cancellare solo il contenuto scritto (mantenendo il blocco dell'appuntamento nella giornata) oppure spostare nel Cestino l'intera nota rimuovendo anche il blocco del calendario.`,
            secondaryLabel: 'Cancella solo il contenuto',
            confirmLabel: 'Rimuovi intera nota',
            onSecondary: trashNoteOnly,
            onConfirm: trashCalendarBlock,
          });
        }
        return;
      }

      setConfirmDialog({
        title: 'Spostare la nota nel Cestino?',
        message: `La nota «${note.title.trim() || 'Nota senza titolo'}» verrà spostata nel Cestino solo in questa sezione (eventuali copie sincronizzate altrove resteranno intatte). Potrai recuperarla entro 30 giorni.`,
        confirmLabel: 'Sposta nel Cestino',
        onConfirm: trashNoteOnly,
      });
    },
    [resolvedActiveNoteId, scheduleDriveSync, updateEnvHiddenEventIds, activeEnvironment.id]
  );

  // Silently discard an untouched/empty free note (e.g. clicking "+ Aggiungi nota" then clicking away)
  const handleDiscardEmptyNote = useCallback(
    async (noteId: string) => {
      const target = allNotesRef.current.find((n) => n.id === noteId && !n.deleted);
      if (!target || target.syncGroupId || target.linkedEvent ||
        target.title.trim() || !isNoteContentEmpty(target.contentHtml)) return;
      localDrafts.current.delete(noteId);
      uncreatedNotes.current.delete(noteId);
      setLocalWrites(({ [noteId]: _removed, ...cur }) => cur);
      allNotesRef.current = allNotesRef.current.filter((note) => note.id !== noteId);
      setAllNotes((prev) => prev.filter((n) => n.id !== noteId));
      setActiveNoteId((cur) => (cur === noteId ? null : cur));
      await backend.permanentlyDeleteNote(noteId);
      scheduleDriveSync();
    },
    [scheduleDriveSync]
  );

  const handleCreateSection = useCallback(
    async (name: string, color: SectionColorKey) => {
      const now = nextUpdatedAt();
      const maxOrder = sections.reduce((max, s) => Math.max(max, s.sortOrder), 0);
      const sec: Section = {
        id: createId('sec'),
        name,
        color,
        isDefault: false,
        sortOrder: maxOrder + 1,
        environmentId: activeEnvironment.id,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        deletedAt: null,
      };
      setAllSections((prev) => [...prev, sec]);
      setActiveSectionId(sec.id);
      setIsTrashView(false);
      await backend.upsertSection(sec);
      scheduleDriveSync();
    },
    [sections, scheduleDriveSync]
  );

  const handleChangeSectionColor = useCallback(
    async (sectionId: string, color: SectionColorKey) => {
      const target = allSectionsRef.current.find((s) => s.id === sectionId && !s.deleted);
      if (!target) return;
      if (isPinnedSection(target)) {
        const currentColor = activeEnvironmentRef.current.preferences?.giornataColor ?? target.color;
        if (currentColor === color) return;
        updateEnvironmentPreferences({ giornataColor: color });
        return;
      }
      if (target.color === color) return;
      const updated: Section = {
        ...target,
        color,
        updatedAt: nextUpdatedAt(target.updatedAt),
      };
      setAllSections((prev) => prev.map((s) => (s.id === sectionId ? updated : s)));
      await backend.upsertSection(updated);
      scheduleDriveSync();
    },
    [scheduleDriveSync, updateEnvironmentPreferences]
  );

  const handleChangeTodoColor = useCallback(
    (color: SectionColorKey) => {
      const currentColor = activeEnvironmentRef.current.preferences?.todoColor ?? 'teal';
      if (currentColor === color) return;
      updateEnvironmentPreferences({ todoColor: color });
    },
    [updateEnvironmentPreferences]
  );

  const handleChangeFinanzeColor = useCallback(
    (color: SectionColorKey) => {
      const currentColor = activeEnvironmentRef.current.preferences?.finanzeColor ?? 'emerald';
      if (currentColor === color) return;
      updateEnvironmentPreferences({ finanzeColor: color });
    },
    [updateEnvironmentPreferences]
  );

  const handleChangeFinanzeData = useCallback(
    (next: FinanzeWorkbookData) => {
      const stamped: FinanzeWorkbookData = {
        ...next,
        updatedAt: new Date().toISOString(),
      };
      setFinanzeData(stamped);
      backend.patchUiSettings({ finanzeData: stamped });
      scheduleDriveSync();
    },
    [scheduleDriveSync]
  );

  const handleChangeDocumentiColor = useCallback(
    (color: SectionColorKey) => {
      const currentColor = activeEnvironmentRef.current.preferences?.documentiColor ?? 'indigo';
      if (currentColor === color) return;
      updateEnvironmentPreferences({ documentiColor: color });
    },
    [updateEnvironmentPreferences]
  );

  const handleChangeDocumentiData = useCallback(
    (next: DocumentiSyncedData) => {
      const stamped: DocumentiSyncedData = {
        ...next,
        updatedAt: new Date().toISOString(),
      };
      setDocumentiData(stamped);
      backend.patchUiSettings({ documentiData: stamped });
      scheduleDriveSync();
    },
    [scheduleDriveSync]
  );

  const handleImportDocument = useCallback(async (meta: DocumentiSavedDocumentMeta) => {
    try {
      const saved = await backend.saveImportedDocumentMeta(meta);
      setDocumentiData(saved);
      return saved;
    } finally {
      // The durable PDF queue can recover an interrupted metadata write.
      scheduleDriveSync();
    }
  }, [scheduleDriveSync]);

  const handleDeleteDocument = useCallback(async (docId: string) => {
    try {
      const data = await backend.queueSavedDocumentDeletion(docId);
      setDocumentiData(data);
      return data;
    } finally {
      scheduleDriveSync();
    }
  }, [scheduleDriveSync]);

  const handleRenameSection = useCallback(
    async (sectionId: string, nextName: string) => {
      const trimmed = nextName.trim();
      if (!trimmed) return;
      const target = allSectionsRef.current.find((s) => s.id === sectionId && !s.deleted);
      if (!target || isPinnedSection(target) || target.name === trimmed) return;
      const updated: Section = {
        ...target,
        name: trimmed,
        updatedAt: nextUpdatedAt(target.updatedAt),
      };
      setAllSections((prev) => prev.map((s) => (s.id === sectionId ? updated : s)));
      await backend.upsertSection(updated);
      scheduleDriveSync();
    },
    [scheduleDriveSync]
  );

  // Sort custom sections while keeping "Giornata" strictly pinned at the top
  const handleSortSections = useCallback(
    async (mode: Exclude<SectionSortMode, 'manual'>) => {
      const custom = sections.filter((s) => !isPinnedSection(s));

      const sortedCustom = [...custom].sort((a, b) => {
        if (mode === 'name-asc') {
          return a.name.localeCompare(b.name, 'it', { sensitivity: 'base' });
        }
        if (mode === 'name-desc') {
          return b.name.localeCompare(a.name, 'it', { sensitivity: 'base' });
        }
        if (mode === 'created-asc') {
          return a.createdAt.localeCompare(b.createdAt);
        }
        return b.createdAt.localeCompare(a.createdAt);
      });

      const updatedSections: Section[] = [
        ...sortedCustom.map((s, idx) => ({
          ...s,
          sortOrder: idx + 1,
          updatedAt: nextUpdatedAt(s.updatedAt),
        })),
      ];

      const updatedById = new Map(updatedSections.map((s) => [s.id, s]));
      setAllSections((prev) => prev.map((s) => updatedById.get(s.id) || s));
      updateEnvironmentPreferences({ sectionSortMode: mode });
      await backend.saveSectionsOrder(updatedSections);
      scheduleDriveSync();
    },
    [sections, scheduleDriveSync, updateEnvironmentPreferences]
  );

  // Drag-and-drop reorder custom sections ("Giornata" can never be dragged or displaced)
  const handleReorderSections = useCallback(
    async (draggedId: string, targetId: string, position: 'before' | 'after') => {
      if (draggedId === targetId) return;
      const dragged = sections.find((s) => s.id === draggedId);
      const target = sections.find((s) => s.id === targetId);
      if (!dragged || !target || isPinnedSection(dragged) || isPinnedSection(target)) {
        return;
      }

      const custom = sections.filter((s) => !isPinnedSection(s) && s.id !== draggedId);
      const targetIdx = custom.findIndex((s) => s.id === targetId);
      if (targetIdx < 0) return;

      const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
      custom.splice(insertIdx, 0, dragged);

      const updatedSections: Section[] = [
        ...custom.map((s, idx) => ({
          ...s,
          sortOrder: idx + 1,
          updatedAt: nextUpdatedAt(s.updatedAt),
        })),
      ];

      const updatedById = new Map(updatedSections.map((s) => [s.id, s]));
      setAllSections((prev) => prev.map((s) => updatedById.get(s.id) || s));
      updateEnvironmentPreferences({ sectionSortMode: 'manual' });
      await backend.saveSectionsOrder(updatedSections);
      scheduleDriveSync();
    },
    [sections, scheduleDriveSync, updateEnvironmentPreferences]
  );

  // Move Section to Trash (with confirmation)
  const handleRequestDeleteSection = useCallback(
    (section: Section) => {
      setConfirmDialog({
        title: 'Spostare la sezione nel Cestino?',
        message: `La sezione «${section.name}» e tutte le note al suo interno verranno spostate nel Cestino. Potrai recuperarle entro 30 giorni prima della cancellazione automatica.`,
        confirmLabel: 'Sposta nel Cestino',
        onConfirm: async () => {
          const now = nextUpdatedAt(section.updatedAt);
          setAllSections((prev) =>
            prev.map((s) =>
              s.id === section.id
                ? { ...s, deleted: true, deletedAt: now, updatedAt: nextUpdatedAt(s.updatedAt, now) }
                : s
            )
          );
          setAllNotes((prev) =>
            prev.map((n) =>
              n.sectionId === section.id && !n.deleted
                ? { ...n, deleted: true, deletedAt: now, updatedAt: nextUpdatedAt(n.updatedAt, now) }
                : n
            )
          );
          if (activeSectionId === section.id) {
            setActiveSectionId('giornata');
          }
          await backend.deleteSection(section.id);
          scheduleDriveSync();
        },
      });
    },
    [activeSectionId, scheduleDriveSync]
  );

  // Trash actions
  const handleRestoreSection = useCallback(
    async (sectionId: string) => {
      await backend.restoreSection(sectionId);
      const [secList, noteList] = await Promise.all([
        backend.listAllSections(),
        backend.listAllNotes(),
      ]);
      setAllSections(secList);
      setAllNotes(sortNotesDeterministic(withLocalDrafts(noteList)));
      scheduleDriveSync();
    },
    [scheduleDriveSync]
  );

  const handleRestoreNote = useCallback(
    async (noteId: string) => {
      const trashed = allNotesRef.current.find((n) => n.id === noteId);
      const parsedBlock = parseTrashedDateBlockContent(trashed?.contentHtml);

      if (trashed?.linkedEvent?.id) {
        const noteEnvId = getNoteEnvironmentId(trashed);
        const evIdToRestore = trashed.linkedEvent.id;
        updateEnvHiddenEventIds(noteEnvId, (cur) => cur.filter((id) => id !== evIdToRestore));
      }

      if (trashed && parsedBlock) {
        const parentNote = allNotesRef.current.find(
          (n) => n.id === parsedBlock.meta.parentNoteId && !n.deleted
        );
        if (parentNote) {
          try {
            if (localDrafts.current.size) {
              throw new Error('Attendi il salvataggio della nota prima di riprovare.');
            }
            const stored = await backend.listAllNotes();
            const source = stored.find((n) => n.id === trashed.id && n.deleted);
            const target = stored.find((n) => n.id === parentNote.id && !n.deleted);
            const block = parseTrashedDateBlockContent(source?.contentHtml);
            if (!source || !target || !block || block.meta.parentNoteId !== target.id || localDrafts.current.size) {
              throw new Error('La selezione è cambiata. Riprova.');
            }
            const restoredParentHtml = insertDateBlockAtIndexInHtml(target.contentHtml, block.meta.blockIndex, {
              dateIso: block.meta.dateIso,
              title: block.meta.title,
              innerHtml: block.innerHtml,
              syncGroupId: block.meta.syncGroupId || null,
              startTime: block.meta.startTime || null,
              endTime: block.meta.endTime || null,
            });
            await backend.transferNoteContentAndPurge(source, target, restoredParentHtml);
            setAllNotes(sortNotesDeterministic(withLocalDrafts(await backend.listAllNotes())));
          } catch (error) {
            showToast(error instanceof Error ? error.message : 'Ripristino del blocco non riuscito.');
            return;
          }
          scheduleDriveSync();
          showToast(
            `Blocco data ripristinato in «${parentNote.title.trim() || 'Nota senza titolo'}»`,
            'Apri',
            () => {
              handleJumpToNote(parentNote);
              setToast(null);
            }
          );
          return;
        }
      }

      await backend.restoreNote(noteId);
      if (parsedBlock) {
        await backend.patchNote(noteId, {
          contentHtml: parsedBlock.innerHtml,
          updatedAt: nextUpdatedAt(),
        });
      }
      const noteList = await backend.listAllNotes();
      setAllNotes(sortNotesDeterministic(withLocalDrafts(noteList)));
      scheduleDriveSync();
    },
    [handleJumpToNote, scheduleDriveSync, showToast, getNoteEnvironmentId, updateEnvHiddenEventIds]
  );

  const handlePermanentDeleteSection = useCallback(
    (section: Section) => {
      setConfirmDialog({
        title: 'Eliminare definitivamente la sezione?',
        message: `La sezione «${section.name}» e le sue note verranno rimosse in modo permanente e non saranno più recuperabili.`,
        confirmLabel: 'Elimina definitivamente',
        onConfirm: async () => {
          const secNoteIds = allNotesRef.current
            .filter((n) => n.sectionId === section.id)
            .map((n) => n.id);
          for (const id of secNoteIds) {
            localDrafts.current.delete(id);
            uncreatedNotes.current.delete(id);
          }
          if (secNoteIds.length > 0) {
            const removedSet = new Set(secNoteIds);
            setLocalWrites((cur) => {
              const next = { ...cur };
              for (const id of removedSet) delete next[id];
              return next;
            });
          }
          await backend.permanentlyDeleteSection(section.id);
          setAllSections((prev) => prev.filter((s) => s.id !== section.id));
          setAllNotes((prev) => prev.filter((n) => n.sectionId !== section.id));
          scheduleDriveSync();
        },
      });
    },
    [scheduleDriveSync]
  );

  const handlePermanentDeleteNote = useCallback(
    (note: Note) => {
      setConfirmDialog({
        title: 'Eliminare definitivamente la nota?',
        message: `La nota «${note.title.trim() || 'Nota senza titolo'}» verrà rimossa in modo permanente e non saranno più recuperabili.`,
        confirmLabel: 'Elimina definitivamente',
        onConfirm: async () => {
          localDrafts.current.delete(note.id);
          uncreatedNotes.current.delete(note.id);
          setLocalWrites(({ [note.id]: _removed, ...cur }) => cur);
          await backend.permanentlyDeleteNote(note.id);
          setAllNotes((prev) => prev.filter((n) => n.id !== note.id));
          scheduleDriveSync();
        },
      });
    },
    [scheduleDriveSync]
  );

  const handleEmptyTrash = useCallback(() => {
    const targetEnvId = activeEnvironment.id;
    const targetEnvName = activeEnvironment.name;
    setConfirmDialog({
      title: `Svuotare il Cestino di «${targetEnvName}»?`,
      message: `Tutte le sezioni e le note presenti nel Cestino dell'ambiente «${targetEnvName}» verranno eliminate definitivamente e non saranno più recuperabili. Gli altri ambienti non verranno toccati.`,
      confirmLabel: 'Svuota cestino',
      onConfirm: async () => {
        const purgedNoteIds = allNotesRef.current
          .filter((n) => n.deleted && getNoteEnvironmentId(n) === targetEnvId)
          .map((n) => n.id);
        for (const id of purgedNoteIds) {
          localDrafts.current.delete(id);
          uncreatedNotes.current.delete(id);
        }
        if (purgedNoteIds.length > 0) {
          const purgedSet = new Set(purgedNoteIds);
          setLocalWrites((cur) => {
            const next = { ...cur };
            for (const id of purgedSet) delete next[id];
            return next;
          });
        }
        await backend.emptyTrash(targetEnvId);
        setAllSections((prev) =>
          prev.filter(
            (s) => !(s.deleted && (s.environmentId || DEFAULT_ENVIRONMENT_ID) === targetEnvId)
          )
        );
        setAllNotes((prev) =>
          prev.filter((n) => !(n.deleted && getNoteEnvironmentId(n) === targetEnvId))
        );
        scheduleDriveSync();
      },
    });
  }, [activeEnvironment.id, activeEnvironment.name, getNoteEnvironmentId, scheduleDriveSync]);

  useEffect(() => {
    const onAccountChange = (event: StorageEvent) => {
      if ((event.key === LS_GOOGLE_TOKEN || event.key === null) && hasWebAccountContextChanged()) {
        window.location.reload();
      }
    };
    window.addEventListener('storage', onAccountChange);
    return () => window.removeEventListener('storage', onAccountChange);
  }, []);

  const handleSaveOAuthConfig = useCallback(async (cfg: OAuthConfig) => {
    setOAuthConfig(cfg);
    await backend.saveOAuthConfig(cfg);
    if (hasWebAccountContextChanged()) window.location.reload();
  }, []);

  const handleLoginGoogle = useCallback(async () => {
    setAuthError(null);
    setCloudBootError(null);
    setAuthLoading('google');
    try {
      if (localDrafts.current.size) throw new Error('Salva le modifiche locali prima di cambiare account.');
      const st = await backend.loginGoogle();
      if (hasWebAccountContextChanged()) { window.location.reload(); return; }
      setAuth(st);
      localStorage.removeItem(LS_OFFLINE_OK);
      setOfflineBypass(false);
      setCloudBootStage('syncing');
      await runGoogleDriveSync({ force: true });
      setCloudBootStage('ready');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
      setCloudBootStage('ready');
    } finally {
      setAuthLoading(null);
    }
  }, [runGoogleDriveSync]);

  const handleReconnectGoogle = useCallback(async (requestConsent = false) => {
    setAuthError(null);
    setCloudBootError(null);
    setAuthLoading('google');
    try {
      if (localDrafts.current.size) throw new Error('Salva le modifiche locali prima di cambiare account.');
      const st = await backend.reconnectGoogleInteractive(requestConsent);
      if (hasWebAccountContextChanged()) { window.location.reload(); return; }
      setAuth(st);
      await runGoogleDriveSync({ force: true });
      setCloudBootStage('ready');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthLoading(null);
    }
  }, [runGoogleDriveSync]);

  const handleAuthorizeDriveForDocuments = useCallback(async (): Promise<boolean> => {
    const st = auth.google.connected
      ? await backend.reconnectGoogleInteractive(true)
      : await backend.loginGoogle();
    if (hasWebAccountContextChanged()) { window.location.reload(); return false; }
    setAuth(st);
    if (st.google.connected) {
      void runGoogleDriveSync({ force: true }).catch(() => {});
    }
    return st.google.connected;
  }, [auth.google.connected, runGoogleDriveSync]);

  const handleRetryInitialSync = useCallback(async () => {
    setCloudBootError(null);
    setCloudBootStage('syncing');
    try {
      await runGoogleDriveSync({ force: true });
      setCloudBootStage('ready');
    } catch (err) {
      const issue = driveSyncIssueRef.current;
      if (isAuthExpiredError(err)) {
        setCloudBootStage('reauth');
      } else if (issue?.kind === 'temporary' || issue?.kind === 'permission') {
        await reloadLocalData();
        setCloudBootStage('ready');
      } else {
        setCloudBootError(err instanceof Error ? err.message : String(err));
        setCloudBootStage('network-error');
      }
    }
  }, [reloadLocalData, runGoogleDriveSync]);

  const handleSyncNow = useCallback(async () => {
    const kind = driveSyncIssueRef.current?.kind;
    if (kind === 'auth' || kind === 'permission') {
      await handleReconnectGoogle(kind === 'permission');
    } else {
      setCalendarRefreshTick((t) => t + 1);
      await runGoogleDriveSync({ force: true }).catch(() => {});
    }
  }, [handleReconnectGoogle, runGoogleDriveSync]);

  const handleUpdateEventTitleOverrides = useCallback(
    (next: Record<string, string>) => {
      const targetEnvId = activeEnvironment.id;
      const nextEnvs = environmentsRef.current.map((env) =>
        env.id === targetEnvId ? { ...env, eventTitleOverrides: next } : env
      );
      environmentsRef.current = nextEnvs;
      setEnvironments(nextEnvs);
      if (targetEnvId === DEFAULT_ENVIRONMENT_ID) {
        eventTitleOverridesRef.current = next;
        setEventTitleOverrides(next);
        backend.patchUiSettings({ eventTitleOverrides: next, environments: nextEnvs });
      } else {
        backend.patchUiSettings({ environments: nextEnvs });
      }
      scheduleDriveSync();
    },
    [activeEnvironment.id, scheduleDriveSync]
  );

  const handleUpdateEventTimeOverrides = useCallback(
    (next: Record<string, EventTimeOverride>) => {
      const targetEnvId = activeEnvironment.id;
      const nextEnvs = environmentsRef.current.map((env) =>
        env.id === targetEnvId ? { ...env, eventTimeOverrides: next } : env
      );
      environmentsRef.current = nextEnvs;
      setEnvironments(nextEnvs);
      if (targetEnvId === DEFAULT_ENVIRONMENT_ID) {
        setEventTimeOverrides(next);
        backend.patchUiSettings({ eventTimeOverrides: next, environments: nextEnvs });
      } else {
        backend.patchUiSettings({ environments: nextEnvs });
      }
      scheduleDriveSync();
    },
    [activeEnvironment.id, scheduleDriveSync]
  );

  const handleLoginMicrosoft = useCallback(async () => {
    setAuthError(null);
    setAuthLoading('microsoft');
    try {
      const st = await backend.loginMicrosoft();
      setAuth(st);
    } catch (err) {
      setAuthError(String(err));
    } finally {
      setAuthLoading(null);
    }
  }, []);

  const handleLogout = useCallback(async (provider: 'google' | 'microsoft') => {
    if (provider === 'google' && localDrafts.current.size) {
      showToast('Salva o esporta le modifiche locali prima di disconnetterti.');
      return;
    }
    try {
      if (provider === 'google' && (backend.hasDirtyChanges() || await backend.hasPendingDocumentPdfs())) {
        const synced = await runGoogleDriveSync({ force: true });
        if (!synced || backend.hasDirtyChanges() || await backend.hasPendingDocumentPdfs()) {
          showToast('Completa la sincronizzazione prima di disconnetterti.');
          return;
        }
      }
      const st = await backend.logoutProvider(provider);
      if (provider === 'google' && isTauriRuntime()) await backend.clearLocalAccountData();
      if (hasWebAccountContextChanged()) { window.location.reload(); return; }
      setAuth(st);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : String(error));
      return;
    }
    if (provider === 'google') {
      // Wipe cached Google Drive notes/sections locally so private cloud notes never remain when signed out
      localDrafts.current.clear();
      uncreatedNotes.current.clear();
      setLocalWrites({});
      setAllSections([]);
      setAllNotes([]);
      setFinanzeData(createDefaultFinanzeData());
      setDocumentiData(createDefaultDocumentiData());
      setEvents([]);
      setActiveNoteId(null);
      setIsTrashView(false);
      setShowSettings(false);
      setOfflineBypass(false);
      clearDriveSyncIssue();
      setCloudBootError(null);
      setCloudBootStage('ready');
      setSyncState('idle');
      setLastSyncedAtIso(null);
    }
  }, [clearDriveSyncIssue, runGoogleDriveSync, showToast]);

  const desktopTitleBar = isTauriRuntime() ? <DesktopWindowTitleBar /> : null;

  if (cloudBootStage === 'booting' || cloudBootStage === 'syncing') {
    return (
      <div className="splash-screen" style={accentVars} aria-label="Caricamento myLife">
        {desktopTitleBar}
        <div className="splash-logo-wrap">
          <img src="./icon-192.png?v=6" alt="myLife" className="splash-logo" />
        </div>
      </div>
    );
  }

  const pendingSyncSummary = auth.google.connected
    ? backend.getPendingSyncSummary()
    : { notesCount: 0, sectionsCount: 0, purgedCount: 0, hasUiChanges: false, total: 0 };
  const hasPendingDriveChanges = auth.google.connected && backend.hasDirtyChanges();
  const pendingDriveMessage = !online
    ? 'Modifiche in attesa di connessione.'
    : 'Modifiche in attesa di conferma da Google Drive.';
  const sectionBulk = getBulkControls('section', sections.filter((section) => !isPinnedSection(section)).map((section) => section.id));
  const noteBulk = getBulkControls('note', [
    ...notesInActiveSection.map((note) => note.id),
    ...selectableCalendarEvents.keys(),
  ]);
  const failedDraft = [...localDrafts.current.values()].find((draft) => draft.error);
  const getNoteSaveLabel = (noteId: string) => localWrites[noteId] === 'error'
    ? 'Salvataggio locale fallito'
    : localWrites[noteId] === 'saving'
      ? 'Salvataggio locale in corso…'
      : !auth.google.connected
        ? 'Salvata sul dispositivo'
        : !online
          ? 'Salvata sul dispositivo · offline'
          : hasPendingDriveChanges || syncState === 'syncing' || driveSyncIssue || !lastSyncedLabel
            ? 'Salvata sul dispositivo · in attesa di Drive'
            : `Sincronizzata · ${lastSyncedLabel}`;

  if (cloudBootStage === 'reauth') {
    return (
      <div className="cloud-gate-screen" style={accentVars}>
        {desktopTitleBar}
        <div className="cloud-gate-card">
          <div className="cloud-gate-icon warning">
            <Cloud size={22} />
          </div>
          <h2 className="cloud-gate-title">Sessione Google scaduta</h2>
          <p className="cloud-gate-desc">
            Per garantirti sempre la versione online aggiornata (senza mostrare copie in cache
            obsolete), riconnetti il tuo account Google{auth.google.email ? ` (${auth.google.email})` : ''}.
          </p>
          {hasPendingDriveChanges && <div className="cloud-gate-notice">{pendingDriveMessage}</div>}
          {authError && <div className="cloud-gate-error">{authError}</div>}
          <div className="cloud-gate-actions">
            <button
              type="button"
              className="pill-btn primary cloud-gate-primary-btn"
              disabled={authLoading === 'google'}
              onClick={() => handleReconnectGoogle()}
            >
              {authLoading === 'google' ? (
                <>
                  <RefreshCw size={14} className="spin" /> Connessione in corso...
                </>
              ) : (
                <>
                  <Cloud size={14} /> Riconnetti Google Drive
                </>
              )}
            </button>
            <button
              type="button"
              className="pill-btn"
              onClick={() => handleLogout('google')}
            >
              <LogOut size={13} /> Disconnetti o cambia account
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (cloudBootStage === 'network-error') {
    return (
      <div className="cloud-gate-screen" style={accentVars}>
        {desktopTitleBar}
        <div className="cloud-gate-card">
          <div className="cloud-gate-icon warning">
            <AlertTriangle size={22} />
          </div>
          <h2 className="cloud-gate-title">Impossibile contattare Google Drive</h2>
          <p className="cloud-gate-desc">
            Verifica la connessione internet per caricare la versione aggiornata online dei tuoi
            dati.
          </p>
          {cloudBootError && <div className="cloud-gate-error">{cloudBootError}</div>}
          {hasPendingDriveChanges && <div className="cloud-gate-notice">{pendingDriveMessage}</div>}
          <div className="cloud-gate-actions">
            <button
              type="button"
              className="pill-btn primary cloud-gate-primary-btn"
              onClick={handleRetryInitialSync}
            >
              <RefreshCw size={14} /> Riprova sincronizzazione
            </button>
            <button
              type="button"
              className="pill-btn"
              onClick={async () => {
                await reloadLocalData();
                setSyncState('error');
                setCloudBootStage('ready');
                showToast(
                  'Modalità offline attiva · puoi riprovare la sincronizzazione dal pulsante Drive'
                );
              }}
            >
              Apri in modalità offline
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!auth.google.connected && !offlineBypass) {
    return (
      <div style={accentVars}>
        {desktopTitleBar}
        <LoginScreen
          oauthConfig={oauthConfig}
          onSaveOAuthConfig={handleSaveOAuthConfig}
          onGoogleLogin={handleLoginGoogle}
          onContinueOffline={async () => {
            try {
              await backend.seedOfflineDemoIfEmpty();
              try { localStorage.setItem(LS_OFFLINE_OK, '1'); } catch { /* preference is optional */ }
              await reloadLocalData();
              setCloudBootError(null);
              setAuthError(null);
              setOfflineBypass(true);
            } catch (error) {
              setAuthError(error instanceof Error ? error.message : 'Impossibile aprire l’archivio locale.');
            }
          }}
          loading={authLoading === 'google'}
          error={authError || cloudBootError}
        />
      </div>
    );
  }

  return (
    <NoteDisplayContext.Provider value={{ layout: noteLayoutMode }}>
    <div
      className="app-shell"
      style={accentVars}
    >
      <TopBar
        auth={auth}
        online={online}
        syncState={syncState}
        lastSyncedLabel={lastSyncedLabel}
        needsReconnect={googleSessionExpired}
        needsPermission={driveSyncIssue?.kind === 'permission'}
        pendingSync={hasPendingDriveChanges}
        pendingSyncCount={pendingSyncSummary.total}
        onSyncNow={handleSyncNow}
        onOpenSearch={() => setShowSearch(true)}
        onOpenSettings={(tab = 'preferences') => {
          setAuthError(null);
          setMobileNavOpen(false);
          setSettingsInitialTab(tab);
          setShowSettings(true);
        }}
        mobileMenuOpen={mobileNavOpen}
        onToggleMobileMenu={() => setMobileNavOpen((v) => !v)}
      />

      {failedDraft && (
        <div className="sync-reauth-banner" role="alert">
          <div className="sync-reauth-banner-text">
            <AlertTriangle size={14} />
            <span>Salvataggio locale fallito per «{failedDraft.note.title}». {failedDraft.error}</span>
          </div>
          <button type="button" className="pill-btn" onClick={failedDraft.retry}>
            Riprova il salvataggio
          </button>
          <button type="button" className="pill-btn primary" onClick={() => exportRecoveryNote(failedDraft.note)}>
            Esporta copia
          </button>
        </div>
      )}

      {historyAvailable && isTrashView && (
        <button type="button" className="pill-btn" onClick={() => setHistoryTarget({})}>
          <History size={14} /> Cronologia delle note su Drive
        </button>
      )}

      {historyTarget && (
        <Suspense fallback={null}>
          <NoteHistoryDialog
            initialNoteId={historyTarget.noteId}
            onClose={() => setHistoryTarget(null)}
            onRestore={async (note) => {
              const now = nextUpdatedAt();
              const target = allSectionsRef.current.find((entry) => entry.id === note.sectionId && !entry.deleted);
              const saved = await backend.upsertNote({
                ...note, id: createId('note'), title: `${note.title} (versione recuperata)`,
                contentHtml: remapDateBlockLinks(note.contentHtml, () => null),
                sectionId: target?.id ?? 'giornata', deleted: false, deletedAt: null, linkedEvent: null,
                calendarCancelledAt: null, syncGroupId: null, createdAt: now, updatedAt: now,
              });
              setAllNotes((current) => sortNotesDeterministic([saved, ...current]));
              scheduleDriveSync();
              setHistoryTarget(null);
              showToast('Versione recuperata come nuova nota');
            }}
          />
        </Suspense>
      )}

      {auth.google.connected && !online && !driveSyncIssue && (
        <div className="sync-reauth-banner sync-offline-banner" role="status">
          <div className="sync-reauth-banner-text">
            <CloudOff size={14} style={{ flexShrink: 0 }} />
            <span>
              {pendingSyncSummary.total > 0
                ? `Sei offline · ${pendingSyncSummary.total} ${pendingSyncSummary.total === 1 ? 'modifica salvata' : 'modifiche salvate'} sul dispositivo — si sincronizzeranno al ritorno online.`
                : 'Sei offline · le modifiche vengono salvate sul dispositivo e sincronizzate al ritorno online.'}
            </span>
          </div>
        </div>
      )}

      {auth.google.connected && driveSyncIssue && (
        <div
          className={`sync-reauth-banner ${driveSyncIssue.kind === 'temporary' ? 'sync-waiting-banner' : ''}`}
          role="status"
        >
          <div className="sync-reauth-banner-text">
            <AlertTriangle size={14} style={{ flexShrink: 0 }} />
            <span>
              {driveSyncIssue.message}
              {hasPendingDriveChanges && ` ${pendingDriveMessage}`}
            </span>
          </div>
          <button
            type="button"
            className="pill-btn primary"
            disabled={authLoading === 'google' || syncState === 'syncing'}
            onClick={handleSyncNow}
          >
            {authLoading === 'google' ? 'Connessione...' :
              driveSyncIssue.kind === 'auth' ? 'Riconnetti ora' :
              driveSyncIssue.kind === 'permission' ? 'Autorizza Drive' : 'Riprova ora'}
          </button>
        </div>
      )}

      <div
        ref={workspaceRef}
        className={`workspace ${
          !isTrashView && !isTodoView && !isFinanzeView && !isDocumentiView && !isGiornataActive
            ? mobileEditorOpen && activeNote
              ? 'mobile-editor-open'
              : 'mobile-list-open'
            : ''
        }`}
        style={
          {
            '--sidebar-width': `${sidebarWidth}px`,
            '--notes-col-width': `${notesColWidth}px`,
          } as React.CSSProperties
        }
      >
        <Sidebar
          bulk={sectionBulk}
          environments={environments}
          activeEnvironmentId={activeEnvironment.id}
          onSwitchEnvironment={handleSwitchEnvironment}
          onRenameEnvironment={handleRenameEnvironment}
          onCreateEnvironment={handleCreateEnvironment}
          onDeleteEnvironment={handleDeleteEnvironment}
          sections={sections}
          notes={notes}
          activeSectionId={activeSection.id}
          isTrashView={isTrashView}
          isTodoView={isTodoView}
          todoCount={todoCount}
          todoColor={activeTodoColor}
          hideTodoSection={hideTodoSection}
          onSelectTodo={() => {
            setIsTrashViewRaw(false);
            setIsFinanzeView(false);
            setIsDocumentiView(false);
            setIsTodoView(true);
            setMobileNavOpen(false);
            setMobileEditorOpen(false);
          }}
          onChangeTodoColor={handleChangeTodoColor}
          isFinanzeView={isFinanzeView}
          finanzeColor={activeFinanzeColor}
          hideFinanzeSection={hideFinanzeSection}
          onSelectFinanze={() => {
            setIsTrashViewRaw(false);
            setIsTodoView(false);
            setIsDocumentiView(false);
            setIsFinanzeView(true);
            setMobileNavOpen(false);
            setMobileEditorOpen(false);
          }}
          onChangeFinanzeColor={handleChangeFinanzeColor}
          isDocumentiView={isDocumentiView}
          documentiCount={documentiSavedCount}
          documentiColor={activeDocumentiColor}
          hideDocumentiSection={hideDocumentiSection}
          onSelectDocumenti={() => {
            setIsTrashViewRaw(false);
            setIsTodoView(false);
            setIsFinanzeView(false);
            setIsDocumentiView(true);
            setMobileNavOpen(false);
            setMobileEditorOpen(false);
          }}
          onChangeDocumentiColor={handleChangeDocumentiColor}
          trashCount={trashedSections.length + trashedNotes.length}
          sortMode={sectionSortMode}
          onSortSections={handleSortSections}
          onReorderSections={handleReorderSections}
          onMoveNoteToSection={handleMoveNoteToSection}
          onCopyNoteToSection={handleCopyNoteToSection}
          onSelectSection={(id) => {
            setIsTrashView(false);
            setActiveSectionId(id);
            setMobileNavOpen(false);
            setMobileEditorOpen(false);
            const targetSec = sections.find((s) => s.id === id);
            if (targetSec && isPinnedSection(targetSec)) {
              setSelectedDateIso(format(new Date(), 'yyyy-MM-dd'));
            }
          }}
          onSelectTrash={() => {
            setIsTrashView(true);
            setMobileNavOpen(false);
          }}
          onNewSection={() => {
            setMobileNavOpen(false);
            setShowNewSection(true);
          }}
          onRenameSection={handleRenameSection}
          onChangeSectionColor={handleChangeSectionColor}
          onTransferSection={environments.length > 1 ? (id) => setTransferSource({ kind: 'section', id }) : undefined}
          onRequestDeleteSection={handleRequestDeleteSection}
          auth={auth}
          onOpenSettings={(tab = 'preferences') => {
            setAuthError(null);
            setMobileNavOpen(false);
            setSettingsInitialTab(tab);
            setShowSettings(true);
          }}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebarCollapsed}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
        />

        {!sidebarCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Ridimensiona pannello sezioni"
            title="Trascina per ridimensionare le sezioni (doppio clic per ripristinare)"
            className={`pane-resizer ${resizingPane === 'sidebar' ? 'dragging' : ''}`}
            onPointerDown={(e) => startPaneResize('sidebar', e)}
            onDoubleClick={() => {
              setSidebarWidth(196);
              backend.patchUiSettings({ sidebarWidth: 196 });
              scheduleDriveSync();
            }}
          />
        )}

        {isDocumentiView ? (
          <DocumentiView
            data={documentiData}
            onChangeData={handleChangeDocumentiData}
            onImportDocument={handleImportDocument}
            onDeleteDocument={handleDeleteDocument}
            googleConnected={auth.google.connected}
            onAuthorizeDrive={handleAuthorizeDriveForDocuments}
            onNotify={showToast}
          />
        ) : isFinanzeView ? (
          <FinanzeView
            data={finanzeData}
            onChangeData={handleChangeFinanzeData}
            onNotify={showToast}
          />
        ) : isTodoView ? (
          <TodoBoardView
            notes={notes}
            environmentId={activeEnvironment.id}
            defaultEnvironmentId={DEFAULT_ENVIRONMENT_ID}
            savedBuckets={activeEnvironment.preferences?.todoBuckets || []}
            onCreateBucket={handleCreateTodoBucket}
            onDeleteBucket={handleRequestDeleteTodoBucket}
            onPatchNote={handlePatchNote}
            onCreateTodo={(payload) => { void handleCreateTodo(payload).catch(() => {}); }}
            onOpenInGiornata={(note) => handleJumpToNote(note)}
            onRequestDeleteNote={(note) => handleRequestDeleteNote(note)}
          />
        ) : isTrashView ? (
          <TrashView
            environmentName={activeEnvironment.name}
            trashedSections={trashedSections}
            trashedNotes={trashedNotes}
            allSections={allSections}
            onRestoreSection={handleRestoreSection}
            onRestoreNote={handleRestoreNote}
            onPermanentDeleteSection={handlePermanentDeleteSection}
            onPermanentDeleteNote={handlePermanentDeleteNote}
            onEmptyTrash={handleEmptyTrash}
          />
        ) : isGiornataActive ? (
          <GiornataFeedView
            bulk={noteBulk}
            key={activeEnvironment.id}
            environmentId={activeEnvironment.id}
            dateVisibility={giornataDateVisibility}
            section={activeSection}
            sections={sections}
            allNotes={notes}
            selectedDateIso={selectedDateIso}
            onSelectDate={setSelectedDateIso}
            onCalendarRangeChange={setGiornataRange}
            notesInSection={notesInActiveSection}
            allEvents={visibleEvents}
            availableGoogleCalendars={availableGoogleCalendars}
            savedBuckets={activeEnvironment.preferences?.todoBuckets || []}
            onCreateBucket={handleCreateTodoBucket}
            onOpenTodo={() => {
              setIsTrashViewRaw(false);
              setIsTodoView(true);
              setMobileNavOpen(false);
            }}
            onSelectNote={setActiveNoteId}
            onPatchNote={handlePatchNote}
            getNoteSaveLabel={getNoteSaveLabel}
            onShowNoteHistory={historyAvailable ? openNoteHistory : undefined}
            onCreateNoteForDate={(dateIso, linkedEvent, initialComment) =>
              handleCreateNote(linkedEvent, dateIso, initialComment)
            }
            onMoveNoteToSection={handleMoveNoteToSection}
            onMoveNoteIntoNote={handleMoveNoteIntoNote}
            onMoveNoteIntoNewNoteInSection={handleMoveNoteIntoNewNoteInSection}
            onCopyNoteToSection={handleCopyNoteToSection}
            onCopyNoteIntoNote={handleCopyNoteIntoNote}
            onCopyNoteIntoNewNoteInSection={handleCopyNoteIntoNewNoteInSection}
            onJumpToNote={handleJumpToNote}
            onUnlinkSyncedCopy={handleUnlinkSyncedCopy}
            onOpenLinkSync={openLinkSyncForNote}
            onTransferNote={environments.length > 1
              ? (id, draft, saveDraft, initialMode) => setTransferSource({ kind: 'note', id, draft, saveDraft, initialMode })
              : undefined}
            onRequestDeleteNote={handleRequestDeleteNote}
            onDiscardEmptyNote={handleDiscardEmptyNote}
            eventTitleOverrides={activeEnvEventTitleOverrides}
            eventTimeOverrides={activeEnvEventTimeOverrides}
            onUpdateEventTitleOverrides={handleUpdateEventTitleOverrides}
            onUpdateEventTimeOverrides={handleUpdateEventTimeOverrides}
            focusTitleNoteId={focusTitleNoteId}
            onConsumeFocusTitle={() => setFocusTitleNoteId(null)}
            searchJumpTarget={searchJumpTarget}
            onClearSearchHighlight={() => setSearchJumpTarget(null)}
            defaultNoteFontSize={defaultNoteFontSize}
            defaultNoteFontFamily={defaultNoteFontFamily}
            defaultNoteLineHeight={defaultNoteLineHeight}
          />
        ) : (
          <>
            <CalendarColumn
              bulk={noteBulk}
              activeSection={activeSection}
              notesInSection={notesInActiveSection}
              activeNoteId={resolvedActiveNoteId}
              availableGoogleCalendars={availableGoogleCalendars}
              sortMode={activeNoteSortMode}
              onSortNotes={handleSortNotes}
              onReorderNotes={handleReorderNotes}
              onSelectNote={(id) => {
                setActiveNoteId(id);
                setMobileEditorOpen(true);
              }}
              onCreateFreeNote={() => { void handleCreateNote().catch(() => {}); }}
              onRequestDeleteNote={handleRequestDeleteNote}
              onTogglePinNote={handleTogglePinNote}
              collapsed={notesColCollapsed}
              onToggleCollapse={toggleNotesColCollapsed}
            />

            {!notesColCollapsed && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Ridimensiona pannello note"
                title="Trascina per ridimensionare l'elenco note (doppio clic per ripristinare)"
                className={`pane-resizer ${resizingPane === 'notes' ? 'dragging' : ''}`}
                onPointerDown={(e) => startPaneResize('notes', e)}
                onDoubleClick={() => {
                  setNotesColWidth(266);
                  backend.patchUiSettings({ notesColWidth: 266 });
                  scheduleDriveSync();
                }}
              />
            )}

            <NoteEditor
              note={activeNote}
              section={activeSection}
              sections={sections}
              allNotes={notes}
              availableGoogleCalendars={availableGoogleCalendars}
              defaultNoteFontSize={defaultNoteFontSize}
              defaultNoteFontFamily={defaultNoteFontFamily}
              defaultNoteLineHeight={defaultNoteLineHeight}
              autoFocusTitle={Boolean(activeNote && focusTitleNoteId === activeNote.id)}
              onConsumeFocusTitle={() => setFocusTitleNoteId(null)}
              searchJumpTarget={searchJumpTarget}
              onClearSearchHighlight={() => setSearchJumpTarget(null)}
              onMobileBack={() => setMobileEditorOpen(false)}
              onPatchNote={handlePatchNote}
              saveLabel={activeNote ? getNoteSaveLabel(activeNote.id) : undefined}
              onShowHistory={historyAvailable && activeNote ? () => openNoteHistory(activeNote.id) : undefined}
              onMoveNoteToSection={handleMoveNoteToSection}
              onCopyNoteToSection={handleCopyNoteToSection}
              onJumpToNote={handleJumpToNote}
              onUnlinkSyncedCopy={handleUnlinkSyncedCopy}
              onOpenLinkSync={openLinkSyncForNote}
              onTransferNote={environments.length > 1 ? (id) => setTransferSource({ kind: 'note', id }) : undefined}
              onRequestDeleteNote={handleRequestDeleteNote}
              onCreateNote={() => { void handleCreateNote().catch(() => {}); }}
            />
          </>
        )}
      </div>

      {citationBackStack.length > 0 && (() => {
        const latestOrigin = citationBackStack[citationBackStack.length - 1];
        return (
          <div
            className={`citation-return-pill${toast ? ' with-toast' : ''}`}
            role="region"
            aria-label="Navigazione collegamento"
          >
            <button
              type="button"
              className="citation-return-btn"
              onClick={handleCitationGoBack}
              title={`Torna indietro a ${latestOrigin.originLabel}`}
            >
              <ArrowLeft size={16} />
              <span className="citation-return-label">Torna indietro</span>
              {latestOrigin.originLabel && (
                <span className="citation-return-origin">· {latestOrigin.originLabel}</span>
              )}
            </button>
            <span className="citation-return-divider" aria-hidden="true" />
            <button
              type="button"
              className="citation-return-close"
              onClick={() => setCitationBackStack([])}
              aria-label="Chiudi pulsante torna indietro"
              title="Chiudi"
            >
              <X size={15} />
            </button>
          </div>
        );
      })()}

      {toast && (
        <div className="m3-toast" role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button type="button" className="m3-toast-action" onClick={toast.onAction}>
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}

      {linkSyncSource && (
        <Suspense fallback={null}>
          <LinkSyncModal
            source={linkSyncSource}
            allNotes={notes}
            sections={sections}
            onClose={() => setLinkSyncSource(null)}
            onConfirmLink={handleConfirmLinkSync}
          />
        </Suspense>
      )}

      {showSearch && (
        <CommandPaletteModal
          notes={allNotes}
          sections={allSections}
          environments={environments}
          activeEnvironmentId={activeEnvironment.id}
          defaultEnvironmentId={DEFAULT_ENVIRONMENT_ID}
          events={visibleEvents}
          availableGoogleCalendars={availableGoogleCalendars}
          globalGoogleCalendars={googleCalendars}
          microsoftConnected={auth.microsoft.connected}
          eventTitleOverrides={activeEnvEventTitleOverrides}
          onClose={() => setShowSearch(false)}
          onJumpToNote={(n, q, targetEnvId) => {
            if (targetEnvId && targetEnvId !== activeEnvironment.id) {
              userSwitchedEnvInSessionRef.current = true;
              setActiveEnvironmentId(targetEnvId);
            }
            setIsTrashView(false);
            setActiveSectionId(n.sectionId);
            setSelectedDateIso(n.dateIso);
            setActiveNoteId(n.id);
            setMobileNavOpen(false);
            setMobileEditorOpen(true);
            setSearchJumpTarget({
              noteId: n.id,
              query: (q || '').trim(),
              token: Date.now(),
            });
          }}
          onJumpToEvent={(ev, targetEnvId) => {
            if (targetEnvId && targetEnvId !== activeEnvironment.id) {
              userSwitchedEnvInSessionRef.current = true;
              setActiveEnvironmentId(targetEnvId);
            }
            setIsTrashView(false);
            setActiveSectionId('giornata');
            setSelectedDateIso(ev.dateIso);
            setActiveNoteId(null);
            setMobileNavOpen(false);
            setMobileEditorOpen(false);
          }}
        />
      )}

      {showNewSection && (
        <NewSectionModal
          onClose={() => setShowNewSection(false)}
          onCreate={handleCreateSection}
        />
      )}

      {showSettings && (
        <SettingsModal
          giornataDateVisibility={giornataDateVisibility}
          onChangeGiornataDateVisibility={(visibility) => {
            updateEnvironmentPreferences({
              hideGiornataDaysWithoutNotes: visibility !== 'all',
              includeGiornataCalendarOnlyDays: visibility === 'notes-and-events',
            });
          }}
          hideTodoSection={hideTodoSection}
          hideFinanzeSection={hideFinanzeSection}
          hideDocumentiSection={hideDocumentiSection}
          onToggleHideTodoSection={(hidden) =>
            updateEnvironmentPreferences({ hideTodoSection: hidden })
          }
          onToggleHideFinanzeSection={(hidden) =>
            updateEnvironmentPreferences({ hideFinanzeSection: hidden })
          }
          onToggleHideDocumentiSection={(hidden) =>
            updateEnvironmentPreferences({ hideDocumentiSection: hidden })
          }
          initialTab={settingsInitialTab}
          theme={theme}
          surfaceTintMode={surfaceTintMode}
          staticSurfaceColor={staticSurfaceColor}
          uiFontScale={uiFontScale}
          uiDensity={uiDensity}
          defaultNoteFontSize={defaultNoteFontSize}
          defaultNoteFontFamily={defaultNoteFontFamily}
          defaultNoteLineHeight={defaultNoteLineHeight}
          noteLayoutMode={noteLayoutMode}
          onChangeNoteLayoutMode={layout => updateEnvironmentPreferences({ noteLayoutMode: layout })}
          onChangeTheme={handleToggleTheme}
          onChangeSurfaceTintMode={handleChangeSurfaceTintMode}
          onChangeStaticSurfaceColor={handleChangeStaticSurfaceColor}
          onChangeUiFontScale={handleChangeUiFontScale}
          onChangeUiDensity={handleChangeUiDensity}
          onChangeDefaultNoteFontSize={handleChangeDefaultNoteFontSize}
          onChangeDefaultNoteFontFamily={handleChangeDefaultNoteFontFamily}
          onChangeDefaultNoteLineHeight={handleChangeDefaultNoteLineHeight}
          auth={auth}
          oauthConfig={oauthConfig}
          online={online}
          syncState={syncState}
          lastSyncedLabel={lastSyncedLabel}
          lastSyncedFullLabel={lastSyncedFullLabel}
          pendingSyncSummary={pendingSyncSummary}
          syncDiagnostics={syncDiagnostics}
          error={authError}
          loadingProvider={authLoading}
          onClose={() => setShowSettings(false)}
          onSaveOAuthConfig={handleSaveOAuthConfig}
          onLoginGoogle={handleLoginGoogle}
          onLoginMicrosoft={handleLoginMicrosoft}
          onLogout={handleLogout}
          onSyncNow={handleSyncNow}
          onForcePushToDrive={async () => {
            if (googleSessionExpired) {
              await handleReconnectGoogle();
            }
            const ok = await runGoogleDriveSync({ force: true, mode: 'force-push' }).catch(() => false);
            if (ok) showToast('Dati di questo dispositivo inviati su Google Drive');
          }}
          onForcePullFromDrive={async () => {
            if (googleSessionExpired) {
              await handleReconnectGoogle();
            }
            const ok = await runGoogleDriveSync({ force: true, mode: 'force-pull' }).catch(() => false);
            if (ok) showToast('Dati aggiornati scaricati da Google Drive');
          }}
          availableGoogleCalendars={availableGoogleCalendars}
          activeEnvironmentId={activeEnvironment.id}
          activeEnvironmentName={activeEnvironment.name}
          onSelectEnvironment={handleSwitchEnvironment}
          selectedGoogleCalendars={activeEnvGoogleCalendars}
          environments={environments}
          defaultDesktopEnvironmentId={resolveDefaultEnvironmentId(
            environments,
            defaultDesktopEnvironmentId,
            false
          )}
          defaultMobileEnvironmentId={resolveDefaultEnvironmentId(
            environments,
            defaultMobileEnvironmentId,
            true
          )}
          onChangeDefaultEnvironment={handleChangeDefaultEnvironment}
          loadingGoogleCalendars={loadingGoogleCalendars}
          onRefreshGoogleCalendars={refreshAvailableGoogleCalendars}
          onChangeGoogleCalendars={handleChangeGoogleCalendars}
        />
      )}

      {bulkRequest && (
        <BulkActionDialog kind={bulkRequest.kind} action={bulkRequest.action} count={bulkRequest.ids.length}
          destinations={getBulkDestinations(bulkRequest.kind, bulkRequest.action, bulkRequest.environmentId, bulkRequest.sectionId)}
          onClose={() => setBulkRequest(null)}
          onConfirm={(environmentId, sectionId) => applyBulkAction(bulkRequest, environmentId, sectionId)} />
      )}

      {transferSource && (
        <Suspense fallback={null}>
          <EnvironmentTransferModal
            source={transferSource}
            title={transferSource.kind === 'section'
              ? allSections.find((section) => section.id === transferSource.id)?.name || 'Sezione'
              : transferSource.kind === 'block'
                ? extractAllDateBlocksWithIndex(allNotes.find((note) => note.id === transferSource.id)?.contentHtml)
                  [transferSource.blockIndex]?.title || 'Box data'
                : allNotes.find((note) => note.id === transferSource.id)?.title || transferSource.draft?.title || 'Nota'}
            environments={environments.filter((env) => env.id !== activeEnvironment.id)}
            sections={allSections.filter((section) => !section.deleted).map((section) => ({
              ...section, environmentId: section.environmentId || DEFAULT_ENVIRONMENT_ID,
            }))}
            notes={notes}
            onClose={() => setTransferSource(null)}
            onTransfer={(mode, target) => handleEnvironmentTransfer(transferSource, mode, target)}
          />
        </Suspense>
      )}

      {confirmDialog && (
        <ConfirmModal
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          secondaryLabel={confirmDialog.secondaryLabel}
          danger={confirmDialog.danger}
          onCancel={() => setConfirmDialog((current) => current === confirmDialog ? null : current)}
          onConfirm={confirmDialog.onConfirm}
          onSecondary={confirmDialog.onSecondary}
        />
      )}
    </div>
    </NoteDisplayContext.Provider>
  );
};
