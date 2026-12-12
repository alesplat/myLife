import { Extension, type Editor } from '@tiptap/core';
import type { ResolvedPos } from '@tiptap/pm/model';
import { liftListItem } from '@tiptap/pm/schema-list';
import { EditorState, Selection, TextSelection } from '@tiptap/pm/state';
import { canSplit } from '@tiptap/pm/transform';

export type BulletStyleKey =
  | 'disc'
  | 'circle'
  | 'square'
  | 'dash'
  | 'arrow'
  | 'diamond'
  | 'check';

export interface BulletStyleOption {
  key: BulletStyleKey;
  label: string;
  symbol: string;
}

export const BULLET_STYLE_OPTIONS: BulletStyleOption[] = [
  { key: 'disc', label: 'Punto pieno', symbol: '•' },
  { key: 'circle', label: 'Cerchio vuoto', symbol: '○' },
  { key: 'square', label: 'Quadratino', symbol: '▪' },
  { key: 'dash', label: 'Trattino', symbol: '–' },
  { key: 'arrow', label: 'Freccia', symbol: '➢' },
  { key: 'diamond', label: 'Rombo', symbol: '❖' },
  { key: 'check', label: 'Spunta', symbol: '✓' },
];

const BULLET_STYLE_ORDER: BulletStyleKey[] = BULLET_STYLE_OPTIONS.map((o) => o.key);
const VALID_KEYS = new Set<string>(BULLET_STYLE_ORDER);

export function getNextBulletStyle(current: BulletStyleKey): BulletStyleKey {
  const idx = BULLET_STYLE_ORDER.indexOf(current);
  if (idx < 0) return 'circle';
  return BULLET_STYLE_ORDER[(idx + 1) % BULLET_STYLE_ORDER.length];
}

function bulletListDepth(position: ResolvedPos): number {
  for (let depth = position.depth; depth > 0; depth--) {
    const { name } = position.node(depth).type;
    if (name === 'bulletList') return depth;
    if (name === 'orderedList' || name === 'taskList') return 0;
  }
  return 0;
}

function readBulletStyle(value: unknown): BulletStyleKey {
  return typeof value === 'string' && VALID_KEYS.has(value) ? value as BulletStyleKey : 'disc';
}

export function getCurrentBulletStyle(editor: Editor | null): BulletStyleKey | null {
  if (!editor || editor.isDestroyed) return null;
  const { $from } = editor.state.selection;
  const depth = bulletListDepth($from);
  return depth ? readBulletStyle($from.node(depth).attrs.bulletStyle) : null;
}

function isBulletParagraph(position: ResolvedPos): boolean {
  return position.depth >= 3 &&
    position.parent.type.name === 'paragraph' &&
    position.node(-1).type.name === 'listItem' &&
    position.node(-2).type.name === 'bulletList';
}

function joinPreviousBulletLine(editor: Editor, from: ResolvedPos): boolean {
  const parent = from.node(-1);
  let previous = parent.maybeChild(from.index(-1) - 1);
  if (previous?.type.name !== 'bulletList') return false;

  // Find the last line inside the preceding list, including any nested list.
  let end = from.before();
  while (previous && ['bulletList', 'orderedList', 'listItem'].includes(previous.type.name)) {
    previous = previous.lastChild;
    end--;
  }
  if (!previous?.isTextblock || !previous.type.validContent(previous.content.append(from.parent.content))) return false;

  const start = from.before();
  const joinAt = end - 1;
  const tr = editor.state.tr
    .delete(start, from.after())
    .insert(joinAt, from.parent.content);
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, joinAt)).scrollIntoView());
  return true;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    bulletListStyle: {
      setBulletListStyle: (style: BulletStyleKey) => ReturnType;
      exitBulletList: (allLevels?: boolean) => ReturnType;
      indentBulletList: () => ReturnType;
    };
  }
}

export const BulletListStyle = Extension.create({
  name: 'bulletListStyle',
  priority: 1000,

  addGlobalAttributes() {
    return [
      {
        types: ['bulletList'],
        attributes: {
          bulletStyle: {
            default: 'disc',
            parseHTML: (element) => {
              const raw = element.getAttribute('data-bullet-style') || 'disc';
              return VALID_KEYS.has(raw) ? raw : 'disc';
            },
            renderHTML: (attributes) => {
              const style =
                typeof attributes.bulletStyle === 'string' && VALID_KEYS.has(attributes.bulletStyle)
                  ? attributes.bulletStyle
                  : 'disc';
              if (style === 'disc') return {};
              return { 'data-bullet-style': style };
            },
          },
        },
      },
      {
        types: ['listItem'],
        attributes: {
          bulletHidden: {
            default: false,
            parseHTML: (element) => element.hasAttribute('data-bullet-hidden'),
            renderHTML: (attrs) => attrs.bulletHidden
              ? { 'data-bullet-hidden': '', style: 'list-style-type: none;' }
              : {},
            keepOnSplit: false,
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      exitBulletList:
        (allLevels = false) =>
        ({ state, tr, dispatch }) => {
          const { $from, $to } = state.selection;
          if (!bulletListDepth($from)) return false;

          const scratch = EditorState.create({ doc: state.doc, selection: state.selection });
          const change = scratch.tr;
          if (isBulletParagraph($from) && $from.sameParent($to) && $from.index(-1) > 0) {
            // Recover a paragraph that an older Backspace action joined to the preceding item.
            const before = $from.before();
            const after = $from.after();
            if ($from.indexAfter(-1) < $from.node(-1).childCount && canSplit(change.doc, after)) {
              change.split(after);
            }
            if (!canSplit(change.doc, before)) return false;
            change.split(before);
          }

          const lift = liftListItem(state.schema.nodes.listItem);
          do {
            if (!lift(scratch.apply(change), (lifted) => {
              for (const step of lifted.steps) change.step(step);
              change.setSelection(Selection.fromJSON(change.doc, lifted.selection.toJSON()));
            })) return false;
          } while (allLevels && bulletListDepth(change.selection.$from));

          if (dispatch) {
            for (const step of change.steps) tr.step(step);
            tr.setSelection(Selection.fromJSON(tr.doc, change.selection.toJSON())).scrollIntoView();
          }
          return true;
        },
      indentBulletList:
        () =>
        ({ tr, dispatch, commands }) => {
          const { $from } = tr.selection;
          const depth = bulletListDepth($from);
          if (!depth) return false;
          const parentList = $from.node(depth);
          const index = $from.index(depth);
          const existingNestedList = parentList.maybeChild(index - 1)?.lastChild?.type === parentList.type;

          if (!commands.sinkListItem('listItem')) return false;
          if (dispatch && !existingNestedList) {
            const { $from: nestedFrom } = tr.selection;
            const nestedDepth = bulletListDepth(nestedFrom);
            if (nestedDepth) {
              const nestedList = nestedFrom.node(nestedDepth);
              tr.setNodeMarkup(nestedFrom.before(nestedDepth), undefined, {
                ...nestedList.attrs,
                bulletStyle: getNextBulletStyle(readBulletStyle(parentList.attrs.bulletStyle)),
              });
            }
          }
          return true;
        },
      setBulletListStyle:
        (style: BulletStyleKey) =>
        ({ tr, dispatch, commands }) => {
          const safeStyle = readBulletStyle(style);
          if (!bulletListDepth(tr.selection.$from) &&
              !commands.toggleList('bulletList', 'listItem', true, { bulletStyle: safeStyle })) {
            return false;
          }

          const { $from } = tr.selection;
          const depth = bulletListDepth($from);
          if (dispatch && depth) {
            const list = $from.node(depth);
            if (list.attrs.bulletStyle !== safeStyle) {
              tr.setNodeMarkup($from.before(depth), undefined, { ...list.attrs, bulletStyle: safeStyle });
            }
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { selection } = this.editor.state;
        return selection.empty && selection.$from.parent.content.size === 0 &&
          isBulletParagraph(selection.$from) && this.editor.commands.exitBulletList();
      },
      Backspace: () => {
        const { state, view, commands } = this.editor;
        const { empty, $from } = state.selection;
        if (!empty || $from.parentOffset !== 0 || $from.parent.type.name !== 'paragraph') return false;
        if (!isBulletParagraph($from)) return joinPreviousBulletLine(this.editor, $from);

        const item = $from.node(-1);
        // Keep the list item's geometry on the first press by hiding only its marker.
        if ($from.index(-1) !== 0 || item.attrs.bulletHidden) return commands.exitBulletList();

        const tr = state.tr.setNodeMarkup($from.before(-1), undefined, { ...item.attrs, bulletHidden: true });
        view.dispatch(tr);
        return true;
      },
      'Shift-Tab': () =>
        getCurrentBulletStyle(this.editor) !== null && this.editor.commands.exitBulletList(),
      'Mod-Shift-8': () =>
        getCurrentBulletStyle(this.editor) !== null && this.editor.commands.exitBulletList(true),
      Tab: () => {
        const { selection } = this.editor.state;
        if (getCurrentBulletStyle(this.editor) === null) return false;
        if (selection.empty && selection.$from.parentOffset > 0) {
          // Keep the spacing when the note is serialized and opened again.
          return this.editor.commands.insertContent({ type: 'text', text: '\u00a0'.repeat(4) });
        }
        this.editor.commands.indentBulletList();
        return true;
      },
    };
  },
});
