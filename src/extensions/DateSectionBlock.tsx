import { NoteStylesMenu } from '../components/NoteStylesMenu';
import { multiSelectionPluginKey } from './MultiSelection';
import type { EditorView } from '@tiptap/pm/view';
import { calendarMonthDays } from '../utils/calendarMonthDays';
import { CalendarMonthNavigation } from '../components/CalendarMonthNavigation';
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react';
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import { DOMSerializer, Fragment, Slice, type ResolvedPos } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  format,
  isSameMonth,
  isValid,
  parseISO,
} from 'date-fns';
import { it } from 'date-fns/locale';
import {
  Bold,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FolderInput,
  GripVertical,
  Italic,
  History,
  Link2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  MoreVertical,
  Plus,
  Strikethrough,
  Trash2,
  Underline as UnderlineIcon,
  Unlink,
} from 'lucide-react';
import { SECTION_PALETTES } from '../theme';
import {
  exportSingleNoteMarkdown,
  exportSingleNoteTxt,
  exportSingleNoteWord,
  exportSingleNotePdf,
} from '../utils/exportNotes';
import { NoteTypographyContext, useDateBlockContext } from '../utils/dateBlockContext';
import { hasSyncedDateBlock } from '../utils/dateBlockSync';
import { EditableTimeChip } from '../components/EditableTimeChip';
import { AiAssistButton } from '../components/AiAssistButton';
import { TypographyMenuButton } from '../components/TypographyMenuButton';
import { TextColorButtons } from '../components/TextColorButtons';
import { TextAlignButton } from '../components/TextAlignButton';
import { BulletListButton } from '../components/BulletListButton';
import { SymbolPickerButton } from '../components/SymbolPickerButton';
import { InsertMenuButton } from '../components/InsertMenuButton';
import { getSelectionFontSize } from './FontSize';
import { insertImageFileIntoEditor } from './ResizableImage';
import { INCONSOLATA_FONT_FAMILY } from './ResizableTextBox';
import {
  hasMultiSelection,
  setFontFamilyAcrossSelections,
  setFontSizeAcrossSelections,
  setLineHeightAcrossSelections,
  toggleMarkAcrossSelections,
} from './MultiSelection';
import { htmlToPlainText } from '../services/aiService';
import type { Note, Section } from '../types';

const dateBlockDragPluginKey = new PluginKey<{ dropPos: number | null }>('dateBlockDragReorder');

export interface DeleteDateBlockEventDetail {
  dateIso: string;
  dateHeading: string;
  title: string;
  syncGroupId: string | null;
  startTime?: string | null;
  endTime?: string | null;
  blockIndex: number;
  contentHtml: string;
  parentNoteId: string | null;
  expectedHtml: string;
  dateBlockIndex: number;
  isCurrent: () => boolean;
}

export interface DateBlockActionEventDetail {
  action:
    | 'move-to-section'
    | 'move-into-note'
    | 'move-into-new-note'
    | 'copy-to-section'
    | 'copy-into-note'
    | 'copy-into-new-note';
  targetSectionId?: string;
  targetNoteId?: string;
  dateIso: string;
  title: string;
  contentHtml: string;
  syncGroupId: string | null;
  startTime?: string | null;
  endTime?: string | null;
  onAttachSyncGroup: (groupId: string) => void;
  onRemoveBlock: () => void;
}

export interface OpenDateBlockLinkSyncEventDetail {
  parentNoteId: string;
  blockIndex: number;
  dateIso: string;
  title: string;
  contentHtml: string;
  syncGroupId: string | null;
  startTime?: string | null;
  endTime?: string | null;
}

function todayIsoString(): string {
  return format(new Date(), 'yyyy-MM-dd');
}

function formatDateHeadingIt(iso: string): string {
  try {
    const parsed = parseISO(iso);
    if (!isValid(parsed)) return iso;
    return format(parsed, 'EEEE d MMMM yyyy', { locale: it });
  } catch {
    return iso;
  }
}

function formatDateHeadingShortIt(iso: string): string {
  try {
    const parsed = parseISO(iso);
    if (!isValid(parsed)) return iso;
    return format(parsed, 'EEE d MMM yyyy', { locale: it });
  } catch {
    return iso;
  }
}

function formatShortDayIt(iso: string): string {
  try {
    const parsed = parseISO(iso);
    if (!isValid(parsed)) return iso;
    return format(parsed, 'd MMM', { locale: it });
  } catch {
    return iso;
  }
}

const DateSectionNodeView: React.FC<NodeViewProps> = ({
  node,
  editor,
  getPos,
  updateAttributes,
  deleteNode,
}) => {
  const dateIso =
    typeof node.attrs.dateIso === 'string' && node.attrs.dateIso
      ? node.attrs.dateIso
      : todayIsoString();
  const rawTitle = typeof node.attrs.title === 'string' ? node.attrs.title : '';
  const syncGroupId =
    typeof node.attrs.syncGroupId === 'string' && node.attrs.syncGroupId
      ? node.attrs.syncGroupId
      : null;

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [menu, setMenu] = useState<'more' | 'move' | 'copy' | 'export' | 'sync' | 'date' | null>(null);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [moveSectionId, setMoveSectionId] = useState<string | null>(null);
  const [copySectionId, setCopySectionId] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const {
    sections,
    notes: allNotes,
    syncGroupIndex,
    activeSectionId,
    activeNoteId,
    canTransferBetweenEnvironments,
    onShowNoteHistory,
  } = useDateBlockContext({
    syncGroupId,
    needsLiveLists: Boolean(menu || mobileActionsOpen),
  });

  const fallbackSyncedTitle = useMemo(() => {
    if (rawTitle.trim() || !syncGroupId) return '';
    const candidates = syncGroupIndex ? syncGroupIndex.get(syncGroupId) || [] : allNotes;
    const sibling = candidates.find((n) => !n.deleted && n.syncGroupId === syncGroupId);
    return sibling?.title?.trim() || sibling?.linkedEvent?.title?.trim() || '';
  }, [rawTitle, syncGroupId, syncGroupIndex, allNotes]);
  const title = rawTitle || fallbackSyncedTitle;
  const startTime =
    typeof node.attrs.startTime === 'string' && node.attrs.startTime
      ? node.attrs.startTime
      : null;
  const endTime =
    typeof node.attrs.endTime === 'string' && node.attrs.endTime
      ? node.attrs.endTime
      : null;

  const todayIso = todayIsoString();
  const isToday = dateIso === todayIso;
  const dateHeading = formatDateHeadingIt(dateIso);
  const dateHeadingShort = formatDateHeadingShortIt(dateIso);
  const datePopoverRef = useRef<HTMLDivElement | null>(null);
  const actionsWrapRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const {
    fontSize: baseFontSize,
    fontFamily: baseFontFamily,
    lineHeight: baseLineHeight,
    noteId: parentNoteId,
  } = useContext(NoteTypographyContext);

  const [selectionFontSize, setSelectionFontSize] = useState<number>(baseFontSize);
  const [selectionFontFamily, setSelectionFontFamily] = useState<string>(baseFontFamily);
  const [selectionLineHeight, setSelectionLineHeight] = useState<string>(baseLineHeight);
  const [, setToolbarTick] = useState(0);

  useEffect(() => {
    if (!isFullscreen || !editor || editor.isDestroyed) return;
    let rafId = 0;
    const syncToolbar = () => {
      if (!mountedRef.current || editor.isDestroyed) return;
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
      setSelectionLineHeight(pAttrs?.lineHeight ? String(pAttrs.lineHeight) : baseLineHeight);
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
  }, [isFullscreen, editor, baseFontSize, baseFontFamily, baseLineHeight]);

  const toggleFsMark = (mark: 'bold' | 'italic' | 'underline' | 'strike') => {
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

  const applyFsFontSize = (size: number) => {
    setSelectionFontSize(size);
    if (!editor || editor.isDestroyed) return;
    if (hasMultiSelection(editor)) {
      setFontSizeAcrossSelections(editor, size === baseFontSize ? null : `${size}px`);
    } else if (size === baseFontSize) {
      editor.chain().focus().unsetFontSize().run();
    } else {
      editor.chain().focus().setFontSize(`${size}px`).run();
    }
    setToolbarTick((t) => t + 1);
  };

  const applyFsFontFamily = (family: string) => {
    setSelectionFontFamily(family);
    if (!editor || editor.isDestroyed) return;
    if (hasMultiSelection(editor)) {
      setFontFamilyAcrossSelections(editor, family === baseFontFamily ? null : family);
    } else if (family === baseFontFamily) {
      editor.chain().focus().unsetFontFamily().run();
    } else {
      editor.chain().focus().setFontFamily(family).run();
    }
    setToolbarTick((t) => t + 1);
  };

  const applyFsLineHeight = (lh: string) => {
    setSelectionLineHeight(lh);
    if (!editor || editor.isDestroyed) return;
    if (hasMultiSelection(editor)) {
      setLineHeightAcrossSelections(editor, lh === baseLineHeight ? null : lh);
    } else if (lh === baseLineHeight) {
      editor.chain().focus().unsetLineHeight().run();
    } else {
      editor.chain().focus().setLineHeight(lh).run();
    }
    setToolbarTick((t) => t + 1);
  };
  const [datePickerMonthDate, setDatePickerMonthDate] = useState<Date>(() => {
    const parsed = parseISO(dateIso);
    return isValid(parsed) ? parsed : new Date();
  });

  const datePickerMonthDays = useMemo(() => calendarMonthDays(datePickerMonthDate), [datePickerMonthDate]);

  const currentSection = sections.find((s) => s.id === activeSectionId);
  const isGiornataSection = Boolean(
    activeSectionId === 'giornata' || currentSection?.isDefault
  );

  const sectionMap = useMemo(() => {
    const m = new Map<string, Section>();
    for (const s of sections) m.set(s.id, s);
    return m;
  }, [sections]);

  const otherSyncedCopies = useMemo(() => {
    if (!syncGroupId) return [];
    const candidates = syncGroupIndex ? syncGroupIndex.get(syncGroupId) || [] : allNotes;
    const result: Array<{ note: Note; isEmbeddedBlock: boolean }> = [];
    for (const n of candidates) {
      if (n.deleted || n.id === activeNoteId) continue;
      if (!syncGroupIndex && n.syncGroupId !== syncGroupId && !hasSyncedDateBlock(n.contentHtml, syncGroupId)) {
        continue;
      }
      result.push({
        note: n,
        isEmbeddedBlock: n.syncGroupId !== syncGroupId,
      });
    }
    return result;
  }, [syncGroupIndex, allNotes, activeNoteId, syncGroupId]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.modal-overlay')) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setIsFullscreen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  useEffect(() => {
    if (!menu) {
      setMoveSectionId(null);
      setCopySectionId(null);
    }
    if (!menu && !mobileActionsOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as globalThis.Node;
      const inActions = Boolean(actionsWrapRef.current?.contains(target));
      const inDatePop = Boolean(datePopoverRef.current?.contains(target));
      if (!inActions && !inDatePop) {
        setMenu(null);
        setMobileActionsOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setMenu(null);
        setMobileActionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKey, true);
    };
  }, [menu, mobileActionsOpen]);

  const serializeInnerHtml = (): string => {
    try {
      let targetNode = node;
      if (!editor.isDestroyed && typeof getPos === 'function') {
        const pos = getPos();
        if (typeof pos === 'number' && pos >= 0 && pos < editor.state.doc.content.size) {
          const liveNode = editor.state.doc.nodeAt(pos);
          if (liveNode && liveNode.type.name === 'dateSectionBlock') {
            targetNode = liveNode;
          }
        }
      }
      const serializer = DOMSerializer.fromSchema(editor.schema);
      const frag = serializer.serializeFragment(targetNode.content);
      const wrap = document.createElement('div');
      wrap.appendChild(frag);
      return wrap.innerHTML;
    } catch {
      return '';
    }
  };

  const toggleDatePicker = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (menu === 'date') {
      setMenu(null);
    } else {
      const parsed = parseISO(dateIso);
      setDatePickerMonthDate(isValid(parsed) ? parsed : new Date());
      setMenu('date');
    }
  };

  const handleRequestDelete = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsFullscreen(false);

    let blockIndex = -1;
    let dateBlockIndex = -1;
    try {
      if (typeof getPos === 'function') {
        const pos = getPos();
        if (typeof pos === 'number') {
          blockIndex = editor.state.doc.resolve(pos).index(0);
          let index = 0;
          editor.state.doc.descendants((child, offset) => {
            if (child.type.name === 'dateSectionBlock') {
              if (offset === pos) dateBlockIndex = index;
              index++;
            }
          });
        }
      }
    } catch {
      blockIndex = -1;
    }

    const expectedHtml = editor.getHTML();
    const detail: DeleteDateBlockEventDetail = {
      dateIso,
      dateHeading,
      title,
      syncGroupId,
      startTime,
      endTime,
      blockIndex,
      contentHtml: serializeInnerHtml(),
      parentNoteId: parentNoteId || null,
      expectedHtml,
      dateBlockIndex,
      isCurrent: () => !editor.isDestroyed && editor.getHTML() === expectedHtml,
    };
    window.dispatchEvent(
      new CustomEvent<DeleteDateBlockEventDetail>('giorno:delete-date-block', { detail })
    );
  };

  const dispatchAction = (
    action: DateBlockActionEventDetail['action'],
    targets: { targetSectionId?: string; targetNoteId?: string }
  ) => {
    setMenu(null);
    setMoveSectionId(null);
    setCopySectionId(null);
    if (
      action === 'move-to-section' ||
      action === 'move-into-note' ||
      action === 'move-into-new-note'
    ) {
      setIsFullscreen(false);
    }
    const detail: DateBlockActionEventDetail = {
      action,
      ...targets,
      dateIso,
      title,
      contentHtml: serializeInnerHtml(),
      syncGroupId,
      startTime,
      endTime,
      onAttachSyncGroup: (groupId: string) => updateAttributes({ syncGroupId: groupId }),
      onRemoveBlock: () => deleteNode(),
    };
    window.dispatchEvent(
      new CustomEvent<DateBlockActionEventDetail>('giorno:date-block-action', { detail })
    );
  };

  const handleOpenLinkSync = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(null);
    setIsFullscreen(false);

    let blockIndex = 0;
    try {
      const myPos = typeof getPos === 'function' ? getPos() : undefined;
      if (typeof myPos === 'number') {
        let count = 0;
        editor.state.doc.descendants((n, pos) => {
          if (n.type.name === 'dateSectionBlock' && pos < myPos) {
            count += 1;
          }
          return true;
        });
        blockIndex = count;
      }
    } catch {
      blockIndex = 0;
    }

    const detail: OpenDateBlockLinkSyncEventDetail = {
      parentNoteId: activeNoteId || '',
      blockIndex,
      dateIso,
      title,
      contentHtml: serializeInnerHtml(),
      syncGroupId,
      startTime,
      endTime,
    };
    window.dispatchEvent(
      new CustomEvent<OpenDateBlockLinkSyncEventDetail>('giorno:open-link-sync', { detail })
    );
  };

  const handleExport = (fmt: 'txt' | 'md' | 'word' | 'pdf', e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(null);
    const currentSec = sections.find((s) => s.id === activeSectionId) || sections[0];
    const now = new Date().toISOString();
    const pseudoNote: Note = {
      id: 'date-block-export',
      sectionId: currentSec?.id || activeSectionId,
      dateIso,
      title: title.trim() || `Blocco data · ${dateHeading}`,
      contentHtml: serializeInnerHtml(),
      linkedEvent: startTime
        ? {
            id: 'date-block-event',
            provider: 'google',
            title: title.trim() || 'Appuntamento',
            dateIso,
            startTime,
            endTime: endTime || '',
            attendees: [],
          }
        : null,
      createdAt: now,
      updatedAt: now,
    };
    if (fmt === 'word') exportSingleNoteWord(pseudoNote, currentSec);
    else if (fmt === 'pdf') {
      const block = actionsWrapRef.current?.closest('.note-date-block');
      const element = block?.querySelector<HTMLElement>('.note-date-block-content');
      exportSingleNotePdf(pseudoNote, currentSec, { element });
    }
    else if (fmt === 'md') exportSingleNoteMarkdown(pseudoNote, currentSec);
    else exportSingleNoteTxt(pseudoNote, currentSec);
  };

  const handleUnlinkBlock = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const prevGroup = syncGroupId;
    updateAttributes({ syncGroupId: null });
    if (prevGroup) {
      window.dispatchEvent(
        new CustomEvent('giorno:date-block-unlinked', { detail: { syncGroupId: prevGroup } })
      );
    }
  };

  const handleJumpToSyncedCopy = (targetNoteId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu(null);
    setIsFullscreen(false);
    window.dispatchEvent(
      new CustomEvent('giorno:jump-sync-note', { detail: { noteId: targetNoteId, syncGroupId } })
    );
  };

  const selectedMoveSection = moveSectionId
    ? sections.find((s) => s.id === moveSectionId) || null
    : null;
  const notesInSelectedMoveSection = selectedMoveSection
    ? allNotes.filter(
        (n) => !n.deleted && n.sectionId === selectedMoveSection.id && n.id !== activeNoteId
      )
    : [];
  const selectedCopySection = copySectionId
    ? sections.find((s) => s.id === copySectionId) || null
    : null;
  const notesInSelectedCopySection = selectedCopySection
    ? allNotes.filter(
        (n) => !n.deleted && n.sectionId === selectedCopySection.id && n.id !== activeNoteId
      )
    : [];

  return (
    <NodeViewWrapper
      className={`note-date-block ${isToday ? 'is-today' : ''} ${
        isFullscreen ? 'is-fullscreen' : ''
      } ${isDragging ? 'is-dragging' : ''}`}
      data-type="date-section"
      data-date={dateIso}
      data-title={title || undefined}
      data-sync-group={syncGroupId || undefined}
      data-start-time={startTime || undefined}
      data-end-time={endTime || undefined}
    >
      {isFullscreen && (
        <div
          className="note-date-fs-backdrop"
          contentEditable={false}
          onClick={() => setIsFullscreen(false)}
        />
      )}

      <div className="note-date-block-inner">
        <div className="note-date-block-header" contentEditable={false}>
          <div className="note-date-block-left">
            {!isGiornataSection && !isFullscreen && (
              <span
                className="note-date-drag-handle"
                role="button"
                tabIndex={-1}
                title="Tieni premuto e trascina per spostare il box sopra o sotto il testo"
                aria-label="Trascina blocco data"
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (typeof getPos !== 'function' || editor.isDestroyed) return;
                  const initialFromPos = getPos();
                  if (typeof initialFromPos !== 'number') return;

                  dragCleanupRef.current?.();
                  dragCleanupRef.current = null;

                  setMenu(null);
                  setIsDragging(true);
                  const prevCursor = document.body.style.cursor;
                  const prevUserSelect = document.body.style.userSelect;
                  document.body.style.cursor = 'grabbing';
                  document.body.style.userSelect = 'none';

                  let currentDropPos: number | null = null;
                  let cleanedUp = false;

                  const computeDropPos = (clientY: number): number => {
                    const doc = editor.state.doc;
                    let offset = 0;
                    for (let i = 0; i < doc.childCount; i++) {
                      const child = doc.child(i);
                      const dom = editor.view.nodeDOM(offset);
                      if (dom instanceof HTMLElement) {
                        const rect = dom.getBoundingClientRect();
                        if (clientY < rect.top + rect.height / 2) {
                          return offset;
                        }
                      }
                      offset += child.nodeSize;
                    }
                    return doc.content.size;
                  };

                  const onPointerMove = (moveEv: PointerEvent) => {
                    if (editor.isDestroyed) return;
                    const nextDropPos = computeDropPos(moveEv.clientY);
                    if (nextDropPos !== currentDropPos) {
                      currentDropPos = nextDropPos;
                      editor.view.dispatch(
                        editor.state.tr.setMeta(dateBlockDragPluginKey, { dropPos: nextDropPos })
                      );
                    }
                  };

                  const cleanup = (clearDropMeta = false) => {
                    if (cleanedUp) return;
                    cleanedUp = true;
                    window.removeEventListener('pointermove', onPointerMove);
                    window.removeEventListener('pointerup', onPointerUp);
                    window.removeEventListener('pointercancel', onPointerCancel);
                    document.body.style.cursor = prevCursor;
                    document.body.style.userSelect = prevUserSelect;
                    if (dragCleanupRef.current === unmountCleanup) {
                      dragCleanupRef.current = null;
                    }
                    if (mountedRef.current) {
                      setIsDragging(false);
                    }
                    if (clearDropMeta && !editor.isDestroyed) {
                      editor.view.dispatch(
                        editor.state.tr.setMeta(dateBlockDragPluginKey, { dropPos: null })
                      );
                    }
                  };

                  const unmountCleanup = () => cleanup(true);
                  dragCleanupRef.current = unmountCleanup;

                  const onPointerCancel = () => {
                    cleanup(true);
                  };

                  const onPointerUp = (upEv: PointerEvent) => {
                    cleanup(false);
                    if (editor.isDestroyed) return;
                    const liveFromPos = typeof getPos === 'function' ? getPos() : undefined;
                    const doc = editor.state.doc;
                    const draggedNode =
                      typeof liveFromPos === 'number' &&
                      liveFromPos >= 0 &&
                      liveFromPos < doc.content.size
                        ? doc.nodeAt(liveFromPos)
                        : null;
                    const rawDropPos = computeDropPos(upEv.clientY);
                    const finalDropPos = Math.max(
                      0,
                      Math.min(rawDropPos ?? currentDropPos ?? 0, doc.content.size)
                    );

                    if (
                      typeof liveFromPos !== 'number' ||
                      !draggedNode ||
                      draggedNode.type.name !== 'dateSectionBlock' ||
                      finalDropPos === liveFromPos ||
                      finalDropPos === liveFromPos + draggedNode.nodeSize
                    ) {
                      editor.view.dispatch(
                        editor.state.tr.setMeta(dateBlockDragPluginKey, { dropPos: null })
                      );
                      return;
                    }

                    // Find nearest scrollable ancestor so the viewport stays where the block was dropped
                    let scrollContainer: HTMLElement | null = editor.view.dom.parentElement;
                    while (scrollContainer && scrollContainer !== document.body) {
                      const style = window.getComputedStyle(scrollContainer);
                      const overflowY = style.overflowY;
                      if (
                        (overflowY === 'auto' || overflowY === 'scroll') &&
                        scrollContainer.scrollHeight > scrollContainer.clientHeight
                      ) {
                        break;
                      }
                      scrollContainer = scrollContainer.parentElement;
                    }
                    const prevScrollTop = scrollContainer ? scrollContainer.scrollTop : window.scrollY;

                    let tr = editor.state.tr.setMeta(dateBlockDragPluginKey, { dropPos: null });
                    tr = tr.delete(liveFromPos, liveFromPos + draggedNode.nodeSize);
                    const mappedTarget = tr.mapping.map(finalDropPos);
                    tr = tr.insert(mappedTarget, draggedNode);
                    const selPos = Math.min(mappedTarget + 1, tr.doc.content.size);
                    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(selPos)));
                    editor.view.dispatch(tr);

                    // Restore viewport position immediately and keep dropped block visible without jumping back
                    if (scrollContainer && scrollContainer !== document.body) {
                      scrollContainer.scrollTop = prevScrollTop;
                    } else {
                      window.scrollTo({ top: prevScrollTop });
                    }
                    window.requestAnimationFrame(() => {
                      if (!mountedRef.current || editor.isDestroyed) return;
                      if (scrollContainer && scrollContainer !== document.body) {
                        scrollContainer.scrollTop = prevScrollTop;
                      }
                      if (mappedTarget <= editor.state.doc.content.size) {
                        const droppedDom = editor.view.nodeDOM(mappedTarget);
                        if (droppedDom instanceof HTMLElement) {
                          droppedDom.scrollIntoView({ block: 'nearest' });
                        }
                      }
                    });
                  };

                  window.addEventListener('pointermove', onPointerMove);
                  window.addEventListener('pointerup', onPointerUp);
                  window.addEventListener('pointercancel', onPointerCancel);
                }}
              >
                <GripVertical size={13} />
              </span>
            )}

            <div className="m3-dropdown-anchor" ref={datePopoverRef}>
              <button
                type="button"
                className={`note-date-block-trigger ${menu === 'date' ? 'open' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={toggleDatePicker}
                title="Clicca per cambiare la data di questo blocco"
                aria-haspopup="dialog"
                aria-expanded={menu === 'date'}
              >
                {isToday && <span className="note-date-today-chip">Oggi</span>}
                <CalendarDays size={13} className="note-date-block-icon" />
                <span className="note-date-block-heading">
                  <span className="date-full">{dateHeading}</span>
                  <span className="date-short">{dateHeadingShort}</span>
                </span>
              </button>

              {menu === 'date' && (
                <div
                  className="m3-dropdown-menu date-block-cal-popover"
                  role="dialog"
                  aria-label="Modifica data del blocco"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="mini-cal-header">
                    <CalendarMonthNavigation date={datePickerMonthDate} onChange={setDatePickerMonthDate} />
                    <button
                      type="button"
                      className="oggi-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        updateAttributes({ dateIso: todayIso });
                        setMenu(null);
                      }}
                    >
                      Oggi
                    </button>
                  </div>

                  <div className="cal-weekdays">
                    {['L', 'M', 'M', 'G', 'V', 'S', 'D'].map((d, idx) => (
                      <span key={idx}>{d}</span>
                    ))}
                  </div>

                  <div className="cal-grid">
                    {datePickerMonthDays.map((day) => {
                      const iso = format(day, 'yyyy-MM-dd');
                      const isSelected = iso === dateIso;
                      const isTodayDay = iso === todayIso;
                      const inMonth = isSameMonth(day, datePickerMonthDate);
                      return (
                        <button
                          key={iso}
                          type="button"
                          className={`cal-day ${!inMonth ? 'other-month' : ''} ${
                            isTodayDay ? 'is-today' : ''
                          } ${isSelected ? 'selected' : ''}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            updateAttributes({ dateIso: iso });
                            setMenu(null);
                          }}
                        >
                          <span>{format(day, 'd')}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {startTime && (
              <EditableTimeChip
                startTime={startTime}
                endTime={endTime || ''}
                onChangeTime={(nextStart, nextEnd) =>
                  updateAttributes({
                    startTime: nextStart || null,
                    endTime: nextEnd || null,
                  })
                }
              />
            )}

            <input
              type="text"
              className="note-date-title-input"
              value={title}
              placeholder="Titolo..."
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  editor.commands.focus();
                }
              }}
              onChange={(e) => updateAttributes({ title: e.target.value })}
            />
          </div>

          <div className="note-date-block-actions" ref={actionsWrapRef}>
            <button
              type="button"
              className={`icon-btn-sm mobile-card-more-btn ${mobileActionsOpen ? 'active-tonal' : ''}`}
              title="Azioni box data (Sposta, Copia, Collega, Esporta, Elimina)"
              aria-label="Azioni box data"
              aria-expanded={mobileActionsOpen}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                setMobileActionsOpen((v) => {
                  if (v) setMenu(null);
                  return !v;
                });
              }}
            >
              <MoreHorizontal size={16} />
            </button>
            <div className={`card-actions-group ${mobileActionsOpen ? 'mobile-open' : ''}`}>
            {syncGroupId && otherSyncedCopies.length > 0 && (
              <div className="m3-dropdown-anchor">
                <button
                  type="button"
                  className={`note-date-sync-pill ${menu === 'sync' ? 'open' : ''}`}
                  title="Vedi dove si trovano le altre copie sincronizzate o scollega questo box"
                  aria-haspopup="menu"
                  aria-expanded={menu === 'sync'}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenu((m) => (m === 'sync' ? null : 'sync'));
                  }}
                >
                  <Link2 size={10} />
                  <span>Sync ({otherSyncedCopies.length})</span>
                  <ChevronDown
                    size={10}
                    className={`m3-dropdown-chevron ${menu === 'sync' ? 'open' : ''}`}
                  />
                </button>

                {menu === 'sync' && (
                  <div
                    className="m3-dropdown-menu sync-copies-menu right-aligned"
                    role="menu"
                    aria-label="Copie sincronizzate"
                  >
                    <div className="m3-dropdown-header">
                      Altre copie sincronizzate ({otherSyncedCopies.length})
                    </div>
                    <div className="m3-dropdown-scroll">
                      {otherSyncedCopies.map(({ note: copy, isEmbeddedBlock }) => {
                        const sec = sectionMap.get(copy.sectionId);
                        const isPinned = Boolean(
                          sec && (sec.isDefault || sec.id === 'giornata')
                        );
                        const pal = sec
                          ? SECTION_PALETTES[sec.color] || SECTION_PALETTES.slate
                          : SECTION_PALETTES.slate;
                        return (
                          <button
                            key={copy.id}
                            type="button"
                            role="menuitem"
                            className="m3-dropdown-item"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => handleJumpToSyncedCopy(copy.id, e)}
                          >
                            <span className="m3-dropdown-item-main" style={{ minWidth: 0 }}>
                              {isPinned ? (
                                <CalendarDays size={12} style={{ flexShrink: 0 }} />
                              ) : (
                                <span
                                  className="section-dot"
                                  style={{ background: pal.dot, width: 8, height: 8 }}
                                />
                              )}
                              <span
                                style={{
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                {isEmbeddedBlock
                                  ? `${sec?.name || 'Sezione'} › ${copy.title.trim() || 'Nota senza titolo'}`
                                  : sec?.name || 'Sezione'}
                              </span>
                            </span>
                            <span
                              className="m3-dropdown-badge"
                              style={{ textTransform: 'capitalize' }}
                            >
                              {isEmbeddedBlock
                                ? 'Box data'
                                : formatShortDayIt(copy.dateIso)}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="sync-copies-divider" />

                    <button
                      type="button"
                      role="menuitem"
                      className="m3-dropdown-item sync-unlink-btn"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        setMenu(null);
                        handleUnlinkBlock(e);
                      }}
                    >
                      <span className="m3-dropdown-item-main">
                        <Unlink size={12} />
                        <span>Scollega questo box</span>
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 1. Vertical 3-dots menu: Sposta, Copia, Collega, Esporta */}
            <div className="m3-dropdown-anchor">
              <button
                type="button"
                className={`icon-btn-sm ${
                  menu === 'more' || menu === 'move' || menu === 'copy' || menu === 'export'
                    ? 'active-tonal'
                    : ''
                }`}
                title="Altre azioni (Sposta, Copia, Collega, Esporta)"
                aria-label="Altre azioni"
                aria-haspopup="menu"
                aria-expanded={
                  menu === 'more' || menu === 'move' || menu === 'copy' || menu === 'export'
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  setMoveSectionId(null);
                  setCopySectionId(null);
                  setMenu((m) =>
                    m === 'more' || m === 'move' || m === 'copy' || m === 'export' ? null : 'more'
                  );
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
                    onMouseDown={(e) => e.preventDefault()}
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
                    onMouseDown={(e) => e.preventDefault()}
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

                  {!(syncGroupId && otherSyncedCopies.length > 0) && (
                    <button
                      type="button"
                      role="menuitem"
                      className="m3-dropdown-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        setMenu(null);
                        setMobileActionsOpen(false);
                        handleOpenLinkSync(e);
                      }}
                    >
                      <span className="m3-dropdown-item-main">
                        <Link2 size={13} style={{ flexShrink: 0 }} />
                        <span>Collega</span>
                      </span>
                    </button>
                  )}

                  {parentNoteId && onShowNoteHistory && (
                    <button
                      type="button"
                      role="menuitem"
                      className="m3-dropdown-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(event) => {
                        event.stopPropagation();
                        setMenu(null);
                        setMobileActionsOpen(false);
                        onShowNoteHistory(parentNoteId);
                      }}
                    >
                      <span className="m3-dropdown-item-main">
                        <History size={13} aria-hidden="true" />
                        <span>Cronologia della nota</span>
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    onMouseDown={(e) => e.preventDefault()}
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
                        onClick={() =>
                          dispatchAction('move-to-section', {
                            targetSectionId: selectedMoveSection.id,
                          })
                        }
                      >
                        <span className="m3-dropdown-item-main">
                          <Plus size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          <span style={{ fontWeight: 600 }}>
                            Sposta come nota in «{selectedMoveSection.name}»
                          </span>
                        </span>
                      </button>
                      <div className="sync-copies-divider" />
                      <div className="m3-dropdown-header">Sposta come box data in:</div>
                      <button
                        type="button"
                        role="menuitem"
                        className="m3-dropdown-item"
                        onClick={() =>
                          dispatchAction('move-into-new-note', {
                            targetSectionId: selectedMoveSection.id,
                          })
                        }
                      >
                        <span className="m3-dropdown-item-main">
                          <Plus size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          <span style={{ fontWeight: 600 }}>Nuova nota vuota (box data)</span>
                        </span>
                      </button>
                      {notesInSelectedMoveSection.length > 0 && (
                        <div className="m3-dropdown-scroll">
                          {notesInSelectedMoveSection.map((target) => (
                            <button
                              key={target.id}
                              type="button"
                              role="menuitem"
                              className="m3-dropdown-item"
                              onClick={() =>
                                dispatchAction('move-into-note', { targetNoteId: target.id })
                              }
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
                  ) : (
                    <>
                      <button
                        type="button"
                        className="m3-dropdown-item copy-back-item"
                        onClick={() => setMenu('more')}
                      >
                        <span className="m3-dropdown-item-main">
                          <ChevronLeft size={12} />
                          <span>Sposta blocco in...</span>
                        </span>
                      </button>
                      <div className="sync-copies-divider" />
                      {parentNoteId && canTransferBetweenEnvironments && (
                        <button type="button" role="menuitem" className="m3-dropdown-item"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => {
                            const pos = typeof getPos === 'function' ? getPos() : undefined;
                            if (typeof pos !== 'number') return;
                            let blockIndex = 0;
                            editor.state.doc.nodesBetween(0, pos, (child, offset) => {
                              if (child.type.name === 'dateSectionBlock' && offset < pos) blockIndex++;
                            });
                            setMenu(null);
                            setMobileActionsOpen(false);
                            setIsFullscreen(false);
                            window.dispatchEvent(new CustomEvent('giorno:transfer-date-block', {
                              detail: { kind: 'block', id: parentNoteId, blockIndex },
                            }));
                          }}>
                          <span className="m3-dropdown-item-main">
                            <FolderInput size={13} style={{ flexShrink: 0 }} />
                            <span>Trasferisci in un altro ambiente</span>
                          </span>
                        </button>
                      )}
                      <div className="m3-dropdown-scroll">
                        {sections.filter((sec) => !sec.isDefault && sec.id !== 'giornata').map((sec) => {
                          const secPal = SECTION_PALETTES[sec.color] || SECTION_PALETTES.sage;
                          return (
                            <button
                              key={sec.id}
                              type="button"
                              role="menuitem"
                              className="m3-dropdown-item"
                              onClick={() => setMoveSectionId(sec.id)}
                            >
                              <span className="m3-dropdown-item-main">
                                <span className="section-dot" style={{ background: secPal.dot, width: 8, height: 8 }} />
                                <span>{sec.name}</span>
                              </span>
                              <ChevronRight size={12} style={{ opacity: 0.55 }} />
                            </button>
                          );
                        })}
                      </div>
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
                        onClick={() =>
                          dispatchAction('copy-to-section', {
                            targetSectionId: selectedCopySection.id,
                          })
                        }
                      >
                        <span className="m3-dropdown-item-main">
                          <Plus size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          <span style={{ fontWeight: 600 }}>
                            Nuova nota in «{selectedCopySection.name}»
                          </span>
                        </span>
                      </button>
                      <div className="sync-copies-divider" />
                      <div className="m3-dropdown-header">Inserisci come box data in:</div>
                      <button
                        type="button"
                        role="menuitem"
                        className="m3-dropdown-item"
                        onClick={() =>
                          dispatchAction('copy-into-new-note', {
                            targetSectionId: selectedCopySection.id,
                          })
                        }
                      >
                        <span className="m3-dropdown-item-main">
                          <Plus size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                          <span style={{ fontWeight: 600 }}>Nuova nota vuota (box data)</span>
                        </span>
                      </button>
                      {notesInSelectedCopySection.length > 0 && (
                        <div className="m3-dropdown-scroll">
                          {notesInSelectedCopySection.map((target) => (
                            <button
                              key={target.id}
                              type="button"
                              role="menuitem"
                              className="m3-dropdown-item"
                              onClick={() =>
                                dispatchAction('copy-into-note', { targetNoteId: target.id })
                              }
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
                  ) : (
                    <>
                      <button
                        type="button"
                        className="m3-dropdown-item copy-back-item"
                        onClick={() => setMenu('more')}
                      >
                        <span className="m3-dropdown-item-main">
                          <ChevronLeft size={12} />
                          <span>Copia blocco in...</span>
                        </span>
                      </button>
                      <div className="sync-copies-divider" />
                      <div className="m3-dropdown-scroll">
                        {sections.filter((sec) => !sec.isDefault && sec.id !== 'giornata').map((sec) => {
                          const secPal = SECTION_PALETTES[sec.color] || SECTION_PALETTES.sage;
                          return (
                            <button
                              key={sec.id}
                              type="button"
                              role="menuitem"
                              className="m3-dropdown-item"
                              onClick={() => setCopySectionId(sec.id)}
                            >
                              <span className="m3-dropdown-item-main">
                                <span className="section-dot" style={{ background: secPal.dot, width: 8, height: 8 }} />
                                <span>{sec.name}</span>
                              </span>
                              <ChevronRight size={12} style={{ opacity: 0.55 }} />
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
                      <span>Esporta blocco come...</span>
                    </span>
                  </button>
                  <div className="sync-copies-divider" />
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-dropdown-item"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => handleExport('pdf', e)}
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
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => handleExport('word', e)}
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
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => handleExport('md', e)}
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
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => handleExport('txt', e)}
                  >
                    <span className="m3-dropdown-item-main">
                      <span>Testo semplice</span>
                      <span className="m3-dropdown-badge">.txt</span>
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* 2. AI Assist for this Date Block */}
            <AiAssistButton
              variant="icon"
              contextLabel={`Box data: ${title.trim() ? `${title.trim()} (${dateHeadingShort})` : dateHeadingShort}`}
              onBeforeOpen={() => {
                setMenu(null);
                setMobileActionsOpen(false);
              }}
              getSourceText={() => htmlToPlainText(serializeInnerHtml())}
              onApplyHtml={(html, mode) => {
                if (editor.isDestroyed) return;
                const pos = typeof getPos === 'function' ? getPos() : undefined;
                if (typeof pos !== 'number' || pos < 0 || pos >= editor.state.doc.content.size) {
                  return;
                }
                const liveNode = editor.state.doc.nodeAt(pos);
                if (!liveNode || liveNode.type.name !== 'dateSectionBlock') return;
                const from = pos + 1;
                const to = pos + liveNode.nodeSize - 1;
                if (mode === 'replace') {
                  editor.chain().focus().insertContentAt({ from, to }, html).run();
                } else {
                  editor.chain().focus().insertContentAt(to, html).run();
                }
              }}
            />

            {/* 3. Move to Trash */}
            <button
              type="button"
              className="note-date-block-delete"
              title="Sposta blocco data nel Cestino"
              aria-label="Sposta blocco data nel Cestino"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleRequestDelete}
            >
              <Trash2 size={12} />
            </button>

            {/* 4. Fullscreen toggle */}
            <button
              type="button"
              className={`icon-btn-sm ${isFullscreen ? 'active-tonal' : ''}`}
              title={isFullscreen ? 'Esci da tutto schermo (Esc)' : 'Apri box a tutto schermo'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                setMenu(null);
                setMobileActionsOpen(false);
                setIsFullscreen((v) => !v);
              }}
            >
              {isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            </button>
            </div>
          </div>
        </div>

        {/* Complete formatting toolbar when editing this Date Block in fullscreen */}
        {isFullscreen && (
          <div className="m3-toolbar note-date-fs-toolbar" contentEditable={false}>
            <TypographyMenuButton
              selectionFontFamily={selectionFontFamily}
              selectionFontSize={selectionFontSize}
              selectionLineHeight={selectionLineHeight}
              baseFontFamily={baseFontFamily}
              baseFontSize={baseFontSize}
              baseLineHeight={baseLineHeight}
              onChangeFontFamily={applyFsFontFamily}
              onChangeFontSize={applyFsFontSize}
              onChangeLineHeight={applyFsLineHeight}
            />
            <NoteStylesMenu editor={editor} />
            <span className="tb-divider" />
            <button
              type="button"
              className={`tb-btn ${!editor.isDestroyed && editor.isActive('bold') ? 'active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => toggleFsMark('bold')}
              title="Grassetto (Ctrl+B)"
            >
              <Bold size={14} />
            </button>
            <button
              type="button"
              className={`tb-btn ${!editor.isDestroyed && editor.isActive('italic') ? 'active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => toggleFsMark('italic')}
              title="Corsivo (Ctrl+I)"
            >
              <Italic size={14} />
            </button>
            <button
              type="button"
              className={`tb-btn ${!editor.isDestroyed && editor.isActive('underline') ? 'active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => toggleFsMark('underline')}
              title="Sottolineato (Ctrl+U)"
            >
              <UnderlineIcon size={14} />
            </button>
            <button
              type="button"
              className={`tb-btn ${!editor.isDestroyed && editor.isActive('strike') ? 'active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => toggleFsMark('strike')}
              title="Barrato (Ctrl+Shift+S)"
            >
              <Strikethrough size={14} />
            </button>
            <TextColorButtons
              editor={editor}
              iconSize={14}
              onApplied={() => setToolbarTick((t) => t + 1)}
            />
            <TextAlignButton
              editor={editor}
              iconSize={14}
              onApplied={() => setToolbarTick((t) => t + 1)}
            />
            <span className="tb-divider" />
            <button
              type="button"
              className={`tb-btn ${!editor.isDestroyed && editor.isActive('taskList') ? 'active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleTaskList().run()}
              title="Checkbox / Checklist"
            >
              <CheckSquare size={14} />
            </button>
            <BulletListButton
              editor={editor}
              iconSize={14}
              onApplied={() => setToolbarTick((t) => t + 1)}
            />
            <SymbolPickerButton editor={editor} />
            <span className="tb-divider" />
            <InsertMenuButton
              editor={editor}
              onPickImage={() => imageInputRef.current?.click()}
              onApplied={() => setToolbarTick((t) => t + 1)}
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
                if (!editor || editor.isDestroyed || files.length === 0) return;
                for (const f of files) {
                  await insertImageFileIntoEditor(editor, f);
                }
              }}
            />
          </div>
        )}

        <NodeViewContent className="note-date-block-content" />
      </div>
    </NodeViewWrapper>
  );
};

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    dateSectionBlock: {
      insertDateSection: (
        dateIso?: string,
        title?: string,
        syncGroupId?: string | null
      ) => ReturnType;
    };
  }
}

function dateBlockDepth(position: ResolvedPos): number {
  for (let depth = position.depth; depth > 0; depth--) {
    if (position.node(depth).type.name === 'dateSectionBlock') return depth;
  }
  return 0;
}

function copyDateBlockText(view: EditorView, event: ClipboardEvent, cut: boolean): boolean {
  const { doc, selection } = view.state;
  if (!(selection instanceof TextSelection) || selection.empty || !event.clipboardData ||
      multiSelectionPluginKey.getState(view.state)?.ranges.length) return false;
  const { $from, $to, from, to } = selection;
  const depth = dateBlockDepth($from);
  if (!depth || dateBlockDepth($to) !== depth || $from.start(depth) !== $to.start(depth)) return false;

  // Slice from the common ancestor so ProseMirror does not put the box in clipboard context.
  const { dom, text } = view.serializeForClipboard(doc.slice(from, to));
  event.preventDefault();
  event.clipboardData.clearData();
  event.clipboardData.setData('text/plain', text);
  event.clipboardData.setData('text/html', dom.innerHTML);
  if (cut) view.dispatch(view.state.tr.delete(from, to).setMeta('uiEvent', 'cut').scrollIntoView());
  return true;
}

export function unwrapPastedDateBlocks(slice: Slice): Slice {
  const unwrap = (fragment: Fragment): Fragment => {
    let result = Fragment.empty;
    fragment.forEach((node) => {
      const content = node.content.size > 0 ? unwrap(node.content) : node.content;
      result = result.append(node.type.name === 'dateSectionBlock'
        ? content
        : Fragment.from(node.copy(content)));
    });
    return result;
  };

  let hasDateBlock = false;
  slice.content.descendants((node) => {
    if (node.type.name === 'dateSectionBlock') hasDateBlock = true;
  });
  if (!hasDateBlock) return slice;
  const content = unwrap(slice.content);
  const { openStart, openEnd } = Slice.maxOpen(content, false);
  return new Slice(content, Math.min(slice.openStart, openStart), Math.min(slice.openEnd, openEnd));
}

export const DateSectionBlock = Node.create({
  name: 'dateSectionBlock',

  group: 'block',
  content: 'block+',
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      dateIso: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-date') || todayIsoString(),
        renderHTML: (attributes) => ({
          'data-date': attributes.dateIso || todayIsoString(),
        }),
      },
      title: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-title') || '',
        renderHTML: (attributes) => (attributes.title ? { 'data-title': attributes.title } : {}),
      },
      syncGroupId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-sync-group') || null,
        renderHTML: (attributes) =>
          attributes.syncGroupId ? { 'data-sync-group': attributes.syncGroupId } : {},
      },
      syncUpdatedAt: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-sync-updated-at') || null,
        renderHTML: (attributes) =>
          attributes.syncUpdatedAt ? { 'data-sync-updated-at': attributes.syncUpdatedAt } : {},
      },
      originalOrder: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute('data-original-order');
          const index = value === null ? NaN : Number(value);
          return Number.isSafeInteger(index) && index >= 0 ? index : null;
        },
        renderHTML: (attributes) =>
          Number.isSafeInteger(attributes.originalOrder) && attributes.originalOrder >= 0
            ? { 'data-original-order': attributes.originalOrder }
            : {},
      },
      startTime: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-start-time') || null,
        renderHTML: (attributes) =>
          attributes.startTime ? { 'data-start-time': attributes.startTime } : {},
      },
      endTime: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-end-time') || null,
        renderHTML: (attributes) =>
          attributes.endTime ? { 'data-end-time': attributes.endTime } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="date-section"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'date-section',
        class: 'giorno-date-section',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      insertDateSection:
        (dateIso?: string, title = '', syncGroupId: string | null = null) =>
        ({ tr, dispatch, commands }) => {
          if (!dispatch) return true;
          const block = tr.doc.type.schema.nodes[this.name].createAndFill({
            dateIso: dateIso || todayIsoString(),
            title,
            syncGroupId,
          });
          if (!block) return false;

          const { $head } = tr.selection;
          let position = $head.pos;
          // Keep date boxes siblings when inserting from inside an existing box.
          for (let depth = $head.depth; depth > 0; depth--) {
            if ($head.node(depth).type === block.type) position = $head.after(depth);
          }

          const stepCount = tr.steps.length;
          if ($head.parent.isTextblock && !$head.parent.content.size && position === $head.pos) {
            tr.replaceRangeWith($head.before(), $head.after(), block);
          } else {
            tr.replaceRangeWith(position, position, block);
          }
          if (tr.steps.length === stepCount) return false;

          tr.mapping.maps[stepCount].forEach((_oldStart, _oldEnd, newStart, newEnd) => {
            tr.doc.nodesBetween(newStart, newEnd, (node, pos) => {
              if (node !== block) return true;
              const targetPos = Math.min(pos + 2, tr.doc.content.size);
              tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos), 1));
              return false;
            });
          });
          return commands.focus();
        },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(DateSectionNodeView);
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          transformPasted(slice, view) {
            if (
              view &&
              (dateBlockDepth(view.state.selection.$from) > 0 ||
                dateBlockDepth(view.state.selection.$to) > 0)
            ) {
              return unwrapPastedDateBlocks(slice);
            }
            return slice;
          },
          handleDOMEvents: {
            keydown(view, event) {
              if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey ||
                  event.key.toLowerCase() !== 'a') return false;
              const { doc, selection } = view.state;
              const depth = dateBlockDepth(selection.$from);
              if (!depth || dateBlockDepth(selection.$to) !== depth ||
                  selection.$from.start(depth) !== selection.$to.start(depth)) return false;
              const start = selection.$from.start(depth);
              const end = selection.$from.end(depth);
              const first = Selection.findFrom(doc.resolve(start), 1, true);
              const last = Selection.findFrom(doc.resolve(end), -1, true);
              event.preventDefault();
              if (first && last && first.from <= last.to && first.from >= start && last.to <= end) {
                view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, first.from, last.to))
                  .setMeta(multiSelectionPluginKey, { clear: true }));
              }
              return true;
            },
            copy: (view, event) => copyDateBlockText(view, event, false),
            cut: (view, event) => copyDateBlockText(view, event, true),
          },
        },
      }),
      new Plugin({
        key: new PluginKey('dateSectionSpacingParagraphs'),
        // Always ensure an editable paragraph exists:
        // 1) between any two consecutive dateSectionBlocks
        // 2) after a trailing dateSectionBlock at the end of the document
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((t) => t.docChanged)) return null;
          const paragraphType = newState.schema.nodes.paragraph;
          if (!paragraphType) return null;

          const insertPositions: number[] = [];
          const doc = newState.doc;
          let offset = 0;

          for (let i = 0; i < doc.childCount; i++) {
            const child = doc.child(i);
            const nextOffset = offset + child.nodeSize;
            if (child.type.name === 'dateSectionBlock') {
              const nextChild = i + 1 < doc.childCount ? doc.child(i + 1) : null;
              if (!nextChild || nextChild.type.name === 'dateSectionBlock') {
                insertPositions.push(nextOffset);
              }
            }
            offset = nextOffset;
          }

          if (insertPositions.length === 0) return null;

          let tr = newState.tr;
          // Insert from back to front so earlier positions remain exact
          for (let i = insertPositions.length - 1; i >= 0; i--) {
            tr = tr.insert(insertPositions[i], paragraphType.create());
          }
          if (transactions.every((t) => Boolean(t.getMeta('preventUpdate')))) {
            tr = tr.setMeta('preventUpdate', true);
          }
          return tr.setMeta('addToHistory', false);
        },
      }),
      new Plugin<{ dropPos: number | null }>({
        key: dateBlockDragPluginKey,
        state: {
          init: () => ({ dropPos: null }),
          apply(tr, value) {
            const meta = tr.getMeta(dateBlockDragPluginKey) as
              | { dropPos: number | null }
              | undefined;
            if (meta !== undefined) return meta;
            if (tr.docChanged) return { dropPos: null };
            return value;
          },
        },
        props: {
          decorations(state) {
            const pluginState = dateBlockDragPluginKey.getState(state);
            if (!pluginState || pluginState.dropPos === null) return null;
            const pos = Math.max(0, Math.min(pluginState.dropPos, state.doc.content.size));
            const deco = Decoration.widget(
              pos,
              () => {
                const line = document.createElement('div');
                line.className = 'note-date-drop-indicator';
                return line;
              },
              { side: -1 }
            );
            return DecorationSet.create(state.doc, [deco]);
          },
        },
      }),
    ];
  },
});
