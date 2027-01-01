import { createContext } from 'react';
import type { NoteHeadingStyle, NoteLayoutMode } from './noteOutline';

export const NoteDisplayContext = createContext<{
  layout: NoteLayoutMode;
  headingStyles: readonly NoteHeadingStyle[];
  onCreateHeadingStyle: (style: NoteHeadingStyle) => void;
}>({
  layout: 'document',
  headingStyles: [],
  onCreateHeadingStyle: () => {},
});
