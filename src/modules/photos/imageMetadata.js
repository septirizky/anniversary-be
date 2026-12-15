// Dependency-free image handling, used when sharp cannot load (its prebuilt binaries need
// an x86-64-v2 CPU). Reads dimensions from the file header and strips private metadata
// (EXIF incl. GPS, XMP, IPTC, comments) without decoding pixels. JPEG keeps only the
// orientation so photos still display upright; ICC colour profiles are kept.

class ImageFormatError extends Error {}
const fail = (message) => { throw new ImageFormatError(message); };

// ---------- JPEG ----------
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function readExifOrientation(segment) {
  // segment = APP1 payload starting with "Exif\0\0", then a TIFF header.
  const tiff = segment.subarray(6);
  if (tiff.length < 8) return 1;
  const little = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (offset) => (little ? tiff.readUInt16LE(offset) : tiff.readUInt16BE(offset));
  const u32 = (offset) => (little ? tiff.readUInt32LE(offset) : tiff.readUInt32BE(offset));
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return 1;
  const count = u16(ifd);
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > tiff.length) break;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

function orientationOnlyExif(orientation) {
  // APP1 "Exif\0\0" + big-endian TIFF with a single IFD0 entry: Orientation (SHORT).
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const header = Buffer.from([0xff, 0xe1, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

function processJpeg(buffer) {
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) fail('Not a JPEG');
  const kept = [buffer.subarray(0, 2)];
  let offset = 2;
  let width = 0;
  let height = 0;
  let orientation = 1;
  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) fail('Corrupt JPEG marker');
    const marker = buffer[offset + 1];
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd9) { kept.push(buffer.subarray(offset, offset + 2)); break; }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { kept.push(buffer.subarray(offset, offset + 2)); offset += 2; continue; }
    if (offset + 4 > buffer.length) fail('Truncated JPEG');
    const length = buffer.readUInt16BE(offset + 2);
    const end = offset + 2 + length;
    if (length < 2 || end > buffer.length) fail('Truncated JPEG segment');
    const payload = buffer.subarray(offset + 4, end);
    if (SOF_MARKERS.has(marker)) {
      if (payload.length < 5) fail('Bad JPEG frame header');
      height = payload.readUInt16BE(1);
      width = payload.readUInt16BE(3);
    }
    if (marker === 0xda) { kept.push(buffer.subarray(offset)); break; } // start of scan: image data follows
    const isExif = marker === 0xe1 && payload.toString('latin1', 0, 6) === 'Exif\0\0';
    if (isExif) orientation = readExifOrientation(payload);
    // Keep APP0 (JFIF), APP2 (ICC profile), APP14 (Adobe colour transform) and all non-APP
    // segments; drop other APPn (EXIF/XMP/IPTC/maker notes) and comments.
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep = !isApp ? marker !== 0xfe : [0xe0, 0xe2, 0xee].includes(marker);
    if (keep) kept.push(buffer.subarray(offset, end));
    offset = end;
  }
  if (!width || !height) fail('JPEG dimensions not found');
  if (orientation !== 1) kept.splice(1, 0, orientationOnlyExif(orientation));
  // Rotated orientations (5-8) swap the displayed width and height.
  const swap = orientation >= 5;
  return { buffer: Buffer.concat(kept), width: swap ? height : width, height: swap ? width : height };
}

// ---------- PNG ----------
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DROP = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']);

function processPng(buffer) {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) fail('Not a PNG');
  const kept = [PNG_SIGNATURE];
  let offset = 8;
  let width = 0;
  let height = 0;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (end > buffer.length) fail('Truncated PNG chunk');
    if (type === 'IHDR') { width = buffer.readUInt32BE(offset + 8); height = buffer.readUInt32BE(offset + 12); }
    if (!PNG_DROP.has(type)) kept.push(buffer.subarray(offset, end));
    offset = end;
    if (type === 'IEND') break;
  }
  if (!width || !height) fail('PNG dimensions not found');
  return { buffer: Buffer.concat(kept), width, height };
}

// ---------- WebP ----------
function processWebp(buffer) {
  if (buffer.toString('latin1', 0, 4) !== 'RIFF' || buffer.toString('latin1', 8, 12) !== 'WEBP') fail('Not a WebP');
  const chunks = [];
  let offset = 12;
  let width = 0;
  let height = 0;
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString('latin1', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const end = offset + 8 + size + (size % 2);
    if (offset + 8 + size > buffer.length) fail('Truncated WebP chunk');
    const data = buffer.subarray(offset + 8, offset + 8 + size);
    if (type === 'VP8X' && data.length >= 10) {
      width = 1 + data.readUIntLE(4, 3);
      height = 1 + data.readUIntLE(7, 3);
    } else if (type === 'VP8 ' && !width && data.length >= 10) {
      width = data.readUInt16LE(6) & 0x3fff;
      height = data.readUInt16LE(8) & 0x3fff;
    } else if (type === 'VP8L' && !width && data.length >= 5) {
      const bits = data.readUInt32LE(1);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    }
    if (type !== 'EXIF' && type !== 'XMP ') {
      let chunk = buffer.subarray(offset, Math.min(end, buffer.length));
      if (type === 'VP8X') { chunk = Buffer.from(chunk); chunk[8] &= ~0x0c; } // clear EXIF/XMP flags
      chunks.push(chunk);
    }
    offset = end;
  }
  if (!width || !height) fail('WebP dimensions not found');
  const body = Buffer.concat(chunks);
  const header = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');
  header.writeUInt32LE(body.length + 4, 4);
  return { buffer: Buffer.concat([header, body]), width, height };
}

const PROCESSORS = { 'image/jpeg': processJpeg, 'image/png': processPng, 'image/webp': processWebp };

// Returns { buffer, width, height } with private metadata removed, or throws.
export function stripImageMetadata(buffer, mime) {
  const process = PROCESSORS[mime];
  if (!process) fail('Unsupported image type');
  return process(buffer);
}

export { ImageFormatError };
