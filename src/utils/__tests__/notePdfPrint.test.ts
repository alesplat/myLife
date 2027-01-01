import { describe, expect, it } from 'vitest';
import { buildNotePrintDocument, populateNotePrintPages, printSheetGeometry } from '../notePdfPrint';
import type { Note, Section } from '../../types';

const note: Note = {
  id: 'pdf', sectionId: 's', dateIso: '2027-01-01', title: 'Nota & prova',
  contentHtml: '<p>Testo</p>', createdAt: '', updatedAt: '',
};
const section: Section = {
  id: 's', name: 'Test', color: 'slate', isDefault: false, sortOrder: 1,
  createdAt: '', updatedAt: '',
};

describe('PDF layout from note editor', () => {
  it('scales only as needed to fit the physical A4 sheet', () => {
    const sheets = printSheetGeometry(794, [{ top: 0, height: 1123 }, { top: 1137, height: 1700 }]);
    expect(sheets[0].scale).toBeCloseTo(1, 3);
    expect(sheets[1].scale * sheets[1].height).toBeCloseTo(297 * 96 / 25.4, 5);
    expect(sheets[1].top).toBe(1137);
  });

  it('keeps the original source inert, preserving typography and page breaks without serializing copies', () => {
    const element = document.createElement('div');
    element.className = 'tiptap ProseMirror';
    element.setAttribute('contenteditable', 'true');
    element.innerHTML = '<p>Pagina uno<span class="note-page-break" style="height:220px"></span>Pagina due</p><input type="checkbox"><script>bad()</script>';
    const checkbox = element.querySelector('input')!;
    checkbox.checked = true;
    Object.defineProperty(element, 'offsetWidth', { value: 794 });
    Object.defineProperty(element, 'offsetHeight', { value: 1500 });
    document.body.appendChild(element);
    try {
      const html = buildNotePrintDocument(note, section, {
        element, pages: [{ top: 0, height: 1123 }, { top: 1137, height: 1123 }],
      });
      const doc = new DOMParser().parseFromString(html, 'text/html');
      expect(doc.querySelectorAll('.note-print-sheet')).toHaveLength(2);
      expect(html.match(/Pagina uno/g)).toHaveLength(1);
      expect(html).not.toContain('bad()');
      expect(doc.title).toBe('Nota & prova');
      populateNotePrintPages(doc);
      expect(doc.querySelectorAll('.note-print-document .note-page-break')).toHaveLength(2);
      expect(doc.querySelectorAll('.note-print-document input[checked]')).toHaveLength(2);
      expect(doc.querySelector('.note-print-editor[contenteditable]')).toBeNull();
      expect(doc.querySelector('#note-print-source')).toBeNull();
      expect(element.getAttribute('contenteditable')).toBe('true');
      expect(checkbox.checked).toBe(true);
    } finally { element.remove(); }
  });

  it('copies explicit note typography and accent from the source ancestors', () => {
    const host = document.createElement('div');
    host.style.setProperty('--note-default-p-gap', '12px');
    host.style.setProperty('--note-default-line-height', '1.85');
    host.style.setProperty('--accent', '#123456');
    const element = document.createElement('div');
    element.className = 'tiptap';
    element.textContent = 'Testo';
    host.appendChild(element);
    document.body.appendChild(host);
    try {
      const html = buildNotePrintDocument(note, section, { element });
      expect(html).toContain('--note-default-p-gap:12px');
      expect(html).toContain('--note-default-line-height:1.85');
      expect(html).toContain('--accent:#123456');
    } finally { host.remove(); }
  });

  it('uses the note typography for reflowed exports when no live editor is available', () => {
    const html = buildNotePrintDocument({ ...note, defaultFontSize: 18, defaultLineHeight: '1.85' }, section);
    expect(html).toContain('--note-default-font-size:18px');
    expect(html).toContain('--note-default-line-height:1.85');
    expect(html).toContain('--note-default-p-gap:12px');
    expect(html).toContain('margin:2.54cm');
    expect(html).toContain('<p>Testo</p>');
  });
});
