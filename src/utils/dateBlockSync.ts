import type { Note } from '../types';

export interface EmbeddedDateBlockData {
  syncGroupId: string;
  dateIso: string;
  title: string;
  innerHtml: string;
  startTime?: string;
  endTime?: string;
  syncUpdatedAt?: string;
}

function parseHtmlContainer(html: string): HTMLElement {
  if (typeof DOMParser !== 'undefined') {
    return new DOMParser().parseFromString(html || '', 'text/html').body;
  }
  const container = document.createElement('div');
  container.innerHTML = html || '';
  return container;
}

function escapeAttrSelector(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function normalizeEmptyHtmlForCompare(html: string | undefined | null): string {
  const normalized = normalizeHtmlForEditorCompare(html).trim();
  return normalized === '<p></p>' ? '' : normalized;
}

export function normalizeHtmlForEditorCompare(html: string | undefined | null): string {
  if (!html) return '';
  return html.replace(/\sdata-sync-updated-at="[^"]*"/g, '');
}

export function hasSyncedDateBlock(html: string | undefined | null, syncGroupId: string): boolean {
  if (!html || !syncGroupId) return false;
  return html.includes(`data-sync-group="${syncGroupId}"`) || html.includes(`data-sync-group='${syncGroupId}'`);
}

export function extractSyncedDateBlocks(html: string | undefined | null): EmbeddedDateBlockData[] {
  if (!html || !html.includes('data-sync-group')) return [];
  if (typeof document === 'undefined' && typeof DOMParser === 'undefined') return [];
  const container = parseHtmlContainer(html);
  const blocks = container.querySelectorAll<HTMLElement>(
    'div[data-type="date-section"][data-sync-group]'
  );
  const result: EmbeddedDateBlockData[] = [];
  blocks.forEach((el) => {
    const syncGroupId = el.getAttribute('data-sync-group') || '';
    if (!syncGroupId) return;
    result.push({
      syncGroupId,
      dateIso: el.getAttribute('data-date') || '',
      title: el.getAttribute('data-title') || '',
      innerHtml: el.innerHTML,
      startTime: el.getAttribute('data-start-time') || undefined,
      endTime: el.getAttribute('data-end-time') || undefined,
      syncUpdatedAt: el.getAttribute('data-sync-updated-at') || undefined,
    });
  });
  return result;
}

export function updateSyncedDateBlockInHtml(
  html: string,
  syncGroupId: string,
  next: {
    title?: string;
    innerHtml?: string;
    startTime?: string;
    endTime?: string;
    syncUpdatedAt?: string;
  }
): string | null {
  if (!html || !hasSyncedDateBlock(html, syncGroupId)) return null;
  if (typeof document === 'undefined' && typeof DOMParser === 'undefined') return null;
  const container = parseHtmlContainer(html);
  const blocks = container.querySelectorAll<HTMLElement>(
    `div[data-type="date-section"][data-sync-group="${escapeAttrSelector(syncGroupId)}"]`
  );
  if (blocks.length === 0) return null;

  let changed = false;
  blocks.forEach((el) => {
    if (next.title !== undefined && (el.getAttribute('data-title') || '') !== next.title) {
      if (next.title) {
        el.setAttribute('data-title', next.title);
      } else {
        el.removeAttribute('data-title');
      }
      changed = true;
    }
    if (next.startTime !== undefined) {
      const current = el.getAttribute('data-start-time') || '';
      if (current !== next.startTime) {
        if (next.startTime) {
          el.setAttribute('data-start-time', next.startTime);
        } else {
          el.removeAttribute('data-start-time');
        }
        changed = true;
      }
    }
    if (next.endTime !== undefined) {
      const current = el.getAttribute('data-end-time') || '';
      if (current !== next.endTime) {
        if (next.endTime) {
          el.setAttribute('data-end-time', next.endTime);
        } else {
          el.removeAttribute('data-end-time');
        }
        changed = true;
      }
    }
    if (next.innerHtml !== undefined) {
      const normalized = next.innerHtml.trim() ? next.innerHtml : '<p></p>';
      if (el.innerHTML !== normalized) {
        el.innerHTML = normalized;
        changed = true;
      }
    }
    if (next.syncUpdatedAt !== undefined) {
      const currentTs = el.getAttribute('data-sync-updated-at') || '';
      if (next.syncUpdatedAt && currentTs !== next.syncUpdatedAt) {
        el.setAttribute('data-sync-updated-at', next.syncUpdatedAt);
        changed = true;
      }
    }
  });

  return changed ? container.innerHTML : null;
}

export function unlinkSyncedDateBlockInHtml(html: string, syncGroupId: string): string | null {
  if (!html || !hasSyncedDateBlock(html, syncGroupId)) return null;
  if (typeof document === 'undefined' && typeof DOMParser === 'undefined') return null;
  const container = parseHtmlContainer(html);
  const blocks = container.querySelectorAll<HTMLElement>(
    `div[data-type="date-section"][data-sync-group="${escapeAttrSelector(syncGroupId)}"]`
  );
  if (blocks.length === 0) return null;
  blocks.forEach((el) => {
    el.removeAttribute('data-sync-group');
    el.removeAttribute('data-sync-updated-at');
  });
  return container.innerHTML;
}

export function appendDateBlockToHtml(
  targetHtml: string,
  opts: {
    dateIso: string;
    title: string;
    innerHtml: string;
    syncGroupId?: string | null;
    syncUpdatedAt?: string | null;
    startTime?: string | null;
    endTime?: string | null;
  }
): string {
  if (typeof document === 'undefined' && typeof DOMParser === 'undefined') return targetHtml;
  const container = parseHtmlContainer(targetHtml);
  const doc = container.ownerDocument;

  // Remove a trailing empty <p></p> if the target note was completely empty
  const onlyEmptyP =
    container.childNodes.length === 1 &&
    container.firstElementChild?.tagName === 'P' &&
    !container.firstElementChild.textContent?.trim() &&
    !container.firstElementChild.querySelector('img');
  if (onlyEmptyP) {
    container.innerHTML = '';
  }

  const block = doc.createElement('div');
  block.setAttribute('data-type', 'date-section');
  block.setAttribute('data-date', opts.dateIso);
  if (opts.title) {
    block.setAttribute('data-title', opts.title);
  }
  if (opts.syncGroupId) {
    block.setAttribute('data-sync-group', opts.syncGroupId);
    block.setAttribute('data-sync-updated-at', opts.syncUpdatedAt || new Date().toISOString());
  }
  if (opts.startTime) {
    block.setAttribute('data-start-time', opts.startTime);
  }
  if (opts.endTime) {
    block.setAttribute('data-end-time', opts.endTime);
  }
  block.className = 'giorno-date-section';
  block.innerHTML = opts.innerHtml && opts.innerHtml.trim() ? opts.innerHtml : '<p></p>';

  const trailingP = doc.createElement('p');
  container.appendChild(block);
  container.appendChild(trailingP);

  return container.innerHTML;
}

export interface TrashedDateBlockMeta {
  parentNoteId: string;
  blockIndex: number;
  dateIso: string;
  title: string;
  syncGroupId?: string | null;
  startTime?: string | null;
  endTime?: string | null;
}

const TRASHED_BLOCK_PREFIX = '<!--giorno-date-block:';
const TRASHED_BLOCK_SUFFIX = '-->';

export function encodeTrashedDateBlockContent(
  meta: TrashedDateBlockMeta,
  innerHtml: string
): string {
  const safeJson = JSON.stringify(meta).replace(/-->/g, '--\\u003e');
  return `${TRASHED_BLOCK_PREFIX}${safeJson}${TRASHED_BLOCK_SUFFIX}${innerHtml || ''}`;
}

export function parseTrashedDateBlockContent(
  contentHtml: string | undefined | null
): { meta: TrashedDateBlockMeta; innerHtml: string } | null {
  if (!contentHtml || !contentHtml.startsWith(TRASHED_BLOCK_PREFIX)) return null;
  const endIdx = contentHtml.indexOf(TRASHED_BLOCK_SUFFIX, TRASHED_BLOCK_PREFIX.length);
  if (endIdx === -1) return null;
  try {
    const rawJson = contentHtml.slice(TRASHED_BLOCK_PREFIX.length, endIdx);
    const meta = JSON.parse(rawJson) as TrashedDateBlockMeta;
    if (!meta || typeof meta.parentNoteId !== 'string' || typeof meta.dateIso !== 'string') {
      return null;
    }
    const innerHtml = contentHtml.slice(endIdx + TRASHED_BLOCK_SUFFIX.length);
    return { meta, innerHtml };
  } catch {
    return null;
  }
}

export function insertDateBlockAtIndexInHtml(
  targetHtml: string,
  blockIndex: number,
  opts: {
    dateIso: string;
    title: string;
    innerHtml: string;
    syncGroupId?: string | null;
    syncUpdatedAt?: string | null;
    startTime?: string | null;
    endTime?: string | null;
  }
): string {
  if (typeof document === 'undefined' && typeof DOMParser === 'undefined') return targetHtml;
  const container = parseHtmlContainer(targetHtml);
  const doc = container.ownerDocument;

  const block = doc.createElement('div');
  block.setAttribute('data-type', 'date-section');
  block.setAttribute('data-date', opts.dateIso);
  if (opts.title) {
    block.setAttribute('data-title', opts.title);
  }
  if (opts.syncGroupId) {
    block.setAttribute('data-sync-group', opts.syncGroupId);
    block.setAttribute('data-sync-updated-at', opts.syncUpdatedAt || new Date().toISOString());
  }
  if (opts.startTime) {
    block.setAttribute('data-start-time', opts.startTime);
  }
  if (opts.endTime) {
    block.setAttribute('data-end-time', opts.endTime);
  }
  block.className = 'giorno-date-section';
  block.innerHTML = opts.innerHtml && opts.innerHtml.trim() ? opts.innerHtml : '<p></p>';

  const children = Array.from(container.children);
  const clampedIdx =
    Number.isFinite(blockIndex) && blockIndex >= 0
      ? Math.min(blockIndex, children.length)
      : children.length;

  if (clampedIdx < children.length) {
    container.insertBefore(block, children[clampedIdx]);
  } else {
    container.appendChild(block);
    container.appendChild(doc.createElement('p'));
  }

  return container.innerHTML;
}

export interface IndexedDateBlockData {
  blockIndex: number;
  dateIso: string;
  title: string;
  innerHtml: string;
  syncGroupId: string | null;
  startTime?: string;
  endTime?: string;
}

export function extractAllDateBlocksWithIndex(
  html: string | undefined | null
): IndexedDateBlockData[] {
  if (!html || !html.includes('data-type="date-section"')) return [];
  if (typeof document === 'undefined' && typeof DOMParser === 'undefined') return [];
  const container = parseHtmlContainer(html);
  const blocks = container.querySelectorAll<HTMLElement>('div[data-type="date-section"]');
  const result: IndexedDateBlockData[] = [];
  blocks.forEach((el, idx) => {
    result.push({
      blockIndex: idx,
      dateIso: el.getAttribute('data-date') || '',
      title: el.getAttribute('data-title') || '',
      innerHtml: el.innerHTML,
      syncGroupId: el.getAttribute('data-sync-group') || null,
      startTime: el.getAttribute('data-start-time') || undefined,
      endTime: el.getAttribute('data-end-time') || undefined,
    });
  });
  return result;
}

export function removeDateBlockAtIndex(html: string, index: number): string | null {
  if (typeof document === 'undefined' && typeof DOMParser === 'undefined') return null;
  const container = parseHtmlContainer(html);
  const block = container.querySelectorAll('div[data-type="date-section"]')[index];
  if (!block) return null;
  block.remove();
  return container.innerHTML;
}

export function remapDateBlockLinks(html: string, remap: (id: string) => string | null): string {
  if (!html || !html.includes('data-sync-group')) return html;
  if (typeof document === 'undefined' && typeof DOMParser === 'undefined') return html;
  const container = parseHtmlContainer(html);
  for (const block of container.querySelectorAll('div[data-type="date-section"][data-sync-group]')) {
    const id = remap(block.getAttribute('data-sync-group')!);
    if (id) block.setAttribute('data-sync-group', id);
    else {
      block.removeAttribute('data-sync-group');
      block.removeAttribute('data-sync-updated-at');
    }
  }
  return container.innerHTML;
}

export function updateDateBlockAtIndexInHtml(
  html: string,
  blockIndex: number,
  next: {
    title?: string;
    innerHtml?: string;
    syncGroupId?: string | null;
    syncUpdatedAt?: string | null;
    startTime?: string | null;
    endTime?: string | null;
  }
): string | null {
  if (!html || !html.includes('data-type="date-section"')) return null;
  if (typeof document === 'undefined' && typeof DOMParser === 'undefined') return null;
  const container = parseHtmlContainer(html);
  const blocks = container.querySelectorAll<HTMLElement>('div[data-type="date-section"]');
  const el = blocks[blockIndex];
  if (!el) return null;

  if (next.title !== undefined) {
    if (next.title) el.setAttribute('data-title', next.title);
    else el.removeAttribute('data-title');
  }
  if (next.syncGroupId !== undefined) {
    if (next.syncGroupId) {
      el.setAttribute('data-sync-group', next.syncGroupId);
      el.setAttribute('data-sync-updated-at', next.syncUpdatedAt || new Date().toISOString());
    } else {
      el.removeAttribute('data-sync-group');
      el.removeAttribute('data-sync-updated-at');
    }
  } else if (next.syncUpdatedAt !== undefined) {
    if (next.syncUpdatedAt) el.setAttribute('data-sync-updated-at', next.syncUpdatedAt);
    else el.removeAttribute('data-sync-updated-at');
  }
  if (next.startTime !== undefined) {
    if (next.startTime) el.setAttribute('data-start-time', next.startTime);
    else el.removeAttribute('data-start-time');
  }
  if (next.endTime !== undefined) {
    if (next.endTime) el.setAttribute('data-end-time', next.endTime);
    else el.removeAttribute('data-end-time');
  }
  if (next.innerHtml !== undefined) {
    el.innerHTML = next.innerHtml.trim() ? next.innerHtml : '<p></p>';
  }

  return container.innerHTML;
}

/**
 * Pure, synchronous calculation of a note patch plus ALL mirrored updates across:
 * 1) Sibling standalone notes sharing the same `syncGroupId`
 * 2) Embedded `DateSectionBlock`s in other notes sharing the same `syncGroupId`
 * 3) Edited embedded `DateSectionBlock`(s) inside the patched note propagated back to
 *    standalone notes and any other embedded blocks with the same `syncGroupId`.
 *
 * Also stamps `data-sync-updated-at` on edited/mirrored DateSectionBlocks so Drive merges
 * can always tell which side of a synced block is newer without relying on the parent note's
 * unrelated edits.
 */
export function computeSyncedNotePatches(
  notes: Note[],
  noteId: string,
  patch: Partial<Omit<Note, 'id' | 'createdAt'>>,
  updatedAt: string,
  bumpTs: (...prevs: Array<string | null | undefined>) => string
): { nextNotes: Note[]; touchedNotes: Note[]; primaryNote: Note | null } {
  const curIdx = notes.findIndex((n) => n.id === noteId);
  if (curIdx < 0) {
    return { nextNotes: notes, touchedNotes: [], primaryNote: null };
  }
  const cur = notes[curIdx];
  const primaryUpdatedAt = bumpTs(cur.updatedAt, updatedAt, patch.updatedAt);

  // Detect edited embedded synced DateSectionBlocks inside the patched note
  const editedEmbeddedBlocks =
    patch.contentHtml !== undefined && patch.contentHtml.includes('data-sync-group')
      ? extractSyncedDateBlocks(patch.contentHtml)
      : [];
  const prevEmbeddedList = editedEmbeddedBlocks.length > 0 ? extractSyncedDateBlocks(cur.contentHtml) : [];
  const prevEmbeddedByGroup = new Map<string, EmbeddedDateBlockData[]>();
  for (const prevBlk of prevEmbeddedList) {
    const arr = prevEmbeddedByGroup.get(prevBlk.syncGroupId) || [];
    arr.push(prevBlk);
    prevEmbeddedByGroup.set(prevBlk.syncGroupId, arr);
  }
  const seenGroupCount = new Map<string, number>();
  const changedEmbeddedBlocks = editedEmbeddedBlocks.filter((b) => {
    const occ = seenGroupCount.get(b.syncGroupId) || 0;
    seenGroupCount.set(b.syncGroupId, occ + 1);
    const prev = prevEmbeddedByGroup.get(b.syncGroupId)?.[occ];
    return (
      !prev ||
      prev.title !== b.title ||
      normalizeEmptyHtmlForCompare(prev.innerHtml) !== normalizeEmptyHtmlForCompare(b.innerHtml) ||
      prev.startTime !== b.startTime ||
      prev.endTime !== b.endTime
    );
  });

  // Stamp `data-sync-updated-at` on edited blocks inside the primary note's HTML
  let primaryContentHtml = patch.contentHtml !== undefined ? patch.contentHtml : cur.contentHtml;
  if (changedEmbeddedBlocks.length > 0 && primaryContentHtml) {
    for (const blk of changedEmbeddedBlocks) {
      const stamped = updateSyncedDateBlockInHtml(primaryContentHtml, blk.syncGroupId, {
        syncUpdatedAt: primaryUpdatedAt,
      });
      if (stamped !== null) {
        primaryContentHtml = stamped;
      }
    }
  }

  const primaryNote: Note = {
    ...cur,
    ...patch,
    contentHtml: primaryContentHtml,
    updatedAt: primaryUpdatedAt,
  };

  const groupId = primaryNote.syncGroupId || null;
  const mirroredTitle = patch.title !== undefined ? patch.title : undefined;
  const mirroredContentHtml = patch.contentHtml !== undefined ? primaryNote.contentHtml : undefined;
  const patchedStartTime =
    patch.linkedEvent ? (patch.linkedEvent.startTime ?? '') : undefined;
  const patchedEndTime =
    patch.linkedEvent ? (patch.linkedEvent.endTime ?? '') : undefined;
  const shouldMirrorFromNote =
    Boolean(groupId) &&
    (mirroredTitle !== undefined ||
      mirroredContentHtml !== undefined ||
      patchedStartTime !== undefined);

  const touchedNotes: Note[] = [primaryNote];

  const nextNotes = notes.map((n, idx) => {
    if (idx === curIdx) return primaryNote;
    if (n.deleted) return n;

    let working = n;
    let changed = false;

    // Case 1: Source note with syncGroupId -> mirror to sibling standalone notes & embedded date blocks
    if (shouldMirrorFromNote && groupId) {
      if (working.syncGroupId === groupId) {
        const nextLinkedEvent =
          patchedStartTime !== undefined && working.linkedEvent
            ? {
                ...working.linkedEvent,
                startTime: patchedStartTime || working.linkedEvent.startTime,
                endTime: patchedEndTime ?? '',
              }
            : working.linkedEvent;
        const titleDiff = mirroredTitle !== undefined && working.title !== mirroredTitle;
        const bodyDiff =
          mirroredContentHtml !== undefined &&
          normalizeEmptyHtmlForCompare(working.contentHtml) !== normalizeEmptyHtmlForCompare(mirroredContentHtml);
        const timeDiff =
          patchedStartTime !== undefined &&
          Boolean(working.linkedEvent) &&
          (working.linkedEvent!.startTime !== nextLinkedEvent?.startTime ||
            (working.linkedEvent!.endTime || '') !== (nextLinkedEvent?.endTime || ''));
        if (titleDiff || bodyDiff || timeDiff) {
          working = {
            ...working,
            ...(mirroredTitle !== undefined ? { title: mirroredTitle } : {}),
            ...(mirroredContentHtml !== undefined ? { contentHtml: mirroredContentHtml } : {}),
            ...(timeDiff ? { linkedEvent: nextLinkedEvent } : {}),
            updatedAt: bumpTs(working.updatedAt, primaryUpdatedAt),
          };
          changed = true;
        }
      }

      if (hasSyncedDateBlock(working.contentHtml, groupId)) {
        const nextHtml = updateSyncedDateBlockInHtml(working.contentHtml, groupId, {
          title: mirroredTitle,
          innerHtml: mirroredContentHtml,
          startTime: patchedStartTime,
          endTime: patchedEndTime,
          syncUpdatedAt: primaryUpdatedAt,
        });
        if (nextHtml !== null) {
          working = {
            ...working,
            contentHtml: nextHtml,
            updatedAt: bumpTs(working.updatedAt, primaryUpdatedAt),
          };
          changed = true;
        }
      }
    }

    // Case 2: Edited embedded DateSectionBlock(s) -> mirror to ALL matching standalone notes & other blocks
    if (changedEmbeddedBlocks.length > 0) {
      for (const blk of changedEmbeddedBlocks) {
        if (working.syncGroupId === blk.syncGroupId) {
          const titleChanged = working.title !== blk.title;
          const bodyChanged =
            normalizeEmptyHtmlForCompare(working.contentHtml) !== normalizeEmptyHtmlForCompare(blk.innerHtml);
          const timeChanged =
            Boolean(working.linkedEvent && blk.startTime !== undefined) &&
            (working.linkedEvent!.startTime !== (blk.startTime || '') ||
              (working.linkedEvent!.endTime || '') !== (blk.endTime || ''));
          if (titleChanged || bodyChanged || timeChanged) {
            const nextLinkedEvent =
              timeChanged && working.linkedEvent
                ? {
                    ...working.linkedEvent,
                    startTime: blk.startTime || working.linkedEvent.startTime,
                    endTime: blk.startTime ? (blk.endTime || '') : '',
                  }
                : working.linkedEvent;
            working = {
              ...working,
              title: blk.title,
              contentHtml: blk.innerHtml,
              ...(timeChanged ? { linkedEvent: nextLinkedEvent } : {}),
              updatedAt: bumpTs(working.updatedAt, primaryUpdatedAt),
            };
            changed = true;
          }
        }
        if (hasSyncedDateBlock(working.contentHtml, blk.syncGroupId)) {
          const nextHtml = updateSyncedDateBlockInHtml(working.contentHtml, blk.syncGroupId, {
            title: blk.title,
            innerHtml: blk.innerHtml,
            startTime: blk.startTime ?? '',
            endTime: blk.endTime ?? '',
            syncUpdatedAt: primaryUpdatedAt,
          });
          if (nextHtml !== null) {
            working = {
              ...working,
              contentHtml: nextHtml,
              updatedAt: bumpTs(working.updatedAt, primaryUpdatedAt),
            };
            changed = true;
          }
        }
      }
    }

    if (changed) {
      touchedNotes.push(working);
    }
    return working;
  });

  return { nextNotes, touchedNotes, primaryNote };
}

function advanceIsoTimestamp(currentIso: string | undefined, winnerIso: string): string {
  const currentMs = currentIso ? Date.parse(currentIso) : NaN;
  const winnerMs = Date.parse(winnerIso);
  if (Number.isFinite(winnerMs) && (!Number.isFinite(currentMs) || winnerMs > currentMs)) {
    return winnerIso;
  }
  if (Number.isFinite(currentMs)) {
    return new Date(currentMs + 1).toISOString();
  }
  return new Date().toISOString();
}

/**
 * Deterministic post-merge reconciliation for all active sync groups.
 * Ensures that if two copies of a synced note (or a stamped embedded DateSectionBlock)
 * ever diverged across devices/offline edits, the strictly newest timestamp wins cleanly.
 */
export function reconcileSyncedNotes(
  notes: Note[],
  bumpTs?: (...prevs: Array<string | null | undefined>) => string
): { notes: Note[]; changedIds: string[] } {
  interface Winner {
    ts: string;
    title: string;
    contentHtml: string;
    startTime?: string;
    endTime?: string;
  }

  const winners = new Map<string, Winner>();
  const memberCounts = new Map<string, number>();

  const consider = (groupId: string, candidate: Winner) => {
    memberCounts.set(groupId, (memberCounts.get(groupId) || 0) + 1);
    const cur = winners.get(groupId);
    if (!cur || candidate.ts > cur.ts) {
      winners.set(groupId, candidate);
    }
  };

  for (const n of notes) {
    if (n.deleted) continue;
    if (n.syncGroupId) {
      consider(n.syncGroupId, {
        ts: n.updatedAt || '',
        title: n.title,
        contentHtml: n.contentHtml,
        startTime: n.linkedEvent?.startTime,
        endTime: n.linkedEvent?.endTime,
      });
    }
    if (n.contentHtml && n.contentHtml.includes('data-sync-group')) {
      for (const blk of extractSyncedDateBlocks(n.contentHtml)) {
        // Only let an embedded block win if it carries its own per-block sync timestamp
        // (avoids letting unrelated edits outside the block overwrite a standalone note)
        if (blk.syncUpdatedAt) {
          consider(blk.syncGroupId, {
            ts: blk.syncUpdatedAt,
            title: blk.title,
            contentHtml: blk.innerHtml,
            startTime: blk.startTime,
            endTime: blk.endTime,
          });
        } else {
          memberCounts.set(blk.syncGroupId, (memberCounts.get(blk.syncGroupId) || 0) + 1);
        }
      }
    }
  }

  const activeGroups = new Set<string>();
  for (const [gid, count] of memberCounts.entries()) {
    if (count >= 2 && winners.has(gid)) {
      activeGroups.add(gid);
    }
  }
  if (activeGroups.size === 0) {
    return { notes, changedIds: [] };
  }

  const nextTs = (curIso: string | undefined, winIso: string) =>
    bumpTs ? bumpTs(curIso, winIso) : advanceIsoTimestamp(curIso, winIso);

  const changedIds: string[] = [];
  const nextNotes = notes.map((n) => {
    if (n.deleted) return n;
    let working = n;
    let changed = false;

    if (working.syncGroupId && activeGroups.has(working.syncGroupId)) {
      const w = winners.get(working.syncGroupId)!;
      const timeChanged =
        Boolean(working.linkedEvent && w.startTime) &&
        (working.linkedEvent!.startTime !== w.startTime ||
          (working.linkedEvent!.endTime || '') !== (w.endTime || ''));
      const contentChanged =
        working.title !== w.title ||
        normalizeEmptyHtmlForCompare(working.contentHtml) !== normalizeEmptyHtmlForCompare(w.contentHtml);
      if (w.ts > (working.updatedAt || '') && (contentChanged || timeChanged)) {
        const nextLinkedEvent =
          timeChanged && working.linkedEvent
            ? {
                ...working.linkedEvent,
                startTime: w.startTime || working.linkedEvent.startTime,
                endTime: w.endTime || '',
              }
            : working.linkedEvent;
        working = {
          ...working,
          title: w.title,
          contentHtml: w.contentHtml,
          ...(timeChanged ? { linkedEvent: nextLinkedEvent } : {}),
          updatedAt: nextTs(working.updatedAt, w.ts),
        };
        changed = true;
      }
    }

    if (working.contentHtml && working.contentHtml.includes('data-sync-group')) {
      const blocks = extractSyncedDateBlocks(working.contentHtml);
      for (const blk of blocks) {
        if (!activeGroups.has(blk.syncGroupId)) continue;
        const w = winners.get(blk.syncGroupId)!;
        const blkTs = blk.syncUpdatedAt || '';
        const timeDiff =
          w.startTime !== undefined &&
          ((blk.startTime || '') !== (w.startTime || '') ||
            (blk.endTime || '') !== (w.endTime || ''));
        const needsSync =
          w.ts > blkTs &&
          (blk.title !== w.title ||
            normalizeEmptyHtmlForCompare(blk.innerHtml) !==
              normalizeEmptyHtmlForCompare(w.contentHtml) ||
            timeDiff);
        if (needsSync) {
          const updatedHtml = updateSyncedDateBlockInHtml(working.contentHtml, blk.syncGroupId, {
            title: w.title,
            innerHtml: w.contentHtml,
            ...(w.startTime !== undefined ? { startTime: w.startTime, endTime: w.endTime ?? '' } : {}),
            syncUpdatedAt: w.ts,
          });
          if (updatedHtml !== null) {
            working = {
              ...working,
              contentHtml: updatedHtml,
              updatedAt: nextTs(working.updatedAt, w.ts),
            };
            changed = true;
          }
        }
      }
    }

    if (changed) changedIds.push(working.id);
    return working;
  });

  return { notes: nextNotes, changedIds };
}
