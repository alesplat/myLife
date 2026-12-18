import React, { useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { it } from 'date-fns/locale';
import { CalendarDays, ChevronDown, Link2, Unlink } from 'lucide-react';
import { SECTION_PALETTES } from '../theme';
import { hasSyncedDateBlock } from '../utils/dateBlockSync';
import type { Note, Section } from '../types';

const DATA_SYNC_GROUP_ATTR_RE = /data-sync-group=(?:"([^"]+)"|'([^']+)')/g;

/**
 * Indexes all non-deleted notes by their direct `syncGroupId` and any embedded
 * `data-sync-group` date blocks in a single O(N) pass.
 */
export function buildSyncGroupIndex(allNotes: Note[]): Map<string, Note[]> {
  const index = new Map<string, Note[]>();
  const add = (groupId: string, note: Note) => {
    let list = index.get(groupId);
    if (!list) {
      list = [note];
      index.set(groupId, list);
    } else if (list[list.length - 1] !== note && !list.includes(note)) {
      list.push(note);
    }
  };
  for (const n of allNotes) {
    if (n.deleted) continue;
    if (n.syncGroupId) {
      add(n.syncGroupId, n);
    }
    const html = n.contentHtml;
    if (html && html.includes('data-sync-group')) {
      DATA_SYNC_GROUP_ATTR_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = DATA_SYNC_GROUP_ATTR_RE.exec(html)) !== null) {
        const gid = match[1] || match[2];
        if (gid) add(gid, n);
      }
    }
  }
  return index;
}

interface SyncedCopiesBadgeProps {
  note: Note;
  allNotes: Note[];
  sections: Section[];
  syncGroupIndex?: Map<string, Note[]>;
  sectionMap?: Map<string, Section>;
  compact?: boolean;
  onJumpToNote: (targetNote: Note, syncGroupId?: string | null) => void;
  onUnlinkCopy: (noteId: string) => void;
}

export const SyncedCopiesBadge: React.FC<SyncedCopiesBadgeProps> = React.memo(({
  note,
  allNotes,
  sections,
  syncGroupIndex,
  sectionMap: providedSectionMap,
  compact = false,
  onJumpToNote,
  onUnlinkCopy,
}) => {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);

  const otherCopies = useMemo(() => {
    if (!note.syncGroupId) return [];
    const groupId = note.syncGroupId;
    const candidates = syncGroupIndex ? syncGroupIndex.get(groupId) || [] : allNotes;
    const results: Array<{ note: Note; isEmbeddedBlock: boolean }> = [];
    for (const n of candidates) {
      if (n.deleted || n.id === note.id) continue;
      if (!syncGroupIndex && n.syncGroupId !== groupId && !hasSyncedDateBlock(n.contentHtml, groupId)) {
        continue;
      }
      results.push({
        note: n,
        isEmbeddedBlock: n.syncGroupId !== groupId,
      });
    }
    return results;
  }, [syncGroupIndex, allNotes, note.id, note.syncGroupId]);

  const sectionMap = useMemo(() => {
    if (providedSectionMap) return providedSectionMap;
    const m = new Map<string, Section>();
    for (const s of sections) m.set(s.id, s);
    return m;
  }, [providedSectionMap, sections]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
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
  }, [open]);

  if (!note.syncGroupId || otherCopies.length === 0) {
    return null;
  }

  const formatCopyDate = (iso: string): string => {
    if (!iso) return '';
    try {
      const d = parseISO(iso);
      if (!Number.isNaN(d.getTime())) {
        return format(d, 'd MMM', { locale: it });
      }
    } catch {
      // ignore
    }
    return iso;
  };

  return (
    <div
      className="m3-dropdown-anchor"
      ref={anchorRef}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`${compact ? 'giornata-sync-pill clickable' : 'meta-chip accent clickable'} ${
          open ? 'open' : ''
        }`}
        title="Vedi dove si trovano le altre copie sincronizzate o scollega questa copia"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Link2 size={compact ? 10 : 11} />
        <span>
          {compact
            ? `Sync (${otherCopies.length})`
            : `Copia sincronizzata (${otherCopies.length})`}
        </span>
        <ChevronDown
          size={compact ? 10 : 11}
          className={`m3-dropdown-chevron ${open ? 'open' : ''}`}
        />
      </button>

      {open && (
        <div
          className="m3-dropdown-menu sync-copies-menu"
          role="menu"
          aria-label="Copie sincronizzate"
        >
          <div className="m3-dropdown-header">
            Altre copie sincronizzate ({otherCopies.length})
          </div>
          <div className="m3-dropdown-scroll">
            {otherCopies.map(({ note: copy, isEmbeddedBlock }) => {
              const sec = sectionMap.get(copy.sectionId);
              const isPinned = Boolean(sec && (sec.isDefault || sec.id === 'giornata'));
              const pal = sec ? SECTION_PALETTES[sec.color] || SECTION_PALETTES.slate : SECTION_PALETTES.slate;
              return (
                <button
                  key={copy.id}
                  type="button"
                  role="menuitem"
                  className="m3-dropdown-item"
                  onClick={() => {
                    setOpen(false);
                    onJumpToNote(copy, note.syncGroupId || null);
                  }}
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
                  <span className="m3-dropdown-badge" style={{ textTransform: 'capitalize' }}>
                    {isEmbeddedBlock ? 'Box data' : formatCopyDate(copy.dateIso)}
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
            onClick={() => {
              setOpen(false);
              onUnlinkCopy(note.id);
            }}
          >
            <span className="m3-dropdown-item-main">
              <Unlink size={12} />
              <span>Scollega questa copia</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
});
