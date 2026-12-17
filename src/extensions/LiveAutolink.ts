import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Node as PMNode, MarkType } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { find } from 'linkifyjs';

/**
 * Live autolink: recognises URLs immediately while typing (no need to press
 * space/enter) and also on note load. Updates the link while the URL is being
 * edited and removes auto-generated links that are no longer valid URLs.
 */
const key = new PluginKey('liveAutolink');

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

function processTextblock(
  tr: Transaction,
  block: PMNode,
  blockPos: number,
  linkType: MarkType,
  isLiveEdit: boolean
) {
  if (block.type.spec.code || isInsideCodeBox(tr.doc, blockPos)) return;
  let text = '';
  const posAt: number[] = [];
  block.forEach((child, offset) => {
    const start = blockPos + 1 + offset;
    if (child.isText && child.text) {
      for (let i = 0; i < child.text.length; i++) posAt.push(start + i);
      text += child.text;
    } else {
      posAt.push(start);
      text += '\ufffc';
    }
  });
  if (!text.trim()) return;

  const found = find(text).filter((m) => m.isLink && (m.type === 'url' || m.type === 'email'));
  const valid = new Set(found.map((m) => `${m.start}:${m.end}`));

  // Remove stale auto-generated links (e.g. URL edited / partially deleted) during live edits
  if (isLiveEdit) {
    let i = 0;
    while (i < text.length) {
      const pos = posAt[i];
      const mark = tr.doc.nodeAt(pos)?.marks.find((m) => m.type === linkType);
      if (!mark) { i++; continue; }
      let j = i;
      while (j < text.length && tr.doc.nodeAt(posAt[j])?.marks.some((m) => m.eq(mark))) j++;
      const segText = text.slice(i, j);
      if (isAutoHref(mark.attrs.href || '', segText, true) && !valid.has(`${i}:${j}`)) {
        tr.removeMark(posAt[i], posAt[j - 1] + 1, linkType);
      }
      i = j;
    }
  }

  // Add / update links for detected URLs
  for (const m of found) {
    const from = posAt[m.start];
    const to = posAt[m.end - 1] + 1;
    let hasCodeMark = false;
    let existing: ReturnType<MarkType['isInSet']> = undefined;
    tr.doc.nodesBetween(from, to, (n) => {
      if (!n.isText) return;
      if (n.marks.some((mk) => mk.type.name === 'code')) hasCodeMark = true;
      if (!existing) {
        const foundLink = n.marks.find((mk) => mk.type === linkType);
        if (foundLink) existing = foundLink;
      }
    });
    if (hasCodeMark) continue;

    if (existing) {
      // On initial load, never overwrite existing links; during edits, only update auto-generated links
      if (!isLiveEdit) continue;
      let segStart = m.start;
      while (segStart > 0 && tr.doc.nodeAt(posAt[segStart - 1])?.marks.some((mk) => mk.eq(existing!))) {
        segStart--;
      }
      let segEnd = m.start;
      while (segEnd < text.length && tr.doc.nodeAt(posAt[segEnd])?.marks.some((mk) => mk.eq(existing!))) {
        segEnd++;
      }
      if (!isAutoHref(existing.attrs.href || '', text.slice(segStart, segEnd), true)) continue;
    }

    let covered = true;
    tr.doc.nodesBetween(from, to, (n) => {
      if (n.isText && !n.marks.some((mk) => mk.type === linkType && mk.attrs.href === m.href)) covered = false;
    });
    if (covered) continue;
    tr.removeMark(from, to, linkType);
    tr.addMark(from, to, linkType.create({ href: m.href }));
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
                  processTextblock(tr, node, pos, linkType, !allPreventUpdate);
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
