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

/** Auto-generated if the href is just the visible text (with optional protocol). */
function isAutoHref(href: string, text: string): boolean {
  const strip = (s: string) => s.replace(/^[a-z]+:\/\//i, '').replace(/^mailto:/i, '').replace(/\/$/, '');
  const h = strip(href).toLowerCase();
  const t = strip(text).toLowerCase();
  // Prefix relation covers links being extended or shortened while typing
  return !!t && (h.startsWith(t) || t.startsWith(h));
}

function processTextblock(tr: Transaction, block: PMNode, blockPos: number, linkType: MarkType) {
  if (block.type.spec.code) return;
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

  // Remove stale auto-generated links (e.g. URL edited / partially deleted)
  let i = 0;
  while (i < text.length) {
    const pos = posAt[i];
    const mark = tr.doc.nodeAt(pos)?.marks.find((m) => m.type === linkType);
    if (!mark) { i++; continue; }
    let j = i;
    while (j < text.length && tr.doc.nodeAt(posAt[j])?.marks.some((m) => m.eq(mark))) j++;
    const segText = text.slice(i, j);
    if (isAutoHref(mark.attrs.href || '', segText) && !valid.has(`${i}:${j}`)) {
      tr.removeMark(posAt[i], posAt[j - 1] + 1, linkType);
    }
    i = j;
  }

  // Add / update links for detected URLs
  for (const m of found) {
    const from = posAt[m.start];
    const to = posAt[m.end - 1] + 1;
    const existing = tr.doc.nodeAt(from)?.marks.find((mk) => mk.type === linkType);
    if (existing) {
      // Text currently covered by the existing link starting here
      let segEnd = m.start;
      while (segEnd < text.length && tr.doc.nodeAt(posAt[segEnd])?.marks.some((mk) => mk.eq(existing))) segEnd++;
      if (!isAutoHref(existing.attrs.href || '', text.slice(m.start, segEnd))) continue; // manual link: keep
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
    // Recognise links already present in the note when it is opened
    const { state, view } = this.editor;
    const linkType = state.schema.marks.link;
    if (!linkType) return;
    const tr = state.tr;
    state.doc.descendants((node, pos) => {
      if (node.isTextblock) {
        processTextblock(tr, node, pos, linkType);
        return false;
      }
      return true;
    });
    if (tr.docChanged) {
      tr.setMeta(key, true);
      tr.setMeta('addToHistory', false);
      view.dispatch(tr);
    }
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        appendTransaction: (transactions, _old, newState) => {
          if (!transactions.some((t) => t.docChanged) || transactions.some((t) => t.getMeta(key))) return null;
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

          const tr = newState.tr;
          const size = newState.doc.content.size;
          const seen = new Set<number>();
          for (const [a, b] of ranges) {
            const from = Math.max(0, Math.min(a, size));
            const to = Math.max(from, Math.min(b, size));
            newState.doc.nodesBetween(from, to, (node, pos) => {
              if (node.isTextblock) {
                if (!seen.has(pos)) {
                  seen.add(pos);
                  processTextblock(tr, node, pos, linkType);
                }
                return false;
              }
              return true;
            });
          }
          if (!tr.docChanged) return null;
          tr.setMeta(key, true);
          return tr;
        },
      }),
    ];
  },
});
