const encoder = new TextEncoder();

function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

// HWPX requires mimetype as the first, uncompressed entry. All names are
// constant ASCII and all parts use ZIP's STORE method for offline exports.
export function storeZip(files: Record<string, string | Uint8Array>) {
  const entries = Object.entries(files).map(([name, text]) => ({
    name: encoder.encode(name), bytes: typeof text === 'string' ? encoder.encode(text) : text,
  }));
  const directory = entries.reduce((size, file) => size + 30 + file.name.length + file.bytes.length, 0);
  const directorySize = entries.reduce((size, file) => size + 46 + file.name.length, 0);
  if (directory + directorySize >= 0xffffffff) throw Error('문서 용량이 너무 큽니다.');
  const out = new Uint8Array(directory + directorySize + 22);
  const view = new DataView(out.buffer);
  const u16 = (at: number, value: number) => view.setUint16(at, value, true);
  const u32 = (at: number, value: number) => view.setUint32(at, value, true);
  let start = 0, record = directory;
  for (const {name, bytes} of entries) {
    u32(start, 0x04034b50);
    u16(start + 4, 20);
    u16(start + 12, 0x21); // ZIP minimum date, 1980-01-01.
    u32(start + 14, crc32(bytes));
    u32(start + 18, bytes.length);
    u32(start + 22, bytes.length);
    u16(start + 26, name.length);
    out.set(name, start + 30);
    out.set(bytes, start + 30 + name.length);
    u32(record, 0x02014b50);
    u16(record + 4, 20);
    out.set(out.subarray(start + 4, start + 30), record + 6);
    u32(record + 42, start);
    out.set(name, record + 46);
    start += 30 + name.length + bytes.length;
    record += 46 + name.length;
  }
  u32(record, 0x06054b50);
  u16(record + 8, entries.length);
  u16(record + 10, entries.length);
  u32(record + 12, directorySize);
  u32(record + 16, directory);
  return out;
}
