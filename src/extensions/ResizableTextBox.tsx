import React, { useEffect, useRef, useState } from 'react';
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  Code2,
  Copy,
  GripHorizontal,
  Move,
  PanelLeft,
  PanelRight,
  Trash2,
} from 'lucide-react';
import {
  getPositioningContainer,
  syncEditorMinHeightForFreeImages,
  useFloatingToolbarPlacement,
  type ImageAlign,
} from './ResizableImage';
import {
  CODE_LANGUAGE_OPTIONS,
  buildCodeBoxDecorations,
  normalizeCodeLanguage,
  type CodeLanguage,
} from '../utils/codeHighlighter';

export type TextBoxAlign = ImageAlign;
export type { CodeLanguage };
export { CODE_LANGUAGE_OPTIONS };

export const INCONSOLATA_FONT_FAMILY = '"Inconsolata", monospace';

const codeHighlightPluginKey = new PluginKey('codeBoxSyntaxHighlight');

const DEFAULT_TEXTBOX_WIDTH = 280;
const DEFAULT_CODEBOX_WIDTH = 420;
const MIN_TEXTBOX_WIDTH = 120;
const MIN_TEXTBOX_HEIGHT = 44;

type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export function insertTextBoxIntoEditor(
  editor: Editor | null,
  opts?: { code?: boolean; codeLang?: CodeLanguage }
): void {
  if (!editor || editor.isDestroyed) return;

  const isCode = Boolean(opts?.code);
  const codeLang: CodeLanguage = isCode ? normalizeCodeLanguage(opts?.codeLang) : 'plain';
  const { state } = editor;
  const tbType = state.schema.nodes.resizableTextBox;
  const pType = state.schema.nodes.paragraph;
  if (!tbType || !pType) return;

  const textBoxNode = tbType.create(
    {
      width: isCode ? DEFAULT_CODEBOX_WIDTH : DEFAULT_TEXTBOX_WIDTH,
      height: null,
      align: 'left',
      x: null,
      y: null,
      isCode,
      codeLang,
    },
    pType.create()
  );

  editor
    .chain()
    .focus()
    .insertContent(textBoxNode.toJSON())
    .command(({ tr }) => {
      const { $from } = tr.selection;
      for (let d = $from.depth; d > 0; d--) {
        const node = $from.node(d);
        if (node.type.name === 'resizableTextBox') {
          const boxPos = $from.before(d);
          const parentDepth = d - 1;
          const parent = $from.node(parentDepth);
          const indexInParent = $from.index(parentDepth);

          const needsBelow =
            indexInParent + 1 >= parent.childCount ||
            parent.child(indexInParent + 1).type.name !== 'paragraph';
          const needsAbove = indexInParent === 0;

          if (needsBelow || needsAbove) {
            if (needsBelow) {
              tr.insert(boxPos + node.nodeSize, pType.create());
            }
            if (needsAbove) {
              tr.insert(boxPos, pType.create());
            }
            const shiftedBoxPos = needsAbove ? boxPos + 2 : boxPos;
            const innerPos = Math.min(shiftedBoxPos + 2, tr.doc.content.size);
            tr.setSelection(TextSelection.near(tr.doc.resolve(innerPos)));
          }
          break;
        }
      }
      return true;
    })
    .run();
}

export function insertCodeBoxIntoEditor(
  editor: Editor | null,
  codeLang: CodeLanguage = 'python'
): void {
  insertTextBoxIntoEditor(editor, { code: true, codeLang });
}

const ResizableTextBoxNodeView: React.FC<NodeViewProps> = ({
  node,
  selected,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
}) => {
  const isCode = Boolean(node.attrs.isCode);
  const codeLang: CodeLanguage = isCode ? normalizeCodeLanguage(node.attrs.codeLang) : 'plain';
  const storedWidth =
    typeof node.attrs.width === 'number'
      ? node.attrs.width
      : isCode
        ? DEFAULT_CODEBOX_WIDTH
        : DEFAULT_TEXTBOX_WIDTH;
  const storedHeight = typeof node.attrs.height === 'number' ? node.attrs.height : null;
  const align = (node.attrs.align as TextBoxAlign) || 'left';
  const storedX = typeof node.attrs.x === 'number' ? node.attrs.x : 0;
  const storedY = typeof node.attrs.y === 'number' ? node.attrs.y : 0;

  const frameRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);
  const activePointerCleanupRef = useRef<(() => void) | null>(null);

  const [liveWidth, setLiveWidth] = useState<number>(storedWidth);
  const [liveHeight, setLiveHeight] = useState<number | null>(storedHeight);
  const [livePos, setLivePos] = useState<{ x: number; y: number }>({ x: storedX, y: storedY });
  const [isResizing, setIsResizing] = useState(false);
  const [isMovingFree, setIsMovingFree] = useState(false);
  const [isFocusedInside, setIsFocusedInside] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activePointerCleanupRef.current?.();
      activePointerCleanupRef.current = null;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyCode = () => {
    const lines: string[] = [];
    node.forEach((child) => {
      lines.push(child.textContent.replace(/\u00a0/g, ' '));
    });
    const raw = lines.join('\n');
    if (!raw || !navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(raw)
      .then(() => {
        if (!mountedRef.current) return;
        setCopiedCode(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          if (mountedRef.current) setCopiedCode(false);
        }, 1500);
      })
      .catch(() => {
        // ignore clipboard errors
      });
  };

  useEffect(() => {
    if (!isResizing && !isMovingFree) {
      setLiveWidth(storedWidth);
      setLiveHeight(storedHeight);
    }
  }, [storedWidth, storedHeight, isResizing, isMovingFree]);

  useEffect(() => {
    if (!isMovingFree && !isResizing) {
      setLivePos({ x: storedX, y: storedY });
    }
  }, [storedX, storedY, isMovingFree, isResizing]);

  // Track whether editor selection is currently inside this text box
  useEffect(() => {
    const updateFocus = () => {
      if (editor.isDestroyed || typeof getPos !== 'function') {
        setIsFocusedInside(false);
        return;
      }
      const pos = getPos();
      if (typeof pos !== 'number') {
        setIsFocusedInside(false);
        return;
      }
      const { from, to } = editor.state.selection;
      const end = pos + node.nodeSize;
      setIsFocusedInside(from >= pos && to <= end);
    };
    const handleBlur = () => setIsFocusedInside(false);
    updateFocus();
    editor.on('selectionUpdate', updateFocus);
    editor.on('focus', updateFocus);
    editor.on('blur', handleBlur);
    return () => {
      editor.off('selectionUpdate', updateFocus);
      editor.off('focus', updateFocus);
      editor.off('blur', handleBlur);
    };
  }, [editor, getPos, node.nodeSize]);

  // Keep parent container tall enough and clamp free-positioned box inside container width
  const isFreeAlign = align === 'free';
  const wasFreeAlignRef = useRef(isFreeAlign);
  const freeTextContent = isFreeAlign ? node.textContent : null;
  useEffect(() => {
    const wasFree = wasFreeAlignRef.current;
    wasFreeAlignRef.current = isFreeAlign;
    if (!isFreeAlign && !wasFree) return;
    const containerEl = getPositioningContainer(frameRef.current);
    const raf = requestAnimationFrame(() => syncEditorMinHeightForFreeImages(containerEl));
    return () => {
      cancelAnimationFrame(raf);
      if (isFreeAlign) {
        requestAnimationFrame(() => syncEditorMinHeightForFreeImages(containerEl));
      }
    };
  }, [isFreeAlign, isMovingFree, livePos.x, livePos.y, liveWidth, liveHeight, freeTextContent]);

  const getContainerInnerWidth = (containerEl: HTMLElement): number => {
    const style = window.getComputedStyle(containerEl);
    const padL = parseFloat(style.paddingLeft) || 0;
    const padR = parseFloat(style.paddingRight) || 0;
    return Math.max(MIN_TEXTBOX_WIDTH, Math.floor(containerEl.clientWidth - padL - padR));
  };

  const enableFreePosition = () => {
    const frameEl = frameRef.current;
    const containerEl = getPositioningContainer(frameEl);
    if (!frameEl || !containerEl) {
      updateAttributes({ align: 'free', x: 0, y: 0 });
      return;
    }
    const frameRect = frameEl.getBoundingClientRect();
    const containerRect = containerEl.getBoundingClientRect();
    const innerW = getContainerInnerWidth(containerEl);
    const curW = Math.min(innerW, Math.max(MIN_TEXTBOX_WIDTH, Math.round(frameRect.width)));
    const curX = Math.max(
      0,
      Math.min(innerW - curW, Math.round(frameRect.left - containerRect.left))
    );
    const curY = Math.max(0, Math.round(frameRect.top - containerRect.top));
    setLivePos({ x: curX, y: curY });
    setLiveWidth(curW);
    updateAttributes({ align: 'free', x: curX, y: curY, width: curW });
  };

  /**
   * Starts dragging the text box from either the toolbar handle or any of its 4 borders.
   * If the box is not yet in `free` mode, it seamlessly converts to `free` at its exact visual position.
   */
  const startBorderOrFreeMove = (e: React.PointerEvent<HTMLElement>) => {
    if (isResizing || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const frameEl = frameRef.current;
    const containerEl = getPositioningContainer(frameEl);
    if (!frameEl || !containerEl) return;

    activePointerCleanupRef.current?.();

    const frameRect = frameEl.getBoundingClientRect();
    const containerRect = containerEl.getBoundingClientRect();
    const innerW = getContainerInnerWidth(containerEl);
    const clampedW = Math.min(innerW, Math.max(MIN_TEXTBOX_WIDTH, Math.round(frameRect.width)));

    const initX =
      align === 'free'
        ? Math.max(0, Math.min(innerW - clampedW, livePos.x))
        : Math.max(0, Math.min(innerW - clampedW, Math.round(frameRect.left - containerRect.left)));
    const initY =
      align === 'free'
        ? Math.max(0, livePos.y)
        : Math.max(0, Math.round(frameRect.top - containerRect.top));

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const maxX = Math.max(0, innerW - clampedW);

    let moved = align === 'free';
    let latestX = initX;
    let latestY = initY;

    if (align === 'free') {
      setIsMovingFree(true);
    }

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      if (!moved) {
        if (Math.hypot(dx, dy) < 4) return;
        moved = true;
        setIsMovingFree(true);
        setLiveWidth(clampedW);
      }
      latestX = Math.round(Math.min(maxX, Math.max(0, initX + dx)));
      latestY = Math.round(Math.max(0, initY + dy));
      setLivePos({ x: latestX, y: latestY });
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (activePointerCleanupRef.current === cleanup) {
        activePointerCleanupRef.current = null;
      }
    };

    const onUp = () => {
      cleanup();
      if (!mountedRef.current || editor.isDestroyed) return;
      setIsMovingFree(false);
      if (moved) {
        updateAttributes({ align: 'free', x: latestX, y: latestY, width: clampedW });
      }
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  /**
   * 8-direction resize (horizontal, vertical, and corners) with strict container clamping
   * so the box can never overflow outside its parent note or date block.
   */
  const startResize = (dir: ResizeDirection, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const frameEl = frameRef.current;
    const containerEl = getPositioningContainer(frameEl);
    if (!frameEl) return;

    activePointerCleanupRef.current?.();

    const rect = frameEl.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initW = Math.round(rect.width);
    const initH = Math.round(rect.height);
    const initX = livePos.x;
    const initY = livePos.y;
    const innerW = containerEl ? getContainerInnerWidth(containerEl) : 800;

    const resizeE = dir.includes('e');
    const resizeW = dir.includes('w');
    const resizeS = dir.includes('s');
    const resizeN = dir.includes('n');

    setIsResizing(true);
    let latestW = initW;
    let latestH: number | null = liveHeight;
    let latestX = initX;
    let latestY = initY;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;

      if (resizeE) {
        const maxW = align === 'free' ? Math.max(MIN_TEXTBOX_WIDTH, innerW - initX) : innerW;
        latestW = Math.round(Math.min(maxW, Math.max(MIN_TEXTBOX_WIDTH, initW + dx)));
        setLiveWidth(latestW);
      } else if (resizeW) {
        if (align === 'free') {
          const rightEdge = initX + initW;
          const nextX = Math.round(
            Math.max(0, Math.min(rightEdge - MIN_TEXTBOX_WIDTH, initX + dx))
          );
          latestX = nextX;
          latestW = Math.round(Math.min(innerW - nextX, rightEdge - nextX));
          setLivePos((p) => ({ ...p, x: latestX }));
          setLiveWidth(latestW);
        } else {
          latestW = Math.round(Math.min(innerW, Math.max(MIN_TEXTBOX_WIDTH, initW - dx)));
          setLiveWidth(latestW);
        }
      }

      if (resizeS) {
        latestH = Math.round(Math.max(MIN_TEXTBOX_HEIGHT, initH + dy));
        setLiveHeight(latestH);
      } else if (resizeN) {
        if (align === 'free') {
          const bottomEdge = initY + initH;
          const nextY = Math.round(
            Math.max(0, Math.min(bottomEdge - MIN_TEXTBOX_HEIGHT, initY + dy))
          );
          latestY = nextY;
          latestH = Math.round(Math.max(MIN_TEXTBOX_HEIGHT, bottomEdge - nextY));
          setLivePos((p) => ({ ...p, y: latestY }));
          setLiveHeight(latestH);
        } else {
          latestH = Math.round(Math.max(MIN_TEXTBOX_HEIGHT, initH - dy));
          setLiveHeight(latestH);
        }
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (activePointerCleanupRef.current === cleanup) {
        activePointerCleanupRef.current = null;
      }
    };

    const onUp = () => {
      cleanup();
      if (!mountedRef.current || editor.isDestroyed) return;
      setIsResizing(false);
      const attrs: Record<string, unknown> = { width: latestW };
      if (resizeS || resizeN) attrs.height = latestH;
      if (align === 'free') {
        attrs.x = latestX;
        attrs.y = latestY;
      }
      updateAttributes(attrs);
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const displayAlign: TextBoxAlign = isMovingFree ? 'free' : align;
  const isFree = displayAlign === 'free';
  const showControls = selected || isFocusedInside || isResizing || isMovingFree;
  const activeAlignBtn = (target: TextBoxAlign) =>
    `note-img-tb-btn ${displayAlign === target ? 'active' : ''}`;

  const { placement: toolbarPlacement, recalc: recalcToolbar } = useFloatingToolbarPlacement(
    frameRef,
    showControls,
    240,
    [displayAlign, livePos.x, livePos.y, liveWidth, liveHeight]
  );

  const wrapperStyle: React.CSSProperties | undefined = isFree
    ? {
        position: 'absolute',
        left: `${livePos.x}px`,
        top: `${livePos.y}px`,
        maxWidth: `calc(100% - ${livePos.x}px)`,
        zIndex: isMovingFree || showControls ? 16 : 6,
      }
    : undefined;

  const frameStyle: React.CSSProperties = {
    width: `${liveWidth}px`,
    maxWidth: '100%',
    minHeight: liveHeight ? `${liveHeight}px` : undefined,
  };

  return (
    <NodeViewWrapper
      className={`note-textbox-node align-${displayAlign} ${showControls ? 'is-selected' : ''} ${
        isResizing ? 'is-resizing' : ''
      } ${isMovingFree ? 'is-moving-free' : ''}`}
      style={wrapperStyle}
      data-align={displayAlign}
    >
      <div
        ref={frameRef}
        className={`note-textbox-frame ${isCode ? 'is-code-box' : ''}`}
        style={frameStyle}
        onMouseEnter={recalcToolbar}
      >
        {/* Invisible border grab zones (cursor turns into hand/grab near the box edges) */}
        <div
          className="note-textbox-border-grab border-top"
          contentEditable={false}
          title="Trascina il box di testo"
          onPointerDown={startBorderOrFreeMove}
        />
        <div
          className="note-textbox-border-grab border-bottom"
          contentEditable={false}
          title="Trascina il box di testo"
          onPointerDown={startBorderOrFreeMove}
        />
        <div
          className="note-textbox-border-grab border-left"
          contentEditable={false}
          title="Trascina il box di testo"
          onPointerDown={startBorderOrFreeMove}
        />
        <div
          className="note-textbox-border-grab border-right"
          contentEditable={false}
          title="Trascina il box di testo"
          onPointerDown={startBorderOrFreeMove}
        />

        {/* Top handle + floating positioning toolbar */}
        <div
          className={`note-textbox-toolbar note-image-toolbar ${showControls ? 'visible' : ''} ${
            toolbarPlacement.below ? 'toolbar-below' : ''
          } toolbar-align-${toolbarPlacement.align}`}
          contentEditable={false}
          onMouseDown={(e) => e.preventDefault()}
        >
          <span
            className="note-img-drag-grip"
            title="Trascina il box di testo ovunque nella nota"
            onPointerDown={startBorderOrFreeMove}
          >
            <GripHorizontal size={13} />
          </span>

          <span className="note-img-tb-sep" />

          <button
            type="button"
            className={activeAlignBtn('left')}
            title="Allinea a sinistra"
            onClick={() => updateAttributes({ align: 'left', x: null, y: null })}
          >
            <AlignLeft size={12} />
          </button>
          <button
            type="button"
            className={activeAlignBtn('center')}
            title="Centra"
            onClick={() => updateAttributes({ align: 'center', x: null, y: null })}
          >
            <AlignCenter size={12} />
          </button>
          <button
            type="button"
            className={activeAlignBtn('right')}
            title="Allinea a destra"
            onClick={() => updateAttributes({ align: 'right', x: null, y: null })}
          >
            <AlignRight size={12} />
          </button>
          <button
            type="button"
            className={activeAlignBtn('float-left')}
            title="Affianca a sinistra (il testo scorre a destra)"
            onClick={() => updateAttributes({ align: 'float-left', x: null, y: null })}
          >
            <PanelLeft size={12} />
          </button>
          <button
            type="button"
            className={activeAlignBtn('float-right')}
            title="Affianca a destra (il testo scorre a sinistra)"
            onClick={() => updateAttributes({ align: 'float-right', x: null, y: null })}
          >
            <PanelRight size={12} />
          </button>
          <button
            type="button"
            className={activeAlignBtn('free')}
            title="Posizione libera: trascina il box ovunque, anche accanto al testo"
            onClick={() => {
              if (!isFree) enableFreePosition();
            }}
          >
            <Move size={12} />
          </button>

          <span className="note-img-tb-sep" />

          <button
            type="button"
            className="note-img-tb-btn danger"
            title="Elimina box di testo"
            onClick={() => deleteNode()}
          >
            <Trash2 size={12} />
          </button>
        </div>

        {/* Code block language bar (Python / C / C++ / Testo) + copy */}
        {isCode && (
          <div
            className="note-codebox-header"
            contentEditable={false}
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="note-codebox-lang-pills" role="radiogroup" aria-label="Linguaggio codice">
              <Code2 size={12} className="note-codebox-icon" />
              {CODE_LANGUAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={codeLang === opt.value}
                  className={`note-codebox-lang-btn ${codeLang === opt.value ? 'active' : ''}`}
                  title={`Evidenziazione sintassi: ${opt.label}`}
                  onClick={() => updateAttributes({ codeLang: opt.value })}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="note-codebox-copy-btn"
              title="Copia codice negli appunti"
              onClick={handleCopyCode}
            >
              {copiedCode ? <Check size={11} /> : <Copy size={11} />}
              <span>{copiedCode ? 'Copiato' : 'Copia'}</span>
            </button>
          </div>
        )}

        {/* Editable rich text body */}
        <NodeViewContent className="note-textbox-content" />

        {/* 8-direction resize handles (left, right, top, bottom + 4 corners) */}
        {showControls && (
          <>
            <div
              className="note-image-resize-handle handle-left"
              title="Ridimensiona larghezza"
              contentEditable={false}
              onPointerDown={(e) => startResize('w', e)}
            />
            <div
              className="note-image-resize-handle handle-right"
              title="Ridimensiona larghezza"
              contentEditable={false}
              onPointerDown={(e) => startResize('e', e)}
            />
            <div
              className="note-textbox-resize-v handle-top"
              title="Allunga o riduci verso l'alto"
              contentEditable={false}
              onPointerDown={(e) => startResize('n', e)}
            />
            <div
              className="note-textbox-resize-v handle-bottom"
              title="Allunga o riduci verso il basso"
              contentEditable={false}
              onPointerDown={(e) => startResize('s', e)}
            />
            <div
              className="note-image-resize-corner corner-tl"
              title="Ridimensiona"
              contentEditable={false}
              onPointerDown={(e) => startResize('nw', e)}
            />
            <div
              className="note-image-resize-corner corner-tr"
              title="Ridimensiona"
              contentEditable={false}
              onPointerDown={(e) => startResize('ne', e)}
            />
            <div
              className="note-image-resize-corner corner-bl"
              title="Ridimensiona"
              contentEditable={false}
              onPointerDown={(e) => startResize('sw', e)}
            />
            <div
              className="note-image-resize-corner corner-br"
              title="Ridimensiona"
              contentEditable={false}
              onPointerDown={(e) => startResize('se', e)}
            />
          </>
        )}
      </div>
    </NodeViewWrapper>
  );
};

export const ResizableTextBox = Node.create({
  name: 'resizableTextBox',
  group: 'block',
  content: 'block+',
  defining: true,
  draggable: false,
  isolating: true,

  addAttributes() {
    return {
      width: {
        default: DEFAULT_TEXTBOX_WIDTH,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-width');
          const parsed = raw ? parseInt(raw, 10) : NaN;
          return Number.isFinite(parsed) && parsed >= MIN_TEXTBOX_WIDTH
            ? parsed
            : DEFAULT_TEXTBOX_WIDTH;
        },
        renderHTML: (attributes) =>
          attributes.width ? { 'data-width': String(attributes.width) } : {},
      },
      height: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-height');
          const parsed = raw ? parseInt(raw, 10) : NaN;
          return Number.isFinite(parsed) && parsed >= MIN_TEXTBOX_HEIGHT ? parsed : null;
        },
        renderHTML: (attributes) =>
          typeof attributes.height === 'number' ? { 'data-height': String(attributes.height) } : {},
      },
      align: {
        default: 'left',
        parseHTML: (element) =>
          (element.getAttribute('data-align') as TextBoxAlign) || 'left',
        renderHTML: (attributes) => ({
          'data-align': attributes.align || 'left',
        }),
      },
      x: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-x');
          const parsed = raw !== null ? parseInt(raw, 10) : NaN;
          return Number.isFinite(parsed) ? parsed : null;
        },
        renderHTML: (attributes) =>
          typeof attributes.x === 'number' ? { 'data-x': String(attributes.x) } : {},
      },
      y: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-y');
          const parsed = raw !== null ? parseInt(raw, 10) : NaN;
          return Number.isFinite(parsed) ? parsed : null;
        },
        renderHTML: (attributes) =>
          typeof attributes.y === 'number' ? { 'data-y': String(attributes.y) } : {},
      },
      isCode: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-code-box') === 'true',
        renderHTML: (attributes) => (attributes.isCode ? { 'data-code-box': 'true' } : {}),
      },
      codeLang: {
        default: 'python',
        parseHTML: (element) => {
          const raw = element.getAttribute('data-code-lang');
          if (raw) return normalizeCodeLanguage(raw);
          return element.getAttribute('data-code-box') === 'true' ? 'python' : 'plain';
        },
        renderHTML: (attributes) =>
          attributes.isCode && attributes.codeLang
            ? { 'data-code-lang': String(attributes.codeLang) }
            : {},
      },
    };
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        if (!this.editor.isActive('resizableTextBox', { isCode: true })) {
          return false;
        }
        return this.editor.commands.insertContent({ type: 'text', text: '\u00a0'.repeat(4) });
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: codeHighlightPluginKey,
        state: {
          init: (_, { doc }) => buildCodeBoxDecorations(doc),
          apply: (tr, oldSet) => (tr.docChanged ? buildCodeBoxDecorations(tr.doc) : oldSet),
        },
        props: {
          decorations(state) {
            return codeHighlightPluginKey.getState(state);
          },
          handleDOMEvents: {
            copy(view, event) {
              const { selection } = view.state;
              if (selection.empty || !event.clipboardData) return false;
              const { $from } = selection;
              let insideCode = false;
              for (let d = $from.depth; d > 0; d--) {
                const n = $from.node(d);
                if (n.type.name === 'resizableTextBox' && n.attrs?.isCode) {
                  insideCode = true;
                  break;
                }
              }
              if (!insideCode) return false;
              const raw = view.state.doc.textBetween(selection.from, selection.to, '\n');
              if (!raw.includes('\u00a0')) return false;
              event.preventDefault();
              event.clipboardData.setData('text/plain', raw.replace(/\u00a0/g, ' '));
              return true;
            },
          },
        },
      }),
    ];
  },

  parseHTML() {
    return [{ tag: 'div[data-note-textbox]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-note-textbox': 'true',
        class: 'note-textbox-export',
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ResizableTextBoxNodeView);
  },
});
