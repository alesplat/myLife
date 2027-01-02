import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { outlineMoveContext, outlineMovePlan, moveOutlineTransaction } from '../noteOutlineMove';

const schema = new Schema({
  nodes: {
    doc: { content:'block+' },
    paragraph: { group:'block', content:'inline*' },
    text: { group:'inline' },
    heading: { group:'block', content:'inline*' },
    noteTableOfContents: { group:'block', atom:true },
    dateSectionBlock: { group:'block', content:'block+' },
    constrained: { group:'block', content:'paragraph block*' },
  },
});
const paragraph = (text: string) => schema.node('paragraph', null, schema.text(text));
const heading = (text: string) => schema.node('heading', null, schema.text(text));
const outline = () => schema.node('noteTableOfContents');
const labels = (doc: ReturnType<typeof schema.node>) => Array.from({length:doc.childCount}, (_,i) => doc.child(i).type.name === 'noteTableOfContents' ? 'TOC' : doc.child(i).textContent);

describe('move the outline as an inline block', () => {
  it('moves one or several blocks without changing their content', () => {
    const doc = schema.node('doc',null,[heading('One'),paragraph('Before'),outline(),paragraph('After')]);
    const initial = doc.child(0).nodeSize + doc.child(1).nodeSize;
    const state = EditorState.create({doc});
    const up = moveOutlineTransaction(state, initial, 0)!;
    expect(labels(up.doc)).toEqual(['TOC','One','Before','After']);
    expect(up.selection.from).toBe(0);
    const down = moveOutlineTransaction(state.apply(up), 0, 4)!;
    expect(labels(down.doc)).toEqual(['One','Before','After','TOC']);
    expect(down.doc.textContent).toEqual(doc.textContent);
  });
  it('does not move into a neighboring box or out of a nested date box', () => {
    const date = schema.node('dateSectionBlock',null,[paragraph('Inside'),outline(),paragraph('Last')]);
    const doc = schema.node('doc',null,[paragraph('Outside'),date,heading('Next')]);
    const pos = doc.child(0).nodeSize + 1 + date.child(0).nodeSize;
    expect(outlineMoveContext(doc,pos)?.blocks.length).toBe(3);
    expect(outlineMovePlan(doc,pos,4)).toBeNull();
    const tr = moveOutlineTransaction(EditorState.create({doc}),pos,0)!;
    expect(labels(tr.doc.child(1))).toEqual(['TOC','Inside','Last']);
    expect(tr.doc.child(0).textContent).toBe('Outside');
    expect(tr.doc.child(2).textContent).toBe('Next');
  });
  it('rejects no-op and invalid schema positions', () => {
    const constrained = schema.node('constrained',null,[paragraph('Required'),outline()]);
    const doc = schema.node('doc',null,[constrained]);
    const pos = 1 + constrained.child(0).nodeSize;
    for (const gap of [-1,0,1,2,3]) expect(outlineMovePlan(doc,pos,gap)).toBeNull();
  });
  it('supports undo with a normal editor transaction', () => {
    const doc = schema.node('doc',null,[paragraph('A'),outline(),paragraph('B')]);
    let state = EditorState.create({doc,plugins:[history()]});
    state = state.apply(moveOutlineTransaction(state,doc.child(0).nodeSize,3)!);
    expect(labels(state.doc)).toEqual(['A','B','TOC']);
    expect(undo(state,tr => {state=state.apply(tr);})).toBe(true);
    expect(state.doc.eq(doc)).toBe(true);
  });
});
