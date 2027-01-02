import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, type EditorState, type Transaction } from '@tiptap/pm/state';

/** The outline can move only among siblings in its current note/date box. */
export function outlineMoveContext(doc: PMNode, pos: number) {
  if (!Number.isInteger(pos) || pos < 0 || pos >= doc.content.size) return null;
  const resolved = doc.resolve(pos);
  if (resolved.textOffset || resolved.nodeAfter?.type.name !== 'noteTableOfContents') return null;
  const parent = resolved.parent;
  const start = resolved.start();
  const index = resolved.index();
  const blocks: { node: PMNode; pos: number }[] = [];
  parent.forEach((node, offset) => blocks.push({ node, pos: start + offset }));
  return { parent, start, index, blocks };
}

/** A target is a gap index in the original sibling list (0 = before first).
 * Replacing the affected range in one transaction keeps content, undo and
 * serialization intact, and validates the parent schema before moving. */
export function outlineMovePlan(doc: PMNode, pos: number, targetGap: number) {
  const context = outlineMoveContext(doc, pos);
  if (!context || !Number.isInteger(targetGap)) return null;
  const { parent, blocks, index, start } = context;
  if (targetGap === 0 && blocks[0]?.node.type.name === 'noteStylePresets') return null;
  if (targetGap < 0 || targetGap > blocks.length || targetGap === index || targetGap === index + 1) return null;
  const newIndex = targetGap > index ? targetGap - 1 : targetGap;
  const first = Math.min(index, newIndex);
  const last = Math.max(index, newIndex);
  const affected = blocks.slice(first, last + 1).map(block => block.node);
  const [outline] = affected.splice(index - first, 1);
  affected.splice(newIndex - first, 0, outline);
  const replacement = Fragment.fromArray(affected);
  if (!parent.canReplace(first, last + 1, replacement)) return null;
  const from = blocks[first].pos;
  const end = last + 1 < blocks.length ? blocks[last + 1].pos : start + parent.content.size;
  const movedPos = from + affected.slice(0, newIndex - first).reduce((size, node) => size + node.nodeSize, 0);
  return { from, to: end, replacement, movedPos };
}

export function moveOutlineTransaction(state: EditorState, pos: number, targetGap: number): Transaction | null {
  const plan = outlineMovePlan(state.doc, pos, targetGap);
  if (!plan) return null;
  const tr = state.tr.replaceWith(plan.from, plan.to, plan.replacement);
  return tr.setSelection(NodeSelection.create(tr.doc, plan.movedPos)).scrollIntoView();
}
