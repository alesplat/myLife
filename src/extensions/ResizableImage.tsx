import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Node, mergeAttributes, type Editor } from '@tiptap/core';
import { ReactNodeViewRenderer, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import { multiSelectionPluginKey } from './MultiSelection';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  Crop,
  GripHorizontal,
  Move,
  PanelLeft,
  PanelRight,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';

export type ImageAlign = 'left' | 'center' | 'right' | 'float-left' | 'float-right' | 'free';

const MAX_IMAGE_DIM = 1400;
const MIN_IMAGE_WIDTH = 64;

// In-memory fallback clipboard for Cut/Paste inside the app when Clipboard API restricts image/html
let internalCutImage: {
  src: string;
  alt: string;
  width: number | null;
  align: ImageAlign;
  x: number | null;
  y: number | null;
} | null = null;

export function getPositioningContainer(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null;
  return (el.closest('.note-date-block-content') ||
    el.closest('.ProseMirror')) as HTMLElement | null;
}

export function syncEditorMinHeightForFreeImages(containerEl: HTMLElement | null) {
  if (!containerEl) return;
  const freeNodes = Array.from(
    containerEl.querySelectorAll<HTMLElement>(
      '.note-image-node.align-free, .note-textbox-node.align-free, .note-table-node.align-free'
    )
  ).filter((nodeEl) => getPositioningContainer(nodeEl) === containerEl);
  if (freeNodes.length === 0) {
    containerEl.style.minHeight = '';
    return;
  }
  let maxBottom = 0;
  freeNodes.forEach((nodeEl) => {
    const bottom = nodeEl.offsetTop + nodeEl.offsetHeight + 48;
    if (bottom > maxBottom) maxBottom = bottom;
  });
  containerEl.style.minHeight = maxBottom > 0 ? `${Math.ceil(maxBottom)}px` : '';
}

export interface FloatingToolbarPlacement {
  below: boolean;
  align: 'center' | 'left' | 'right';
}

function getClippingAncestor(el: HTMLElement | null): HTMLElement | null {
  let cur = el?.parentElement || null;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const style = window.getComputedStyle(cur);
    const oy = style.overflowY;
    const ox = style.overflowX;
    if (
      oy === 'auto' ||
      oy === 'scroll' ||
      oy === 'hidden' ||
      oy === 'clip' ||
      ox === 'hidden' ||
      ox === 'clip'
    ) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

export function computeFloatingToolbarPlacement(
  frameEl: HTMLElement | null,
  estimatedToolbarWidth = 260
): FloatingToolbarPlacement {
  if (!frameEl) return { below: false, align: 'center' };
  const frameRect = frameEl.getBoundingClientRect();
  const clipEl = getClippingAncestor(frameEl);
  const clipRect = clipEl
    ? clipEl.getBoundingClientRect()
    : {
        top: 0,
        left: 0,
        right: window.innerWidth,
        bottom: window.innerHeight,
      };

  const effectiveTop = Math.max(0, clipRect.top);
  const effectiveLeft = Math.max(0, clipRect.left);
  const effectiveRight = Math.min(window.innerWidth, clipRect.right);

  const spaceAbove = frameRect.top - effectiveTop;
  const below = spaceAbove < 46;

  const center = frameRect.left + frameRect.width / 2;
  const halfW = estimatedToolbarWidth / 2;
  let align: 'center' | 'left' | 'right' = 'center';
  if (center - halfW < effectiveLeft + 6) {
    align = 'left';
  } else if (center + halfW > effectiveRight - 6) {
    align = 'right';
  }

  return { below, align };
}

export function useFloatingToolbarPlacement(
  frameRef: React.RefObject<HTMLElement | null>,
  active: boolean,
  estimatedToolbarWidth = 260,
  deps: React.DependencyList = []
): { placement: FloatingToolbarPlacement; recalc: () => void } {
  const [placement, setPlacement] = useState<FloatingToolbarPlacement>({
    below: false,
    align: 'center',
  });

  const recalc = useCallback(() => {
    const next = computeFloatingToolbarPlacement(frameRef.current, estimatedToolbarWidth);
    setPlacement((prev) =>
      prev.below === next.below && prev.align === next.align ? prev : next
    );
  }, [frameRef, estimatedToolbarWidth]);

  useEffect(() => {
    if (!active) return;
    const raf = requestAnimationFrame(recalc);
    const clipEl = getClippingAncestor(frameRef.current);
    const onScrollOrResize = () => recalc();
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    if (clipEl) {
      clipEl.addEventListener('scroll', onScrollOrResize, { passive: true });
    }
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onScrollOrResize);
      if (clipEl) {
        clipEl.removeEventListener('scroll', onScrollOrResize);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, recalc, ...deps]);

  return { placement, recalc };
}

export function fileToCompressedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossibile leggere il file immagine'));
    reader.onload = () => {
      const rawDataUrl = String(reader.result || '');
      if (!rawDataUrl) {
        reject(new Error('Immagine vuota'));
        return;
      }
      // Keep animated GIFs or very small images untouched
      if (file.type === 'image/gif' || file.size < 220 * 1024) {
        resolve(rawDataUrl);
        return;
      }

      const img = new window.Image();
      img.onload = () => {
        const { naturalWidth: w, naturalHeight: h } = img;
        if (!w || !h) {
          resolve(rawDataUrl);
          return;
        }
        const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);

        // Preserve PNG transparency when needed, otherwise use compact WebP/JPEG
        const isPng = file.type === 'image/png';
        try {
          let compressed = canvas.toDataURL(isPng ? 'image/png' : 'image/webp', 0.84);
          if (!isPng && !compressed.startsWith('data:image/webp')) {
            compressed = canvas.toDataURL('image/jpeg', 0.84);
          }
          resolve(compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export async function insertImageFileIntoEditor(editor: Editor, file: File): Promise<void> {
  if (!editor || editor.isDestroyed) return;
  try {
    const src = await fileToCompressedDataUrl(file);
    if (editor.isDestroyed) return;
    editor
      .chain()
      .focus()
      .insertContent([
        {
          type: 'resizableImage',
          attrs: {
            src,
            alt: file.name || '',
            width: null,
            align: 'left',
            x: null,
            y: null,
          },
        },
        { type: 'paragraph' },
      ])
      .run();
  } catch (err) {
    console.warn('Inserimento immagine fallito:', err);
  }
}

interface CropRect {
  x: number; // 0..100 (%)
  y: number; // 0..100 (%)
  w: number; // 10..100 (%)
  h: number; // 10..100 (%)
}

const ResizableImageNodeView: React.FC<NodeViewProps> = ({
  node,
  selected,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
}) => {
  const src = String(node.attrs.src || '');
  const alt = String(node.attrs.alt || '');
  const storedWidth = typeof node.attrs.width === 'number' ? node.attrs.width : null;
  const align = (node.attrs.align as ImageAlign) || 'left';
  const storedX = typeof node.attrs.x === 'number' ? node.attrs.x : 0;
  const storedY = typeof node.attrs.y === 'number' ? node.attrs.y : 0;

  const imgRef = useRef<HTMLImageElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const activePointerCleanupRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);

  const [liveWidth, setLiveWidth] = useState<number | null>(storedWidth);
  const [livePos, setLivePos] = useState<{ x: number; y: number }>({ x: storedX, y: storedY });
  const [isResizing, setIsResizing] = useState(false);
  const [isMovingFree, setIsMovingFree] = useState(false);
  const [isCropping, setIsCropping] = useState(false);
  const [cropRect, setCropRect] = useState<CropRect>({ x: 5, y: 5, w: 90, h: 90 });
  const [cropError, setCropError] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activePointerCleanupRef.current?.();
      activePointerCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isResizing) {
      setLiveWidth(storedWidth);
    }
  }, [storedWidth, isResizing]);

  useEffect(() => {
    if (!isMovingFree) {
      setLivePos({ x: storedX, y: storedY });
    }
  }, [storedX, storedY, isMovingFree]);

  // Keep parent container (.note-date-block-content or .ProseMirror) tall enough to fit freely positioned images
  useEffect(() => {
    const containerEl = getPositioningContainer(frameRef.current);
    const raf = requestAnimationFrame(() => syncEditorMinHeightForFreeImages(containerEl));
    return () => {
      cancelAnimationFrame(raf);
      requestAnimationFrame(() => syncEditorMinHeightForFreeImages(containerEl));
    };
  }, [align, livePos.x, livePos.y, liveWidth]);

  const selectThisNode = useCallback(() => {
    if (editor.isDestroyed) return;
    if (typeof getPos === 'function') {
      const pos = getPos();
      if (typeof pos === 'number') {
        const { state, view } = editor;
        view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos))
          .setMeta(multiSelectionPluginKey, { clear: true }));
        view.focus();
      }
    }
  }, [editor, getPos]);

  const enableFreePosition = () => {
    const frameEl = frameRef.current;
    const containerEl = getPositioningContainer(frameEl);
    if (!frameEl || !containerEl) {
      updateAttributes({ align: 'free', x: 0, y: 0 });
      return;
    }
    const frameRect = frameEl.getBoundingClientRect();
    const containerRect = containerEl.getBoundingClientRect();
    const curX = Math.max(0, Math.round(frameRect.left - containerRect.left));
    const curY = Math.max(0, Math.round(frameRect.top - containerRect.top));
    const curW = liveWidth || Math.round(frameRect.width);
    setLivePos({ x: curX, y: curY });
    setLiveWidth(curW);
    updateAttributes({ align: 'free', x: curX, y: curY, width: curW });
  };

  const startFreeMove = (e: React.PointerEvent<HTMLElement>) => {
    if (align !== 'free' || isCropping || isResizing) return;
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    selectThisNode();

    const frameEl = frameRef.current;
    const containerEl = getPositioningContainer(frameEl);
    if (!frameEl || !containerEl) return;

    activePointerCleanupRef.current?.();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initX = livePos.x;
    const initY = livePos.y;
    const containerWidth = containerEl.clientWidth;
    const frameWidth = frameEl.getBoundingClientRect().width;
    const maxX = Math.max(0, Math.round(containerWidth - Math.min(frameWidth, containerWidth)));

    setIsMovingFree(true);
    let latestX = initX;
    let latestY = initY;

    const onMove = (ev: PointerEvent) => {
      latestX = Math.round(Math.min(maxX, Math.max(0, initX + (ev.clientX - startClientX))));
      latestY = Math.round(Math.max(0, initY + (ev.clientY - startClientY)));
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
      updateAttributes({ x: latestX, y: latestY });
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startResize = (direction: 'left' | 'right', e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    selectThisNode();

    const imgEl = imgRef.current;
    if (!imgEl) return;
    activePointerCleanupRef.current?.();

    const startX = e.clientX;
    const startWidth = imgEl.getBoundingClientRect().width;
    const parentWidth =
      getPositioningContainer(imgEl)?.getBoundingClientRect().width || window.innerWidth;
    const maxWidth = Math.max(MIN_IMAGE_WIDTH, Math.round(parentWidth - 8));

    setIsResizing(true);
    let latestWidth = Math.round(startWidth);

    const onMove = (ev: PointerEvent) => {
      const delta = direction === 'right' ? ev.clientX - startX : startX - ev.clientX;
      const factor = align === 'center' ? 2 : 1;
      latestWidth = Math.round(
        Math.min(maxWidth, Math.max(MIN_IMAGE_WIDTH, startWidth + delta * factor))
      );
      setLiveWidth(latestWidth);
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
      updateAttributes({ width: latestWidth });
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleCutImage = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    internalCutImage = {
      src,
      alt,
      width: liveWidth ?? storedWidth,
      align,
      x: align === 'free' ? livePos.x : null,
      y: align === 'free' ? livePos.y : null,
    };

    try {
      const tmpImg = document.createElement('img');
      tmpImg.setAttribute('src', src);
      tmpImg.setAttribute('alt', alt);
      if (liveWidth) tmpImg.setAttribute('data-width', String(liveWidth));
      tmpImg.setAttribute('data-align', align);
      if (align === 'free') {
        tmpImg.setAttribute('data-x', String(livePos.x));
        tmpImg.setAttribute('data-y', String(livePos.y));
      }
      const html = tmpImg.outerHTML;
      if (
        navigator.clipboard &&
        'write' in navigator.clipboard &&
        typeof ClipboardItem !== 'undefined'
      ) {
        const items: Record<string, Blob> = {
          'text/html': new Blob([html], { type: 'text/html' }),
        };
        if (src.startsWith('data:image/')) {
          try {
            const resp = await fetch(src);
            const blob = await resp.blob();
            if (blob.type === 'image/png') {
              items['image/png'] = blob;
            }
          } catch {
            // ignore image blob conversion failure
          }
        }
        await navigator.clipboard.write([new ClipboardItem(items)]);
      }
    } catch {
      // Fallback: internalCutImage will be used on paste
    }

    if (mountedRef.current && !editor.isDestroyed) {
      deleteNode();
    }
  };

  const startCropDrag = (
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se',
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const box = frameRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return;

    activePointerCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const init = { ...cropRect };

    const onMove = (ev: PointerEvent) => {
      const dxPct = ((ev.clientX - startX) / box.width) * 100;
      const dyPct = ((ev.clientY - startY) / box.height) * 100;

      if (mode === 'move') {
        const nx = Math.min(100 - init.w, Math.max(0, init.x + dxPct));
        const ny = Math.min(100 - init.h, Math.max(0, init.y + dyPct));
        setCropRect({ ...init, x: nx, y: ny });
        return;
      }

      let { x, y, w, h } = init;
      if (mode === 'nw' || mode === 'sw') {
        const maxDx = init.w - 10;
        const clampedDx = Math.min(maxDx, Math.max(-init.x, dxPct));
        x = init.x + clampedDx;
        w = init.w - clampedDx;
      } else {
        w = Math.min(100 - init.x, Math.max(10, init.w + dxPct));
      }

      if (mode === 'nw' || mode === 'ne') {
        const maxDy = init.h - 10;
        const clampedDy = Math.min(maxDy, Math.max(-init.y, dyPct));
        y = init.y + clampedDy;
        h = init.h - clampedDy;
      } else {
        h = Math.min(100 - init.y, Math.max(10, init.h + dyPct));
      }

      setCropRect({ x, y, w, h });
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
    };

    activePointerCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const applyCrop = () => {
    const imgEl = imgRef.current;
    if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) {
      setIsCropping(false);
      return;
    }

    const sx = Math.round((cropRect.x / 100) * imgEl.naturalWidth);
    const sy = Math.round((cropRect.y / 100) * imgEl.naturalHeight);
    const sw = Math.max(1, Math.round((cropRect.w / 100) * imgEl.naturalWidth));
    const sh = Math.max(1, Math.round((cropRect.h / 100) * imgEl.naturalHeight));

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setIsCropping(false);
      return;
    }

    try {
      ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, sw, sh);
      const isPng = src.startsWith('data:image/png');
      let nextSrc = canvas.toDataURL(isPng ? 'image/png' : 'image/webp', 0.88);
      if (!isPng && !nextSrc.startsWith('data:image/webp')) {
        nextSrc = canvas.toDataURL('image/jpeg', 0.88);
      }
      const currentRenderedW = liveWidth || imgEl.getBoundingClientRect().width;
      const nextWidth = Math.max(
        MIN_IMAGE_WIDTH,
        Math.round(currentRenderedW * (cropRect.w / 100))
      );
      updateAttributes({ src: nextSrc, width: nextWidth });
      setLiveWidth(nextWidth);
      setCropError(null);
      setIsCropping(false);
    } catch {
      setCropError('Impossibile ritagliare un’immagine esterna protetta da CORS.');
    }
  };

  const activeAlignBtn = (target: ImageAlign) =>
    `note-img-tb-btn ${align === target ? 'active' : ''}`;

  const isFree = align === 'free';
  const { placement: toolbarPlacement, recalc: recalcToolbar } = useFloatingToolbarPlacement(
    frameRef,
    selected && !isCropping,
    290,
    [align, livePos.x, livePos.y, liveWidth]
  );

  return (
    <NodeViewWrapper
      className={`note-image-node align-${align} ${selected ? 'selected' : ''} ${
        isCropping ? 'cropping' : ''
      } ${isMovingFree ? 'moving-free' : ''}`}
      style={
        isFree
          ? {
              left: `${livePos.x}px`,
              top: `${livePos.y}px`,
            }
          : undefined
      }
      contentEditable={false}
      onDragStart={(e: React.DragEvent) => {
        if (isFree || isCropping || isResizing) {
          e.preventDefault();
        }
        e.stopPropagation();
      }}
    >
      <div
        ref={frameRef}
        className="note-image-frame"
        style={liveWidth ? { width: `${liveWidth}px` } : undefined}
        onMouseEnter={recalcToolbar}
        onClick={(e) => {
          e.stopPropagation();
          selectThisNode();
        }}
      >
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          draggable={!isFree && !isCropping && !isResizing}
          data-drag-handle={!isFree && !isCropping && !isResizing ? '' : undefined}
          className={`note-image-el ${isFree ? 'is-free' : ''}`}
          onPointerDown={isFree ? startFreeMove : undefined}
          onLoad={() => {
            if (isFree) {
              syncEditorMinHeightForFreeImages(getPositioningContainer(frameRef.current));
            }
          }}
        />

        {/* Floating mini-toolbar when selected */}
        {selected && !isCropping && (
          <div
            className={`note-image-toolbar ${toolbarPlacement.below ? 'toolbar-below' : ''} toolbar-align-${toolbarPlacement.align}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
          >
            {isFree ? (
              <span
                className="note-img-drag-grip"
                title="Trascina liberamente l'immagine ovunque nella nota"
                onPointerDown={startFreeMove}
              >
                <GripHorizontal size={13} />
              </span>
            ) : (
              <span
                className="note-img-drag-grip"
                data-drag-handle=""
                title="Trascina l'immagine per spostarla tra il testo"
              >
                <GripHorizontal size={13} />
              </span>
            )}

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
              title="Posizione libera: trascina l'immagine ovunque, anche accanto al testo"
              onClick={() => {
                if (!isFree) enableFreePosition();
              }}
            >
              <Move size={12} />
            </button>

            <span className="note-img-tb-sep" />

            <button
              type="button"
              className="note-img-tb-btn"
              title="Ritaglia immagine"
              onClick={() => {
                setCropRect({ x: 6, y: 6, w: 88, h: 88 });
                setCropError(null);
                setIsCropping(true);
              }}
            >
              <Crop size={12} />
            </button>
            <button
              type="button"
              className="note-img-tb-btn"
              title="Taglia immagine (Ctrl+X)"
              onClick={handleCutImage}
            >
              <Scissors size={12} />
            </button>
            <button
              type="button"
              className="note-img-tb-btn danger"
              title="Elimina immagine"
              onClick={() => deleteNode()}
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}

        {/* Resize handles */}
        {selected && !isCropping && (
          <>
            <div
              className="note-image-resize-handle handle-left"
              title="Trascina per ridimensionare"
              onPointerDown={(e) => startResize('left', e)}
            />
            <div
              className="note-image-resize-handle handle-right"
              title="Trascina per ridimensionare"
              onPointerDown={(e) => startResize('right', e)}
            />
            <div
              className="note-image-resize-corner corner-bl"
              title="Trascina per ridimensionare"
              onPointerDown={(e) => startResize('left', e)}
            />
            <div
              className="note-image-resize-corner corner-br"
              title="Trascina per ridimensionare"
              onPointerDown={(e) => startResize('right', e)}
            />
          </>
        )}

        {/* Interactive Crop Overlay */}
        {isCropping && (
          <div className="note-image-crop-overlay" onClick={(e) => e.stopPropagation()}>
            <div
              className="note-image-crop-box"
              style={{
                left: `${cropRect.x}%`,
                top: `${cropRect.y}%`,
                width: `${cropRect.w}%`,
                height: `${cropRect.h}%`,
              }}
              onPointerDown={(e) => startCropDrag('move', e)}
            >
              <div
                className="note-crop-corner nw"
                onPointerDown={(e) => startCropDrag('nw', e)}
              />
              <div
                className="note-crop-corner ne"
                onPointerDown={(e) => startCropDrag('ne', e)}
              />
              <div
                className="note-crop-corner sw"
                onPointerDown={(e) => startCropDrag('sw', e)}
              />
              <div
                className="note-crop-corner se"
                onPointerDown={(e) => startCropDrag('se', e)}
              />
            </div>

            <div className="note-image-crop-actions">
              <button type="button" className="note-crop-btn primary" onClick={applyCrop}>
                <Check size={12} /> Applica ritaglio
              </button>
              <button
                type="button"
                className="note-crop-btn"
                onClick={() => {
                  setCropError(null);
                  setIsCropping(false);
                }}
              >
                <X size={12} /> Annulla
              </button>
            </div>

            {cropError && <div className="note-image-crop-error">{cropError}</div>}
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
};

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    resizableImage: {
      setResizableImage: (attrs: {
        src: string;
        alt?: string;
        width?: number | null;
        align?: ImageAlign;
        x?: number | null;
        y?: number | null;
      }) => ReturnType;
    };
  }
}

export const ResizableImage = Node.create({
  name: 'resizableImage',

  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      src: {
        default: null,
      },
      alt: {
        default: '',
      },
      width: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-width') || element.getAttribute('width');
          if (!raw) return null;
          const n = parseInt(raw, 10);
          return Number.isFinite(n) && n >= MIN_IMAGE_WIDTH ? n : null;
        },
        renderHTML: (attributes) => {
          if (!attributes.width) return {};
          return {
            'data-width': String(attributes.width),
            width: String(attributes.width),
          };
        },
      },
      align: {
        default: 'left',
        parseHTML: (element) => {
          const raw = element.getAttribute('data-align');
          if (
            raw === 'left' ||
            raw === 'center' ||
            raw === 'right' ||
            raw === 'float-left' ||
            raw === 'float-right' ||
            raw === 'free'
          ) {
            return raw;
          }
          return 'left';
        },
        renderHTML: (attributes) => ({
          'data-align': attributes.align || 'left',
        }),
      },
      x: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-x');
          if (raw === null || raw === '') return null;
          const n = parseInt(raw, 10);
          return Number.isFinite(n) ? n : null;
        },
        renderHTML: (attributes) => {
          if (attributes.align !== 'free' || typeof attributes.x !== 'number') return {};
          return { 'data-x': String(attributes.x) };
        },
      },
      y: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-y');
          if (raw === null || raw === '') return null;
          const n = parseInt(raw, 10);
          return Number.isFinite(n) ? n : null;
        },
        renderHTML: (attributes) => {
          if (attributes.align !== 'free' || typeof attributes.y !== 'number') return {};
          return { 'data-y': String(attributes.y) };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'img[src]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'img',
      mergeAttributes(HTMLAttributes, {
        class: 'giorno-note-img',
      }),
    ];
  },

  addCommands() {
    return {
      setResizableImage:
        (attrs) =>
        ({ commands }) => {
          return commands.insertContent([
            {
              type: this.name,
              attrs,
            },
            { type: 'paragraph' },
          ]);
        },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ResizableImageNodeView);
  },

  addProseMirrorPlugins() {
    const editorInstance = this.editor;
    return [
      new Plugin({
        key: new PluginKey('resizableImageSpacingParagraphs'),
        // Always ensure there is an editable paragraph:
        // 1) before a leading image (so the user can place the cursor above the first image)
        // 2) after a trailing image (so clicking below an image shows a crisp vertical cursor)
        // Works identically at root doc level (Giornata / custom notes) AND inside every dateSectionBlock
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((t) => t.docChanged)) return null;
          const paragraphType = newState.schema.nodes.paragraph;
          if (!paragraphType) return null;

          const insertPositions: number[] = [];

          const checkContainer = (container: typeof newState.doc, contentStartPos: number) => {
            if (container.childCount === 0) return;
            if (container.firstChild?.type.name === 'resizableImage') {
              insertPositions.push(contentStartPos);
            }
            if (container.lastChild?.type.name === 'resizableImage') {
              insertPositions.push(contentStartPos + container.content.size);
            }
          };

          checkContainer(newState.doc, 0);

          newState.doc.descendants((node, pos) => {
            if (node.type.name === 'dateSectionBlock') {
              checkContainer(node, pos + 1);
              return false;
            }
            return true;
          });

          if (insertPositions.length === 0) return null;

          const allPreventUpdate = transactions
            .filter((t) => t.docChanged)
            .every((t) => Boolean(t.getMeta('preventUpdate')));

          // Sort descending and deduplicate so earlier positions stay exact during insertion
          const uniqueDesc = Array.from(new Set(insertPositions)).sort((a, b) => b - a);
          let tr = newState.tr;
          for (const pos of uniqueDesc) {
            tr = tr.insert(pos, paragraphType.create());
          }
          tr = tr.setMeta('addToHistory', false);
          if (allPreventUpdate) {
            tr = tr.setMeta('preventUpdate', true);
          }
          return tr;
        },
      }),
      new Plugin({
        key: new PluginKey('resizableImagePasteDrop'),
        props: {
          handlePaste(view, event) {
            const dt = event.clipboardData;
            if (!dt) return false;

            const imageFiles: File[] = [];
            for (const item of Array.from(dt.items || [])) {
              if (item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) imageFiles.push(file);
              }
            }

            if (imageFiles.length > 0) {
              event.preventDefault();
              void (async () => {
                for (const file of imageFiles) {
                  if (editorInstance.isDestroyed) break;
                  await insertImageFileIntoEditor(editorInstance, file);
                }
              })();
              return true;
            }

            // If user clicked our in-app Cut button and clipboard had no image/html, paste internalCutImage
            const hasHtml = dt.getData('text/html');
            const hasText = dt.getData('text/plain');
            if (!hasHtml && !hasText && internalCutImage) {
              event.preventDefault();
              const payload = internalCutImage;
              internalCutImage = null;
              const node = view.state.schema.nodes.resizableImage?.create(payload);
              if (node) {
                view.dispatch(view.state.tr.replaceSelectionWith(node));
              }
              return true;
            }

            return false;
          },

          handleDrop(view, event, _slice, moved) {
            // Let ProseMirror handle internal node moves seamlessly
            if (moved) return false;
            const dt = event.dataTransfer;
            if (!dt || !dt.files || dt.files.length === 0) return false;

            const imageFiles = Array.from(dt.files).filter((f) => f.type.startsWith('image/'));
            if (imageFiles.length === 0) return false;

            event.preventDefault();
            const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });

            void (async () => {
              let insertPos = coords?.pos ?? view.state.selection.from;
              for (const file of imageFiles) {
                try {
                  const src = await fileToCompressedDataUrl(file);
                  if (editorInstance.isDestroyed || view.isDestroyed) break;
                  const liveSize = editorInstance.state.doc.content.size;
                  const clampedPos = Math.max(0, Math.min(insertPos, liveSize));
                  editorInstance
                    .chain()
                    .focus()
                    .insertContentAt(clampedPos, {
                      type: 'resizableImage',
                      attrs: {
                        src,
                        alt: file.name || '',
                        width: null,
                        align: 'left',
                        x: null,
                        y: null,
                      },
                    })
                    .run();
                  insertPos = editorInstance.state.selection.to;
                } catch (err) {
                  console.warn('Drop immagine fallito:', err);
                }
              }
            })();

            return true;
          },
        },
      }),
    ];
  },
});
