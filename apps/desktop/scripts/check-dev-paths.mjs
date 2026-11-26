// @ts-check
/**
 * The build must not carry this computer's own folders (E3-f): a weight folder under `F:\` that only exists here makes a
 * release fail on somebody else's machine without saying why. The gate reads every text file of the staged `openfilm`
 * package (and what the build unpacked from its asar) and refuses any Windows path that is not registered below.
 *
 * The registry is deliberately short: each exception is a value that is a *fallback*, not a model's address, and each
 * says why it is still allowed. Adding to it is a decision, not a convenience.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** What is read: a model path is only ever written in code or data, never in a binary. */
const TEXT = new Set(['.mjs', '.cjs', '.js', '.json', '.ts', '.tsx', '.css', '.html', '.md', '.txt', '.yml', '.yaml']);

/**
 * Registered exceptions: the exact value that may appear, with the reason it is a fallback and not a model's address. A
 * model *under* one of these is still refused, which is the point of the gate.
 * @type {{ value: string, reason: string }[]}
 */
export const REGISTERED = [
  { value: 'F:\\HHAiAudio\\deps\\audio.cpp\\gguf', reason: 'audio weight defaults used by this checkout until a person names a folder' },
  { value: 'F:\\HHAiAudio\\deps\\audio.cpp\\cuda12.4', reason: 'engine folder default used by this checkout' },
  { value: 'F:\\HHAiAudio\\deps\\audio.cpp', reason: 'engine folder default used by this checkout' },
  { value: 'F:\\HHMXK', reason: 'factory model root fallback; the person\'s prefs modelRoot wins, and the home models folder is the portable chain tail' },
  { value: 'F:\\HHMXK\\TTS\\BreezeTTS2_V3', reason: 'VoiceLab folder default until the person names one in Settings (breeze.mjs)' },
  { value: 'F:\\HHMXK\\HHMX\\TTS\\BreezeTTS2_V3', reason: 'VoiceLab folder default beside IndexTTS until the person names one in Settings (breeze.mjs)' },
  { value: 'F:\\HHMXK\\HHMX\\TTS\\IndexTTS2.0_v4', reason: 'IndexTTS 2 folder default until the person names one in Settings (indextts.mjs)' },
];

/**
 * This checkout's own folders, as they would be written in code: `F:\HHMXK` (the weights), `F:\HHAiAudio` (the engines)
 * and `D:\HHAiStudio`/`D:\Backup` (the checkout). Only these are looked for — a drive letter anywhere would flag regex
 * literals such as `s:\/\/` and make the gate useless.
 */
const DEV_PATH = /[A-Za-z]:\\\\?(?:HHMXK|HHAiAudio|HHAiStudio|Backup)[^\s'"`<>|*?\r\n,;)]*/g;

/**
 * The Windows paths in one text that are not registered.
 * @param {string} text @param {string} [file]
 * @returns {{ file: string, path: string }[]}
 */
export function devPathsIn(text, file = '') {
  /** @type {{ file: string, path: string }[]} */
  const found = [];
  for (const match of text.matchAll(DEV_PATH)) {
    /* a path in source is written with doubled backslashes: compare what it means, not how it is spelled */
    const path = match[0].replace(/[),.;:]+$/, '').replace(/\\\\/g, '\\');
    if (!path || REGISTERED.some((one) => path.toLowerCase() === one.value.toLowerCase())) continue;
    found.push({ file, path });
  }
  return found;
}

/**
 * Every text file under the folders, read and checked; a folder that is not there is skipped (the asar may not have been
 * unpacked for a given platform). Symbolic links are not followed.
 * @param {string[]} folders
 * @returns {{ file: string, path: string }[]}
 */
export function auditDevPaths(folders) {
  /** @type {{ file: string, path: string }[]} */
  const problems = [];
  /**
   * @param {string} dir
   */
  const walk = (dir) => {
    let listing;
    try { listing = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const item of listing) {
      const file = join(dir, item.name);
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) { walk(file); continue; }
      if (!item.isFile() || !TEXT.has(extname(item.name).toLowerCase())) continue;
      /* tests are not shipped and name whatever fixture they need */
      if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(item.name)) continue;
      try {
        if (statSync(file).size > 4 << 20) continue;
        problems.push(...devPathsIn(readFileSync(file, 'utf8'), file));
      } catch { /* unreadable: not this gate's finding */ }
    }
  };
  for (const folder of folders) walk(folder);
  return problems;
}

/* run as a program: `node check-dev-paths.mjs <folder...>`; the first unregistered path fails the build */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = auditDevPaths(process.argv.slice(2));
  if (problems.length) {
    console.error(problems.map((one) => `${one.file}: ${one.path}`).join('\n'));
    process.exitCode = 1;
  }
}
