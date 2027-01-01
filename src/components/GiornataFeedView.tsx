import { NoteStylesMenu } from './NoteStylesMenu';
import { expandNoteOutlineHtml } from '../utils/noteOutline';
import { BulkItemCheckbox, BulkSelectionBar, BulkSelectionToggle, bulkCalendarEventKey, type BulkSelectionControls } from './BulkSelection';
import { unwrapPastedDateBlocks } from '../extensions/DateSectionBlock';
import { calendarMonthDays, giornataCalendarRange } from '../utils/calendarMonthDays';
import { CalendarMonthNavigation } from './CalendarMonthNavigation';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  startOfMonth,
  subYears,
  format,
  isSameMonth,
  isValid,
  parseISO,
} from 'date-fns';
import { it } from 'date-fns/locale';
import {
  Bold,
  Calendar,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  FolderInput,
  Italic,
  History,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  MoreVertical,
  PenLine,
  Plus,
  SlidersHorizontal,
  Strikethrough,
  Trash2,
  Underline as UnderlineIcon,
  Video,
  X,
} from 'lucide-react';
import { SECTION_PALETTES } from '../theme';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_SIZE,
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
import { getSelectionFontSize } from '../extensions/FontSize';
import { NoteTypographyContext } from '../utils/dateBlockContext';
import { DEFAULT_LINE_HEIGHT } from '../extensions/LineHeight';
import {
  exportSingleNoteMarkdown,
  exportSingleNoteTxt,
  exportSingleNoteWord,
  exportSingleNotePdf,
} from '../utils/exportNotes';
import { NOTE_DRAG_MIME } from './CalendarColumn';
import { SyncedCopiesBadge, buildSyncGroupIndex } from './SyncedCopiesBadge';
import { EditableTimeChip } from './EditableTimeChip';
import { TextColorButtons } from './TextColorButtons';
import { TextAlignButton } from './TextAlignButton';
import { BulletListButton } from './BulletListButton';
import { SymbolPickerButton } from './SymbolPickerButton';
import { TypographyMenuButton } from './TypographyMenuButton';
import { InsertMenuButton } from './InsertMenuButton';
import { EventPeopleBadge } from './EventPeopleBadge';
import { AiAssistButton } from './AiAssistButton';
import { SelectionAiBubble } from './SelectionAiBubble';
import { htmlToPlainText } from '../services/aiService';
import { hasSyncedDateBlock, normalizeHtmlForEditorCompare } from '../utils/dateBlockSync';
import { sanitizeNoteHtml } from '../utils/sanitizeHtml';
import { createId } from '../utils/createId';
import { isNoteContentEmpty } from '../utils/noteContent';
import { resolveCalendarBadge } from '../utils/calendarBadge';
import { GiornataTodoCard, isTodoCreatedNote } from './GiornataTodoCard';
import type { NotePatch } from './NoteEditor';
import type { CalendarEvent, GiornataDateVisibility, GoogleCalendarInfo, Note, Section } from '../types';

const WEEKDAYS_IT = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];
const MODAL_DIALOG_SELECTOR =
  '.modal-overlay, dialog[open], [role="dialog"], .note-citation-backdrop, .m3-datepicker-backdrop';

function hasUnwrittenEventComment(note: Note | null | undefined): boolean {
  return Boolean(note?.linkedEvent && !note.syncGroupId && isNoteContentEmpty(note.contentHtml));
}

function hasGiornataNoteContent(note: Note): boolean {
  const isCalendarNote = note.linkedEvent && !note.linkedEvent.id.startsWith('local_');
  return !note.deleted && (
    !isNoteContentEmpty(note.contentHtml) || (!isCalendarNote && Boolean(note.title.trim()))
  );
}

function timeSortKey(raw: string | undefined | null): number {
  if (!raw) return 99999;
  const trimmed = raw.trim();
  if (!trimmed) return 99999;
  if (/tutto il giorno/i.test(trimmed)) return -1;
  const m = trimmed.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return 99999;
  return Number(m[1]) * 60 + Number(m[2]);
}

const NOTE_PREVIEW_HEIGHT = 248;
const MAX_RECENT_LIVE_EDITORS = 4;

function isMobileDocScroll(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('mobile-doc-scroll')
  );
}

function getFeedScrollY(scroller: HTMLElement | null | undefined): number {
  return isMobileDocScroll() ? window.scrollY : (scroller ? scroller.scrollTop : 0);
}

function setFeedScrollY(scroller: HTMLElement | null | undefined, y: number): void {
  const until = String(performance.now() + 500);
  document.documentElement.dataset.ignoreTopbarScrollUntil = until;
  if (scroller) scroller.dataset.ignoreTopbarScrollUntil = until;
  const clamped = Math.max(0, Math.round(y));
  if (isMobileDocScroll()) {
    window.scrollTo(0, clamped);
  } else if (scroller) {
    scroller.scrollTop = clamped;
  }
}

/**
 * Notes containing custom React NodeViews with absolute positioning, crops,
 * code syntax highlighting, or embedded date blocks mount TipTap directly so
 * their visuals match 1:1. All other notes use an ultra-fast sanitized HTML
 * preview until clicked/focused.
 */
function needsLiveNodeViewPreview(html: string | undefined | null): boolean {
  if (!html) return false;
  return (
    html.includes('data-note-textbox') ||
    html.includes('data-align="free"') ||
    html.includes('data-crop-') ||
    html.includes('data-type="date-section"')
  );
}

type PendingPreviewInteraction =
  | { type: 'caret'; x: number; y: number }
  | { type: 'checkbox'; index: number }
  | { type: 'focus' };

interface FeedNoteBodyProps {
  note: Note;
  isLive: boolean;
  defaultNoteFontSize: number;
  defaultNoteFontFamily: string;
  defaultNoteLineHeight: string;
  autoFocus?: boolean;
  collapsible?: boolean;
  searchHighlightQuery?: string;
  searchHighlightToken?: number;
  onActivate?: (noteId: string) => void;
  onRequestMobileKbdBridge?: () => void;
  onPatchNote: (noteId: string, patch: NotePatch) => void;
  onEditorFocus: (editor: Editor, note: Note) => void;
  onEditorBlur?: (editor: Editor, note: Note, event?: FocusEvent) => void;
}

interface FeedNoteEditorProps {
  note: Note;
  noteTypography: { noteId: string; fontSize: number; fontFamily: string; lineHeight: string };
  autoFocus: boolean;
  collapsible: boolean;
  searchHighlightQuery: string;
  searchHighlightToken: number;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  pendingInteractionRef: React.MutableRefObject<PendingPreviewInteraction | null>;
  onPatchNote: (noteId: string, patch: NotePatch) => void;
  onEditorFocus: (editor: Editor, note: Note) => void;
  onEditorBlur?: (editor: Editor, note: Note, event?: FocusEvent) => void;
  onOverflowChange: (overflows: boolean, shouldExpand: boolean) => void;
}

const FeedNoteEditor: React.FC<FeedNoteEditorProps> = ({
  note,
  noteTypography,
  autoFocus,
  collapsible,
  searchHighlightQuery,
  searchHighlightToken,
  bodyRef,
  pendingInteractionRef,
  onPatchNote,
  onEditorFocus,
  onEditorBlur,
  onOverflowChange,
}) => {
  const lockedNoteId = note.id;
  const noteRef = useRef<Note>(note);
  noteRef.current = note;
  const onPatchNoteRef = useRef(onPatchNote);
  const onEditorFocusRef = useRef(onEditorFocus);
  const onEditorBlurRef = useRef(onEditorBlur);
  const onOverflowChangeRef = useRef(onOverflowChange);
  onPatchNoteRef.current = onPatchNote;
  onEditorFocusRef.current = onEditorFocus;
  onEditorBlurRef.current = onEditorBlur;
  onOverflowChangeRef.current = onOverflowChange;

  const initialContentRef = useRef<string>(note.contentHtml || '');
  const lastKnownHtmlRef = useRef<string>(note.contentHtml || '');
  const lastIncomingHtmlRef = useRef<string>(note.contentHtml || '');
  const isApplyingRemoteRef = useRef<boolean>(false);

  const pendingPatchTimerRef = useRef<number | null>(null);
  const editorRef = useRef<Editor | null>(null);

  const flushPendingHtml = useCallback((ed?: Editor | null) => {
    if (pendingPatchTimerRef.current !== null) {
      window.clearTimeout(pendingPatchTimerRef.current);
      pendingPatchTimerRef.current = null;
    }
    const target = ed ?? editorRef.current;
    if (!target || target.isDestroyed || isApplyingRemoteRef.current) return;
    const html = target.getHTML();
    if (html !== lastKnownHtmlRef.current) {
      lastKnownHtmlRef.current = html;
      onPatchNoteRef.current(lockedNoteId, { contentHtml: html });
    }
  }, [lockedNoteId]);

  const editor = useEditor({
    extensions: EDITOR_EXTENSIONS,
    shouldRerenderOnTransaction: false,
    editorProps: {
      transformPasted: unwrapPastedDateBlocks,
      attributes: {
        autocapitalize: 'sentences',
        autocorrect: 'on',
        spellcheck: 'true',
        enterkeyhint: 'enter',
      },
    },
    content: initialContentRef.current,
    autofocus: autoFocus ? 'end' : false,
    onFocus: ({ editor: ed }) => {
      if (bodyRef.current && bodyRef.current.scrollHeight > NOTE_PREVIEW_HEIGHT) {
        onOverflowChangeRef.current(true, true);
      }
      onEditorFocusRef.current(ed, noteRef.current);
    },
    onBlur: ({ editor: ed, event }) => {
      flushPendingHtml(ed);
      onEditorBlurRef.current?.(ed, noteRef.current, event);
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
  editorRef.current = editor;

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

  // Apply click-to-caret / first-click checkbox handoff captured from static preview
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const pending = pendingInteractionRef.current;
    if (!pending) return;
    pendingInteractionRef.current = null;
    const isMobile = window.innerWidth <= 768;

    if (pending.type === 'checkbox') {
      let seen = 0;
      let targetPos = -1;
      let currentChecked = false;
      editor.state.doc.descendants((node, pos) => {
        if (targetPos >= 0) return false;
        if (node.type.name === 'taskItem') {
          if (seen === pending.index) {
            targetPos = pos;
            currentChecked = Boolean(node.attrs.checked);
            return false;
          }
          seen += 1;
        }
        return true;
      });
      if (targetPos >= 0) {
        const targetNode = editor.state.doc.nodeAt(targetPos);
        if (targetNode) {
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(targetPos, undefined, {
              ...targetNode.attrs,
              checked: !currentChecked,
            })
          );
        }
      }
      return;
    }

    if (pending.type === 'caret') {
      const hit = editor.view.posAtCoords({ left: pending.x, top: pending.y });
      const targetPos = hit ? hit.pos : 'end';
      editor.commands.focus(targetPos, { scrollIntoView: false });
      return;
    }

    editor.commands.focus('end', isMobile ? { scrollIntoView: false } : undefined);
  }, [editor, pendingInteractionRef]);

  // Ensure editor receives focus immediately when autoFocus is requested (including mobile keyboard handoff)
  useEffect(() => {
    if (!editor || editor.isDestroyed || !autoFocus) return;
    const isMobile = window.innerWidth <= 768;
    editor.commands.focus('end', isMobile ? { scrollIntoView: false } : undefined);
    const raf = requestAnimationFrame(() => {
      if (!editor.isDestroyed) {
        editor.commands.focus('end', isMobile ? { scrollIntoView: false } : undefined);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [autoFocus, editor]);

  // Apply external sync updates cleanly without clobbering cursor or echoing back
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

  // Apply temporary yellow search match highlights inside this note body
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    setSearchHighlight(editor, searchHighlightQuery || '');
  }, [editor, searchHighlightQuery, searchHighlightToken]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!collapsible || !body) return;
    const measure = () => {
      const overflows = body.scrollHeight > NOTE_PREVIEW_HEIGHT;
      onOverflowChangeRef.current(overflows, Boolean(overflows && editor?.isFocused));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [collapsible, editor, bodyRef]);

  return (
    <NoteTypographyContext.Provider value={noteTypography}>
      <EditorContent editor={editor} />
    </NoteTypographyContext.Provider>
  );
};

interface FeedNoteStaticPreviewProps {
  noteId: string;
  contentHtml: string;
  collapsible: boolean;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  pendingInteractionRef: React.MutableRefObject<PendingPreviewInteraction | null>;
  onActivate?: (noteId: string) => void;
  onRequestMobileKbdBridge?: () => void;
  onOverflowChange: (overflows: boolean, shouldExpand: boolean) => void;
}

const FeedNoteStaticPreview: React.FC<FeedNoteStaticPreviewProps> = React.memo(({
  noteId,
  contentHtml,
  collapsible,
  bodyRef,
  pendingInteractionRef,
  onActivate,
  onRequestMobileKbdBridge,
  onOverflowChange,
}) => {
  const sanitizedHtml = useMemo(
    () => (contentHtml ? expandNoteOutlineHtml(sanitizeNoteHtml(contentHtml)) : '<p></p>'),
    [contentHtml]
  );
  const onOverflowChangeRef = useRef(onOverflowChange);
  onOverflowChangeRef.current = onOverflowChange;

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!collapsible || !body) return;
    onOverflowChangeRef.current(body.scrollHeight > NOTE_PREVIEW_HEIGHT, false);
  }, [collapsible, sanitizedHtml, bodyRef]);

  const handleLoadCapture = () => {
    const body = bodyRef.current;
    if (!collapsible || !body) return;
    if (body.scrollHeight > NOTE_PREVIEW_HEIGHT) {
      onOverflowChangeRef.current(true, false);
    }
  };

  const touchTapRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    scrollTop: number;
    target: HTMLElement;
  } | null>(null);

  const getFeedScrollTop = (el: HTMLElement | null): number => {
    const scroller = el?.closest('.giornata-feed-scroll') as HTMLElement | null;
    return getFeedScrollY(scroller);
  };

  const activateFromTarget = (target: HTMLElement, clientX: number, clientY: number, event?: React.PointerEvent<HTMLDivElement>) => {
    if (target.closest('a[href]')) return;

    const checkboxEl = (
      target.closest('input[type="checkbox"]') ||
      target.closest('li[data-type="taskItem"] > label')?.querySelector('input[type="checkbox"]')
    ) as HTMLInputElement | null;

    if (checkboxEl && bodyRef.current) {
      event?.preventDefault();
      event?.stopPropagation();
      const allCheckboxes = Array.from(
        bodyRef.current.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
      );
      const index = allCheckboxes.indexOf(checkboxEl);
      if (index >= 0) {
        pendingInteractionRef.current = { type: 'checkbox', index };
        onActivate?.(noteId);
        return;
      }
    }

    pendingInteractionRef.current = { type: 'caret', x: clientX, y: clientY };
    onRequestMobileKbdBridge?.();
    onActivate?.(noteId);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('a[href]')) return;

    // On touch/pen, wait for pointerup to confirm this is a real tap and not a scroll gesture.
    if (event.pointerType !== 'mouse') {
      touchTapRef.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        scrollTop: getFeedScrollTop(event.currentTarget),
        target,
      };
      return;
    }

    activateFromTarget(target, event.clientX, event.clientY, event);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const pending = touchTapRef.current;
    if (!pending || event.pointerId !== pending.pointerId) return;
    if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 8) {
      touchTapRef.current = null;
    }
  };

  const handlePointerCancel = () => {
    touchTapRef.current = null;
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const pending = touchTapRef.current;
    touchTapRef.current = null;
    if (!pending || event.pointerId !== pending.pointerId) return;
    if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 8) return;
    if (Math.abs(getFeedScrollTop(event.currentTarget) - pending.scrollTop) > 2) return;
    // If the user long-pressed or double-tapped to select a word, preserve native selection instead of jumping caret
    const domSel = window.getSelection();
    if (domSel && !domSel.isCollapsed && domSel.toString().trim().length > 0) return;
    activateFromTarget(pending.target, event.clientX, event.clientY, event);
  };

  const isTouchDevice =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(pointer: coarse)').matches);

  const handleFocus = () => {
    // Ignore premature focus on touch devices so taps/long-presses never jump the cursor to the end
    if (isTouchDevice || touchTapRef.current) return;
    if (!pendingInteractionRef.current) {
      pendingInteractionRef.current = { type: 'focus' };
    }
    onActivate?.(noteId);
  };

  return (
    <div
      className="tiptap ProseMirror giornata-static-preview"
      tabIndex={isTouchDevice ? undefined : 0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onFocus={handleFocus}
      onLoadCapture={handleLoadCapture}
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
    />
  );
});

const FeedNoteBody: React.FC<FeedNoteBodyProps> = React.memo(({
  note,
  isLive,
  defaultNoteFontSize,
  defaultNoteFontFamily,
  defaultNoteLineHeight,
  autoFocus = false,
  collapsible = false,
  searchHighlightQuery = '',
  searchHighlightToken = 0,
  onActivate,
  onRequestMobileKbdBridge,
  onPatchNote,
  onEditorFocus,
  onEditorBlur,
}) => {
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollAfterCollapse = useRef(false);
  const pendingInteractionRef = useRef<PendingPreviewInteraction | null>(null);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const typographyNote = hasUnwrittenEventComment(note) ? null : note;
  const fontSize = typographyNote?.defaultFontSize ?? defaultNoteFontSize;
  const fontFamily = typographyNote?.defaultFontFamily ?? defaultNoteFontFamily;
  const lineHeight = typographyNote?.defaultLineHeight ?? defaultNoteLineHeight;
  const noteTypography = useMemo(
    () => ({ noteId: note.id, fontSize, fontFamily, lineHeight }),
    [note.id, fontSize, fontFamily, lineHeight]
  );
  const noteTypographyVars = useMemo(
    () => buildNoteTypographyVars(fontSize, fontFamily, lineHeight) as React.CSSProperties,
    [fontSize, fontFamily, lineHeight]
  );

  const handleOverflowChange = useCallback((overflows: boolean, shouldExpand: boolean) => {
    setHasOverflow((prev) => (prev === overflows ? prev : overflows));
    if (shouldExpand) setExpanded(true);
  }, []);

  useEffect(() => {
    if (collapsible && searchHighlightToken && searchHighlightQuery) setExpanded(true);
  }, [collapsible, searchHighlightQuery, searchHighlightToken]);

  const collapsed = collapsible && hasOverflow && !expanded;
  useLayoutEffect(() => {
    if (!collapsed || !scrollAfterCollapse.current) return;
    scrollAfterCollapse.current = false;
    const card = bodyRef.current?.closest('.giornata-note-card, .giornata-event-card');
    const feed = card?.closest('.giornata-feed-scroll');
    if (!card || !feed) return;
    const dayHeader = card.closest('.giornata-day-block')?.querySelector('.giornata-day-header');
    const headerHeight = dayHeader?.getBoundingClientRect().height ?? 0;
    const stickyHeader = card.closest('.giornata-sheet')?.querySelector('.giornata-sticky-header');
    const feedTop = feed.getBoundingClientRect().top;
    const visualTop = stickyHeader
      ? Math.max(isMobileDocScroll() ? 0 : feedTop, stickyHeader.getBoundingClientRect().bottom)
      : (isMobileDocScroll() ? 0 : feedTop);
    const delta = card.getBoundingClientRect().top - visualTop - headerHeight - 8;
    setFeedScrollY(feed instanceof HTMLElement ? feed : null, getFeedScrollY(feed instanceof HTMLElement ? feed : null) + delta);
  }, [collapsed]);

  return (
    <div className="giornata-note-body" style={noteTypographyVars}>
      <div
        className={collapsed ? 'giornata-note-preview' : undefined}
        style={collapsed ? { maxHeight: NOTE_PREVIEW_HEIGHT } : undefined}
      >
        <div ref={bodyRef}>
          {isLive ? (
            <FeedNoteEditor
              note={note}
              noteTypography={noteTypography}
              autoFocus={autoFocus}
              collapsible={collapsible}
              searchHighlightQuery={searchHighlightQuery}
              searchHighlightToken={searchHighlightToken}
              bodyRef={bodyRef}
              pendingInteractionRef={pendingInteractionRef}
              onPatchNote={onPatchNote}
              onEditorFocus={onEditorFocus}
              onEditorBlur={onEditorBlur}
              onOverflowChange={handleOverflowChange}
            />
          ) : (
            <FeedNoteStaticPreview
              noteId={note.id}
              contentHtml={note.contentHtml || ''}
              collapsible={collapsible}
              bodyRef={bodyRef}
              pendingInteractionRef={pendingInteractionRef}
              onActivate={onActivate}
              onRequestMobileKbdBridge={onRequestMobileKbdBridge}
              onOverflowChange={handleOverflowChange}
            />
          )}
        </div>
      </div>
      {collapsible && hasOverflow && (
        <button type="button" className="m3-dropdown-trigger tonal giornata-note-expand" aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation();
            scrollAfterCollapse.current = expanded;
            setExpanded(!expanded);
          }}>
          {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          {expanded ? 'Riduci' : 'Espandi'}
        </button>
      )}
    </div>
  );
});

interface GiornataFormattingToolbarProps {
  editor: Editor | null;
  baseFontSize: number;
  baseFontFamily: string;
  baseLineHeight: string;
  onPickImage: () => void;
  toolbarRef?: React.RefObject<HTMLDivElement | null>;
  style?: React.CSSProperties;
  compactMobile?: boolean;
}

const GiornataFormattingToolbar: React.FC<GiornataFormattingToolbarProps> = React.memo(({
  editor,
  baseFontSize,
  baseFontFamily,
  baseLineHeight,
  onPickImage,
  toolbarRef,
  style,
  compactMobile = false,
}) => {
  const [selectionFontSize, setSelectionFontSize] = useState<number>(baseFontSize);
  const [selectionFontFamily, setSelectionFontFamily] = useState<string>(baseFontFamily);
  const [selectionLineHeight, setSelectionLineHeight] = useState<string>(baseLineHeight);
  const [, setToolbarTick] = useState(0);
  const [mobileToolsExpanded, setMobileToolsExpanded] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    compactMobile && typeof window !== 'undefined'
      ? window.matchMedia('(max-width: 768px)').matches
      : false
  );

  useEffect(() => {
    if (!compactMobile) {
      setIsMobileViewport(false);
      return;
    }
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = () => setIsMobileViewport(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [compactMobile]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) {
      setSelectionFontSize(baseFontSize);
      setSelectionFontFamily(baseFontFamily);
      setSelectionLineHeight(baseLineHeight);
      return;
    }

    let rafId = 0;
    const syncToolbar = () => {
      if (editor.isDestroyed) return;
      setSelectionFontSize(getSelectionFontSize(editor, baseFontSize));

      const ffAttrs = editor.getAttributes('fontFamily');
      if (ffAttrs?.family) {
        setSelectionFontFamily(String(ffAttrs.family));
      } else if (editor.isActive('resizableTextBox', { isCode: true })) {
        setSelectionFontFamily(INCONSOLATA_FONT_FAMILY);
      } else {
        setSelectionFontFamily(baseFontFamily);
      }

      const pAttrs = editor.getAttributes('paragraph');
      setSelectionLineHeight(
        pAttrs?.lineHeight ? String(pAttrs.lineHeight) : baseLineHeight
      );
      setToolbarTick((t) => t + 1);
    };

    const scheduleSync = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        syncToolbar();
      });
    };

    syncToolbar();
    editor.on('transaction', scheduleSync);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      editor.off('transaction', scheduleSync);
    };
  }, [editor, baseFontSize, baseFontFamily, baseLineHeight]);

  const editorReady = Boolean(editor && !editor.isDestroyed);
  const showExtraTools = !compactMobile || !isMobileViewport || mobileToolsExpanded;

  const toggleActiveMark = (mark: 'bold' | 'italic' | 'underline' | 'strike') => {
    if (!editor || editor.isDestroyed) return;
    if (hasMultiSelection(editor)) {
      toggleMarkAcrossSelections(editor, mark);
    } else if (mark === 'bold') {
      editor.chain().focus().toggleBold().run();
    } else if (mark === 'italic') {
      editor.chain().focus().toggleItalic().run();
    } else if (mark === 'underline') {
      editor.chain().focus().toggleUnderline().run();
    } else {
      editor.chain().focus().toggleStrike().run();
    }
    setToolbarTick((t) => t + 1);
  };

  const applySelectionFontFamily = (nextFamily: string) => {
    setSelectionFontFamily(nextFamily);
    if (!editor || editor.isDestroyed) return;
    const isDefault = nextFamily === baseFontFamily;
    const resolvedVal = nextFamily === DEFAULT_FONT_FAMILY ? 'var(--font-sans)' : nextFamily;
    if (hasMultiSelection(editor)) {
      setFontFamilyAcrossSelections(editor, isDefault ? null : resolvedVal);
      setToolbarTick((t) => t + 1);
      return;
    }
    if (isDefault) {
      editor.chain().focus().unsetFontFamily().run();
    } else {
      editor.chain().focus().setFontFamily(resolvedVal).run();
    }
    setToolbarTick((t) => t + 1);
  };

  const applySelectionFontSize = (nextPx: number) => {
    const clamped = Math.min(36, Math.max(10, nextPx));
    setSelectionFontSize(clamped);
    if (!editor || editor.isDestroyed) return;
    if (hasMultiSelection(editor)) {
      setFontSizeAcrossSelections(
        editor,
        clamped === baseFontSize ? null : `${clamped}px`
      );
      setToolbarTick((t) => t + 1);
      return;
    }
    if (clamped === baseFontSize) {
      editor.chain().focus().unsetFontSize().run();
    } else {
      editor.chain().focus().setFontSize(`${clamped}px`).run();
    }
    setToolbarTick((t) => t + 1);
  };

  const applySelectionLineHeight = (nextLh: string) => {
    setSelectionLineHeight(nextLh);
    if (!editor || editor.isDestroyed) return;
    if (hasMultiSelection(editor)) {
      setLineHeightAcrossSelections(
        editor,
        nextLh === baseLineHeight ? null : nextLh
      );
      setToolbarTick((t) => t + 1);
      return;
    }
    if (nextLh === baseLineHeight) {
      editor.chain().focus().unsetLineHeight().run();
    } else {
      editor.chain().focus().setLineHeight(nextLh).run();
    }
    setToolbarTick((t) => t + 1);
  };

  const bumpTick = useCallback(() => setToolbarTick((t) => t + 1), []);

  const toolbarClassName = compactMobile
    ? `m3-toolbar giornata-toolbar ${editorReady ? '' : 'idle'} ${
        mobileToolsExpanded ? 'mobile-expanded' : ''
      }`
    : 'm3-toolbar';

  return (
    <div
      className={toolbarClassName}
      ref={toolbarRef}
      style={style}
      role="toolbar"
      aria-label="Formattazione testo"
      aria-disabled={!editorReady}
    >
      {showExtraTools && (
        <span className={compactMobile ? 'tb-mobile-extra-inline' : undefined} style={!compactMobile ? { display: 'contents' } : undefined}>
          <TypographyMenuButton
            selectionFontFamily={selectionFontFamily}
            selectionFontSize={selectionFontSize}
            selectionLineHeight={selectionLineHeight}
            baseFontFamily={baseFontFamily}
            baseFontSize={baseFontSize}
            baseLineHeight={baseLineHeight}
            disabled={!editorReady}
            onChangeFontFamily={applySelectionFontFamily}
            onChangeFontSize={applySelectionFontSize}
            onChangeLineHeight={applySelectionLineHeight}
          />
          <NoteStylesMenu editor={editor} />
          <span className="tb-divider" />
        </span>
      )}

      <button
        type="button"
        className={`tb-btn ${editorReady && editor?.isActive('bold') ? 'active' : ''}`}
        disabled={!editorReady}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => toggleActiveMark('bold')}
        title="Grassetto (Ctrl+B)"
      >
        <Bold size={14} />
      </button>
      <button
        type="button"
        className={`tb-btn ${editorReady && editor?.isActive('italic') ? 'active' : ''}`}
        disabled={!editorReady}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => toggleActiveMark('italic')}
        title="Corsivo (Ctrl+I)"
      >
        <Italic size={14} />
      </button>
      {showExtraTools && (
        <span className={compactMobile ? 'tb-mobile-extra-inline' : undefined} style={!compactMobile ? { display: 'contents' } : undefined}>
          <button
            type="button"
            className={`tb-btn ${editorReady && editor?.isActive('underline') ? 'active' : ''}`}
            disabled={!editorReady}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => toggleActiveMark('underline')}
            title="Sottolineato (Ctrl+U)"
          >
            <UnderlineIcon size={14} />
          </button>
          <button
            type="button"
            className={`tb-btn ${editorReady && editor?.isActive('strike') ? 'active' : ''}`}
            disabled={!editorReady}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => toggleActiveMark('strike')}
            title="Barrato (Ctrl+Shift+S)"
          >
            <Strikethrough size={14} />
          </button>

          <TextColorButtons
            editor={editor}
            iconSize={14}
            onApplied={bumpTick}
          />
          <TextAlignButton
            editor={editor}
            iconSize={14}
            onApplied={bumpTick}
          />
        </span>
      )}

      <span className="tb-divider" />

      <button
        type="button"
        className={`tb-btn ${editorReady && editor?.isActive('taskList') ? 'active' : ''}`}
        disabled={!editorReady}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => editor?.chain().focus().toggleTaskList().run()}
        title="Checkbox / Checklist"
      >
        <CheckSquare size={14} />
      </button>
      <BulletListButton
        editor={editor}
        iconSize={14}
        onApplied={bumpTick}
      />
      <SymbolPickerButton editor={editor} />

      {showExtraTools && (
        <span className={compactMobile ? 'tb-mobile-extra-inline' : undefined} style={!compactMobile ? { display: 'contents' } : undefined}>
          <span className="tb-divider" />
          <InsertMenuButton
            editor={editor}
            onPickImage={onPickImage}
            onApplied={bumpTick}
          />
        </span>
      )}

      {compactMobile && (
        <button
          type="button"
          className={`tb-link-btn mobile-toolbar-more-btn ${mobileToolsExpanded ? 'active' : ''}`}
          disabled={!editorReady}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMobileToolsExpanded((v) => !v)}
          title={mobileToolsExpanded ? 'Nascondi strumenti aggiuntivi' : 'Mostra tutti gli strumenti di formattazione'}
        >
          <SlidersHorizontal size={13} />
          <span>{mobileToolsExpanded ? 'Meno' : 'Strumenti'}</span>
        </button>
      )}
    </div>
  );
});

const NoteTrashButton = ({ onDelete }: { onDelete: () => void }) => (
  <button
    type="button"
    className="icon-btn-sm trash-hover-danger"
    title="Sposta nel Cestino"
    aria-label="Sposta nel Cestino"
    onMouseDown={(event) => event.preventDefault()}
    onClick={(event) => {
      event.stopPropagation();
      onDelete();
    }}
  >
    <Trash2 size={12} />
  </button>
);

interface NoteQuickActionsProps {
  note: Note;
  section: Section;
  sections: Section[];
  allNotes: Note[];
  syncGroupIndex?: Map<string, Note[]>;
  onTransferNote?: (note: Note, initialMode?: 'move' | 'copy') => void;
  onOpenFullscreen?: (note: Note) => void;
  onStoredAction?: (action: () => void) => void;
  onMoveNoteToSection: (noteId: string, targetSectionId: string) => void;
  onMoveNoteIntoNote?: (sourceNoteId: string, targetNoteId: string) => void;
  onMoveNoteIntoNewNoteInSection?: (sourceNoteId: string, targetSectionId: string) => void;
  onCopyNoteToSection: (noteId: string, targetSectionId: string) => void;
  onCopyNoteIntoNote?: (sourceNoteId: string, targetNoteId: string) => void;
  onCopyNoteIntoNewNoteInSection?: (sourceNoteId: string, targetSectionId: string) => void;
  onOpenLinkSync?: (note: Note) => void;
  onShowNoteHistory?: (noteId: string) => void;
  onPatchNote?: (noteId: string, patch: NotePatch) => void;
  onRequestDeleteNote: (note: Note) => void;
}

const NoteQuickActions: React.FC<NoteQuickActionsProps> = React.memo(({
  note,
  section,
  sections,
  allNotes,
  syncGroupIndex,
  onTransferNote,
  onOpenFullscreen,
  onStoredAction,
  onMoveNoteToSection,
  onMoveNoteIntoNote,
  onMoveNoteIntoNewNoteInSection,
  onCopyNoteToSection,
  onCopyNoteIntoNote,
  onCopyNoteIntoNewNoteInSection,
  onOpenLinkSync,
  onShowNoteHistory,
  onPatchNote,
  onRequestDeleteNote,
}) => {
  const [menu, setMenu] = useState<'more' | 'move' | 'copy' | 'export' | null>(null);
  const [moveSectionId, setMoveSectionId] = useState<string | null>(null);
  const [copySectionId, setCopySectionId] = useState<string | null>(null);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) {
      setMoveSectionId(null);
      setCopySectionId(null);
    }
    if (!menu && !mobileActionsOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setMenu(null);
        setMobileActionsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(null);
        setMobileActionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [menu, mobileActionsOpen]);

  const runStoredAction = onStoredAction ?? ((action: () => void) => action());

  const otherSections = sections.filter((s) => s.id !== section.id);
  const copyTargets = [...otherSections, section];
  const selectedMoveSection = moveSectionId
    ? sections.find((s) => s.id === moveSectionId) || null
    : null;
  const notesInSelectedMoveSection = selectedMoveSection
    ? allNotes.filter(
        (n) => !n.deleted && n.sectionId === selectedMoveSection.id && n.id !== note.id
      )
    : [];
  const selectedCopySection = copySectionId
    ? sections.find((s) => s.id === copySectionId) || null
    : null;
  const notesInSelectedCopySection = selectedCopySection
    ? allNotes.filter(
        (n) => !n.deleted && n.sectionId === selectedCopySection.id && n.id !== note.id
      )
    : [];

  const canLinkSync = Boolean(
    onOpenLinkSync &&
      !(
        note.syncGroupId &&
        (syncGroupIndex
          ? (syncGroupIndex.get(note.syncGroupId) || []).some(
              (n) => !n.deleted && n.id !== note.id
            )
          : allNotes.some(
              (n) =>
                !n.deleted &&
                n.id !== note.id &&
                (n.syncGroupId === note.syncGroupId ||
                  hasSyncedDateBlock(n.contentHtml, note.syncGroupId!))
            ))
      )
  );

  return (
    <div className="giornata-card-actions" ref={wrapRef}>
      <button
        type="button"
        className={`icon-btn-sm mobile-card-more-btn ${mobileActionsOpen ? 'active-tonal' : ''}`}
        title="Azioni nota (Sposta, Copia, Collega, Esporta, AI, Elimina, Tutto schermo)"
        aria-label="Azioni nota"
        aria-expanded={mobileActionsOpen}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          const next = !mobileActionsOpen;
          setMobileActionsOpen(next);
          if (!next) setMenu(null);
        }}
      >
        <MoreHorizontal size={16} />
      </button>
      <div className={`card-actions-group ${mobileActionsOpen ? 'mobile-open' : ''}`}>
        {/* 1. Vertical 3-dots menu: Sposta, Copia, Collega, Esporta */}
        <div className="m3-dropdown-anchor">
          <button
            type="button"
            className={`icon-btn-sm ${menu ? 'active-tonal' : ''}`}
            title="Altre azioni (Sposta, Copia, Collega, Esporta)"
            aria-label="Altre azioni"
            aria-haspopup="menu"
            aria-expanded={Boolean(menu)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              setMoveSectionId(null);
              setCopySectionId(null);
              setMenu((m) => (m ? null : 'more'));
            }}
          >
            <MoreVertical size={13} />
          </button>

          {menu === 'more' && (
            <div className="m3-dropdown-menu section-action-menu right-aligned" role="menu">
              <button
                type="button"
                role="menuitem"
                className="m3-dropdown-item"
                onClick={() => {
                  setMoveSectionId(null);
                  setMenu('move');
                }}
              >
                <span className="m3-dropdown-item-main">
                  <FolderInput size={13} style={{ flexShrink: 0 }} />
                  <span>Sposta</span>
                </span>
                <ChevronRight size={12} style={{ opacity: 0.55 }} />
              </button>

              <button
                type="button"
                role="menuitem"
                className="m3-dropdown-item"
                onClick={() => {
                  setCopySectionId(null);
                  setMenu('copy');
                }}
              >
                <span className="m3-dropdown-item-main">
                  <Copy size={13} style={{ flexShrink: 0 }} />
                  <span>Copia</span>
                </span>
                <ChevronRight size={12} style={{ opacity: 0.55 }} />
              </button>

              {canLinkSync && onOpenLinkSync && (
                <button
                  type="button"
                  role="menuitem"
                  className="m3-dropdown-item"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenu(null);
                    setMobileActionsOpen(false);
                    runStoredAction(() => onOpenLinkSync(note));
                  }}
                >
                  <span className="m3-dropdown-item-main">
                    <Link2 size={13} style={{ flexShrink: 0 }} />
                    <span>Collega</span>
                  </span>
                </button>
              )}

              {onShowNoteHistory && (
                <button
                  type="button"
                  role="menuitem"
                  className="m3-dropdown-item"
                  onClick={(event) => {
                    event.stopPropagation();
                    setMenu(null);
                    setMobileActionsOpen(false);
                    onShowNoteHistory(note.id);
                  }}
                >
                  <span className="m3-dropdown-item-main">
                    <History size={13} aria-hidden="true" />
                    <span>Cronologia</span>
                  </span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                className="m3-dropdown-item"
                onClick={() => setMenu('export')}
              >
                <span className="m3-dropdown-item-main">
                  <Download size={13} style={{ flexShrink: 0 }} />
                  <span>Esporta</span>
                </span>
                <ChevronRight size={12} style={{ opacity: 0.55 }} />
              </button>
            </div>
          )}

          {menu === 'move' && (
            <div className="m3-dropdown-menu section-action-menu right-aligned" role="menu">
              {selectedMoveSection ? (
                <>
                  <button
                    type="button"
                    className="m3-dropdown-item copy-back-item"
                    onClick={() => setMoveSectionId(null)}
                  >
                    <span className="m3-dropdown-item-main">
                      <ChevronLeft size={12} />
                      <span>{selectedMoveSection.name}</span>
                    </span>
                  </button>
                  <div className="sync-copies-divider" />
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    onClick={() => {
                      setMenu(null);
                      setMoveSectionId(null);
                      setMobileActionsOpen(false);
                      runStoredAction(() => onMoveNoteToSection(note.id, selectedMoveSection.id));
                    }}
                  >
                    <span className="m3-dropdown-item-main">
                      <Plus size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                      <span style={{ fontWeight: 600 }}>
                        Sposta come nota in «{selectedMoveSection.name}»
                      </span>
                    </span>
                  </button>

                  {(onMoveNoteIntoNewNoteInSection ||
                    (onMoveNoteIntoNote && notesInSelectedMoveSection.length > 0)) && (
                    <>
                      <div className="sync-copies-divider" />
                      <div className="m3-dropdown-header">Sposta come box data in:</div>
                      {onMoveNoteIntoNewNoteInSection && (
                        <button
                          type="button"
                          role="menuitem"
                          className="m3-dropdown-item"
                          onClick={() => {
                            setMenu(null);
                            setMoveSectionId(null);
                            setMobileActionsOpen(false);
                            runStoredAction(() => onMoveNoteIntoNewNoteInSection(note.id, selectedMoveSection.id));
                          }}
                        >
                          <span className="m3-dropdown-item-main">
                            <Plus size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                            <span style={{ fontWeight: 600 }}>Nuova nota vuota (box data)</span>
                          </span>
                        </button>
                      )}
                      {onMoveNoteIntoNote && notesInSelectedMoveSection.length > 0 && (
                        <div className="m3-dropdown-scroll">
                          {notesInSelectedMoveSection.map((target) => (
                            <button
                              key={target.id}
                              type="button"
                              role="menuitem"
                              className="m3-dropdown-item"
                              onClick={() => {
                                setMenu(null);
                                setMoveSectionId(null);
                                setMobileActionsOpen(false);
                                runStoredAction(() => onMoveNoteIntoNote(note.id, target.id));
                              }}
                            >
                              <span className="m3-dropdown-item-main" style={{ minWidth: 0 }}>
                                <CalendarDays size={11} style={{ opacity: 0.7, flexShrink: 0 }} />
                                <span
                                  style={{
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                  }}
                                >
                                  {target.title.trim() || 'Nota senza titolo'}
                                </span>
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="m3-dropdown-item copy-back-item"
                    onClick={() => setMenu('more')}
                  >
                    <span className="m3-dropdown-item-main">
                      <ChevronLeft size={12} />
                      <span>Sposta nota in...</span>
                    </span>
                  </button>
                  <div className="sync-copies-divider" />
                  {onTransferNote && (
                    <button type="button" role="menuitem" className="m3-dropdown-item" onClick={(event) => {
                      event.stopPropagation();
                      setMenu(null);
                      setMobileActionsOpen(false);
                      onTransferNote(note);
                    }}>
                      <span className="m3-dropdown-item-main">
                        <FolderInput size={13} style={{ flexShrink: 0 }} />
                        <span>Trasferisci in un altro ambiente</span>
                      </span>
                    </button>
                  )}
                  {otherSections.length === 0 ? (
                    <div className="m3-dropdown-empty">
                      Crea una sezione a sinistra per spostare la nota.
                    </div>
                  ) : (
                    <div className="m3-dropdown-scroll">
                      {otherSections.map((sec) => {
                        const secPal = SECTION_PALETTES[sec.color] || SECTION_PALETTES.sage;
                        const isPinned = sec.isDefault || sec.id === 'giornata';
                        const canDrillIn =
                          !isPinned &&
                          Boolean(onMoveNoteIntoNote || onMoveNoteIntoNewNoteInSection);
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            role="menuitem"
                            className="m3-dropdown-item"
                            onClick={() => {
                              if (canDrillIn) {
                                setMoveSectionId(sec.id);
                              } else {
                                setMenu(null);
                                setMobileActionsOpen(false);
                                runStoredAction(() => onMoveNoteToSection(note.id, sec.id));
                              }
                            }}
                          >
                            <span className="m3-dropdown-item-main">
                              <span
                                className="section-dot"
                                style={{ background: secPal.dot, width: 8, height: 8 }}
                              />
                              <span>{sec.name}</span>
                            </span>
                            {canDrillIn && <ChevronRight size={12} style={{ opacity: 0.55 }} />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {menu === 'copy' && (
            <div className="m3-dropdown-menu section-action-menu right-aligned" role="menu">
              {selectedCopySection ? (
                <>
                  <button
                    type="button"
                    className="m3-dropdown-item copy-back-item"
                    onClick={() => setCopySectionId(null)}
                  >
                    <span className="m3-dropdown-item-main">
                      <ChevronLeft size={12} />
                      <span>{selectedCopySection.name}</span>
                    </span>
                  </button>
                  <div className="sync-copies-divider" />
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    onClick={() => {
                      setMenu(null);
                      setCopySectionId(null);
                      setMobileActionsOpen(false);
                      runStoredAction(() => onCopyNoteToSection(note.id, selectedCopySection.id));
                    }}
                  >
                    <span className="m3-dropdown-item-main">
                      <Plus size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                      <span style={{ fontWeight: 600 }}>Nuova nota in «{selectedCopySection.name}»</span>
                    </span>
                  </button>

                  {(onCopyNoteIntoNewNoteInSection ||
                    (onCopyNoteIntoNote && notesInSelectedCopySection.length > 0)) && (
                    <>
                      <div className="sync-copies-divider" />
                      <div className="m3-dropdown-header">Inserisci come box data in:</div>
                      {onCopyNoteIntoNewNoteInSection && (
                        <button
                          type="button"
                          role="menuitem"
                          className="m3-dropdown-item"
                          onClick={() => {
                            setMenu(null);
                            setCopySectionId(null);
                            setMobileActionsOpen(false);
                            runStoredAction(() => onCopyNoteIntoNewNoteInSection(note.id, selectedCopySection.id));
                          }}
                        >
                          <span className="m3-dropdown-item-main">
                            <Plus size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                            <span style={{ fontWeight: 600 }}>Nuova nota vuota (box data)</span>
                          </span>
                        </button>
                      )}
                      {onCopyNoteIntoNote && notesInSelectedCopySection.length > 0 && (
                        <div className="m3-dropdown-scroll">
                          {notesInSelectedCopySection.map((target) => (
                            <button
                              key={target.id}
                              type="button"
                              role="menuitem"
                              className="m3-dropdown-item"
                              onClick={() => {
                                setMenu(null);
                                setCopySectionId(null);
                                setMobileActionsOpen(false);
                                runStoredAction(() => onCopyNoteIntoNote(note.id, target.id));
                              }}
                            >
                              <span className="m3-dropdown-item-main" style={{ minWidth: 0 }}>
                                <CalendarDays size={11} style={{ opacity: 0.7, flexShrink: 0 }} />
                                <span
                                  style={{
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                  }}
                                >
                                  {target.title.trim() || 'Nota senza titolo'}
                                </span>
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="m3-dropdown-item copy-back-item"
                    onClick={() => setMenu('more')}
                  >
                    <span className="m3-dropdown-item-main">
                      <ChevronLeft size={12} />
                      <span>Copia nota in...</span>
                    </span>
                  </button>
                  <div className="sync-copies-divider" />
                  {onTransferNote && (
                    <button
                      type="button"
                      role="menuitem"
                      className="m3-dropdown-item"
                      onClick={(event) => {
                        event.stopPropagation();
                        setMenu(null);
                        setCopySectionId(null);
                        setMobileActionsOpen(false);
                        onTransferNote(note, 'copy');
                      }}
                    >
                      <span className="m3-dropdown-item-main">
                        <Layers size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                        <span>Copia in un altro ambiente</span>
                      </span>
                    </button>
                  )}
                  <div className="m3-dropdown-scroll">
                    {copyTargets.map((sec) => {
                      const secPal = SECTION_PALETTES[sec.color] || SECTION_PALETTES.sage;
                      const isPinned = sec.isDefault || sec.id === 'giornata';
                      const isCurrent = sec.id === section.id;
                      const canDrillIn =
                        !isPinned && Boolean(onCopyNoteIntoNote || onCopyNoteIntoNewNoteInSection);
                      return (
                        <button
                          key={sec.id}
                          type="button"
                          role="menuitem"
                          className="m3-dropdown-item"
                          onClick={() => {
                            if (canDrillIn) {
                              setCopySectionId(sec.id);
                            } else {
                              setMenu(null);
                              setMobileActionsOpen(false);
                              runStoredAction(() => onCopyNoteToSection(note.id, sec.id));
                            }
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
                          {canDrillIn && <ChevronRight size={12} style={{ opacity: 0.55 }} />}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {menu === 'export' && (
            <div className="m3-dropdown-menu section-action-menu right-aligned" role="menu">
              <button
                type="button"
                className="m3-dropdown-item copy-back-item"
                onClick={() => setMenu('more')}
              >
                <span className="m3-dropdown-item-main">
                  <ChevronLeft size={12} />
                  <span>Esporta nota come...</span>
                </span>
              </button>
              <div className="sync-copies-divider" />
              <button
                type="button"
                role="menuitem"
                className="m3-dropdown-item"
                onClick={() => {
                  setMenu(null);
                  setMobileActionsOpen(false);
                  const host = wrapRef.current?.closest('.giornata-fullscreen-sheet, [data-note-id]');
                  const element = host?.querySelector<HTMLElement>('.giornata-note-body .tiptap, .giornata-static-preview');
                  exportSingleNotePdf(note, section, { element });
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
                  setMenu(null);
                  setMobileActionsOpen(false);
                  exportSingleNoteWord(note, section);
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
                  setMenu(null);
                  setMobileActionsOpen(false);
                  exportSingleNoteMarkdown(note, section);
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
                  setMenu(null);
                  setMobileActionsOpen(false);
                  exportSingleNoteTxt(note, section);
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

        {/* 2. AI Assist */}
        {onPatchNote && (
          <AiAssistButton
            variant="icon"
            contextLabel={`Nota: ${note.title.trim() || note.linkedEvent?.title?.trim() || 'Senza titolo'}`}
            onBeforeOpen={() => {
              setMenu(null);
              setMobileActionsOpen(false);
            }}
            getSourceText={() => htmlToPlainText(note.contentHtml || '')}
            onApplyHtml={(html, mode) => {
              const nextHtml =
                mode === 'replace' ? html : `${note.contentHtml || ''}${html}`;
              onPatchNote(note.id, { contentHtml: nextHtml });
            }}
          />
        )}

        <NoteTrashButton onDelete={() => {
          setMenu(null);
          setMobileActionsOpen(false);
          onRequestDeleteNote(note);
        }} />

        {/* 4. Fullscreen */}
        {onOpenFullscreen && (
          <button
            type="button"
            className="icon-btn-sm"
            title="Apri nota a tutto schermo"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              setMenu(null);
              setMobileActionsOpen(false);
              onOpenFullscreen(note);
            }}
          >
            <Maximize2 size={12} />
          </button>
        )}
      </div>
    </div>
  );
});

interface GiornataFeedViewProps {
  bulk: BulkSelectionControls;
  environmentId?: string;
  section: Section;
  sections: Section[];
  allNotes: Note[];
  selectedDateIso: string;
  dateVisibility: GiornataDateVisibility;
  onSelectDate: (iso: string) => void;
  onCalendarRangeChange: (range: ReturnType<typeof giornataCalendarRange>) => void;
  notesInSection: Note[];
  allEvents: CalendarEvent[];
  availableGoogleCalendars?: GoogleCalendarInfo[];
  onTransferNote?: (
    id: string,
    draft?: Note,
    saveDraft?: () => Promise<void> | undefined,
    initialMode?: 'move' | 'copy'
  ) => void;
  onSelectNote: (noteId: string) => void;
  onPatchNote: (noteId: string, patch: NotePatch) => void;
  getNoteSaveLabel: (noteId: string) => string;
  onShowNoteHistory?: (noteId: string) => void;
  onCreateNoteForDate: (
    dateIso: string,
    linkedEvent?: CalendarEvent,
    initialComment?: Pick<Note, 'id' | 'contentHtml'>
  ) => Promise<void>;
  onMoveNoteToSection: (noteId: string, targetSectionId: string) => void;
  onMoveNoteIntoNote: (sourceNoteId: string, targetNoteId: string) => void;
  onMoveNoteIntoNewNoteInSection: (sourceNoteId: string, targetSectionId: string) => void;
  onCopyNoteToSection: (noteId: string, targetSectionId: string) => void;
  onCopyNoteIntoNote: (sourceNoteId: string, targetNoteId: string) => void;
  onCopyNoteIntoNewNoteInSection: (sourceNoteId: string, targetSectionId: string) => void;
  onJumpToNote: (targetNote: Note, syncGroupId?: string | null) => void;
  onUnlinkSyncedCopy: (noteId: string) => void;
  onOpenLinkSync?: (note: Note) => void;
  onRequestDeleteNote: (note: Note, discardDraft?: () => void) => void;
  onDiscardEmptyNote: (noteId: string) => void;
  eventTitleOverrides: Record<string, string>;
  eventTimeOverrides: Record<string, { startTime: string; endTime: string }>;
  onUpdateEventTitleOverrides: (next: Record<string, string>) => void;
  onUpdateEventTimeOverrides: (
    next: Record<string, { startTime: string; endTime: string }>
  ) => void;
  focusTitleNoteId?: string | null;
  onConsumeFocusTitle?: () => void;
  searchJumpTarget?: {
    noteId: string;
    query: string;
    syncGroupId?: string | null;
    token: number;
  } | null;
  onClearSearchHighlight?: () => void;
  defaultNoteFontSize?: number;
  defaultNoteFontFamily?: string;
  defaultNoteLineHeight?: string;
  savedBuckets?: string[];
  onCreateBucket?: (name: string) => string | null;
  onOpenTodo?: () => void;
}

interface SavedGiornataScroll {
  rangeStartIso: string;
  rangeEndIso: string;
  scrollTop: number;
}

// In-memory only, keyed by environmentId: fresh app open starts on today; switching sections restores last scroll
const lastGiornataScrollCache = new Map<string, SavedGiornataScroll>();

function readSavedGiornataScroll(envKey: string): SavedGiornataScroll | null {
  return lastGiornataScrollCache.get(envKey) ?? null;
}

function writeSavedGiornataScroll(envKey: string, state: SavedGiornataScroll): void {
  lastGiornataScrollCache.set(envKey, state);
}

function safeParseDateIso(iso: string, fallback = new Date()): Date {
  const parsed = parseISO(iso);
  return isValid(parsed) ? parsed : fallback;
}

function safeFormatDateIso(iso: string, pattern: string): string {
  const parsed = parseISO(iso);
  return isValid(parsed) ? format(parsed, pattern, { locale: it }) : iso;
}

export const GiornataFeedView: React.FC<GiornataFeedViewProps> = ({
  bulk,
  environmentId = 'default',
  section,
  sections,
  allNotes,
  selectedDateIso,
  dateVisibility,
  onSelectDate,
  onCalendarRangeChange,
  notesInSection,
  allEvents,
  availableGoogleCalendars = [],
  savedBuckets = [],
  onCreateBucket,
  onOpenTodo,
  onTransferNote,
  onSelectNote,
  onPatchNote,
  getNoteSaveLabel,
  onShowNoteHistory,
  onCreateNoteForDate,
  onMoveNoteToSection,
  onMoveNoteIntoNote,
  onMoveNoteIntoNewNoteInSection,
  onCopyNoteToSection,
  onCopyNoteIntoNote,
  onCopyNoteIntoNewNoteInSection,
  onJumpToNote,
  onUnlinkSyncedCopy,
  onOpenLinkSync,
  onRequestDeleteNote,
  onDiscardEmptyNote,
  eventTitleOverrides,
  onUpdateEventTitleOverrides,
  focusTitleNoteId,
  onConsumeFocusTitle,
  searchJumpTarget = null,
  onClearSearchHighlight,
  defaultNoteFontSize = DEFAULT_FONT_SIZE,
  defaultNoteFontFamily = DEFAULT_FONT_FAMILY,
  defaultNoteLineHeight = DEFAULT_LINE_HEIGHT,
}) => {
  const [todayIso, setTodayIso] = useState<string>(() => format(new Date(), 'yyyy-MM-dd'));
  useEffect(() => {
    const syncToday = () => {
      const current = format(new Date(), 'yyyy-MM-dd');
      setTodayIso((prev) => (prev === current ? prev : current));
    };
    const interval = window.setInterval(syncToday, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncToday();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const hideDaysWithoutNotes = dateVisibility !== 'all';
  const includeCalendarEvents = dateVisibility === 'notes-and-events';
  const isBulkSelecting = bulk.selected !== null;
  const envScrollKey = environmentId || 'default';
  const envScrollKeyRef = useRef(envScrollKey);
  envScrollKeyRef.current = envScrollKey;
  const initialSavedScrollRef = useRef<SavedGiornataScroll | null>(
    searchJumpTarget ? null : readSavedGiornataScroll(envScrollKey)
  );
  const lastScrollTopRef = useRef<number>(initialSavedScrollRef.current?.scrollTop ?? 0);

  // Continuous visible date window (restore last viewed range in Giornata if available)
  const [rangeStartIso, setRangeStartIso] = useState<string>(
    () =>
      initialSavedScrollRef.current?.rangeStartIso ||
      giornataCalendarRange(selectedDateIso).start
  );
  const [rangeEndIso, setRangeEndIso] = useState<string>(
    () =>
      initialSavedScrollRef.current?.rangeEndIso ||
      giornataCalendarRange(selectedDateIso).end
  );

  // Calendar popover state (opened by clicking any date in the feed or header)
  const [revealedDateIso, setRevealedDateIso] = useState<string | null>(null);
  const [showCalendarPopover, setShowCalendarPopover] = useState(false);
  const [calendarMonthDate, setCalendarMonthDate] = useState<Date>(() =>
    safeParseDateIso(selectedDateIso)
  );
  const [scrollJumpToken, setScrollJumpToken] = useState(0);

  // Shared sticky toolbar state bound to whichever TipTap editor is focused
  const [activeEditor, setActiveEditor] = useState<Editor | null>(null);
  const activeEditorRef = useRef<Editor | null>(null);
  activeEditorRef.current = activeEditor;
  const [focusedNoteId, setFocusedNoteId] = useState<string | null>(null);
  const [recentLiveNoteIds, setRecentLiveNoteIds] = useState<string[]>([]);
  const [editingEventNoteId, setEditingEventNoteId] = useState<string | null>(null);
  const [eventCommentDraft, setEventCommentDraft] = useState<Note | null>(null);
  const eventCommentDraftRef = useRef<Note | null>(null);
  const notesInSectionRef = useRef<Note[]>(notesInSection);
  notesInSectionRef.current = notesInSection;
  const updateEventCommentDraft = useCallback((note: Note | null) => {
    eventCommentDraftRef.current = note;
    setEventCommentDraft(note);
  }, []);

  const saveEventCommentDraft = useCallback((note: Note) => {
    const draft = eventCommentDraftRef.current;
    if (draft?.id !== note.id || !draft.linkedEvent) return;
    updateEventCommentDraft(null);
    const event = draft.linkedEvent;
    const title = eventTitleOverrides[event.id]?.trim() || event.title;
    return onCreateNoteForDate(draft.dateIso, { ...event, title }, {
      id: draft.id,
      contentHtml: draft.contentHtml,
    });
  }, [eventTitleOverrides, onCreateNoteForDate, updateEventCommentDraft]);

  const finishEventCommentDraft = useCallback((noteId?: string) => {
    const draft = eventCommentDraftRef.current;
    if (!draft || (noteId && draft.id !== noteId)) return;
    if (isNoteContentEmpty(draft.contentHtml)) {
      updateEventCommentDraft(null);
    } else {
      void saveEventCommentDraft(draft)?.catch(() => {});
    }
  }, [saveEventCommentDraft, updateEventCommentDraft]);

  const [fullscreenNoteId, setFullscreenNoteId] = useState<string | null>(null);
  const fullscreenNoteIdRef = useRef<string | null>(fullscreenNoteId);
  fullscreenNoteIdRef.current = fullscreenNoteId;
  const fullscreenSavedNote = fullscreenNoteId
    ? notesInSection.find((note) => note.id === fullscreenNoteId && !note.deleted)
    : undefined;
  const fullscreenNote = fullscreenSavedNote ??
    (eventCommentDraft?.id === fullscreenNoteId ? eventCommentDraft : null);
  useEffect(() => {
    if (fullscreenNoteId && !fullscreenNote) {
      setFullscreenNoteId(null);
      setFocusedNoteId((cur) => (cur === fullscreenNoteId ? null : cur));
      setActiveEditor(null);
    }
  }, [fullscreenNoteId, fullscreenNote]);

  const [autoFocusNoteId, setAutoFocusNoteId] = useState<string | null>(null);

  const dayRefs = useRef<Map<string, HTMLElement>>(new Map());
  const noteCardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const titleInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const pendingScrollDateRef = useRef<string | null>(
    initialSavedScrollRef.current ? null : selectedDateIso
  );
  const jumpRetryTimerRef = useRef<number | null>(null);
  // On fresh launch, re-align today once async calendar events / notes finish populating days above today
  const pinToInitialDateRef = useRef<string | null>(
    initialSavedScrollRef.current || searchJumpTarget ? null : selectedDateIso
  );
  const pendingRestoreScrollTopRef = useRef<number | null>(
    initialSavedScrollRef.current ? initialSavedScrollRef.current.scrollTop : null
  );
  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const prevSelectedDateIsoRef = useRef<string>(selectedDateIso);
  const rangeWindowRef = useRef<{ start: string; end: string }>({
    start: rangeStartIso,
    end: rangeEndIso,
  });
  rangeWindowRef.current = { start: rangeStartIso, end: rangeEndIso };
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const calPopoverRef = useRef<HTMLDivElement | null>(null);
  const cursorBannerRef = useRef<HTMLButtonElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const mobileKbdBridgeRef = useRef<HTMLTextAreaElement | null>(null);
  const lastToolbarTouchAtRef = useRef<number>(0);
  const isPickingImageRef = useRef<boolean>(false);
  const pendingImageEditorRef = useRef<Editor | null>(null);
  const imagePickerCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => imagePickerCleanupRef.current?.(), []);

  useEffect(() => {
    const markToolbarInteraction = (e: Event) => {
      const target = e.target as Element | null;
      if (target?.closest?.('.giornata-sticky-header, [data-toolbar-popover="true"], .ai-popover-menu')) {
        lastToolbarTouchAtRef.current = Date.now();
      }
    };
    document.addEventListener('touchstart', markToolbarInteraction, { capture: true, passive: true });
    document.addEventListener('pointerdown', markToolbarInteraction, { capture: true, passive: true });
    document.addEventListener('mousedown', markToolbarInteraction, { capture: true, passive: true });
    return () => {
      document.removeEventListener('touchstart', markToolbarInteraction, true);
      document.removeEventListener('pointerdown', markToolbarInteraction, true);
      document.removeEventListener('mousedown', markToolbarInteraction, true);
    };
  }, []);

  const openImagePicker = useCallback(() => {
    const ed = activeEditorRef.current;
    if (!ed || ed.isDestroyed) return;
    imagePickerCleanupRef.current?.();
    isPickingImageRef.current = true;
    pendingImageEditorRef.current = ed;
    let resetTimer: number | null = null;
    const input = imageInputRef.current;
    const cleanup = () => {
      window.removeEventListener('focus', onWindowFocus);
      input?.removeEventListener('cancel', onCancel);
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }
      imagePickerCleanupRef.current = null;
    };
    const onCancel = () => {
      isPickingImageRef.current = false;
      pendingImageEditorRef.current = null;
      cleanup();
    };
    const onWindowFocus = () => {
      resetTimer = window.setTimeout(() => {
        isPickingImageRef.current = false;
        cleanup();
      }, 500);
    };
    imagePickerCleanupRef.current = cleanup;
    window.addEventListener('focus', onWindowFocus, { once: true });
    input?.addEventListener('cancel', onCancel, { once: true });
    input?.click();
  }, []);

  const handleEventTitleChange = useCallback(
    (ev: CalendarEvent, nextTitle: string, linkedNote?: Note) => {
      onUpdateEventTitleOverrides({ ...eventTitleOverrides, [ev.id]: nextTitle });
      if (linkedNote) {
        const effectiveTitle = nextTitle.trim() ? nextTitle : ev.title;
        onPatchNote(linkedNote.id, {
          title: effectiveTitle,
          linkedEvent: linkedNote.linkedEvent
            ? { ...linkedNote.linkedEvent, title: effectiveTitle }
            : { ...ev, title: effectiveTitle },
        });
      }
    },
    [eventTitleOverrides, onUpdateEventTitleOverrides, onPatchNote]
  );

  const handleEventTitleBlur = useCallback(
    (ev: CalendarEvent, currentValue: string, linkedNote?: Note) => {
      if (!currentValue.trim()) {
        if (ev.id in eventTitleOverrides) {
          const next = { ...eventTitleOverrides };
          delete next[ev.id];
          onUpdateEventTitleOverrides(next);
        }
        if (linkedNote) {
          onPatchNote(linkedNote.id, {
            title: ev.title,
            linkedEvent: linkedNote.linkedEvent
              ? { ...linkedNote.linkedEvent, title: ev.title }
              : { ...ev, title: ev.title },
          });
        }
      }
    },
    [eventTitleOverrides, onUpdateEventTitleOverrides, onPatchNote]
  );

  const closeFullscreen = useCallback((skipDiscard = false) => {
    if (fullscreenNoteId) {
      const fsNote = fullscreenNote;
      if (!skipDiscard) {
        finishEventCommentDraft(fullscreenNoteId);
        if (fsNote?.linkedEvent && isNoteContentEmpty(fsNote.contentHtml)) {
          setEditingEventNoteId((cur) => (cur === fsNote.id ? null : cur));
          setRevealedDateIso((cur) => (cur === fsNote.dateIso ? null : cur));
        } else if (
          fsNote &&
          !fsNote.linkedEvent &&
          !fsNote.syncGroupId &&
          !fsNote.title.trim() &&
          isNoteContentEmpty(fsNote.contentHtml)
        ) {
          onDiscardEmptyNote(fsNote.id);
          setRevealedDateIso((cur) => (cur === fsNote.dateIso ? null : cur));
        }
      }
      setFocusedNoteId(null);
      setAutoFocusNoteId(null);
      setActiveEditor(null);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }
    setFullscreenNoteId(null);
  }, [fullscreenNoteId, fullscreenNote, onDiscardEmptyNote, finishEventCommentDraft]);

  // Document-level click-outside handler so clicking anywhere outside a note/event card
  // always clears active state (even after closing fullscreen or when card lacked DOM focus)
  useEffect(() => {
    if (fullscreenNoteId) return;
    if (!focusedNoteId && !editingEventNoteId) return;
    const handleDocMouseDown = (e: MouseEvent) => {
      if (isPickingImageRef.current) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (toolbarRef.current?.contains(target)) return;
      if (target.closest(`.giornata-sticky-header, [data-toolbar-popover="true"], ${MODAL_DIALOG_SELECTOR}`)) return;
      if (cursorBannerRef.current?.contains(target)) return;
      if (target.closest('.giornata-note-card') || target.closest('.giornata-event-card')) {
        return;
      }

      const prevFocusedId = focusedNoteId;
      setFocusedNoteId(null);
      setActiveEditor(null);
      setAutoFocusNoteId(null);

      if (editingEventNoteId) {
        const evNote = notesInSection.find((n) => n.id === editingEventNoteId);
        finishEventCommentDraft(editingEventNoteId);
        if (!evNote || isNoteContentEmpty(evNote.contentHtml)) setEditingEventNoteId(null);
      }

      if (prevFocusedId) {
        const prevNote = notesInSection.find((n) => n.id === prevFocusedId);
        if (
          prevNote &&
          !prevNote.linkedEvent &&
          !prevNote.syncGroupId &&
          !prevNote.title.trim() &&
          isNoteContentEmpty(prevNote.contentHtml)
        ) {
          onDiscardEmptyNote(prevNote.id);
        }
      }
    };
    document.addEventListener('mousedown', handleDocMouseDown);
    return () => document.removeEventListener('mousedown', handleDocMouseDown);
  }, [
    fullscreenNoteId,
    focusedNoteId,
    editingEventNoteId,
    notesInSection,
    onDiscardEmptyNote,
    finishEventCommentDraft,
  ]);

  // Close fullscreen overlay on Escape (unless a popover or modal is consuming it)
  useEffect(() => {
    if (!fullscreenNoteId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (
        document.querySelector(
          `${MODAL_DIALOG_SELECTOR}, [data-toolbar-popover="true"], .ai-popover-menu, .selection-ai-bubble, .m3-dropdown-menu`
        )
      ) {
        return;
      }
      closeFullscreen();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [fullscreenNoteId, closeFullscreen]);

  // Close calendar popover on outside click / Escape
  useEffect(() => {
    if (!showCalendarPopover) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (target && calPopoverRef.current && !calPopoverRef.current.contains(target)) {
        setShowCalendarPopover(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setShowCalendarPopover(false);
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
  }, [showCalendarPopover]);

  // If selectedDateIso changes while mounted and jumps outside the loaded range, recenter
  useEffect(() => {
    const dateChanged = prevSelectedDateIsoRef.current !== selectedDateIso;
    prevSelectedDateIsoRef.current = selectedDateIso;
    setCalendarMonthDate(safeParseDateIso(selectedDateIso));
    if (!dateChanged) return;
    if (selectedDateIso < rangeStartIso || selectedDateIso > rangeEndIso) {
      const range = giornataCalendarRange(selectedDateIso);
      setRangeStartIso(range.start);
      setRangeEndIso(range.end);
      pendingRestoreScrollTopRef.current = null;
      pendingScrollDateRef.current = selectedDateIso;
    }
  }, [selectedDateIso, rangeStartIso, rangeEndIso]);

  const daysWithNotes = useMemo(() => new Set(
    notesInSection.filter(hasGiornataNoteContent).map((note) => note.dateIso)
  ), [notesInSection]);
  const editingDateIso = eventCommentDraft?.dateIso ??
    notesInSection.find((note) => note.id === focusTitleNoteId)?.dateIso ??
    notesInSection.find((note) => note.id === focusedNoteId)?.dateIso;
  const yearAgoIso = format(startOfMonth(subYears(safeParseDateIso(todayIso), 1)), 'yyyy-MM-dd');
  const [extraHistoryStartIso, setExtraHistoryStartIso] = useState<string | null>(null);
  const historyStartIso = extraHistoryStartIso && extraHistoryStartIso < yearAgoIso
    ? extraHistoryStartIso
    : yearAgoIso;

  const extendCalendarHistory = includeCalendarEvents &&
    rangeStartIso <= todayIso && rangeEndIso >= historyStartIso;
  const calendarStartIso = extendCalendarHistory && historyStartIso < rangeStartIso ? historyStartIso : rangeStartIso;
  const calendarEndIso = extendCalendarHistory && todayIso > rangeEndIso ? todayIso : rangeEndIso;

  useLayoutEffect(() => {
    onCalendarRangeChange({ start: calendarStartIso, end: calendarEndIso });
  }, [onCalendarRangeChange, calendarStartIso, calendarEndIso]);

  const daysWithEvents = useMemo(() => new Set(allEvents.map((event) => event.dateIso)), [allEvents]);

  const [requestedMonths, setRequestedMonths] = useState<string[]>([]);
  const pendingMonthRef = useRef<string | null>(null);

  const visibleDays = useMemo(() => {
    if (hideDaysWithoutNotes) {
      const dates = new Set([todayIso, ...daysWithNotes]);
      if (isBulkSelecting) {
        for (const note of notesInSection) {
          if (!note.deleted) dates.add(note.dateIso);
        }
      }
      if (includeCalendarEvents) {
        for (const day of daysWithEvents) dates.add(day);
      }
      if (revealedDateIso) dates.add(revealedDateIso);
      if (editingDateIso) dates.add(editingDateIso);
      return [...dates].filter((day) =>
        (day >= historyStartIso && day <= todayIso) ||
        (day >= rangeStartIso && day <= rangeEndIso)
      ).sort();
    }

    const start = safeParseDateIso(rangeStartIso);
    const end = safeParseDateIso(rangeEndIso);
    return start > end
      ? [selectedDateIso]
      : eachDayOfInterval({ start, end }).map((date) => format(date, 'yyyy-MM-dd'));
  }, [
    rangeStartIso, rangeEndIso, selectedDateIso, hideDaysWithoutNotes,
    daysWithNotes, daysWithEvents, includeCalendarEvents, revealedDateIso, editingDateIso, historyStartIso, todayIso,
    isBulkSelecting, notesInSection,
  ]);

  const feedDays = useMemo(() => {
    if (!hideDaysWithoutNotes || requestedMonths.length === 0) return visibleDays;
    const populatedMonths = new Set(visibleDays.map((day) => day.slice(0, 7)));
    const from = (historyStartIso < rangeStartIso ? historyStartIso : rangeStartIso).slice(0, 7);
    const to = (todayIso > rangeEndIso ? todayIso : rangeEndIso).slice(0, 7);
    const emptyMonths = requestedMonths.filter((month) =>
      month >= from && month <= to && !populatedMonths.has(month)
    );
    return [...visibleDays, ...emptyMonths].sort();
  }, [visibleDays, requestedMonths, hideDaysWithoutNotes, historyStartIso, rangeStartIso, rangeEndIso, todayIso]);

  const loadAdjacentMonth = (direction: -1 | 1) => {
    const start = hideDaysWithoutNotes && historyStartIso < rangeStartIso ? historyStartIso : rangeStartIso;
    const loadedEdge = direction < 0 ? start : rangeEndIso;
    const shownEdge = direction < 0 ? feedDays[0] : feedDays[feedDays.length - 1];
    const boundary = hideDaysWithoutNotes && shownEdge ? shownEdge.slice(0, 7) + '-01' : loadedEdge;
    const month = addMonths(safeParseDateIso(boundary), direction);

    if (hideDaysWithoutNotes) {
      const key = format(month, 'yyyy-MM');
      pendingMonthRef.current = key;
      setRequestedMonths((months) => months.includes(key) ? months : [...months, key]);
    }

    // A hidden month may already be loaded. Reveal it without shrinking the fetch window.
    if (direction > 0) {
      const nextEnd = format(endOfMonth(month), 'yyyy-MM-dd');
      if (nextEnd > rangeEndIso) setRangeEndIso(nextEnd);
    } else {
      const nextStart = format(startOfMonth(month), 'yyyy-MM-dd');
      if (nextStart < start) {
        if (hideDaysWithoutNotes) setExtraHistoryStartIso(nextStart);
        else setRangeStartIso(nextStart);
      }
    }
  };

  useLayoutEffect(() => {
    const month = pendingMonthRef.current;
    if (!month) return;
    pendingMonthRef.current = null;
    if (feedScrollRef.current) {
      feedScrollRef.current.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
    }
    feedScrollRef.current?.querySelector(`[data-giornata-month="${month}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [feedDays]);

  useEffect(() => {
    if (!hideDaysWithoutNotes || !revealedDateIso) return;
    const dismissOnOutsideClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest(`.giornata-sticky-header, ${MODAL_DIALOG_SELECTOR}, [data-toolbar-popover="true"]`)) return;
      if (event.target.closest('[data-giornata-date]')?.getAttribute('data-giornata-date') !== revealedDateIso) {
        setRevealedDateIso(null);
      }
    };
    document.addEventListener('click', dismissOnOutsideClick, true);
    return () => document.removeEventListener('click', dismissOnOutsideClick, true);
  }, [hideDaysWithoutNotes, revealedDateIso]);

  const scrollToDayElement = useCallback((el: HTMLElement) => {
    const scroller = feedScrollRef.current;
    if (!scroller) {
      el.scrollIntoView({ behavior: 'auto', block: 'start' });
      return;
    }
    if (isMobileDocScroll()) {
      const stickyBottom = stickyHeaderRef.current
        ? Math.max(0, stickyHeaderRef.current.getBoundingClientRect().bottom)
        : 0;
      const elRect = el.getBoundingClientRect();
      const targetTop = Math.max(0, Math.round(window.scrollY + (elRect.top - stickyBottom) - 8));
      setFeedScrollY(scroller, targetTop);
      lastScrollTopRef.current = targetTop;
      writeSavedGiornataScroll(envScrollKeyRef.current, {
        rangeStartIso: rangeWindowRef.current.start,
        rangeEndIso: rangeWindowRef.current.end,
        scrollTop: targetTop,
      });
      return;
    }
    scroller.dataset.ignoreTopbarScrollUntil = String(performance.now() + 500);
    const scrollerRect = scroller.getBoundingClientRect();
    const stickyBottom = stickyHeaderRef.current
      ? Math.max(scrollerRect.top, stickyHeaderRef.current.getBoundingClientRect().bottom)
      : scrollerRect.top;
    const elRect = el.getBoundingClientRect();
    const rawOffsetFromTop = scroller.scrollTop + (elRect.top - stickyBottom);
    const targetTop = Math.max(0, Math.round(rawOffsetFromTop - 8));
    scroller.scrollTop = targetTop;
    lastScrollTopRef.current = scroller.scrollTop;
    writeSavedGiornataScroll(envScrollKeyRef.current, {
      rangeStartIso: rangeWindowRef.current.start,
      rangeEndIso: rangeWindowRef.current.end,
      scrollTop: scroller.scrollTop,
    });
  }, []);

  // Restore last scroll position when returning to Giornata, or position to target date on first visit/jump
  useLayoutEffect(() => {
    const savedTop = pendingRestoreScrollTopRef.current;
    if (savedTop !== null) {
      const scroller = feedScrollRef.current;
      if (scroller) {
        pendingRestoreScrollTopRef.current = null;
        setFeedScrollY(scroller, savedTop);
        lastScrollTopRef.current = savedTop;
        requestAnimationFrame(() => {
          if (feedScrollRef.current) {
            setFeedScrollY(feedScrollRef.current, savedTop);
            lastScrollTopRef.current = savedTop;
          }
        });
      }
      return;
    }
    const targetIso =
      pendingScrollDateRef.current ||
      (document.documentElement.classList.contains('mobile-kbd-open')
        ? null
        : pinToInitialDateRef.current);
    if (!targetIso) return;
    const el = dayRefs.current.get(targetIso);
    if (el) {
      const wasExplicitJump = Boolean(pendingScrollDateRef.current);
      pendingScrollDateRef.current = null;
      scrollToDayElement(el);
      if (wasExplicitJump) {
        if (jumpRetryTimerRef.current !== null) {
          window.clearTimeout(jumpRetryTimerRef.current);
          jumpRetryTimerRef.current = null;
        }
        requestAnimationFrame(() => {
          const latestEl = dayRefs.current.get(targetIso);
          if (latestEl) scrollToDayElement(latestEl);
        });
        jumpRetryTimerRef.current = window.setTimeout(() => {
          jumpRetryTimerRef.current = null;
          const latestEl = dayRefs.current.get(targetIso);
          if (latestEl) scrollToDayElement(latestEl);
        }, 140);
      }
    }
  }, [
    visibleDays,
    selectedDateIso,
    allEvents.length,
    notesInSection.length,
    scrollJumpToken,
    scrollToDayElement,
  ]);

  const cancelInitialPin = useCallback(() => {
    pinToInitialDateRef.current = null;
    if (jumpRetryTimerRef.current !== null) {
      window.clearTimeout(jumpRetryTimerRef.current);
      jumpRetryTimerRef.current = null;
    }
  }, []);

  // Persist exact scroll position on scroll and before unmounting Giornata
  const scrollSaveTimerRef = useRef<number | null>(null);
  const handleFeedScroll = useCallback(() => {
    if (document.documentElement.classList.contains('mobile-kbd-open')) return;
    const currentY = getFeedScrollY(feedScrollRef.current);
    lastScrollTopRef.current = currentY;
    if (scrollSaveTimerRef.current !== null) {
      window.clearTimeout(scrollSaveTimerRef.current);
    }
    scrollSaveTimerRef.current = window.setTimeout(() => {
      scrollSaveTimerRef.current = null;
      if (document.documentElement.classList.contains('mobile-kbd-open')) return;
      const savedY = getFeedScrollY(feedScrollRef.current);
      lastScrollTopRef.current = savedY;
      writeSavedGiornataScroll(envScrollKeyRef.current, {
        rangeStartIso: rangeWindowRef.current.start,
        rangeEndIso: rangeWindowRef.current.end,
        scrollTop: savedY,
      });
    }, 280);
  }, []);

  useEffect(() => {
    const onWinScroll = () => {
      if (isMobileDocScroll()) handleFeedScroll();
    };
    window.addEventListener('scroll', onWinScroll, { passive: true });
    return () => window.removeEventListener('scroll', onWinScroll);
  }, [handleFeedScroll]);

  useEffect(() => {
    return () => {
      if (scrollSaveTimerRef.current !== null) {
        window.clearTimeout(scrollSaveTimerRef.current);
      }
      if (jumpRetryTimerRef.current !== null) {
        window.clearTimeout(jumpRetryTimerRef.current);
      }
      const scrollTop = feedScrollRef.current
        ? getFeedScrollY(feedScrollRef.current)
        : lastScrollTopRef.current;
      writeSavedGiornataScroll(envScrollKeyRef.current, {
        rangeStartIso: rangeWindowRef.current.start,
        rangeEndIso: rangeWindowRef.current.end,
        scrollTop,
      });
    };
  }, []);

  // Scroll directly to the exact note card / matched text when jumping from Search (Ctrl+K)
  const lastHandledSearchTokenRef = useRef<number>(0);
  useEffect(() => {
    if (!searchJumpTarget || searchJumpTarget.token === lastHandledSearchTokenRef.current) return;
    const targetNote = notesInSection.find(
      (n) => !n.deleted && n.id === searchJumpTarget.noteId
    );
    if (!targetNote) return;

    pinToInitialDateRef.current = null;
    pendingRestoreScrollTopRef.current = null;

    // Ensure the target note's date is inside the visible range first
    if (targetNote.dateIso < rangeStartIso || targetNote.dateIso > rangeEndIso) {
      const range = giornataCalendarRange(targetNote.dateIso);
      setRangeStartIso(range.start);
      setRangeEndIso(range.end);
      return;
    }

    if (hideDaysWithoutNotes && !daysWithNotes.has(targetNote.dateIso)) {
      setRevealedDateIso(targetNote.dateIso);
    }
    if (targetNote.linkedEvent) {
      setEditingEventNoteId(targetNote.id);
    }

    const cardEl = noteCardRefs.current.get(targetNote.id);
    if (!cardEl) return;

    lastHandledSearchTokenRef.current = searchJumpTarget.token;
    pendingScrollDateRef.current = null;
    if (fullscreenNoteIdRef.current && fullscreenNoteIdRef.current !== targetNote.id) {
      setFullscreenNoteId(null);
    }
    setFocusedNoteId(targetNote.id);

    // Wait 2 frames so ProseMirror search highlight decorations are painted in DOM
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (feedScrollRef.current) {
          feedScrollRef.current.dataset.ignoreTopbarScrollUntil = String(performance.now() + 900);
        }
        const matchEl = cardEl.querySelector('.giorno-search-match') as HTMLElement | null;
        const scrollTarget = matchEl || cardEl;
        scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [searchJumpTarget, notesInSection, visibleDays, rangeStartIso, rangeEndIso, hideDaysWithoutNotes, daysWithNotes]);

  // Index notes by dateIso sorted chronologically ASC so each new note appears BELOW existing ones
  const notesByDate = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const n of notesInSection) {
      if (n.deleted) continue;
      const arr = map.get(n.dateIso);
      if (arr) arr.push(n);
      else map.set(n.dateIso, [n]);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    }
    return map;
  }, [notesInSection]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of allEvents) {
      const arr = map.get(ev.dateIso);
      if (arr) arr.push(ev);
      else map.set(ev.dateIso, [ev]);
    }
    return map;
  }, [allEvents]);

  const datesWithContent = useMemo(() => {
    if (dateVisibility === 'notes') return daysWithNotes;
    const set = new Set(daysWithEvents);
    if (includeCalendarEvents) {
      for (const day of daysWithNotes) set.add(day);
    } else {
      for (const note of notesInSection) {
        if (!note.deleted) set.add(note.dateIso);
      }
    }
    return set;
  }, [notesInSection, daysWithEvents, daysWithNotes, dateVisibility, includeCalendarEvents]);

  const monthDays = useMemo(() => calendarMonthDays(calendarMonthDate), [calendarMonthDate]);

  const jumpToDate = useCallback(
    (iso: string) => {
      setShowCalendarPopover(false);
      setRevealedDateIso(iso);
      pinToInitialDateRef.current = null;
      pendingRestoreScrollTopRef.current = null;
      if (jumpRetryTimerRef.current !== null) {
        window.clearTimeout(jumpRetryTimerRef.current);
        jumpRetryTimerRef.current = null;
      }
      if (
        window.innerWidth <= 768 &&
        document.activeElement instanceof HTMLElement &&
        document.activeElement.isContentEditable
      ) {
        document.activeElement.blur();
      }
      const target = parseISO(iso);
      const range = giornataCalendarRange(iso);
      const isOutsideRange = iso < rangeStartIso || iso > rangeEndIso;
      if (isOutsideRange || range.start < rangeStartIso) setRangeStartIso(range.start);
      if (isOutsideRange || range.end > rangeEndIso) setRangeEndIso(range.end);
      onSelectDate(iso);
      setCalendarMonthDate(target);
      pendingScrollDateRef.current = iso;
      setScrollJumpToken((t) => t + 1);
      if (!isOutsideRange) {
        const el = dayRefs.current.get(iso);
        if (el) {
          scrollToDayElement(el);
        }
      }
    },
    [onSelectDate, rangeStartIso, rangeEndIso, scrollToDayElement]
  );

  const handleBulkHeaderClick = (event: React.MouseEvent, id: string) => {
    if (!isBulkSelecting || (event.target as HTMLElement).closest('.bulk-item-checkbox')) return;
    event.preventDefault();
    event.stopPropagation();
    bulk.toggleItem(id);
  };

  const openCalendarOnDate = useCallback((iso: string) => {
    setCalendarMonthDate(parseISO(iso));
    setShowCalendarPopover(true);
  }, []);

  const syncGroupIndex = useMemo(() => buildSyncGroupIndex(allNotes), [allNotes]);
  const sectionMap = useMemo(() => {
    const map = new Map<string, Section>();
    for (const s of sections) map.set(s.id, s);
    return map;
  }, [sections]);

  const activeBaseTypography = useMemo(() => {
    const targetId = fullscreenNoteId || focusedNoteId;
    const targetNote = targetId ? notesInSection.find((n) => n.id === targetId) : null;
    const target = hasUnwrittenEventComment(targetNote) ? null : targetNote;
    return {
      fontSize: target?.defaultFontSize ?? defaultNoteFontSize,
      fontFamily: target?.defaultFontFamily ?? defaultNoteFontFamily,
      lineHeight: target?.defaultLineHeight ?? defaultNoteLineHeight,
    };
  }, [
    fullscreenNoteId,
    focusedNoteId,
    notesInSection,
    defaultNoteFontSize,
    defaultNoteFontFamily,
    defaultNoteLineHeight,
  ]);
  const activeBaseFontSize = activeBaseTypography.fontSize;
  const activeBaseFontFamily = activeBaseTypography.fontFamily;
  const activeBaseLineHeight = activeBaseTypography.lineHeight;

  const isCoarseMobileEnv = useMemo(
    () =>
      typeof window !== 'undefined' &&
      (window.innerWidth <= 768 ||
        Boolean(window.matchMedia?.('(pointer: coarse)').matches) ||
        /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)),
    []
  );

  const [visibleMobileDays, setVisibleMobileDays] = useState<Set<string>>(() => {
    const initial = new Set<string>([selectedDateIso, todayIso]);
    return initial;
  });

  useEffect(() => {
    if (!isCoarseMobileEnv) return;
    // Always keep selectedDateIso and its immediate neighbors pre-mounted on mobile
    setVisibleMobileDays((prev) => {
      const next = new Set(prev);
      let changed = false;
      const idx = visibleDays.indexOf(selectedDateIso);
      const start = Math.max(0, (idx >= 0 ? idx : 0) - 2);
      const end = Math.min(visibleDays.length - 1, (idx >= 0 ? idx : 0) + 2);
      for (let i = start; i <= end; i++) {
        const d = visibleDays[i];
        if (d && !next.has(d)) {
          next.add(d);
          changed = true;
        }
      }
      if (!next.has(selectedDateIso)) {
        next.add(selectedDateIso);
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [isCoarseMobileEnv, selectedDateIso, visibleDays]);

  useEffect(() => {
    if (!isCoarseMobileEnv || typeof IntersectionObserver === 'undefined') return;
    const rootEl = feedScrollRef.current;
    if (!rootEl) return;

    const io = new IntersectionObserver(
      (entries) => {
        if (document.documentElement.classList.contains('mobile-kbd-open')) return;
        setVisibleMobileDays((prev) => {
          let next: Set<string> | null = null;
          for (const entry of entries) {
            const iso = (entry.target as HTMLElement).dataset.giornataDate;
            if (!iso) continue;
            if (entry.isIntersecting) {
              if (! (next ?? prev).has(iso)) {
                if (!next) next = new Set(prev);
                next.add(iso);
              }
            } else if ((next ?? prev).has(iso) && iso !== selectedDateIso && iso !== todayIso) {
              if (!next) next = new Set(prev);
              next.delete(iso);
            }
          }
          return next ?? prev;
        });
      },
      {
        root: isMobileDocScroll() ? null : rootEl,
        rootMargin: '420px 0px 420px 0px',
        threshold: 0,
      }
    );

    for (const el of dayRefs.current.values()) {
      io.observe(el);
    }
    return () => io.disconnect();
  }, [isCoarseMobileEnv, feedDays, selectedDateIso, todayIso]);

  const activateNoteEditor = useCallback((noteId: string) => {
    setRecentLiveNoteIds((prev) => {
      if (prev[0] === noteId) return prev;
      return [noteId, ...prev.filter((id) => id !== noteId)].slice(0, MAX_RECENT_LIVE_EDITORS);
    });
    setFocusedNoteId((cur) => (cur === noteId ? cur : noteId));
  }, []);

  const requestMobileKeyboardBridge = useCallback(() => {
    if (window.innerWidth <= 768) {
      mobileKbdBridgeRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const isNoteLive = (
    noteId: string,
    dayIso: string,
    contentHtml: string,
    isFocused: boolean,
    hasSearchMatch: boolean,
    wantsAutoFocus: boolean,
    isFullscreenBg: boolean
  ): boolean => {
    if (isFullscreenBg) return false;
    return (
      isFocused ||
      wantsAutoFocus ||
      hasSearchMatch ||
      (isCoarseMobileEnv && visibleMobileDays.has(dayIso)) ||
      recentLiveNoteIds.includes(noteId) ||
      needsLiveNodeViewPreview(contentHtml)
    );
  };

  const handleEditorFocus = useCallback(
    (ed: Editor, note: Note) => {
      setActiveEditor(ed);
      setFocusedNoteId(note.id);
      setRecentLiveNoteIds((prev) => {
        if (prev[0] === note.id) return prev;
        return [note.id, ...prev.filter((id) => id !== note.id)].slice(0, MAX_RECENT_LIVE_EDITORS);
      });
      if (note.linkedEvent) {
        setEditingEventNoteId(note.id);
      } else {
        setEditingEventNoteId(null);
      }
      onSelectDate(note.dateIso);
      if (eventCommentDraftRef.current?.id !== note.id) onSelectNote(note.id);
    },
    [onSelectDate, onSelectNote]
  );

  const handleEditorBlur = useCallback(
    (ed: Editor, _note: Note, event?: FocusEvent) => {
      if (isPickingImageRef.current) return;
      if (fullscreenNoteIdRef.current) return;
      if (Date.now() - lastToolbarTouchAtRef.current < 650) return;
      const nextTarget = (event?.relatedTarget as Element | null) || null;
      if (nextTarget) {
        if (toolbarRef.current?.contains(nextTarget)) return;
        if (nextTarget.closest('.giornata-sticky-header')) return;
        if (nextTarget.closest('[data-toolbar-popover="true"]')) return;
        if (nextTarget.closest('.ai-popover-menu') || nextTarget.closest('.selection-ai-bubble')) {
          return;
        }
        if (nextTarget.closest(MODAL_DIALOG_SELECTOR)) return;
        if (cursorBannerRef.current?.contains(nextTarget)) return;
        if (ed.view?.dom && ed.view.dom.contains(nextTarget)) return;
      } else if (
        document.querySelector(`${MODAL_DIALOG_SELECTOR}, [data-toolbar-popover="true"], .ai-popover-menu`)
      ) {
        return;
      }
      setActiveEditor((cur) => (cur === ed ? null : cur));
    },
    []
  );

  const handleCreateAndFocus = (dateIso: string) => {
    if (window.innerWidth <= 768) {
      mobileKbdBridgeRef.current?.focus({ preventScroll: true });
    }
    onSelectDate(dateIso);
    void onCreateNoteForDate(dateIso).catch(() => {});
  };

  const createEventCommentDraft = (dateIso: string, event: CalendarEvent): Note => {
    const now = new Date().toISOString();
    return {
      id: createId('note'),
      sectionId: section.id,
      dateIso,
      title: event.title,
      linkedEvent: event,
      contentHtml: '',
      createdAt: now,
      updatedAt: now,
    };
  };

  const openEventComment = (dateIso: string, event: CalendarEvent, existingNote?: Note) => {
    const currentDraft = eventCommentDraftRef.current;
    const isCurrentEvent = currentDraft?.linkedEvent?.id === event.id;
    if (!isCurrentEvent) finishEventCommentDraft();

    if (window.innerWidth <= 768) {
      mobileKbdBridgeRef.current?.focus({ preventScroll: true });
    }
    onSelectDate(dateIso);

    const note = existingNote ?? (isCurrentEvent ? currentDraft : createEventCommentDraft(dateIso, event));
    if (existingNote) onSelectNote(note.id);
    else updateEventCommentDraft(note);
    setFocusedNoteId(note.id);
    setEditingEventNoteId(note.id);
    setAutoFocusNoteId(note.id);
  };

  const runEventDraftAction = (note: Note, action: () => void) => {
    void saveEventCommentDraft(note)?.then(action).catch((error) => {
      console.error('Impossibile salvare il commento per eseguire l’azione', error);
    });
  };

  const openNoteTransfer = onTransferNote
    ? (note: Note, initialMode?: 'move' | 'copy') => {
        const draft = eventCommentDraftRef.current;
        if (draft?.id === note.id) {
          onTransferNote(note.id, draft, () => saveEventCommentDraft(draft), initialMode);
        } else {
          onTransferNote(note.id, undefined, undefined, initialMode);
        }
      }
    : undefined;

  const deleteEventComment = (note: Note) => {
    const draft = eventCommentDraftRef.current;
    if (draft?.id !== note.id) {
      onRequestDeleteNote(note);
      return;
    }
    onRequestDeleteNote(draft, () => {
      updateEventCommentDraft(null);
      setEditingEventNoteId(null);
      setFocusedNoteId(null);
      setAutoFocusNoteId(null);
      setActiveEditor(null);
      setFullscreenNoteId(null);
    });
  };

  const defaultTypographyRef = useRef({
    fontSize: defaultNoteFontSize,
    fontFamily: defaultNoteFontFamily,
    lineHeight: defaultNoteLineHeight,
  });
  defaultTypographyRef.current = {
    fontSize: defaultNoteFontSize,
    fontFamily: defaultNoteFontFamily,
    lineHeight: defaultNoteLineHeight,
  };

  const handlePatchFeedNote = useCallback(
    (noteId: string, patch: NotePatch) => {
      const draft = eventCommentDraftRef.current;
      if (draft?.id === noteId) {
        if (patch.contentHtml !== undefined && !isNoteContentEmpty(patch.contentHtml)) {
          const firstEdit = { ...draft, contentHtml: patch.contentHtml };
          updateEventCommentDraft(firstEdit);
          void saveEventCommentDraft(firstEdit)?.catch(() => {});
        }
        return;
      }
      const latestNote = notesInSectionRef.current.find((n) => n.id === noteId && !n.deleted);
      if (latestNote && hasUnwrittenEventComment(latestNote) && patch.contentHtml !== undefined) {
        if (isNoteContentEmpty(patch.contentHtml)) return;
        const defaults = defaultTypographyRef.current;
        onPatchNote(latestNote.id, {
          ...patch,
          defaultFontSize: defaults.fontSize,
          defaultFontFamily: defaults.fontFamily,
          defaultLineHeight: defaults.lineHeight,
        });
      } else {
        onPatchNote(noteId, patch);
      }
    },
    [onPatchNote, saveEventCommentDraft, updateEventCommentDraft]
  );

  useEffect(() => {
    if (!focusTitleNoteId) return;
    if (notesInSection.some((note) => note.id === focusTitleNoteId && !note.deleted)) {
      setFocusedNoteId(focusTitleNoteId);
      setAutoFocusNoteId(focusTitleNoteId);
      onConsumeFocusTitle?.();
    }
  }, [focusTitleNoteId, notesInSection, onConsumeFocusTitle]);

  const currentHighlightedNoteId = focusedNoteId;
  const focusedNoteObj =
    notesInSection.find((note) => note.id === currentHighlightedNoteId && !note.deleted) ??
    (eventCommentDraft?.id === currentHighlightedNoteId ? eventCommentDraft : null);
  const focusedEvent = focusedNoteObj?.linkedEvent;
  const focusedEventTitle = focusedEvent
    ? eventTitleOverrides[focusedEvent.id]?.trim() ||
      allEvents.find((event) => event.id === focusedEvent.id)?.title.trim()
    : '';
  const focusedTitle = focusedEventTitle || focusedNoteObj?.title.trim() ||
    focusedEvent?.title.trim() || 'Nota senza titolo';

  const activeContextDateIso = focusedNoteObj?.dateIso || selectedDateIso;

  const sheetRef = useRef<HTMLElement | null>(null);
  const stickyHeaderRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    const header = stickyHeaderRef.current;
    if (!sheet || !header) return;
    const syncHeaderHeight = () => {
      if (document.documentElement.classList.contains('mobile-kbd-open')) return;
      const h = Math.round(header.getBoundingClientRect().height);
      if (h > 0) {
        sheet.style.setProperty('--giornata-header-h', `${h}px`);
      }
    };
    syncHeaderHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncHeaderHeight);
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  return (
    <main className="editor-sheet giornata-sheet" ref={sheetRef}>
      <textarea
        ref={mobileKbdBridgeRef}
        aria-hidden="true"
        tabIndex={-1}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className="mobile-kbd-bridge"
      />
      {/* Sticky Top Header + Shared Formatting Toolbar */}
      <div className="giornata-sticky-header" ref={stickyHeaderRef}>
        <BulkSelectionBar controls={bulk} />
        <div className="giornata-header-bar">
          <div className="giornata-header-left" ref={calPopoverRef}>
            <button
              type="button"
              className={`pill-btn tonal giornata-date-pill ${showCalendarPopover ? 'open' : ''}`}
              onClick={() => setShowCalendarPopover((v) => !v)}
              title="Apri calendario per passare velocemente a un'altra data"
            >
              <Calendar size={12} />
              <span style={{ textTransform: 'capitalize' }}>
                {safeFormatDateIso(activeContextDateIso, 'EEE d MMM yyyy')}
              </span>
              <ChevronDown
                size={12}
                className={`m3-dropdown-chevron ${showCalendarPopover ? 'open' : ''}`}
              />
            </button>

            <button
              type="button"
              className="oggi-btn"
              onClick={() => jumpToDate(format(new Date(), 'yyyy-MM-dd'))}
              title="Torna subito alla giornata di oggi"
            >
              Oggi
            </button>
            <BulkSelectionToggle kind="note" controls={bulk} />

            {searchJumpTarget?.query && onClearSearchHighlight && (
              <span className="meta-chip search-highlight-chip">
                Evidenziato: «{searchJumpTarget.query}»
                <button
                  type="button"
                  title="Rimuovi evidenziazione ricerca"
                  aria-label="Rimuovi evidenziazione ricerca"
                  onClick={() => onClearSearchHighlight()}
                  style={{ display: 'inline-flex', marginLeft: 3 }}
                >
                  <X size={11} />
                </button>
              </span>
            )}

            {focusedNoteObj && (
              <button
                ref={cursorBannerRef}
                type="button"
                className="giornata-cursor-banner"
                title={`Torna a «${focusedTitle}»`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const cardEl = noteCardRefs.current.get(focusedNoteObj.id);
                  if (cardEl) {
                    cardEl.scrollIntoView({ behavior: 'auto', block: 'center' });
                  } else {
                    jumpToDate(focusedNoteObj.dateIso);
                  }
                  if (activeEditor && !activeEditor.isDestroyed) {
                    activeEditor.commands.focus(undefined, { scrollIntoView: false });
                  }
                }}
              >
                <span className="giornata-cursor-pulse" />
                <PenLine size={11} />
                <span className="giornata-cursor-title">{focusedTitle}</span>
              </button>
            )}

            {/* Quick Calendar Popover */}
            {showCalendarPopover && (
              <div className="giornata-cal-popover" role="dialog" aria-label="Seleziona data">
                <div className="mini-cal-header">
                  <CalendarMonthNavigation date={calendarMonthDate} onChange={setCalendarMonthDate} />
                  <button
                    type="button"
                    className="oggi-btn"
                    onClick={() => jumpToDate(format(new Date(), 'yyyy-MM-dd'))}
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
                  {monthDays.map((day) => {
                    const iso = format(day, 'yyyy-MM-dd');
                    const isSelected = iso === activeContextDateIso;
                    const isToday = iso === todayIso;
                    const inMonth = isSameMonth(day, calendarMonthDate);
                    const hasDot = datesWithContent.has(iso);
                    return (
                      <button
                        key={iso}
                        type="button"
                        className={`cal-day ${!inMonth ? 'other-month' : ''} ${
                          isToday ? 'is-today' : ''
                        } ${isSelected ? 'selected' : ''}`}
                        onClick={() => jumpToDate(iso)}
                      >
                        <span>{format(day, 'd')}</span>
                        {hasDot && <span className="cal-dot" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Shared Material 3 Expressive Pill Toolbar (targets focused note/appointment) */}
          <GiornataFormattingToolbar
            editor={activeEditor}
            baseFontSize={activeBaseFontSize}
            baseFontFamily={activeBaseFontFamily}
            baseLineHeight={activeBaseLineHeight}
            onPickImage={openImagePicker}
            toolbarRef={toolbarRef}
            compactMobile
          />
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: 'none' }}
            onChange={async (e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = '';
              imagePickerCleanupRef.current?.();
              const targetEd =
                pendingImageEditorRef.current && !pendingImageEditorRef.current.isDestroyed
                  ? pendingImageEditorRef.current
                  : activeEditorRef.current;
              pendingImageEditorRef.current = null;
              isPickingImageRef.current = false;
              if (!targetEd || targetEd.isDestroyed || files.length === 0) return;
              for (const f of files) {
                if (targetEd.isDestroyed) break;
                try {
                  await insertImageFileIntoEditor(targetEd, f);
                } catch (err) {
                  console.error('Errore caricamento immagine:', err);
                }
              }
            }}
          />
        </div>
      </div>

      {/* Continuous Scrollable Days Sheet */}
      <div
        className="giornata-feed-scroll"
        ref={feedScrollRef}
        onScroll={handleFeedScroll}
        onTouchStart={cancelInitialPin}
        onWheel={cancelInitialPin}
        onPointerDown={cancelInitialPin}
      >
        <div className={`giornata-feed-inner${isBulkSelecting ? ' bulk-selecting' : ''}`}>
          <div className="giornata-range-loader">
            <button
              type="button"
              className="pill-btn"
              onClick={() => loadAdjacentMonth(-1)}
            >
              <ChevronUp size={13} /> Carica il mese precedente
            </button>
          </div>

          {feedDays.map((dayIso, index) => {
            const month = dayIso.slice(0, 7);
            const startsMonth = index === 0 || month !== feedDays[index - 1].slice(0, 7);
            const divider = startsMonth ? (
              <h2 className="giornata-month-divider" data-giornata-month={month} key={`month-${month}`}>
                <span>{safeFormatDateIso(month + '-01', 'MMMM yyyy')}</span>
              </h2>
            ) : null;
            if (dayIso === month) return divider;
            const isToday = dayIso === todayIso;
            const isEditingDay = Boolean(focusedNoteObj && focusedNoteObj.dateIso === dayIso);
            const showAllEntries = !hideDaysWithoutNotes || isToday || dayIso === revealedDateIso;
            const showUnannotatedEvents = showAllEntries || includeCalendarEvents;
            const rawDayEvents = eventsByDate.get(dayIso) || [];
            const savedDayNotes = notesByDate.get(dayIso) || [];
            const dayNotes = showAllEntries || isBulkSelecting ? savedDayNotes : savedDayNotes.filter((note) =>
              hasGiornataNoteContent(note) ||
              note.id === focusedNoteId ||
              note.id === focusTitleNoteId ||
              note.id === fullscreenNoteId
            );

            // Map synced events to at most one primary linked note so extra notes are always shown
            const eventNoteMap = new Map<string, Note>();
            const primaryEventNoteIds = new Set<string>();
            const syncedIds = new Set(rawDayEvents.map((e) => e.id));
            for (const n of dayNotes) {
              const evId = n.linkedEvent?.id;
              if (evId && syncedIds.has(evId) && !eventNoteMap.has(evId)) {
                eventNoteMap.set(evId, n);
                primaryEventNoteIds.add(n.id);
              }
            }

            // Sort appointments by live calendar start time
            const dayEvents = rawDayEvents.filter((event) =>
              showUnannotatedEvents || eventNoteMap.has(event.id) ||
              (eventCommentDraft?.dateIso === dayIso && eventCommentDraft.linkedEvent?.id === event.id)
            ).sort((a, b) => {
              const noteA = eventNoteMap.get(a.id);
              const noteB = eventNoteMap.get(b.id);
              const startA = a.startTime || noteA?.linkedEvent?.startTime;
              const startB = b.startTime || noteB?.linkedEvent?.startTime;
              const diffStart = timeSortKey(startA) - timeSortKey(startB);
              if (diffStart !== 0) return diffStart;
              const endA = a.endTime ?? noteA?.linkedEvent?.endTime;
              const endB = b.endTime ?? noteB?.linkedEvent?.endTime;
              const diffEnd = timeSortKey(endA) - timeSortKey(endB);
              if (diffEnd !== 0) return diffEnd;
              return a.id.localeCompare(b.id);
            });

            // Sort free notes: any note with a linkedEvent startTime sorts chronologically by startTime,
            // followed by untimed notes in creation order
            const freeNotes = dayNotes
              .filter((n) => !primaryEventNoteIds.has(n.id))
              .sort((a, b) => {
                const keyA = timeSortKey(a.linkedEvent?.startTime);
                const keyB = timeSortKey(b.linkedEvent?.startTime);
                if (keyA !== keyB) return keyA - keyB;
                return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
              });

            return (
              <React.Fragment key={dayIso}>
                {divider}
                <section
                  data-giornata-date={dayIso}
                  ref={(el) => {
                    if (el) dayRefs.current.set(dayIso, el);
                    else dayRefs.current.delete(dayIso);
                  }}
                  className={`giornata-day-block ${isToday ? 'is-today' : ''} ${
                    isEditingDay ? 'is-active-day' : ''
                  }`}
                >
                  {/* Clickable Date Header -> opens quick calendar popover */}
                  <div className="giornata-day-header">
                    <button
                      type="button"
                      className="giornata-date-trigger"
                      onClick={() => openCalendarOnDate(dayIso)}
                      title="Clicca per aprire il calendario e passare velocemente a un'altra data"
                    >
                      {isToday && <span className="giornata-today-chip">Oggi</span>}
                      {isEditingDay && !isToday && (
                        <span className="giornata-active-day-chip">
                          <span className="giornata-cursor-pulse" /> In modifica
                        </span>
                      )}
                      <span className="giornata-date-heading">
                        <span className="date-full">
                          {safeFormatDateIso(dayIso, 'EEEE d MMMM yyyy')}
                        </span>
                        <span className="date-short">
                          {safeFormatDateIso(dayIso, 'EEE d MMM yyyy')}
                        </span>
                      </span>
                      <Calendar size={13} className="giornata-date-cal-icon" />
                    </button>

                    <button
                      type="button"
                      className="pill-btn tonal giornata-add-btn"
                      onClick={() => handleCreateAndFocus(dayIso)}
                    >
                      <Plus size={12} /> Nuova nota
                    </button>
                  </div>

                  {/* Scheduled Calendar Appointments for this day */}
                  {dayEvents.length > 0 && (
                    <div className="giornata-events-list">
                      {dayEvents.map((ev) => {
                        const savedNote = eventNoteMap.get(ev.id);
                        const selectionId = savedNote?.id ?? bulkCalendarEventKey(ev.id);
                        const draft =
                          eventCommentDraft?.linkedEvent?.id === ev.id ? eventCommentDraft : null;
                        const linkedNote = savedNote ?? draft;
                        const hasContent = Boolean(linkedNote && !isNoteContentEmpty(linkedNote.contentHtml));
                        const isEditingEmpty = Boolean(
                          linkedNote && editingEventNoteId === linkedNote.id
                        );
                        const showEventEditor = Boolean(linkedNote && (hasContent || isEditingEmpty));
                        const isFocused = Boolean(
                          showEventEditor &&
                            linkedNote &&
                            linkedNote.id === currentHighlightedNoteId
                        );
                        const displayEventTitle =
                          ev.id in eventTitleOverrides
                            ? eventTitleOverrides[ev.id]
                            : ev.title || linkedNote?.title?.trim() || '';
                        const effectiveStart = ev.startTime || linkedNote?.linkedEvent?.startTime || '';
                        const effectiveEnd = ev.endTime ?? linkedNote?.linkedEvent?.endTime ?? '';
                        const effectiveEvent = {
                          ...ev,
                          title: displayEventTitle.trim() || ev.title,
                          startTime: effectiveStart,
                          endTime: effectiveEnd,
                        };
                        const openComments = () => openEventComment(dayIso, effectiveEvent, savedNote);
                        return (
                          <div
                            key={ev.id}
                            data-note-id={linkedNote?.id}
                            ref={(el) => {
                              if (!linkedNote) return;
                              if (el) noteCardRefs.current.set(linkedNote.id, el);
                              else noteCardRefs.current.delete(linkedNote.id);
                            }}
                            tabIndex={-1}
                            draggable={
                              !isBulkSelecting &&
                              Boolean(linkedNote && hasContent) &&
                              !(typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches)
                            }
                            onDragStart={
                              linkedNote && hasContent
                                ? (e) => {
                                    if ((e.target as HTMLElement | null)?.closest('.note-image-node, .ProseMirror')) {
                                      return;
                                    }
                                    if (!savedNote) void saveEventCommentDraft(linkedNote)?.catch(() => {});
                                    e.dataTransfer.effectAllowed = 'copyMove';
                                    e.dataTransfer.setData(NOTE_DRAG_MIME, linkedNote.id);
                                    e.dataTransfer.setData('text/plain', linkedNote.id);
                                  }
                                : undefined
                            }
                            className={`giornata-event-card ${bulk.selected?.has(selectionId) ? 'bulk-item-selected' : ''} ${isFocused ? 'focused' : ''} ${
                              linkedNote && searchJumpTarget?.noteId === linkedNote.id
                                ? 'search-jump-card'
                                : ''
                            }`}
                            onBlur={(e) => {
                              if (isPickingImageRef.current) return;
                              if (!linkedNote) return;
                              if (fullscreenNoteIdRef.current === linkedNote.id) return;
                              const card = e.currentTarget;
                              const noteId = linkedNote.id;
                              const leaveEventCard = (nextTarget: Node | null) => {
                                if (Date.now() - lastToolbarTouchAtRef.current < 650) return;
                                if (document.querySelector('[data-toolbar-popover="true"], .ai-popover-menu')) return;
                                if (
                                  nextTarget &&
                                  (card.contains(nextTarget) ||
                                    toolbarRef.current?.contains(nextTarget) ||
                                    cursorBannerRef.current?.contains(nextTarget) ||
                                    (nextTarget instanceof Element &&
                                      nextTarget.closest(
                                        `.giornata-sticky-header, [data-toolbar-popover="true"], ${MODAL_DIALOG_SELECTOR}`
                                      )))
                                ) {
                                  return;
                                }
                                setFocusedNoteId((cur) => (cur === noteId ? null : cur));
                                setActiveEditor((current) =>
                                  current && !current.isDestroyed && card.contains(current.view.dom)
                                    ? null
                                    : current
                                );
                                finishEventCommentDraft(noteId);
                                setEditingEventNoteId((cur) => (cur === noteId ? null : cur));
                                setAutoFocusNoteId((cur) => (cur === noteId ? null : cur));
                              };
                              if (e.relatedTarget) leaveEventCard(e.relatedTarget);
                              else requestAnimationFrame(() => leaveEventCard(document.activeElement));
                            }}
                          onClick={() => {
                            onSelectDate(dayIso);
                            if (linkedNote && showEventEditor) {
                              setFocusedNoteId(linkedNote.id);
                              if (savedNote) onSelectNote(savedNote.id);
                            }
                          }}
                        >
                          <div className="giornata-event-head" onClickCapture={(event) => handleBulkHeaderClick(event, selectionId)}>
                            <div className="giornata-event-head-left">
                              <BulkItemCheckbox id={selectionId} label={displayEventTitle.trim() || effectiveEvent.title || 'Appuntamento'} controls={bulk} />
                              {isFocused && (
                                <span
                                  className="giornata-focus-pill"
                                  title="Il cursore è su questo appuntamento"
                                >
                                  <span className="giornata-cursor-pulse" /> Attivo
                                </span>
                              )}
                              <EditableTimeChip
                                startTime={effectiveStart}
                                endTime={effectiveEnd}
                                readOnly
                              />
                              {(() => {
                                const badge = resolveCalendarBadge(ev, availableGoogleCalendars);
                                return (
                                  <span
                                    className={`provider-badge ${ev.provider}`}
                                    style={badge.style}
                                  >
                                    {badge.isOfficialTeams ? (
                                      <Video size={10} />
                                    ) : badge.dotColor ? (
                                      <span
                                        className="provider-badge-dot"
                                        style={{ background: badge.dotColor }}
                                      />
                                    ) : (
                                      <Video size={10} />
                                    )}
                                    {badge.label}
                                  </span>
                                );
                              })()}
                              <EventPeopleBadge
                                organizer={ev.organizer || linkedNote?.linkedEvent?.organizer}
                                attendees={
                                  ev.attendees?.length
                                    ? ev.attendees
                                    : linkedNote?.linkedEvent?.attendees
                                }
                                optionalAttendees={
                                  ev.optionalAttendees?.length
                                    ? ev.optionalAttendees
                                    : linkedNote?.linkedEvent?.optionalAttendees
                                }
                              />
                              <input
                                type="text"
                                className="giornata-event-title-input"
                                value={displayEventTitle}
                                placeholder={ev.title}
                                readOnly={isBulkSelecting}
                                tabIndex={isBulkSelecting ? -1 : undefined}
                                title={isBulkSelecting ? undefined : 'Clicca per rinominare questa riunione solo in myLife (non modifica Google Calendar / Teams)'}
                                onClick={(e) => e.stopPropagation()}
                                onFocus={() => {
                                  if (isBulkSelecting) return;
                                  setActiveEditor(null);
                                  onSelectDate(dayIso);
                                  if (linkedNote && showEventEditor) {
                                    setFocusedNoteId(linkedNote.id);
                                    if (savedNote) onSelectNote(savedNote.id);
                                  }
                                }}
                                onChange={(e) =>
                                  handleEventTitleChange(ev, e.target.value, savedNote)
                                }
                                onKeyDown={(e) => {
                                  if (isBulkSelecting) return;
                                  if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                                    e.preventDefault();
                                    if (linkedNote && showEventEditor) {
                                      const bodyEl = noteCardRefs.current
                                        .get(linkedNote.id)
                                        ?.querySelector('.ProseMirror') as HTMLElement | null;
                                      bodyEl?.focus();
                                    } else {
                                      openComments();
                                    }
                                  }
                                }}
                                onBlur={(e) =>
                                  handleEventTitleBlur(ev, e.target.value, savedNote)
                                }
                              />
                              {linkedNote && showEventEditor && (
                                <SyncedCopiesBadge
                                  note={linkedNote}
                                  allNotes={allNotes}
                                  sections={sections}
                                  syncGroupIndex={syncGroupIndex}
                                  sectionMap={sectionMap}
                                  compact
                                  onJumpToNote={onJumpToNote}
                                  onUnlinkCopy={onUnlinkSyncedCopy}
                                />
                              )}
                            </div>

                            {!isBulkSelecting && (linkedNote && isFocused ? (
                              <NoteQuickActions
                                onTransferNote={openNoteTransfer}
                                note={linkedNote}
                                onShowNoteHistory={savedNote ? onShowNoteHistory : undefined}
                                onStoredAction={savedNote ? undefined : (action) =>
                                  runEventDraftAction(linkedNote, action)
                                }
                                section={section}
                                sections={sections}
                                allNotes={allNotes}
                                syncGroupIndex={syncGroupIndex}
                                onOpenFullscreen={(n) => {
                                  setFullscreenNoteId(n.id);
                                  setEditingEventNoteId(n.id);
                                  setFocusedNoteId(n.id);
                                  if (savedNote) onSelectNote(n.id);
                                }}
                                onMoveNoteToSection={onMoveNoteToSection}
                                onMoveNoteIntoNote={onMoveNoteIntoNote}
                                onMoveNoteIntoNewNoteInSection={onMoveNoteIntoNewNoteInSection}
                                onCopyNoteToSection={onCopyNoteToSection}
                                onCopyNoteIntoNote={onCopyNoteIntoNote}
                                onCopyNoteIntoNewNoteInSection={onCopyNoteIntoNewNoteInSection}
                                onOpenLinkSync={onOpenLinkSync}
                                onPatchNote={handlePatchFeedNote}
                                onRequestDeleteNote={deleteEventComment}
                              />
                            ) : (
                              <div className="giornata-card-actions">
                                <NoteTrashButton onDelete={() => {
                                  if (savedNote) onRequestDeleteNote(savedNote);
                                  else onRequestDeleteNote(createEventCommentDraft(dayIso, effectiveEvent));
                                }} />
                              </div>
                            ))}
                          </div>

                          {showEventEditor && savedNote && (
                            <span className="giornata-saved-time">{getNoteSaveLabel(savedNote.id)}</span>
                          )}
                          {showEventEditor && linkedNote ? (
                            <FeedNoteBody
                              key={linkedNote.id}
                              note={linkedNote}
                              isLive={isNoteLive(
                                linkedNote.id,
                                dayIso,
                                linkedNote.contentHtml,
                                isFocused,
                                Boolean(searchJumpTarget?.noteId === linkedNote.id && searchJumpTarget.query),
                                autoFocusNoteId === linkedNote.id,
                                fullscreenNoteId === linkedNote.id
                              )}
                              collapsible
                              defaultNoteFontSize={defaultNoteFontSize}
                              defaultNoteFontFamily={defaultNoteFontFamily}
                              defaultNoteLineHeight={defaultNoteLineHeight}
                              autoFocus={autoFocusNoteId === linkedNote.id}
                              searchHighlightQuery={
                                searchJumpTarget?.noteId === linkedNote.id
                                  ? searchJumpTarget.query
                                  : ''
                              }
                              searchHighlightToken={searchJumpTarget?.token || 0}
                              onActivate={activateNoteEditor}
                              onRequestMobileKbdBridge={requestMobileKeyboardBridge}
                              onPatchNote={handlePatchFeedNote}
                              onEditorFocus={handleEditorFocus}
                              onEditorBlur={handleEditorBlur}
                            />
                          ) : !isBulkSelecting && (
                            <button
                              type="button"
                              className="giornata-event-prompt"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                e.stopPropagation();
                                openComments();
                              }}
                            >
                              <Plus size={12} /> Aggiungi commenti
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Free Notes for this day */}
                {freeNotes.length > 0 && (
                  <div className="giornata-notes-list">
                    {freeNotes.map((note) => {
                      const isFocused = note.id === currentHighlightedNoteId;
                      if (isTodoCreatedNote(note)) {
                        return (
                          <GiornataTodoCard
                            key={note.id}
                            note={note}
                            allNotes={allNotes}
                            savedBuckets={savedBuckets}
                            isFocused={isFocused}
                            isSearchJump={searchJumpTarget?.noteId === note.id}
                            isBulkSelecting={isBulkSelecting}
                            bulk={bulk}
                            cardRef={(el) => {
                              if (el) noteCardRefs.current.set(note.id, el);
                              else noteCardRefs.current.delete(note.id);
                            }}
                            onDragStart={(e) => {
                              if ((e.target as HTMLElement | null)?.closest('input, textarea, button, a')) {
                                return;
                              }
                              e.dataTransfer.effectAllowed = 'copyMove';
                              e.dataTransfer.setData(NOTE_DRAG_MIME, note.id);
                              e.dataTransfer.setData('text/plain', note.id);
                            }}
                            onSelectCard={() => {
                              onSelectDate(dayIso);
                              onSelectNote(note.id);
                            }}
                            onPatchNote={onPatchNote}
                            onRequestDeleteNote={onRequestDeleteNote}
                            onOpenFullscreen={() => {
                              onSelectDate(dayIso);
                              onSelectNote(note.id);
                              setFocusedNoteId(note.id);
                              setFullscreenNoteId(note.id);
                            }}
                            onOpenTodo={onOpenTodo}
                            onCreateBucket={onCreateBucket}
                          />
                        );
                      }
                      return (
                        <div
                          key={note.id}
                          data-note-id={note.id}
                          ref={(el) => {
                            if (el) noteCardRefs.current.set(note.id, el);
                            else noteCardRefs.current.delete(note.id);
                          }}
                          draggable={
                            !isBulkSelecting &&
                            !(typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches)
                          }
                          onDragStart={(e) => {
                            if ((e.target as HTMLElement | null)?.closest('.note-image-node, .ProseMirror')) {
                              return;
                            }
                            e.dataTransfer.effectAllowed = 'copyMove';
                            e.dataTransfer.setData(NOTE_DRAG_MIME, note.id);
                            e.dataTransfer.setData('text/plain', note.id);
                          }}
                          className={`giornata-note-card ${bulk.selected?.has(note.id) ? 'bulk-item-selected' : ''} ${isFocused ? 'focused' : ''} ${
                            searchJumpTarget?.noteId === note.id ? 'search-jump-card' : ''
                          }`}
                          tabIndex={-1}
                          onBlur={(event) => {
                            if (isPickingImageRef.current || fullscreenNoteIdRef.current === note.id) return;
                            const card = event.currentTarget;
                            const leaveCard = (nextTarget: Node | null) => {
                              if (Date.now() - lastToolbarTouchAtRef.current < 650) return;
                              if (document.querySelector('[data-toolbar-popover="true"], .ai-popover-menu')) return;
                              if (nextTarget && (
                                card.contains(nextTarget) || toolbarRef.current?.contains(nextTarget) ||
                                cursorBannerRef.current?.contains(nextTarget) ||
                                (nextTarget instanceof Element &&
                                  nextTarget.closest(`.giornata-sticky-header, [data-toolbar-popover="true"], ${MODAL_DIALOG_SELECTOR}`))
                              )) return;
                              setFocusedNoteId((cur) => (cur === note.id ? null : cur));
                              setAutoFocusNoteId((cur) => (cur === note.id ? null : cur));
                              setActiveEditor((current) =>
                                current && !current.isDestroyed && card.contains(current.view.dom) ? null : current
                              );
                              if (!note.linkedEvent && !note.syncGroupId &&
                                !note.title.trim() && isNoteContentEmpty(note.contentHtml)) {
                                onDiscardEmptyNote(note.id);
                              }
                            };
                            // Some browsers briefly clear focus when moving from the title into the editor.
                            if (event.relatedTarget) leaveCard(event.relatedTarget);
                            else requestAnimationFrame(() => leaveCard(document.activeElement));
                          }}
                          onClick={() => {
                            if (!isFocused) {
                              onSelectDate(dayIso);
                              setFocusedNoteId(note.id);
                              onSelectNote(note.id);
                            }
                          }}
                        >
                          <div className="giornata-note-head" onClickCapture={(event) => handleBulkHeaderClick(event, note.id)}>
                            <BulkItemCheckbox id={note.id} label={note.title.trim() || 'Nota senza titolo'} controls={bulk} />
                            {isFocused && (
                              <span
                                className="giornata-focus-pill"
                                title="Il cursore è su questa nota"
                              >
                                <span className="giornata-cursor-pulse" /> Attiva
                              </span>
                            )}
                            <SyncedCopiesBadge
                              note={note}
                              allNotes={allNotes}
                              sections={sections}
                              syncGroupIndex={syncGroupIndex}
                              sectionMap={sectionMap}
                              compact
                              onJumpToNote={onJumpToNote}
                              onUnlinkCopy={onUnlinkSyncedCopy}
                            />
                            <input
                              ref={(el) => {
                                if (el) titleInputRefs.current.set(note.id, el);
                                else titleInputRefs.current.delete(note.id);
                              }}
                              className="giornata-note-title-input"
                              value={note.title}
                              placeholder="Titolo della nota..."
                              readOnly={isBulkSelecting}
                              tabIndex={isBulkSelecting ? -1 : undefined}
                              onFocus={() => {
                                if (isBulkSelecting) return;
                                setActiveEditor(null);
                                onSelectDate(dayIso);
                                setFocusedNoteId(note.id);
                                onSelectNote(note.id);
                              }}
                              onKeyDown={(e) => {
                                if (isBulkSelecting) return;
                                if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                                  e.preventDefault();
                                  const bodyEl = noteCardRefs.current
                                    .get(note.id)
                                    ?.querySelector('.ProseMirror') as HTMLElement | null;
                                  bodyEl?.focus();
                                }
                              }}
                              onChange={(e) => onPatchNote(note.id, { title: e.target.value })}
                            />
                            {!isBulkSelecting && <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              {isFocused ? (
                                <NoteQuickActions
                                  onTransferNote={openNoteTransfer}
                                  note={note}
                                  section={section}
                                  sections={sections}
                                  allNotes={allNotes}
                                  syncGroupIndex={syncGroupIndex}
                                  onOpenFullscreen={(n) => {
                                    setFullscreenNoteId(n.id);
                                    setFocusedNoteId(n.id);
                                    onSelectNote(n.id);
                                  }}
                                  onMoveNoteToSection={onMoveNoteToSection}
                                  onMoveNoteIntoNote={onMoveNoteIntoNote}
                                  onMoveNoteIntoNewNoteInSection={onMoveNoteIntoNewNoteInSection}
                                  onCopyNoteToSection={onCopyNoteToSection}
                                  onCopyNoteIntoNote={onCopyNoteIntoNote}
                                  onCopyNoteIntoNewNoteInSection={onCopyNoteIntoNewNoteInSection}
                                  onOpenLinkSync={onOpenLinkSync}
                                  onShowNoteHistory={onShowNoteHistory}
                                  onPatchNote={onPatchNote}
                                  onRequestDeleteNote={onRequestDeleteNote}
                                />
                              ) : (
                                <div className="giornata-card-actions">
                                  <NoteTrashButton onDelete={() => onRequestDeleteNote(note)} />
                                  <button
                                    type="button"
                                    className="icon-btn-sm"
                                    title="Apri nota a tutto schermo"
                                    aria-label="Apri nota a tutto schermo"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onSelectDate(dayIso);
                                      setFocusedNoteId(note.id);
                                      onSelectNote(note.id);
                                      setFullscreenNoteId(note.id);
                                    }}
                                  >
                                    <Maximize2 size={12} />
                                  </button>
                                </div>
                              )}
                            </div>}
                          </div>

                          {isFocused && (
                            <span className="giornata-saved-time">{getNoteSaveLabel(note.id)}</span>
                          )}
                          <FeedNoteBody
                            key={note.id}
                            note={note}
                            isLive={isNoteLive(
                              note.id,
                              dayIso,
                              note.contentHtml,
                              isFocused,
                              Boolean(searchJumpTarget?.noteId === note.id && searchJumpTarget.query),
                              autoFocusNoteId === note.id || focusTitleNoteId === note.id,
                              fullscreenNoteId === note.id
                            )}
                            collapsible
                            autoFocus={autoFocusNoteId === note.id || focusTitleNoteId === note.id}
                            defaultNoteFontSize={defaultNoteFontSize}
                            defaultNoteFontFamily={defaultNoteFontFamily}
                            defaultNoteLineHeight={defaultNoteLineHeight}
                            searchHighlightQuery={
                              searchJumpTarget?.noteId === note.id ? searchJumpTarget.query : ''
                            }
                            searchHighlightToken={searchJumpTarget?.token || 0}
                            onActivate={activateNoteEditor}
                            onRequestMobileKbdBridge={requestMobileKeyboardBridge}
                            onPatchNote={handlePatchFeedNote}
                            onEditorFocus={handleEditorFocus}
                            onEditorBlur={handleEditorBlur}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
                </section>
              </React.Fragment>
            );
          })}

          <div className="giornata-range-loader">
            <button
              type="button"
              className="pill-btn"
              onClick={() => loadAdjacentMonth(1)}
            >
              <ChevronDown size={13} /> Carica il mese successivo
            </button>
          </div>
        </div>
      </div>

      {/* Fullscreen Note Overlay */}
      {fullscreenNote && (() => {
        const fsNote = fullscreenNote;
        const originalFsEvent = fsNote.linkedEvent
          ? allEvents.find((e) => e.id === fsNote.linkedEvent?.id) || fsNote.linkedEvent
          : null;
        const fsEventTitle = fsNote.linkedEvent
          ? fsNote.linkedEvent.id in eventTitleOverrides
            ? eventTitleOverrides[fsNote.linkedEvent.id]
            : originalFsEvent?.title || fsNote.title.trim() || fsNote.linkedEvent.title
          : '';
        const fsStartTime = originalFsEvent?.startTime || fsNote.linkedEvent?.startTime || '';
        const fsEndTime = originalFsEvent?.endTime ?? fsNote.linkedEvent?.endTime ?? '';
        const focusFullscreenEditor = () => {
          if (activeEditor && !activeEditor.isDestroyed) {
            activeEditor.commands.focus('start');
            return;
          }
          const pm = document.querySelector('.giornata-fullscreen-body .ProseMirror') as HTMLElement | null;
          pm?.focus();
        };
        return (
          <div
            className="giornata-fullscreen-overlay"
            onClick={() => closeFullscreen()}
            role="dialog"
            aria-modal="true"
            aria-label="Nota a tutto schermo"
          >
            <div className="giornata-fullscreen-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="giornata-fullscreen-top">
                <div className="editor-breadcrumb">
                  <CalendarDays size={13} />
                  <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>Giornata</span>
                  <span>›</span>
                  <span style={{ textTransform: 'capitalize' }}>
                    <span className="date-full">
                      {safeFormatDateIso(fsNote.dateIso, 'EEEE d MMMM yyyy')}
                    </span>
                    <span className="date-short">
                      {safeFormatDateIso(fsNote.dateIso, 'EEE d MMM yyyy')}
                    </span>
                  </span>
                  <SyncedCopiesBadge
                    note={fsNote}
                    allNotes={allNotes}
                    sections={sections}
                    syncGroupIndex={syncGroupIndex}
                    sectionMap={sectionMap}
                    compact
                    onJumpToNote={(target, syncId) => {
                      closeFullscreen(true);
                      onJumpToNote(target, syncId);
                    }}
                    onUnlinkCopy={onUnlinkSyncedCopy}
                  />
                  {fullscreenSavedNote && (
                    <span className="giornata-saved-time">{getNoteSaveLabel(fsNote.id)}</span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <NoteQuickActions
                    onTransferNote={openNoteTransfer}
                    note={fsNote}
                    onShowNoteHistory={fullscreenSavedNote ? onShowNoteHistory : undefined}
                    onStoredAction={fullscreenSavedNote ? undefined : (action) =>
                      runEventDraftAction(fsNote, action)
                    }
                    section={section}
                    sections={sections}
                    allNotes={allNotes}
                    syncGroupIndex={syncGroupIndex}
                    onMoveNoteToSection={(id, targetSec) => {
                      closeFullscreen(true);
                      onMoveNoteToSection(id, targetSec);
                    }}
                    onMoveNoteIntoNote={(srcId, targetId) => {
                      closeFullscreen(true);
                      onMoveNoteIntoNote(srcId, targetId);
                    }}
                    onMoveNoteIntoNewNoteInSection={(srcId, targetSec) => {
                      closeFullscreen(true);
                      onMoveNoteIntoNewNoteInSection(srcId, targetSec);
                    }}
                    onCopyNoteToSection={onCopyNoteToSection}
                    onCopyNoteIntoNote={(srcId, targetId) => {
                      closeFullscreen(true);
                      onCopyNoteIntoNote(srcId, targetId);
                    }}
                    onCopyNoteIntoNewNoteInSection={(srcId, targetSec) => {
                      closeFullscreen(true);
                      onCopyNoteIntoNewNoteInSection(srcId, targetSec);
                    }}
                    onOpenLinkSync={
                      onOpenLinkSync
                        ? (n) => {
                            closeFullscreen(true);
                            onOpenLinkSync(n);
                          }
                        : undefined
                    }
                    onPatchNote={handlePatchFeedNote}
                    onRequestDeleteNote={(n) => {
                      deleteEventComment(n);
                    }}
                  />
                  <button
                    type="button"
                    className="pill-btn tonal"
                    style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                    onClick={() => closeFullscreen()}
                    title="Esci da tutto schermo (Esc)"
                  >
                    <Minimize2 size={12} /> Chiudi tutto schermo
                  </button>
                </div>
              </div>

              <div className="giornata-fullscreen-header">
                {fsNote.linkedEvent && originalFsEvent ? (
                  <div className="giornata-event-head-left" style={{ marginBottom: 4 }}>
                    <EditableTimeChip
                      startTime={fsStartTime}
                      endTime={fsEndTime}
                      readOnly
                    />
                    {(() => {
                      const badge = resolveCalendarBadge(
                        originalFsEvent || fsNote.linkedEvent,
                        availableGoogleCalendars
                      );
                      return (
                        <span
                          className={`provider-badge ${fsNote.linkedEvent.provider}`}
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
                          {badge.label}
                        </span>
                      );
                    })()}
                    <EventPeopleBadge
                      organizer={originalFsEvent?.organizer || fsNote.linkedEvent.organizer}
                      attendees={
                        originalFsEvent?.attendees?.length
                          ? originalFsEvent.attendees
                          : fsNote.linkedEvent.attendees
                      }
                      optionalAttendees={
                        originalFsEvent?.optionalAttendees?.length
                          ? originalFsEvent.optionalAttendees
                          : fsNote.linkedEvent.optionalAttendees
                      }
                    />
                    <input
                      type="text"
                      className="editor-title-input"
                      style={{ flex: 1, minWidth: 180, fontSize: 21 }}
                      value={fsEventTitle}
                      placeholder={originalFsEvent.title}
                      title="Modifica il titolo solo in myLife (non modifica Google Calendar / Teams)"
                      onChange={(e) =>
                        handleEventTitleChange(originalFsEvent, e.target.value, fullscreenSavedNote)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                          e.preventDefault();
                          focusFullscreenEditor();
                        }
                      }}
                      onBlur={(e) =>
                        handleEventTitleBlur(originalFsEvent, e.target.value, fullscreenSavedNote)
                      }
                    />
                  </div>
                ) : (
                  <input
                    className="editor-title-input"
                    value={fsNote.title}
                    placeholder="Titolo della nota..."
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                        e.preventDefault();
                        focusFullscreenEditor();
                      }
                    }}
                    onChange={(e) => onPatchNote(fsNote.id, { title: e.target.value })}
                  />
                )}

                {/* Formatting toolbar inside fullscreen */}
                <GiornataFormattingToolbar
                  editor={activeEditor}
                  baseFontSize={activeBaseFontSize}
                  baseFontFamily={activeBaseFontFamily}
                  baseLineHeight={activeBaseLineHeight}
                  onPickImage={openImagePicker}
                  style={{ marginTop: 6 }}
                />
              </div>

              <div className="giornata-fullscreen-body" data-note-id={fsNote.id}>
                <FeedNoteBody
                  key={`fs_${fsNote.id}`}
                  note={fsNote}
                  isLive
                  defaultNoteFontSize={defaultNoteFontSize}
                  defaultNoteFontFamily={defaultNoteFontFamily}
                  defaultNoteLineHeight={defaultNoteLineHeight}
                  autoFocus
                  onPatchNote={handlePatchFeedNote}
                  onEditorFocus={handleEditorFocus}
                  onEditorBlur={handleEditorBlur}
                />
              </div>
            </div>
          </div>
        );
      })()}
      <SelectionAiBubble
        editor={activeEditor}
        contextLabel={
          focusedNoteObj ? `Nota: ${focusedTitle}` : 'Giornata'
        }
      />
    </main>
  );
};
