export type SqlParam = string | number | null | Uint8Array;

export interface SqlDriver {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number; lastInsertRowId: number }>;
  getFirst<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;
  getAll<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  withTransaction<T>(fn: () => Promise<T>): Promise<T>;
  serialize(): Promise<Uint8Array>;
  close(): Promise<void>;
}
