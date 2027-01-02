import { NoteHeading, NoteTableOfContents } from './NoteHeadings';
import { NoteStylePresets, NoteTextPreset } from './NoteStylePresets';
import { Node, createDocument, type Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import { LiveAutolink } from './LiveAutolink';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { TextSelection } from '@tiptap/pm/state';
import { FontSize } from './FontSize';
import { FontFamily } from './FontFamily';
import { LineHeight } from './LineHeight';
import { TextAlign } from './TextAlign';
import { TextColor } from './TextColor';
import { TextHighlight } from './TextHighlight';
import { ResizableImage, insertImageFileIntoEditor } from './ResizableImage';
import {
  ResizableTable,
  ResizableTableCell,
  ResizableTableHeader,
  ResizableTableRow,
} from './ResizableTable';
import {
  ResizableTextBox,
  insertTextBoxIntoEditor,
  insertCodeBoxIntoEditor,
  INCONSOLATA_FONT_FAMILY,
  CODE_LANGUAGE_OPTIONS,
  type CodeLanguage,
} from './ResizableTextBox';
import {
  MultiSelection,
  hasMultiSelection,
  setFontFamilyAcrossSelections,
  setFontSizeAcrossSelections,
  setLineHeightAcrossSelections,
  setTextAlignAcrossSelections,
  setTextColorAcrossSelections,
  setTextHighlightAcrossSelections,
  toggleMarkAcrossSelections,
} from './MultiSelection';
import { DateSectionBlock } from './DateSectionBlock';
import { SearchHighlight, setSearchHighlight } from './SearchHighlight';
import { AiSelectionHighlight, setAiSelectionHighlight } from './AiSelectionHighlight';
import { SmartArrows } from './SmartArrows';
import { AutoCapitalize } from './AutoCapitalize';
import { MobileBackspaceAccel } from './MobileBackspaceAccel';
import { BulletListStyle } from './BulletListStyle';

export type { CodeLanguage };

export {
  insertImageFileIntoEditor,
  insertTextBoxIntoEditor,
  insertCodeBoxIntoEditor,
  INCONSOLATA_FONT_FAMILY,
  CODE_LANGUAGE_OPTIONS,
  hasMultiSelection,
  toggleMarkAcrossSelections,
  setFontSizeAcrossSelections,
  setFontFamilyAcrossSelections,
  setLineHeightAcrossSelections,
  setTextAlignAcrossSelections,
  setTextColorAcrossSelections,
  setTextHighlightAcrossSelections,
  setSearchHighlight,
  setAiSelectionHighlight,
};

export const FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32];
export const DEFAULT_FONT_SIZE = 13;

export interface FontFamilyOption {
  value: string; // 'default' or CSS font-family stack
  label: string;
  cssFamily: string;
}

export const DEFAULT_FONT_FAMILY = 'default';

export const FONT_FAMILY_OPTIONS: FontFamilyOption[] = [
  { value: 'default', label: 'Inter', cssFamily: 'var(--font-sans)' },
  { value: '"Segoe UI", system-ui, sans-serif', label: 'Segoe UI', cssFamily: '"Segoe UI", system-ui, sans-serif' },
  { value: 'Calibri, "Trebuchet MS", sans-serif', label: 'Calibri', cssFamily: 'Calibri, "Trebuchet MS", sans-serif' },
  { value: 'Arial, Helvetica, sans-serif', label: 'Arial', cssFamily: 'Arial, Helvetica, sans-serif' },
  { value: 'Verdana, Geneva, sans-serif', label: 'Verdana', cssFamily: 'Verdana, Geneva, sans-serif' },
  { value: 'Georgia, "Times New Roman", serif', label: 'Georgia', cssFamily: 'Georgia, "Times New Roman", serif' },
  { value: '"Times New Roman", Times, serif', label: 'Times New Roman', cssFamily: '"Times New Roman", Times, serif' },
  { value: '"Inconsolata", monospace', label: 'Inconsolata', cssFamily: '"Inconsolata", monospace' },
  { value: '"Courier New", Consolas, monospace', label: 'Monospace', cssFamily: '"Courier New", Consolas, monospace' },
];

export function resolveFontFamilyCss(value: string | undefined | null): string {
  if (!value || value === DEFAULT_FONT_FAMILY) return 'var(--font-sans)';
  const found = FONT_FAMILY_OPTIONS.find((o) => o.value === value);
  return found ? found.cssFamily : value;
}

export interface LineHeightOption {
  value: string;
  label: string;
}

export const LINE_HEIGHT_OPTIONS: LineHeightOption[] = [
  { value: '1.2', label: 'Compatta' },
  { value: '1.5', label: 'Normale' },
  { value: '1.85', label: 'Ampia' },
  { value: '2.15', label: 'Doppia' },
];

export const PARAGRAPH_GAP_BY_LINE_HEIGHT: Record<string, string> = {
  '1.2': '4px',
  '1.5': '8px',
  '1.85': '12px',
  '2.15': '16px',
};

export function buildNoteTypographyVars(
  fontSize: number,
  fontFamily: string,
  lineHeight: string
): Record<string, string> {
  return {
    '--note-default-font-size': `${fontSize}px`,
    '--note-default-font-family': resolveFontFamilyCss(fontFamily),
    '--note-default-line-height': lineHeight,
    '--note-default-p-gap': PARAGRAPH_GAP_BY_LINE_HEIGHT[lineHeight] || '4px',
  };
}

export function applyExternalEditorContent(editor: Editor, html: string): void {
  if (!editor || editor.isDestroyed) return;
  const { doc, schema } = editor.state;
  const next = createDocument(html, schema, editor.options.parseOptions);
  const start = doc.content.findDiffStart(next.content);
  const end = doc.content.findDiffEnd(next.content);
  if (start === null || !end) return;

  // Map local undo entries and the current selection across the remote change.
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  let transaction = editor.state.tr.replace(
    start,
    end.a + overlap,
    next.slice(start, end.b + overlap)
  );
  if (!transaction.doc.eq(next)) {
    transaction = editor.state.tr.replaceWith(0, doc.content.size, next.content);
  }
  editor.view.dispatch(transaction.setMeta('addToHistory', false).setMeta('preventUpdate', true));
}

const SmartTaskItem = TaskItem.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Backspace: () => {
        const { state, view } = this.editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const { $from } = selection;

        // Only handle Backspace at the very start of an empty paragraph
        if ($from.parentOffset !== 0 || $from.parent.content.size !== 0) return false;

        // Case 1: Inside an empty taskItem -> lift it out cleanly into a normal paragraph
        // (never merges into a previous checked/strikethrough taskItem)
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name === 'taskItem') {
            return this.editor.commands.liftListItem('taskItem');
          }
        }

        // Case 2: On an empty normal paragraph immediately after a taskList ->
        // delete this empty paragraph and jump cursor to the end of the line above
        // (instead of ProseMirror's joinBackward re-creating a checkbox on this line)
        if ($from.parent.type.name === 'paragraph' && $from.depth >= 1) {
          const parentDepth = $from.depth - 1;
          const indexInParent = $from.index(parentDepth);
          if (indexInParent > 0) {
            const parent = $from.node(parentDepth);
            const prevSibling = parent.child(indexInParent - 1);
            if (prevSibling.type.name === 'taskList') {
              const emptyParaPos = $from.before($from.depth);
              const emptyParaEnd = $from.after($from.depth);
              let tr = state.tr.delete(emptyParaPos, emptyParaEnd);
              // Place cursor at the end of the last textblock inside the preceding taskList
              const targetPos = Math.max(0, emptyParaPos - 1);
              tr = tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos), -1));
              view.dispatch(tr.scrollIntoView());
              return true;
            }
          }
        }

        return false;
      },
    };
  },
});

const NoteCitation = Node.create({
  name: 'noteCitation',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      href: {
        default: '',
        parseHTML: (el) => el.getAttribute('href') || '',
      },
      label: {
        default: 'Nota',
        parseHTML: (el) => (el.textContent || '').trim() || 'Nota',
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a[href^="#mylife-note="]',
        priority: 100,
      },
    ];
  },

  renderHTML({ node }) {
    const href = typeof node.attrs.href === 'string' ? node.attrs.href : '';
    const label = typeof node.attrs.label === 'string' ? node.attrs.label : 'Nota';
    return [
      'a',
      {
        href,
        class: 'note-link note-citation-link',
      },
      label,
    ];
  },

  renderText({ node }) {
    return typeof node.attrs.label === 'string' ? node.attrs.label : 'Nota';
  },
});

const SmartLink = Link.extend({
  parseHTML() {
    return [
      {
        tag: 'a[href]:not([href *= "javascript:" i]):not([href^="#mylife-note="])',
      },
    ];
  },
});

export const EDITOR_EXTENSIONS = [
  StarterKit.configure({
    heading: false,
  }),
  NoteHeading,
  NoteTextPreset,
  NoteStylePresets,
  NoteTableOfContents,
  Underline,
  NoteCitation,
  SmartLink.configure({
    autolink: false,
    linkOnPaste: true,
    openOnClick: false,
    defaultProtocol: 'https',
    HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow', class: 'note-link' },
  }),
  LiveAutolink,
  FontSize,
  FontFamily,
  LineHeight,
  TextAlign,
  TextColor,
  TextHighlight,
  TaskList,
  SmartTaskItem.configure({
    nested: true,
  }),
  ResizableTable.configure({
    resizable: false,
  }),
  ResizableTableRow,
  ResizableTableHeader,
  ResizableTableCell,
  ResizableImage,
  ResizableTextBox,
  MultiSelection,
  SearchHighlight,
  AiSelectionHighlight,
  SmartArrows,
  AutoCapitalize,
  MobileBackspaceAccel,
  BulletListStyle,
  DateSectionBlock,
];
