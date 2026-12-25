import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

function isMobileTouchDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches)
  );
}

/**
 * Finds the start offset (within the textblock) of the previous word to delete,
 * matching iOS Apple Notes accelerated hold-Backspace behavior.
 */
function findPreviousWordStart(textBeforeCursor: string): number {
  let i = textBeforeCursor.length;
  // Skip trailing whitespace before cursor
  while (i > 0 && /\s/.test(textBeforeCursor[i - 1])) {
    i -= 1;
  }
  if (i === 0) return 0;
  const isWordChar = (ch: string) => /[\p{L}\p{N}_]/u.test(ch);
  if (isWordChar(textBeforeCursor[i - 1])) {
    while (i > 0 && isWordChar(textBeforeCursor[i - 1])) {
      i -= 1;
    }
  } else {
    // Punctuation / symbols run
    while (i > 0 && !isWordChar(textBeforeCursor[i - 1]) && !/\s/.test(textBeforeCursor[i - 1])) {
      i -= 1;
    }
  }
  return i;
}

const mobileBackspaceAccelKey = new PluginKey('mobileBackspaceAccel');

/**
 * Native-feeling accelerated hold-Backspace for mobile WebKit/iOS contenteditable:
 * - Single taps and the first ~8 ticks stay 100% native 1-char deletion.
 * - Never calls preventDefault() on keydown (which can kill iOS Safari key-repeat).
 * - If iOS already deletes multiple characters natively (deleteWordBackward), defers completely.
 * - When holding Backspace produces slow 1-char ticks in contenteditable, smoothly accelerates
 *   to word-by-word deletion just like Apple Notes.
 */
export const MobileBackspaceAccel = Extension.create({
  name: 'mobileBackspaceAccel',

  addProseMirrorPlugins() {
    let lastDeleteAt = 0;
    let streak = 0;
    let lastInputWasSingleBackward = false;

    return [
      new Plugin({
        key: mobileBackspaceAccelKey,
        props: {
          handleDOMEvents: {
            beforeinput(_view, event) {
              if (!isMobileTouchDevice()) return false;
              const inputType = (event as InputEvent).inputType || '';
              if (inputType === 'deleteContentBackward') {
                lastInputWasSingleBackward = true;
              } else {
                lastInputWasSingleBackward = false;
                if (inputType === 'deleteWordBackward' || inputType === 'deleteSoftLineBackward') {
                  // Native iOS word deletion is already accelerating — stay out of the way
                  streak = 0;
                } else if (inputType.startsWith('insert')) {
                  streak = 0;
                }
              }
              return false;
            },
            keydown(_view, event) {
              if (!isMobileTouchDevice()) return false;
              if (event.key === 'Backspace') {
                lastInputWasSingleBackward = true;
              } else {
                lastInputWasSingleBackward = false;
                streak = 0;
              }
              return false;
            },
            keyup(_view, event) {
              if (event.key === 'Backspace') {
                streak = 0;
                lastInputWasSingleBackward = false;
              }
              return false;
            },
          },
        },
        appendTransaction(transactions, oldState, newState) {
          if (!isMobileTouchDevice()) return null;
          if (!lastInputWasSingleBackward) return null;
          if (
            transactions.some(
              (t) =>
                Boolean(t.getMeta(mobileBackspaceAccelKey)) ||
                Boolean(t.getMeta('history$')) ||
                Boolean(t.getMeta('preventUpdate'))
            )
          ) {
            return null;
          }

          const docChanged = transactions.some((t) => t.docChanged);
          if (!docChanged) return null;

          const now = Date.now();
          // Only accelerate pure single-character backward deletions (keep streak alive across line joins)
          const sizeDelta = oldState.doc.content.size - newState.doc.content.size;
          if (sizeDelta === 2 && oldState.selection.empty && newState.selection.empty && now - lastDeleteAt <= 240) {
            lastDeleteAt = now;
            return null;
          }
          if (sizeDelta !== 1 || !oldState.selection.empty || !newState.selection.empty) {
            if (sizeDelta > 2 || sizeDelta < 0) {
              streak = 0;
            }
            return null;
          }
          if (newState.selection.from !== oldState.selection.from - 1) {
            streak = 0;
            return null;
          }

          if (now - lastDeleteAt <= 240) {
            streak += 1;
          } else {
            streak = 1;
          }
          lastDeleteAt = now;

          // First 7 consecutive ticks remain 1-char for exact precision; from tick 8+ accelerate by word
          if (streak < 8) return null;

          const { $from } = newState.selection;
          if (!$from.parent.isTextblock || $from.parentOffset <= 0) return null;

          const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
          const wordStartOffset = findPreviousWordStart(textBefore);
          if (wordStartOffset >= $from.parentOffset) return null;

          const blockContentStart = $from.start();
          const deleteFrom = blockContentStart + wordStartOffset;
          const deleteTo = $from.pos;
          if (deleteFrom >= deleteTo) return null;

          // Guard against accidentally sweeping across inline non-text atoms (e.g. NoteCitation)
          let hasAtom = false;
          newState.doc.nodesBetween(deleteFrom, deleteTo, (node) => {
            if (node.isInline && !node.isText) {
              hasAtom = true;
              return false;
            }
            return true;
          });
          if (hasAtom) return null;

          return newState.tr
            .delete(deleteFrom, deleteTo)
            .setMeta(mobileBackspaceAccelKey, true);
        },
      }),
    ];
  },
});
