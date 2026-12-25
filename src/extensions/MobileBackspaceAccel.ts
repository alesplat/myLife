import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

function isIOSDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isMobileTouchDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    isIOSDevice() ||
    /Android/i.test(navigator.userAgent) ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches)
  );
}

/**
 * Finds the start offset (within `textBeforeCursor`) of N words back,
 * matching Apple Notes / Google Keep progressive hold-Backspace deletion.
 */
function findWordsStartOffset(textBeforeCursor: string, wordCount: number): number {
  let i = textBeforeCursor.length;
  const isWordChar = (ch: string) => /[\p{L}\p{N}_]/u.test(ch);

  for (let w = 0; w < wordCount && i > 0; w++) {
    while (i > 0 && /\s/.test(textBeforeCursor[i - 1])) {
      i -= 1;
    }
    if (i === 0) break;
    if (isWordChar(textBeforeCursor[i - 1])) {
      while (i > 0 && isWordChar(textBeforeCursor[i - 1])) {
        i -= 1;
      }
    } else {
      while (i > 0 && !isWordChar(textBeforeCursor[i - 1]) && !/\s/.test(textBeforeCursor[i - 1])) {
        i -= 1;
      }
    }
  }
  return i;
}

function hasInlineAtomBetween(view: EditorView, from: number, to: number): boolean {
  let found = false;
  view.state.doc.nodesBetween(from, to, (node) => {
    if (node.isInline && !node.isText) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Runs standard TipTap / ProseMirror structural Backspace commands
 * (SmartTaskItem, BulletListStyle, deleteSelection, joinBackward, selectNodeBackward),
 * falling back to deleting the character or inline atom before the cursor.
 */
function runStructuralBackspace(editor: Editor, view: EditorView): boolean {
  if (editor.commands.keyboardShortcut('Backspace')) {
    return true;
  }
  const { state } = view;
  const { selection } = state;
  if (!selection.empty) {
    view.dispatch(state.tr.deleteSelection().scrollIntoView());
    return true;
  }
  const { $from } = selection;
  if ($from.nodeBefore && !$from.nodeBefore.isText) {
    view.dispatch(
      state.tr.delete($from.pos - $from.nodeBefore.nodeSize, $from.pos).scrollIntoView()
    );
    return true;
  }
  if ($from.parent.isTextblock && $from.parentOffset > 0) {
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
    const chars = Array.from(textBefore);
    const lastCharLen = chars.length > 0 ? chars[chars.length - 1].length : 1;
    const delFrom = Math.max($from.start(), $from.pos - lastCharLen);
    if (delFrom < $from.pos) {
      view.dispatch(state.tr.delete(delFrom, $from.pos).scrollIntoView());
      return true;
    }
  }
  return false;
}

/**
 * Deletes `charCount` code-points or `wordCount` words before the cursor inside the current
 * textblock, or delegates to structural Backspace when at the start of a block / selection.
 */
function deleteAcceleratedBackward(
  editor: Editor,
  view: EditorView,
  mode: { words?: number; chars?: number }
): boolean {
  const { state } = view;
  const { selection } = state;

  if (!(selection instanceof TextSelection) || !selection.empty) {
    return runStructuralBackspace(editor, view);
  }

  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parentOffset <= 0) {
    return runStructuralBackspace(editor, view);
  }

  if ($from.nodeBefore && !$from.nodeBefore.isText) {
    return runStructuralBackspace(editor, view);
  }

  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
  if (!textBefore) {
    return runStructuralBackspace(editor, view);
  }

  let targetOffset = $from.parentOffset;
  if (mode.words && mode.words > 0) {
    targetOffset = findWordsStartOffset(textBefore, mode.words);
  } else if (mode.chars && mode.chars > 0) {
    const codePoints = Array.from(textBefore);
    const removeCount = Math.min(codePoints.length, mode.chars);
    const removedSlice = codePoints.slice(codePoints.length - removeCount).join('');
    targetOffset = Math.max(0, textBefore.length - removedSlice.length);
  }

  const blockStart = $from.start();
  let deleteFrom = blockStart + targetOffset;
  const deleteTo = $from.pos;

  if (deleteFrom >= deleteTo) {
    return runStructuralBackspace(editor, view);
  }

  // Stop cleanly right after any inline atom chip (e.g. NoteCitation) instead of sweeping across it
  if (hasInlineAtomBetween(view, deleteFrom, deleteTo)) {
    let safeFrom = deleteTo;
    while (safeFrom > deleteFrom) {
      if (hasInlineAtomBetween(view, safeFrom - 1, deleteTo)) break;
      safeFrom -= 1;
    }
    if (safeFrom >= deleteTo) {
      return runStructuralBackspace(editor, view);
    }
    deleteFrom = safeFrom;
  }

  view.dispatch(
    state.tr
      .delete(deleteFrom, deleteTo)
      .setMeta(mobileBackspaceAccelKey, true)
      .scrollIntoView()
  );
  return true;
}

const mobileBackspaceAccelKey = new PluginKey('mobileBackspaceAccel');

/**
 * Apple Notes / Google Keep-grade Backspace & hold-to-delete for iOS & mobile WebKit:
 *
 * 1. On iOS WebKit, ProseMirror's default bubble-phase `keydown` handler calls `event.preventDefault()`
 *    whenever Backspace hits a selection, block/list start, or `endOfTextblock("backward")` wrap edge.
 *    Calling `preventDefault()` on `keydown(Backspace)` in `WKContentView` cancels UIKit's virtual
 *    Backspace hold-to-repeat timer ("tenendo premuto backspace non fa nulla") and desynchronizes
 *    UIKit's Shift/autocapitalize state.
 * 2. Just like ProseMirror's own iOS Enter workaround, we intercept unmodified iOS `keydown(Backspace)`
 *    in capture phase WITHOUT calling `preventDefault()`, letting WebKit fire `beforeinput`
 *    (`deleteContentBackward` / `deleteWordBackward`) continuously while the finger holds Backspace
 *    (with a 60ms fallback timer if `beforeinput` is not emitted, e.g. at document position 0).
 * 3. Note: iOS virtual keyboard emits a synthetic `keyup` after EVERY repeat tick — so `streak` is
 *    tracked purely by inter-delete timing (`<= 340ms`), never reset on `keyup`.
 * 4. Smooth acceleration curve while holding Backspace:
 *    - Ticks 1..4: native 1-char delete (preserves exact iOS Shift/autocorrect context)
 *    - Ticks 5..9: 3 chars per tick
 *    - Ticks 10..16 (or `deleteWordBackward`): 1 full word per tick
 *    - Ticks 17+ (or `deleteSoftLineBackward`): 2 full words per tick, continuing smoothly across lines.
 */
export const MobileBackspaceAccel = Extension.create({
  name: 'mobileBackspaceAccel',

  addProseMirrorPlugins() {
    const editor = this.editor;
    let lastDeleteAt = 0;
    let streak = 0;
    let pendingIOSBackspaceAt = 0;
    let pendingIOSFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let lastInputWasSingleBackward = false;

    const clearPendingIOSFallback = () => {
      pendingIOSBackspaceAt = 0;
      if (pendingIOSFallbackTimer !== null) {
        clearTimeout(pendingIOSFallbackTimer);
        pendingIOSFallbackTimer = null;
      }
    };

    const bumpStreak = (): number => {
      const now = Date.now();
      if (now - lastDeleteAt <= 140) {
        streak += 1;
      } else {
        streak = 1;
      }
      lastDeleteAt = now;
      return streak;
    };

    return [
      new Plugin({
        key: mobileBackspaceAccelKey,
        view(editorView) {
          const onCaptureKeyDown = (event: KeyboardEvent) => {
            if (!isIOSDevice()) return;
            if (editorView.isDestroyed || !editorView.editable) return;
            if (event.defaultPrevented) return;
            const target = event.target as Node | null;
            if (!target || (target !== editorView.dom && !editorView.dom.contains(target))) return;
            if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
            const isBackspace = event.key === 'Backspace' || event.keyCode === 8;
            if (!isBackspace) {
              clearPendingIOSFallback();
              streak = 0;
              lastInputWasSingleBackward = false;
              return;
            }
            if (event.metaKey || event.ctrlKey || event.altKey) return;

            // If MultiSelection has multiple ranges active, let MultiSelection handle it
            const hasMulti = editorView.state.plugins.some((p) => {
              if ((p as unknown as { key?: string }).key?.startsWith('multiSelection')) {
                const st = p.getState(editorView.state) as { ranges?: unknown[] } | undefined;
                return Boolean(st?.ranges && st.ranges.length > 0);
              }
              return false;
            });
            if (hasMulti) return;

            // Inside plain inline text, let keydown pass naturally without stopPropagation or preventDefault
            const { selection } = editorView.state;
            const { $from } = selection;
            const isSimpleInlineText =
              selection instanceof TextSelection &&
              selection.empty &&
              $from.parent.isTextblock &&
              $from.parentOffset > 0 &&
              Boolean($from.nodeBefore?.isText);
            if (isSimpleInlineText) return;

            // Stop propagation during document capture phase BEFORE reaching editorView.dom
            // (where ProseMirror's AT_TARGET keydown listener would call event.preventDefault(),
            // which immediately cancels iOS UIKit's hold-to-repeat Backspace and turns the key white).
            event.stopPropagation();

            clearPendingIOSFallback();
            const token = Date.now();
            pendingIOSBackspaceAt = token;
            pendingIOSFallbackTimer = setTimeout(() => {
              pendingIOSFallbackTimer = null;
              if (pendingIOSBackspaceAt !== token) return;
              pendingIOSBackspaceAt = 0;
              if (editorView.isDestroyed || !editorView.editable) return;
              runStructuralBackspace(editor, editorView);
            }, 55);
          };

          const onPointerOrTouchStart = () => {
            streak = 0;
            lastInputWasSingleBackward = false;
          };

          document.addEventListener('keydown', onCaptureKeyDown, true);
          editorView.dom.addEventListener('touchstart', onPointerOrTouchStart, { passive: true });
          editorView.dom.addEventListener('mousedown', onPointerOrTouchStart, { passive: true });

          return {
            destroy() {
              clearPendingIOSFallback();
              document.removeEventListener('keydown', onCaptureKeyDown, true);
              editorView.dom.removeEventListener('touchstart', onPointerOrTouchStart);
              editorView.dom.removeEventListener('mousedown', onPointerOrTouchStart);
            },
          };
        },
        props: {
          handleDOMEvents: {
            beforeinput(view, rawEvent) {
              if (!isMobileTouchDevice()) return false;
              const event = rawEvent as InputEvent;
              const inputType = event.inputType || '';

              if (
                inputType === 'deleteContentBackward' ||
                inputType === 'deleteWordBackward' ||
                inputType === 'deleteSoftLineBackward' ||
                inputType === 'deleteHardLineBackward'
              ) {
                clearPendingIOSFallback();

                // iOS: let UIKit own hold-to-repeat (chars first, then words, like Keep/Notes).
                // preventDefault + custom transactions make iOS drop the pressed key mid-hold.
                if (isIOSDevice()) {
                  const sel = view.state.selection;
                  const simple =
                    sel instanceof TextSelection &&
                    sel.empty &&
                    sel.$from.parent.isTextblock &&
                    sel.$from.parentOffset > 0 &&
                    Boolean(sel.$from.nodeBefore?.isText);
                  if (simple) {
                    lastInputWasSingleBackward = true;
                    return false;
                  }
                }
                (view as unknown as { domObserver?: { forceFlush?: () => void } }).domObserver?.forceFlush?.();

                const currentStreak = bumpStreak();

                // Native iOS/Android word or line backward delete (triggered automatically on hold)
                if (inputType === 'deleteSoftLineBackward' || inputType === 'deleteHardLineBackward') {
                  lastInputWasSingleBackward = false;
                  event.preventDefault();
                  deleteAcceleratedBackward(editor, view, { words: 3 });
                  return true;
                }

                if (inputType === 'deleteWordBackward') {
                  lastInputWasSingleBackward = false;
                  event.preventDefault();
                  const words = currentStreak >= 20 ? 2 : 1;
                  deleteAcceleratedBackward(editor, view, { words });
                  return true;
                }

                // inputType === 'deleteContentBackward'
                const { selection } = view.state;
                const { $from } = selection;
                const isSimpleInlineChar =
                  selection instanceof TextSelection &&
                  selection.empty &&
                  $from.parent.isTextblock &&
                  $from.parentOffset > 0 &&
                  Boolean($from.nodeBefore?.isText);

                // Structural delete (selection, start of paragraph/bullet/checkbox, or inline atom chip)
                if (!isSimpleInlineChar) {
                  lastInputWasSingleBackward = false;
                  event.preventDefault();
                  runStructuralBackspace(editor, view);
                  return true;
                }

                // Progressive hold acceleration after the first 4 precise single-char ticks
                if (currentStreak >= 20) {
                  lastInputWasSingleBackward = false;
                  event.preventDefault();
                  deleteAcceleratedBackward(editor, view, { words: 2 });
                  return true;
                }
                if (currentStreak >= 9) {
                  lastInputWasSingleBackward = false;
                  event.preventDefault();
                  deleteAcceleratedBackward(editor, view, { words: 1 });
                  return true;
                }

                // Ticks 1..4 inside normal text: let WebKit delete 1 character natively so iOS UIKit
                // updates Shift/autocapitalize & autocorrect context identically to Apple Notes!
                lastInputWasSingleBackward = true;
                return false;
              }

              // Any non-backward input (typing letters, Enter, paste) resets the Backspace streak
              lastInputWasSingleBackward = false;
              streak = 0;
              return false;
            },
            keydown(_view, event) {
              if (!isMobileTouchDevice()) return false;
              if (event.key !== 'Backspace' && event.keyCode !== 8) {
                lastInputWasSingleBackward = false;
                streak = 0;
              }
              return false;
            },
          },
        },
        // Fallback acceleration for Android virtual keyboards that mutate DOM directly without cancelable beforeinput
        appendTransaction(transactions, oldState, newState) {
          if (!isMobileTouchDevice() || isIOSDevice()) return null;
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
          if (!transactions.some((t) => t.docChanged)) return null;

          const sizeDelta = oldState.doc.content.size - newState.doc.content.size;
          if (sizeDelta !== 1 || !oldState.selection.empty || !newState.selection.empty) {
            return null;
          }
          if (streak < 9) return null;

          const { $from } = newState.selection;
          if (!$from.parent.isTextblock || $from.parentOffset <= 0) return null;
          const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC', '\uFFFC');
          const wordStartOffset = findWordsStartOffset(textBefore, streak >= 20 ? 2 : 1);
          if (wordStartOffset >= $from.parentOffset) return null;

          const deleteFrom = $from.start() + wordStartOffset;
          const deleteTo = $from.pos;
          if (deleteFrom >= deleteTo) return null;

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
