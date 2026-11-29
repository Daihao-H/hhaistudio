// @ts-check
import { statSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { FILM_FILE } from '../../src/film-doc.mjs';

/**
 * A project needs both its folder and its film file. Contents are checked by the editor separately: an empty or
 * unfinished film is still a file the person or agent can fix. Nothing is created while checking presence.
 * @param {string} root @returns {'folder' | 'film' | undefined}
 */
export function projectMissing(root) {
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) return 'folder';
  if (!statSync(join(root, FILM_FILE), { throwIfNoEntry: false })?.isFile()) return 'film';
  return undefined;
}

/**
 * `projectMissing` without holding the event loop: the projects list asks it of every project, on a disk that may be
 * slow (a network drive, a security program). A folder or file that cannot be read says missing, as one that is gone.
 * @param {string} root @returns {Promise<'folder' | 'film' | undefined>}
 */
export async function projectMissingAsync(root) {
  if (!(await stat(root).catch(() => null))?.isDirectory()) return 'folder';
  if (!(await stat(join(root, FILM_FILE)).catch(() => null))?.isFile()) return 'film';
  return undefined;
}
