import { calendarMonthDays } from '../utils/calendarMonthDays';
import { sortDateBlocks } from '../utils/sortDateBlocks';
import { CalendarMonthNavigation } from './CalendarMonthNavigation';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEditor, useEditorState, EditorContent } from '@tiptap/react';
import {
  format,
  isSameMonth,
  parseISO,
} from 'date-fns';
import { it } from 'date-fns/locale';
import {
  ArrowUpDown,
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  CheckSquare,
  History,
  Link2,
  Trash2,
  X,
  Plus,
  Video,
  Download,
  ChevronDown,
  FolderInput,
  Copy,
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  MoreHorizontal,
  SlidersHorizontal,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { SECTION_PALETTES } from '../theme';
import { getSelectionFontSize } from '../extensions/FontSize';
import { NoteTypographyContext } from '../utils/dateBlockContext';
import { DEFAULT_LINE_HEIGHT } from '../extensions/LineHeight';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE as DEFAULT_SIZE,
  EDITOR_EXTENSIONS,
  INCONSOLATA_FONT_FAMILY,
  buildNoteTypographyVars,
  applyExternalEditorContent,
  insertImageFileIntoEditor,
  hasMultiSelection,
  toggleMarkAcrossSelections,
  setFontSizeAcrossSelections,
  setFontFamilyAcrossSelections,
  setLineHeightAcrossSelections,
  setSearchHighlight,
} from '../extensions/editorExtensions';
import {
  exportSingleNoteMarkdown,
  exportSingleNoteTxt,
  exportSingleNoteWord,
  exportSingleNotePdf,
} from '../utils/exportNotes';
import { SyncedCopiesBadge } from './SyncedCopiesBadge';
import { EditableTimeChip } from './EditableTimeChip';
import { TextColorButtons } from './TextColorButtons';
import { TextAlignButton } from './TextAlignButton';
import { BulletListButton } from './BulletListButton';
import { SymbolPickerButton } from './SymbolPickerButton';
import { TypographyMenuButton } from './TypographyMenuButton';
import { InsertMenuButton } from './InsertMenuButton';
import { ToolbarPopover } from './ToolbarPopover';
import { EventPeopleBadge } from './EventPeopleBadge';
import { AiAssistButton } from './AiAssistButton';
import { SelectionAiBubble } from './SelectionAiBubble';
import { ScrollJumpButton } from './ScrollJumpButton';
import { htmlToPlainText } from '../services/aiService';
import { isTauriRuntime } from '../services/backend';
import { hasSyncedDateBlock, normalizeHtmlForEditorCompare } from '../utils/dateBlockSync';
import { resolveCalendarBadge } from '../utils/calendarBadge';
import type { CalendarEvent, GoogleCalendarInfo, Note, Section } from '../types';

const WEEKDAYS_IT = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];

export type NotePatch = Partial<Pick<
  Note, 'title' | 'contentHtml' | 'dateIso' | 'todoStatus' | 'todoDueDate' | 'todoPriority' | 'todoBucket' | 'linkedEvent' | 'defaultFontSize' | 'defaultFontFamily' | 'defaultLineHeight'
>>;

interface NoteEditorProps {
  note: Note | null;
  section: Section;
  sections: Section[];
  allNotes: Note[];
  availableEvents?: CalendarEvent[];
  availableGoogleCalendars?: GoogleCalendarInfo[];
  defaultNoteFontSize?: number;
  defaultNoteFontFamily?: string;
  defaultNoteLineHeight?: string;
  autoFocusTitle?: boolean;
  onConsumeFocusTitle?: () => void;
  searchJumpTarget?: {
    noteId: string;
    query: string;
    syncGroupId?: string | null;
    token: number;
  } | null;
  onClearSearchHighlight?: () => void;
  onMobileBack?: () => void;
  onPatchNote: (noteId: string, patch: NotePatch) => void;
  saveLabel?: string;
  onShowHistory?: () => void;
  onTransferNote?: (noteId: string) => void;
  onMoveNoteToSection: (noteId: string, targetSectionId: string) => void;
  onCopyNoteToSection: (noteId: string, targetSectionId: string) => void;
  onJumpToNote: (targetNote: Note, syncGroupId?: string | null) => void;
  onUnlinkSyncedCopy: (noteId: string) => void;
  onOpenLinkSync?: (note: Note) => void;
  onRequestDeleteNote: (note: Note) => void;
  onCreateNote: () => void;
}

interface ActiveNoteEditorProps {
  note: Note;
  section: Section;
  sections: Section[];
  allNotes: Note[];
  availableGoogleCalendars?: GoogleCalendarInfo[];
  defaultNoteFontSize: number;
  defaultNoteFontFamily: string;
  defaultNoteLineHeight: string;
  autoFocusTitle?: boolean;
  onConsumeFocusTitle?: () => void;
  searchJumpTarget?: {
    noteId: string;
    query: string;
    syncGroupId?: string | null;
    token: number;
  } | null;
  onClearSearchHighlight?: () => void;
  onMobileBack?: () => void;
  onPatchNote: (noteId: string, patch: NotePatch) => void;
  saveLabel?: string;
  onShowHistory?: () => void;
  onTransferNote?: (noteId: string) => void;
  onMoveNoteToSection: (noteId: string, targetSectionId: string) => void;
  onCopyNoteToSection: (noteId: string, targetSectionId: string) => void;
  onJumpToNote: (targetNote: Note, syncGroupId?: string | null) => void;
  onUnlinkSyncedCopy: (noteId: string) => void;
  onOpenLinkSync?: (note: Note) => void;
  onRequestDeleteNote: (note: Note) => void;
}

const ActiveNoteEditor: React.FC<ActiveNoteEditorProps> = ({
  note,
  section,
  sections,
  allNotes,
  availableGoogleCalendars = [],
  defaultNoteFontSize: globalDefaultFontSize,
  defaultNoteFontFamily: globalDefaultFontFamily,
  defaultNoteLineHeight: globalDefaultLineHeight,
  autoFocusTitle = false,
  onConsumeFocusTitle,
  searchJumpTarget = null,
  onClearSearchHighlight,
  onMobileBack,
  onPatchNote,
  saveLabel,
  onShowHistory,
  onTransferNote,
  onMoveNoteToSection,
  onCopyNoteToSection,
  onJumpToNote,
  onUnlinkSyncedCopy,
  onOpenLinkSync,
  onRequestDeleteNote,
}) => {
  // Per-note base typography so changing global defaults in Settings never alters existing notes
  const defaultNoteFontSize = note.defaultFontSize ?? globalDefaultFontSize;
  const defaultNoteFontFamily = note.defaultFontFamily ?? globalDefaultFontFamily;
  const defaultNoteLineHeight = note.defaultLineHeight ?? globalDefaultLineHeight;
  const noteTypography = useMemo(() => ({
    noteId: note.id,
    fontSize: defaultNoteFontSize,
    fontFamily: defaultNoteFontFamily,
    lineHeight: defaultNoteLineHeight,
  }), [note.id, defaultNoteFontSize, defaultNoteFontFamily, defaultNoteLineHeight]);

  // Locked note ID for the entire lifecycle of this keyed instance
  const lockedNoteId = note.id;
  const initialContentRef = useRef<string>(note.contentHtml || '');
  const lastKnownHtmlRef = useRef<string>(note.contentHtml || '');
  const lastIncomingHtmlRef = useRef<string>(note.contentHtml || '');
  const isApplyingRemoteRef = useRef<boolean>(false);

  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const [openMenu, setOpenMenu] = useState<'dateBlock' | 'sortDateBlocks' | null>(null);
  const [dateBlockDraftIso, setDateBlockDraftIso] = useState<string>(() => todayIso);
  const [dateBlockMonthDate, setDateBlockMonthDate] = useState<Date>(() => new Date());
  const sortDateBlocksAnchorRef = useRef<HTMLDivElement | null>(null);
  const dateBlockAnchorRef = useRef<HTMLDivElement | null>(null);
  const dateBlockMonthDays = useMemo(() => calendarMonthDays(dateBlockMonthDate), [dateBlockMonthDate]);
  const [headerMenu, setHeaderMenu] = useState<'move' | 'copy' | 'export' | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mobileHeaderActionsOpen, setMobileHeaderActionsOpen] = useState(false);
  const ownsBrowserFullscreen = useRef(false);

  const closeFullscreen = useCallback(() => {
    setIsFullscreen(false);
    if (!ownsBrowserFullscreen.current) return;
    ownsBrowserFullscreen.current = false;
    if (document.fullscreenElement === document.documentElement) {
      void document.exitFullscreen().catch(() => {});
    }
  }, []);

  const openFullscreen = () => {
    setIsFullscreen(true);
    const root = document.documentElement;
    if (isTauriRuntime() || !document.fullscreenEnabled || document.fullscreenElement || !root.requestFullscreen) return;
    ownsBrowserFullscreen.current = true;
    // Keep the entire app in fullscreen so note dialogs and portaled tools also remain visible.
    void root.requestFullscreen().then(() => {
      if (!ownsBrowserFullscreen.current && document.fullscreenElement === root) {
        return document.exitFullscreen();
      }
    }).catch(() => {
      ownsBrowserFullscreen.current = false;
    });
  };

  useEffect(() => {
    const onFullscreenChange = () => {
      if (ownsBrowserFullscreen.current && !document.fullscreenElement) {
        ownsBrowserFullscreen.current = false;
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (ownsBrowserFullscreen.current) {
        ownsBrowserFullscreen.current = false;
        if (document.fullscreenElement === document.documentElement) {
          void document.exitFullscreen().catch(() => {});
        }
      }
    };
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (
        openMenu ||
        headerMenu ||
        mobileHeaderActionsOpen ||
        document.querySelector('.modal-overlay, dialog[open], [data-toolbar-popover="true"], .ai-popover-menu, .selection-ai-bubble')
      ) {
        return;
      }
      closeFullscreen();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isFullscreen, openMenu, headerMenu, mobileHeaderActionsOpen, closeFullscreen]);
  const [mobileToolsExpanded, setMobileToolsExpanded] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 768px)').matches : false
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = () => setIsMobileViewport(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const showExtraTools = !isMobileViewport || mobileToolsExpanded;
  const [selectionFontSize, setSelectionFontSize] = useState<number>(defaultNoteFontSize);
  const [selectionFontFamily, setSelectionFontFamily] = useState<string>(defaultNoteFontFamily);
  const [selectionLineHeight, setSelectionLineHeight] = useState<string>(defaultNoteLineHeight);
  const defaultFontSizeRef = useRef(defaultNoteFontSize);
  const defaultFontFamilyRef = useRef(defaultNoteFontFamily);
  const defaultLineHeightRef = useRef(defaultNoteLineHeight);
  const onPatchNoteRef = useRef(onPatchNote);
  defaultFontSizeRef.current = defaultNoteFontSize;
  defaultFontFamilyRef.current = defaultNoteFontFamily;
  defaultLineHeightRef.current = defaultNoteLineHeight;
  onPatchNoteRef.current = onPatchNote;

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const headerActionsRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  // Always show a note from its beginning when opened (mobile uses native window scroll,
  // which would otherwise keep the previous note's scroll offset).
  useLayoutEffect(() => {
    bodyScrollRef.current?.scrollTo({ top: 0, behavior: 'instant' });
    const root = document.documentElement;
    root.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
    window.scrollTo({ top: 0, behavior: 'instant' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);
  const aiSelectionRangeRef = useRef<{ from: number; to: number } | null>(null);

  useEffect(() => {
    if (autoFocusTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      onConsumeFocusTitle?.();
    }
  }, [autoFocusTitle, onConsumeFocusTitle]);

  useEffect(() => {
    if (!openMenu && !headerMenu && !mobileHeaderActionsOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (target instanceof Element && target.closest('[data-toolbar-popover="true"]')) {
        return;
      }
      if (openMenu && toolbarRef.current && !toolbarRef.current.contains(target)) {
        setOpenMenu(null);
      }
      if (
        (headerMenu || mobileHeaderActionsOpen) &&
        headerActionsRef.current &&
        !headerActionsRef.current.contains(target) &&
        !(target instanceof Element && target.closest('.mobile-header-more-btn'))
      ) {
        setHeaderMenu(null);
        setMobileHeaderActionsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        setHeaderMenu(null);
        setMobileHeaderActionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey, true);
    };
  }, [openMenu, headerMenu, mobileHeaderActionsOpen]);

  const editorSheetRef = useRef<HTMLElement | null>(null);
  const editorHeaderRef = useRef<HTMLDivElement | null>(null);
  const pendingPatchTimerRef = useRef<number | null>(null);
  const editorInstanceRef = useRef<ReturnType<typeof useEditor>>(null);

  const flushPendingHtml = useCallback((ed?: ReturnType<typeof useEditor>) => {
    if (pendingPatchTimerRef.current !== null) {
      window.clearTimeout(pendingPatchTimerRef.current);
      pendingPatchTimerRef.current = null;
    }
    const target = ed ?? editorInstanceRef.current;
    if (!target || target.isDestroyed || isApplyingRemoteRef.current) return;
    const html = target.getHTML();
    if (html !== lastKnownHtmlRef.current) {
      lastKnownHtmlRef.current = html;
      onPatchNoteRef.current(lockedNoteId, { contentHtml: html });
    }
  }, [lockedNoteId]);

  useLayoutEffect(() => {
    const sheet = editorSheetRef.current;
    const header = editorHeaderRef.current;
    if (!sheet || !header) return;
    const syncHeaderHeight = () => {
      if (document.documentElement.classList.contains('mobile-kbd-open')) return;
      const h = Math.round(header.getBoundingClientRect().height);
      if (h > 0) {
        sheet.style.setProperty('--editor-header-h', `${h}px`);
      }
    };
    syncHeaderHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncHeaderHeight);
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  const editor = useEditor({
    extensions: EDITOR_EXTENSIONS,
    editorProps: {
      attributes: {
        autocapitalize: 'sentences',
        autocorrect: 'on',
        spellcheck: 'true',
        enterkeyhint: 'enter',
      },
    },
    content: initialContentRef.current,
    onSelectionUpdate: ({ editor: ed }) => {
      setSelectionFontSize(getSelectionFontSize(ed, defaultFontSizeRef.current));

      const ffAttrs = ed.getAttributes('fontFamily');
      if (ffAttrs?.family) {
        setSelectionFontFamily(String(ffAttrs.family));
      } else if (ed.isActive('resizableTextBox', { isCode: true })) {
        setSelectionFontFamily(INCONSOLATA_FONT_FAMILY);
      } else {
        setSelectionFontFamily(defaultFontFamilyRef.current);
      }

      const pAttrs = ed.getAttributes('paragraph');
      setSelectionLineHeight(
        pAttrs?.lineHeight ? String(pAttrs.lineHeight) : defaultLineHeightRef.current
      );
    },
    onBlur: ({ editor: ed }) => {
      flushPendingHtml(ed);
    },
    onUpdate: ({ editor: ed }) => {
      if (isApplyingRemoteRef.current) return;
      if (pendingPatchTimerRef.current !== null) {
        window.clearTimeout(pendingPatchTimerRef.current);
      }
      pendingPatchTimerRef.current = window.setTimeout(() => {
        pendingPatchTimerRef.current = null;
        flushPendingHtml(ed);
      }, typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ? 900 : 180);
    },
  });
  editorInstanceRef.current = editor;
  const [paperPageCount, setPaperPageCount] = useState(1);

  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed || isMobileViewport) return;
    const content = editor.view.dom;
    const measurePages = () => {
      const height = content.offsetHeight;
      const pageHeight = Number.parseFloat(getComputedStyle(content).getPropertyValue('--a4-page-min-height'));
      if (height > 0 && pageHeight > 0) {
        setPaperPageCount(Math.max(1, Math.ceil((height + 2) / pageHeight)));
      }
    };
    measurePages();
    const observer = new ResizeObserver(measurePages);
    observer.observe(content);
    return () => observer.disconnect();
  }, [editor, isMobileViewport]);

  useEffect(() => {
    const onHide = () => flushPendingHtml();
    const onVis = () => {
      if (document.hidden) flushPendingHtml();
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVis);
      flushPendingHtml();
    };
  }, [flushPendingHtml]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) {
      setSelectionFontSize(defaultNoteFontSize);
      setSelectionFontFamily(defaultNoteFontFamily);
      setSelectionLineHeight(defaultNoteLineHeight);
      return;
    }
    const attrs = editor.getAttributes('fontSize');
    if (!attrs?.size) setSelectionFontSize(defaultNoteFontSize);
    const ffAttrs = editor.getAttributes('fontFamily');
    if (!ffAttrs?.family) {
      setSelectionFontFamily(
        editor.isActive('resizableTextBox', { isCode: true })
          ? INCONSOLATA_FONT_FAMILY
          : defaultNoteFontFamily
      );
    }
    const pAttrs = editor.getAttributes('paragraph');
    if (!pAttrs?.lineHeight) setSelectionLineHeight(defaultNoteLineHeight);
  }, [defaultNoteFontSize, defaultNoteFontFamily, defaultNoteLineHeight, editor]);

  // Apply external content updates (e.g. from Google Drive sync, synced copies, or another tab) without losing cursor or echoing back
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const incomingHtml = note.contentHtml || '';
    if (incomingHtml === lastIncomingHtmlRef.current) return;
    lastIncomingHtmlRef.current = incomingHtml;
    if (incomingHtml === lastKnownHtmlRef.current) return;

    const currentEditorHtml = editor.getHTML();
    const normIncoming = normalizeHtmlForEditorCompare(incomingHtml);
    const normCurrent = normalizeHtmlForEditorCompare(currentEditorHtml);
    const normKnown = normalizeHtmlForEditorCompare(lastKnownHtmlRef.current);
    if (
      normIncoming === normCurrent ||
      normIncoming === normKnown ||
      (!normIncoming.trim() && normCurrent === '<p></p>')
    ) {
      lastKnownHtmlRef.current = currentEditorHtml;
      return;
    }

    isApplyingRemoteRef.current = true;
    try {
      applyExternalEditorContent(editor, incomingHtml);
      lastKnownHtmlRef.current = editor.getHTML();
    } finally {
      isApplyingRemoteRef.current = false;
    }
  }, [note.contentHtml, editor]);

  // Apply yellow search highlight & scroll directly to the matched text or synced DateSectionBlock
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const isThisNote = Boolean(searchJumpTarget && searchJumpTarget.noteId === lockedNoteId);
    const q = isThisNote ? searchJumpTarget!.query.trim() : '';
    const syncId = isThisNote ? searchJumpTarget!.syncGroupId || '' : '';
    setSearchHighlight(editor, q);
    if (!isThisNote || (!q && !syncId)) return;

    const lowerQ = q.toLowerCase();
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const container = bodyScrollRef.current;
        if (!container) return;

        if (q) {
          const matchEl = container.querySelector('.giorno-search-match') as HTMLElement | null;
          if (matchEl) {
            matchEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
          }
          // Fallback: check if query matches a DateSectionBlock's title or date header
          const blocks = Array.from(container.querySelectorAll<HTMLElement>('.note-date-block'));
          for (const blk of blocks) {
            const titleVal =
              (blk.querySelector('.note-date-title-input') as HTMLInputElement | null)?.value || '';
            const headingText = blk.querySelector('.note-date-block-heading')?.textContent || '';
            if (
              titleVal.toLowerCase().includes(lowerQ) ||
              headingText.toLowerCase().includes(lowerQ)
            ) {
              blk.scrollIntoView({ behavior: 'smooth', block: 'center' });
              return;
            }
          }
        }

        if (syncId) {
          const syncedBlock = container.querySelector(
            `.note-date-block[data-sync-group="${CSS.escape(syncId)}"]`
          ) as HTMLElement | null;
          if (syncedBlock) {
            syncedBlock.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } else if (document.documentElement.classList.contains('mobile-doc-scroll')) {
            document.documentElement.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else {
            container.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [editor, lockedNoteId, searchJumpTarget]);

  const dateBlockSort = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      let count = 0;
      let originalCount = 0;
      current?.state.doc.forEach((node) => {
        if (node.type.name !== 'dateSectionBlock') return;
        count++;
        if (node.attrs.originalOrder !== null) originalCount++;
      });
      return { sortable: count > 1, restorable: originalCount > 1 };
    },
  });

  const applySelectionFontSize = (nextPx: number) => {
    const clamped = Math.min(36, Math.max(10, nextPx));
    setSelectionFontSize(clamped);
    if (!editor) return;
    if (hasMultiSelection(editor)) {
      setFontSizeAcrossSelections(editor, clamped === defaultNoteFontSize ? null : `${clamped}px`);
      return;
    }
    if (clamped === defaultNoteFontSize) {
      editor.chain().focus().unsetFontSize().run();
    } else {
      editor.chain().focus().setFontSize(`${clamped}px`).run();
    }
  };

  const applySelectionFontFamily = (nextFamily: string) => {
    setSelectionFontFamily(nextFamily);
    if (!editor) return;
    const isDefault = nextFamily === defaultNoteFontFamily;
    const resolvedVal = nextFamily === DEFAULT_FONT_FAMILY ? 'var(--font-sans)' : nextFamily;
    if (hasMultiSelection(editor)) {
      setFontFamilyAcrossSelections(editor, isDefault ? null : resolvedVal);
      return;
    }
    if (isDefault) {
      editor.chain().focus().unsetFontFamily().run();
    } else {
      editor.chain().focus().setFontFamily(resolvedVal).run();
    }
  };

  const applySelectionLineHeight = (nextLh: string) => {
    setSelectionLineHeight(nextLh);
    if (!editor) return;
    if (hasMultiSelection(editor)) {
      setLineHeightAcrossSelections(editor, nextLh === defaultNoteLineHeight ? null : nextLh);
      return;
    }
    if (nextLh === defaultNoteLineHeight) {
      editor.chain().focus().unsetLineHeight().run();
    } else {
      editor.chain().focus().setLineHeight(nextLh).run();
    }
  };

  const palette = SECTION_PALETTES[section.color] || SECTION_PALETTES.sage;
  const parsedNoteDate = parseISO(note.dateIso);
  const formattedDate = Number.isNaN(parsedNoteDate.getTime())
    ? note.dateIso
    : format(parsedNoteDate, 'EEEE, d MMMM yyyy', { locale: it });
  const formattedDateShort = Number.isNaN(parsedNoteDate.getTime())
    ? note.dateIso
    : format(parsedNoteDate, 'EEE d MMM yyyy', { locale: it });
  const parsedUpdatedAt = parseISO(note.updatedAt);
  const formattedUpdatedTime = Number.isNaN(parsedUpdatedAt.getTime())
    ? ''
    : format(parsedUpdatedAt, 'HH:mm');

  const otherSections = sections.filter((s) => s.id !== section.id);
  const copyTargetSections = [...otherSections, section];
  const getLiveNoteForExport = () => ({
    ...note,
    contentHtml: editor && !editor.isDestroyed ? editor.getHTML() : note.contentHtml,
  });

  return (
    <>
      {isFullscreen && (
        <div
          className="editor-fullscreen-backdrop"
          onClick={closeFullscreen}
          aria-hidden="true"
        />
      )}
      <main
        ref={editorSheetRef}
        className={`editor-sheet ${isFullscreen ? 'editor-sheet-fullscreen' : ''}`}
      >
      <div className="editor-top-shutter" ref={editorHeaderRef}>
      <div className="editor-header">
        <div className="editor-breadcrumb-row">
          <div className="editor-breadcrumb">
            {onMobileBack && (
              <button
                type="button"
                className="mobile-back-btn"
                onClick={() => {
                  if (isFullscreen) closeFullscreen();
                  onMobileBack();
                }}
                title="Torna all'elenco note"
              >
                <ChevronLeft size={15} />
                <span>Note</span>
              </button>
            )}
            <span className="section-dot" style={{ background: palette.dot }} />
            <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{section.name}</span>
            <span>›</span>
            <span style={{ textTransform: 'capitalize' }}>
              <span className="date-full">{formattedDate}</span>
              <span className="date-short">{formattedDateShort}</span>
            </span>
          </div>

          <button
            type="button"
            className={`icon-btn-sm mobile-header-more-btn ${mobileHeaderActionsOpen ? 'active' : ''}`}
            title="Azioni nota (Sposta, Copia, Esporta, Collega, Elimina)"
            aria-label="Azioni nota"
            aria-expanded={mobileHeaderActionsOpen}
            onClick={() => setMobileHeaderActionsOpen((v) => !v)}
          >
            <MoreHorizontal size={16} />
          </button>

          <div
            ref={headerActionsRef}
            className={`editor-header-actions-bar ${mobileHeaderActionsOpen ? 'mobile-open' : ''}`}
          >
            {/* Move Note to another section */}
            <div className="m3-dropdown-anchor">
              <button
                type="button"
                className={`pill-btn ${headerMenu === 'move' ? 'tonal' : ''}`}
                style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                title="Sposta questa nota in un'altra sezione"
                onClick={() => setHeaderMenu((m) => (m === 'move' ? null : 'move'))}
              >
                <FolderInput size={12} /> Sposta
                <ChevronDown
                  size={11}
                  className={`m3-dropdown-chevron ${headerMenu === 'move' ? 'open' : ''}`}
                />
              </button>

              {headerMenu === 'move' && (
                <div
                  className="m3-dropdown-menu section-action-menu right-aligned"
                  role="menu"
                  aria-label="Sposta nota nella sezione"
                >
                  <div className="m3-dropdown-header">Sposta nota in...</div>
                  {onTransferNote && (
                    <button type="button" className="m3-dropdown-item" role="menuitem" onClick={() => {
                      setHeaderMenu(null);
                      setMobileHeaderActionsOpen(false);
                      onTransferNote(lockedNoteId);
                    }}>
                      <span className="m3-dropdown-item-main">Trasferisci in un altro ambiente</span>
                    </button>
                  )}
                  {otherSections.length === 0 ? (
                    <div className="m3-dropdown-empty">
                      Crea una nuova sezione a sinistra per poter spostare le note.
                    </div>
                  ) : (
                    <div className="m3-dropdown-scroll">
                      {otherSections.map((sec) => {
                        const secPal = SECTION_PALETTES[sec.color] || SECTION_PALETTES.sage;
                        const isPinned = sec.isDefault || sec.id === 'giornata';
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            role="menuitem"
                            className="m3-dropdown-item"
                            onClick={() => {
                              setHeaderMenu(null);
                              setMobileHeaderActionsOpen(false);
                              onMoveNoteToSection(lockedNoteId, sec.id);
                            }}
                          >
                            <span className="m3-dropdown-item-main">
                              {isPinned ? (
                                <CalendarDays size={12} style={{ flexShrink: 0 }} />
                              ) : (
                                <span
                                  className="section-dot"
                                  style={{ background: secPal.dot, width: 8, height: 8 }}
                                />
                              )}
                              <span>{sec.name}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Copy Note to another (or same) section */}
            <div className="m3-dropdown-anchor">
              <button
                type="button"
                className={`pill-btn ${headerMenu === 'copy' ? 'tonal' : ''}`}
                style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                title="Copia questa nota in un'altra sezione"
                onClick={() => setHeaderMenu((m) => (m === 'copy' ? null : 'copy'))}
              >
                <Copy size={12} /> Copia
                <ChevronDown
                  size={11}
                  className={`m3-dropdown-chevron ${headerMenu === 'copy' ? 'open' : ''}`}
                />
              </button>

              {headerMenu === 'copy' && (
                <div
                  className="m3-dropdown-menu section-action-menu right-aligned"
                  role="menu"
                  aria-label="Copia nota nella sezione"
                >
                  <div className="m3-dropdown-header">Copia nota in...</div>
                  {onTransferNote && (
                    <button type="button" className="m3-dropdown-item" role="menuitem" onClick={() => {
                      setHeaderMenu(null);
                      setMobileHeaderActionsOpen(false);
                      onTransferNote(lockedNoteId);
                    }}>
                      <span className="m3-dropdown-item-main">Trasferisci in un altro ambiente</span>
                    </button>
                  )}
                  <div className="m3-dropdown-scroll">
                    {copyTargetSections.map((sec) => {
                      const secPal = SECTION_PALETTES[sec.color] || SECTION_PALETTES.sage;
                      const isPinned = sec.isDefault || sec.id === 'giornata';
                      const isCurrent = sec.id === section.id;
                      return (
                        <button
                          key={sec.id}
                          type="button"
                          role="menuitem"
                          className="m3-dropdown-item"
                          onClick={() => {
                            setHeaderMenu(null);
                            setMobileHeaderActionsOpen(false);
                            onCopyNoteToSection(lockedNoteId, sec.id);
                          }}
                        >
                          <span className="m3-dropdown-item-main">
                            {isPinned ? (
                              <CalendarDays size={12} style={{ flexShrink: 0 }} />
                            ) : (
                              <span
                                className="section-dot"
                                style={{ background: secPal.dot, width: 8, height: 8 }}
                              />
                            )}
                            <span>{sec.name}</span>
                            {isCurrent && <span className="m3-dropdown-badge">Duplica qui</span>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Link & Sync (shown only when not already synced) */}
            {onOpenLinkSync &&
              !(
                note.syncGroupId &&
                allNotes.some(
                  (n) =>
                    !n.deleted &&
                    n.id !== note.id &&
                    (n.syncGroupId === note.syncGroupId ||
                      hasSyncedDateBlock(n.contentHtml, note.syncGroupId!))
                )
              ) && (
                <button
                  type="button"
                  className="pill-btn"
                  style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                  title="Collega e sincronizza questa nota con un'altra nota o box data"
                  onClick={() => {
                    setHeaderMenu(null);
                    setMobileHeaderActionsOpen(false);
                    onOpenLinkSync(note);
                  }}
                >
                  <Link2 size={12} /> Collega
                </button>
              )}

            {onShowHistory && (
              <button
                type="button"
                className="pill-btn"
                style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                onClick={() => {
                  setHeaderMenu(null);
                  setMobileHeaderActionsOpen(false);
                  onShowHistory();
                }}
              >
                <History size={12} /> Cronologia
              </button>
            )}
            {/* Export Note */}
            <div className="m3-dropdown-anchor">
              <button
                type="button"
                className={`pill-btn ${headerMenu === 'export' ? 'tonal' : ''}`}
                style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                title="Esporta questa nota (.pdf, .txt, .md, Word)"
                onClick={() => setHeaderMenu((m) => (m === 'export' ? null : 'export'))}
              >
                <Download size={12} /> Esporta
                <ChevronDown
                  size={11}
                  className={`m3-dropdown-chevron ${headerMenu === 'export' ? 'open' : ''}`}
                />
              </button>

              {headerMenu === 'export' && (
                <div
                  className="m3-dropdown-menu section-action-menu right-aligned"
                  role="menu"
                  aria-label="Esporta nota"
                >
                  <div className="m3-dropdown-header">Esporta nota come...</div>
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    onClick={() => {
                      setHeaderMenu(null);
                      setMobileHeaderActionsOpen(false);
                      exportSingleNotePdf(getLiveNoteForExport(), section);
                    }}
                  >
                    <span className="m3-dropdown-item-main">
                      <span>PDF</span>
                      <span className="m3-dropdown-badge">.pdf</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    onClick={() => {
                      setHeaderMenu(null);
                      setMobileHeaderActionsOpen(false);
                      exportSingleNoteWord(getLiveNoteForExport(), section);
                    }}
                  >
                    <span className="m3-dropdown-item-main">
                      <span>Word</span>
                      <span className="m3-dropdown-badge">.doc</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    onClick={() => {
                      setHeaderMenu(null);
                      setMobileHeaderActionsOpen(false);
                      exportSingleNoteMarkdown(getLiveNoteForExport(), section);
                    }}
                  >
                    <span className="m3-dropdown-item-main">
                      <span>Markdown</span>
                      <span className="m3-dropdown-badge">.md</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    onClick={() => {
                      setHeaderMenu(null);
                      setMobileHeaderActionsOpen(false);
                      exportSingleNoteTxt(getLiveNoteForExport(), section);
                    }}
                  >
                    <span className="m3-dropdown-item-main">
                      <span>Testo semplice</span>
                      <span className="m3-dropdown-badge">.txt</span>
                    </span>
                  </button>
                </div>
              )}
            </div>

            <AiAssistButton
              variant="pill"
              contextLabel={`Nota: ${note.title.trim() || 'Senza titolo'}`}
              onBeforeOpen={() => {
                setHeaderMenu(null);
                setMobileHeaderActionsOpen(false);
              }}
              getSourceText={() => {
                aiSelectionRangeRef.current = null;
                if (editor && !editor.isDestroyed) {
                  const { from, to } = editor.state.selection;
                  if (from !== to) {
                    const selected = editor.state.doc.textBetween(from, to, '\n').trim();
                    if (selected) {
                      aiSelectionRangeRef.current = { from, to };
                      return selected;
                    }
                  }
                  return htmlToPlainText(editor.getHTML());
                }
                return htmlToPlainText(note.contentHtml || '');
              }}
              onApplyHtml={(html, mode) => {
                const selRange = aiSelectionRangeRef.current;
                aiSelectionRangeRef.current = null;
                if (editor && !editor.isDestroyed) {
                  if (mode === 'replace') {
                    if (selRange) {
                      const maxPos = editor.state.doc.content.size;
                      const from = Math.max(0, Math.min(selRange.from, maxPos));
                      const to = Math.max(from, Math.min(selRange.to, maxPos));
                      if (from < to) {
                        editor.chain().focus().insertContentAt({ from, to }, html).run();
                        return;
                      }
                    }
                    editor.chain().focus().setContent(html, true).run();
                  } else {
                    editor.chain().focus('end').insertContent(html).run();
                  }
                } else {
                  const nextHtml =
                    mode === 'replace' ? html : `${note.contentHtml || ''}${html}`;
                  onPatchNote(lockedNoteId, { contentHtml: nextHtml });
                }
              }}
            />

            <button
              type="button"
              className="icon-btn-sm trash-hover-danger"
              title="Sposta nota nel Cestino"
              onClick={() => {
                setHeaderMenu(null);
                setMobileHeaderActionsOpen(false);
                closeFullscreen();
                onRequestDeleteNote(note);
              }}
            >
              <Trash2 size={14} />
            </button>

            <button
              type="button"
              className={isFullscreen ? 'pill-btn tonal' : 'icon-btn-sm'}
              style={isFullscreen ? { height: 26, fontSize: 11.5, padding: '0 10px' } : undefined}
              title={isFullscreen ? 'Esci da tutto schermo (Esc)' : 'Apri nota a tutto schermo'}
              aria-label={isFullscreen ? 'Esci da tutto schermo' : 'Apri nota a tutto schermo'}
              onClick={() => {
                setHeaderMenu(null);
                setMobileHeaderActionsOpen(false);
                if (isFullscreen) closeFullscreen();
                else openFullscreen();
              }}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 size={12} /> Chiudi tutto schermo
                </>
              ) : (
                <Maximize2 size={13} />
              )}
            </button>
          </div>
        </div>

        <input
          ref={titleInputRef}
          className="editor-title-input"
          value={note.title}
          placeholder="Titolo della nota..."
          onChange={(e) => onPatchNote(lockedNoteId, { title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
              e.preventDefault();
              editor?.commands.focus('start');
            }
          }}
        />

        <div className="editor-meta-row">
          {note.linkedEvent && (
            <>
              {(() => {
                const badge = resolveCalendarBadge(note.linkedEvent, availableGoogleCalendars);
                return (
                  <span
                    className={`provider-badge ${note.linkedEvent.provider}`}
                    style={badge.style}
                  >
                    {badge.isOfficialTeams ? (
                      <Video size={11} />
                    ) : badge.dotColor ? (
                      <span
                        className="provider-badge-dot"
                        style={{ background: badge.dotColor }}
                      />
                    ) : (
                      <Video size={11} />
                    )}
                    {badge.label} · {note.linkedEvent.title}
                  </span>
                );
              })()}
              <EditableTimeChip
                startTime={note.linkedEvent.startTime}
                endTime={note.linkedEvent.endTime}
                readOnly
              />
              <EventPeopleBadge
                organizer={note.linkedEvent.organizer}
                attendees={note.linkedEvent.attendees}
                optionalAttendees={note.linkedEvent.optionalAttendees}
              />
            </>
          )}
          <SyncedCopiesBadge
            note={note}
            allNotes={allNotes}
            sections={sections}
            onJumpToNote={onJumpToNote}
            onUnlinkCopy={onUnlinkSyncedCopy}
          />
          {searchJumpTarget &&
            searchJumpTarget.noteId === lockedNoteId &&
            searchJumpTarget.query && (
              <span className="meta-chip search-highlight-chip">
                Evidenziato: «{searchJumpTarget.query}»
                <button
                  type="button"
                  title="Rimuovi evidenziazione ricerca"
                  onClick={() => onClearSearchHighlight?.()}
                  style={{ display: 'inline-flex', marginLeft: 3 }}
                >
                  <X size={11} />
                </button>
              </span>
            )}
          <span className="meta-chip">
            {saveLabel ??
              (formattedUpdatedTime
                ? `Salvata sul dispositivo · ${formattedUpdatedTime}`
                : 'Salvata sul dispositivo')}
          </span>
        </div>
      </div>

      {/* Floating Material 3 Expressive Pill Toolbar */}
      <div className="toolbar-wrap" ref={toolbarRef}>
        <div
          className={`m3-toolbar ${mobileToolsExpanded ? 'mobile-expanded' : ''}`}
          role="toolbar"
          aria-label="Formattazione testo"
        >
          {showExtraTools && (
            <span className="tb-mobile-extra-inline">
              <TypographyMenuButton
                selectionFontFamily={selectionFontFamily}
                selectionFontSize={selectionFontSize}
                selectionLineHeight={selectionLineHeight}
                baseFontFamily={defaultNoteFontFamily}
                baseFontSize={defaultNoteFontSize}
                baseLineHeight={defaultNoteLineHeight}
                onChangeFontFamily={applySelectionFontFamily}
                onChangeFontSize={applySelectionFontSize}
                onChangeLineHeight={applySelectionLineHeight}
              />
              <span className="tb-divider" />
            </span>
          )}

          <button
            type="button"
            className={`tb-btn ${editor?.isActive('bold') ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!editor) return;
              if (hasMultiSelection(editor)) {
                toggleMarkAcrossSelections(editor, 'bold');
              } else {
                editor.chain().focus().toggleBold().run();
              }
            }}
            title="Grassetto (Ctrl+B)"
          >
            <Bold size={15} />
          </button>
          <button
            type="button"
            className={`tb-btn ${editor?.isActive('italic') ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!editor) return;
              if (hasMultiSelection(editor)) {
                toggleMarkAcrossSelections(editor, 'italic');
              } else {
                editor.chain().focus().toggleItalic().run();
              }
            }}
            title="Corsivo (Ctrl+I)"
          >
            <Italic size={15} />
          </button>
          {showExtraTools && (
            <span className="tb-mobile-extra-inline">
              <button
                type="button"
                className={`tb-btn ${editor?.isActive('underline') ? 'active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (!editor) return;
                  if (hasMultiSelection(editor)) {
                    toggleMarkAcrossSelections(editor, 'underline');
                  } else {
                    editor.chain().focus().toggleUnderline().run();
                  }
                }}
                title="Sottolineato (Ctrl+U)"
              >
                <UnderlineIcon size={15} />
              </button>
              <button
                type="button"
                className={`tb-btn ${editor?.isActive('strike') ? 'active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (!editor) return;
                  if (hasMultiSelection(editor)) {
                    toggleMarkAcrossSelections(editor, 'strike');
                  } else {
                    editor.chain().focus().toggleStrike().run();
                  }
                }}
                title="Barrato (Ctrl+Shift+S)"
              >
                <Strikethrough size={15} />
              </button>

              <TextColorButtons editor={editor} iconSize={15} />
              <TextAlignButton editor={editor} iconSize={15} />
            </span>
          )}

          <span className="tb-divider" />

          <button
            type="button"
            className={`tb-btn ${editor?.isActive('taskList') ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor?.chain().focus().toggleTaskList().run()}
            title="Checkbox / Checklist"
          >
            <CheckSquare size={15} />
          </button>
          <BulletListButton editor={editor} iconSize={15} />
          <SymbolPickerButton editor={editor} />

          {showExtraTools && (
            <span className="tb-mobile-extra-inline">
              <span className="tb-divider" />
              <InsertMenuButton
                editor={editor}
                onPickImage={() => imageInputRef.current?.click()}
              />
              <span className="tb-divider" />
            </span>
          )}

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: 'none' }}
            onChange={async (e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = '';
              if (!editor || editor.isDestroyed || files.length === 0) return;
              for (const f of files) {
                if (editor.isDestroyed) break;
                try {
                  await insertImageFileIntoEditor(editor, f);
                } catch (err) {
                  console.error('Errore caricamento immagine:', err);
                }
              }
            }}
          />

          {dateBlockSort?.sortable && (
            <div className="m3-dropdown-anchor" ref={sortDateBlocksAnchorRef}>
              <button type="button" className="tb-btn" aria-label="Ordina box data"
                title="Ordina box data" aria-haspopup="menu" aria-expanded={openMenu === 'sortDateBlocks'}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setOpenMenu((menu) => menu === 'sortDateBlocks' ? null : 'sortDateBlocks')}>
                <ArrowUpDown size={14} />
              </button>
              <ToolbarPopover open={openMenu === 'sortDateBlocks'} anchorRef={sortDateBlocksAnchorRef}
                onClose={() => setOpenMenu((menu) => menu === 'sortDateBlocks' ? null : menu)}
                className="m3-dropdown-menu" role="menu" ariaLabel="Ordina box data">
                {([
                  ['asc', 'Dal più vecchio al più recente'],
                  ['desc', 'Dal più recente al più vecchio'],
                  ['original', 'Ripristina originale'],
                ] as const).map(([direction, label]) => (
                  <button key={direction} type="button" role="menuitem" className="m3-dropdown-item"
                    disabled={direction === 'original' && !dateBlockSort.restorable}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      if (editor?.isEditable) sortDateBlocks(editor, direction);
                      setOpenMenu(null);
                    }}>
                    {label}
                  </button>
                ))}
              </ToolbarPopover>
            </div>
          )}

          <div className="m3-dropdown-anchor" ref={dateBlockAnchorRef}>
            <button
              type="button"
              className={`tb-link-btn ${openMenu === 'dateBlock' ? 'active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (openMenu === 'dateBlock') {
                  setOpenMenu(null);
                } else {
                  setDateBlockDraftIso(todayIso);
                  setDateBlockMonthDate(new Date());
                  setOpenMenu('dateBlock');
                }
              }}
              title="Inserisci un blocco associato a una data all'interno della nota"
            >
              <CalendarPlus size={13} />
              <span>Data</span>
            </button>

            <ToolbarPopover
              open={openMenu === 'dateBlock'}
              anchorRef={dateBlockAnchorRef}
              onClose={() => setOpenMenu((m) => (m === 'dateBlock' ? null : m))}
              className="m3-dropdown-menu date-block-cal-popover"
              role="dialog"
              ariaLabel="Inserisci blocco data"
            >
              <div className="mini-cal-header">
                <CalendarMonthNavigation date={dateBlockMonthDate} onChange={setDateBlockMonthDate} />
                <button
                  type="button"
                  className="oggi-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setDateBlockDraftIso(todayIso);
                    setDateBlockMonthDate(new Date());
                  }}
                >
                  Oggi
                </button>
              </div>

              <div className="cal-weekdays">
                {WEEKDAYS_IT.map((d, idx) => (
                  <span key={idx}>{d}</span>
                ))}
              </div>

              <div className="cal-grid">
                {dateBlockMonthDays.map((day) => {
                  const iso = format(day, 'yyyy-MM-dd');
                  const isSelected = iso === dateBlockDraftIso;
                  const isTodayDay = iso === todayIso;
                  const inMonth = isSameMonth(day, dateBlockMonthDate);
                  return (
                    <button
                      key={iso}
                      type="button"
                      className={`cal-day ${!inMonth ? 'other-month' : ''} ${
                        isTodayDay ? 'is-today' : ''
                      } ${isSelected ? 'selected' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setDateBlockDraftIso(iso);
                        if (!inMonth) setDateBlockMonthDate(day);
                      }}
                      onDoubleClick={() => {
                        editor?.commands.insertDateSection(iso);
                        setOpenMenu(null);
                      }}
                    >
                      <span>{format(day, 'd')}</span>
                    </button>
                  );
                })}
              </div>

              <div className="date-block-cal-footer">
                <span className="date-block-cal-selected">
                  {(() => {
                    const parsedDraft = parseISO(dateBlockDraftIso);
                    return Number.isNaN(parsedDraft.getTime())
                      ? dateBlockDraftIso
                      : format(parsedDraft, 'EEE d MMM yyyy', { locale: it });
                  })()}
                </span>
                <button
                  type="button"
                  className="pill-btn primary date-block-insert-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    editor?.commands.insertDateSection(dateBlockDraftIso);
                    setOpenMenu(null);
                  }}
                >
                  <Plus size={13} /> Inserisci box data
                </button>
              </div>
            </ToolbarPopover>
          </div>

          <button
            type="button"
            className={`tb-link-btn mobile-toolbar-more-btn ${mobileToolsExpanded ? 'active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMobileToolsExpanded((v) => !v)}
            title={mobileToolsExpanded ? 'Nascondi strumenti aggiuntivi' : 'Mostra tutti gli strumenti di formattazione'}
          >
            <SlidersHorizontal size={13} />
            <span>{mobileToolsExpanded ? 'Meno' : 'Strumenti'}</span>
          </button>
        </div>
      </div>
      </div>

      {/* Rich Text Body — uses this note's own base font, size & line-height */}
      <div
        className="editor-body-scroll"
        ref={bodyScrollRef}
        style={
          buildNoteTypographyVars(
            defaultNoteFontSize,
            defaultNoteFontFamily,
            defaultNoteLineHeight
          ) as React.CSSProperties
        }
      >
        <NoteTypographyContext.Provider value={noteTypography}>
          <div
            className="note-paper"
            style={{ '--note-page-count': paperPageCount } as React.CSSProperties}
            onClick={(event) => {
              if (event.target === event.currentTarget) editor?.commands.focus('end');
            }}
          >
            {!isMobileViewport && Array.from({ length: paperPageCount }, (_, index) => (
              <div
                key={index}
                className="note-paper-guide"
                aria-hidden="true"
                style={{ top: `calc(var(--a4-page-min-height) * ${index})` }}
              >
                <span className="note-paper-page-number">{index + 1}</span>
              </div>
            ))}
            <EditorContent editor={editor} className="note-paper-content" />
          </div>
        </NoteTypographyContext.Provider>
        <SelectionAiBubble
          editor={editor}
          contextLabel={`Nota: ${note.title.trim() || 'Senza titolo'}`}
        />
      </div>
      <ScrollJumpButton scrollRef={bodyScrollRef} resetKey={note.id} />
      </main>
    </>
  );
};

export const NoteEditor: React.FC<NoteEditorProps> = ({
  note,
  section,
  sections,
  allNotes,
  availableGoogleCalendars = [],
  defaultNoteFontSize = DEFAULT_SIZE,
  defaultNoteFontFamily = DEFAULT_FONT_FAMILY,
  defaultNoteLineHeight = DEFAULT_LINE_HEIGHT,
  autoFocusTitle,
  onConsumeFocusTitle,
  searchJumpTarget = null,
  onClearSearchHighlight,
  onMobileBack,
  onPatchNote,
  saveLabel,
  onShowHistory,
  onTransferNote,
  onMoveNoteToSection,
  onCopyNoteToSection,
  onJumpToNote,
  onUnlinkSyncedCopy,
  onOpenLinkSync,
  onRequestDeleteNote,
  onCreateNote,
}) => {
  if (!note) {
    return (
      <main className="editor-sheet">
        <div className="empty-editor">
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 16,
              background: 'var(--accent-container)',
              color: 'var(--accent-on-container)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Plus size={22} />
          </div>
          <div>
            <div
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: 16,
                fontWeight: 700,
                color: 'var(--text-primary)',
                marginBottom: 4,
              }}
            >
              Nessuna nota selezionata
            </div>
            <div style={{ fontSize: 13 }}>
              Crea una nuova nota per oggi in <strong>{section.name}</strong>.
            </div>
          </div>
          <button type="button" className="pill-btn primary" onClick={onCreateNote}>
            <Plus size={14} /> Crea nuova nota
          </button>
        </div>
      </main>
    );
  }

  return (
    <ActiveNoteEditor
      key={note.id}
      note={note}
      section={section}
      sections={sections}
      allNotes={allNotes}
      availableGoogleCalendars={availableGoogleCalendars}
      defaultNoteFontSize={defaultNoteFontSize}
      defaultNoteFontFamily={defaultNoteFontFamily}
      defaultNoteLineHeight={defaultNoteLineHeight}
      autoFocusTitle={autoFocusTitle}
      onConsumeFocusTitle={onConsumeFocusTitle}
      searchJumpTarget={searchJumpTarget}
      onClearSearchHighlight={onClearSearchHighlight}
      onMobileBack={onMobileBack}
      onPatchNote={onPatchNote}
      saveLabel={saveLabel}
      onShowHistory={onShowHistory}
      onTransferNote={onTransferNote}
      onMoveNoteToSection={onMoveNoteToSection}
      onCopyNoteToSection={onCopyNoteToSection}
      onJumpToNote={onJumpToNote}
      onUnlinkSyncedCopy={onUnlinkSyncedCopy}
      onOpenLinkSync={onOpenLinkSync}
      onRequestDeleteNote={onRequestDeleteNote}
    />
  );
};
