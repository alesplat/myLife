import type { Note } from '../types';
import { normalizeHtmlForEditorCompare, remapDateBlockLinks } from '../utils/dateBlockSync';

export interface NoteSyncBase {
  version: string;
  ancestors: string[];
}

function equivalentContent(a: Note, b: Note): boolean {
  return (
    a.title === b.title &&
    normalizeHtmlForEditorCompare(a.contentHtml) === normalizeHtmlForEditorCompare(b.contentHtml) &&
    Boolean(a.deleted) === Boolean(b.deleted)
  );
}

export function versionOf(note: Note): string {
  return note.updatedAt;
}

export function recordNoteBase(note: Note, previous?: NoteSyncBase): NoteSyncBase {
  const version = versionOf(note);
  if (!previous) return { version, ancestors: [] };
  if (previous.version === version) return previous;
  return { version, ancestors: Array.from(new Set([...previous.ancestors, previous.version])) };
}

export function mergeNoteVersions(
  first: Note,
  second: Note,
  firstBase: NoteSyncBase,
  secondBase: NoteSyncBase
): { note: Note; other?: Note; base: NoteSyncBase } {
  const firstIsNewer = firstBase.ancestors.includes(secondBase.version);
  const secondIsNewer = secondBase.ancestors.includes(firstBase.version);
  const preferFirst = firstIsNewer || (!secondIsNewer && (
    first.updatedAt > second.updatedAt ||
    (first.updatedAt === second.updatedAt && JSON.stringify(first) >= JSON.stringify(second))
  ));
  const [note, other] = preferFirst ? [first, second] : [second, first];
  const base = preferFirst ? firstBase : secondBase;
  if (firstIsNewer || secondIsNewer) return { note, base };
  const joinedBase = {
    version: base.version,
    ancestors: Array.from(new Set([
      ...firstBase.ancestors, ...secondBase.ancestors, firstBase.version, secondBase.version,
    ])).filter((version) => version !== base.version),
  };
  if (equivalentContent(first, second)) return { note, base: joinedBase };
  // Preserve the divergent content as an independent note so linked copies cannot overwrite it.
  const key = `${other.updatedAt}:${other.deleted ? 'deleted' : 'active'}`;
  return {
    note,
    base: joinedBase,
    other: {
      ...other,
      contentHtml: remapDateBlockLinks(other.contentHtml, () => null),
      id: `conflict:${other.id}:${key}`,
      title: `${other.title} (versione in conflitto)`,
      deleted: false,
      deletedAt: null,
      calendarCancelledAt: null,
      syncGroupId: null,
      linkedEvent: null,
      pinned: false,
    },
  };
}

export function recoverNoteAfterRemotePurge(note: Note, environmentId?: string): Note {
  return {
    ...note,
    contentHtml: remapDateBlockLinks(note.contentHtml, () => null),
    id: `recovered:${note.id}:${note.updatedAt}`,
    title: `${note.title} (versione recuperata)`,
    sectionId: 'giornata',
    ...(environmentId || note.environmentId ? { environmentId: environmentId || note.environmentId } : {}),
    linkedEvent: null,
    syncGroupId: null,
    pinned: false,
    deleted: false,
    deletedAt: null,
    calendarCancelledAt: null,
  };
}
