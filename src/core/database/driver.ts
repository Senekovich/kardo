import type { Database as SqlJsDatabase, SqlJsStatic } from 'sql.js';
import { idbLoadCollectionBytes, idbSaveCollectionBytes } from '../storage/webIndexedDb';
import type { SqlDriver, SqlParam } from './driver.types';
import { withoutWalHeader } from './journalMode';

export type { SqlDriver, SqlParam } from './driver.types';

const LEGACY_WEB_DB_STORAGE_KEY = 'kardo_web_sqlite_b64';
const PERSIST_DELAY_MS = 200;

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

export async function loadSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = (async () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('sql.js/dist/sql-wasm-inline.js');
      const factory = (mod.default ?? mod) as () => Promise<SqlJsStatic>;
      return await factory();
    })();
  }
  return sqlJsPromise;
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export class MemorySqliteDriver implements SqlDriver {
  private db: SqlJsDatabase;
  private onPersist?: (bytes: Uint8Array) => void;
  private inTx = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(db: SqlJsDatabase, onPersist?: (bytes: Uint8Array) => void) {
    this.db = db;
    this.onPersist = onPersist;
  }

  static async create(initialBytes?: Uint8Array, onPersist?: (bytes: Uint8Array) => void): Promise<MemorySqliteDriver> {
    const SQL = await loadSqlJs();
    const db = initialBytes ? new SQL.Database(withoutWalHeader(initialBytes)) : new SQL.Database();
    return new MemorySqliteDriver(db, onPersist);
  }

  private notifyPersist(): void {
    if (!this.onPersist || this.inTx) return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => this.flush(), PERSIST_DELAY_MS);
  }

  /** Writes pending changes now. The end of a transaction schedules its own write. */
  flush(): void {
    if (!this.persistTimer || this.inTx) return;
    clearTimeout(this.persistTimer);
    this.persistTimer = null;
    this.onPersist?.(this.db.export());
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
    this.notifyPersist();
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number; lastInsertRowId: number }> {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      stmt.step();
    } finally {
      stmt.free();
    }
    const changes = this.db.getRowsModified();
    const rowIdRes = this.db.exec('SELECT last_insert_rowid() as id');
    const lastInsertRowId =
      rowIdRes.length > 0 && rowIdRes[0].values.length > 0 ? Number(rowIdRes[0].values[0][0]) : 0;
    this.notifyPersist();
    return { changes, lastInsertRowId };
  }

  async getFirst<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | null> {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      if (stmt.step()) {
        return stmt.getAsObject() as T;
      }
      return null;
    } finally {
      stmt.free();
    }
  }

  async getAll<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    const rows: T[] = [];
    try {
      stmt.bind(params);
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  async withTransaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.inTx) {
      return fn();
    }
    this.inTx = true;
    this.db.exec('BEGIN TRANSACTION');
    try {
      const result = await fn();
      this.db.exec('COMMIT');
      this.inTx = false;
      this.notifyPersist();
      return result;
    } catch (err) {
      this.inTx = false;
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  async serialize(): Promise<Uint8Array> {
    return this.db.export();
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

export async function openPlatformCollectionDriver(): Promise<SqlDriver> {
  // 1. Load from IndexedDB (supports hundreds of MB in iOS Safari PWA)
  let initialBytes: Uint8Array | undefined = (await idbLoadCollectionBytes()) ?? undefined;

  // 2. Migrate any legacy localStorage DB seamlessly into IndexedDB
  if (!initialBytes) {
    try {
      const legacy = globalThis.localStorage?.getItem(LEGACY_WEB_DB_STORAGE_KEY);
      if (legacy) {
        initialBytes = base64ToUint8(legacy);
        await idbSaveCollectionBytes(initialBytes);
        globalThis.localStorage?.removeItem(LEGACY_WEB_DB_STORAGE_KEY);
      }
    } catch {
      // ignore corrupted legacy localStorage
    }
  }

  // Request persistent storage permission on supported browsers so Safari/Chrome keeps offline decks
  try {
    await globalThis.navigator?.storage?.persist?.();
  } catch {
    // non-fatal
  }

  const driver = await MemorySqliteDriver.create(initialBytes, (bytes) => void idbSaveCollectionBytes(bytes));
  // iOS can discard a backgrounded PWA without further notice.
  globalThis.document?.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') driver.flush();
  });
  globalThis.window?.addEventListener('pagehide', () => driver.flush());
  return driver;
}

export async function openTempMemoryDriver(initialBytes?: Uint8Array): Promise<SqlDriver> {
  return await MemorySqliteDriver.create(initialBytes);
}
