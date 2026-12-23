import { describe, it, expect } from 'vitest';
import { sanitizeInlineStyle, sanitizeNoteHtml } from '../sanitizeHtml';
import { markdownToNoteHtml } from '../../services/aiService';
import {
  buildNoteCitationHref,
  buildNoteCitationHtml,
  formatNoteCitationLabel,
  parseNoteCitationHref,
} from '../noteCitation';

describe('sanitizeNoteHtml — XSS protection & TipTap preservation', () => {
  it('strips executable tags, inline event handlers, and javascript: URLs', () => {
    const dirty = [
      '<p onclick="alert(1)">Ciao</p>',
      '<script>window.hacked = true</script>',
      '<iframe></iframe>',
      '<img src="https://example.com/ok.png" onerror="alert(2)" />',
      '<a href="javascript:alert(3)">Link malevolo</a>',
    ].join('');

    const clean = sanitizeNoteHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('<p>Ciao</p>');
    expect(clean).toContain('https://example.com/ok.png');
  });

  it('preserves TipTap task lists, checkboxes, font sizes, tables, and date-section blocks', () => {
    const tiptapHtml = [
      '<p><span style="font-size: 20px; color: #222"><strong>Titolo</strong></span></p>',
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked" /></label><div><p>Fatto</p></div></li></ul>',
      '<input type="text" value="da rimuovere" />',
      '<table><tbody><tr><td colspan="2"><p>Cella</p></td></tr></tbody></table>',
      '<div data-type="date-section" data-date="2026-12-21" data-title="Nota" data-sync-group="g1"><p>Dentro</p></div>',
    ].join('');

    const clean = sanitizeNoteHtml(tiptapHtml);
    expect(clean).toContain('data-type="taskList"');
    expect(clean).toContain('data-type="taskItem"');
    expect(clean).toContain('data-checked="true"');
    expect(clean).toContain('type="checkbox"');
    expect(clean).not.toContain('type="text"');
    expect(clean).toContain('font-size: 20px');
    expect(clean).toContain('colspan="2"');
    expect(clean).toContain('data-sync-group="g1"');
  });

  it('enforces rel="noopener noreferrer" and target="_blank" on safe links', () => {
    const clean = sanitizeNoteHtml('<a href="https://example.com/doc">Apri</a>');
    expect(clean).toContain('href="https://example.com/doc"');
    expect(clean).toContain('rel="noopener noreferrer"');
    expect(clean).toContain('target="_blank"');
  });

  it('preserves internal #mylife-note= citation links without target="_blank"', () => {
    const html = buildNoteCitationHtml({
      id: 'note_123',
      sectionId: 'giornata',
      dateIso: '2026-12-23',
      title: 'Riunione Q4',
      linkedEvent: null,
    });
    const clean = sanitizeNoteHtml(html);
    expect(clean).toContain('href="#mylife-note=note_123"');
    expect(clean).toContain('Riunione Q4');
    expect(clean).not.toContain('target="_blank"');
  });

  it('strips unsafe CSS values like url() and expression() while keeping safe properties', () => {
    const style = sanitizeInlineStyle(
      'font-size: 16px; background: url(https://evil.test/x.png); width: expression(alert(1)); color: red'
    );
    expect(style).toBe('font-size: 16px; color: red');
  });
});

describe('noteCitation helpers', () => {
  it('builds and parses internal note citation hrefs and labels', () => {
    const href = buildNoteCitationHref('note:abc/123');
    expect(href).toBe('#mylife-note=note%3Aabc%2F123');
    expect(parseNoteCitationHref(href)).toBe('note:abc/123');
    expect(parseNoteCitationHref('https://example.com')).toBeNull();

    expect(
      formatNoteCitationLabel({
        sectionId: 'giornata',
        dateIso: '2026-12-23',
        title: 'Sprint',
        linkedEvent: null,
      })
    ).toBe('Sprint (23 dic 2026)');

    expect(
      formatNoteCitationLabel({
        sectionId: 'sec_custom',
        dateIso: '2026-12-23',
        title: 'Architettura',
        linkedEvent: null,
      })
    ).toBe('Architettura');
  });
});

describe('markdownToNoteHtml — TipTap-compatible AI output', () => {
  it('renders Markdown headings as TipTap-compatible styled paragraphs instead of raw h1-h3', () => {
    const html = markdownToNoteHtml('# Titolo principale\n\n## Sottotitolo\n\n### Sezione');
    expect(html).not.toContain('<h1');
    expect(html).not.toContain('<h2');
    expect(html).not.toContain('<h3');
    expect(html).toContain('font-size: 18px');
    expect(html).toContain('<strong>Titolo principale</strong>');
    expect(html).toContain('font-size: 16px');
    expect(html).toContain('<strong>Sottotitolo</strong>');
    expect(html).toContain('font-size: 15px');
    expect(html).toContain('<strong>Sezione</strong>');
  });

  it('converts Markdown checklists into TipTap taskList/taskItem markup', () => {
    const html = markdownToNoteHtml('- [ ] Da fare\n- [x] Completato');
    expect(html).toContain('<ul data-type="taskList">');
    expect(html).toContain('data-type="taskItem" data-checked="false"');
    expect(html).toContain('data-type="taskItem" data-checked="true"');
    expect(html).toContain('Da fare');
    expect(html).toContain('Completato');
  });

  it('handles inline formatting (bold, italic, inline code) and bullet lists', () => {
    const html = markdownToNoteHtml('- **Importante** e *corsivo* con `codice`');
    expect(html).toContain('<ul>');
    expect(html).toContain('<strong>Importante</strong>');
    expect(html).toContain('<em>corsivo</em>');
    expect(html).toContain('<code>codice</code>');
  });
});
