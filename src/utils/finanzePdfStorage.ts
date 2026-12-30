/**
 * Persistenza locale temporanea (IndexedDB) dei file PDF dei cedolini caricati nella sezione Finanze,
 * indicizzati per (anno, simulationId), con cancellazione automatica dopo 1 ora (TTL privacy).
 *
 * Consente al Passaggio 2 («Genera calcolo») di rileggere sempre i dati direttamente dai PDF
 * originali durante la sessione di lavoro (anche ricaricando la pagina o cambiando simulazione),
 * garantendo al contempo la rimozione automatica dei PDF sensibili dal browser dopo 1 ora.
 */

const DB_NAME = 'mylife-finanze-pdfs-v1';
const DB_VERSION = 1;
const STORE_NAME = 'payslips';

/** Durata massima di conservazione locale dei PDF nel browser: 1 ora. */
export const FINANZE_PDF_TTL_MS = 60 * 60 * 1000;

interface StoredPdfEntry {
  name: string;
  type: string;
  lastModified: number;
  data: ArrayBuffer;
}

export interface StoredPdfRecord {
  key: string;
  anno: number;
  simId: string;
  updatedAt: number;
  expiresAt?: number;
  files: StoredPdfEntry[];
}

export interface LoadedPayslipPdfs {
  files: File[];
  expiresAt: number | null;
  expired: boolean;
}

function makeKey(anno: number, simId: string): string {
  return `${anno}:${simId || 'sim_default'}`;
}

export function resolveRecordExpiresAt(record: Pick<StoredPdfRecord, 'updatedAt' | 'expiresAt'>): number {
  if (typeof record.expiresAt === 'number' && Number.isFinite(record.expiresAt)) {
    return record.expiresAt;
  }
  return (record.updatedAt || 0) + FINANZE_PDF_TTL_MS;
}

export function isPdfRecordExpired(
  record: Pick<StoredPdfRecord, 'updatedAt' | 'expiresAt'>,
  now = Date.now()
): boolean {
  return now >= resolveRecordExpiresAt(record);
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('by_anno', 'anno', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveFinanzePayslipPdfs(
  anno: number,
  simId: string,
  files: File[],
  customExpiresAt?: number
): Promise<number | null> {
  if (files.length === 0) {
    await deleteFinanzePayslipPdfs(anno, simId);
    return null;
  }
  const now = Date.now();
  const expiresAt =
    typeof customExpiresAt === 'number' && Number.isFinite(customExpiresAt)
      ? customExpiresAt
      : now + FINANZE_PDF_TTL_MS;
  if (now >= expiresAt) {
    await deleteFinanzePayslipPdfs(anno, simId);
    return null;
  }

  const db = await openDb();
  if (!db) return expiresAt;

  try {
    const serialized: StoredPdfEntry[] = await Promise.all(
      files.map(async (file) => ({
        name: file.name,
        type: file.type || 'application/pdf',
        lastModified: file.lastModified || now,
        data: await file.arrayBuffer(),
      }))
    );
    const record: StoredPdfRecord = {
      key: makeKey(anno, simId),
      anno,
      simId: simId || 'sim_default',
      updatedAt: now,
      expiresAt,
      files: serialized,
    };
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    return expiresAt;
  } catch {
    return expiresAt;
  } finally {
    db.close();
  }
}

export async function loadFinanzePayslipPdfs(
  anno: number,
  simId: string
): Promise<LoadedPayslipPdfs> {
  const db = await openDb();
  if (!db) return { files: [], expiresAt: null, expired: false };

  try {
    const key = makeKey(anno, simId);
    const record = await new Promise<StoredPdfRecord | undefined>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result as StoredPdfRecord | undefined);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
    if (!record || !Array.isArray(record.files) || record.files.length === 0) {
      return { files: [], expiresAt: null, expired: false };
    }
    const now = Date.now();
    const expiresAt = resolveRecordExpiresAt(record);
    if (now >= expiresAt) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
      return { files: [], expiresAt: null, expired: true };
    }
    const files = record.files.map(
      (entry) =>
        new File([entry.data], entry.name, {
          type: entry.type || 'application/pdf',
          lastModified: entry.lastModified || now,
        })
    );
    return { files, expiresAt, expired: false };
  } catch {
    return { files: [], expiresAt: null, expired: false };
  } finally {
    db.close();
  }
}

/** Elimina da IndexedDB tutti i record PDF scaduti (oltre 1 ora) di qualsiasi anno/simulazione. */
export async function purgeExpiredFinanzePayslipPdfs(now = Date.now()): Promise<number> {
  const db = await openDb();
  if (!db) return 0;

  let deletedCount = 0;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            const rec = cursor.value as StoredPdfRecord | undefined;
            if (rec && isPdfRecordExpired(rec, now)) {
              cursor.delete();
              deletedCount += 1;
            }
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
  return deletedCount;
}

export async function cloneFinanzePayslipPdfs(
  fromAnno: number,
  fromSimId: string,
  toAnno: number,
  toSimId: string
): Promise<void> {
  const loaded = await loadFinanzePayslipPdfs(fromAnno, fromSimId);
  if (loaded.files.length > 0 && loaded.expiresAt !== null) {
    await saveFinanzePayslipPdfs(toAnno, toSimId, loaded.files, loaded.expiresAt);
  }
}

export async function deleteFinanzePayslipPdfs(anno: number, simId: string): Promise<void> {
  const db = await openDb();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(makeKey(anno, simId));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}

export async function deleteFinanzeYearPayslipPdfs(anno: number): Promise<void> {
  const db = await openDb();
  if (!db) return;

  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const index = store.index('by_anno');
        const req = index.openCursor(IDBKeyRange.only(anno));
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            cursor.delete();
            cursor.continue();
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}
