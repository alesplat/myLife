import { Mark, mergeAttributes } from '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    textHighlight: {
      setTextHighlight: (color: string) => ReturnType;
      unsetTextHighlight: () => ReturnType;
    };
  }
}

function sanitizeHighlightColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length > 64) return null;
  if (/[;{}\r\n]|url\s*\(|expression\s*\(|@import/i.test(cleaned)) return null;
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
    return CSS.supports('background-color', cleaned) ? cleaned : null;
  }
  return /^(#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([0-9.,%\s/]+\)|[a-z]{3,24})$/i.test(cleaned)
    ? cleaned
    : null;
}

export const TextHighlight = Mark.create({
  name: 'textHighlight',

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) =>
          sanitizeHighlightColor(
            element.getAttribute('data-highlight-color') || element.style.backgroundColor
          ),
        renderHTML: (attributes) => {
          const safe = sanitizeHighlightColor(attributes.color);
          if (!safe) return {};
          return {
            'data-highlight-color': safe,
            style: `background-color: ${safe}`,
          };
        },
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'mark',
        getAttrs: (element) => {
          const el = element as HTMLElement;
          const color =
            sanitizeHighlightColor(
              el.getAttribute('data-highlight-color') || el.style?.backgroundColor
            ) || '#fef08a';
          return { color };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['mark', mergeAttributes({ class: 'giorno-highlight' }, HTMLAttributes), 0];
  },

  addCommands() {
    return {
      setTextHighlight:
        (color: string) =>
        ({ commands }) => {
          const safe = sanitizeHighlightColor(color);
          if (!safe) return false;
          return commands.setMark(this.name, { color: safe });
        },
      unsetTextHighlight:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});
