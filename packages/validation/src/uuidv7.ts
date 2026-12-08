import { randomBytes } from 'node:crypto';

let lastTimestamp = 0;
let sequenceCounter = 0;

/**
 * Generates an RFC 9562 compliant UUIDv7 (time-ordered monotonic UUID)
 * ideal for PostgreSQL B-Tree primary key indexing.
 */
export function uuidv7(): string {
  const now = Date.now();
  if (now === lastTimestamp) {
    sequenceCounter = (sequenceCounter + 1) & 0xfff;
  } else {
    lastTimestamp = now;
    sequenceCounter = randomBytes(2).readUInt16BE(0) & 0x0fff;
  }

  const bytes = randomBytes(16);

  // 48-bit big-endian Unix timestamp in milliseconds
  bytes[0] = (now / 2 ** 40) & 0xff;
  bytes[1] = (now / 2 ** 32) & 0xff;
  bytes[2] = (now / 2 ** 24) & 0xff;
  bytes[3] = (now / 2 ** 16) & 0xff;
  bytes[4] = (now / 2 ** 8) & 0xff;
  bytes[5] = now & 0xff;

  // Version 7 (0111) + 12-bit monotonic sequence
  bytes[6] = 0x70 | ((sequenceCounter >> 8) & 0x0f);
  bytes[7] = sequenceCounter & 0xff;

  // Variant RFC 4122 (10xx)
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
