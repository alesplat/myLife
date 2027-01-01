/**
 * Persistenza locale permanente (IndexedDB) dei file PDF mantenuti in memoria
 * nella sezione "Documenti".
 *
 * I metadati e le annotazioni sono sincronizzati in UiSettings.documentiData,
 * mentre i byte binari dei PDF salvati vengono memorizzati qui (per accesso
 * immediato offline) e sincronizzati anche su Google Drive appDataFolder.
 */

const DB_NAME = 'mylife-documenti-pdfs-v1';
const DB_VERSION = 1;
const STORE_NAME = 'pdfs';

export interface StoredDocumentPdf {
  id: string;
  name: string;
  sizeBytes: number;
  updatedAt: number;
  data: ArrayBuffer;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveDocumentPdfBytes(
  id: string,
  name: string,
  bytes: Uint8Array | ArrayBuffer
): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  try {
    const buffer =
      bytes instanceof Uint8Array
        ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        : bytes.slice(0);
    const record: StoredDocumentPdf = {
      id,
      name,
      sizeBytes: buffer.byteLength,
      updatedAt: Date.now(),
      data: buffer as ArrayBuffer,
    };
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } catch {
    return false;
  } finally {
    db.close();
  }
}

export async function loadDocumentPdfBytes(id: string): Promise<Uint8Array | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const record = await new Promise<StoredDocumentPdf | undefined>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => resolve(req.result as StoredDocumentPdf | undefined);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
    if (!record || !(record.data instanceof ArrayBuffer) || record.data.byteLength === 0) {
      return null;
    }
    return new Uint8Array(record.data.slice(0));
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function deleteDocumentPdfBytes(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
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

export async function clearAllDocumentPdfBytes(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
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
