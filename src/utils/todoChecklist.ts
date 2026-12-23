import type { Note, TodoPriority, TodoStatus } from '../types';

export interface ChecklistCounts {
  total: number;
  checked: number;
}

export const DEFAULT_TODO_CHECKLIST_HTML =
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p></p></div></li></ul>';

export const DEFAULT_TODO_PRIORITY: TodoPriority = 'medium';

export const TODO_PRIORITY_ORDER: TodoPriority[] = ['low', 'medium', 'high', 'urgent'];

export const TODO_PRIORITY_META: Record<
  TodoPriority,
  { id: TodoPriority; label: string }
> = {
  low: { id: 'low', label: 'Basso' },
  medium: { id: 'medium', label: 'Medio' },
  high: { id: 'high', label: 'Importante' },
  urgent: { id: 'urgent', label: 'Urgente' },
};

export const TODO_STATUS_META: Record<
  TodoStatus,
  { id: TodoStatus; label: string; shortLabel: string; emptyHint: string }
> = {
  todo: {
    id: 'todo',
    label: 'Da fare',
    shortLabel: 'Da fare',
    emptyHint: 'Le checklist scritte in Giornata appaiono qui in automatico.',
  },
  in_progress: {
    id: 'in_progress',
    label: 'In corso',
    shortLabel: 'In corso',
    emptyHint: 'Trascina qui un box data o creane uno nuovo per tracciare i lavori in corso.',
  },
  done: {
    id: 'done',
    label: 'Completate',
    shortLabel: 'Completate',
    emptyHint: 'Quando tutte le checklist di un box sono spuntate, arriva qui in automatico.',
  },
};

export const TODO_STATUS_ORDER: TodoStatus[] = ['todo', 'in_progress', 'done'];

/**
 * Counts TipTap taskItem checkboxes inside a note's HTML.
 * Fast-paths notes that don't contain taskItem markup.
 */
export function countChecklistItems(html: string | undefined | null): ChecklistCounts {
  if (!html || !html.includes('taskItem')) {
    return { total: 0, checked: 0 };
  }

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const items = doc.body.querySelectorAll('li[data-type="taskItem"]');
    let checked = 0;
    items.forEach((item) => {
      if ((item.getAttribute('data-checked') || '').toLowerCase() === 'true') {
        checked += 1;
      }
    });
    return { total: items.length, checked };
  }

  // Fallback regex for non-DOM environments
  const matches = html.match(/<li\b[^>]*data-type=["']taskItem["'][^>]*>/gi) || [];
  let checked = 0;
  for (const tag of matches) {
    if (/data-checked=["']true["']/i.test(tag)) checked += 1;
  }
  return { total: matches.length, checked };
}

export function hasChecklistItems(html: string | undefined | null): boolean {
  return countChecklistItems(html).total > 0;
}

/**
 * Determines which To-Do column a note belongs to, or null if it is not a To-Do box.
 * - Any Giornata date-box with at least one checklist item automatically appears in To-Do.
 * - Any note with an explicit `todoStatus` also appears in To-Do (even before adding items).
 * - If all checklist items in a box are checked, it automatically resolves to 'done'.
 */
export function getEffectiveTodoStatus(note: Note): TodoStatus | null {
  if (note.deleted) return null;
  const counts = countChecklistItems(note.contentHtml);
  const explicit = note.todoStatus ?? null;

  if (explicit) {
    return explicit;
  }

  if (note.sectionId === 'giornata' && counts.total > 0) {
    return counts.checked === counts.total ? 'done' : 'todo';
  }

  return null;
}

/**
 * Computes an automatic `todoStatus` update when a note's HTML changes.
 * Returns the new `TodoStatus` if an automatic transition should occur, or `undefined` otherwise.
 */
export function resolveAutoTodoStatusOnEdit(
  note: Pick<Note, 'sectionId' | 'contentHtml' | 'todoStatus'>,
  nextHtml: string
): TodoStatus | undefined {
  const isTracked = note.sectionId === 'giornata' || Boolean(note.todoStatus);
  if (!isTracked) return undefined;

  const prev = countChecklistItems(note.contentHtml);
  const next = countChecklistItems(nextHtml);

  if (next.total === 0) {
    return undefined;
  }

  // All checklist items checked -> automatically move to 'done'
  if (next.checked === next.total) {
    return note.todoStatus === 'done' ? undefined : 'done';
  }

  // Some items are unchecked:
  // 1) First time a checklist is added to a Giornata box -> automatically place in 'todo'
  if (!note.todoStatus) {
    return 'todo';
  }

  // 2) Box was in 'done' and user unchecked an item or added a new unchecked item -> reopen
  if (
    note.todoStatus === 'done' &&
    (prev.checked !== next.checked || prev.total !== next.total)
  ) {
    return next.checked > 0 ? 'in_progress' : 'todo';
  }

  return undefined;
}

export interface ChecklistItemInfo {
  index: number;
  text: string;
  html?: string;
  checked: boolean;
}

function parseBody(html: string): HTMLElement | null {
  if (typeof DOMParser === 'undefined') return null;
  return new DOMParser().parseFromString(html || '', 'text/html').body;
}

/** Lists every TipTap taskItem (text + html + checked) in document order. */
export function extractChecklistItems(html: string | undefined | null): ChecklistItemInfo[] {
  if (!html || !html.includes('taskItem')) return [];
  const body = parseBody(html);
  if (!body) return [];
  const result: ChecklistItemInfo[] = [];
  body.querySelectorAll('li[data-type="taskItem"]').forEach((li, index) => {
    const content = li.querySelector(':scope > div') || li;
    // Ignore nested sub-lists when reading the item label
    const clone = content.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('ul, ol, label').forEach((n) => n.remove());
    const p = clone.querySelector('p');
    const itemHtml = (p ? p.innerHTML : clone.innerHTML).trim();
    result.push({
      index,
      text: (clone.textContent || '').trim(),
      html: itemHtml,
      checked: (li.getAttribute('data-checked') || '').toLowerCase() === 'true',
    });
  });
  return result;
}

/** Toggles (or sets) the checked state of the n-th taskItem. Returns null if nothing changed. */
export function setChecklistItemChecked(
  html: string,
  index: number,
  checked: boolean
): string | null {
  const body = parseBody(html);
  if (!body) return null;
  const items = body.querySelectorAll('li[data-type="taskItem"]');
  const li = items[index];
  if (!li) return null;
  const current = (li.getAttribute('data-checked') || '').toLowerCase() === 'true';
  if (current === checked) return null;
  li.setAttribute('data-checked', checked ? 'true' : 'false');
  const input = li.querySelector(':scope > label input[type="checkbox"]');
  if (input) {
    if (checked) input.setAttribute('checked', 'checked');
    else input.removeAttribute('checked');
  }
  return body.innerHTML;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Appends a new unchecked item with pre-sanitized inner HTML to the last checklist (or creates one). */
export function appendChecklistHtmlItem(html: string, innerHtml: string): string {
  const itemHtml = `<li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>${innerHtml}</p></div></li>`;
  const body = parseBody(html);
  if (!body) {
    return `${html || ''}<ul data-type="taskList">${itemHtml}</ul>`;
  }
  const lists = body.querySelectorAll('ul[data-type="taskList"]');
  const last = lists[lists.length - 1];
  if (last) {
    // Replace a single empty placeholder item instead of keeping it
    const only = last.querySelectorAll(':scope > li[data-type="taskItem"]');
    if (only.length === 1 && !(only[0].textContent || '').trim()) {
      only[0].remove();
    }
    last.insertAdjacentHTML('beforeend', itemHtml);
  } else {
    const onlyEmptyP =
      body.childNodes.length === 1 &&
      body.firstElementChild?.tagName === 'P' &&
      !(body.firstElementChild.textContent || '').trim();
    if (onlyEmptyP || !body.innerHTML.trim()) body.innerHTML = '';
    body.insertAdjacentHTML('beforeend', `<ul data-type="taskList">${itemHtml}</ul>`);
  }
  return body.innerHTML;
}

/** Appends a new unchecked item to the last checklist (or creates one). */
export function appendChecklistItem(html: string, text: string): string {
  return appendChecklistHtmlItem(html, escapeHtml(text.trim()));
}

/** Removes the n-th taskItem from the HTML, pruning an empty parent taskList. Returns null if not found. */
export function removeChecklistItem(html: string, index: number): string | null {
  const body = parseBody(html);
  if (!body) return null;
  const items = body.querySelectorAll('li[data-type="taskItem"]');
  const li = items[index];
  if (!li) return null;
  const parentList = li.parentElement;
  li.remove();
  if (
    parentList &&
    parentList.tagName === 'UL' &&
    parentList.getAttribute('data-type') === 'taskList' &&
    parentList.querySelectorAll('li').length === 0
  ) {
    parentList.remove();
  }
  return body.innerHTML.trim() ? body.innerHTML : '<p></p>';
}

/** Updates the text of the n-th taskItem while preserving checked state and nested sub-lists. Returns null if unchanged or not found. */
export function updateChecklistItemText(
  html: string,
  index: number,
  newText: string
): string | null {
  const trimmed = newText.trim();
  if (!trimmed) return null;
  const body = parseBody(html);
  if (!body) return null;
  const items = body.querySelectorAll('li[data-type="taskItem"]');
  const li = items[index];
  if (!li) return null;

  let content = li.querySelector(':scope > div') as HTMLElement | null;
  if (!content) {
    content = body.ownerDocument.createElement('div');
    li.appendChild(content);
  }
  const existingP = content.querySelector(':scope > p');
  const currentText = (existingP ? existingP.textContent : content.textContent || '')?.trim() || '';
  if (currentText === trimmed) return null;

  if (existingP) {
    existingP.textContent = trimmed;
  } else {
    const p = body.ownerDocument.createElement('p');
    p.textContent = trimmed;
    Array.from(content.childNodes).forEach((node) => {
      if (
        node.nodeType === Node.TEXT_NODE ||
        (node.nodeType === Node.ELEMENT_NODE &&
          (node as Element).tagName !== 'UL' &&
          (node as Element).tagName !== 'OL')
      ) {
        node.remove();
      }
    });
    content.insertBefore(p, content.firstChild);
  }
  return body.innerHTML;
}

export interface ChecklistLinkToken {
  href: string;
  label: string;
  html: string;
}

/**
 * Splits a checklist item's inner HTML into plain editable text plus preserved anchor links
 * (e.g. internal note/date-box citations `#mylife-note=...`).
 */
export function splitChecklistItemHtml(itemHtml: string): {
  text: string;
  links: ChecklistLinkToken[];
} {
  if (!itemHtml || !itemHtml.includes('<a')) {
    const body = parseBody(itemHtml || '');
    return { text: (body?.textContent || '').replace(/\u00a0/g, ' ').trim(), links: [] };
  }
  const body = parseBody(itemHtml);
  if (!body) return { text: '', links: [] };
  const links: ChecklistLinkToken[] = [];
  body.querySelectorAll('a[href]').forEach((a) => {
    const href = (a.getAttribute('href') || '').trim();
    const label = (a.textContent || '').replace(/\u00a0/g, ' ').trim() || href;
    if (href) {
      links.push({ href, label, html: a.outerHTML });
    }
    a.remove();
  });
  const text = (body.textContent || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { text, links };
}

/** Combines plain text and preserved/added anchor HTML into a single checklist item inner HTML string. */
export function composeChecklistItemHtml(
  text: string,
  links: ChecklistLinkToken[]
): string {
  const parts: string[] = [];
  const trimmed = text.trim();
  if (trimmed) parts.push(escapeHtml(trimmed));
  for (const link of links) {
    if (link.html.trim()) parts.push(link.html.trim());
  }
  return parts.join(' ');
}

/** Updates the inner HTML of the n-th taskItem while preserving checked state and nested sub-lists. */
export function updateChecklistItemHtml(
  html: string,
  index: number,
  innerHtml: string
): string | null {
  const trimmed = innerHtml.trim();
  if (!trimmed) return null;
  const body = parseBody(html);
  if (!body) return null;
  const items = body.querySelectorAll('li[data-type="taskItem"]');
  const li = items[index];
  if (!li) return null;

  let content = li.querySelector(':scope > div') as HTMLElement | null;
  if (!content) {
    content = body.ownerDocument.createElement('div');
    li.appendChild(content);
  }
  const existingP = content.querySelector(':scope > p');
  const currentInner = (existingP ? existingP.innerHTML : content.innerHTML).trim();
  if (currentInner === trimmed) return null;

  if (existingP) {
    existingP.innerHTML = trimmed;
  } else {
    const p = body.ownerDocument.createElement('p');
    p.innerHTML = trimmed;
    Array.from(content.childNodes).forEach((node) => {
      if (
        node.nodeType === Node.TEXT_NODE ||
        (node.nodeType === Node.ELEMENT_NODE &&
          (node as Element).tagName !== 'UL' &&
          (node as Element).tagName !== 'OL')
      ) {
        node.remove();
      }
    });
    content.insertBefore(p, content.firstChild);
  }
  return body.innerHTML;
}

export type TodoDateFilterField = 'start' | 'due';

export const NO_BUCKET_FILTER = '__none__';

export interface TodoFilters {
  priorities: TodoPriority[];
  dateField: TodoDateFilterField;
  dateFrom: string | null;
  dateTo: string | null;
  /** null = all buckets, NO_BUCKET_FILTER = only without bucket, otherwise exact bucket name */
  bucket?: string | null;
}

export const EMPTY_TODO_FILTERS: TodoFilters = {
  priorities: [],
  dateField: 'start',
  dateFrom: null,
  dateTo: null,
  bucket: null,
};

export function normalizeBucketName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  return trimmed ? trimmed.slice(0, 48) : null;
}

export function collectTodoBuckets(
  notes: Array<Pick<Note, 'todoBucket' | 'deleted'>>,
  savedBuckets?: string[] | null
): string[] {
  const map = new Map<string, string>();
  const add = (raw: string | null | undefined) => {
    const clean = normalizeBucketName(raw);
    if (!clean) return;
    const key = clean.toLocaleLowerCase('it');
    if (!map.has(key)) map.set(key, clean);
  };
  for (const b of savedBuckets || []) add(b);
  for (const n of notes) {
    if (!n.deleted) add(n.todoBucket);
  }
  return Array.from(map.values()).sort((a, b) =>
    a.localeCompare(b, 'it', { sensitivity: 'base' })
  );
}

export function hasActiveTodoFilters(filters: TodoFilters): boolean {
  return (
    filters.priorities.length > 0 ||
    Boolean(filters.dateFrom) ||
    Boolean(filters.dateTo)
  );
}

/**
 * Checks whether a To-Do note matches active priority, date-range, and bucket filters.
 */
export function matchesTodoFilters(
  note: Pick<Note, 'dateIso' | 'todoDueDate' | 'todoPriority' | 'todoBucket'>,
  filters: TodoFilters
): boolean {
  if (filters.bucket) {
    const noteBucket = normalizeBucketName(note.todoBucket);
    if (filters.bucket === NO_BUCKET_FILTER) {
      if (noteBucket !== null) return false;
    } else if (!noteBucket || noteBucket.toLocaleLowerCase('it') !== filters.bucket.toLocaleLowerCase('it')) {
      return false;
    }
  }

  if (filters.priorities.length > 0) {
    const prio: TodoPriority = note.todoPriority || DEFAULT_TODO_PRIORITY;
    if (!filters.priorities.includes(prio)) return false;
  }

  if (filters.dateFrom || filters.dateTo) {
    const target = filters.dateField === 'due' ? (note.todoDueDate || null) : (note.dateIso || null);
    if (!target) return false;
    if (filters.dateFrom && target < filters.dateFrom) return false;
    if (filters.dateTo && target > filters.dateTo) return false;
  }

  return true;
}

export type TodoSortMode =
  | 'start-desc'
  | 'start-asc'
  | 'due-asc'
  | 'due-desc'
  | 'priority-desc'
  | 'priority-asc';

export const DEFAULT_TODO_SORT_MODE: TodoSortMode = 'start-desc';

const PRIORITY_WEIGHT: Record<TodoPriority, number> = {
  low: 0,
  medium: 1,
  high: 2,
  urgent: 3,
};

/**
 * Sorts To-Do notes by start date, due date (notes without due date always last),
 * or priority (urgent <-> low), in ascending or descending order.
 */
export function sortTodoNotes(list: Note[], mode: TodoSortMode): Note[] {
  return [...list].sort((a, b) => {
    if (mode === 'start-asc') {
      return a.dateIso.localeCompare(b.dateIso) || a.updatedAt.localeCompare(b.updatedAt);
    }
    if (mode === 'due-asc' || mode === 'due-desc') {
      const aDue = a.todoDueDate || '';
      const bDue = b.todoDueDate || '';
      if (aDue && !bDue) return -1;
      if (!aDue && bDue) return 1;
      if (aDue && bDue && aDue !== bDue) {
        return mode === 'due-asc' ? aDue.localeCompare(bDue) : bDue.localeCompare(aDue);
      }
      return b.dateIso.localeCompare(a.dateIso) || b.updatedAt.localeCompare(a.updatedAt);
    }
    if (mode === 'priority-desc' || mode === 'priority-asc') {
      const aW = PRIORITY_WEIGHT[a.todoPriority || DEFAULT_TODO_PRIORITY];
      const bW = PRIORITY_WEIGHT[b.todoPriority || DEFAULT_TODO_PRIORITY];
      if (aW !== bW) {
        return mode === 'priority-desc' ? bW - aW : aW - bW;
      }
      return b.dateIso.localeCompare(a.dateIso) || b.updatedAt.localeCompare(a.updatedAt);
    }
    // default 'start-desc'
    return b.dateIso.localeCompare(a.dateIso) || b.updatedAt.localeCompare(a.updatedAt);
  });
}
