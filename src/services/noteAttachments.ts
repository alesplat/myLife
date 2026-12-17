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

const attachmentCache = new Map<string, Promise<NoteAttachment>>();

export function clearAttachmentCache(): void {
  attachmentCache.clear();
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
  let pending = attachmentCache.get(dataUrl);
  if (!pending) {
    pending = (async () => {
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
    attachmentCache.set(dataUrl, pending);
    if (attachmentCache.size > 32) attachmentCache.delete(attachmentCache.keys().next().value!);
    void pending.catch(() => attachmentCache.delete(dataUrl));
  }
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
