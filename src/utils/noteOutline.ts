import type { Node as PMNode } from '@tiptap/pm/model';

export type HeadingLevel = 1 | 2 | 3 | 4 | 5;
export type NoteLayoutMode = 'document' | 'note';

export interface NoteHeadingStyle {
  id: string;
  name: string;
  level: HeadingLevel;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  color: string;
}

export const DEFAULT_HEADING_STYLES: readonly NoteHeadingStyle[] = [
  { id: 'heading-1', name: 'Titolo 1', level: 1, fontSize: 24, bold: true, italic: false, color: '' },
  { id: 'heading-2', name: 'Titolo 2', level: 2, fontSize: 20, bold: true, italic: false, color: '' },
  { id: 'heading-3', name: 'Titolo 3', level: 3, fontSize: 18, bold: true, italic: false, color: '' },
  { id: 'heading-4', name: 'Titolo 4', level: 4, fontSize: 16, bold: true, italic: false, color: '' },
  { id: 'heading-5', name: 'Titolo 5', level: 5, fontSize: 14, bold: true, italic: false, color: '' },
];

export interface NoteTextStyle extends Omit<NoteHeadingStyle, 'level'> { level: 0 }
export type NotePresetStyle = NoteHeadingStyle | NoteTextStyle;

export function defaultNoteStyles(baseFontSize = 13): NotePresetStyle[] {
  return [{ id: 'text', name: 'Testo', level: 0, fontSize: baseFontSize, bold: false, italic: false, color: '' }, ...DEFAULT_HEADING_STYLES];
}

/** Persist only overrides of built-in styles, never arbitrary names or levels. */
export function normalizeNoteStyleOverrides(value: unknown): NotePresetStyle[] {
  if (!Array.isArray(value)) return [];
  const result = new Map<string, NotePresetStyle>();
  const defaults = defaultNoteStyles();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const style = raw as Partial<NotePresetStyle>;
    const preset = defaults.find(item => item.id === style.id);
    if (!preset || typeof style.fontSize !== 'number' || !Number.isFinite(style.fontSize)) continue;
    result.set(preset.id, {
      ...preset, fontSize: Math.min(48, Math.max(10, Math.round(style.fontSize))),
      bold: style.bold === true, italic: style.italic === true,
      color: typeof style.color === 'string' && /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : '',
    });
  }
  return [...result.values()];
}

export function readNoteStyleOverrides(doc: PMNode): NotePresetStyle[] {
  let overrides: NotePresetStyle[] = [];
  doc.forEach(node => {
    if (node.type.name === 'noteStylePresets' && !overrides.length) overrides = normalizeNoteStyleOverrides(node.attrs.presets);
  });
  return overrides;
}

export function getNoteStyles(doc: PMNode, baseFontSize = 13): NotePresetStyle[] {
  const overrides = readNoteStyleOverrides(doc);
  return defaultNoteStyles(baseFontSize).map(style => overrides.find(item => item.id === style.id) ?? style);
}

export interface OutlineHeading {
  level: HeadingLevel;
  text: string;
  pos?: number;
}
export interface OutlineEntry extends OutlineHeading { number: string }

/** Hierarchical numbering; missing ancestors are represented by 1. */
export function numberOutline(headings: readonly OutlineHeading[]): OutlineEntry[] {
  const counts = [0, 0, 0, 0, 0];
  return headings.filter(h => h.text.trim()).map(heading => {
    const index = heading.level - 1;
    for (let i = 0; i < index; i++) if (!counts[i]) counts[i] = 1;
    counts[index]++;
    counts.fill(0, index + 1);
    return { ...heading, number: counts.slice(0, index + 1).join('.') };
  });
}

/** A TOC within a date box describes that box; a note TOC describes the whole note. */
export function getDocumentOutline(doc: PMNode, tocPosition?: number): OutlineEntry[] {
  let scope = doc;
  let offset = 0;
  if (typeof tocPosition === 'number' && tocPosition >= 0 && tocPosition <= doc.content.size) {
    const resolved = doc.resolve(tocPosition);
    for (let depth = resolved.depth; depth > 0; depth--) {
      if (resolved.node(depth).type.name === 'dateSectionBlock') {
        scope = resolved.node(depth);
        offset = resolved.start(depth);
        break;
      }
    }
  }
  const headings: OutlineHeading[] = [];
  scope.descendants((node, pos) => {
    if (node.type.name === 'noteTableOfContents') return false;
    if (node.type.name === 'heading') {
      headings.push({ level: Math.min(5, Math.max(1, Number(node.attrs.level) || 1)) as HeadingLevel, text: node.textContent, pos: offset + pos });
      return false;
    }
  });
  return numberOutline(headings);
}

/** Static previews and exports hydrate the lightweight TOC marker from the same
 * saved headings. The generated list is never written back to the note. */
export function expandNoteOutlineHtml(html: string): string {
  if (!html.includes('note-toc')) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const toc of doc.querySelectorAll<HTMLElement>('[data-type="note-toc"]')) {
    const scope = toc.closest('[data-type="date-section"]') || doc.body;
    const headings = Array.from(scope.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5'))
      .filter(el => !el.closest('[data-type="note-toc"]'))
      .map(el => ({ level: Number(el.tagName.slice(1)) as HeadingLevel, text: el.textContent || '' }));
    toc.replaceChildren();
    toc.className = 'note-toc';
    const title = doc.createElement('div');
    title.className = 'note-toc-title';
    title.textContent = 'Indice';
    toc.append(title);
    for (const item of numberOutline(headings)) {
      const row = doc.createElement('p');
      row.className = 'note-toc-row';
      row.style.marginLeft = `${(item.level - 1) * 16}px`;
      row.textContent = `${item.number}  ${item.text}`;
      toc.append(row);
    }
    if (!headings.some(item => item.text.trim())) {
      const empty = doc.createElement('p');
      empty.className = 'note-toc-empty';
      empty.textContent = 'Aggiungi titoli per compilare l’indice.';
      toc.append(empty);
    }
  }
  return doc.body.innerHTML;
}
