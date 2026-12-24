// @ts-check
/**
 * "Look in this folder and tell me where the engine is" — the settings page's one scan, for all four engines.
 *
 * Each engine already knew how to recognise itself (`hasAceMusic`, `hasVoiceLab`, `hasIndextts`, `hasTela`) and the
 * walking itself is `discover.mjs`, so what is left here is the difference between them: Tela's hits carry a weight
 * inventory worth showing (which of the six files are there, which base it can drive), the other three are just a
 * folder. Scanning is read-only on purpose — the folder is chosen by a person clicking "use this" (`PUT` on that
 * engine's own route), never by a scan deciding behind their back.
 */

import { existsSync } from 'node:fs';
import { hasAceMusic } from './ace-music.mjs';
import { hasVoiceLab } from './breeze.mjs';
import { findFolders } from './discover.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { hasIndextts } from './indextts.mjs';
import { scanForTela } from './tela.mjs';

/* Three levels reaches `root\HHMX\TTS\VoiceLab` and `root\IndexTTS2.0_v4`; the cap is what keeps a scan of a whole
   drive at a couple of seconds instead of a minute (a drive held 6000 folders in 2.2 s, 20000 in 75 s) */
const MAX_DEPTH = 3;
const MAX_DIRS = 6000;

/** @type {Record<string, (folder: string) => boolean>} */
const PROBES = { ace: hasAceMusic, voicelab: hasVoiceLab, indextts: hasIndextts };
const KINDS = ['tela', ...Object.keys(PROBES)];

/**
 * `POST /api/local-engines/scan` with `{ kind, root }`. Answer: `{ kind, root, found: [{ folder, ... }], visited,
 * truncated }` — `found` is what the settings page lists, `truncated` says the cap was reached so a miss may be a
 * search that stopped early rather than a folder that is not there.
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res
 */
export async function engineScanRoute(req, res) {
  if (req.method !== 'POST') throw new HttpError(405, 'use POST');
  const body = /** @type {{ kind?: unknown, root?: unknown }} */ (await readJson(req));
  const kind = typeof body?.kind === 'string' ? body.kind : '';
  if (!KINDS.includes(kind)) throw new HttpError(400, `未知的引擎类型：${kind || '(空)'}`);
  const root = typeof body?.root === 'string' ? body.root.trim() : '';
  if (!root) throw new HttpError(400, '请先选择要扫描的文件夹');
  if (!existsSync(root)) throw new HttpError(400, `这个文件夹不存在：${root}`);
  if (kind === 'tela') return json(res, 200, { kind, root, ...scanForTela(root) });
  const accept = PROBES[kind];
  const scanned = findFolders({ roots: [root], maxDepth: MAX_DEPTH, maxDirs: MAX_DIRS, accept });
  return json(res, 200, {
    kind, root,
    found: scanned.found.map((folder) => ({ folder })),
    visited: scanned.visited,
    truncated: scanned.truncated,
  });
}
