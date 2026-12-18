import { Extension, InputRule } from '@tiptap/core';
import type { EditorState } from '@tiptap/pm/state';

function isInsideCodeBox(state: EditorState): boolean {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.spec.code) return true;
    if (node.type.name === 'resizableTextBox' && node.attrs?.isCode) {
      return true;
    }
  }
  const activeMarks = state.storedMarks ?? $from.marks();
  if (activeMarks.some((m) => m.type.name === 'code')) {
    return true;
  }
  return false;
}

export const AutoCapitalize = Extension.create({
  name: 'autoCapitalize',

  addInputRules() {
    return [
      // Capitalize first letter after sentence-ending punctuation + space (e.g. "ciao. come" -> "ciao. Come")
      new InputRule({
        find: /([.!?]\s+)([a-zàèéìòù])$/,
        handler: ({ state, range, match }) => {
          if (isInsideCodeBox(state)) return null;
          const prefix = match[1];
          const letter = match[2];
          if (!letter) return null;
          const upper = letter.toLocaleUpperCase('it-IT');
          if (upper === letter) return null;
          const letterFrom = range.from + prefix.length;
          state.tr.insertText(upper, letterFrom, range.to);
        },
      }),

      // Capitalize first letter of a new paragraph if the previous sibling block ended with . ! ?
      new InputRule({
        find: /^([a-zàèéìòù])$/,
        handler: ({ state, range, match }) => {
          if (isInsideCodeBox(state)) return null;
          const { $from } = state.selection;
          if ($from.depth < 1) return null;
          const parentDepth = $from.depth - 1;
          const indexInParent = $from.index(parentDepth);
          if (indexInParent <= 0) return null;
          const prevBlock = $from.node(parentDepth).child(indexInParent - 1);
          const prevText = prevBlock.textContent.trimEnd();
          if (!/[.!?]$/.test(prevText)) return null;
          const letter = match[1];
          if (!letter) return null;
          const upper = letter.toLocaleUpperCase('it-IT');
          if (upper === letter) return null;
          state.tr.insertText(upper, range.from, range.to);
        },
      }),
    ];
  },
});
