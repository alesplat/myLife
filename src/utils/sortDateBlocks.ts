import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

type DateBlockOrder = 'asc' | 'desc' | 'original';

function originalOrder(block: ProseMirrorNode): number | null {
  const index = block.attrs.originalOrder;
  return Number.isSafeInteger(index) && index >= 0 ? index : null;
}

function trackOriginalOrder(blocks: ProseMirrorNode[]): ProseMirrorNode[] {
  let next = blocks.reduce((max, block) => Math.max(max, originalOrder(block) ?? -1), -1) + 1;
  const seen = new Set<number>();
  return blocks.map((block) => {
    const index = originalOrder(block);
    if (index !== null && !seen.has(index)) {
      seen.add(index);
      return block;
    }
    return block.type.create({ ...block.attrs, originalOrder: next++ }, block.content, block.marks);
  });
}

export function sortDateBlocks(editor: Editor, direction: DateBlockOrder): void {
  const { doc, tr } = editor.state;
  const slots: { block: ProseMirrorNode; position: number }[] = [];
  doc.forEach((block, position) => {
    if (block.type.name === 'dateSectionBlock' &&
      (direction !== 'original' || originalOrder(block) !== null)) slots.push({ block, position });
  });

  const blocks = slots.map(({ block }) => block);
  let sorted: ProseMirrorNode[];
  if (direction === 'original') {
    sorted = blocks.sort((a, b) => originalOrder(a)! - originalOrder(b)!);
  } else {
    const dateKey = (block: ProseMirrorNode) => {
      const dateIso = typeof block.attrs.dateIso === 'string' ? block.attrs.dateIso.trim() : '';
      if (!dateIso) return '';
      const time = /^\d{2}:\d{2}$/.test(block.attrs.startTime || '') ? block.attrs.startTime : '';
      return `${dateIso}T${time}`;
    };
    const order = direction === 'asc' ? 1 : -1;
    sorted = trackOriginalOrder(blocks).sort((a, b) => {
      const ka = dateKey(a);
      const kb = dateKey(b);
      if (!ka && !kb) return 0;
      if (!ka) return 1;
      if (!kb) return -1;
      return ka === kb ? 0 : ka < kb ? -order : order;
    });
  }

  // Replace only the original slots, from right to left so earlier positions stay valid.
  for (let index = slots.length - 1; index >= 0; index--) {
    const { block, position } = slots[index];
    if (block !== sorted[index]) tr.replaceWith(position, position + block.nodeSize, sorted[index]);
  }
  if (tr.docChanged) editor.view.dispatch(closeHistory(tr));
}
