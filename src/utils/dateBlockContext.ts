import { createContext, useEffect, useRef, useState } from 'react';
import { buildSyncGroupIndex } from '../components/SyncedCopiesBadge';
import type { Note, Section } from '../types';

export interface DateBlockAppSnapshot {
  sections: Section[];
  notes: Note[];
  syncGroupIndex?: Map<string, Note[]>;
  activeSectionId: string;
  activeNoteId: string | null;
  canTransferBetweenEnvironments: boolean;
  onShowNoteHistory?: (noteId: string) => void;
}

const EMPTY_SYNC_GROUP_INDEX = new Map<string, Note[]>();

let currentSnapshot: DateBlockAppSnapshot = {
  sections: [],
  notes: [],
  syncGroupIndex: EMPTY_SYNC_GROUP_INDEX,
  activeSectionId: 'giornata',
  activeNoteId: null,
  canTransferBetweenEnvironments: false,
};

const listeners = new Set<() => void>();

export function publishDateBlockContext(next: DateBlockAppSnapshot): void {
  const syncGroupIndex = next.syncGroupIndex ?? buildSyncGroupIndex(next.notes);
  currentSnapshot = { ...next, syncGroupIndex };
  listeners.forEach((fn) => fn());
}

function getSyncedSiblingsSignature(
  snap: DateBlockAppSnapshot,
  syncGroupId: string | null
): string {
  if (!syncGroupId) return '';
  const list = snap.syncGroupIndex?.get(syncGroupId);
  if (!list || list.length === 0) return '';
  let sig = '';
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (n.deleted || n.id === snap.activeNoteId) continue;
    sig += `${n.id}:${n.sectionId}:${n.dateIso}:${n.title}|`;
  }
  return sig;
}

export function useDateBlockContext(options?: {
  syncGroupId?: string | null;
  needsLiveLists?: boolean;
}): DateBlockAppSnapshot {
  const syncGroupId = options?.syncGroupId ?? null;
  const needsLiveLists = options?.needsLiveLists ?? true;
  const optsRef = useRef({ syncGroupId, needsLiveLists });
  optsRef.current = { syncGroupId, needsLiveLists };

  const [snap, setSnap] = useState<DateBlockAppSnapshot>(currentSnapshot);
  const lastSnapRef = useRef<DateBlockAppSnapshot>(currentSnapshot);

  useEffect(() => {
    const maybeUpdate = () => {
      const next = currentSnapshot;
      const prev = lastSnapRef.current;
      if (next === prev) return;
      const { syncGroupId: gid, needsLiveLists: live } = optsRef.current;
      const relevantChanged =
        live ||
        prev.sections !== next.sections ||
        prev.activeSectionId !== next.activeSectionId ||
        prev.activeNoteId !== next.activeNoteId ||
        prev.canTransferBetweenEnvironments !== next.canTransferBetweenEnvironments ||
        prev.onShowNoteHistory !== next.onShowNoteHistory ||
        (gid !== null &&
          getSyncedSiblingsSignature(prev, gid) !== getSyncedSiblingsSignature(next, gid));
      if (!relevantChanged) return;
      lastSnapRef.current = next;
      setSnap(next);
    };

    listeners.add(maybeUpdate);
    maybeUpdate();
    return () => {
      listeners.delete(maybeUpdate);
    };
  }, []);

  useEffect(() => {
    if (needsLiveLists && lastSnapRef.current !== currentSnapshot) {
      lastSnapRef.current = currentSnapshot;
      setSnap(currentSnapshot);
    }
  }, [needsLiveLists, syncGroupId]);

  return snap;
}

export const NoteTypographyContext = createContext({
  noteId: null as string | null,
  fontSize: 13,
  fontFamily: 'default',
  lineHeight: '1.2',
});
