import { Extension, type Editor } from '@tiptap/core';
import type { ResolvedPos } from '@tiptap/pm/model';
import { liftListItem } from '@tiptap/pm/schema-list';
import { EditorState, Selection } from '@tiptap/pm/state';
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

export function getCurrentBulletStyle(editor: Editor | null): BulletStyleKey | null {
  if (!editor || editor.isDestroyed) return null;
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name === 'bulletList') {
      const raw = node.attrs?.bulletStyle;
      return typeof raw === 'string' && VALID_KEYS.has(raw) ? (raw as BulletStyleKey) : 'disc';
    }
    if (node.type.name === 'orderedList' || node.type.name === 'taskList') {
      return null;
    }
  }
  return null;
}

function isBulletParagraph(position: ResolvedPos): boolean {
  return position.depth >= 3 &&
    position.parent.type.name === 'paragraph' &&
    position.node(-1).type.name === 'listItem' &&
    position.node(-2).type.name === 'bulletList';
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    bulletListStyle: {
      setBulletListStyle: (style: BulletStyleKey) => ReturnType;
      exitBulletList: () => ReturnType;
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
    ];
  },

  addCommands() {
    return {
      exitBulletList:
        () =>
        ({ state, tr, dispatch, commands }) => {
          const { $from, $to } = state.selection;
          if (!isBulletParagraph($from) || !$from.sameParent($to) || $from.index(-1) === 0) {
            return commands.liftListItem('listItem');
          }

          // Backspace in older notes could leave this paragraph inside the preceding item.
          // Isolate it so lifting preserves the preceding item and its bullet.
          const scratch = EditorState.create({ doc: state.doc, selection: state.selection });
          const split = scratch.tr;
          const before = $from.before();
          const after = $from.after();
          if ($from.indexAfter(-1) < $from.node(-1).childCount && canSplit(split.doc, after)) {
            split.split(after);
          }
          if (!canSplit(split.doc, before)) return false;
          split.split(before);

          return liftListItem(state.schema.nodes.listItem)(
            scratch.apply(split),
            dispatch ? (lifted) => {
              for (const step of [...split.steps, ...lifted.steps]) tr.step(step);
              tr.setSelection(Selection.fromJSON(tr.doc, lifted.selection.toJSON())).scrollIntoView();
            } : undefined,
          );
        },
      setBulletListStyle:
        (style: BulletStyleKey) =>
        ({ editor, state, dispatch }) => {
          const safeStyle: BulletStyleKey = VALID_KEYS.has(style) ? style : 'disc';

          // Check if cursor is directly inside a bulletList (without crossing orderedList/taskList)
          const { $from } = state.selection;
          let targetPos: number | null = null;
          let targetNodeAttrs: Record<string, unknown> | null = null;
          for (let d = $from.depth; d > 0; d--) {
            const node = $from.node(d);
            if (node.type.name === 'bulletList') {
              targetPos = $from.before(d);
              targetNodeAttrs = node.attrs;
              break;
            }
            if (node.type.name === 'orderedList' || node.type.name === 'taskList') {
              break;
            }
          }

          if (targetPos !== null && targetNodeAttrs !== null) {
            if (dispatch) {
              const tr = state.tr.setNodeMarkup(targetPos, undefined, {
                ...targetNodeAttrs,
                bulletStyle: safeStyle,
              });
              dispatch(tr);
            }
            return true;
          }

          // Not currently in a bulletList -> toggle it on, then apply style to the newly created list
          const toggled = editor.chain().focus().toggleBulletList().run();
          if (!toggled) return false;

          const { state: nextState, view } = editor;
          const { $from: nextFrom } = nextState.selection;
          for (let d = nextFrom.depth; d > 0; d--) {
            const node = nextFrom.node(d);
            if (node.type.name === 'bulletList') {
              const pos = nextFrom.before(d);
              const tr = nextState.tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                bulletStyle: safeStyle,
              });
              view.dispatch(tr);
              return true;
            }
          }
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { selection } = this.editor.state;
        return selection.empty && selection.$from.parentOffset === 0 &&
          isBulletParagraph(selection.$from) && this.editor.commands.exitBulletList();
      },
      'Shift-Tab': () =>
        getCurrentBulletStyle(this.editor) !== null && this.editor.commands.exitBulletList(),
      'Mod-Shift-8': () =>
        getCurrentBulletStyle(this.editor) !== null && this.editor.commands.exitBulletList(),
      Tab: () => {
        const { state } = this.editor;
        const { $from } = state.selection;

        // Find the innermost list container enclosing the cursor
        let parentStyle: BulletStyleKey | null = null;
        let insideTable = false;
        for (let d = $from.depth; d > 0; d--) {
          const name = $from.node(d).type.name;
          if (name === 'tableCell' || name === 'tableHeader') {
            insideTable = true;
            break;
          }
          if (name === 'bulletList') {
            const raw = $from.node(d).attrs?.bulletStyle;
            parentStyle =
              typeof raw === 'string' && VALID_KEYS.has(raw) ? (raw as BulletStyleKey) : 'disc';
            break;
          }
          if (name === 'orderedList' || name === 'taskList') {
            return false;
          }
        }

        if (!parentStyle) return false;

        const sunk = this.editor.commands.sinkListItem('listItem');
        if (!sunk) {
          // Keep focus inside editor unless we are inside a table cell
          return !insideTable;
        }

        // Advance bullet style to the next level in the hierarchy for newly created nested lists
        const nextStyle = getNextBulletStyle(parentStyle);
        const { state: afterState, view } = this.editor;
        const { $from: afterFrom } = afterState.selection;
        for (let d = afterFrom.depth; d > 0; d--) {
          const node = afterFrom.node(d);
          if (node.type.name === 'bulletList') {
            const currentNestedRaw = node.attrs?.bulletStyle;
            const currentNested: BulletStyleKey =
              typeof currentNestedRaw === 'string' && VALID_KEYS.has(currentNestedRaw)
                ? (currentNestedRaw as BulletStyleKey)
                : 'disc';
            // Apply next hierarchical style when a brand-new sub-list was created or matches parent
            if (node.childCount === 1 || currentNested === parentStyle) {
              const pos = afterFrom.before(d);
              const tr = afterState.tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                bulletStyle: nextStyle,
              });
              view.dispatch(tr);
            }
            break;
          }
        }

        return true;
      },
    };
  },
});
