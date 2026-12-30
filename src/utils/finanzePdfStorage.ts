/**
 * Persistenza locale (IndexedDB) dei file PDF dei cedolini caricati nella sezione Finanze,
 * indicizzati per (anno, simulationId).
 *
 * Consente al Passaggio 2 («Genera calcolo») di rileggere sempre i dati direttamente dai PDF
 * originali anche dopo un ricaricamento pagina o uno switch tra simulazioni, senza appesantire
 * localStorage o il JSON sincronizzato su Google Drive.
 */

const DB_NAME = 'mylife-finanze-pdfs-v1';
const DB_VERSION = 1;
const STORE_NAME = 'payslips';

interface StoredPdfEntry {
  name: string;
  type: string;
  lastModified: number;
  data: ArrayBuffer;
}

interface StoredPdfRecord {
  key: string;
  anno: number;
  simId: string;
  updatedAt: number;
  files: StoredPdfEntry[];
}

function makeKey(anno: number, simId: string): string {
  return `${anno}:${simId || 'sim_default'}`;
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
  files: File[]
): Promise<void> {
  if (files.length === 0) {
    await deleteFinanzePayslipPdfs(anno, simId);
    return;
  }
  const db = await openDb();
  if (!db) return;

  try {
    const serialized: StoredPdfEntry[] = await Promise.all(
      files.map(async (file) => ({
        name: file.name,
        type: file.type || 'application/pdf',
        lastModified: file.lastModified || Date.now(),
        data: await file.arrayBuffer(),
      }))
    );
    const record: StoredPdfRecord = {
      key: makeKey(anno, simId),
      anno,
      simId: simId || 'sim_default',
      updatedAt: Date.now(),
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
  } catch {
    // ignore IndexedDB quota/privacy errors gracefully
  } finally {
    db.close();
  }
}

export async function loadFinanzePayslipPdfs(anno: number, simId: string): Promise<File[]> {
  const db = await openDb();
  if (!db) return [];

  try {
    const record = await new Promise<StoredPdfRecord | undefined>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(makeKey(anno, simId));
        req.onsuccess = () => resolve(req.result as StoredPdfRecord | undefined);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
    if (!record || !Array.isArray(record.files)) return [];
    return record.files.map(
      (entry) =>
        new File([entry.data], entry.name, {
          type: entry.type || 'application/pdf',
          lastModified: entry.lastModified || Date.now(),
        })
    );
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export async function cloneFinanzePayslipPdfs(
  fromAnno: number,
  fromSimId: string,
  toAnno: number,
  toSimId: string
): Promise<void> {
  const existing = await loadFinanzePayslipPdfs(fromAnno, fromSimId);
  if (existing.length > 0) {
    await saveFinanzePayslipPdfs(toAnno, toSimId, existing);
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
