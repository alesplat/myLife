import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Code2,
  FileAudio,
  ImagePlus,
  Link2,
  Plus,
  SquarePen,
  Table2,
} from 'lucide-react';
import {
  CODE_LANGUAGE_OPTIONS,
  insertCodeBoxIntoEditor,
  insertTextBoxIntoEditor,
  type CodeLanguage,
} from '../extensions/ResizableTextBox';
import { buildNoteCitationHtml } from '../utils/noteCitation';
import { NoteCitationPickerModal } from './NoteCitationPickerModal';
import { ToolbarPopover } from './ToolbarPopover';

const AudioTranscribeModal = lazy(() =>
  import('./AudioTranscribeModal').then((m) => ({ default: m.AudioTranscribeModal }))
);

interface InsertMenuButtonProps {
  editor: Editor | null;
  onPickImage: () => void;
  onApplied?: () => void;
}

const MAX_ROWS = 6;
const MAX_COLS = 6;

export const InsertMenuButton: React.FC<InsertMenuButtonProps> = ({
  editor,
  onPickImage,
  onApplied,
}) => {
  const [open, setOpen] = useState(false);
  const [transcribeOpen, setTranscribeOpen] = useState(false);
  const [citationOpen, setCitationOpen] = useState(false);
  const [subView, setSubView] = useState<'main' | 'table' | 'code'>('main');
  const [hoverRows, setHoverRows] = useState(3);
  const [hoverCols, setHoverCols] = useState(3);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const citationEditorRef = useRef<Editor | null>(null);

  const ready = Boolean(editor && !editor.isDestroyed);
  const isInInsertedBlock =
    ready &&
    (editor!.isActive('table') || editor!.isActive('resizableTextBox'));

  useEffect(() => {
    if (!ready && open) {
      setOpen(false);
      setSubView('main');
    }
  }, [ready, open]);

  const handleClose = () => {
    setOpen(false);
    setSubView('main');
  };

  const handleToggle = () => {
    if (!ready) return;
    if (open) {
      handleClose();
    } else {
      setSubView('main');
      setOpen(true);
    }
  };

  const insertGrid = (rows: number, cols: number) => {
    if (!editor || editor.isDestroyed) return;
    editor
      .chain()
      .focus()
      .insertTable({ rows, cols, withHeaderRow: true })
      .command(({ tr }) => {
        const paragraphType = tr.doc.type.schema.nodes.paragraph;
        if (!paragraphType) return true;
        const { $from } = tr.selection;
        for (let d = $from.depth; d > 0; d--) {
          const node = $from.node(d);
          if (node.type.name === 'table') {
            const tablePos = $from.before(d);
            const parentDepth = d - 1;
            const parent = $from.node(parentDepth);
            const indexInParent = $from.index(parentDepth);

            const needsBelow =
              indexInParent + 1 >= parent.childCount ||
              parent.child(indexInParent + 1).type.name !== 'paragraph';
            const needsAbove = indexInParent === 0;

            if (needsBelow) {
              tr.insert(tablePos + node.nodeSize, paragraphType.create());
            }
            if (needsAbove) {
              tr.insert(tablePos, paragraphType.create());
            }
            break;
          }
        }
        return true;
      })
      .run();

    handleClose();
    onApplied?.();
  };

  return (
    <div ref={anchorRef} className="m3-dropdown-anchor">
      <button
        type="button"
        className={`m3-dropdown-trigger tb-insert-trigger ${open ? 'open' : ''} ${
          isInInsertedBlock ? 'tonal' : ''
        }`}
        disabled={!ready}
        aria-label="Inserisci elemento (immagine, video/audio, tabella, box testo, codice)"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Inserisci (immagine, video/audio, tabella, box di testo, codice)"
        onMouseDown={(e) => e.preventDefault()}
        onClick={handleToggle}
      >
        <Plus size={14} />
        <ChevronDown size={11} className={`m3-dropdown-chevron ${open ? 'open' : ''}`} />
      </button>

      <ToolbarPopover
        open={open}
        anchorRef={anchorRef}
        onClose={handleClose}
        align="end"
        className="m3-dropdown-menu tb-insert-popover"
        role="menu"
        ariaLabel="Inserisci elemento"
      >
        {() =>
          subView === 'main' ? (
            <>
              <div className="m3-dropdown-header">Inserisci</div>
              <div className="tb-insert-list">
                <button
                  type="button"
                  role="menuitem"
                  className="tb-insert-item"
                  disabled={!ready}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!ready) return;
                    citationEditorRef.current = editor;
                    handleClose();
                    setCitationOpen(true);
                  }}
                >
                  <span className="tb-insert-icon">
                    <Link2 size={15} />
                  </span>
                  <span className="tb-insert-text">
                    <span className="tb-insert-label">Cita nota o box data</span>
                    <span className="tb-insert-desc">Inserisci link cliccabile a una nota</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="tb-insert-item"
                  disabled={!ready}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!ready) return;
                    handleClose();
                    onPickImage();
                  }}
                >
                  <span className="tb-insert-icon">
                    <ImagePlus size={15} />
                  </span>
                  <span className="tb-insert-text">
                    <span className="tb-insert-label">Immagine</span>
                    <span className="tb-insert-desc">Carica file o incolla con Ctrl+V</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="tb-insert-item"
                  disabled={!ready}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!ready) return;
                    handleClose();
                    setTranscribeOpen(true);
                  }}
                >
                  <span className="tb-insert-icon">
                    <FileAudio size={15} />
                  </span>
                  <span className="tb-insert-text">
                    <span className="tb-insert-label">Aggiungi video/audio</span>
                    <span className="tb-insert-desc">Trascrivi file o microfono (Groq / Gemini)</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className={`tb-insert-item ${ready && editor!.isActive('table') ? 'active' : ''}`}
                  disabled={!ready}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setSubView('table')}
                >
                  <span className="tb-insert-icon">
                    <Table2 size={15} />
                  </span>
                  <span className="tb-insert-text">
                    <span className="tb-insert-label">Tabella</span>
                    <span className="tb-insert-desc">Scegli righe e colonne</span>
                  </span>
                  <ChevronRight size={14} className="tb-insert-arrow" />
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className={`tb-insert-item ${
                    ready &&
                    editor!.isActive('resizableTextBox') &&
                    !editor!.isActive('resizableTextBox', { isCode: true })
                      ? 'active'
                      : ''
                  }`}
                  disabled={!ready}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    insertTextBoxIntoEditor(editor);
                    handleClose();
                    onApplied?.();
                  }}
                >
                  <span className="tb-insert-icon">
                    <SquarePen size={15} />
                  </span>
                  <span className="tb-insert-text">
                    <span className="tb-insert-label">Box di testo</span>
                    <span className="tb-insert-desc">Riquadro libero posizionabile</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className={`tb-insert-item ${
                    ready && editor!.isActive('resizableTextBox', { isCode: true }) ? 'active' : ''
                  }`}
                  disabled={!ready}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setSubView('code')}
                >
                  <span className="tb-insert-icon">
                    <Code2 size={15} />
                  </span>
                  <span className="tb-insert-text">
                    <span className="tb-insert-label">Blocco codice</span>
                    <span className="tb-insert-desc">Python, C, C++, SQL in Inconsolata</span>
                  </span>
                  <ChevronRight size={14} className="tb-insert-arrow" />
                </button>
              </div>
            </>
          ) : subView === 'code' ? (
            <div className="tb-insert-sub">
              <button
                type="button"
                className="tb-insert-back"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setSubView('main')}
              >
                <ArrowLeft size={13} />
                <span>Linguaggio blocco codice</span>
              </button>
              <div className="tb-insert-list">
                {CODE_LANGUAGE_OPTIONS.map((opt) => {
                  const desc =
                    opt.value === 'python'
                      ? 'Evidenziazione Python (.py)'
                      : opt.value === 'c'
                        ? 'Evidenziazione linguaggio C (.c / .h)'
                        : opt.value === 'cpp'
                          ? 'Evidenziazione C++ (.cpp / STL)'
                          : opt.value === 'sql'
                            ? 'Evidenziazione query SQL (.sql)'
                            : 'Monospace Inconsolata senza colori';
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="menuitem"
                      className="tb-insert-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        insertCodeBoxIntoEditor(editor, opt.value as CodeLanguage);
                        handleClose();
                        onApplied?.();
                      }}
                    >
                      <span className="tb-insert-icon">
                        <Code2 size={14} />
                      </span>
                      <span className="tb-insert-text">
                        <span className="tb-insert-label">{opt.label}</span>
                        <span className="tb-insert-desc">{desc}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="tb-insert-sub">
              <button
                type="button"
                className="tb-insert-back"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setSubView('main')}
              >
                <ArrowLeft size={13} />
                <span>
                  Inserisci tabella ({hoverRows} × {hoverCols})
                </span>
              </button>
              <div
                className="table-grid-picker"
                onMouseLeave={() => {
                  setHoverRows(3);
                  setHoverCols(3);
                }}
              >
                {Array.from({ length: MAX_ROWS }).map((_, rIdx) => (
                  <div key={rIdx} className="table-grid-row">
                    {Array.from({ length: MAX_COLS }).map((__, cIdx) => {
                      const r = rIdx + 1;
                      const c = cIdx + 1;
                      const active = r <= hoverRows && c <= hoverCols;
                      return (
                        <button
                          key={cIdx}
                          type="button"
                          className={`table-grid-cell ${active ? 'active' : ''}`}
                          aria-label={`Inserisci tabella ${r} righe per ${c} colonne`}
                          onMouseEnter={() => {
                            setHoverRows(r);
                            setHoverCols(c);
                          }}
                          onClick={() => insertGrid(r, c)}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="table-grid-hint">
                Clicca per inserire (le opzioni di modifica appaiono sulla tabella)
              </div>
            </div>
          )
        }
      </ToolbarPopover>

      {transcribeOpen && (
        <Suspense fallback={null}>
          <AudioTranscribeModal
            open
            editor={editor}
            onClose={() => setTranscribeOpen(false)}
            onInserted={onApplied}
          />
        </Suspense>
      )}

      <NoteCitationPickerModal
        open={citationOpen}
        onSelect={(targetNote) => {
          const targetEditor =
            editor && !editor.isDestroyed ? editor : citationEditorRef.current;
          if (!targetEditor || targetEditor.isDestroyed) return;
          const html = `${buildNoteCitationHtml(targetNote)}&nbsp;`;
          targetEditor.chain().focus().insertContent(html).run();
          onApplied?.();
        }}
        onClose={() => {
          setCitationOpen(false);
          citationEditorRef.current = null;
        }}
      />
    </div>
  );
};
