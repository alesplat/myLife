import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface TextRange {
  from: number;
  to: number;
}

interface MultiSelectionState {
  ranges: TextRange[];
  decorations: DecorationSet;
}

const EMPTY_MULTI_SELECTION_STATE: MultiSelectionState = {
  ranges: [],
  decorations: DecorationSet.empty,
};

function createMultiSelectionState(doc: PMNode, ranges: TextRange[]): MultiSelectionState {
  if (ranges.length === 0) return EMPTY_MULTI_SELECTION_STATE;
  const decos = ranges.map((r) =>
    Decoration.inline(r.from, r.to, { class: 'multi-selection-range' })
  );
  return {
    ranges,
    decorations: DecorationSet.create(doc, decos),
  };
}

interface MultiSelectionMeta {
  add?: TextRange;
  addMany?: TextRange[];
  clear?: boolean;
  keep?: boolean;
  set?: TextRange[];
}

export const multiSelectionPluginKey = new PluginKey<MultiSelectionState>('multiSelection');

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function normalizeRanges(ranges: TextRange[], docSize: number): TextRange[] {
  const valid = ranges
    .map((r) => ({
      from: Math.max(0, Math.min(docSize, r.from)),
      to: Math.max(0, Math.min(docSize, r.to)),
    }))
    .filter((r) => r.from < r.to)
    .sort((a, b) => a.from - b.from || a.to - b.to);

  const merged: TextRange[] = [];
  for (const r of valid) {
    const prev = merged[merged.length - 1];
    if (prev && r.from <= prev.to) {
      prev.to = Math.max(prev.to, r.to);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

function findWordRangeAtPos(doc: PMNode, pos: number): TextRange | null {
  const clamped = Math.max(0, Math.min(doc.content.size, pos));
  const $pos = doc.resolve(clamped);
  if (!$pos.parent.isTextblock) return null;

  const parentStart = $pos.start();
  const offsetInParent = $pos.parentOffset;

  // Build exact Unicode code-point buffer with exact doc positions and UTF-16 lengths
  const units: Array<{ char: string; start: number; end: number }> = [];
  $pos.parent.forEach((child, childOffset) => {
    if (child.isText && child.text) {
      const text = child.text;
      for (let i = 0; i < text.length; ) {
        const cp = text.codePointAt(i)!;
        const unitLen = cp > 0xffff ? 2 : 1;
        units.push({
          char: text.slice(i, i + unitLen),
          start: parentStart + childOffset + i,
          end: parentStart + childOffset + i + unitLen,
        });
        i += unitLen;
      }
    } else {
      units.push({
        char: '\u0000',
        start: parentStart + childOffset,
        end: parentStart + childOffset + child.nodeSize,
      });
    }
  });

  if (units.length === 0) return null;

  // Locate index corresponding to offsetInParent
  const targetDocPos = parentStart + offsetInParent;
  let idx = units.findIndex((u) => u.end > targetDocPos);
  if (idx === -1) idx = units.length - 1;

  // If clicked immediately after a word (e.g. space or end of line), snap left into that word
  if (!WORD_CHAR_RE.test(units[idx].char) && idx > 0 && WORD_CHAR_RE.test(units[idx - 1].char)) {
    idx = idx - 1;
  }

  if (!WORD_CHAR_RE.test(units[idx].char)) {
    // Select single non-word non-null character if not on a word
    if (units[idx].char === '\u0000') return null;
    return { from: units[idx].start, to: units[idx].end };
  }

  let startIdx = idx;
  let endIdx = idx;
  while (startIdx > 0 && WORD_CHAR_RE.test(units[startIdx - 1].char)) {
    startIdx--;
  }
  while (endIdx + 1 < units.length && WORD_CHAR_RE.test(units[endIdx + 1].char)) {
    endIdx++;
  }

  const from = units[startIdx].start;
  const to = units[endIdx].end;
  return from < to ? { from, to } : null;
}

export function getAllSelectedRanges(state: EditorState): TextRange[] {
  const pluginState = multiSelectionPluginKey.getState(state);
  const saved = pluginState?.ranges || [];
  const all: TextRange[] = [...saved];
  if (!state.selection.empty) {
    all.push({ from: state.selection.from, to: state.selection.to });
  }
  return normalizeRanges(all, state.doc.content.size);
}

export function hasMultiSelection(editor: Editor | null): boolean {
  if (!editor || editor.isDestroyed) return false;
  const pluginState = multiSelectionPluginKey.getState(editor.state);
  return Boolean(pluginState && pluginState.ranges.length > 0);
}

function rangeFullyHasMark(doc: PMNode, from: number, to: number, markType: NonNullable<EditorState['schema']['marks'][string]>): boolean {
  let hasText = false;
  let allMarked = true;
  doc.nodesBetween(from, to, (node) => {
    if (!allMarked) return false;
    if (node.isText && node.text) {
      hasText = true;
      if (!markType.isInSet(node.marks)) {
        allMarked = false;
        return false;
      }
    }
    return true;
  });
  return hasText && allMarked;
}

export function toggleMarkAcrossSelections(editor: Editor, markName: string): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const markType = state.schema.marks[markName];
  if (!markType) return false;

  const ranges = getAllSelectedRanges(state);
  if (ranges.length === 0) return false;

  // Remove only if every text node across all selected ranges already carries the mark
  const allHaveMark = ranges.every((r) => rangeFullyHasMark(state.doc, r.from, r.to, markType));
  let tr = state.tr.setMeta(multiSelectionPluginKey, { keep: true } satisfies MultiSelectionMeta);
  for (const r of ranges) {
    if (allHaveMark) {
      tr = tr.removeMark(r.from, r.to, markType);
    } else {
      tr = tr.addMark(r.from, r.to, markType.create());
    }
  }
  view.dispatch(tr);
  view.focus();
  return true;
}

export function setFontSizeAcrossSelections(editor: Editor, sizePx: string | null): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const markType = state.schema.marks.fontSize;
  if (!markType) return false;

  const ranges = getAllSelectedRanges(state);
  if (ranges.length === 0) return false;

  let tr = state.tr.setMeta(multiSelectionPluginKey, { keep: true } satisfies MultiSelectionMeta);
  for (const r of ranges) {
    tr = tr.removeMark(r.from, r.to, markType);
    if (sizePx) {
      tr = tr.addMark(r.from, r.to, markType.create({ size: sizePx }));
    }
  }
  view.dispatch(tr);
  view.focus();
  return true;
}

export function setFontFamilyAcrossSelections(editor: Editor, family: string | null): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const markType = state.schema.marks.fontFamily;
  if (!markType) return false;

  const ranges = getAllSelectedRanges(state);
  if (ranges.length === 0) return false;

  let tr = state.tr.setMeta(multiSelectionPluginKey, { keep: true } satisfies MultiSelectionMeta);
  for (const r of ranges) {
    tr = tr.removeMark(r.from, r.to, markType);
    if (family) {
      tr = tr.addMark(r.from, r.to, markType.create({ family }));
    }
  }
  view.dispatch(tr);
  view.focus();
  return true;
}

export function setTextColorAcrossSelections(editor: Editor, color: string | null): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const markType = state.schema.marks.textColor;
  if (!markType) return false;

  const ranges = getAllSelectedRanges(state);
  if (ranges.length === 0) return false;

  let tr = state.tr.setMeta(multiSelectionPluginKey, { keep: true } satisfies MultiSelectionMeta);
  for (const r of ranges) {
    tr = tr.removeMark(r.from, r.to, markType);
    if (color) {
      tr = tr.addMark(r.from, r.to, markType.create({ color }));
    }
  }
  view.dispatch(tr);
  view.focus();
  return true;
}

export function setTextHighlightAcrossSelections(editor: Editor, color: string | null): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const markType = state.schema.marks.textHighlight;
  if (!markType) return false;

  const ranges = getAllSelectedRanges(state);
  if (ranges.length === 0) return false;

  let tr = state.tr.setMeta(multiSelectionPluginKey, { keep: true } satisfies MultiSelectionMeta);
  for (const r of ranges) {
    tr = tr.removeMark(r.from, r.to, markType);
    if (color) {
      tr = tr.addMark(r.from, r.to, markType.create({ color }));
    }
  }
  view.dispatch(tr);
  view.focus();
  return true;
}

export function setLineHeightAcrossSelections(editor: Editor, lineHeight: string | null): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const ranges = getAllSelectedRanges(state);
  if (ranges.length === 0) return false;

  const visitedParagraphs = new Set<number>();
  let tr = state.tr.setMeta(multiSelectionPluginKey, { keep: true } satisfies MultiSelectionMeta);

  for (const r of ranges) {
    state.doc.nodesBetween(r.from, r.to, (node, pos) => {
      if (node.type.name === 'paragraph' && !visitedParagraphs.has(pos)) {
        visitedParagraphs.add(pos);
        tr = tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          lineHeight: lineHeight || null,
        });
      }
    });
  }

  view.dispatch(tr);
  view.focus();
  return true;
}

export function setTextAlignAcrossSelections(
  editor: Editor,
  alignment: 'left' | 'center' | 'right'
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { state, view } = editor;
  const ranges = getAllSelectedRanges(state);
  if (ranges.length === 0) return false;

  const visitedParagraphs = new Set<number>();
  let tr = state.tr.setMeta(multiSelectionPluginKey, { keep: true } satisfies MultiSelectionMeta);

  for (const r of ranges) {
    state.doc.nodesBetween(r.from, r.to, (node, pos) => {
      if (node.type.name === 'paragraph' && !visitedParagraphs.has(pos)) {
        visitedParagraphs.add(pos);
        tr = tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          textAlign: alignment === 'left' ? null : alignment,
        });
      }
    });
  }

  view.dispatch(tr);
  view.focus();
  return true;
}

function serializeRangesForClipboard(state: EditorState, ranges: TextRange[]) {
  const textParts: string[] = [];
  const htmlParts: string[] = [];
  const serializer = DOMSerializer.fromSchema(state.schema);

  for (const r of ranges) {
    textParts.push(state.doc.textBetween(r.from, r.to, '\n'));
    const slice = state.doc.slice(r.from, r.to);
    const div = document.createElement('div');
    div.appendChild(serializer.serializeFragment(slice.content));
    htmlParts.push(div.innerHTML);
  }

  return {
    text: textParts.join('\n'),
    html: htmlParts.join('<br>'),
  };
}

export const MultiSelection = Extension.create({
  name: 'multiSelection',

  addKeyboardShortcuts() {
    return {
      'Mod-b': () => {
        if (!hasMultiSelection(this.editor)) return false;
        return toggleMarkAcrossSelections(this.editor, 'bold');
      },
      'Mod-i': () => {
        if (!hasMultiSelection(this.editor)) return false;
        return toggleMarkAcrossSelections(this.editor, 'italic');
      },
      'Mod-u': () => {
        if (!hasMultiSelection(this.editor)) return false;
        return toggleMarkAcrossSelections(this.editor, 'underline');
      },
    };
  },

  addProseMirrorPlugins() {
    let cleanupActiveDrag: (() => void) | null = null;
    return [
      new Plugin<MultiSelectionState>({
        key: multiSelectionPluginKey,

        view() {
          return {
            destroy() {
              cleanupActiveDrag?.();
              cleanupActiveDrag = null;
            },
          };
        },

        state: {
          init: () => EMPTY_MULTI_SELECTION_STATE,
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(multiSelectionPluginKey) as MultiSelectionMeta | undefined;
            if (meta?.clear) {
              return prev.ranges.length === 0 ? prev : EMPTY_MULTI_SELECTION_STATE;
            }
            if (meta?.set) {
              return createMultiSelectionState(
                newState.doc,
                normalizeRanges(meta.set, newState.doc.content.size)
              );
            }

            let nextRanges = prev.ranges;
            if (tr.docChanged && nextRanges.length > 0) {
              if (!meta?.keep) {
                // Any direct typing/paste clears saved multi-selection
                return EMPTY_MULTI_SELECTION_STATE;
              }
              nextRanges = normalizeRanges(
                nextRanges.map((r) => ({
                  from: tr.mapping.map(r.from, 1),
                  to: tr.mapping.map(r.to, -1),
                })),
                newState.doc.content.size
              );
            }

            if (meta?.add) {
              nextRanges = normalizeRanges(
                [...nextRanges, meta.add],
                newState.doc.content.size
              );
            }

            if (meta?.addMany && meta.addMany.length > 0) {
              nextRanges = normalizeRanges(
                [...nextRanges, ...meta.addMany],
                newState.doc.content.size
              );
            }

            return nextRanges === prev.ranges
              ? prev
              : createMultiSelectionState(newState.doc, nextRanges);
          },
        },

        props: {
          decorations(state) {
            return multiSelectionPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
          },

          handleDOMEvents: {
            mousedown(view, event) {
              if (event.button !== 0) return false;
              const targetEl = event.target as HTMLElement | null;
              if (
                targetEl?.closest(
                  'a[href], button, input, select, textarea, .note-image-toolbar, .note-date-block-header'
                )
              ) {
                return false;
              }

              const pluginState = multiSelectionPluginKey.getState(view.state);
              const { selection } = view.state;

              if (event.ctrlKey || event.metaKey) {
                // Take deterministic control of Ctrl+Click / Ctrl+Double-Click / Ctrl+Drag
                // so browser quirks never break Word-style multi-selection.
                event.preventDefault();
                view.focus();

                const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
                if (!hit) return true;

                const toAdd: TextRange[] = [];
                if (!selection.empty) {
                  toAdd.push({ from: selection.from, to: selection.to });
                }

                // Ctrl + Double-Click -> select ONLY the clicked word and preserve previous highlights
                if (event.detail === 2) {
                  const wordRange = findWordRangeAtPos(view.state.doc, hit.pos);
                  if (wordRange) {
                    toAdd.push(wordRange);
                    let tr = view.state.tr.setMeta(multiSelectionPluginKey, {
                      addMany: toAdd,
                      keep: true,
                    } satisfies MultiSelectionMeta);
                    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(wordRange.to)));
                    view.dispatch(tr);
                  } else if (toAdd.length > 0) {
                    view.dispatch(
                      view.state.tr.setMeta(multiSelectionPluginKey, {
                        addMany: toAdd,
                        keep: true,
                      } satisfies MultiSelectionMeta)
                    );
                  }
                  return true;
                }

                // Ctrl + Triple-Click -> select the full paragraph and preserve previous highlights
                if (event.detail >= 3) {
                  const $pos = view.state.doc.resolve(hit.pos);
                  if ($pos.parent.isTextblock && $pos.start() < $pos.end()) {
                    const paraRange = { from: $pos.start(), to: $pos.end() };
                    toAdd.push(paraRange);
                    let tr = view.state.tr.setMeta(multiSelectionPluginKey, {
                      addMany: toAdd,
                      keep: true,
                    } satisfies MultiSelectionMeta);
                    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(paraRange.to)));
                    view.dispatch(tr);
                  }
                  return true;
                }

                // Ctrl + Single-Click / Drag -> save any existing selection, then track live drag
                cleanupActiveDrag?.();
                const anchorPos = hit.pos;
                let initTr = view.state.tr.setSelection(
                  TextSelection.near(view.state.doc.resolve(anchorPos))
                );
                if (toAdd.length > 0) {
                  initTr = initTr.setMeta(multiSelectionPluginKey, {
                    addMany: toAdd,
                    keep: true,
                  } satisfies MultiSelectionMeta);
                }
                view.dispatch(initTr);

                let didDrag = false;
                let latestHeadPos = anchorPos;

                const onMouseMove = (moveEv: MouseEvent) => {
                  if (view.isDestroyed) {
                    cleanupDrag();
                    return;
                  }
                  const moveHit = view.posAtCoords({ left: moveEv.clientX, top: moveEv.clientY });
                  if (!moveHit) return;
                  if (moveHit.pos !== anchorPos) didDrag = true;
                  if (moveHit.pos === latestHeadPos) return;
                  latestHeadPos = moveHit.pos;
                  const maxPos = view.state.doc.content.size;
                  const clampedAnchor = Math.max(0, Math.min(maxPos, anchorPos));
                  const clampedHead = Math.max(0, Math.min(maxPos, latestHeadPos));
                  const tr = view.state.tr
                    .setSelection(
                      TextSelection.between(
                        view.state.doc.resolve(clampedAnchor),
                        view.state.doc.resolve(clampedHead)
                      )
                    )
                    .setMeta(multiSelectionPluginKey, { keep: true } satisfies MultiSelectionMeta);
                  view.dispatch(tr);
                };

                const cleanupDrag = () => {
                  window.removeEventListener('mousemove', onMouseMove);
                  window.removeEventListener('mouseup', onMouseUp);
                  window.removeEventListener('blur', onMouseUp);
                  if (cleanupActiveDrag === cleanupDrag) {
                    cleanupActiveDrag = null;
                  }
                };

                const onMouseUp = () => {
                  cleanupDrag();
                  if (view.isDestroyed) return;
                  if (didDrag && latestHeadPos !== anchorPos) {
                    const maxPos = view.state.doc.content.size;
                    const from = Math.max(0, Math.min(maxPos, Math.min(anchorPos, latestHeadPos)));
                    const to = Math.max(0, Math.min(maxPos, Math.max(anchorPos, latestHeadPos)));
                    if (from < to) {
                      const tr = view.state.tr
                        .setSelection(TextSelection.near(view.state.doc.resolve(to)))
                        .setMeta(multiSelectionPluginKey, {
                          add: { from, to },
                          keep: true,
                        } satisfies MultiSelectionMeta);
                      view.dispatch(tr);
                    }
                  }
                };

                cleanupActiveDrag = cleanupDrag;
                window.addEventListener('mousemove', onMouseMove);
                window.addEventListener('mouseup', onMouseUp);
                window.addEventListener('blur', onMouseUp);
                return true;
              }

              if (pluginState && pluginState.ranges.length > 0) {
                view.dispatch(
                  view.state.tr.setMeta(multiSelectionPluginKey, {
                    clear: true,
                  } satisfies MultiSelectionMeta)
                );
              }
              return false;
            },

            keydown(view, event) {
              const pluginState = multiSelectionPluginKey.getState(view.state);
              if (!pluginState || pluginState.ranges.length === 0) return false;

              if (event.key === 'Escape') {
                view.dispatch(
                  view.state.tr.setMeta(multiSelectionPluginKey, {
                    clear: true,
                  } satisfies MultiSelectionMeta)
                );
                return true;
              }

              if (event.key === 'Backspace' || event.key === 'Delete') {
                const ranges = getAllSelectedRanges(view.state);
                if (ranges.length === 0) return false;
                event.preventDefault();
                let tr = view.state.tr.setMeta(multiSelectionPluginKey, {
                  clear: true,
                } satisfies MultiSelectionMeta);
                for (let i = ranges.length - 1; i >= 0; i--) {
                  tr = tr.delete(ranges[i].from, ranges[i].to);
                }
                view.dispatch(tr);
                return true;
              }

              if (
                !event.ctrlKey &&
                !event.metaKey &&
                (event.key === 'ArrowLeft' ||
                  event.key === 'ArrowRight' ||
                  event.key === 'ArrowUp' ||
                  event.key === 'ArrowDown')
              ) {
                view.dispatch(
                  view.state.tr.setMeta(multiSelectionPluginKey, {
                    clear: true,
                  } satisfies MultiSelectionMeta)
                );
              }
              return false;
            },

            copy(view, event) {
              const pluginState = multiSelectionPluginKey.getState(view.state);
              if (!pluginState || pluginState.ranges.length === 0) return false;
              const ranges = getAllSelectedRanges(view.state);
              if (ranges.length === 0 || !event.clipboardData) return false;

              event.preventDefault();
              const { text, html } = serializeRangesForClipboard(view.state, ranges);
              event.clipboardData.setData('text/plain', text);
              event.clipboardData.setData('text/html', html);
              return true;
            },

            cut(view, event) {
              const pluginState = multiSelectionPluginKey.getState(view.state);
              if (!pluginState || pluginState.ranges.length === 0) return false;
              const ranges = getAllSelectedRanges(view.state);
              if (ranges.length === 0 || !event.clipboardData) return false;

              event.preventDefault();
              const { text, html } = serializeRangesForClipboard(view.state, ranges);
              event.clipboardData.setData('text/plain', text);
              event.clipboardData.setData('text/html', html);

              let tr = view.state.tr.setMeta(multiSelectionPluginKey, {
                clear: true,
              } satisfies MultiSelectionMeta);
              for (let i = ranges.length - 1; i >= 0; i--) {
                tr = tr.delete(ranges[i].from, ranges[i].to);
              }
              view.dispatch(tr);
              return true;
            },
          },
        },
      }),
    ];
  },
});
