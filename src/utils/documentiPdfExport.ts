/**
 * Client-side PDF annotation flattening & export using pdf-lib (lazy-loaded).
 *
 * Burns highlights (rect & freehand), styled text boxes (font family, size,
 * bold/italic, color), and embedded images directly onto the original PDF
 * pages while keeping original PDF text crisp and selectable.
 */

import type { PDFFont, PDFPage, RGB } from 'pdf-lib';
import {
  resolveAnnotationImageDataUrl,
  resolvePdfFontOption,
  type DocumentiSavedImage,
  type PdfAnnotation,
  type PdfFontFamilyKey,
  type PdfHighlightAnnotation,
  type PdfImageAnnotation,
  type PdfTextAnnotation,
} from './documentiEngine';

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = (hex || '#000000').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r / 255 : 0,
    Number.isFinite(g) ? g / 255 : 0,
    Number.isFinite(b) ? b / 255 : 0,
  ];
}

function decodeDataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return null;
  const header = dataUrl.slice(0, comma);
  const mimeMatch = /^data:([^;]+);base64$/i.exec(header.trim());
  if (!mimeMatch) return null;
  const mime = mimeMatch[1].toLowerCase();
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { mime, bytes };
}

async function convertDataUrlToPngBytes(dataUrl: string): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = dataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth || img.width || 1);
    canvas.height = Math.max(1, img.naturalHeight || img.height || 1);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const pngDataUrl = canvas.toDataURL('image/png');
    return decodeDataUrl(pngDataUrl)?.bytes ?? null;
  } catch {
    return null;
  }
}

async function rasterizeTextBoxToPngBytes(
  ann: PdfTextAnnotation,
  widthPt: number,
  heightPt: number
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;
  try {
    const scale = 3;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(widthPt * scale));
    canvas.height = Math.max(1, Math.ceil(heightPt * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(scale, scale);
    ctx.clearRect(0, 0, widthPt, heightPt);
    const fontOpt = resolvePdfFontOption(ann.fontFamily);
    const weight = ann.bold ? '700' : '400';
    const style = ann.italic ? 'italic' : 'normal';
    ctx.font = `${style} ${weight} ${ann.fontSize}px ${fontOpt.cssFamily}`;
    ctx.fillStyle = ann.color || '#111827';
    ctx.textBaseline = 'top';

    const padX = 4;
    const padY = 3;
    const maxW = Math.max(12, widthPt - padX * 2);
    const lineHeight = ann.fontSize * 1.28;
    const rawLines = ann.text.split(/\r?\n/);
    let cursorY = padY;

    for (const rawLine of rawLines) {
      if (!rawLine) {
        cursorY += lineHeight;
        continue;
      }
      const words = rawLine.split(' ');
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxW || !current) {
          current = candidate;
        } else {
          ctx.fillText(current, padX, cursorY);
          cursorY += lineHeight;
          current = word;
        }
      }
      if (current) {
        ctx.fillText(current, padX, cursorY);
        cursorY += lineHeight;
      }
    }

    const pngDataUrl = canvas.toDataURL('image/png');
    return decodeDataUrl(pngDataUrl)?.bytes ?? null;
  } catch {
    return null;
  }
}

function wrapTextForPdfFont(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safeMaxWidth = Math.max(12, maxWidth);
  const out: string[] = [];
  const paragraphs = text.split(/\r?\n/);

  for (const paragraph of paragraphs) {
    if (!paragraph) {
      out.push('');
      continue;
    }
    const words = paragraph.split(' ');
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= safeMaxWidth) {
        line = candidate;
      } else if (!line) {
        // Word itself is wider than box: split by character
        let chunk = '';
        for (const ch of word) {
          const nextChunk = chunk + ch;
          if (chunk && font.widthOfTextAtSize(nextChunk, fontSize) > safeMaxWidth) {
            out.push(chunk);
            chunk = ch;
          } else {
            chunk = nextChunk;
          }
        }
        line = chunk;
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

function pickStandardFontName(
  StandardFonts: typeof import('pdf-lib').StandardFonts,
  family: PdfFontFamilyKey,
  bold?: boolean,
  italic?: boolean
) {
  const base = resolvePdfFontOption(family).pdfStandardFamily;
  if (base === 'times') {
    if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
    if (bold) return StandardFonts.TimesRomanBold;
    if (italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (base === 'courier') {
    if (bold && italic) return StandardFonts.CourierBoldOblique;
    if (bold) return StandardFonts.CourierBold;
    if (italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (bold && italic) return StandardFonts.HelveticaBoldOblique;
  if (bold) return StandardFonts.HelveticaBold;
  if (italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

/**
 * Returns the visible page box (CropBox when present, otherwise MediaBox) and
 * maps normalized top-down visual coordinates (0..1, 0..1) into PDF user-space
 * coordinates accounting for page rotation (0, 90, 180, 270).
 */
function getPageVisualMapper(page: PDFPage) {
  const crop = page.getCropBox();
  const media = page.getMediaBox();
  const box = crop && crop.width > 0 && crop.height > 0 ? crop : media;
  const rawAngle = ((page.getRotation()?.angle ?? 0) % 360 + 360) % 360;
  const visualWidth = rawAngle === 90 || rawAngle === 270 ? box.height : box.width;
  const visualHeight = rawAngle === 90 || rawAngle === 270 ? box.width : box.height;

  const toPdfPoint = (nx: number, ny: number): { x: number; y: number } => {
    const vx = nx * visualWidth;
    const vy = ny * visualHeight; // top-down
    switch (rawAngle) {
      case 90:
        return { x: box.x + vy, y: box.y + vx };
      case 180:
        return { x: box.x + box.width - vx, y: box.y + vy };
      case 270:
        return { x: box.x + box.width - vy, y: box.y + box.height - vx };
      default:
        return { x: box.x + vx, y: box.y + box.height - vy };
    }
  };

  const toPdfRect = (nx: number, ny: number, nw: number, nh: number) => {
    // Visual top-left (nx, ny) and bottom-right (nx + nw, ny + nh)
    const p1 = toPdfPoint(nx, ny);
    const p2 = toPdfPoint(nx + nw, ny + nh);
    return {
      x: Math.min(p1.x, p2.x),
      y: Math.min(p1.y, p2.y),
      width: Math.abs(p2.x - p1.x),
      height: Math.abs(p2.y - p1.y),
    };
  };

  return {
    box,
    angle: rawAngle,
    visualWidth,
    visualHeight,
    toPdfPoint,
    toPdfRect,
  };
}

export async function exportAnnotatedPdf(
  sourceBytes: Uint8Array | ArrayBuffer,
  annotations: PdfAnnotation[],
  savedImages: DocumentiSavedImage[] = []
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, LineCapStyle, rgb, degrees } = await import('pdf-lib');

  const inputBytes =
    sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes);
  const pdfDoc = await PDFDocument.load(inputBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();

  if (annotations.length === 0) {
    return pdfDoc.save();
  }

  const fontCache = new Map<string, PDFFont>();
  const getFont = async (family: PdfFontFamilyKey, bold?: boolean, italic?: boolean) => {
    const stdFont = pickStandardFontName(StandardFonts, family, bold, italic);
    let cached = fontCache.get(stdFont);
    if (!cached) {
      cached = await pdfDoc.embedFont(stdFont);
      fontCache.set(stdFont, cached);
    }
    return cached;
  };

  const embeddedImageCache = new Map<
    string,
    Awaited<ReturnType<typeof pdfDoc.embedPng>> | null
  >();
  const embedDataUrl = async (dataUrl: string) => {
    if (embeddedImageCache.has(dataUrl)) {
      return embeddedImageCache.get(dataUrl) ?? null;
    }
    const decoded = decodeDataUrl(dataUrl);
    let embedded: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
    if (decoded) {
      try {
        if (decoded.mime === 'image/png') {
          embedded = await pdfDoc.embedPng(decoded.bytes);
        } else if (decoded.mime === 'image/jpeg' || decoded.mime === 'image/jpg') {
          embedded = await pdfDoc.embedJpg(decoded.bytes);
        } else {
          const pngBytes = await convertDataUrlToPngBytes(dataUrl);
          if (pngBytes) embedded = await pdfDoc.embedPng(pngBytes);
        }
      } catch {
        const pngBytes = await convertDataUrlToPngBytes(dataUrl);
        if (pngBytes) {
          try {
            embedded = await pdfDoc.embedPng(pngBytes);
          } catch {
            embedded = null;
          }
        }
      }
    }
    embeddedImageCache.set(dataUrl, embedded);
    return embedded;
  };

  // Draw order per page: highlights -> images -> text boxes
  const highlights = annotations.filter(
    (a): a is PdfHighlightAnnotation => a.type === 'highlight'
  );
  const images = annotations.filter(
    (a): a is PdfImageAnnotation => a.type === 'image'
  );
  const texts = annotations.filter(
    (a): a is PdfTextAnnotation => a.type === 'text'
  );

  // 1. Highlights
  for (const ann of highlights) {
    const page = pages[ann.pageIndex];
    if (!page) continue;
    const mapper = getPageVisualMapper(page);
    const [r, g, b] = hexToRgbTuple(ann.color);
    const fillColor: RGB = rgb(r, g, b);
    const opacity = Math.max(0.12, Math.min(0.85, ann.opacity ?? 0.42));

    if (ann.mode === 'freehand' && ann.points && ann.points.length >= 2) {
      const thickness = Math.max(
        4,
        (ann.strokeWidth ?? 0.022) * mapper.visualWidth
      );
      // Use a single SVG path stroke so opacity stays uniform without double-blending at vertices
      const mappedPts = ann.points.map((pt) => mapper.toPdfPoint(pt.x, pt.y));
      // drawSvgPath uses top-down coordinates relative to (x, y); using box top-left (0, box.height)
      // maps (px, py) -> svgX = px, svgY = box.height - (py - box.y)
      const svgCommands = mappedPts
        .map((pt, idx) => {
          const sx = +(pt.x - mapper.box.x).toFixed(2);
          const sy = +(mapper.box.y + mapper.box.height - pt.y).toFixed(2);
          return `${idx === 0 ? 'M' : 'L'} ${sx} ${sy}`;
        })
        .join(' ');
      try {
        page.drawSvgPath(svgCommands, {
          x: mapper.box.x,
          y: mapper.box.y + mapper.box.height,
          borderColor: fillColor,
          borderWidth: thickness,
          borderOpacity: opacity,
          borderLineCap: LineCapStyle.Round,
        });
      } catch {
        // Fallback to line segments if SVG path fails
        for (let i = 1; i < mappedPts.length; i++) {
          page.drawLine({
            start: mappedPts[i - 1],
            end: mappedPts[i],
            thickness,
            color: fillColor,
            opacity,
            lineCap: LineCapStyle.Round,
          });
        }
      }
    } else {
      const rect = mapper.toPdfRect(ann.x, ann.y, ann.width, ann.height);
      page.drawRectangle({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        color: fillColor,
        opacity,
      });
    }
  }

  // 2. Images
  for (const ann of images) {
    const page = pages[ann.pageIndex];
    if (!page) continue;
    const dataUrl = resolveAnnotationImageDataUrl(ann, savedImages);
    if (!dataUrl) continue;
    const embedded = await embedDataUrl(dataUrl);
    if (!embedded) continue;

    const mapper = getPageVisualMapper(page);
    const widthPt = ann.width * mapper.visualWidth;
    const heightPt = ann.height * mapper.visualHeight;

    if (mapper.angle === 0) {
      const rect = mapper.toPdfRect(ann.x, ann.y, ann.width, ann.height);
      page.drawImage(embedded, {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
    } else {
      // Bottom-left visual corner in PDF user space, rotated to match page orientation
      const bl = mapper.toPdfPoint(ann.x, ann.y + ann.height);
      page.drawImage(embedded, {
        x: bl.x,
        y: bl.y,
        width: widthPt,
        height: heightPt,
        rotate: degrees(mapper.angle),
      });
    }
  }

  // 3. Text boxes
  for (const ann of texts) {
    const page = pages[ann.pageIndex];
    if (!page) continue;
    const content = ann.text ?? '';
    if (!content.trim()) continue;

    const mapper = getPageVisualMapper(page);
    const widthPt = ann.width * mapper.visualWidth;
    const heightPt = ann.height * mapper.visualHeight;
    const [r, g, b] = hexToRgbTuple(ann.color || '#111827');
    const textColor: RGB = rgb(r, g, b);
    const font = await getFont(ann.fontFamily, ann.bold, ann.italic);

    // Test if WinAnsi can encode the full text
    let canUseVectorFont = true;
    try {
      font.encodeText(content.replace(/\r?\n/g, ' '));
    } catch {
      canUseVectorFont = false;
    }

    if (!canUseVectorFont) {
      const pngBytes = await rasterizeTextBoxToPngBytes(ann, widthPt, heightPt);
      if (pngBytes) {
        const embedded = await pdfDoc.embedPng(pngBytes);
        if (mapper.angle === 0) {
          const rect = mapper.toPdfRect(ann.x, ann.y, ann.width, ann.height);
          page.drawImage(embedded, {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
          });
        } else {
          const bl = mapper.toPdfPoint(ann.x, ann.y + ann.height);
          page.drawImage(embedded, {
            x: bl.x,
            y: bl.y,
            width: widthPt,
            height: heightPt,
            rotate: degrees(mapper.angle),
          });
        }
        continue;
      }
    }

    // Sanitize any unencodable chars only if raster fallback was unavailable (e.g. headless test)
    const safeContent = canUseVectorFont
      ? content
      : Array.from(content)
          .map((ch) => {
            if (ch === '\n' || ch === '\r') return ch;
            try {
              font.encodeText(ch);
              return ch;
            } catch {
              return '?';
            }
          })
          .join('');

    const padX = 4;
    const padY = 3;
    const fontSize = Math.max(8, Math.min(72, ann.fontSize || 14));
    const lineHeight = fontSize * 1.28;
    const lines = wrapTextForPdfFont(safeContent, font, fontSize, widthPt - padX * 2);

    lines.forEach((line, idx) => {
      if (!line) return;
      // Visual top-down offset of baseline for this line
      const visualX = ann.x * mapper.visualWidth + padX;
      const visualBaselineY =
        ann.y * mapper.visualHeight + padY + fontSize * 0.88 + idx * lineHeight;
      const pt = mapper.toPdfPoint(
        visualX / mapper.visualWidth,
        visualBaselineY / mapper.visualHeight
      );
      page.drawText(line, {
        x: pt.x,
        y: pt.y,
        size: fontSize,
        font,
        color: textColor,
        ...(mapper.angle !== 0 ? { rotate: degrees(mapper.angle) } : {}),
      });
    });
  }

  return pdfDoc.save();
}

export function downloadPdfBytes(bytes: Uint8Array, filename: string): void {
  const safeBytes = new Uint8Array(bytes.byteLength);
  safeBytes.set(bytes);
  const blob = new Blob([safeBytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
