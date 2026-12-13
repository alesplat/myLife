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

async function encodeAttachment(dataUrl: string): Promise<NoteAttachment> {
  let pending = attachmentCache.get(dataUrl);
  if (!pending) {
    pending = (async () => {
      const comma = dataUrl.indexOf(',');
      const type = dataUrl.slice(5, comma - 7);
      const bytes = Uint8Array.from(atob(dataUrl.slice(comma + 1)), (character) => character.charCodeAt(0));
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dataUrl));
      const id = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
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

export async function restoreNoteImages(html: string, getBlob: (id: string) => Promise<Blob>): Promise<string> {
  return replaceImages(html, ATTACHMENT, async (id) => {
    const blob = await getBlob(id);
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  });
}
