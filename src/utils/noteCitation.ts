import { format, isValid, parseISO } from 'date-fns';
import { it } from 'date-fns/locale';
import type { Note } from '../types';

export const NOTE_CITATION_HREF_PREFIX = '#mylife-note=';

export function buildNoteCitationHref(noteId: string): string {
  return `${NOTE_CITATION_HREF_PREFIX}${encodeURIComponent(noteId)}`;
}

export function parseNoteCitationHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed.startsWith(NOTE_CITATION_HREF_PREFIX)) return null;
  const rawId = trimmed.slice(NOTE_CITATION_HREF_PREFIX.length);
  if (!rawId) return null;
  try {
    return decodeURIComponent(rawId);
  } catch {
    return rawId;
  }
}

export function isNoteCitationHref(href: string | null | undefined): boolean {
  return parseNoteCitationHref(href) !== null;
}

export function formatCitationShortDate(dateIso: string | undefined | null): string {
  if (!dateIso) return '';
  const d = parseISO(dateIso);
  if (!isValid(d)) return dateIso;
  return format(d, 'd MMM yyyy', { locale: it });
}

/**
 * Formats a concise, readable display label for a cited note or Giornata date box.
 */
export function formatNoteCitationLabel(
  note: Pick<Note, 'title' | 'dateIso' | 'sectionId' | 'linkedEvent'>
): string {
  const rawTitle = (note.title || note.linkedEvent?.title || '').trim();
  if (note.sectionId === 'giornata') {
    const dateLabel = formatCitationShortDate(note.dateIso);
    if (rawTitle && dateLabel) return `${rawTitle} (${dateLabel})`;
    if (rawTitle) return rawTitle;
    return dateLabel ? `Box ${dateLabel}` : 'Box senza titolo';
  }
  return rawTitle || 'Nota senza titolo';
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildNoteCitationHtml(
  note: Pick<Note, 'id' | 'title' | 'dateIso' | 'sectionId' | 'linkedEvent'>,
  customLabel?: string
): string {
  const href = buildNoteCitationHref(note.id);
  const label = (customLabel || formatNoteCitationLabel(note)).trim() || 'Nota';
  return `<a href="${escapeHtmlAttr(href)}" class="note-link note-citation-link">${escapeHtmlAttr(label)}</a>`;
}
