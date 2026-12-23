import { describe, it, expect } from 'vitest';
import {
  EMPTY_TODO_FILTERS,
  NO_BUCKET_FILTER,
  appendChecklistItem,
  collectTodoBuckets,
  composeChecklistItemHtml,
  countChecklistItems,
  extractChecklistItems,
  getEffectiveTodoStatus,
  matchesTodoFilters,
  removeChecklistItem,
  resolveAutoTodoStatusOnEdit,
  setChecklistItemChecked,
  sortTodoNotes,
  splitChecklistItemHtml,
  updateChecklistItemHtml,
  updateChecklistItemText,
} from '../todoChecklist';
import type { Note } from '../../types';

const list = (...items: Array<[string, boolean]>) =>
  `<ul data-type="taskList">${items
    .map(([t, c]) => `<li data-type="taskItem" data-checked="${c}"><label><input type="checkbox"${c ? ' checked="checked"' : ''}></label><div><p>${t}</p></div></li>`)
    .join('')}</ul>`;

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: 'n1',
    sectionId: 'giornata',
    dateIso: '2026-12-21',
    title: 'Box',
    contentHtml: '<p>testo</p>',
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T08:00:00.000Z',
    ...overrides,
  };
}

describe('todoChecklist', () => {
  it('counts checklist items', () => {
    expect(countChecklistItems(list(['a', true], ['b', false]))).toEqual({ total: 2, checked: 1 });
    expect(countChecklistItems('<p>nessuna</p>')).toEqual({ total: 0, checked: 0 });
  });

  it('puts a Giornata box with a checklist in "Da fare" automatically', () => {
    expect(getEffectiveTodoStatus(note({ contentHtml: list(['a', false]) }))).toBe('todo');
    expect(getEffectiveTodoStatus(note())).toBeNull();
    expect(getEffectiveTodoStatus(note({ sectionId: 'sec', contentHtml: list(['a', false]) }))).toBeNull();
  });

  it('respects the explicit column chosen by the user', () => {
    expect(getEffectiveTodoStatus(note({ todoStatus: 'in_progress', contentHtml: list(['a', true]) }))).toBe('in_progress');
  });

  it('auto-moves to "Completate" when every item is checked and reopens when unchecked', () => {
    const open = note({ todoStatus: 'in_progress', contentHtml: list(['a', true], ['b', false]) });
    expect(resolveAutoTodoStatusOnEdit(open, list(['a', true], ['b', true]))).toBe('done');

    const done = note({ todoStatus: 'done', contentHtml: list(['a', true], ['b', true]) });
    expect(resolveAutoTodoStatusOnEdit(done, list(['a', true], ['b', false]))).toBe('in_progress');
    expect(resolveAutoTodoStatusOnEdit(done, list(['a', false], ['b', false]))).toBe('todo');
  });

  it('assigns "Da fare" the first time a checklist is written in Giornata', () => {
    expect(resolveAutoTodoStatusOnEdit(note(), list(['nuova', false]))).toBe('todo');
    expect(resolveAutoTodoStatusOnEdit(note({ sectionId: 'sec' }), list(['x', false]))).toBeUndefined();
  });

  it('toggles and appends checklist items in the HTML', () => {
    const html = list(['a', false], ['b', false]);
    const toggled = setChecklistItemChecked(html, 1, true)!;
    expect(extractChecklistItems(toggled).map((i) => i.checked)).toEqual([false, true]);
    expect(setChecklistItemChecked(toggled, 1, true)).toBeNull();

    const appended = appendChecklistItem(toggled, 'c <x>');
    const items = extractChecklistItems(appended);
    expect(items).toHaveLength(3);
    expect(items[2]).toMatchObject({ text: 'c <x>', checked: false });
    expect(appended).toContain('&lt;x&gt;');
  });

  it('removes a single checklist item and prunes empty taskList', () => {
    const html = list(['prima', false], ['seconda', true]);
    const afterFirst = removeChecklistItem(html, 0)!;
    expect(extractChecklistItems(afterFirst)).toEqual([
      { index: 0, text: 'seconda', html: 'seconda', checked: true },
    ]);
    expect(removeChecklistItem(afterFirst, 5)).toBeNull();

    const afterLast = removeChecklistItem(afterFirst, 0)!;
    expect(extractChecklistItems(afterLast)).toEqual([]);
    expect(afterLast).not.toContain('data-type="taskList"');
  });

  it('filters To-Do boxes by priority and start/due date range', () => {
    const nDefault = note({ dateIso: '2026-12-20', todoDueDate: null, todoPriority: null });
    const nUrgent = note({ dateIso: '2026-12-22', todoDueDate: '2026-12-28', todoPriority: 'urgent' });

    expect(matchesTodoFilters(nDefault, EMPTY_TODO_FILTERS)).toBe(true);
    // Unset priority defaults to 'medium'
    expect(matchesTodoFilters(nDefault, { ...EMPTY_TODO_FILTERS, priorities: ['medium'] })).toBe(true);
    expect(matchesTodoFilters(nDefault, { ...EMPTY_TODO_FILTERS, priorities: ['urgent'] })).toBe(false);
    expect(matchesTodoFilters(nUrgent, { ...EMPTY_TODO_FILTERS, priorities: ['high', 'urgent'] })).toBe(true);

    // Start date range
    expect(
      matchesTodoFilters(nUrgent, { ...EMPTY_TODO_FILTERS, dateField: 'start', dateFrom: '2026-12-21', dateTo: '2026-12-25' })
    ).toBe(true);
    expect(
      matchesTodoFilters(nDefault, { ...EMPTY_TODO_FILTERS, dateField: 'start', dateFrom: '2026-12-21', dateTo: '2026-12-25' })
    ).toBe(false);

    // Due date range excludes boxes without due date
    expect(
      matchesTodoFilters(nDefault, { ...EMPTY_TODO_FILTERS, dateField: 'due', dateFrom: '2026-12-01' })
    ).toBe(false);
    expect(
      matchesTodoFilters(nUrgent, { ...EMPTY_TODO_FILTERS, dateField: 'due', dateFrom: '2026-12-25', dateTo: '2026-12-31' })
    ).toBe(true);
    expect(
      matchesTodoFilters(nUrgent, { ...EMPTY_TODO_FILTERS, dateField: 'due', dateTo: '2026-12-24' })
    ).toBe(false);
  });

  it('collects unique buckets and filters by specific bucket or no-bucket', () => {
    const nNone = note({ id: 'a', todoBucket: null });
    const nCasa = note({ id: 'b', todoBucket: 'Casa' });
    const nCasaLower = note({ id: 'c', todoBucket: 'casa' });
    const nDeleted = note({ id: 'd', todoBucket: 'Eliminato', deleted: true });

    expect(collectTodoBuckets([nNone, nCasa, nCasaLower, nDeleted], ['Progetti', 'casa'])).toEqual([
      'casa',
      'Progetti',
    ]);

    expect(matchesTodoFilters(nCasa, { ...EMPTY_TODO_FILTERS, bucket: 'casa' })).toBe(true);
    expect(matchesTodoFilters(nNone, { ...EMPTY_TODO_FILTERS, bucket: 'casa' })).toBe(false);
    expect(matchesTodoFilters(nNone, { ...EMPTY_TODO_FILTERS, bucket: NO_BUCKET_FILTER })).toBe(true);
    expect(matchesTodoFilters(nCasa, { ...EMPTY_TODO_FILTERS, bucket: NO_BUCKET_FILTER })).toBe(false);
  });

  it('sorts To-Do notes by start date, due date (no-due last), and priority asc/desc', () => {
    const a = note({ id: 'a', dateIso: '2026-12-18', todoDueDate: '2026-12-30', todoPriority: 'low' });
    const b = note({ id: 'b', dateIso: '2026-12-22', todoDueDate: null, todoPriority: 'urgent' });
    const c = note({ id: 'c', dateIso: '2026-12-20', todoDueDate: '2026-12-24', todoPriority: 'high' });

    expect(sortTodoNotes([a, b, c], 'start-desc').map((n) => n.id)).toEqual(['b', 'c', 'a']);
    expect(sortTodoNotes([a, b, c], 'start-asc').map((n) => n.id)).toEqual(['a', 'c', 'b']);
    expect(sortTodoNotes([a, b, c], 'due-asc').map((n) => n.id)).toEqual(['c', 'a', 'b']);
    expect(sortTodoNotes([a, b, c], 'due-desc').map((n) => n.id)).toEqual(['a', 'c', 'b']);
    expect(sortTodoNotes([a, b, c], 'priority-desc').map((n) => n.id)).toEqual(['b', 'c', 'a']);
    expect(sortTodoNotes([a, b, c], 'priority-asc').map((n) => n.id)).toEqual(['a', 'c', 'b']);
  });

  it('updates checklist item text while preserving checked state and ignoring empty/unchanged values', () => {
    const html = list(['Prima voce', false], ['Seconda voce', true]);
    const updated = updateChecklistItemText(html, 1, 'Seconda voce modificata');
    expect(updated).not.toBeNull();
    expect(extractChecklistItems(updated)).toEqual([
      { index: 0, text: 'Prima voce', html: 'Prima voce', checked: false },
      { index: 1, text: 'Seconda voce modificata', html: 'Seconda voce modificata', checked: true },
    ]);
    expect(updateChecklistItemText(html, 0, '   ')).toBeNull();
    expect(updateChecklistItemText(html, 0, 'Prima voce')).toBeNull();
    expect(updateChecklistItemText(html, 99, 'Altro')).toBeNull();
  });

  it('splits, composes, and updates checklist items while preserving and adding note citation links', () => {
    const linkA = '<a href="#mylife-note=n1" class="note-link note-citation-link">Nota A</a>';
    const linkB = '<a href="#mylife-note=n2" class="note-link note-citation-link">Nota B</a>';
    const html = `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p>Controlla ${linkA}</p></div></li></ul>`;

    const parsed = splitChecklistItemHtml(`Controlla ${linkA}`);
    expect(parsed.text).toBe('Controlla');
    expect(parsed.links).toHaveLength(1);
    expect(parsed.links[0].href).toBe('#mylife-note=n1');
    expect(parsed.links[0].label).toBe('Nota A');

    const composed = composeChecklistItemHtml('Rivedi subito', [
      ...parsed.links,
      { href: '#mylife-note=n2', label: 'Nota B', html: linkB },
    ]);
    const updated = updateChecklistItemHtml(html, 0, composed);
    expect(updated).not.toBeNull();
    const extracted = extractChecklistItems(updated);
    expect(extracted[0].html).toContain('#mylife-note=n1');
    expect(extracted[0].html).toContain('#mylife-note=n2');
    expect(extracted[0].text).toContain('Rivedi subito');
  });
});
