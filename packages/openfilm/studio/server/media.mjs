/* @ts-check */
/**
 * A file of this computer out to a page: a picture, a video, a sound, a range answered as one (a preview is seeked in).
 * Two routes serve files this way — the projects' own media (`server.mjs`) and the person's own folders of sounds
 * (`sfx-library.mjs`) — so it lives here rather than in either.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream';
import { extname } from 'node:path';

import { HttpError } from './http.mjs';

/** A poster's or frame's type by its first bytes: a page's poster drawn clear is a WebP, a clear picture's a PNG. */
export function pictureType(/** @type {Buffer} */ bytes) {
  const head = bytes.subarray(0, 4).toString('latin1');
  return head === 'RIFF' ? 'image/webp' : head === '\x89PNG' ? 'image/png' : 'image/jpeg';
}

/**
 * A picture or a video from this computer, a range answered as one (a preview is seeked in); none: 404.
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string | null | undefined} file
 * @param {{ keep?: boolean, check?: boolean }} [how] `keep`: kept an hour by the browser, then asked whether it changed;
 *   `check`: kept, but asked about each time
 */
export function sendMedia(req, res, file, { keep = false, check = false } = {}) {
  if (res.destroyed) return;
  if (!file || !existsSync(file) || !statSync(file).isFile()) throw new HttpError(404, 'no such file');
  const { size, mtimeMs } = statSync(file);
  /* `keep`: a picture that changes only with its file (a skill's cover, an example's poster) is kept by the browser
     an hour, and then only asked whether it changed */
  const tag = `"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}"`;
  /* `check`: one that may be drawn again in place (the library's pictures): kept, but asked about each time */
  const kept = keep ? { etag: tag, 'cache-control': 'private, max-age=3600' } : check ? { etag: tag, 'cache-control': 'private, no-cache' } : {};
  if ((keep || check) && req.headers['if-none-match'] === tag) { res.writeHead(304, kept); res.end(); return undefined; }
  const type = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.weba': 'audio/webm',
    '.oga': 'audio/ogg', '.aiff': 'audio/aiff', '.aif': 'audio/aiff',
  }[extname(file).toLowerCase()] ?? 'application/octet-stream';
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  const [from, to] = range ? [range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2])), range[2] && range[1] ? Math.min(size - 1, Number(range[2])) : size - 1] : [0, size - 1];
  /* A file made shorter, or a proxy's old offset, asks past its end. The film host answers 416 to the same request:
     without it a 206 goes out with a negative content-length, and the stream's ERR_OUT_OF_RANGE leaves the request
     hanging. */
  if (range && (from > to || from >= size)) {
    res.writeHead(416, { 'content-range': `bytes */${size}`, 'accept-ranges': 'bytes' }).end();
    return undefined;
  }
  res.writeHead(range ? 206 : 200, { 'content-type': type, 'content-length': to - from + 1, 'accept-ranges': 'bytes', ...kept, ...(range ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) });
  /* A cancelled preview is normal: pipeline closes its file; its callback deliberately ignores the error. */
  pipeline(createReadStream(file, { start: from, end: to }), res, () => {});
  return undefined;
}
