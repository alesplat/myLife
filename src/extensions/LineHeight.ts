import { Extension } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';

export const DEFAULT_LINE_HEIGHT = '1.2';

const PARAGRAPH_GAP_BY_LINE_HEIGHT: Record<string, string> = {
  '1.2': '4px',
  '1.5': '8px',
  '1.85': '12px',
  '2.15': '16px',
};

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    lineHeight: {
      setLineHeight: (lineHeight: string) => ReturnType;
      unsetLineHeight: () => ReturnType;
    };
  }
}

export const LineHeight = Extension.create({
  name: 'lineHeight',

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph'],
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element) => element.style.lineHeight || null,
            renderHTML: (attributes) => {
              if (!attributes.lineHeight) {
                return {};
              }
              const gap = PARAGRAPH_GAP_BY_LINE_HEIGHT[attributes.lineHeight];
              const style = gap
                ? `line-height: ${attributes.lineHeight}; margin-bottom: ${gap}`
                : `line-height: ${attributes.lineHeight}`;
              return { style };
            },
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          transformPasted(slice) {
            // Keep styled multi-block / full-block paragraphs intact, without breaking inline single-paragraph pastes.
            const { content, openStart, openEnd } = slice;
            if (content.childCount === 1 && openStart > 0 && openEnd > 0) {
              return slice;
            }
            const start = content.firstChild?.type.name === 'paragraph' && content.firstChild.attrs.lineHeight
              ? 0
              : openStart;
            const end = content.lastChild?.type.name === 'paragraph' && content.lastChild.attrs.lineHeight
              ? 0
              : openEnd;
            return start === openStart && end === openEnd ? slice : new Slice(content, start, end);
          },
        },
      }),
    ];
  },

  addCommands() {
    return {
      setLineHeight:
        (lineHeight: string) =>
        ({ commands }) => {
          return commands.updateAttributes('paragraph', { lineHeight });
        },
      unsetLineHeight:
        () =>
        ({ commands }) =>
          commands.resetAttributes('paragraph', 'lineHeight'),
    };
  },
});
