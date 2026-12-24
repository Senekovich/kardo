/** SQLite cannot open an in-memory image whose header still says WAL (bytes 18 and 19 set to 2). */
export function withoutWalHeader(bytes: Uint8Array): Uint8Array {
  if (bytes[18] !== 2 && bytes[19] !== 2) return bytes;
  const copy = bytes.slice();
  copy[18] = 1;
  copy[19] = 1;
  return copy;
}
