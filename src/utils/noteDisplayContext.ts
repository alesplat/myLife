import { createContext } from 'react';
import type { NoteLayoutMode } from './noteOutline';

export const NoteDisplayContext = createContext<{ layout: NoteLayoutMode }>({ layout: 'document' });
