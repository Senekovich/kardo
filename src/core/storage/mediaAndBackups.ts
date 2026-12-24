import { Platform } from 'react-native';
import type { MediaStoreCallbacks } from '../apkg/codec';
import {
  getCachedWebMediaUrl,
  idbDeleteMediaFiles,
  idbHydrateMediaCache,
  idbListBackups,
  idbListMediaFiles,
  idbReadBackup,
  idbReadMediaFile,
  idbSaveBackup,
  idbSaveMediaFile,
} from './webIndexedDb';

const memoryMedia = new Map<string, Uint8Array>();
const memoryBackups = new Map<string, { name: string; createdAt: number; bytes: Uint8Array }>();

function sanitizeFilename(name: string): string {
  return name.replace(/[\\/]/g, '_').trim();
}

export async function getMediaDirectoryUri(): Promise<string> {
  if (Platform.OS === 'web') {
    await idbHydrateMediaCache();
    return 'indexeddb://media/';
  }
  const { Directory, Paths } = await import('expo-file-system');
  const dir = new Directory(Paths.document, 'collection.media');
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir.uri.endsWith('/') ? dir.uri : `${dir.uri}/`;
}

export function resolvePlatformMediaUri(filename: string, mediaDirUri: string): string {
  const safe = sanitizeFilename(filename);
  if (Platform.OS === 'web') {
    return getCachedWebMediaUrl(safe) ?? getCachedWebMediaUrl(filename) ?? filename;
  }
  if (mediaDirUri && !mediaDirUri.startsWith('indexeddb://') && !mediaDirUri.startsWith('memory://')) {
    return `${mediaDirUri}${encodeURIComponent(safe)}`;
  }
  return filename;
}

export async function saveMediaFile(filename: string, data: Uint8Array): Promise<void> {
  const safe = sanitizeFilename(filename);
  if (Platform.OS === 'web') {
    // Shared decks can hold more than a phone has memory for, so keep a copy only if storing failed.
    if (!(await idbSaveMediaFile(safe, data))) memoryMedia.set(safe, data);
    return;
  }
  const { Directory, File, Paths } = await import('expo-file-system');
  const dir = new Directory(Paths.document, 'collection.media');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, safe);
  file.write(data);
}

export async function deleteMediaFiles(filenames: string[]): Promise<void> {
  const safeNames = filenames.map(sanitizeFilename);
  if (Platform.OS === 'web') {
    for (const name of safeNames) memoryMedia.delete(name);
    await idbDeleteMediaFiles(safeNames);
    return;
  }
  const { Directory, File, Paths } = await import('expo-file-system');
  const dir = new Directory(Paths.document, 'collection.media');
  for (const name of safeNames) {
    const file = new File(dir, name);
    if (file.exists) file.delete();
  }
}

export async function readMediaFile(filename: string): Promise<Uint8Array | null> {
  const safe = sanitizeFilename(filename);
  if (Platform.OS === 'web') {
    return (await idbReadMediaFile(safe)) ?? memoryMedia.get(safe) ?? null;
  }
  const { Directory, File, Paths } = await import('expo-file-system');
  const file = new File(new Directory(Paths.document, 'collection.media'), safe);
  if (!file.exists) return null;
  return await file.bytes();
}

export async function listMediaFiles(): Promise<string[]> {
  if (Platform.OS === 'web') {
    const idbFiles = await idbListMediaFiles();
    return idbFiles.length > 0 ? idbFiles : Array.from(memoryMedia.keys());
  }
  const { Directory, Paths } = await import('expo-file-system');
  const dir = new Directory(Paths.document, 'collection.media');
  if (!dir.exists) return [];
  return dir.list().map((item) => item.name);
}

export function createPlatformMediaCallbacks(): MediaStoreCallbacks {
  return {
    saveMediaFile: async (filename, data) => {
      await saveMediaFile(filename, data);
    },
    readMediaFile,
    listMediaFiles,
  };
}

// Names are kardo-backup-<label>-<yyyy-mm-ddThh-mm-ss>.colpkg
function backupStamp(name: string): string {
  return name.slice(-'yyyy-mm-ddThh-mm-ss.colpkg'.length);
}

export async function saveAutoBackup(bytes: Uint8Array, label = 'auto'): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const name = `kardo-backup-${label}-${stamp}.colpkg`;

  if (Platform.OS === 'web') {
    const entry = { name, createdAt: Date.now(), bytes };
    memoryBackups.set(name, entry);
    await idbSaveBackup(entry);
    return name;
  }

  const { Directory, File, Paths } = await import('expo-file-system');
  const dir = new Directory(Paths.document, 'backups');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, name);
  file.write(bytes);

  // Rolling retention: keep newest 10 backups
  const existing = dir
    .list()
    .filter((f) => f.name.endsWith('.colpkg'))
    .sort((a, b) => backupStamp(b.name).localeCompare(backupStamp(a.name)));
  for (const old of existing.slice(10)) {
    try {
      old.delete();
    } catch {
      // ignore cleanup error
    }
  }

  return file.uri;
}

export async function readAutoBackup(name: string): Promise<Uint8Array> {
  if (Platform.OS === 'web') {
    const bytes = (await idbReadBackup(name)) ?? memoryBackups.get(name)?.bytes;
    if (!bytes) throw new Error('このバックアップはもう端末にありません。');
    return bytes;
  }
  const { Directory, File, Paths } = await import('expo-file-system');
  return await new File(new Directory(Paths.document, 'backups'), name).bytes();
}

export async function listAutoBackups(): Promise<{ name: string; uri: string }[]> {
  if (Platform.OS === 'web') {
    const idb = await idbListBackups();
    if (idb.length > 0) {
      return idb.map((b) => ({ name: b.name, uri: `indexeddb://backups/${b.name}` }));
    }
    return Array.from(memoryBackups.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((b) => ({ name: b.name, uri: `memory://backups/${b.name}` }));
  }
  const { Directory, Paths } = await import('expo-file-system');
  const dir = new Directory(Paths.document, 'backups');
  if (!dir.exists) return [];
  return dir
    .list()
    .filter((f) => f.name.endsWith('.colpkg'))
    .sort((a, b) => backupStamp(b.name).localeCompare(backupStamp(a.name)))
    .map((f) => ({ name: f.name, uri: f.uri }));
}

export async function saveSecureValue(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.localStorage.setItem(`kardo_sec_${key}`, value);
    return;
  }
  const SecureStore = await import('expo-secure-store');
  await SecureStore.setItemAsync(key, value);
}

export async function getSecureValue(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage.getItem(`kardo_sec_${key}`);
  const SecureStore = await import('expo-secure-store');
  return await SecureStore.getItemAsync(key);
}

export async function deleteSecureValue(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.removeItem(`kardo_sec_${key}`);
    } catch {
      // ignore
    }
    return;
  }
  const SecureStore = await import('expo-secure-store');
  await SecureStore.deleteItemAsync(key);
}
