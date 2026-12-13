import { createContext, useEffect, useState } from 'react';
import type { Note, Section } from '../types';

export interface DateBlockAppSnapshot {
  sections: Section[];
  notes: Note[];
  activeSectionId: string;
  activeNoteId: string | null;
  canTransferBetweenEnvironments: boolean;
  onShowNoteHistory?: (noteId: string) => void;
}

let currentSnapshot: DateBlockAppSnapshot = {
  sections: [],
  notes: [],
  activeSectionId: 'giornata',
  activeNoteId: null,
  canTransferBetweenEnvironments: false,
};

const listeners = new Set<() => void>();

export function publishDateBlockContext(next: DateBlockAppSnapshot): void {
  currentSnapshot = next;
  listeners.forEach((fn) => fn());
}

export function useDateBlockContext(): DateBlockAppSnapshot {
  const [snap, setSnap] = useState<DateBlockAppSnapshot>(currentSnapshot);
  useEffect(() => {
    const onChange = () => setSnap(currentSnapshot);
    listeners.add(onChange);
    setSnap(currentSnapshot);
    return () => {
      listeners.delete(onChange);
    };
  }, []);
  return snap;
}

export const NoteTypographyContext = createContext({
  noteId: null as string | null,
  fontSize: 13,
  fontFamily: 'default',
  lineHeight: '1.2',
});
