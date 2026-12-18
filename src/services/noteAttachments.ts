const DATA_IMAGE = /(<img\b[^>]*?\s+src\s*=\s*)(["'])(data:image\/[a-z\d.+-]+;base64,[a-z\d+/=]+)\2/gi;
const ATTACHMENT = /(<img\b[^>]*?\s+src\s*=\s*)(["'])mylife-attachment:([a-f\d]{64})\2/gi;

export interface NoteAttachment {
  id: string;
  blob: Blob;
}

async function replaceImages(
  html: string,
  pattern: RegExp,
  replacement: (value: string) => Promise<string>
): Promise<string> {
  const matches = Array.from(html.matchAll(pattern));
  if (!matches.length) return html;
  const values = await Promise.all(matches.map((match) => replacement(match[3])));
  let offset = 0;
  let output = '';
  for (const [index, match] of matches.entries()) {
    output += html.slice(offset, match.index) + match[1] + match[2] + values[index] + match[2];
    offset = match.index! + match[0].length;
  }
  return output + html.slice(offset);
}

interface CachedAttachmentEntry {
  promise: Promise<NoteAttachment>;
  approxBytes: number;
}

const MAX_ATTACHMENT_CACHE_ENTRIES = 32;
const MAX_ATTACHMENT_CACHE_BYTES = 16 * 1024 * 1024;
const attachmentCache = new Map<string, CachedAttachmentEntry>();
let attachmentCacheBytes = 0;

export function clearAttachmentCache(): void {
  attachmentCache.clear();
  attachmentCacheBytes = 0;
}

function evictAttachmentCacheIfNeeded(): void {
  while (
    attachmentCache.size > MAX_ATTACHMENT_CACHE_ENTRIES ||
    (attachmentCacheBytes > MAX_ATTACHMENT_CACHE_BYTES && attachmentCache.size > 1)
  ) {
    const oldestKey = attachmentCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = attachmentCache.get(oldestKey);
    attachmentCache.delete(oldestKey);
    if (oldest) attachmentCacheBytes = Math.max(0, attachmentCacheBytes - oldest.approxBytes);
  }
}

function fastStringFingerprint(input: string): string {
  // 128-bit FNV-style 4-lane digest over full string (~0.2ms/MB) so Map keys never retain multi-MB dataUrls
  let h0 = 0x811c9dc5;
  let h1 = 0x9e3779b9;
  let h2 = 0x85ebca6b;
  let h3 = 0xc2b2ae35;
  const len = input.length;
  for (let i = 0; i < len; i++) {
    const c = input.charCodeAt(i);
    h0 = Math.imul(h0 ^ c, 0x01000193) >>> 0;
    h1 = Math.imul(h1 ^ (c + i), 0x01000193) >>> 0;
    if ((i & 1) === 0) h2 = Math.imul(h2 ^ c, 0x01000193) >>> 0;
    else h3 = Math.imul(h3 ^ c, 0x01000193) >>> 0;
  }
  return `${len}:${h0.toString(16)}:${h1.toString(16)}:${h2.toString(16)}:${h3.toString(16)}`;
}

function fallbackHexDigest(data: Uint8Array): string {
  // Deterministic 64-hex-char fallback when SubtleCrypto is unavailable (e.g. non-HTTPS dev host)
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  for (let i = 0; i < data.length; i++) {
    const lane = i & 7;
    h[lane] = Math.imul(h[lane] ^ data[i], 0x01000193) >>> 0;
    h[(lane + 1) & 7] = ((h[(lane + 1) & 7] << 5) | (h[(lane + 1) & 7] >>> 27)) ^ h[lane];
  }
  return h.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

async function encodeAttachment(dataUrl: string): Promise<NoteAttachment> {
  const cacheKey = fastStringFingerprint(dataUrl);
  const existing = attachmentCache.get(cacheKey);
  if (existing) {
    // Refresh LRU order
    attachmentCache.delete(cacheKey);
    attachmentCache.set(cacheKey, existing);
    return existing.promise;
  }

  const approxBytes = Math.ceil((dataUrl.length * 3) / 4);
  const pending = (async () => {
    const comma = dataUrl.indexOf(',');
    const type = dataUrl.slice(5, comma - 7);
    const raw = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const encoded = new TextEncoder().encode(dataUrl);
    const id = typeof crypto !== 'undefined' && crypto.subtle
      ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoded)), (byte) =>
          byte.toString(16).padStart(2, '0')
        ).join('')
      : fallbackHexDigest(encoded);
    return { id, blob: new Blob([bytes], { type }) };
  })();

  const entry: CachedAttachmentEntry = { promise: pending, approxBytes };
  attachmentCache.set(cacheKey, entry);
  attachmentCacheBytes += approxBytes;
  evictAttachmentCacheIfNeeded();
  void pending.catch(() => {
    if (attachmentCache.get(cacheKey) === entry) {
      attachmentCache.delete(cacheKey);
      attachmentCacheBytes = Math.max(0, attachmentCacheBytes - approxBytes);
    }
  });
  return pending;
}

export async function separateNoteImages(html: string, attachments: Map<string, Blob>): Promise<string> {
  return replaceImages(html, DATA_IMAGE, async (dataUrl) => {
    const { id, blob } = await encodeAttachment(dataUrl);
    attachments.set(id, blob);
    return `mylife-attachment:${id}`;
  });
}

export function noteImageIds(html: string): string[] {
  return Array.from(html.matchAll(ATTACHMENT), (match) => match[3]);
}

export async function restoreNoteImages(
  html: string,
  getBlob: (id: string) => Promise<Blob | undefined>,
  dataUrlCache?: Map<string, Promise<string>>
): Promise<string> {
  const cache = dataUrlCache ?? new Map<string, Promise<string>>();
  return replaceImages(html, ATTACHMENT, (id) => {
    let pending = cache.get(id);
    if (!pending) {
      pending = (async () => {
        const blob = await getBlob(id);
        if (!blob) return `mylife-attachment:${id}`;
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
      })();
      cache.set(id, pending);
    }
    return pending;
  });
}
