import { describe, it, expect } from 'vitest';
import { numberOutline, normalizeNoteStyleOverrides, expandNoteOutlineHtml } from '../noteOutline';
import { sanitizeNoteHtml } from '../sanitizeHtml';
import { pageViewport } from '../../components/NotePageNavigator';

describe('document navigation and outline', () => {
  it('numbers headings hierarchically and restarts child counters', () => {
    expect(numberOutline([
      { level: 1, text: 'Intro' }, { level: 2, text: 'A' }, { level: 3, text: 'B' },
      { level: 2, text: 'C' }, { level: 1, text: 'Next' }, { level: 2, text: 'D' },
      { level: 3, text: ' ' },
    ]).map(x => x.number)).toEqual(['1','1.1','1.1.1','1.2','2','2.1']);
  });
  it('accepts only built-in overrides without changing their identity or level', () => {
    const input = { id:'heading-2', name:' Capitolo ', level:4, fontSize:90, bold:true, italic:true, color:'red' };
    expect(normalizeNoteStyleOverrides([input,{...input,id:'custom'}]))
      .toEqual([{id:'heading-2',name:'Titolo 2',level:2,fontSize:48,bold:true,italic:true,color:''}]);
  });
  it('preserves heading metadata and hydrates a persisted outline without duplicating text', () => {
    const html = '<h1 data-heading-style="custom" data-heading-name="Capitolo" style="font-size:24px">Capitolo</h1><h2>Sezione</h2><div data-type="note-toc"></div>';
    const sanitized = sanitizeNoteHtml(html);
    expect(sanitized).toContain('data-heading-style="custom"');
    const expanded = expandNoteOutlineHtml(sanitized);
    expect(expanded).toContain('1  Capitolo');
    expect(expanded).toContain('1.1  Sezione');
    expect(expandNoteOutlineHtml(expanded)).toBe(expanded);
  });
  it('scopes a date-box outline to its own headings', () => {
    const html = '<h1>Outside</h1><div data-type="date-section"><h1>Inside</h1><div data-type="note-toc"></div></div>';
    const expanded = expandNoteOutlineHtml(html);
    expect(expanded).toContain('1  Inside');
    expect(expanded).not.toContain('1  Outside');
  });
  it('clips the viewport range independently for each page', () => {
    expect(pageViewport({top:100,height:1000}, 350, 850)).toEqual({top:.25,height:.5});
    expect(pageViewport({top:100,height:1000}, 0, 200)).toEqual({top:0,height:.1});
    expect(pageViewport({top:100,height:1000}, 1100, 1200)).toBeNull();
  });
});
