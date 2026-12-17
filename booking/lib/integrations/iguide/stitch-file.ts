// Small enough for a mobile upload retry, above the S3 multipart minimum.
export const SCAN_PART = 8 * 1024 * 1024;
export const SCAN_LIMIT = 512 * SCAN_PART;

export function validScanSize(size: number) {
  return Number.isSafeInteger(size) && size >= 1536 && size <= SCAN_LIMIT && size % 512 === 0;
}

// Check just the TAR header. Never unpack untrusted archive paths. iGUIDE
// performs the scan-specific validation, which a TAR checksum cannot replace.
export async function checkStitchFile(file: File): Promise<string | null> {
  if (!/\.tar$/i.test(file.name))
    return "Choose the original iGUIDE Stitch TAR from Files or Downloads.";
  if (!validScanSize(file.size))
    return "Choose a complete TAR up to 4 GB. Larger scans can go through the linked iGUIDE job.";
  const block = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  const field = new TextDecoder().decode(block.slice(148, 156)).replace(/\0/g, "").trim();
  const sum = block.reduce((n, value, i) => n + (i >= 148 && i < 156 ? 32 : value), 0);
  if (block.length !== 512 || !block[0] || !/^[0-7]+$/.test(field) || parseInt(field, 8) !== sum)
    return "This file does not have a valid TAR header. Select the original iGUIDE export.";
  return null;
}
