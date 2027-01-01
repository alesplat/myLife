/**
 * Data model, normalization, and cross-device CRDT-style merge utilities
 * for the "Documenti" PDF reader/annotator section.
 *
 * - Saved images (e.g. signatures, stamps, logos) are synced across devices
 *   via UiSettings.documentiData, just like images in notes and date boxes.
 * - Saved PDF documents store lightweight metadata + annotations in
 *   UiSettings.documentiData, while the raw PDF binary is stored in local
 *   IndexedDB and synced via Google Drive appDataFolder.
 */

export type PdfFontFamilyKey =
  | 'helvetica'
  | 'times'
  | 'courier'
  | 'arial'
  | 'georgia'
  | 'verdana';

export interface PdfFontOption {
  key: PdfFontFamilyKey;
  label: string;
  cssFamily: string;
  pdfStandardFamily: 'helvetica' | 'times' | 'courier';
}

export const PDF_FONT_OPTIONS: PdfFontOption[] = [
  {
    key: 'helvetica',
    label: 'Helvetica (Sans)',
    cssFamily: '"Inter", "Helvetica Neue", Helvetica, Arial, sans-serif',
    pdfStandardFamily: 'helvetica',
  },
  {
    key: 'arial',
    label: 'Arial',
    cssFamily: 'Arial, Helvetica, sans-serif',
    pdfStandardFamily: 'helvetica',
  },
  {
    key: 'verdana',
    label: 'Verdana',
    cssFamily: 'Verdana, Geneva, sans-serif',
    pdfStandardFamily: 'helvetica',
  },
  {
    key: 'times',
    label: 'Times New Roman',
    cssFamily: '"Times New Roman", Times, serif',
    pdfStandardFamily: 'times',
  },
  {
    key: 'georgia',
    label: 'Georgia',
    cssFamily: 'Georgia, "Times New Roman", serif',
    pdfStandardFamily: 'times',
  },
  {
    key: 'courier',
    label: 'Courier (Mono)',
    cssFamily: '"Courier New", Consolas, monospace',
    pdfStandardFamily: 'courier',
  },
];

export const PDF_FONT_SIZES = [8, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48];

export interface PdfColorSwatch {
  label: string;
  value: string;
}

export const PDF_HIGHLIGHT_COLORS: PdfColorSwatch[] = [
  { label: 'Giallo', value: '#fde047' },
  { label: 'Verde', value: '#86efac' },
  { label: 'Azzurro', value: '#7dd3fc' },
  { label: 'Rosa', value: '#f9a8d4' },
  { label: 'Arancione', value: '#fdba74' },
  { label: 'Lavanda', value: '#d8b4fe' },
  { label: 'Rosso chiaro', value: '#fca5a5' },
];

export const PDF_TEXT_COLORS: PdfColorSwatch[] = [
  { label: 'Nero', value: '#111827' },
  { label: 'Grigio scuro', value: '#475569' },
  { label: 'Blu', value: '#1d4ed8' },
  { label: 'Rosso', value: '#dc2626' },
  { label: 'Verde', value: '#15803d' },
  { label: 'Viola', value: '#7e22ce' },
  { label: 'Arancione', value: '#c2410c' },
  { label: 'Ottanio', value: '#0f766e' },
];

export function resolvePdfFontOption(key: string | undefined | null): PdfFontOption {
  return PDF_FONT_OPTIONS.find((opt) => opt.key === key) ?? PDF_FONT_OPTIONS[0];
}

export interface PdfNormalizedPoint {
  x: number; // 0..1 relative to page width
  y: number; // 0..1 relative to page height (top-down)
}

export interface PdfHighlightAnnotation {
  id: string;
  type: 'highlight';
  pageIndex: number; // 0-based
  mode: 'rect' | 'freehand';
  color: string;
  opacity: number;
  /** Bounding box in normalized 0..1 page coordinates (top-down) */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Normalized points for freehand strokes */
  points?: PdfNormalizedPoint[];
  /** Stroke thickness normalized to page width (e.g. 0.024) */
  strokeWidth?: number;
}

export interface PdfTextAnnotation {
  id: string;
  type: 'text';
  pageIndex: number; // 0-based
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
  text: string;
  fontSize: number; // PDF pt (8..72)
  fontFamily: PdfFontFamilyKey;
  color: string;
  bold?: boolean;
  italic?: boolean;
}

export interface PdfImageAnnotation {
  id: string;
  type: 'image';
  pageIndex: number; // 0-based
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
  /** Optional link to a synced saved image so we avoid duplicating base64 data */
  savedImageId?: string | null;
  /** Inline dataUrl for one-off (unsaved) images or fallback cache */
  dataUrl?: string;
  label?: string;
  aspectRatio?: number;
}

export type PdfAnnotation =
  | PdfHighlightAnnotation
  | PdfTextAnnotation
  | PdfImageAnnotation;

export interface DocumentiSavedImage {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
  deletedAt?: string | null;
}

export interface DocumentiSavedDocumentMeta {
  id: string;
  name: string;
  sizeBytes: number;
  pageCount: number;
  annotations: PdfAnnotation[];
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
  deletedAt?: string | null;
}

export interface DocumentiSyncedData {
  updatedAt: string;
  savedImages: DocumentiSavedImage[];
  savedDocuments: DocumentiSavedDocumentMeta[];
}

export function createDefaultDocumentiData(): DocumentiSyncedData {
  return {
    updatedAt: '1970-01-01T00:00:00.000Z',
    savedImages: [],
    savedDocuments: [],
  };
}

function clamp01(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function isValidHexColor(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());
}

export function normalizePdfAnnotation(raw: unknown): PdfAnnotation | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const pageIndex = Number(obj.pageIndex);
  if (!id || !Number.isInteger(pageIndex) || pageIndex < 0) return null;

  if (obj.type === 'highlight') {
    const mode = obj.mode === 'freehand' ? 'freehand' : 'rect';
    const color = isValidHexColor(obj.color) ? obj.color.trim() : PDF_HIGHLIGHT_COLORS[0].value;
    const rawOpacity = Number(obj.opacity);
    const opacity = Number.isFinite(rawOpacity)
      ? Math.max(0.12, Math.min(0.85, rawOpacity))
      : 0.42;
    const x = clamp01(obj.x, 0.1);
    const y = clamp01(obj.y, 0.1);
    const width = Math.max(0.005, Math.min(1 - x, clamp01(obj.width, 0.2)));
    const height = Math.max(0.005, Math.min(1 - y, clamp01(obj.height, 0.03)));
    let points: PdfNormalizedPoint[] | undefined;
    if (mode === 'freehand' && Array.isArray(obj.points)) {
      const cleaned: PdfNormalizedPoint[] = [];
      for (const pt of obj.points) {
        if (!pt || typeof pt !== 'object') continue;
        const p = pt as { x?: unknown; y?: unknown };
        const px = Number(p.x);
        const py = Number(p.y);
        if (Number.isFinite(px) && Number.isFinite(py)) {
          cleaned.push({ x: clamp01(px), y: clamp01(py) });
        }
      }
      if (cleaned.length >= 2) points = cleaned;
    }
    const rawStroke = Number(obj.strokeWidth);
    const strokeWidth =
      mode === 'freehand'
        ? Number.isFinite(rawStroke)
          ? Math.max(0.006, Math.min(0.08, rawStroke))
          : 0.022
        : undefined;
    return {
      id,
      type: 'highlight',
      pageIndex,
      mode: mode === 'freehand' && points ? 'freehand' : 'rect',
      color,
      opacity,
      x,
      y,
      width,
      height,
      ...(points ? { points } : {}),
      ...(strokeWidth !== undefined ? { strokeWidth } : {}),
    };
  }

  if (obj.type === 'text') {
    const x = clamp01(obj.x, 0.1);
    const y = clamp01(obj.y, 0.1);
    const width = Math.max(0.04, Math.min(1 - x, clamp01(obj.width, 0.3)));
    const height = Math.max(0.02, Math.min(1 - y, clamp01(obj.height, 0.06)));
    const rawSize = Number(obj.fontSize);
    const fontSize = Number.isFinite(rawSize)
      ? Math.max(8, Math.min(72, Math.round(rawSize)))
      : 14;
    const fontFamily = resolvePdfFontOption(
      typeof obj.fontFamily === 'string' ? obj.fontFamily : 'helvetica'
    ).key;
    const color = isValidHexColor(obj.color) ? obj.color.trim() : '#111827';
    return {
      id,
      type: 'text',
      pageIndex,
      x,
      y,
      width,
      height,
      text: typeof obj.text === 'string' ? obj.text : '',
      fontSize,
      fontFamily,
      color,
      ...(obj.bold === true ? { bold: true } : {}),
      ...(obj.italic === true ? { italic: true } : {}),
    };
  }

  if (obj.type === 'image') {
    const savedImageId =
      typeof obj.savedImageId === 'string' && obj.savedImageId.trim()
        ? obj.savedImageId.trim()
        : null;
    const dataUrl =
      typeof obj.dataUrl === 'string' && obj.dataUrl.startsWith('data:image/')
        ? obj.dataUrl
        : undefined;
    if (!savedImageId && !dataUrl) return null;
    const x = clamp01(obj.x, 0.1);
    const y = clamp01(obj.y, 0.1);
    const width = Math.max(0.02, Math.min(1 - x, clamp01(obj.width, 0.25)));
    const height = Math.max(0.02, Math.min(1 - y, clamp01(obj.height, 0.15)));
    const rawRatio = Number(obj.aspectRatio);
    return {
      id,
      type: 'image',
      pageIndex,
      x,
      y,
      width,
      height,
      ...(savedImageId ? { savedImageId } : {}),
      ...(dataUrl ? { dataUrl } : {}),
      ...(typeof obj.label === 'string' && obj.label.trim() ? { label: obj.label.trim() } : {}),
      ...(Number.isFinite(rawRatio) && rawRatio > 0 ? { aspectRatio: rawRatio } : {}),
    };
  }

  return null;
}

export function normalizeDocumentiData(raw: unknown): DocumentiSyncedData {
  const base = createDefaultDocumentiData();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<DocumentiSyncedData>;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim()
      : base.updatedAt;

  const savedImages: DocumentiSavedImage[] = [];
  const seenImages = new Set<string>();
  if (Array.isArray(obj.savedImages)) {
    for (const item of obj.savedImages) {
      if (!item || typeof item !== 'object') continue;
      const img = item as Partial<DocumentiSavedImage>;
      const id = typeof img.id === 'string' ? img.id.trim() : '';
      if (!id || seenImages.has(id)) continue;
      const deleted = img.deleted === true;
      const dataUrl = typeof img.dataUrl === 'string' ? img.dataUrl : '';
      if (!deleted && !dataUrl.startsWith('data:image/')) continue;
      seenImages.add(id);
      const createdAt =
        typeof img.createdAt === 'string' && img.createdAt ? img.createdAt : updatedAt;
      const itemUpdatedAt =
        typeof img.updatedAt === 'string' && img.updatedAt ? img.updatedAt : createdAt;
      savedImages.push({
        id,
        name:
          typeof img.name === 'string' && img.name.trim()
            ? img.name.trim().slice(0, 80)
            : 'Immagine',
        dataUrl: deleted ? '' : dataUrl,
        width: Number.isFinite(Number(img.width)) && Number(img.width) > 0 ? Math.round(Number(img.width)) : 400,
        height: Number.isFinite(Number(img.height)) && Number(img.height) > 0 ? Math.round(Number(img.height)) : 300,
        createdAt,
        updatedAt: itemUpdatedAt,
        ...(deleted ? { deleted: true, deletedAt: img.deletedAt ?? itemUpdatedAt } : {}),
      });
    }
  }

  const savedDocuments: DocumentiSavedDocumentMeta[] = [];
  const seenDocs = new Set<string>();
  if (Array.isArray(obj.savedDocuments)) {
    for (const item of obj.savedDocuments) {
      if (!item || typeof item !== 'object') continue;
      const doc = item as Partial<DocumentiSavedDocumentMeta>;
      const id = typeof doc.id === 'string' ? doc.id.trim() : '';
      if (!id || seenDocs.has(id)) continue;
      seenDocs.add(id);
      const deleted = doc.deleted === true;
      const createdAt =
        typeof doc.createdAt === 'string' && doc.createdAt ? doc.createdAt : updatedAt;
      const itemUpdatedAt =
        typeof doc.updatedAt === 'string' && doc.updatedAt ? doc.updatedAt : createdAt;
      const annotations: PdfAnnotation[] = [];
      if (!deleted && Array.isArray(doc.annotations)) {
        for (const rawAnn of doc.annotations) {
          const parsed = normalizePdfAnnotation(rawAnn);
          if (parsed) annotations.push(parsed);
        }
      }
      savedDocuments.push({
        id,
        name:
          typeof doc.name === 'string' && doc.name.trim()
            ? doc.name.trim().slice(0, 160)
            : 'Documento.pdf',
        sizeBytes:
          Number.isFinite(Number(doc.sizeBytes)) && Number(doc.sizeBytes) >= 0
            ? Math.round(Number(doc.sizeBytes))
            : 0,
        pageCount:
          Number.isFinite(Number(doc.pageCount)) && Number(doc.pageCount) >= 0
            ? Math.round(Number(doc.pageCount))
            : 0,
        annotations,
        createdAt,
        updatedAt: itemUpdatedAt,
        ...(deleted ? { deleted: true, deletedAt: doc.deletedAt ?? itemUpdatedAt } : {}),
      });
    }
  }

  return {
    updatedAt,
    savedImages,
    savedDocuments,
  };
}

/**
 * Merges two DocumentiSyncedData snapshots per-item by updatedAt (LWW with tombstones),
 * so adding/renaming/deleting images or saved PDFs on different devices never clobbers each other.
 */
export function mergeDocumentiData(
  localRaw: DocumentiSyncedData | undefined,
  remoteRaw: DocumentiSyncedData | undefined
): DocumentiSyncedData | undefined {
  if (!localRaw && !remoteRaw) return undefined;
  if (!localRaw) return normalizeDocumentiData(remoteRaw);
  if (!remoteRaw) return normalizeDocumentiData(localRaw);

  const local = normalizeDocumentiData(localRaw);
  const remote = normalizeDocumentiData(remoteRaw);

  const imageMap = new Map<string, DocumentiSavedImage>();
  for (const img of remote.savedImages) imageMap.set(img.id, img);
  for (const img of local.savedImages) {
    const existing = imageMap.get(img.id);
    if (!existing || (img.updatedAt || '') > (existing.updatedAt || '')) {
      imageMap.set(img.id, img);
    }
  }

  const docMap = new Map<string, DocumentiSavedDocumentMeta>();
  for (const doc of remote.savedDocuments) docMap.set(doc.id, doc);
  for (const doc of local.savedDocuments) {
    const existing = docMap.get(doc.id);
    if (!existing || (doc.updatedAt || '') > (existing.updatedAt || '')) {
      docMap.set(doc.id, doc);
    }
  }

  const savedImages = Array.from(imageMap.values()).sort((a, b) =>
    (b.createdAt || '').localeCompare(a.createdAt || '') || a.id.localeCompare(b.id)
  );
  const savedDocuments = Array.from(docMap.values()).sort((a, b) =>
    (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.id.localeCompare(b.id)
  );

  let maxUpdated = (local.updatedAt || '') > (remote.updatedAt || '') ? local.updatedAt : remote.updatedAt;
  for (const img of savedImages) {
    if ((img.updatedAt || '') > maxUpdated) maxUpdated = img.updatedAt;
  }
  for (const doc of savedDocuments) {
    if ((doc.updatedAt || '') > maxUpdated) maxUpdated = doc.updatedAt;
  }

  return {
    updatedAt: maxUpdated,
    savedImages,
    savedDocuments,
  };
}

/**
 * Compresses an uploaded image file to a clean dataUrl (max 1400px),
 * preserving PNG transparency for signatures/stamps/logos, or using JPEG 0.88 for opaque photos.
 */
export async function prepareDocumentImageFile(
  file: File,
  maxDim = 1400
): Promise<{ dataUrl: string; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Impossibile leggere il file immagine.'));
      el.src = objectUrl;
    });

    let width = img.naturalWidth || img.width || 400;
    let height = img.naturalHeight || img.height || 300;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contesto grafico non disponibile.');
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const isLikelyTransparentType =
      file.type === 'image/png' ||
      file.type === 'image/webp' ||
      file.type === 'image/gif' ||
      file.type === 'image/svg+xml' ||
      /\.(png|webp|gif|svg)$/i.test(file.name);

    let hasTransparency = false;
    if (isLikelyTransparentType) {
      try {
        const pixels = ctx.getImageData(0, 0, width, height).data;
        for (let i = 3; i < pixels.length; i += 16) {
          if (pixels[i] < 250) {
            hasTransparency = true;
            break;
          }
        }
      } catch {
        hasTransparency = true;
      }
    }

    const dataUrl = hasTransparency
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL('image/jpeg', 0.88);
    return { dataUrl, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function ensurePdfExtension(filename: string): string {
  const clean = filename.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  if (!clean) return 'documento.pdf';
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
}

export function formatFileSizeItalian(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

export function resolveAnnotationImageDataUrl(
  annotation: PdfImageAnnotation,
  savedImages: DocumentiSavedImage[]
): string | null {
  if (annotation.savedImageId) {
    const found = savedImages.find(
      (img) => img.id === annotation.savedImageId && !img.deleted && img.dataUrl
    );
    if (found) return found.dataUrl;
  }
  if (annotation.dataUrl && annotation.dataUrl.startsWith('data:image/')) {
    return annotation.dataUrl;
  }
  return null;
}

export function drivePdfArchiveName(docId: string, preview = false): string {
  const prefix = preview ? 'mylife-dev-' : 'mylife-web-';
  return `${prefix}pdf-${docId}.pdf`;
}
