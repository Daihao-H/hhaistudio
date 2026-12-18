/**
 * A file that is never written over.
 * * Two runs that make the same name — the same second, the same `--out`, two people at once — used to write over
 * each other: the second take replaced the first, and the first sound was gone with no word. The name is now
 * taken exclusively ('wx'): a name that is taken gets a new one, and every run keeps its own file.
 */
import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';

/** The name a file gets when the one asked for is taken: `intro.wav` becomes `intro-2.wav`. */
export function exclusiveName(abs, n) {
  const dot = abs.lastIndexOf('.');
  const slash = Math.max(abs.lastIndexOf('/'), abs.lastIndexOf('\\'));
  if (dot > slash && dot > 0) return abs.slice(0, dot) + '-' + n + abs.slice(dot);
  return abs + '-' + n;
}

/**
 * Write a file that no other run can overwrite, and say which file was written.
 * @param {string} abs @param {Buffer|Uint8Array|string} bytes
 * @returns {Promise<string>} the path written
 */
export async function writeExclusive(abs, bytes) {
  for (let n = 1; n <= 200; n += 1) {
    const target = n === 1 ? abs : exclusiveName(abs, n);
    try {
      await writeFile(target, bytes, { flag: 'wx' });
      return target;
    } catch (e) {
      const code = e && e.code;
      if (code !== 'EEXIST') throw e;
    }
  }
  throw new Error('the file could not be written: every name of ' + abs + ' was taken.');
}

/** The path of a file that was written, as the project names it: `assets/audio/sfx/x.wav`, with `/` on every system. */
export function projectPath(root, abs) {
  return relative(root, abs).split(sep).join('/');
}
