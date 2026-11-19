// @ts-check
/**
 * SHA256 of a file, streamed (D-04): a 1.9 GB archive is never held in memory, and the comparison is case
 * insensitive because manifests may be written either way.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

/**
 * The lower-case hex SHA256 of a file.
 * @param {string} file
 * @returns {Promise<string>}
 */
export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

/**
 * Whether a file's SHA256 is the one a manifest names (either case). A file that cannot be read is not a match.
 * @param {string} file @param {string} expectHex
 * @returns {Promise<boolean>}
 */
export async function verifySha256(file, expectHex) {
  const expected = String(expectHex ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) return false;
  try {
    return (await sha256File(file)) === expected;
  } catch {
    return false;
  }
}

/** The lower-case hex SHA256 of bytes already in memory (tests and small pinned files). @param {Uint8Array} bytes */
export function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
