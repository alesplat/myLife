/**
 * Estrazione testo lato client da uno o più file PDF (cedolini / CU) preservando righe e colonne.
 * Usa pdfjs-dist (legacy build, compatibile anche con iOS Safari) caricato in lazy-import
 * per non appesantire il bundle iniziale dell'app.
 */

export interface ExtractedPdfFileSummary {
  name: string;
  sizeBytes: number;
  pages: number;
  charCount: number;
  appearsScanned: boolean;
}

export interface PdfExtractionBundle {
  combinedText: string;
  totalPages: number;
  fileSummaries: ExtractedPdfFileSummary[];
  /** True se la maggior parte delle pagine ha pochissimo testo selezionabile (probabile scansione immagine). */
  appearsScanned: boolean;
  truncated: boolean;
}

const MAX_COMBINED_TEXT_CHARS = 150_000;

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

/** Ricostruisce le righe visuali di una pagina PDF preservando l'allineamento delle tabelle dei cedolini. */
function reconstructPageLines(items: unknown[]): string {
  const positioned: PositionedTextItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as { str?: unknown; transform?: unknown; width?: unknown };
    if (typeof item.str !== 'string') continue;
    const text = item.str.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const tr = Array.isArray(item.transform) ? item.transform : [];
    const x = typeof tr[4] === 'number' ? tr[4] : 0;
    const y = typeof tr[5] === 'number' ? tr[5] : 0;
    const width = typeof item.width === 'number' ? item.width : 0;
    positioned.push({ str: text, x, y, width });
  }

  if (positioned.length === 0) return '';

  // Ordina dall'alto verso il basso (y decrescente), poi da sinistra a destra (x crescente)
  positioned.sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: PositionedTextItem[][] = [];
  const Y_TOLERANCE = 3.5;

  for (const item of positioned) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - item.y) <= Y_TOLERANCE) {
      lastRow.push(item);
    } else {
      rows.push([item]);
    }
  }

  const lines: string[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEndX: number | null = null;
    for (const item of row) {
      if (prevEndX !== null) {
        const gap = item.x - prevEndX;
        if (gap > 14) {
          line += ' | ';
        } else if (gap > 1.5) {
          line += ' ';
        }
      }
      line += item.str;
      prevEndX = item.x + Math.max(item.width, item.str.length * 4);
    }
    const trimmed = line.trim();
    if (trimmed) lines.push(trimmed);
  }

  return lines.join('\n');
}

async function loadPdfJs() {
  const [pdfjs, workerUrlMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  if (pdfjs.GlobalWorkerOptions && workerUrlMod?.default) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
  }
  return pdfjs;
}

export async function extractTextFromPdfFiles(
  files: File[],
  onProgress?: (info: { fileIndex: number; totalFiles: number; fileName: string; page: number; pages: number }) => void
): Promise<PdfExtractionBundle> {
  if (files.length === 0) {
    return {
      combinedText: '',
      totalPages: 0,
      fileSummaries: [],
      appearsScanned: false,
      truncated: false,
    };
  }

  const pdfjs = await loadPdfJs();
  const chunks: string[] = [];
  const fileSummaries: ExtractedPdfFileSummary[] = [];
  let totalPages = 0;
  let scannedPages = 0;

  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi];
    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useWorkerFetch: false,
      isEvalSupported: false,
    });
    const doc = await loadingTask.promise;
    const numPages = doc.numPages;
    totalPages += numPages;

    const fileLines: string[] = [];
    let fileChars = 0;

    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      onProgress?.({
        fileIndex: fi,
        totalFiles: files.length,
        fileName: file.name,
        page: pageNum,
        pages: numPages,
      });
      const page = await doc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const pageText = reconstructPageLines(textContent.items as unknown[]);
      const nonWsLen = pageText.replace(/\s+/g, '').length;
      if (nonWsLen < 35) scannedPages += 1;
      fileChars += nonWsLen;
      fileLines.push(`--- Pagina ${pageNum}/${numPages} ---\n${pageText || '(nessun testo selezionabile)'}`);
    }

    await doc.destroy();

    fileSummaries.push({
      name: file.name,
      sizeBytes: file.size,
      pages: numPages,
      charCount: fileChars,
      appearsScanned: numPages > 0 && fileChars / numPages < 35,
    });

    chunks.push(`=== FILE ${fi + 1}/${files.length}: ${file.name} (${numPages} pag.) ===\n${fileLines.join('\n')}`);
  }

  const fullText = chunks.join('\n\n');
  const truncated = fullText.length > MAX_COMBINED_TEXT_CHARS;
  const combinedText = truncated
    ? `${fullText.slice(0, MAX_COMBINED_TEXT_CHARS)}\n\n[... testo troncato per limite lunghezza richiesta AI ...]`
    : fullText;

  return {
    combinedText,
    totalPages,
    fileSummaries,
    appearsScanned: totalPages > 0 && scannedPages / totalPages >= 0.6,
    truncated,
  };
}

export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
