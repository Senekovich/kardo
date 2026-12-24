const DB_NAME = 'kardo_pwa_store';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_MEDIA = 'media';
const STORE_BACKUPS = 'backups';

export interface StoredBackup {
  name: string;
  createdAt: number;
  bytes: Uint8Array;
}

const mediaBlobUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

export function guessMimeType(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
      return 'audio/ogg';
    case 'm4a':
    case 'aac':
      return 'audio/mp4';
    case 'mp4':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    default:
      return 'application/octet-stream';
  }
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV);
          if (!db.objectStoreNames.contains(STORE_MEDIA)) db.createObjectStore(STORE_MEDIA);
          if (!db.objectStoreNames.contains(STORE_BACKUPS)) db.createObjectStore(STORE_BACKUPS);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function registerBlobUrl(filename: string, bytes: Uint8Array): string {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return filename;
  }
  const existing = mediaBlobUrlCache.get(filename);
  if (existing) {
    try {
      URL.revokeObjectURL(existing);
    } catch {
      // ignore
    }
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: guessMimeType(filename) });
  const url = URL.createObjectURL(blob);
  mediaBlobUrlCache.set(filename, url);
  return url;
}

export function getCachedWebMediaUrl(filename: string): string | null {
  return mediaBlobUrlCache.get(filename) ?? null;
}

export async function idbLoadCollectionBytes(): Promise<Uint8Array | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get('sqlite_collection');
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof Uint8Array) resolve(val);
        else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
        else resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbSaveCollectionBytes(bytes: Uint8Array): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(bytes, 'sqlite_collection');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Returns false when the browser could not store the file. */
export async function idbSaveMediaFile(filename: string, bytes: Uint8Array): Promise<boolean> {
  registerBlobUrl(filename, bytes);
  const db = await openIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      tx.objectStore(STORE_MEDIA).put(bytes, filename);
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDeleteMediaFiles(filenames: string[]): Promise<void> {
  for (const filename of filenames) {
    const url = mediaBlobUrlCache.get(filename);
    if (url) URL.revokeObjectURL(url);
    mediaBlobUrlCache.delete(filename);
  }
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    for (const filename of filenames) tx.objectStore(STORE_MEDIA).delete(filename);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export async function idbReadMediaFile(filename: string): Promise<Uint8Array | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const req = tx.objectStore(STORE_MEDIA).get(filename);
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof Uint8Array) resolve(val);
        else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
        else resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbListMediaFiles(): Promise<string[]> {
  const db = await openIdb();
  if (!db) return Array.from(mediaBlobUrlCache.keys());
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const req = tx.objectStore(STORE_MEDIA).getAllKeys();
      req.onsuccess = () => resolve((req.result as string[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/**
 * Hydrates blob URLs for all stored media files on web PWA boot so card
 * <img> and [sound:...] playback resolve synchronously offline.
 */
export async function idbHydrateMediaCache(): Promise<number> {
  const db = await openIdb();
  if (!db) return 0;
  return new Promise((resolve) => {
    let count = 0;
    try {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const req = tx.objectStore(STORE_MEDIA).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const filename = String(cursor.key);
          const val = cursor.value;
          const bytes =
            val instanceof Uint8Array
              ? val
              : val instanceof ArrayBuffer
                ? new Uint8Array(val)
                : null;
          if (bytes) {
            registerBlobUrl(filename, bytes);
            count++;
          }
          cursor.continue();
        } else {
          resolve(count);
        }
      };
      req.onerror = () => resolve(count);
    } catch {
      resolve(count);
    }
  });
}

export async function idbSaveBackup(backup: StoredBackup): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_BACKUPS, 'readwrite');
      tx.objectStore(STORE_BACKUPS).put(backup, backup.name);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  // Rolling retention: keep newest 10 backups
  const all = await idbListBackups();
  if (all.length > 10) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_BACKUPS, 'readwrite');
        const store = tx.objectStore(STORE_BACKUPS);
        for (const old of all.slice(10)) {
          store.delete(old.name);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

export async function idbReadBackup(name: string): Promise<Uint8Array | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    const req = db.transaction(STORE_BACKUPS, 'readonly').objectStore(STORE_BACKUPS).get(name);
    req.onsuccess = () => resolve((req.result as StoredBackup | undefined)?.bytes ?? null);
    req.onerror = () => resolve(null);
  });
}

export async function idbListBackups(): Promise<{ name: string; createdAt: number }[]> {
  const db = await openIdb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_BACKUPS, 'readonly');
      const req = tx.objectStore(STORE_BACKUPS).getAll();
      req.onsuccess = () => {
        const rows = ((req.result as StoredBackup[]) ?? [])
          .map((r) => ({ name: r.name, createdAt: r.createdAt }))
          .sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}
