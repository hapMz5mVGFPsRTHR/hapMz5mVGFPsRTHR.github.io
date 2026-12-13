// Baut eine ZIP-Datei im Browser, ohne fremde Bibliothek. Die Dateien werden nicht komprimiert, nur zusammengepackt.
// shortcut: höchstens 4 GB und 65.535 Dateien (kein ZIP64); die Seite bricht schon weit vorher ab.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

async function crc32(blob) {
  let crc = ~0;
  for (const byte of new Uint8Array(await blob.arrayBuffer())) crc = (crc >>> 8) ^ TABLE[(crc ^ byte) & 255];
  return ~crc >>> 0;
}

// files: [{ name, blob }], name mit / für Unterordner
export async function makeZip(files, now = new Date()) {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const { name, blob } of files) {
    const nameBytes = new TextEncoder().encode(name);
    // Gleiche 26 Byte im Kopf vor der Datei und im Verzeichnis am Ende. 0x0800: Name in UTF-8.
    const common = new DataView(new ArrayBuffer(26));
    [20, 0x0800, 0, time, date].forEach((v, i) => common.setUint16(i * 2, v, true));
    [await crc32(blob), blob.size, blob.size].forEach((v, i) => common.setUint32(10 + i * 4, v, true));
    common.setUint16(22, nameBytes.length, true);
    parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), common, nameBytes, blob);
    const rest = new DataView(new ArrayBuffer(14));
    rest.setUint32(10, offset, true);
    directory.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), common, rest, nameBytes);
    offset += 30 + nameBytes.length + blob.size;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, new Blob(directory).size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}
