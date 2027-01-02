import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Baseline,
  BookmarkCheck,
  Bold,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudUpload,
  Download,
  FileText,
  FolderOpen,
  Highlighter,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  Loader2,
  MousePointer2,
  Move,
  Pencil,
  PenTool,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { backend, UI_SETTINGS_SAVE_FAILED_EVENT, type GoogleDriveUploadResult } from '../services/backend';
import { createId } from '../utils/createId';
import {
  ensurePdfExtension,
  formatFileSizeItalian,
  PDF_FONT_OPTIONS,
  PDF_FONT_SIZES,
  PDF_HIGHLIGHT_COLORS,
  PDF_TEXT_COLORS,
  prepareDocumentImageFile,
  resolveAnnotationImageDataUrl,
  resolvePdfFontOption,
  type DocumentiSavedDocumentMeta,
  type DocumentiSavedImage,
  type DocumentiSyncedData,
  type PdfAnnotation,
  type PdfFontFamilyKey,
  type PdfHighlightAnnotation,
  type PdfImageAnnotation,
  type PdfNormalizedPoint,
  type PdfTextAnnotation,
} from '../utils/documentiEngine';
import {
  loadDocumentPdfBytes,
  saveDocumentPdfBytes,
} from '../utils/documentiPdfStorage';
import { downloadPdfBytes, exportAnnotatedPdf } from '../utils/documentiPdfExport';
import { DriveUploadModal } from './DriveUploadModal';
import { M3Select } from './M3Select';
import { ToolbarPopover } from './ToolbarPopover';

export interface DocumentiViewProps {
  data: DocumentiSyncedData;
  onChangeData: (next: DocumentiSyncedData) => void;
  onImportDocument: (meta: DocumentiSavedDocumentMeta) => Promise<DocumentiSyncedData>;
  onDeleteDocument: (docId: string) => Promise<DocumentiSyncedData>;
  googleConnected: boolean;
  onAuthorizeDrive: () => Promise<boolean>;
  onNotify?: (message: string) => void;
}

type ToolMode = 'select' | 'highlight' | 'text';
type HighlightDrawMode = 'rect' | 'freehand';
type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se';

interface ActiveDocumentSession {
  id: string;
  name: string;
  sizeBytes: number;
  pageCount: number;
  bytes: Uint8Array;
  persisted: boolean;
}

interface PageBaseDimension {
  width: number;
  height: number;
}

async function loadPdfJsLib() {
  const [pdfjs, workerUrlMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  if (pdfjs.GlobalWorkerOptions && workerUrlMod?.default) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
  }
  return pdfjs;
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

function computeBoundingBox(
  points: PdfNormalizedPoint[],
  strokeWidth: number
): { x: number; y: number; width: number; height: number } {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const pad = strokeWidth * 0.6;
  const x = clamp01(minX - pad);
  const y = clamp01(minY - pad);
  const x2 = clamp01(maxX + pad);
  const y2 = clamp01(maxY + pad);
  return {
    x,
    y,
    width: Math.max(0.01, x2 - x),
    height: Math.max(0.01, y2 - y),
  };
}

function pointsToSvgPath(points: PdfNormalizedPoint[], w: number, h: number): string {
  if (points.length === 0) return '';
  return points
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${(pt.x * w).toFixed(1)} ${(pt.y * h).toFixed(1)}`)
    .join(' ');
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageIndex: number;
  baseDim: PageBaseDimension;
  renderWidth: number;
  tool: ToolMode;
  highlightMode: HighlightDrawMode;
  highlightColor: string;
  annotations: PdfAnnotation[];
  savedImages: DocumentiSavedImage[];
  selectedId: string | null;
  editingTextId: string | null;
  onSelectAnnotation: (id: string | null) => void;
  onStartEditText: (id: string | null) => void;
  onCreateHighlight: (ann: PdfHighlightAnnotation) => void;
  onCreateTextAt: (pageIndex: number, nx: number, ny: number) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>, commitHistory?: boolean) => void;
  onDeleteAnnotation: (id: string) => void;
  onPageVisible?: (pageIndex: number) => void;
}

const PdfPageStage: React.FC<PdfPageCanvasProps> = React.memo(
  ({
    pdfDoc,
    pageIndex,
    baseDim,
    renderWidth,
    tool,
    highlightMode,
    highlightColor,
    annotations,
    savedImages,
    selectedId,
    editingTextId,
    onSelectAnnotation,
    onStartEditText,
    onCreateHighlight,
    onCreateTextAt,
    onUpdateAnnotation,
    onDeleteAnnotation,
    onPageVisible,
  }) => {
    const pageWrapRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [inView, setInView] = useState<boolean>(pageIndex < 3);

    const scale = baseDim.width > 0 ? renderWidth / baseDim.width : 1;
    const renderHeight = Math.max(100, Math.round(baseDim.height * scale));

    // Draft highlight state while dragging
    const [draftHighlight, setDraftHighlight] = useState<{
      mode: HighlightDrawMode;
      startX: number;
      startY: number;
      curX: number;
      curY: number;
      points: PdfNormalizedPoint[];
    } | null>(null);

    // Drag/resize state for existing annotation
    const interactionRef = useRef<{
      kind: 'move' | 'resize';
      annId: string;
      handle?: ResizeHandle;
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      origW: number;
      origH: number;
      origPoints?: PdfNormalizedPoint[];
      aspectRatio?: number;
      preserveAspect: boolean;
      moved: boolean;
    } | null>(null);

    // Intersection observer for lazy rendering & active page tracking
    useEffect(() => {
      const el = pageWrapRef.current;
      if (!el || typeof IntersectionObserver === 'undefined') {
        setInView(true);
        return;
      }
      const renderObs = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            setInView(true);
          }
        },
        { rootMargin: '500px 0px' }
      );
      renderObs.observe(el);

      const activeObs = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (e.isIntersecting && e.intersectionRatio >= 0.45) {
              onPageVisible?.(pageIndex);
            }
          }
        },
        { threshold: [0.45] }
      );
      activeObs.observe(el);

      return () => {
        renderObs.disconnect();
        activeObs.disconnect();
      };
    }, [pageIndex, onPageVisible]);

    // Render PDF page onto HiDPI canvas
    useEffect(() => {
      if (!inView) return;
      let cancelled = false;
      let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

      void (async () => {
        try {
          const page = await pdfDoc.getPage(pageIndex + 1);
          if (cancelled) return;
          const canvas = canvasRef.current;
          if (!canvas) return;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
          const viewport = page.getViewport({ scale });
          canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
          canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;

          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, viewport.width, viewport.height);

          renderTask = page.render({ canvasContext: ctx, viewport }) as unknown as {
            cancel: () => void;
            promise: Promise<void>;
          };
          await renderTask.promise;
        } catch {
          // ignore cancelled render tasks
        }
      })();

      return () => {
        cancelled = true;
        try {
          renderTask?.cancel();
        } catch {
          // ignore
        }
      };
    }, [pdfDoc, pageIndex, scale, inView]);

    const clientToNormalized = (clientX: number, clientY: number): PdfNormalizedPoint => {
      const rect = pageWrapRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
      return {
        x: clamp01((clientX - rect.left) / rect.width),
        y: clamp01((clientY - rect.top) / rect.height),
      };
    };

    const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement;
      if (target.closest('[data-doc-ann-ui="true"]')) return;

      if (tool === 'select') {
        onSelectAnnotation(null);
        onStartEditText(null);
        return;
      }

      if (tool === 'text') {
        e.preventDefault();
        const pt = clientToNormalized(e.clientX, e.clientY);
        onCreateTextAt(pageIndex, pt.x, pt.y);
        return;
      }

      if (tool === 'highlight') {
        e.preventDefault();
        onSelectAnnotation(null);
        onStartEditText(null);
        const pt = clientToNormalized(e.clientX, e.clientY);
        e.currentTarget.setPointerCapture(e.pointerId);
        setDraftHighlight({
          mode: highlightMode,
          startX: pt.x,
          startY: pt.y,
          curX: pt.x,
          curY: pt.y,
          points: [pt],
        });
      }
    };

    const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (interactionRef.current) {
        const inter = interactionRef.current;
        const rect = pageWrapRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        const dx = (e.clientX - inter.startClientX) / rect.width;
        const dy = (e.clientY - inter.startClientY) / rect.height;
        if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
          inter.moved = true;
        }
        if (inter.kind === 'move') {
          const nextX = clamp01(Math.min(1 - inter.origW, inter.origX + dx));
          const nextY = clamp01(Math.min(1 - inter.origH, inter.origY + dy));
          const actualDx = nextX - inter.origX;
          const actualDy = nextY - inter.origY;
          if (inter.origPoints) {
            const shifted = inter.origPoints.map((pt) => ({
              x: clamp01(pt.x + actualDx),
              y: clamp01(pt.y + actualDy),
            }));
            onUpdateAnnotation(
              inter.annId,
              { x: nextX, y: nextY, points: shifted } as Partial<PdfHighlightAnnotation>,
              false
            );
          } else {
            onUpdateAnnotation(inter.annId, { x: nextX, y: nextY }, false);
          }
          return;
        }

        if (inter.kind === 'resize' && inter.handle) {
          const minW = 0.03;
          const minH = 0.02;
          let x = inter.origX;
          let y = inter.origY;
          let w = inter.origW;
          let h = inter.origH;

          if (inter.handle.includes('e')) {
            w = Math.max(minW, Math.min(1 - inter.origX, inter.origW + dx));
          }
          if (inter.handle.includes('w')) {
            const maxX = inter.origX + inter.origW - minW;
            x = Math.max(0, Math.min(maxX, inter.origX + dx));
            w = inter.origX + inter.origW - x;
          }
          if (inter.handle.includes('s')) {
            h = Math.max(minH, Math.min(1 - inter.origY, inter.origH + dy));
          }
          if (inter.handle.includes('n')) {
            const maxY = inter.origY + inter.origH - minH;
            y = Math.max(0, Math.min(maxY, inter.origY + dy));
            h = inter.origY + inter.origH - y;
          }

          if (inter.preserveAspect && inter.aspectRatio && baseDim.height > 0) {
            // aspectRatio is naturalWidth / naturalHeight in pixel space
            const pageRatio = baseDim.width / baseDim.height;
            const targetH = (w * pageRatio) / inter.aspectRatio;
            if (inter.handle.includes('n')) {
              const bottom = inter.origY + inter.origH;
              h = Math.max(minH, Math.min(bottom, targetH));
              y = bottom - h;
            } else {
              h = Math.max(minH, Math.min(1 - y, targetH));
            }
          }

          onUpdateAnnotation(inter.annId, { x, y, width: w, height: h }, false);
        }
        return;
      }

      if (!draftHighlight) return;
      const pt = clientToNormalized(e.clientX, e.clientY);
      setDraftHighlight((prev) => {
        if (!prev) return null;
        if (prev.mode === 'freehand') {
          const last = prev.points[prev.points.length - 1];
          const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
          if (dist < 0.003) return prev;
          return { ...prev, curX: pt.x, curY: pt.y, points: [...prev.points, pt] };
        }
        return { ...prev, curX: pt.x, curY: pt.y };
      });
    };

    const handleStagePointerUp = () => {
      if (interactionRef.current) {
        const inter = interactionRef.current;
        interactionRef.current = null;
        if (inter.moved) {
          onUpdateAnnotation(inter.annId, {}, true);
        }
        return;
      }

      if (!draftHighlight) return;
      const draft = draftHighlight;
      setDraftHighlight(null);

      if (draft.mode === 'freehand') {
        if (draft.points.length < 2) return;
        const strokeWidth = 0.024;
        const bbox = computeBoundingBox(draft.points, strokeWidth);
        onCreateHighlight({
          id: createId('hl'),
          type: 'highlight',
          pageIndex,
          mode: 'freehand',
          color: highlightColor,
          opacity: 0.42,
          ...bbox,
          points: draft.points,
          strokeWidth,
        });
      } else {
        const x = Math.min(draft.startX, draft.curX);
        const y = Math.min(draft.startY, draft.curY);
        const width = Math.abs(draft.curX - draft.startX);
        const height = Math.abs(draft.curY - draft.startY);
        if (width < 0.008 && height < 0.008) return;
        onCreateHighlight({
          id: createId('hl'),
          type: 'highlight',
          pageIndex,
          mode: 'rect',
          color: highlightColor,
          opacity: 0.42,
          x,
          y,
          width: Math.max(0.012, width),
          height: Math.max(0.012, height),
        });
      }
    };

    const startMoveAnnotation = (
      e: React.PointerEvent,
      ann: PdfAnnotation
    ) => {
      const canInteract =
        tool === 'select' || (tool === 'highlight' && ann.type === 'highlight');
      if (!canInteract) return;
      e.stopPropagation();
      onSelectAnnotation(ann.id);
      if (ann.type !== 'text') {
        onStartEditText(null);
      }
      pageWrapRef.current?.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: 'move',
        annId: ann.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: ann.x,
        origY: ann.y,
        origW: ann.width,
        origH: ann.height,
        origPoints: ann.type === 'highlight' && ann.mode === 'freehand' ? ann.points : undefined,
        preserveAspect: false,
        moved: false,
      };
    };

    const startResizeAnnotation = (
      e: React.PointerEvent,
      ann: PdfAnnotation,
      handle: ResizeHandle
    ) => {
      e.stopPropagation();
      e.preventDefault();
      pageWrapRef.current?.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: 'resize',
        annId: ann.id,
        handle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: ann.x,
        origY: ann.y,
        origW: ann.width,
        origH: ann.height,
        aspectRatio: ann.type === 'image' ? ann.aspectRatio : undefined,
        preserveAspect: ann.type === 'image' && Boolean(ann.aspectRatio),
        moved: false,
      };
    };

    const pageHighlights = annotations.filter(
      (a): a is PdfHighlightAnnotation => a.type === 'highlight'
    );
    const pageImages = annotations.filter(
      (a): a is PdfImageAnnotation => a.type === 'image'
    );
    const pageTexts = annotations.filter(
      (a): a is PdfTextAnnotation => a.type === 'text'
    );

    const stageCursorClass =
      tool === 'highlight'
        ? 'cursor-highlight'
        : tool === 'text'
          ? 'cursor-text-place'
          : 'cursor-select';

    return (
      <div
        ref={pageWrapRef}
        className={`doc-pdf-page-shell ${stageCursorClass}`}
        style={{ width: renderWidth, height: renderHeight }}
        data-page-index={pageIndex}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerUp}
      >
        <canvas ref={canvasRef} className="doc-pdf-canvas" />

        {/* Highlight SVG Layer (multiply blend so PDF text remains crisp) */}
        <svg
          className="doc-pdf-highlight-svg"
          width={renderWidth}
          height={renderHeight}
          viewBox={`0 0 ${renderWidth} ${renderHeight}`}
        >
          {pageHighlights.map((hl) => {
            if (hl.mode === 'freehand' && hl.points && hl.points.length >= 2) {
              return (
                <path
                  key={hl.id}
                  d={pointsToSvgPath(hl.points, renderWidth, renderHeight)}
                  fill="none"
                  stroke={hl.color}
                  strokeOpacity={hl.opacity}
                  strokeWidth={Math.max(8, (hl.strokeWidth ?? 0.022) * renderWidth)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            }
            return (
              <rect
                key={hl.id}
                x={hl.x * renderWidth}
                y={hl.y * renderHeight}
                width={hl.width * renderWidth}
                height={hl.height * renderHeight}
                rx={3}
                fill={hl.color}
                fillOpacity={hl.opacity}
              />
            );
          })}

          {/* Draft in-progress highlight */}
          {draftHighlight && draftHighlight.mode === 'freehand' && draftHighlight.points.length >= 2 && (
            <path
              d={pointsToSvgPath(draftHighlight.points, renderWidth, renderHeight)}
              fill="none"
              stroke={highlightColor}
              strokeOpacity={0.44}
              strokeWidth={Math.max(8, 0.024 * renderWidth)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {draftHighlight && draftHighlight.mode === 'rect' && (
            <rect
              x={Math.min(draftHighlight.startX, draftHighlight.curX) * renderWidth}
              y={Math.min(draftHighlight.startY, draftHighlight.curY) * renderHeight}
              width={Math.abs(draftHighlight.curX - draftHighlight.startX) * renderWidth}
              height={Math.abs(draftHighlight.curY - draftHighlight.startY) * renderHeight}
              rx={3}
              fill={highlightColor}
              fillOpacity={0.44}
            />
          )}
        </svg>

        {/* Interactive Overlay Layer */}
        <div className="doc-pdf-overlay-layer">
          {/* Interactive hitboxes for highlights */}
          {pageHighlights.map((hl) => {
            const isSelected = selectedId === hl.id;
            return (
              <div
                key={hl.id}
                data-doc-ann-ui="true"
                className={`doc-ann-box doc-ann-highlight-hit ${isSelected ? 'selected' : ''}`}
                style={{
                  left: `${hl.x * 100}%`,
                  top: `${hl.y * 100}%`,
                  width: `${hl.width * 100}%`,
                  height: `${hl.height * 100}%`,
                  pointerEvents: tool === 'select' || tool === 'highlight' ? 'auto' : 'none',
                }}
                onPointerDown={(e) => startMoveAnnotation(e, hl)}
              >
                {isSelected && (
                  <>
                    <div
                      className="doc-ann-floating-bar"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="doc-mini-action-btn"
                        title="Trascina per spostare evidenziazione"
                        aria-label="Sposta evidenziazione"
                        onPointerDown={(e) => startMoveAnnotation(e, hl)}
                      >
                        <Move size={12} />
                      </button>
                      {PDF_HIGHLIGHT_COLORS.map((sw) => (
                        <button
                          key={sw.value}
                          type="button"
                          className={`doc-mini-swatch ${hl.color === sw.value ? 'active' : ''}`}
                          style={{ background: sw.value }}
                          title={sw.label}
                          aria-label={`Colore evidenziazione ${sw.label}`}
                          onClick={() => onUpdateAnnotation(hl.id, { color: sw.value }, true)}
                        />
                      ))}
                      <button
                        type="button"
                        className="doc-mini-del-btn"
                        title="Elimina evidenziazione"
                        aria-label="Elimina evidenziazione"
                        onClick={() => onDeleteAnnotation(hl.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    {hl.mode === 'rect' && (
                      <>
                        <span
                          className="doc-resize-handle nw"
                          onPointerDown={(e) => startResizeAnnotation(e, hl, 'nw')}
                        />
                        <span
                          className="doc-resize-handle ne"
                          onPointerDown={(e) => startResizeAnnotation(e, hl, 'ne')}
                        />
                        <span
                          className="doc-resize-handle sw"
                          onPointerDown={(e) => startResizeAnnotation(e, hl, 'sw')}
                        />
                        <span
                          className="doc-resize-handle se"
                          onPointerDown={(e) => startResizeAnnotation(e, hl, 'se')}
                        />
                      </>
                    )}
                  </>
                )}
              </div>
            );
          })}

          {/* Embedded Images */}
          {pageImages.map((imgAnn) => {
            const isSelected = selectedId === imgAnn.id;
            const resolvedSrc = resolveAnnotationImageDataUrl(imgAnn, savedImages);
            return (
              <div
                key={imgAnn.id}
                data-doc-ann-ui="true"
                className={`doc-ann-box doc-ann-image ${isSelected ? 'selected' : ''}`}
                style={{
                  left: `${imgAnn.x * 100}%`,
                  top: `${imgAnn.y * 100}%`,
                  width: `${imgAnn.width * 100}%`,
                  height: `${imgAnn.height * 100}%`,
                  pointerEvents: tool === 'select' ? 'auto' : 'none',
                }}
                onPointerDown={(e) => startMoveAnnotation(e, imgAnn)}
              >
                {resolvedSrc ? (
                  <img
                    src={resolvedSrc}
                    alt={imgAnn.label || 'Immagine PDF'}
                    draggable={false}
                    className="doc-ann-img-el"
                  />
                ) : (
                  <div className="doc-ann-img-missing">
                    <ImageIcon size={16} />
                    <span>Immagine non disponibile</span>
                  </div>
                )}
                {isSelected && (
                  <>
                    <div
                      className="doc-ann-floating-bar"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <span className="doc-mini-label">
                        {imgAnn.label || 'Immagine'}
                      </span>
                      <button
                        type="button"
                        className="doc-mini-del-btn"
                        title="Elimina immagine"
                        aria-label="Elimina immagine"
                        onClick={() => onDeleteAnnotation(imgAnn.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <span
                      className="doc-resize-handle nw"
                      onPointerDown={(e) => startResizeAnnotation(e, imgAnn, 'nw')}
                    />
                    <span
                      className="doc-resize-handle ne"
                      onPointerDown={(e) => startResizeAnnotation(e, imgAnn, 'ne')}
                    />
                    <span
                      className="doc-resize-handle sw"
                      onPointerDown={(e) => startResizeAnnotation(e, imgAnn, 'sw')}
                    />
                    <span
                      className="doc-resize-handle se"
                      onPointerDown={(e) => startResizeAnnotation(e, imgAnn, 'se')}
                    />
                  </>
                )}
              </div>
            );
          })}

          {/* Text Boxes */}
          {pageTexts.map((txtAnn) => {
            const isSelected = selectedId === txtAnn.id;
            const isEditing = editingTextId === txtAnn.id;
            const fontOpt = resolvePdfFontOption(txtAnn.fontFamily);
            const scaledFontPx = Math.max(8, txtAnn.fontSize * scale);
            return (
              <div
                key={txtAnn.id}
                data-doc-ann-ui="true"
                className={`doc-ann-box doc-ann-text ${isSelected ? 'selected' : ''} ${
                  isEditing ? 'editing' : ''
                }`}
                style={{
                  left: `${txtAnn.x * 100}%`,
                  top: `${txtAnn.y * 100}%`,
                  width: `${txtAnn.width * 100}%`,
                  height: `${txtAnn.height * 100}%`,
                  pointerEvents: tool === 'select' || isEditing ? 'auto' : 'none',
                }}
                onPointerDown={(e) => {
                  if (isEditing) {
                    e.stopPropagation();
                    return;
                  }
                  startMoveAnnotation(e, txtAnn);
                }}
              >
                {isSelected && (
                  <div
                    className="doc-ann-floating-bar"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="doc-mini-action-btn"
                      title="Trascina per spostare"
                      onPointerDown={(e) => {
                        onStartEditText(null);
                        startMoveAnnotation(e, txtAnn);
                      }}
                    >
                      <Move size={12} />
                    </button>
                    <button
                      type="button"
                      className={`doc-mini-action-btn ${isEditing ? 'active' : ''}`}
                      title={isEditing ? 'Fine modifica testo' : 'Modifica testo'}
                      onClick={() => onStartEditText(isEditing ? null : txtAnn.id)}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="doc-mini-del-btn"
                      title="Elimina box di testo"
                      aria-label="Elimina box di testo"
                      onClick={() => onDeleteAnnotation(txtAnn.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}

                {isEditing ? (
                  <textarea
                    className="doc-ann-textarea"
                    autoFocus
                    value={txtAnn.text}
                    placeholder="Scrivi qui..."
                    style={{
                      fontFamily: fontOpt.cssFamily,
                      fontSize: `${scaledFontPx}px`,
                      lineHeight: 1.28,
                      color: txtAnn.color,
                      fontWeight: txtAnn.bold ? 700 : 400,
                      fontStyle: txtAnn.italic ? 'italic' : 'normal',
                    }}
                    onChange={(e) =>
                      onUpdateAnnotation(txtAnn.id, { text: e.target.value }, false)
                    }
                    onBlur={() => {
                      onUpdateAnnotation(txtAnn.id, {}, true);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        onStartEditText(null);
                      }
                    }}
                  />
                ) : (
                  <div
                    className="doc-ann-text-preview"
                    style={{
                      fontFamily: fontOpt.cssFamily,
                      fontSize: `${scaledFontPx}px`,
                      lineHeight: 1.28,
                      color: txtAnn.color,
                      fontWeight: txtAnn.bold ? 700 : 400,
                      fontStyle: txtAnn.italic ? 'italic' : 'normal',
                    }}
                  >
                    {txtAnn.text || (
                      <span className="doc-ann-text-placeholder">
                        Usa la matita in alto per scrivere...
                      </span>
                    )}
                  </div>
                )}

                {isSelected && (
                  <>
                    <span
                      className="doc-resize-handle nw"
                      onPointerDown={(e) => startResizeAnnotation(e, txtAnn, 'nw')}
                    />
                    <span
                      className="doc-resize-handle ne"
                      onPointerDown={(e) => startResizeAnnotation(e, txtAnn, 'ne')}
                    />
                    <span
                      className="doc-resize-handle sw"
                      onPointerDown={(e) => startResizeAnnotation(e, txtAnn, 'sw')}
                    />
                    <span
                      className="doc-resize-handle se"
                      onPointerDown={(e) => startResizeAnnotation(e, txtAnn, 'se')}
                    />
                  </>
                )}
              </div>
            );
          })}
        </div>

        <span className="doc-page-number-badge">Pagina {pageIndex + 1}</span>
      </div>
    );
  }
);

PdfPageStage.displayName = 'PdfPageStage';

export const DocumentiView: React.FC<DocumentiViewProps> = ({
  data,
  onChangeData,
  onImportDocument,
  onDeleteDocument,
  googleConnected,
  onAuthorizeDrive,
  onNotify,
}) => {
  const activeSavedImages = useMemo(
    () => (data.savedImages || []).filter((img) => !img.deleted && Boolean(img.dataUrl)),
    [data.savedImages]
  );
  const activeSavedDocs = useMemo(
    () => (data.savedDocuments || []).filter((doc) => !doc.deleted),
    [data.savedDocuments]
  );

  const [session, setSession] = useState<ActiveDocumentSession | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageDims, setPageDims] = useState<PageBaseDimension[]>([]);
  const [loadingPdf, setLoadingPdf] = useState<boolean>(false);
  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([]);
  const [undoStack, setUndoStack] = useState<PdfAnnotation[][]>([]);
  const [redoStack, setRedoStack] = useState<PdfAnnotation[][]>([]);

  const [tool, setTool] = useState<ToolMode>('select');
  const [highlightMode, setHighlightMode] = useState<HighlightDrawMode>('rect');
  const [highlightColor, setHighlightColor] = useState<string>(PDF_HIGHLIGHT_COLORS[0].value);
  const [textFontFamily, setTextFontFamily] = useState<PdfFontFamilyKey>('helvetica');
  const [textFontSize, setTextFontSize] = useState<number>(14);
  const [textColor, setTextColor] = useState<string>(PDF_TEXT_COLORS[0].value);
  const [textBold, setTextBold] = useState<boolean>(false);
  const [textItalic, setTextItalic] = useState<boolean>(false);
  const [textColorMenuOpen, setTextColorMenuOpen] = useState<boolean>(false);
  const [toolHintDismissed, setToolHintDismissed] = useState<boolean>(false);

  useEffect(() => {
    setToolHintDismissed(false);
  }, [tool]);

  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [stageWidth, setStageWidth] = useState<number>(780);

  // Image modal & pending upload state
  const [showImageModal, setShowImageModal] = useState<boolean>(false);
  const [pendingImageUpload, setPendingImageUpload] = useState<{
    dataUrl: string;
    width: number;
    height: number;
    name: string;
    saveToLibrary: boolean;
  } | null>(null);
  const [renamingImageId, setRenamingImageId] = useState<string | null>(null);
  const [renameImageDraft, setRenameImageDraft] = useState<string>('');
  const [preparingImage, setPreparingImage] = useState<boolean>(false);

  // Export / Drive / Confirm state
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [showDriveModal, setShowDriveModal] = useState<boolean>(false);
  const deletingDocumentRef = useRef(false);
  const [deletingDocument, setDeletingDocument] = useState(false);
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<{
    id: string;
    name: string;
    persisted: boolean;
  } | null>(null);

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const textColorAnchorRef = useRef<HTMLDivElement | null>(null);
  const viewerScrollRef = useRef<HTMLDivElement | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const sessionRef = useRef(session);
  sessionRef.current = session;

  // Measure viewer container width for crisp responsive page fitting
  useEffect(() => {
    const el = viewerScrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateWidth = () => {
      const w = Math.max(280, Math.min(920, el.clientWidth - 40));
      setStageWidth(w);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [Boolean(session)]);

  // Cleanup pdfjs document proxy on unmount or replace
  useEffect(() => {
    return () => {
      if (pdfDoc) {
        void pdfDoc.destroy().catch(() => {});
      }
    };
  }, [pdfDoc]);

  useEffect(() => {
    const rollback = (event: Event) => {
      const keys = (event as CustomEvent<{ keys?: string[] }>).detail?.keys;
      if (!keys?.includes('documentiData')) return;
      const restored = backend.getUiSettings().documentiData;
      if (restored) dataRef.current = restored;
      const current = sessionRef.current;
      if (!current?.persisted) return;
      const saved = restored?.savedDocuments.find((doc) => doc.id === current.id && !doc.deleted);
      if (saved) {
        setAnnotations(saved.annotations || []);
        setUndoStack([]);
        setRedoStack([]);
        setSelectedAnnId(null);
        setEditingTextId(null);
      }
    };
    window.addEventListener(UI_SETTINGS_SAVE_FAILED_EVENT, rollback);
    return () => window.removeEventListener(UI_SETTINGS_SAVE_FAILED_EVENT, rollback);
  }, []);

  const updateSyncedData = useCallback(
    (next: DocumentiSyncedData) => {
      dataRef.current = next;
      onChangeData(next);
    },
    [onChangeData]
  );

  // Sync annotations to persisted document metadata whenever annotations change on a persisted doc
  const persistAnnotationsToSyncedData = useCallback(
    (docId: string, nextAnnotations: PdfAnnotation[]) => {
      const cur = dataRef.current;
      const idx = cur.savedDocuments.findIndex((d) => d.id === docId && !d.deleted);
      if (idx === -1) return;
      const now = new Date().toISOString();
      const nextDocs = cur.savedDocuments.map((d) =>
        d.id === docId
          ? {
              ...d,
              annotations: nextAnnotations,
              updatedAt: now,
            }
          : d
      );
      updateSyncedData({
        ...cur,
        updatedAt: now,
        savedDocuments: nextDocs,
      });
    },
    [updateSyncedData]
  );

  // Sync remote annotation updates if the currently open persisted document was synced from another device
  useEffect(() => {
    if (!session?.persisted) return;
    const remoteMeta = data.savedDocuments.find((d) => d.id === session.id);
    if (remoteMeta?.deleted) {
      setSession(null);
      setPdfDoc(null);
      setPageDims([]);
      setAnnotations([]);
      setSelectedAnnId(null);
      setEditingTextId(null);
    }
  }, [data.savedDocuments, session?.id, session?.persisted]);

  const commitAnnotations = useCallback(
    (next: PdfAnnotation[], pushHistory = true) => {
      if (pushHistory) {
        setUndoStack((prev) => [...prev.slice(-39), annotationsRef.current]);
        setRedoStack([]);
      }
      annotationsRef.current = next;
      setAnnotations(next);
      if (sessionRef.current?.persisted) {
        persistAnnotationsToSyncedData(sessionRef.current.id, next);
      }
    },
    [persistAnnotationsToSyncedData]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setRedoStack((r) => [...r.slice(-39), annotationsRef.current]);
      setAnnotations(previous);
      setSelectedAnnId(null);
      setEditingTextId(null);
      if (sessionRef.current?.persisted) {
        persistAnnotationsToSyncedData(sessionRef.current.id, previous);
      }
      return prev.slice(0, -1);
    });
  }, [persistAnnotationsToSyncedData]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u.slice(-39), annotationsRef.current]);
      setAnnotations(next);
      setSelectedAnnId(null);
      setEditingTextId(null);
      if (sessionRef.current?.persisted) {
        persistAnnotationsToSyncedData(sessionRef.current.id, next);
      }
      return prev.slice(0, -1);
    });
  }, [persistAnnotationsToSyncedData]);

  // Keyboard shortcuts for Undo/Redo/Delete/Escape
  useEffect(() => {
    if (!session) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (showImageModal || showDriveModal || confirmDeleteDoc) return;
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      const isTyping =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        Boolean(editingTextId);

      if ((e.metaKey || e.ctrlKey) && !isTyping) {
        if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      if (e.key === 'Escape' && !isTyping) {
        setSelectedAnnId(null);
        setTool('select');
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !isTyping && selectedAnnId) {
        e.preventDefault();
        const next = annotationsRef.current.filter((a) => a.id !== selectedAnnId);
        commitAnnotations(next, true);
        setSelectedAnnId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    session,
    showImageModal,
    showDriveModal,
    confirmDeleteDoc,
    editingTextId,
    selectedAnnId,
    handleUndo,
    handleRedo,
    commitAnnotations,
  ]);

  const openPdfBytes = useCallback(
    async (
      bytes: Uint8Array,
      meta: {
        id: string;
        name: string;
        persisted: boolean;
        initialAnnotations: PdfAnnotation[];
      }
    ): Promise<{ id: string; name: string; sizeBytes: number; pageCount: number } | null> => {
      setLoadingPdf(true);
      try {
        const pdfjs = await loadPdfJsLib();
        // Pass a fresh copy to pdfjs because worker transfer may detach the buffer
        const copyForViewer = new Uint8Array(bytes.byteLength);
        copyForViewer.set(bytes);
        const loadingTask = pdfjs.getDocument({ data: copyForViewer });
        const doc = (await loadingTask.promise) as unknown as PDFDocumentProxy;
        const dims: PageBaseDimension[] = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const page = await doc.getPage(i);
          const vp = page.getViewport({ scale: 1 });
          dims.push({ width: vp.width || 595, height: vp.height || 842 });
        }
        const cleanName = ensurePdfExtension(meta.name);
        setPdfDoc(doc);
        setPageDims(dims);
        setSession({
          id: meta.id,
          name: cleanName,
          sizeBytes: bytes.byteLength,
          pageCount: doc.numPages,
          bytes,
          persisted: meta.persisted,
        });
        setAnnotations(meta.initialAnnotations);
        setUndoStack([]);
        setRedoStack([]);
        setSelectedAnnId(null);
        setEditingTextId(null);
        setCurrentPage(1);
        setZoom(1);
        setTool('select');
        return {
          id: meta.id,
          name: cleanName,
          sizeBytes: bytes.byteLength,
          pageCount: doc.numPages,
        };
      } catch (err) {
        onNotify?.(
          err instanceof Error
            ? `Impossibile aprire il PDF: ${err.message}`
            : 'Impossibile leggere il file PDF selezionato.'
        );
        return null;
      } finally {
        setLoadingPdf(false);
      }
    },
    [onNotify]
  );

  const handleLoadPdfFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        onNotify?.('Seleziona un file PDF valido (.pdf).');
        return;
      }
      let buf: ArrayBuffer;
      try { buf = await file.arrayBuffer(); }
      catch { onNotify?.('Impossibile leggere il file PDF.'); return; }
      const bytes = new Uint8Array(buf);
      const docId = createId('doc');
      const opened = await openPdfBytes(bytes, {
        id: docId,
        name: file.name,
        persisted: true,
        initialAnnotations: [],
      });
      if (!opened) return;

      const now = new Date().toISOString();
      const nextMeta: DocumentiSavedDocumentMeta = {
        id: opened.id,
        name: opened.name,
        sizeBytes: opened.sizeBytes,
        pageCount: opened.pageCount,
        annotations: [],
        createdAt: now,
        updatedAt: now,
      };
      // Keep the PDF and its import metadata together until Drive confirms
      // the binary upload. A crash between the two archives is recoverable.
      try {
        const savedLocal = await saveDocumentPdfBytes(opened.id, opened.name, bytes, true, nextMeta);
        if (!savedLocal) throw new Error('Salvataggio locale del PDF fallito.');
        dataRef.current = await onImportDocument(nextMeta);
      } catch (error) {
        setSession((prev) => (prev && prev.id === opened.id ? { ...prev, persisted: false } : prev));
        onNotify?.(error instanceof Error ? error.message : 'Salvataggio del PDF non riuscito.');
      }
    },
    [openPdfBytes, onImportDocument, onNotify]
  );

  const handleOpenSavedDocument = useCallback(
    async (docMeta: DocumentiSavedDocumentMeta) => {
      if (session?.id === docMeta.id) return;
      setLoadingDocId(docMeta.id);
      try {
        let bytes = await loadDocumentPdfBytes(docMeta.id);
        if (!bytes && googleConnected) {
          try {
            bytes = await backend.downloadDocumentPdfFromSync(docMeta.id);
            if (bytes) {
              await saveDocumentPdfBytes(docMeta.id, docMeta.name, bytes);
            }
          } catch {
            // handled below if still missing
          }
        }
        if (!bytes) {
          onNotify?.(
            googleConnected
              ? `Il file «${docMeta.name}» non è ancora disponibile su questo dispositivo.`
              : `Connetti Google Drive per scaricare «${docMeta.name}» salvato da un altro dispositivo.`
          );
          return;
        }
        await openPdfBytes(bytes, {
          id: docMeta.id,
          name: docMeta.name,
          persisted: true,
          initialAnnotations: docMeta.annotations || [],
        });
      } finally {
        setLoadingDocId(null);
      }
    },
    [session?.id, googleConnected, openPdfBytes, onNotify]
  );

  const executeDeleteDocument = useCallback(
    async (target: { id: string; name: string; persisted: boolean }) => {
      if (deletingDocumentRef.current) return;
      deletingDocumentRef.current = true;
      setDeletingDocument(true);
      try {
        if (target.persisted) {
          dataRef.current = await onDeleteDocument(target.id);
        }
        setConfirmDeleteDoc(null);
      } catch (error) {
        onNotify?.(error instanceof Error ? error.message : 'Eliminazione del PDF non riuscita.');
        return;
      } finally {
        deletingDocumentRef.current = false;
        setDeletingDocument(false);
      }
      if (sessionRef.current?.id === target.id) {
        setSession(null);
        setPdfDoc(null);
        setPageDims([]);
        setAnnotations([]);
        setUndoStack([]);
        setRedoStack([]);
        setSelectedAnnId(null);
        setEditingTextId(null);
      }
      onNotify?.(
        target.persisted
          ? `«${target.name}» rimosso localmente. Eliminazione da Drive in attesa di sincronizzazione.`
          : `«${target.name}» rimosso.`
      );
    },
    [onDeleteDocument, onNotify]
  );

  // Annotation handlers
  const handleCreateHighlight = useCallback(
    (ann: PdfHighlightAnnotation) => {
      commitAnnotations([...annotationsRef.current, ann], true);
      setSelectedAnnId(ann.id);
    },
    [commitAnnotations]
  );

  const handleCreateTextAt = useCallback(
    (pageIndex: number, nx: number, ny: number) => {
      const boxW = 0.28;
      const boxH = 0.065;
      const newText: PdfTextAnnotation = {
        id: createId('txt'),
        type: 'text',
        pageIndex,
        x: clamp01(Math.min(1 - boxW, nx)),
        y: clamp01(Math.min(1 - boxH, ny)),
        width: boxW,
        height: boxH,
        text: '',
        fontSize: textFontSize,
        fontFamily: textFontFamily,
        color: textColor,
        bold: textBold,
        italic: textItalic,
      };
      commitAnnotations([...annotationsRef.current, newText], true);
      setSelectedAnnId(newText.id);
      setEditingTextId(newText.id);
      setTool('select');
    },
    [textFontSize, textFontFamily, textColor, textBold, textItalic, commitAnnotations]
  );

  const handleUpdateAnnotation = useCallback(
    (id: string, patch: Partial<PdfAnnotation>, commitHistory = false) => {
      const hasKeys = Object.keys(patch).length > 0;
      const next = hasKeys
        ? annotationsRef.current.map((ann) =>
            ann.id === id ? ({ ...ann, ...patch } as PdfAnnotation) : ann
          )
        : annotationsRef.current;
      commitAnnotations(next, commitHistory);
    },
    [commitAnnotations]
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      const next = annotationsRef.current.filter((a) => a.id !== id);
      commitAnnotations(next, true);
      if (selectedAnnId === id) setSelectedAnnId(null);
      if (editingTextId === id) setEditingTextId(null);
    },
    [commitAnnotations, selectedAnnId, editingTextId]
  );

  // Sync text style controls with currently selected text annotation
  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedAnnId) ?? null,
    [annotations, selectedAnnId]
  );

  useEffect(() => {
    if (selectedAnnotation?.type === 'text') {
      setTextFontFamily(selectedAnnotation.fontFamily);
      setTextFontSize(selectedAnnotation.fontSize);
      setTextColor(selectedAnnotation.color);
      setTextBold(Boolean(selectedAnnotation.bold));
      setTextItalic(Boolean(selectedAnnotation.italic));
    } else if (selectedAnnotation?.type === 'highlight') {
      setHighlightColor(selectedAnnotation.color);
    }
  }, [selectedAnnotation?.id]);

  const applyTextStylePatch = useCallback(
    (patch: Partial<PdfTextAnnotation>) => {
      if (patch.fontFamily !== undefined) setTextFontFamily(patch.fontFamily);
      if (patch.fontSize !== undefined) setTextFontSize(patch.fontSize);
      if (patch.color !== undefined) setTextColor(patch.color);
      if (patch.bold !== undefined) setTextBold(patch.bold);
      if (patch.italic !== undefined) setTextItalic(patch.italic);

      if (selectedAnnId) {
        const current = annotationsRef.current.find((a) => a.id === selectedAnnId);
        if (current?.type === 'text') {
          handleUpdateAnnotation(selectedAnnId, patch, true);
        }
      }
    },
    [selectedAnnId, handleUpdateAnnotation]
  );

  const applyHighlightColorChange = useCallback(
    (nextColor: string) => {
      setHighlightColor(nextColor);
      if (selectedAnnId) {
        const current = annotationsRef.current.find((a) => a.id === selectedAnnId);
        if (current?.type === 'highlight') {
          handleUpdateAnnotation(selectedAnnId, { color: nextColor }, true);
        }
      }
    },
    [selectedAnnId, handleUpdateAnnotation]
  );

  // Insert an image onto the currently visible page
  const insertImageOnCurrentPage = useCallback(
    (opts: {
      dataUrl: string;
      width: number;
      height: number;
      label: string;
      savedImageId?: string | null;
    }) => {
      if (!session) return;
      const targetPageIndex = Math.max(0, Math.min(pageDims.length - 1, currentPage - 1));
      const dim = pageDims[targetPageIndex] || { width: 595, height: 842 };
      const pageRatio = dim.width / dim.height;
      const imgRatio = Math.max(0.1, opts.width / Math.max(1, opts.height));
      const normW = Math.min(0.42, Math.max(0.16, 0.28));
      const normH = Math.min(0.45, Math.max(0.05, (normW * pageRatio) / imgRatio));
      const newImg: PdfImageAnnotation = {
        id: createId('img'),
        type: 'image',
        pageIndex: targetPageIndex,
        x: clamp01((1 - normW) / 2),
        y: clamp01(0.18),
        width: normW,
        height: normH,
        ...(opts.savedImageId
          ? { savedImageId: opts.savedImageId }
          : { dataUrl: opts.dataUrl }),
        label: opts.label,
        aspectRatio: imgRatio,
      };
      commitAnnotations([...annotationsRef.current, newImg], true);
      setSelectedAnnId(newImg.id);
      setEditingTextId(null);
      setTool('select');
      setShowImageModal(false);
      onNotify?.(`Immagine «${opts.label}» inserita nella pagina ${targetPageIndex + 1}.`);
    },
    [session, pageDims, currentPage, commitAnnotations, onNotify]
  );

  const handleSelectImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      onNotify?.('Seleziona un file immagine valido (PNG, JPG, WebP).');
      return;
    }
    setPreparingImage(true);
    try {
      const prepared = await prepareDocumentImageFile(file);
      const baseName = file.name.replace(/\.[^.]+$/, '').trim() || 'Immagine';
      setPendingImageUpload({
        ...prepared,
        name: baseName.slice(0, 80),
        saveToLibrary: true,
      });
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Impossibile caricare il file immagine.'
      );
    } finally {
      setPreparingImage(false);
    }
  };

  const handleConfirmPendingImage = () => {
    if (!pendingImageUpload) return;
    const cleanName = pendingImageUpload.name.trim() || 'Immagine';
    let savedImageId: string | null = null;

    if (pendingImageUpload.saveToLibrary) {
      const now = new Date().toISOString();
      const newSaved: DocumentiSavedImage = {
        id: createId('dimg'),
        name: cleanName.slice(0, 80),
        dataUrl: pendingImageUpload.dataUrl,
        width: pendingImageUpload.width,
        height: pendingImageUpload.height,
        createdAt: now,
        updatedAt: now,
      };
      savedImageId = newSaved.id;
      updateSyncedData({
        ...dataRef.current,
        updatedAt: now,
        savedImages: [newSaved, ...dataRef.current.savedImages],
      });
    }

    if (session) {
      insertImageOnCurrentPage({
        dataUrl: pendingImageUpload.dataUrl,
        width: pendingImageUpload.width,
        height: pendingImageUpload.height,
        label: cleanName,
        savedImageId,
      });
    } else if (pendingImageUpload.saveToLibrary) {
      onNotify?.(`Immagine «${cleanName}» salvata nella libreria sincronizzata.`);
    }
    setPendingImageUpload(null);
  };

  const handleCommitRenameImage = (imageId: string) => {
    const trimmed = renameImageDraft.trim().slice(0, 80);
    setRenamingImageId(null);
    setRenameImageDraft('');
    if (!trimmed) return;
    const now = new Date().toISOString();
    updateSyncedData({
      ...dataRef.current,
      updatedAt: now,
      savedImages: dataRef.current.savedImages.map((img) =>
        img.id === imageId ? { ...img, name: trimmed, updatedAt: now } : img
      ),
    });
  };

  const handleDeleteSavedImage = (image: DocumentiSavedImage) => {
    // Preserve any placed annotation on the active PDF by copying its dataUrl inline before deleting from library
    const hasPlacedRef = annotationsRef.current.some(
      (a) => a.type === 'image' && a.savedImageId === image.id
    );
    if (hasPlacedRef) {
      const detached = annotationsRef.current.map((a) =>
        a.type === 'image' && a.savedImageId === image.id
          ? { ...a, savedImageId: null, dataUrl: image.dataUrl }
          : a
      );
      commitAnnotations(detached, false);
    }

    const now = new Date().toISOString();
    updateSyncedData({
      ...dataRef.current,
      updatedAt: now,
      savedImages: dataRef.current.savedImages.map((img) =>
        img.id === image.id
          ? { ...img, dataUrl: '', deleted: true, deletedAt: now, updatedAt: now }
          : img
      ),
    });
    onNotify?.(`Immagine «${image.name}» rimossa dalla memoria.`);
  };

  // Build modified PDF bytes (for download & Drive upload)
  const buildModifiedPdfBytes = useCallback(async (): Promise<Uint8Array> => {
    if (!session) throw new Error('Nessun PDF aperto.');
    return exportAnnotatedPdf(session.bytes, annotationsRef.current, activeSavedImages);
  }, [session, activeSavedImages]);

  const handleDownloadPdf = async () => {
    if (!session) return;
    setExportingPdf(true);
    try {
      const modifiedBytes = await buildModifiedPdfBytes();
      downloadPdfBytes(modifiedBytes, ensurePdfExtension(session.name));
      onNotify?.(`PDF scaricato: ${ensurePdfExtension(session.name)}`);
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? `Errore esportazione PDF: ${err.message}`
          : 'Impossibile esportare il PDF modificato.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const jumpToPage = (targetPage: number) => {
    if (!session) return;
    const clamped = Math.max(1, Math.min(session.pageCount, targetPage));
    setCurrentPage(clamped);
    const pageEl = viewerScrollRef.current?.querySelector<HTMLElement>(
      `[data-page-index="${clamped - 1}"]`
    );
    pageEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const renderWidth = Math.round(stageWidth * zoom);

  return (
    <section
      className={`editor-sheet documenti-view ${isDragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleLoadPdfFile(file);
      }}
    >
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleLoadPdfFile(file);
        }}
      />

      {/* Sticky Material 3 Expressive Header */}
      <header className="documenti-header">
        <div className="documenti-header-top">
          <div className="documenti-title-block">
            <div className="documenti-title-row">
              <span className="documenti-title-icon">
                <FileText size={18} />
              </span>
              <h2>Documenti</h2>
              {session && (
                <span className="documenti-doc-badge" title={session.name}>
                  {session.name}
                </span>
              )}
            </div>
            <p className="documenti-subtitle">
              {session
                ? `${session.pageCount} ${session.pageCount === 1 ? 'pagina' : 'pagine'} · ${formatFileSizeItalian(session.sizeBytes)} · ${annotations.length} ${annotations.length === 1 ? 'modifica' : 'modifiche'}${session.persisted ? ' · Salvato automaticamente in memoria' : ''}`
                : 'Carica un PDF, evidenzia, aggiungi testi o immagini sincronizzate ed esporta in locale o su Google Drive'}
            </p>
          </div>

          <div className="documenti-header-actions">
            <button
              type="button"
              className="finanze-pill-btn primary"
              onClick={() => pdfInputRef.current?.click()}
              disabled={loadingPdf}
            >
              <Upload size={14} />
              <span>{session ? 'Apri altro PDF' : 'Carica PDF'}</span>
            </button>

            <button
              type="button"
              className="finanze-pill-btn tonal"
              onClick={() => {
                setPendingImageUpload(null);
                setShowImageModal(true);
              }}
              title="Gestisci o inserisci immagini sincronizzate"
            >
              <ImagePlus size={14} />
              <span>Immagini ({activeSavedImages.length})</span>
            </button>

            {session && (
              <>
                <button
                  type="button"
                  className="finanze-pill-btn tonal"
                  disabled={exportingPdf}
                  onClick={() => void handleDownloadPdf()}
                  title="Scarica il file PDF con tutte le modifiche applicate"
                >
                  {exportingPdf ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Download size={14} />
                  )}
                  <span>Scarica PDF</span>
                </button>

                <button
                  type="button"
                  className="finanze-pill-btn tonal"
                  onClick={() => setShowDriveModal(true)}
                  title="Carica il PDF modificato su Google Drive scegliendo cartella e nome"
                >
                  <CloudUpload size={14} />
                  <span>Google Drive</span>
                </button>

                <button
                  type="button"
                  className="finanze-pill-btn danger"
                  onClick={() => {
                    if (session.persisted || annotations.length > 0) {
                      setConfirmDeleteDoc({
                        id: session.id,
                        name: session.name,
                        persisted: session.persisted,
                      });
                    } else {
                      void executeDeleteDocument({
                        id: session.id,
                        name: session.name,
                        persisted: false,
                      });
                    }
                  }}
                  title={
                    session.persisted
                      ? 'Elimina il PDF dalla memoria'
                      : 'Chiudi e cancella il PDF corrente'
                  }
                >
                  <Trash2 size={14} />
                  <span>Elimina</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Saved PDFs Strip (always accessible when there are persisted PDFs) */}
        {activeSavedDocs.length > 0 && (
          <div className="documenti-saved-strip" aria-label="PDF salvati in memoria">
            <span className="documenti-saved-strip-label">
              <BookmarkCheck size={12} /> In memoria:
            </span>
            {activeSavedDocs.map((docMeta) => {
              const isCurrent = session?.id === docMeta.id;
              const isBusy = loadingDocId === docMeta.id;
              return (
                <div
                  key={docMeta.id}
                  className={`documenti-saved-chip ${isCurrent ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    className="documenti-saved-chip-open"
                    disabled={isBusy}
                    onClick={() => void handleOpenSavedDocument(docMeta)}
                    title={`Apri «${docMeta.name}» (${docMeta.pageCount} pag. · ${docMeta.annotations.length} annotazioni)`}
                  >
                    {isBusy ? (
                      <Loader2 size={12} className="spin" />
                    ) : (
                      <FileText size={12} />
                    )}
                    <span className="documenti-saved-chip-name">{docMeta.name}</span>
                    {docMeta.annotations.length > 0 && (
                      <span className="documenti-saved-chip-count">
                        {docMeta.annotations.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="documenti-saved-chip-del"
                    aria-label={`Elimina ${docMeta.name} dalla memoria`}
                    title={`Elimina «${docMeta.name}» dalla memoria`}
                    onClick={() =>
                      setConfirmDeleteDoc({
                        id: docMeta.id,
                        name: docMeta.name,
                        persisted: true,
                      })
                    }
                  >
                    <X size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Annotation Toolbar (shown when a PDF is open) */}
        {session && (
          <div className="documenti-toolbar" role="toolbar" aria-label="Strumenti PDF">
            {/* Primary Tool Switcher */}
            <div className="doc-tool-group" role="radiogroup" aria-label="Strumento attivo">
              <button
                type="button"
                role="radio"
                aria-checked={tool === 'select'}
                className={`doc-tool-btn ${tool === 'select' ? 'active' : ''}`}
                onClick={() => setTool('select')}
                title="Leggi, seleziona e sposta annotazioni"
              >
                <MousePointer2 size={14} />
                <span>Seleziona</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={tool === 'highlight'}
                className={`doc-tool-btn ${tool === 'highlight' ? 'active' : ''}`}
                onClick={() => {
                  setEditingTextId(null);
                  setTool('highlight');
                }}
                title="Evidenzia sul PDF con vari colori"
              >
                <Highlighter size={14} />
                <span>Evidenzia</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={tool === 'text'}
                className={`doc-tool-btn ${tool === 'text' ? 'active' : ''}`}
                onClick={() => setTool('text')}
                title="Clicca su una pagina per aggiungere un box di testo"
              >
                <Type size={14} />
                <span>Testo</span>
              </button>
              <button
                type="button"
                className="doc-tool-btn"
                onClick={() => {
                  setPendingImageUpload(null);
                  setShowImageModal(true);
                }}
                title="Aggiungi un’immagine o sceglila dalla libreria salvata"
              >
                <ImagePlus size={14} />
                <span>Immagine</span>
              </button>
            </div>

            <span className="doc-tool-divider" aria-hidden="true" />

            {/* Contextual Tool Options: Highlight */}
            {(tool === 'highlight' || selectedAnnotation?.type === 'highlight') && (
              <div className="doc-tool-options">
                <div className="doc-submode-pills">
                  <button
                    type="button"
                    className={`doc-submode-btn ${highlightMode === 'rect' ? 'active' : ''}`}
                    onClick={() => setHighlightMode('rect')}
                    title="Evidenziazione a riquadro"
                  >
                    <Square size={12} />
                    <span>Riquadro</span>
                  </button>
                  <button
                    type="button"
                    className={`doc-submode-btn ${highlightMode === 'freehand' ? 'active' : ''}`}
                    onClick={() => setHighlightMode('freehand')}
                    title="Evidenziazione a mano libera"
                  >
                    <PenTool size={12} />
                    <span>Libera</span>
                  </button>
                </div>
                <div className="doc-swatch-strip" aria-label="Colori evidenziazione">
                  {PDF_HIGHLIGHT_COLORS.map((sw) => (
                    <button
                      key={sw.value}
                      type="button"
                      className={`doc-color-swatch ${highlightColor === sw.value ? 'active' : ''}`}
                      style={{ background: sw.value }}
                      title={sw.label}
                      aria-label={`Evidenzia ${sw.label}`}
                      onClick={() => applyHighlightColorChange(sw.value)}
                    >
                      {highlightColor === sw.value && <Check size={10} strokeWidth={3} color="#1e293b" />}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Contextual Tool Options: Text Box */}
            {(tool === 'text' || selectedAnnotation?.type === 'text') && (
              <div className="doc-tool-options doc-text-options">
                <M3Select
                  label="Tipo font"
                  triggerClassName="doc-m3-select-trigger"
                  value={textFontFamily}
                  onChange={(val) => applyTextStylePatch({ fontFamily: val as PdfFontFamilyKey })}
                  options={PDF_FONT_OPTIONS.map((f) => ({
                    value: f.key,
                    label: f.label,
                    triggerLabel: f.label.replace(/\s*\([^)]*\)/, ''),
                  }))}
                />
                <M3Select
                  label="Dimensione font"
                  triggerClassName="doc-m3-size-trigger"
                  value={String(textFontSize)}
                  onChange={(val) => applyTextStylePatch({ fontSize: Number(val) })}
                  options={PDF_FONT_SIZES.map((s) => ({
                    value: String(s),
                    label: `${s} pt`,
                    triggerLabel: `${s}pt`,
                  }))}
                />
                <button
                  type="button"
                  className={`doc-icon-toggle ${textBold ? 'active' : ''}`}
                  title="Grassetto"
                  aria-label="Grassetto"
                  aria-pressed={textBold}
                  onClick={() => applyTextStylePatch({ bold: !textBold })}
                >
                  <Bold size={13} />
                </button>
                <button
                  type="button"
                  className={`doc-icon-toggle ${textItalic ? 'active' : ''}`}
                  title="Corsivo"
                  aria-label="Corsivo"
                  aria-pressed={textItalic}
                  onClick={() => applyTextStylePatch({ italic: !textItalic })}
                >
                  <Italic size={13} />
                </button>
                <div ref={textColorAnchorRef} className="m3-dropdown-anchor">
                  <button
                    type="button"
                    className={`doc-color-picker-btn ${textColorMenuOpen ? 'open' : ''}`}
                    title="Colore testo"
                    aria-label="Scegli colore testo"
                    aria-haspopup="menu"
                    aria-expanded={textColorMenuOpen}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setTextColorMenuOpen((v) => !v)}
                  >
                    <span className="doc-color-picker-icon">
                      <Baseline size={13} />
                      <span
                        className="doc-color-picker-bar"
                        style={{ background: textColor }}
                      />
                    </span>
                    <ChevronDown
                      size={11}
                      className={`m3-dropdown-chevron ${textColorMenuOpen ? 'open' : ''}`}
                    />
                  </button>

                  <ToolbarPopover
                    open={textColorMenuOpen}
                    anchorRef={textColorAnchorRef}
                    onClose={() => setTextColorMenuOpen(false)}
                    className="m3-dropdown-menu doc-color-popover"
                    role="menu"
                    ariaLabel="Colore testo"
                  >
                    {() => (
                      <>
                        <div className="m3-dropdown-header">Colore testo</div>
                        <div className="doc-color-popover-grid">
                          {PDF_TEXT_COLORS.map((sw) => (
                            <button
                              key={sw.value}
                              type="button"
                              className={`doc-color-swatch ${textColor === sw.value ? 'active' : ''}`}
                              style={{ background: sw.value }}
                              title={sw.label}
                              aria-label={`Colore testo ${sw.label}`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                applyTextStylePatch({ color: sw.value });
                                setTextColorMenuOpen(false);
                              }}
                            >
                              {textColor === sw.value && (
                                <Check size={10} strokeWidth={3} color="#ffffff" />
                              )}
                            </button>
                          ))}
                        </div>
                        <label className="doc-color-custom-row">
                          <span>Colore personalizzato</span>
                          <span className="doc-custom-color-wrap">
                            <input
                              type="color"
                              value={textColor}
                              aria-label="Colore testo personalizzato"
                              onChange={(e) => applyTextStylePatch({ color: e.target.value })}
                            />
                          </span>
                        </label>
                      </>
                    )}
                  </ToolbarPopover>
                </div>
              </div>
            )}

            {/* Right Controls: Undo/Redo, Page Nav, Zoom */}
            <div className="doc-toolbar-right">
              <div className="doc-compact-group">
                <button
                  type="button"
                  className="icon-btn-sm"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  title="Annulla (Ctrl+Z)"
                  aria-label="Annulla"
                >
                  <Undo2 size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn-sm"
                  disabled={redoStack.length === 0}
                  onClick={handleRedo}
                  title="Ripeti (Ctrl+Y)"
                  aria-label="Ripeti"
                >
                  <Redo2 size={14} />
                </button>
              </div>

              <div className="doc-compact-group">
                <button
                  type="button"
                  className="icon-btn-sm"
                  disabled={currentPage <= 1}
                  onClick={() => jumpToPage(currentPage - 1)}
                  title="Pagina precedente"
                  aria-label="Pagina precedente"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="doc-page-counter">
                  {currentPage} / {session.pageCount}
                </span>
                <button
                  type="button"
                  className="icon-btn-sm"
                  disabled={currentPage >= session.pageCount}
                  onClick={() => jumpToPage(currentPage + 1)}
                  title="Pagina successiva"
                  aria-label="Pagina successiva"
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              <div className="doc-compact-group">
                <button
                  type="button"
                  className="icon-btn-sm"
                  disabled={zoom <= 0.6}
                  onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
                  title="Riduci zoom"
                  aria-label="Riduci zoom"
                >
                  <ZoomOut size={14} />
                </button>
                <button
                  type="button"
                  className="doc-zoom-pill"
                  onClick={() => setZoom(1)}
                  title="Ripristina zoom 100%"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  className="icon-btn-sm"
                  disabled={zoom >= 2.2}
                  onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.15).toFixed(2)))}
                  title="Aumenta zoom"
                  aria-label="Aumenta zoom"
                >
                  <ZoomIn size={14} />
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Content Area */}
      {loadingPdf ? (
        <div className="documenti-empty-stage">
          <div className="documenti-loading-card">
            <Loader2 size={28} className="spin" />
            <h3>Caricamento PDF...</h3>
            <p>Preparazione delle pagine per la lettura e l&apos;annotazione.</p>
          </div>
        </div>
      ) : !session || !pdfDoc ? (
        <div className="documenti-empty-stage">
          <div
            className="documenti-dropzone-card"
            role="button"
            tabIndex={0}
            onClick={() => pdfInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                pdfInputRef.current?.click();
              }
            }}
          >
            <span className="documenti-dropzone-icon">
              <FolderOpen size={28} />
            </span>
            <h3>Carica un file PDF</h3>
            <p>
              Trascina qui un PDF oppure clicca per aprirlo. Potrai evidenziarlo con vari colori,
              aggiungere box di testo personalizzati e inserire immagini salvate in memoria.
            </p>
            <span className="finanze-pill-btn primary">
              <Upload size={14} />
              Seleziona file PDF
            </span>
          </div>

          {activeSavedDocs.length > 0 && (
            <div className="documenti-saved-grid-wrap">
              <div className="documenti-section-heading">
                <BookmarkCheck size={15} />
                <span>Documenti salvati in memoria ({activeSavedDocs.length})</span>
              </div>
              <div className="documenti-saved-grid">
                {activeSavedDocs.map((docMeta) => (
                  <div key={docMeta.id} className="documenti-saved-card">
                    <button
                      type="button"
                      className="documenti-saved-card-main"
                      disabled={loadingDocId === docMeta.id}
                      onClick={() => void handleOpenSavedDocument(docMeta)}
                    >
                      <span className="documenti-saved-card-icon">
                        {loadingDocId === docMeta.id ? (
                          <Loader2 size={18} className="spin" />
                        ) : (
                          <FileText size={18} />
                        )}
                      </span>
                      <div className="documenti-saved-card-info">
                        <strong>{docMeta.name}</strong>
                        <span>
                          {docMeta.pageCount} {docMeta.pageCount === 1 ? 'pagina' : 'pagine'} ·{' '}
                          {formatFileSizeItalian(docMeta.sizeBytes)} ·{' '}
                          {docMeta.annotations.length}{' '}
                          {docMeta.annotations.length === 1 ? 'modifica' : 'modifiche'}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="icon-btn-sm trash-hover-danger"
                      title={`Elimina «${docMeta.name}» dalla memoria`}
                      aria-label={`Elimina ${docMeta.name}`}
                      onClick={() =>
                        setConfirmDeleteDoc({
                          id: docMeta.id,
                          name: docMeta.name,
                          persisted: true,
                        })
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div ref={viewerScrollRef} className="documenti-viewer-scroll">
          {tool !== 'select' && !toolHintDismissed && (
            <div className="documenti-tool-hint-anchor" aria-live="polite">
              <div className="documenti-tool-hint-pill">
                {tool === 'highlight'
                  ? highlightMode === 'rect'
                    ? 'Trascina su una pagina per evidenziare un riquadro.'
                    : 'Trascina a mano libera su una pagina per evidenziare.'
                  : 'Clicca in qualsiasi punto della pagina per inserire un box di testo.'}
              </div>
            </div>
          )}
          <div
            className="documenti-pages-stack"
            onPointerDownCapture={() => {
              if (tool !== 'select' && !toolHintDismissed) {
                setToolHintDismissed(true);
              }
            }}
          >
            {pageDims.map((dim, idx) => (
              <PdfPageStage
                key={`${session.id}-p-${idx}`}
                pdfDoc={pdfDoc}
                pageIndex={idx}
                baseDim={dim}
                renderWidth={renderWidth}
                tool={tool}
                highlightMode={highlightMode}
                highlightColor={highlightColor}
                annotations={annotations.filter((a) => a.pageIndex === idx)}
                savedImages={activeSavedImages}
                selectedId={selectedAnnId}
                editingTextId={editingTextId}
                onSelectAnnotation={setSelectedAnnId}
                onStartEditText={setEditingTextId}
                onCreateHighlight={handleCreateHighlight}
                onCreateTextAt={handleCreateTextAt}
                onUpdateAnnotation={handleUpdateAnnotation}
                onDeleteAnnotation={handleDeleteAnnotation}
                onPageVisible={(pIdx) => setCurrentPage(pIdx + 1)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Image Upload & Synced Library Modal */}
      {showImageModal && (
        <div className="modal-overlay" onClick={() => setShowImageModal(false)}>
          <div
            className="modal-card documenti-image-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Aggiungi o gestisci immagini"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleSelectImageFile(file);
              }}
            />

            <div className="doc-modal-header">
              <div className="doc-modal-header-lead">
                <span className="settings-header-badge">
                  <ImagePlus size={17} />
                </span>
                <div>
                  <h2 className="modal-title" style={{ margin: 0 }}>
                    Immagini per PDF
                  </h2>
                  <span className="settings-header-subtitle">
                    Carica un&apos;immagine o riutilizza quelle salvate e sincronizzate
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="icon-btn-sm"
                onClick={() => setShowImageModal(false)}
                aria-label="Chiudi"
              >
                <X size={16} />
              </button>
            </div>

            {/* New Image Upload Area */}
            {pendingImageUpload ? (
              <div className="doc-img-staging-card">
                <div className="doc-img-staging-preview">
                  <img src={pendingImageUpload.dataUrl} alt={pendingImageUpload.name} />
                </div>
                <div className="doc-img-staging-controls">
                  <label className="doc-m3-switch-row">
                    <div>
                      <strong>Mantieni in memoria (sincronizzata)</strong>
                      <span>
                        Salva questa immagine nell&apos;archivio sincronizzato di myLife per
                        riutilizzarla su tutti i tuoi dispositivi
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pendingImageUpload.saveToLibrary}
                      className={`m3-switch ${pendingImageUpload.saveToLibrary ? 'checked' : ''}`}
                      onClick={() =>
                        setPendingImageUpload((prev) =>
                          prev ? { ...prev, saveToLibrary: !prev.saveToLibrary } : prev
                        )
                      }
                    >
                      <span className="m3-switch-thumb" />
                    </button>
                  </label>

                  <div className="doc-drive-field">
                    <label className="doc-drive-label" htmlFor="doc-img-name-input">
                      {pendingImageUpload.saveToLibrary
                        ? 'Nome immagine salvata'
                        : 'Etichetta immagine (opzionale)'}
                    </label>
                    <input
                      id="doc-img-name-input"
                      type="text"
                      className="doc-drive-input"
                      value={pendingImageUpload.name}
                      maxLength={80}
                      placeholder="Es. Firma, Timbro, Logo..."
                      onChange={(e) =>
                        setPendingImageUpload((prev) =>
                          prev ? { ...prev, name: e.target.value } : prev
                        )
                      }
                    />
                  </div>

                  <div className="doc-img-staging-actions">
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => setPendingImageUpload(null)}
                    >
                      Cambia immagine
                    </button>
                    <button
                      type="button"
                      className="pill-btn primary"
                      disabled={
                        pendingImageUpload.saveToLibrary && !pendingImageUpload.name.trim()
                      }
                      onClick={handleConfirmPendingImage}
                    >
                      <Check size={14} />
                      {session
                        ? pendingImageUpload.saveToLibrary
                          ? 'Salva e inserisci nel PDF'
                          : 'Inserisci solo in questo PDF'
                        : 'Salva in memoria'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="doc-img-upload-trigger"
                disabled={preparingImage}
                onClick={() => imageInputRef.current?.click()}
              >
                {preparingImage ? (
                  <Loader2 size={18} className="spin" />
                ) : (
                  <Upload size={18} />
                )}
                <div>
                  <strong>Carica nuova immagine dal dispositivo</strong>
                  <span>PNG (anche trasparenti come firme), JPG o WebP</span>
                </div>
              </button>
            )}

            {/* Synced Saved Images Gallery */}
            <div className="doc-saved-images-section">
              <div className="doc-saved-images-header">
                <span>Immagini salvate in memoria ({activeSavedImages.length})</span>
                <span className="doc-sync-pill">
                  <Cloud size={11} /> Sincronizzate
                </span>
              </div>

              {activeSavedImages.length === 0 ? (
                <div className="doc-saved-images-empty">
                  <ImageIcon size={20} />
                  <span>
                    Nessuna immagine salvata. Carica una firma, un timbro o un logo e attiva
                    &laquo;Mantieni in memoria&raquo;.
                  </span>
                </div>
              ) : (
                <div className="doc-saved-images-grid">
                  {activeSavedImages.map((img) => {
                    const isRenaming = renamingImageId === img.id;
                    return (
                      <div key={img.id} className="doc-saved-image-card">
                        <div
                          className={`doc-saved-image-thumb ${session ? 'clickable' : ''}`}
                          onClick={() => {
                            if (!session) return;
                            insertImageOnCurrentPage({
                              dataUrl: img.dataUrl,
                              width: img.width,
                              height: img.height,
                              label: img.name,
                              savedImageId: img.id,
                            });
                          }}
                          title={
                            session
                              ? `Clicca per inserire «${img.name}» nella pagina ${currentPage}`
                              : img.name
                          }
                        >
                          <img src={img.dataUrl} alt={img.name} />
                        </div>
                        <div className="doc-saved-image-footer">
                          {isRenaming ? (
                            <input
                              type="text"
                              className="doc-img-rename-input"
                              value={renameImageDraft}
                              autoFocus
                              maxLength={80}
                              onChange={(e) => setRenameImageDraft(e.target.value)}
                              onBlur={() => handleCommitRenameImage(img.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleCommitRenameImage(img.id);
                                } else if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  setRenamingImageId(null);
                                }
                              }}
                            />
                          ) : (
                            <span className="doc-saved-image-name" title={img.name}>
                              {img.name}
                            </span>
                          )}
                          <div className="doc-saved-image-actions">
                            {session && !isRenaming && (
                              <button
                                type="button"
                                className="doc-img-insert-chip"
                                onClick={() =>
                                  insertImageOnCurrentPage({
                                    dataUrl: img.dataUrl,
                                    width: img.width,
                                    height: img.height,
                                    label: img.name,
                                    savedImageId: img.id,
                                  })
                                }
                              >
                                Inserisci
                              </button>
                            )}
                            {!isRenaming && (
                              <button
                                type="button"
                                className="icon-btn-sm"
                                title={`Rinomina «${img.name}»`}
                                aria-label={`Rinomina ${img.name}`}
                                onClick={() => {
                                  setRenamingImageId(img.id);
                                  setRenameImageDraft(img.name);
                                }}
                              >
                                <Pencil size={12} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="icon-btn-sm trash-hover-danger"
                              title={`Elimina «${img.name}» dalla memoria`}
                              aria-label={`Elimina ${img.name}`}
                              onClick={() => handleDeleteSavedImage(img)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Google Drive Folder Picker & Upload Modal */}
      {showDriveModal && session && (
        <DriveUploadModal
          defaultFileName={session.name}
          googleConnected={googleConnected}
          onAuthorizeDrive={onAuthorizeDrive}
          onBuildPdfBytes={buildModifiedPdfBytes}
          onClose={() => setShowDriveModal(false)}
          onUploaded={(res: GoogleDriveUploadResult, path: string) => {
            onNotify?.(`«${res.name}» caricato in ${path}.`);
          }}
        />
      )}

      {/* Delete PDF Confirmation Dialog */}
      {confirmDeleteDoc && (
        <div className="modal-overlay" onClick={() => { if (!deletingDocumentRef.current) setConfirmDeleteDoc(null); }}>
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            style={{ maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="modal-title" style={{ marginTop: 0 }}>
              {confirmDeleteDoc.persisted ? 'Elimina PDF dalla memoria' : 'Chiudi PDF'}
            </h2>
            <p style={{ margin: '0 0 18px', fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              {confirmDeleteDoc.persisted
                ? `Vuoi eliminare «${confirmDeleteDoc.name}» e le sue annotazioni dalla memoria locale e dalla sincronizzazione?`
                : `Vuoi chiudere «${confirmDeleteDoc.name}»? Le modifiche non salvate o scaricate andranno perse.`}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="pill-btn"
                onClick={() => setConfirmDeleteDoc(null)}
                disabled={deletingDocument}
              >
                Annulla
              </button>
              <button
                type="button"
                className="pill-btn danger"
                onClick={() => void executeDeleteDocument(confirmDeleteDoc)}
                disabled={deletingDocument}
              >
                <Trash2 size={14} />
                {confirmDeleteDoc.persisted ? 'Elimina definitivamente' : 'Chiudi e cancella'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
