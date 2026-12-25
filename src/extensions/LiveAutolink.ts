import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Mark, Node as PMNode, MarkType } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { find } from 'linkifyjs';

/**
 * Live autolink: recognises URLs immediately while typing (no need to press
 * space/enter) and also on note load. Updates the link while the URL is being
 * edited and removes auto-generated links that are no longer valid URLs.
 */
const key = new PluginKey('liveAutolink');
const LINK_CANDIDATE_RE = /[.@:]/;

/** Auto-generated if the href matches the visible URL/email text (or is an active edit of one). */
function isAutoHref(href: string, text: string, allowPrefixEdit: boolean): boolean {
  const trimmedText = text.trim();
  if (!trimmedText) return false;
  const strip = (s: string) =>
    s.replace(/^[a-z]+:\/\//i, '').replace(/^mailto:/i, '').replace(/\/+$/, '');
  const h = strip(href).toLowerCase();
  const t = strip(trimmedText).toLowerCase();
  if (!h || !t) return false;
  if (h === t) return true;
  if (!allowPrefixEdit) return false;
  // Treat as an auto-link being edited ONLY if the visible text still looks like a URL/email/protocol
  const looksLikeUrlOrEmail =
    /^(?:https?:\/\/|mailto:|www\.)/i.test(trimmedText) ||
    (trimmedText.includes('.') && !/\s/.test(trimmedText)) ||
    (trimmedText.includes('@') && !/\s/.test(trimmedText));
  if (!looksLikeUrlOrEmail) return false;
  return h.startsWith(t) || t.startsWith(h);
}

function isInsideCodeBox(doc: PMNode, pos: number): boolean {
  try {
    const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
    for (let d = $pos.depth; d > 0; d--) {
      const ancestor = $pos.node(d);
      if (ancestor.type.spec.code) return true;
      if (ancestor.type.name === 'resizableTextBox' && ancestor.attrs?.isCode) return true;
    }
  } catch {
    // ignore invalid position
  }
  return false;
}

function isTouchKeyboardEnv(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches)
  );
}

function processTextblock(
  tr: Transaction,
  block: PMNode,
  blockPos: number,
  linkType: MarkType,
  isLiveEdit: boolean,
  deferAtCursorPos: number | null = null
) {
  if (block.type.spec.code || isInsideCodeBox(tr.doc, blockPos)) return;
  let text = '';
  const posAt: number[] = [];
  const linkMarkAt: Array<Mark | null> = [];
  const hasCodeAt: boolean[] = [];
  const isTextAt: boolean[] = [];
  let hasAnyLinkMark = false;

  block.forEach((child, offset) => {
    const start = blockPos + 1 + offset;
    if (child.isText && child.text) {
      const linkMark = child.marks.find((m) => m.type === linkType) ?? null;
      const hasCode = child.marks.some((m) => m.type.name === 'code');
      if (linkMark) hasAnyLinkMark = true;
      for (let i = 0; i < child.text.length; i++) {
        posAt.push(start + i);
        linkMarkAt.push(linkMark);
        hasCodeAt.push(hasCode);
        isTextAt.push(true);
      }
      text += child.text;
    } else {
      posAt.push(start);
      linkMarkAt.push(null);
      hasCodeAt.push(false);
      isTextAt.push(false);
      text += '\ufffc';
    }
  });
  if (!text.trim()) return;
  if (!hasAnyLinkMark && !LINK_CANDIDATE_RE.test(text)) return;

  const found = LINK_CANDIDATE_RE.test(text)
    ? find(text).filter((m) => m.isLink && (m.type === 'url' || m.type === 'email'))
    : [];
  const valid = found.length > 0 ? new Set(found.map((m) => `${m.start}:${m.end}`)) : null;

  // Remove stale auto-generated links (e.g. URL edited / partially deleted) during live edits
  if (isLiveEdit && hasAnyLinkMark) {
    let i = 0;
    while (i < text.length) {
      const mark = linkMarkAt[i];
      if (!mark) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < text.length && linkMarkAt[j]?.eq(mark)) j++;
      const segFrom = posAt[i];
      const segTo = posAt[j - 1] + 1;
      const touchesActiveMobileToken =
        deferAtCursorPos !== null && deferAtCursorPos >= segFrom && deferAtCursorPos <= segTo;
      const segText = text.slice(i, j);
      if (
        !touchesActiveMobileToken &&
        isAutoHref(mark.attrs.href || '', segText, true) &&
        !(valid && valid.has(`${i}:${j}`))
      ) {
        tr.removeMark(segFrom, segTo, linkType);
        for (let k = i; k < j; k++) linkMarkAt[k] = null;
      }
      i = j;
    }
  }

  // Add / update links for detected URLs
  for (const m of found) {
    const from = posAt[m.start];
    const to = posAt[m.end - 1] + 1;
    // On mobile virtual keyboards (iOS/Android), splitting/wrapping the active text node under the
    // live caret into an <a> resets UITextInput context and flips the keyboard to UPPERCASE mid-word.
    // Defer linkifying that token until the user types a space/Enter or moves the caret past it.
    if (deferAtCursorPos !== null && deferAtCursorPos >= from && deferAtCursorPos <= to) {
      continue;
    }
    let hasCodeMark = false;
    let existing: Mark | null = null;
    for (let k = m.start; k < m.end; k++) {
      if (!isTextAt[k]) continue;
      if (hasCodeAt[k]) {
        hasCodeMark = true;
        break;
      }
      if (!existing && linkMarkAt[k]) {
        existing = linkMarkAt[k];
      }
    }
    if (hasCodeMark) continue;

    if (existing) {
      // On initial load, never overwrite existing links; during edits, only update auto-generated links
      if (!isLiveEdit) continue;
      let segStart = m.start;
      while (segStart > 0 && linkMarkAt[segStart - 1]?.eq(existing)) {
        segStart--;
      }
      let segEnd = m.start;
      while (segEnd < text.length && linkMarkAt[segEnd]?.eq(existing)) {
        segEnd++;
      }
      if (!isAutoHref(existing.attrs.href || '', text.slice(segStart, segEnd), true)) continue;
    }

    let covered = true;
    for (let k = m.start; k < m.end; k++) {
      if (isTextAt[k] && !(linkMarkAt[k] && linkMarkAt[k]!.attrs.href === m.href)) {
        covered = false;
        break;
      }
    }
    if (covered) continue;

    const nextMark = linkType.create({ href: m.href });
    tr.removeMark(from, to, linkType);
    tr.addMark(from, to, nextMark);
    for (let k = m.start; k < m.end; k++) {
      if (isTextAt[k]) linkMarkAt[k] = nextMark;
    }
  }
}

export const LiveAutolink = Extension.create({
  name: 'liveAutolink',
  onCreate() {
    if (!this.editor || this.editor.isDestroyed) return;
    // Recognise plain-text URLs already present in the note when it is opened
    const { state, view } = this.editor;
    const linkType = state.schema.marks.link;
    if (!linkType) return;
    const tr = state.tr;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'resizableTextBox' && node.attrs?.isCode) return false;
      if (node.type.spec.code) return false;
      if (node.isTextblock) {
        processTextblock(tr, node, pos, linkType, false);
        return false;
      }
      return true;
    });
    if (tr.docChanged) {
      tr.setMeta(key, true);
      tr.setMeta('addToHistory', false);
      tr.setMeta('preventUpdate', true);
      view.dispatch(tr);
    }
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        appendTransaction: (transactions, _old, newState) => {
          if (
            !transactions.some((t) => t.docChanged) ||
            transactions.some((t) => t.getMeta(key)) ||
            transactions.some((t) => Boolean(t.getMeta('history$')))
          ) {
            return null;
          }
          const linkType = newState.schema.marks.link;
          if (!linkType) return null;

          // Collect changed ranges in the new document
          const ranges: Array<[number, number]> = [];
          transactions.forEach((t, idx) => {
            if (!t.docChanged) return;
            t.mapping.maps.forEach((map, mi) => {
              map.forEach((_os, _oe, ns, ne) => {
                let a = ns, b = ne;
                for (let k = mi + 1; k < t.mapping.maps.length; k++) {
                  a = t.mapping.maps[k].map(a, -1);
                  b = t.mapping.maps[k].map(b, 1);
                }
                for (let k = idx + 1; k < transactions.length; k++) {
                  a = transactions[k].mapping.map(a, -1);
                  b = transactions[k].mapping.map(b, 1);
                }
                ranges.push([a, b]);
              });
            });
          });
          if (!ranges.length) return null;

          const allPreventUpdate = transactions
            .filter((t) => t.docChanged)
            .every((t) => Boolean(t.getMeta('preventUpdate')));
          const isLiveEdit = !allPreventUpdate;
          const deferAtCursorPos =
            isLiveEdit && isTouchKeyboardEnv() && newState.selection.empty
              ? newState.selection.from
              : null;

          const tr = newState.tr;
          const size = newState.doc.content.size;
          const seen = new Set<number>();
          for (const [a, b] of ranges) {
            const from = Math.max(0, Math.min(a, size));
            const to = Math.max(from, Math.min(b, size));
            newState.doc.nodesBetween(from, to, (node, pos) => {
              if (node.type.name === 'resizableTextBox' && node.attrs?.isCode) return false;
              if (node.type.spec.code) return false;
              if (node.isTextblock) {
                if (!seen.has(pos)) {
                  seen.add(pos);
                  processTextblock(tr, node, pos, linkType, isLiveEdit, deferAtCursorPos);
                }
                return false;
              }
              return true;
            });
          }
          if (!tr.docChanged) return null;
          tr.setMeta(key, true);
          tr.setMeta('addToHistory', false);
          if (allPreventUpdate) {
            tr.setMeta('preventUpdate', true);
          }
          return tr;
        },
      }),
    ];
  },
});
