import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';

export const searchHighlightPluginKey = new PluginKey<{
  query: string;
  decorations: DecorationSet;
}>('searchHighlight');

function buildSearchDecorations(doc: PMNode, rawQuery: string): DecorationSet {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return DecorationSet.empty;

  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;

    let lowerText = '';
    const pmStartAt: number[] = [];
    const pmEndAt: number[] = [];

    node.forEach((child, offset) => {
      const childStart = pos + 1 + offset;
      if (child.isText && child.text) {
        const text = child.text;
        for (let i = 0; i < text.length; ) {
          const cp = text.codePointAt(i)!;
          const unitLen = cp > 0xffff ? 2 : 1;
          const chunk = text.slice(i, i + unitLen);
          const lowered = chunk.toLowerCase();
          const origStart = childStart + i;
          const origEnd = origStart + unitLen;
          for (let k = 0; k < lowered.length; k++) {
            pmStartAt.push(origStart);
            pmEndAt.push(origEnd);
          }
          lowerText += lowered;
          i += unitLen;
        }
      } else {
        pmStartAt.push(childStart);
        pmEndAt.push(childStart + child.nodeSize);
        lowerText += '\ufffc';
      }
    });

    let idx = 0;
    while (idx < lowerText.length) {
      const found = lowerText.indexOf(query, idx);
      if (found === -1) break;
      const from = pmStartAt[found];
      const to = pmEndAt[found + query.length - 1];
      if (from !== undefined && to !== undefined && from < to) {
        decorations.push(
          Decoration.inline(from, to, {
            class: 'giorno-search-match',
          })
        );
      }
      idx = found + Math.max(1, query.length);
    }
    return false;
  });

  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

export function setSearchHighlight(editor: Editor | null, query: string): void {
  if (!editor || editor.isDestroyed) return;
  editor.view.dispatch(
    editor.state.tr.setMeta(searchHighlightPluginKey, { query: query.trim() })
  );
}

export const SearchHighlight = Extension.create({
  name: 'searchHighlight',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: searchHighlightPluginKey,
        state: {
          init() {
            return { query: '', decorations: DecorationSet.empty };
          },
          apply(tr, prev) {
            const meta = tr.getMeta(searchHighlightPluginKey) as { query?: string } | undefined;
            if (meta && typeof meta.query === 'string') {
              const q = meta.query.trim();
              return {
                query: q,
                decorations: buildSearchDecorations(tr.doc, q),
              };
            }
            if (tr.docChanged && prev.query) {
              // User started editing -> clear temporary search highlight
              return { query: '', decorations: DecorationSet.empty };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            return searchHighlightPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
