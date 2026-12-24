import * as SQLite from 'expo-sqlite';
import type { SqlDriver, SqlParam } from './driver.types';
import { withoutWalHeader } from './journalMode';

export type { SqlDriver, SqlParam } from './driver.types';

export class ExpoSqliteDriver implements SqlDriver {
  private db: SQLite.SQLiteDatabase;

  constructor(db: SQLite.SQLiteDatabase) {
    this.db = db;
  }

  static async open(dbName = 'kardo_collection.anki2'): Promise<ExpoSqliteDriver> {
    const db = await SQLite.openDatabaseAsync(dbName);
    await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;');
    return new ExpoSqliteDriver(db);
  }

  static async fromBytes(bytes?: Uint8Array): Promise<ExpoSqliteDriver> {
    if (bytes && bytes.length > 0) {
      const db = await SQLite.deserializeDatabaseAsync(withoutWalHeader(bytes));
      return new ExpoSqliteDriver(db);
    }
    const db = await SQLite.openDatabaseAsync(':memory:');
    return new ExpoSqliteDriver(db);
  }

  async exec(sql: string): Promise<void> {
    await this.db.execAsync(sql);
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number; lastInsertRowId: number }> {
    const res = await this.db.runAsync(sql, params);
    return {
      changes: res.changes ?? 0,
      lastInsertRowId: res.lastInsertRowId ?? 0,
    };
  }

  async getFirst<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | null> {
    const row = await this.db.getFirstAsync(sql, params);
    return (row as T | null) ?? null;
  }

  async getAll<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const rows = await this.db.getAllAsync(sql, params);
    return (rows as T[]) ?? [];
  }

  async withTransaction<T>(fn: () => Promise<T>): Promise<T> {
    let result!: T;
    await this.db.withTransactionAsync(async () => {
      result = await fn();
    });
    return result;
  }

  async serialize(): Promise<Uint8Array> {
    return await this.db.serializeAsync();
  }

  async close(): Promise<void> {
    await this.db.closeAsync();
  }
}

export async function openPlatformCollectionDriver(): Promise<SqlDriver> {
  return await ExpoSqliteDriver.open('kardo_collection.anki2');
}

export async function openTempMemoryDriver(initialBytes?: Uint8Array): Promise<SqlDriver> {
  return await ExpoSqliteDriver.fromBytes(initialBytes);
}
