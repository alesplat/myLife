import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

export function sortDateBlocks(editor: Editor, direction: 'asc' | 'desc'): void {
  const { doc, tr } = editor.state;
  const slots: { block: ProseMirrorNode; position: number }[] = [];
  doc.forEach((block, position) => {
    if (block.type.name === 'dateSectionBlock') slots.push({ block, position });
  });

  const dateKey = (block: ProseMirrorNode) =>
    `${block.attrs.dateIso || ''}T${/^\d{2}:\d{2}$/.test(block.attrs.startTime || '') ? block.attrs.startTime : ''}`;
  const order = direction === 'asc' ? 1 : -1;
  const sorted = slots.map(({ block }) => block)
    .sort((a, b) => order * dateKey(a).localeCompare(dateKey(b)));

  // Replace only the original slots, from right to left so earlier positions stay valid.
  for (let index = slots.length - 1; index >= 0; index--) {
    const { block, position } = slots[index];
    if (block !== sorted[index]) tr.replaceWith(position, position + block.nodeSize, sorted[index]);
  }
  if (tr.docChanged) editor.view.dispatch(closeHistory(tr));
}
