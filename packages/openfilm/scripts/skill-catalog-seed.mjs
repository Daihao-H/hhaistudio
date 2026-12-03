#!/usr/bin/env node
/**
 * Refresh the offline official catalog from reviewed, pinned index entries. Downloads data only; never runs skills.
 *
 * The index is named by the environment (OPENFILM_SKILLS_INDEX: an https address, or a file on this computer) or
 * given as the first argument. There is no built-in index: the upstream one is gone, and a catalog that claims to be
 * official must come from an index this project chose.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { indexEntries, indexSource } from '../studio/server/skill-catalog.mjs';

const input = process.argv[2];
const from = input || indexSource();
if (!from) throw new Error('Name the index to seed from: pass its file as an argument, or set OPENFILM_SKILLS_INDEX.');
const index = input ? JSON.parse(await readFile(input, 'utf8')) : await (async () => {
  const response = await fetch(from, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`The index answered ${response.status}.`);
  return response.json();
})();
const entries = indexEntries(index);
if (!entries.length) throw new Error('The index has no official skills.');
const skills = [], licenses = [];
for (const entry of entries) {
  if (!entry.files) throw new Error(`Pin ${entry.name} with its file manifest first.`);
  const root = `https://raw.githubusercontent.com/${new URL(entry.repo).pathname.slice(1)}/${entry.commit}`;
  const get = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`); return Buffer.from(await r.arrayBuffer()); };
  const files = await Promise.all(entry.files.map(async (file) => {
    const bytes = await get(`${root}/${entry.path}/${file.path}`);
    if (bytes.length !== file.size || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error(`Invalid pinned file: ${entry.name}/${file.path}`);
    return { ...file, data: bytes.toString('base64') };
  }));
  licenses.push({ repo: entry.repo, commit: entry.commit, text: (await get(`${root}/LICENSE`)).toString('utf8') });
  skills.push({ ...entry, files });
}
await writeFile(new URL('../skill-catalog-seed.json', import.meta.url), `${JSON.stringify({ version: 1, read: new Date().toISOString(), skills, licenses })}\n`);
console.log(`Prepared ${skills.length} official skills for offline discovery; no skills executed.`);
