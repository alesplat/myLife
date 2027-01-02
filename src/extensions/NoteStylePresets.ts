import { Node, Extension, type Editor } from '@tiptap/core';
import { Plugin, type Transaction } from '@tiptap/pm/state';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { isHistoryTransaction } from '@tiptap/pm/history';
import { normalizeNoteStyleOverrides, readNoteStyleOverrides, type NotePresetStyle } from '../utils/noteOutline';

/** Invisible, content-synchronized metadata. It is not a paragraph, heading,
 * index entry, or a separately saved user-facing object. */
export const NoteStylePresets = Node.create({
  name: 'noteStylePresets',
  group: 'block',
  atom: true,
  selectable: false,
  addAttributes() {
    return { presets: { default: [], rendered: false, parseHTML: el => {
      try { return normalizeNoteStyleOverrides(JSON.parse(el.getAttribute('data-note-style-presets') || '[]')); }
      catch { return []; }
    } } };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        transformPasted(slice) {
          const strip = (fragment: Fragment): Fragment => {
            const nodes: PMNode[] = [];
            fragment.forEach(node => {
              if (node.type.name !== 'noteStylePresets') nodes.push(node.isLeaf ? node : node.copy(strip(node.content)));
            });
            return Fragment.fromArray(nodes);
          };
          const content = strip(slice.content);
          if (content.eq(slice.content)) return slice;
          const maxOpen = Slice.maxOpen(content);
          return new Slice(content, Math.min(slice.openStart, maxOpen.openStart), Math.min(slice.openEnd, maxOpen.openEnd));
        },
      },
      appendTransaction(transactions, previous, state) {
        if (!transactions.some(tr => tr.docChanged)) return null;
        const tr = state.tr;
        let overrides = readNoteStyleOverrides(state.doc);
        // Selecting/replacing all visible text must not remove note-local styles.
        // Respect explicit history operations and synchronized content replacement.
        const old = readNoteStyleOverrides(previous.doc);
        if (!overrides.length && old.length &&
            !transactions.some(tx => isHistoryTransaction(tx) || tx.getMeta('preventUpdate') || tx.getMeta('addToHistory') === false)) {
          tr.insert(0, state.schema.nodes.noteStylePresets.create({ presets: old }));
          overrides = old;
        }
        const text = overrides.find(style => style.id === 'text');
        if (!text) return tr.docChanged ? tr : null;
        state.doc.descendants((node, pos) => {
          if (node.type.name === 'paragraph' && node.attrs.headingStyle !== 'text') {
            tr.setNodeMarkup(tr.mapping.map(pos), undefined, { ...node.attrs, ...styleBlockAttributes(text) }, node.marks);
          }
        });
        return tr.docChanged ? tr : null;
      },
    })];
  },
  parseHTML() { return [{ tag: 'div[data-type="note-style-presets"]' }]; },
  renderHTML({ node }) {
    return ['div', { 'data-type': 'note-style-presets', 'data-note-style-presets': JSON.stringify(normalizeNoteStyleOverrides(node.attrs.presets)), style: 'display:none' }];
  },
});

function readSize(el: HTMLElement): number | null {
  const size = parseFloat(el.style.fontSize);
  return /^\d+(?:\.\d+)?px$/.test(el.style.fontSize) && size >= 10 && size <= 48 ? size : null;
}

function readBold(el: HTMLElement): boolean | null {
  return el.style.fontWeight ? el.style.fontWeight === 'bold' || Number(el.style.fontWeight) >= 600 : null;
}

export function styleBlockAttributes(style: NotePresetStyle) {
  return {
    headingStyle: style.id, headingName: style.name, headingSize: style.fontSize,
    headingBold: style.bold, headingItalic: style.italic, headingColor: style.color || null,
  };
}

/** Paragraph-level style attributes apply only to explicitly styled text and
 * paragraphs updated by a Texto customization. Unstyled notes stay unchanged. */
export const NoteTextPreset = Extension.create({
  name: 'noteTextPreset',
  addGlobalAttributes() {
    const read = <T>(el: HTMLElement, value: () => T) => el.getAttribute('data-heading-style') === 'text' ? value() : null;
    return [{ types: ['paragraph'], attributes: {
      headingStyle: { default: null, parseHTML: el => read(el, () => 'text'), renderHTML: attrs => attrs.headingStyle === 'text' ? { 'data-heading-style': 'text', 'data-heading-name': 'Testo' } : {} },
      headingName: { default: null, rendered: false, parseHTML: el => read(el, () => 'Testo') },
      headingSize: { default: null, parseHTML: el => read(el, () => readSize(el)), renderHTML: attrs => attrs.headingStyle === 'text' && attrs.headingSize != null ? { style: `font-size:${attrs.headingSize}px` } : {} },
      headingBold: { default: null, parseHTML: el => read(el, () => readBold(el)), renderHTML: attrs => attrs.headingStyle === 'text' && attrs.headingBold != null ? { style: `font-weight:${attrs.headingBold ? 700 : 400}` } : {} },
      headingItalic: { default: null, parseHTML: el => read(el, () => el.style.fontStyle === 'italic'), renderHTML: attrs => attrs.headingStyle === 'text' && attrs.headingItalic != null ? { style: `font-style:${attrs.headingItalic ? 'italic' : 'normal'}` } : {} },
      headingColor: { default: null, parseHTML: el => read(el, () => el.style.color || null), renderHTML: attrs => attrs.headingStyle === 'text' && attrs.headingColor ? { style: `color:${attrs.headingColor}` } : {} },
    } }];
  },
});

/** HTML style rules can be parsed as redundant inline marks by ProseMirror.
 * Strip only marks identical to the previous block style, so a second edit
 * after reopening can actually change the inherited appearance. */
function removeInheritedStyleMarks(tr: Transaction, node: PMNode, pos: number) {
  const { headingSize, headingBold, headingItalic, headingColor } = node.attrs;
  node.descendants((child, offset) => {
    if (!child.isText) return;
    for (const mark of child.marks) {
      const redundant =
        (mark.type.name === 'fontSize' && headingSize != null && mark.attrs.size === `${headingSize}px`) ||
        (mark.type.name === 'bold' && headingBold === true) ||
        (mark.type.name === 'italic' && headingItalic === true) ||
        (mark.type.name === 'textColor' && headingColor && mark.attrs.color === headingColor);
      if (redundant) tr.removeMark(pos + 1 + offset, pos + 1 + offset + child.nodeSize, mark);
    }
  });
}

export function applyNotePreset(editor: Editor, style: NotePresetStyle) {
  if (editor.isDestroyed || !editor.isEditable) return false;
  return editor.chain().focus().command(({ tr, state }) => {
    const { from, to, empty, $from } = state.selection;
    if (empty && $from.parent.isTextblock && $from.depth > 0) removeInheritedStyleMarks(tr, $from.parent, $from.before());
    else state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.isTextblock) { removeInheritedStyleMarks(tr, node, pos); return false; }
    });
    return true;
  }).setNode(style.level === 0 ? 'paragraph' : 'heading',
    { ...styleBlockAttributes(style), ...(style.level ? { level: style.level } : {}) }).run();
}

/** One undoable document transaction, including metadata and every existing
 * occurrence of the chosen style in this note. Direct inline marks remain. */
export function editNotePreset(editor: Editor, raw: NotePresetStyle): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const [style] = normalizeNoteStyleOverrides([raw]);
  if (!style) return false;
  const { state, view } = editor;
  const tr = state.tr;
  state.doc.descendants((node, pos) => {
    const matches = style.level === 0 ? node.type.name === 'paragraph'
      : node.type.name === 'heading' && Number(node.attrs.level) === style.level;
    if (matches) {
      removeInheritedStyleMarks(tr, node, pos);
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...styleBlockAttributes(style) }, node.marks);
    }
  });
  const overrides = [...readNoteStyleOverrides(state.doc).filter(item => item.id !== style.id), style];
  let metadataPos: number | null = null;
  state.doc.forEach((node, pos) => { if (node.type.name === 'noteStylePresets' && metadataPos === null) metadataPos = pos; });
  if (metadataPos === null) tr.insert(0, state.schema.nodes.noteStylePresets.create({ presets: overrides }));
  else tr.setNodeMarkup(metadataPos, undefined, { presets: overrides });
  view.dispatch(tr);
  return true;
}
