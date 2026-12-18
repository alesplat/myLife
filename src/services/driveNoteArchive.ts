import type { Note } from '../types';
import { createId } from '../utils/createId';
import { restoreNoteImages, separateNoteImages } from './noteAttachments';

type DriveRequest = (url: string, operation: string, init?: RequestInit) => Promise<Response>;
const DRIVE_FILES = 'https://www.googleapis.com/drive/v3/files';
export function archivePrefix(preview: boolean): string {
  return preview ? 'mylife-dev-' : 'mylife-web-';
}

export interface DriveArchiveFile {
  id: string;
  name: string;
  modifiedTime?: string;
}

export async function listArchiveFiles(request: DriveRequest, filter: string): Promise<DriveArchiveFile[]> {
  const files: DriveArchiveFile[] = [];
  let pageToken = '';
  do {
    const query = new URLSearchParams({
      q: `trashed = false and (${filter})`,
      spaces: 'appDataFolder',
      orderBy: 'modifiedTime desc',
      pageSize: '100',
      fields: 'nextPageToken,files(id,name,modifiedTime)',
    });
    if (pageToken) query.set('pageToken', pageToken);
    const response = await request(`${DRIVE_FILES}?${query}`, 'Ricerca archivio myLife');
    const page = await response.json() as { files?: DriveArchiveFile[]; nextPageToken?: string };
    files.push(...(page.files ?? []));
    pageToken = page.nextPageToken ?? '';
  } while (pageToken);
  return files;
}

let fallbackDeviceId: string | null = null;

export function getArchiveDeviceId(): string {
  const key = 'giorno_dev_archive_device';
  try {
    let id = localStorage.getItem(key);
    if (!id) {
      id = createId('dev');
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    if (!fallbackDeviceId) fallbackDeviceId = createId('dev');
    return fallbackDeviceId;
  }
}

export async function createArchiveFile(request: DriveRequest, name: string, media: Blob, operation: string) {
  const boundary = `mylife-${createId('part')}`;
  const mimeType = media.type || 'application/octet-stream';
  const metadata = JSON.stringify({ name, parents: ['appDataFolder'], mimeType });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    media,
    `\r\n--${boundary}--\r\n`,
  ]);
  const response = await request(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime',
    operation,
    { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body }
  );
  return response.json() as Promise<{ id: string; modifiedTime?: string }>;
}

export function createDriveAttachmentStore(request: DriveRequest, prefix: string) {
  const attachmentPrefix = `${prefix}image-`;
  let indexPromise: Promise<Map<string, DriveArchiveFile>> | null = null;
  const media = new Map<string, Promise<Blob | undefined>>();

  const loadIndex = (): Promise<Map<string, DriveArchiveFile>> => {
    if (!indexPromise) {
      indexPromise = listArchiveFiles(request, `name contains '${attachmentPrefix}'`)
        .then((entries) => {
          const map = new Map<string, DriveArchiveFile>();
          for (const entry of entries) {
            if (entry.name.startsWith(attachmentPrefix)) {
              const id = entry.name.slice(attachmentPrefix.length);
              if (id && !map.has(id)) map.set(id, entry);
            }
          }
          return map;
        })
        .catch((err) => {
          indexPromise = null;
          throw err;
        });
    }
    return indexPromise;
  };

  return {
    async encode(notes: Note[]): Promise<Note[]> {
      const images = new Map<string, Blob>();
      const entries = await Promise.all(notes.map(async (note) => ({
        ...note, contentHtml: await separateNoteImages(note.contentHtml, images),
      })));
      if (images.size === 0) return entries;

      const index = await loadIndex();
      const missing = Array.from(images.entries()).filter(([id]) => !index.has(id));
      if (missing.length === 0) return entries;

      const CONCURRENCY = 4;
      let cursor = 0;
      const worker = async () => {
        while (cursor < missing.length) {
          const [id, blob] = missing[cursor++];
          const name = `${attachmentPrefix}${id}`;
          const result = await createArchiveFile(request, name, blob, 'Caricamento immagine myLife');
          index.set(id, { ...result, name });
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, missing.length) }, worker));
      return entries;
    },

    async decode(notes: Note[]): Promise<Note[]> {
      const hasAttachmentRef = notes.some((n) => n.contentHtml.includes('mylife-attachment:'));
      if (!hasAttachmentRef) return notes;

      const index = await loadIndex();
      const dataUrlCache = new Map<string, Promise<string>>();
      return Promise.all(notes.map(async (note) => ({
        ...note,
        contentHtml: await restoreNoteImages(note.contentHtml, (id) => {
          let pending = media.get(id);
          if (!pending) {
            pending = (async () => {
              const entry = index.get(id);
              if (!entry) {
                console.warn('[myLife] Allegato mancante su Google Drive:', id);
                return undefined;
              }
              const response = await request(`${DRIVE_FILES}/${entry.id}?alt=media`, 'Download immagine myLife');
              return response.blob();
            })();
            media.set(id, pending);
          }
          return pending;
        }, dataUrlCache),
      })));
    },
  };
}
