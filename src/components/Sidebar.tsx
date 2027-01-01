import { BulkItemCheckbox, BulkSelectionBar, BulkSelectionToggle, type BulkSelectionControls } from './BulkSelection';
import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarDays,
  Plus,
  Trash2,
  Download,
  ArrowUpDown,
  ArrowDownAZ,
  ArrowUpZA,
  Clock,
  Check,
  GripVertical,
  MoreVertical,
  ChevronDown,
  FileText,
  Layers,
  ListTodo,
  Landmark,
  Menu,
  Palette,
  Pencil,
  Settings,
  X,
} from 'lucide-react';
import { SECTION_COLOR_LIST, SECTION_PALETTES } from '../theme';
import { exportSectionMarkdown, exportSectionTxt } from '../utils/exportNotes';
import { NOTE_DRAG_MIME } from './CalendarColumn';
import type {
  AuthStatus,
  Note,
  Section,
  SectionColorKey,
  SectionSortMode,
  WorkspaceEnvironment,
} from '../types';

const SECTION_DRAG_MIME = 'application/x-giorno-section-id';

interface SidebarProps {
  bulk: BulkSelectionControls;
  environments: WorkspaceEnvironment[];
  activeEnvironmentId: string;
  onSwitchEnvironment: (envId: string) => void;
  onRenameEnvironment: (envId: string, nextName: string) => void;
  onCreateEnvironment: (name: string) => void;
  onDeleteEnvironment: (envId: string) => void;
  sections: Section[];
  notes: Note[];
  activeSectionId: string;
  isTrashView: boolean;
  trashCount: number;
  sortMode: SectionSortMode;
  onSortSections: (mode: Exclude<SectionSortMode, 'manual'>) => void;
  onReorderSections: (draggedId: string, targetId: string, position: 'before' | 'after') => void;
  onMoveNoteToSection: (noteId: string, targetSectionId: string) => void;
  onCopyNoteToSection: (noteId: string, targetSectionId: string) => void;
  onSelectSection: (id: string) => void;
  onSelectTrash: () => void;
  onNewSection: () => void;
  onRenameSection: (sectionId: string, nextName: string) => void;
  onTransferSection?: (sectionId: string) => void;
  onChangeSectionColor: (sectionId: string, color: SectionColorKey) => void;
  onRequestDeleteSection: (section: Section) => void;
  auth: AuthStatus;
  onOpenSettings: (tab?: 'preferences' | 'account') => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  isTodoView?: boolean;
  todoCount?: number;
  todoColor?: SectionColorKey;
  hideTodoSection?: boolean;
  onSelectTodo?: () => void;
  onChangeTodoColor?: (color: SectionColorKey) => void;
  isFinanzeView?: boolean;
  finanzeColor?: SectionColorKey;
  hideFinanzeSection?: boolean;
  onSelectFinanze?: () => void;
  onChangeFinanzeColor?: (color: SectionColorKey) => void;
  isDocumentiView?: boolean;
  documentiCount?: number;
  documentiColor?: SectionColorKey;
  hideDocumentiSection?: boolean;
  onSelectDocumenti?: () => void;
  onChangeDocumentiColor?: (color: SectionColorKey) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  bulk,
  environments,
  activeEnvironmentId,
  onSwitchEnvironment,
  onRenameEnvironment,
  onCreateEnvironment,
  onDeleteEnvironment,
  sections,
  notes,
  activeSectionId,
  isTrashView,
  trashCount,
  sortMode,
  onSortSections,
  onReorderSections,
  onMoveNoteToSection,
  onCopyNoteToSection,
  onSelectSection,
  onSelectTrash,
  onNewSection,
  onRenameSection,
  onTransferSection,
  onChangeSectionColor,
  onRequestDeleteSection,
  auth,
  onOpenSettings,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
  isTodoView = false,
  todoCount = 0,
  todoColor = 'teal',
  hideTodoSection = false,
  onSelectTodo,
  onChangeTodoColor,
  isFinanzeView = false,
  finanzeColor = 'emerald',
  hideFinanzeSection = false,
  onSelectFinanze,
  onChangeFinanzeColor,
  isDocumentiView = false,
  documentiCount = 0,
  documentiColor = 'indigo',
  hideDocumentiSection = false,
  onSelectDocumenti,
  onChangeDocumentiColor,
}) => {
  const [showEnvMenu, setShowEnvMenu] = useState(false);
  const [renamingEnvId, setRenamingEnvId] = useState<string | null>(null);
  const [envRenameDraft, setEnvRenameDraft] = useState('');
  const [creatingEnv, setCreatingEnv] = useState(false);
  const [newEnvDraft, setNewEnvDraft] = useState('');
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [colorMenuSectionId, setColorMenuSectionId] = useState<string | null>(null);
  const [renamingSectionId, setRenamingSectionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const [noteDropSectionId, setNoteDropSectionId] = useState<string | null>(null);

  const envMenuRef = useRef<HTMLDivElement | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const colorMenuRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showEnvMenu && !showSortMenu && !colorMenuSectionId && !showExportMenu) return;
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (showEnvMenu && envMenuRef.current && !envMenuRef.current.contains(target)) {
        setShowEnvMenu(false);
        setRenamingEnvId(null);
        setCreatingEnv(false);
      }
      if (showSortMenu && sortMenuRef.current && !sortMenuRef.current.contains(target)) {
        setShowSortMenu(false);
      }
      if (
        colorMenuSectionId &&
        colorMenuRef.current &&
        !colorMenuRef.current.contains(target) &&
        !(
          target instanceof Element &&
          target.closest(
            `[data-section-menu-trigger="${
              typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                ? CSS.escape(colorMenuSectionId)
                : colorMenuSectionId.replace(/["\\]/g, '\\$&')
            }"]`
          )
        )
      ) {
        setColorMenuSectionId(null);
      }
      if (showExportMenu && exportMenuRef.current && !exportMenuRef.current.contains(target)) {
        setShowExportMenu(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        setShowEnvMenu(false);
        setRenamingEnvId(null);
        setCreatingEnv(false);
        setShowSortMenu(false);
        setColorMenuSectionId(null);
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [showEnvMenu, showSortMenu, colorMenuSectionId, showExportMenu]);

  const activeEnv =
    environments.find((e) => e.id === activeEnvironmentId) || environments[0];

  const commitEnvRename = () => {
    if (renamingEnvId && envRenameDraft.trim()) {
      onRenameEnvironment(renamingEnvId, envRenameDraft.trim());
    }
    setRenamingEnvId(null);
    setEnvRenameDraft('');
  };

  const commitNewEnv = () => {
    if (newEnvDraft.trim()) {
      onCreateEnvironment(newEnvDraft.trim());
      setShowEnvMenu(false);
    }
    setCreatingEnv(false);
    setNewEnvDraft('');
  };

  const countFor = (sectionId: string) =>
    notes.filter((n) => n.sectionId === sectionId && !n.deleted).length;

  const activeSection = sections.find((s) => s.id === activeSectionId) || sections[0];
  const activeSectionNotes = notes.filter(
    (n) => n.sectionId === activeSectionId && !n.deleted
  );

  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      {collapsed && onToggleCollapse && (
        <button
          type="button"
          className="collapsed-pane-rail collapsed-sidebar-rail"
          onClick={onToggleCollapse}
          title="Mostra colonna Sezioni"
          aria-label="Mostra colonna Sezioni"
          aria-expanded={false}
        >
          <span className="collapsed-pane-icon" aria-hidden="true">
            <Menu size={16} />
          </span>
          <span className="collapsed-pane-label">Sezioni</span>
        </button>
      )}
      <aside className={`sidebar ${mobileOpen ? 'mobile-open' : ''} ${collapsed ? 'desktop-collapsed' : ''}`}>
        {/* Ambiente selector (above Sezioni) */}
        <div className="sidebar-env-section" ref={envMenuRef}>
          <div className="sidebar-env-header">
            <div className="sidebar-label">Ambiente</div>
            <div className="pane-header-actions">
              {onToggleCollapse && (
                <button
                  type="button"
                  className="icon-btn-sm pane-collapse-btn sidebar-collapse-btn"
                  title="Chiudi colonna sezioni"
                  aria-label="Chiudi colonna sezioni"
                  aria-expanded={!collapsed}
                  onClick={onToggleCollapse}
                >
                  <Menu size={14} />
                </button>
              )}
              {onCloseMobile && (
                <button
                  type="button"
                  className="icon-btn-sm sidebar-close-btn"
                  title="Chiudi menu"
                  aria-label="Chiudi menu"
                  onClick={onCloseMobile}
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>
          <div className="m3-dropdown-anchor" style={{ width: '100%' }}>
            <button
              type="button"
              className={`env-selector-btn ${showEnvMenu ? 'open' : ''}`}
              onClick={() => setShowEnvMenu((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={showEnvMenu}
              title="Cambia o rinomina ambiente (es. Lavoro, Casa)"
            >
              <span className="env-selector-left">
                <Layers size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                <span className="env-selector-name">{activeEnv?.name || 'Lavoro'}</span>
              </span>
              <ChevronDown
                size={13}
                className={`m3-dropdown-chevron ${showEnvMenu ? 'open' : ''}`}
              />
            </button>

            {showEnvMenu && (
              <div className="m3-dropdown-menu env-dropdown" role="menu" aria-label="Ambienti">
                <div className="m3-dropdown-header">Scegli ambiente</div>
                {environments.map((env) => {
                  const isActive = env.id === activeEnv?.id;
                  const isRenaming = renamingEnvId === env.id;
                  return (
                    <div
                      key={env.id}
                      className={`env-item-row ${isActive ? 'active' : ''}`}
                    >
                      {isRenaming ? (
                        <input
                          type="text"
                          className="env-rename-input"
                          value={envRenameDraft}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setEnvRenameDraft(e.target.value)}
                          onBlur={commitEnvRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitEnvRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              e.nativeEvent.stopImmediatePropagation();
                              setRenamingEnvId(null);
                            }
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          role="menuitem"
                          className="env-item-select-btn"
                          onClick={() => {
                            onSwitchEnvironment(env.id);
                            setShowEnvMenu(false);
                          }}
                        >
                          <span className="env-item-name">{env.name}</span>
                          {isActive && <Check size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />}
                        </button>
                      )}
                      {!isRenaming && (
                        <div className="env-item-actions">
                          <button
                            type="button"
                            className="icon-btn-sm"
                            title={`Rinomina «${env.name}»`}
                            aria-label={`Rinomina ambiente ${env.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenamingEnvId(env.id);
                              setEnvRenameDraft(env.name);
                            }}
                          >
                            <Pencil size={12} />
                          </button>
                          {environments.length > 1 && (
                            <button
                              type="button"
                              className="icon-btn-sm trash-hover-danger"
                              title={`Elimina «${env.name}»`}
                              aria-label={`Elimina ambiente ${env.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteEnvironment(env.id);
                              }}
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                <div className="table-menu-sep" style={{ margin: '6px 0' }} />

                {creatingEnv ? (
                  <div className="env-create-row">
                    <input
                      type="text"
                      className="env-rename-input"
                      placeholder="Nome ambiente..."
                      value={newEnvDraft}
                      autoFocus
                      onChange={(e) => setNewEnvDraft(e.target.value)}
                      onBlur={commitNewEnv}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitNewEnv();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          e.nativeEvent.stopImmediatePropagation();
                          setCreatingEnv(false);
                          setNewEnvDraft('');
                        }
                      }}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    className="m3-dropdown-item"
                    onClick={() => {
                      setCreatingEnv(true);
                      setNewEnvDraft('');
                    }}
                  >
                    <span className="m3-dropdown-item-main">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Plus size={13} /> Nuovo ambiente
                      </span>
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="sidebar-header-row" ref={sortMenuRef}>
          <div className="sidebar-label">Sezioni</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            {!isTrashView && <BulkSelectionToggle kind="section" controls={bulk} />}
            <button
              type="button"
              className={`icon-btn-sm sidebar-sort-btn ${showSortMenu || sortMode !== 'manual' ? 'active' : ''}`}
              title="Ordina sezioni (Giornata resta sempre in alto)"
              aria-label="Ordina sezioni"
              onClick={() => setShowSortMenu((v) => !v)}
            >
              <ArrowUpDown size={13} />
            </button>
          </div>

        {showSortMenu && (
          <div className="sort-popover" role="menu" aria-label="Opzioni ordinamento sezioni">
            <div className="sort-popover-header">Ordina sezioni</div>
            <button
              type="button"
              role="menuitem"
              className={`sort-popover-item ${sortMode === 'name-asc' ? 'active' : ''}`}
              onClick={() => {
                onSortSections('name-asc');
                setShowSortMenu(false);
              }}
            >
              <span className="sort-popover-item-left">
                <ArrowDownAZ size={13} />
                <span>Nome (A → Z)</span>
              </span>
              {sortMode === 'name-asc' && <Check size={12} />}
            </button>
            <button
              type="button"
              role="menuitem"
              className={`sort-popover-item ${sortMode === 'name-desc' ? 'active' : ''}`}
              onClick={() => {
                onSortSections('name-desc');
                setShowSortMenu(false);
              }}
            >
              <span className="sort-popover-item-left">
                <ArrowUpZA size={13} />
                <span>Nome (Z → A)</span>
              </span>
              {sortMode === 'name-desc' && <Check size={12} />}
            </button>
            <button
              type="button"
              role="menuitem"
              className={`sort-popover-item ${sortMode === 'created-desc' ? 'active' : ''}`}
              onClick={() => {
                onSortSections('created-desc');
                setShowSortMenu(false);
              }}
            >
              <span className="sort-popover-item-left">
                <Clock size={13} />
                <span>Data (più recenti)</span>
              </span>
              {sortMode === 'created-desc' && <Check size={12} />}
            </button>
            <button
              type="button"
              role="menuitem"
              className={`sort-popover-item ${sortMode === 'created-asc' ? 'active' : ''}`}
              onClick={() => {
                onSortSections('created-asc');
                setShowSortMenu(false);
              }}
            >
              <span className="sort-popover-item-left">
                <Clock size={13} />
                <span>Data (meno recenti)</span>
              </span>
              {sortMode === 'created-asc' && <Check size={12} />}
            </button>
            <div className="sort-popover-hint">
              Trascina le sezioni per riordinarle. «Giornata» resta sempre in alto.
            </div>
          </div>
        )}
      </div>

      <BulkSelectionBar controls={bulk} />
      <div className="section-list">
        {sections.map((section) => {
          const isPinned = section.isDefault || section.id === 'giornata';
          const isActive = !isTrashView && !isTodoView && !isFinanzeView && !isDocumentiView && section.id === activeSectionId;
          const palette = SECTION_PALETTES[section.color] || SECTION_PALETTES.sage;
          const count = countFor(section.id);
          const isDragging = draggedId === section.id;
          const isDropBefore = dropTarget?.id === section.id && dropTarget.position === 'before';
          const isDropAfter = dropTarget?.id === section.id && dropTarget.position === 'after';
          const isNoteDropTarget = noteDropSectionId === section.id;

          return (
            <React.Fragment key={section.id}>
            <div
              draggable={!isPinned && !bulk.selected}
              className={`section-item ${bulk.selected?.has(section.id) ? 'bulk-item-selected' : ''} ${isActive ? 'active' : ''} ${!isPinned ? 'draggable' : ''} ${
                isDragging ? 'dragging' : ''
              } ${isDropBefore ? 'drop-before' : ''} ${isDropAfter ? 'drop-after' : ''} ${
                isNoteDropTarget ? 'note-drop-target' : ''
              }`}
              onDragStart={(e) => {
                if (isPinned) {
                  e.preventDefault();
                  return;
                }
                setDraggedId(section.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData(SECTION_DRAG_MIME, section.id);
                e.dataTransfer.setData('text/plain', section.id);
              }}
              onDragOver={(e) => {
                const types = Array.from(e.dataTransfer.types);
                const isNoteDrag = types.includes(NOTE_DRAG_MIME);
                if (isNoteDrag) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect =
                    e.altKey || e.ctrlKey || e.metaKey ? 'copy' : 'move';
                  if (noteDropSectionId !== section.id) {
                    setNoteDropSectionId(section.id);
                  }
                  return;
                }

                if (isPinned || !draggedId || draggedId === section.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const rect = e.currentTarget.getBoundingClientRect();
                const midY = rect.top + rect.height / 2;
                const position = e.clientY < midY ? 'before' : 'after';
                setDropTarget((prev) =>
                  prev?.id === section.id && prev.position === position
                    ? prev
                    : { id: section.id, position }
                );
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setDropTarget((prev) => (prev?.id === section.id ? null : prev));
                setNoteDropSectionId((prev) => (prev === section.id ? null : prev));
              }}
              onDrop={(e) => {
                const droppedNoteId = e.dataTransfer.getData(NOTE_DRAG_MIME);
                if (droppedNoteId) {
                  e.preventDefault();
                  setNoteDropSectionId(null);
                  setDropTarget(null);
                  if (e.altKey || e.ctrlKey || e.metaKey) {
                    onCopyNoteToSection(droppedNoteId, section.id);
                  } else {
                    onMoveNoteToSection(droppedNoteId, section.id);
                  }
                  return;
                }

                if (isPinned) return;
                e.preventDefault();
                const sourceId =
                  draggedId ||
                  e.dataTransfer.getData(SECTION_DRAG_MIME) ||
                  e.dataTransfer.getData('text/plain');
                const position = dropTarget?.id === section.id ? dropTarget.position : 'before';
                setDraggedId(null);
                setDropTarget(null);
                if (sourceId && sourceId !== section.id) {
                  onReorderSections(sourceId, section.id, position);
                }
              }}
              onDragEnd={() => {
                setDraggedId(null);
                setDropTarget(null);
                setNoteDropSectionId(null);
              }}
              onClick={() => {
                if (bulk.selected && !isPinned) {
                  bulk.toggleItem(section.id);
                  return;
                }
                onSelectSection(section.id);
                setShowExportMenu(false);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (bulk.selected && !isPinned) bulk.toggleItem(section.id);
                  else onSelectSection(section.id);
                }
              }}
            >
              {!isPinned && <BulkItemCheckbox id={section.id} label={section.name} controls={bulk} />}
              {isPinned ? (
                <CalendarDays size={15} style={{ flexShrink: 0, color: palette.dot }} />
              ) : (
                <>
                  {!bulk.selected && <GripVertical size={12} className="section-drag-handle" aria-hidden="true" />}
                  <span className="section-dot" style={{ background: palette.dot }} />
                </>
              )}
              {renamingSectionId === section.id && !isPinned ? (
                <input
                  type="text"
                  className="section-rename-input"
                  value={renameDraft}
                  autoFocus
                  aria-label="Rinomina sezione"
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={() => {
                    const trimmed = renameDraft.trim();
                    if (trimmed && trimmed !== section.name) {
                      onRenameSection(section.id, trimmed);
                    }
                    setRenamingSectionId(null);
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const trimmed = renameDraft.trim();
                      if (trimmed && trimmed !== section.name) {
                        onRenameSection(section.id, trimmed);
                      }
                      setRenamingSectionId(null);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      e.nativeEvent.stopImmediatePropagation();
                      setRenamingSectionId(null);
                    }
                  }}
                />
              ) : (
                <span className="section-name">{section.name}</span>
              )}

              {bulk.selected && !isPinned ? null : isPinned ? (
                <button
                  type="button"
                  data-section-menu-trigger={section.id}
                  className={`section-color-btn ${colorMenuSectionId === section.id ? 'open' : ''}`}
                  title="Cambia colore sezione"
                  aria-label={`Cambia colore per ${section.name}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setColorMenuSectionId((cur) => (cur === section.id ? null : section.id));
                  }}
                >
                  <Palette size={12} />
                </button>
              ) : (
                <button
                  type="button"
                  data-section-menu-trigger={section.id}
                  className={`section-color-btn ${colorMenuSectionId === section.id ? 'open' : ''}`}
                  title="Opzioni sezione (rinomina, colore, cestino)"
                  aria-label={`Opzioni per ${section.name}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setColorMenuSectionId((cur) => (cur === section.id ? null : section.id));
                  }}
                >
                  <MoreVertical size={13} />
                </button>
              )}
              {!isPinned && <span className="section-count">{count}</span>}

              {colorMenuSectionId === section.id && (
                <div
                  ref={colorMenuRef}
                  className="section-color-popover"
                  role="dialog"
                  aria-label={`Opzioni per ${section.name}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  {!isPinned && (
                    <button
                      type="button"
                      className="m3-dropdown-item"
                      style={{ marginBottom: 6 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setColorMenuSectionId(null);
                        setRenameDraft(section.name);
                        setRenamingSectionId(section.id);
                      }}
                    >
                      <span className="m3-dropdown-item-main">
                        <Pencil size={12} />
                        <span>Rinomina sezione</span>
                      </span>
                    </button>
                  )}

                  {!isPinned && onTransferSection && (
                    <button
                      type="button"
                      className="m3-dropdown-item"
                      onClick={() => {
                        setColorMenuSectionId(null);
                        onTransferSection(section.id);
                      }}
                    >
                      <span className="m3-dropdown-item-main">
                        <Layers size={12} />
                        <span>Trasferisci in un altro ambiente</span>
                      </span>
                    </button>
                  )}

                  <div className="section-color-popover-title">Colore «{section.name}»</div>
                  <div className="section-color-grid">
                    {SECTION_COLOR_LIST.map((pal) => {
                      const isSelected = section.color === pal.key;
                      return (
                        <button
                          key={pal.key}
                          type="button"
                          className={`section-color-swatch ${isSelected ? 'selected' : ''}`}
                          style={{ background: pal.dot }}
                          title={pal.label}
                          aria-label={pal.label}
                          aria-pressed={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            onChangeSectionColor(section.id, pal.key);
                            setColorMenuSectionId(null);
                          }}
                        >
                          {isSelected && <Check size={11} strokeWidth={3} color="#ffffff" />}
                        </button>
                      );
                    })}
                  </div>

                  {!isPinned && (
                    <>
                      <div className="table-menu-sep" style={{ margin: '8px 0 6px' }} />
                      <button
                        type="button"
                        className="m3-dropdown-item danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          setColorMenuSectionId(null);
                          onRequestDeleteSection(section);
                        }}
                      >
                        <span className="m3-dropdown-item-main">
                          <Trash2 size={12} />
                          <span>Sposta nel Cestino</span>
                        </span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            {section.id === 'giornata' && !hideTodoSection && onSelectTodo && (() => {
              const todoPalette = SECTION_PALETTES[todoColor] || SECTION_PALETTES.teal;
              return (
                <div
                  className={`section-item todo-sidebar-item ${isTodoView ? 'active' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    onSelectTodo();
                    setShowExportMenu(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectTodo();
                    }
                  }}
                >
                  <ListTodo size={15} style={{ flexShrink: 0, color: todoPalette.dot }} />
                  <span className="section-name">To-Do</span>
                  {onChangeTodoColor && (
                    <button
                      type="button"
                      data-section-menu-trigger="__todo__"
                      className={`section-color-btn ${colorMenuSectionId === '__todo__' ? 'open' : ''}`}
                      title="Cambia colore sezione"
                      aria-label="Cambia colore per To-Do"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setColorMenuSectionId((cur) => (cur === '__todo__' ? null : '__todo__'));
                      }}
                    >
                      <Palette size={12} />
                    </button>
                  )}
                  <span className="section-count">{todoCount}</span>

                  {colorMenuSectionId === '__todo__' && onChangeTodoColor && (
                    <div
                      ref={colorMenuRef}
                      className="section-color-popover"
                      role="dialog"
                      aria-label="Opzioni per To-Do"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="section-color-popover-title">Colore «To-Do»</div>
                      <div className="section-color-grid">
                        {SECTION_COLOR_LIST.map((pal) => {
                          const isSelected = todoColor === pal.key;
                          return (
                            <button
                              key={pal.key}
                              type="button"
                              className={`section-color-swatch ${isSelected ? 'selected' : ''}`}
                              style={{ background: pal.dot }}
                              title={pal.label}
                              aria-label={pal.label}
                              aria-pressed={isSelected}
                              onClick={(e) => {
                                e.stopPropagation();
                                onChangeTodoColor(pal.key);
                                setColorMenuSectionId(null);
                              }}
                            >
                              {isSelected && <Check size={11} strokeWidth={3} color="#ffffff" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
            {section.id === 'giornata' && !hideFinanzeSection && onSelectFinanze && (() => {
              const finanzePalette = SECTION_PALETTES[finanzeColor] || SECTION_PALETTES.emerald;
              return (
                <div
                  className={`section-item finanze-sidebar-item ${isFinanzeView ? 'active' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    onSelectFinanze();
                    setShowExportMenu(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectFinanze();
                    }
                  }}
                >
                  <Landmark size={15} style={{ flexShrink: 0, color: finanzePalette.dot }} />
                  <span className="section-name">Finanze</span>
                  {onChangeFinanzeColor && (
                    <button
                      type="button"
                      data-section-menu-trigger="__finanze__"
                      className={`section-color-btn ${colorMenuSectionId === '__finanze__' ? 'open' : ''}`}
                      title="Cambia colore sezione"
                      aria-label="Cambia colore per Finanze"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setColorMenuSectionId((cur) => (cur === '__finanze__' ? null : '__finanze__'));
                      }}
                    >
                      <Palette size={12} />
                    </button>
                  )}

                  {colorMenuSectionId === '__finanze__' && onChangeFinanzeColor && (
                    <div
                      ref={colorMenuRef}
                      className="section-color-popover"
                      role="dialog"
                      aria-label="Opzioni per Finanze"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="section-color-popover-title">Colore «Finanze»</div>
                      <div className="section-color-grid">
                        {SECTION_COLOR_LIST.map((pal) => {
                          const isSelected = finanzeColor === pal.key;
                          return (
                            <button
                              key={pal.key}
                              type="button"
                              className={`section-color-swatch ${isSelected ? 'selected' : ''}`}
                              style={{ background: pal.dot }}
                              title={pal.label}
                              aria-label={pal.label}
                              aria-pressed={isSelected}
                              onClick={(e) => {
                                e.stopPropagation();
                                onChangeFinanzeColor(pal.key);
                                setColorMenuSectionId(null);
                              }}
                            >
                              {isSelected && <Check size={11} strokeWidth={3} color="#ffffff" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
            {section.id === 'giornata' && !hideDocumentiSection && onSelectDocumenti && (() => {
              const docPalette = SECTION_PALETTES[documentiColor] || SECTION_PALETTES.indigo;
              return (
                <div
                  className={`section-item documenti-sidebar-item ${isDocumentiView ? 'active' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    onSelectDocumenti();
                    setShowExportMenu(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectDocumenti();
                    }
                  }}
                >
                  <FileText size={15} style={{ flexShrink: 0, color: docPalette.dot }} />
                  <span className="section-name">Documenti</span>
                  {onChangeDocumentiColor && (
                    <button
                      type="button"
                      data-section-menu-trigger="__documenti__"
                      className={`section-color-btn ${colorMenuSectionId === '__documenti__' ? 'open' : ''}`}
                      title="Cambia colore sezione"
                      aria-label="Cambia colore per Documenti"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setColorMenuSectionId((cur) => (cur === '__documenti__' ? null : '__documenti__'));
                      }}
                    >
                      <Palette size={12} />
                    </button>
                  )}
                  {documentiCount > 0 && <span className="section-count">{documentiCount}</span>}

                  {colorMenuSectionId === '__documenti__' && onChangeDocumentiColor && (
                    <div
                      ref={colorMenuRef}
                      className="section-color-popover"
                      role="dialog"
                      aria-label="Opzioni per Documenti"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="section-color-popover-title">Colore «Documenti»</div>
                      <div className="section-color-grid">
                        {SECTION_COLOR_LIST.map((pal) => {
                          const isSelected = documentiColor === pal.key;
                          return (
                            <button
                              key={pal.key}
                              type="button"
                              className={`section-color-swatch ${isSelected ? 'selected' : ''}`}
                              style={{ background: pal.dot }}
                              title={pal.label}
                              aria-label={pal.label}
                              aria-pressed={isSelected}
                              onClick={(e) => {
                                e.stopPropagation();
                                onChangeDocumentiColor(pal.key);
                                setColorMenuSectionId(null);
                              }}
                            >
                              {isSelected && <Check size={11} strokeWidth={3} color="#ffffff" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
            </React.Fragment>
          );
        })}

        <button type="button" className="new-section-btn" onClick={onNewSection}>
          <Plus size={15} />
          <span>Nuova sezione</span>
        </button>

        {!isTrashView && activeSection && (
          <div ref={exportMenuRef} style={{ position: 'relative', marginTop: 4 }}>
            <button
              type="button"
              className="new-section-btn"
              style={{
                width: '100%',
                background: 'var(--surface-container-low)',
                border: '1px solid var(--outline-subtle)',
              }}
              onClick={() => setShowExportMenu((v) => !v)}
              disabled={activeSectionNotes.length === 0}
              title={`Esporta tutte le note di ${activeSection.name}`}
            >
              <Download size={14} />
              <span>Esporta sezione</span>
            </button>

            {showExportMenu && (
              <div
                style={{
                  marginTop: 5,
                  padding: 6,
                  borderRadius: 14,
                  background: 'var(--surface-sheet)',
                  border: '1px solid var(--outline)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <button
                  type="button"
                  className="cmd-item"
                  style={{ padding: '7px 9px', fontSize: 12, fontWeight: 600 }}
                  onClick={() => {
                    exportSectionMarkdown(activeSection, activeSectionNotes);
                    setShowExportMenu(false);
                  }}
                >
                  <span>Markdown (.md)</span>
                  <span style={{ fontSize: 10, color: 'var(--accent)' }}>Consigliato</span>
                </button>
                <button
                  type="button"
                  className="cmd-item"
                  style={{ padding: '7px 9px', fontSize: 12, fontWeight: 600 }}
                  onClick={() => {
                    exportSectionTxt(activeSection, activeSectionNotes);
                    setShowExportMenu(false);
                  }}
                >
                  <span>Testo (.txt)</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        {/* Cestino at bottom of sidebar */}
        <div
          className={`section-item trash-item ${isTrashView ? 'active' : ''}`}
          onClick={() => {
            onSelectTrash();
            setShowExportMenu(false);
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectTrash();
            }
          }}
          style={{ marginBottom: 4 }}
        >
          <Trash2 size={15} style={{ flexShrink: 0 }} />
          <span className="section-name">Cestino</span>
          <span className="section-count">{trashCount}</span>
        </div>

        <div
          className="section-item settings-sidebar-item"
          onClick={() => {
            onOpenSettings('preferences');
            setShowExportMenu(false);
            onCloseMobile?.();
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenSettings('preferences');
              onCloseMobile?.();
            }
          }}
          style={{ marginBottom: 6 }}
        >
          <Settings size={15} style={{ flexShrink: 0 }} />
          <span className="section-name">Impostazioni</span>
        </div>

        <button
          type="button"
          className="provider-mini"
          onClick={() => {
            onOpenSettings('account');
            onCloseMobile?.();
          }}
        >
          <span className="provider-mini-left">
            <span className={`status-dot ${auth.google.connected ? 'online' : ''}`} />
            Google Calendar
          </span>
          <span style={{ fontSize: 10.5, opacity: 0.75 }}>
            {auth.google.connected ? 'Attivo' : 'Collega'}
          </span>
        </button>
        <button
          type="button"
          className="provider-mini"
          onClick={() => {
            onOpenSettings('account');
            onCloseMobile?.();
          }}
        >
          <span className="provider-mini-left">
            <span className={`status-dot ${auth.microsoft.connected ? 'online' : ''}`} />
            Microsoft Teams
          </span>
          <span style={{ fontSize: 10.5, opacity: 0.75 }}>
            {auth.microsoft.connected ? 'Attivo' : 'Collega'}
          </span>
        </button>
      </div>
      </aside>
    </>
  );
};
