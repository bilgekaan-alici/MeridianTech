/** File type from the content, never from the name or the browser's claim. */
export type FileType = "pdf" | "png" | "jpeg" | "xml";
export const MAX_PIXELS = 40_000_000;

export const MIME: Record<FileType, string> = { pdf: "application/pdf", png: "image/png", jpeg: "image/jpeg", xml: "application/xml" };
export const EXT: Record<FileType, string> = { pdf: "pdf", png: "png", jpeg: "jpg", xml: "xml" };

export function sniff(b: Buffer): FileType | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.subarray(0, 1024).includes("%PDF-")) return "pdf";
  // text that starts with "<", after an optional byte-order mark
  if (/^(?:\xef\xbb\xbf|\xff\xfe|\xfe\xff)?[\s\0]*</.test(b.subarray(0, 64).toString("latin1"))) return "xml";
  return null;
}

/** Width and height from the header, read before decoding so that a small file cannot unpack into gigabytes. */
export function imageSize(b: Buffer, type: "png" | "jpeg"): { width: number; height: number } | null {
  if (type === "png") return b.length >= 24 && b.toString("latin1", 12, 16) === "IHDR" ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
