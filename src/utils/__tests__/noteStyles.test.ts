import { describe, it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { NoteHeading } from '../../extensions/NoteHeadings';
import { NoteStylePresets, NoteTextPreset, editNotePreset } from '../../extensions/NoteStylePresets';
import { FontSize } from '../../extensions/FontSize';
import { getNoteStyles } from '../noteOutline';
import { sanitizeNoteHtml } from '../sanitizeHtml';

const open = (content:string) => new Editor({ extensions:[StarterKit.configure({heading:false}),NoteHeading,NoteTextPreset,NoteStylePresets,FontSize],content });
describe('note-local styles', () => {
  it('updates all instances of a preset and preserves other notes and semantic headings after reload', () => {
    const first = open('<h1>One</h1><p>Paragraph</p><h1>Two</h1><h2>Section</h2>');
    const second = open('<h1>Other note</h1>');
    try {
      const title = getNoteStyles(first.state.doc).find(s=>s.id==='heading-1')!;
      expect(editNotePreset(first,{...title,fontSize:32,color:'#123456',italic:true})).toBe(true);
      expect(getNoteStyles(second.state.doc).find(s=>s.id==='heading-1')?.fontSize).toBe(24);
      const html = sanitizeNoteHtml(first.getHTML());
      expect(html).toContain('data-note-style-presets');
      const reopened = open(html);
      try {
        expect(getNoteStyles(reopened.state.doc).find(s=>s.id==='heading-1')?.fontSize).toBe(32);
        expect(reopened.state.doc.textContent).toBe('OneParagraphTwoSection');
        const sizes:number[]=[];
        reopened.state.doc.descendants(node=>{if(node.type.name==='heading')sizes.push(node.attrs.headingSize);});
        expect(sizes).toEqual([32,32,20]);
        const savedStyle = getNoteStyles(reopened.state.doc).find(s=>s.id==='heading-1')!;
        editNotePreset(reopened,{...savedStyle,fontSize:18,bold:false,italic:false,color:''});
        const updated = new DOMParser().parseFromString(reopened.getHTML(),'text/html');
        for (const h of updated.querySelectorAll('h1')) {
          expect(h.style.fontSize).toBe('18px');
          expect(h.querySelector('span[style*="32px"],strong,em')).toBeNull();
        }
      } finally {reopened.destroy();}
    } finally {first.destroy();second.destroy();}
  });
  it('stores the Texto style without introducing index headings and keeps legacy custom heading appearance', () => {
    const ed = open('<h3 data-heading-style="style-old" data-heading-name="Legacy" style="font-size:29px;font-weight:400">Legacy</h3><p>Regular</p>');
    try {
      expect(ed.getHTML()).toContain('data-heading-style="heading-3"');
      expect(ed.getHTML()).not.toContain('style-old');
      const text = getNoteStyles(ed.state.doc).find(s=>s.id==='text')!;
      editNotePreset(ed,{...text,fontSize:17,bold:true});
      const doc = new DOMParser().parseFromString(ed.getHTML(),'text/html');
      expect(doc.querySelector('h3')?.style.fontSize).toBe('29px');
      expect(doc.querySelector('p')?.style.fontSize).toBe('17px');
      expect(doc.querySelector('p')?.getAttribute('data-heading-style')).toBe('text');
      expect(doc.querySelectorAll('h1,h2,h3,h4,h5').length).toBe(1);
    } finally {ed.destroy();}
  });
  it('keeps presets when all visible content is replaced', () => {
    const ed = open('<p>Before</p>');
    try {
      const text = getNoteStyles(ed.state.doc).find(s=>s.id==='text')!;
      editNotePreset(ed,{...text,fontSize:21});
      ed.commands.selectAll();
      ed.commands.insertContent('<p>After</p>');
      expect(getNoteStyles(ed.state.doc).find(s=>s.id==='text')?.fontSize).toBe(21);
      expect(ed.state.doc.textContent).toBe('After');
      expect(ed.getHTML()).toContain('font-size: 21px');
    } finally {ed.destroy();}
  });

});
