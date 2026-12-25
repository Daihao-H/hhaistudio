import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderIdentity, createExports, diskFull, exportCapabilities, exportsRoot, projectExportsFolder, ExportError, filterGraphCommand, frameBox, dimsForShortEdge, keepChanges, projectFiles, projectSizes, shareOf, writableFolder } from './exports.mjs';
import { encoders, hardwareEncoder } from '../../src/encoders.mjs';
import { allocateLanes, containMotion, fadeKeyframes, frameSpan, nleRate, ownLook, planNleTimeline, probeSource, xmemlDocument } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { pptxParts } from './slides.mjs';
import { filmSubtitleSrt, parseFilmSubtitleStyle } from './film-subtitle.mjs';
import { zipFiles } from './zip.mjs';
import { launch } from '../../src/host.mjs';
import { layoutTracks } from '../ui/src/lib/timeline-layout.ts';
import { filmHtml } from '../../src/film-doc.mjs';
import { JIANYING_DRAFT_PATH } from './jianying.mjs';

export const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
export const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 };
/** The processes started by `parent` whose command matches `pattern`: pgrep's, or on Windows the system's process list. */
export function children(parent, pattern) {
  if (process.platform !== 'win32') return spawnSync('pgrep', ['-P', String(parent), '-f', pattern], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean).map(Number);
  const listed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${parent}' | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
  if (listed.status !== 0) throw new Error(`the process list did not answer: ${listed.error?.message ?? listed.stderr}`);
  return listed.stdout.split(/\r?\n/).filter((line) => new RegExp(pattern).test(line.slice(line.indexOf(' ') + 1))).map((line) => Number(line.split(' ')[0]));
}
/** End a process as a crash would; one gone already (a browser's helper, ended with the browser) is ended. */
export function end(pid) {
  try { process.kill(pid, 'SIGKILL'); } catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ESRCH') throw e; }
}
/* the tests that end an export's processes find them in the process list, which on Windows (WMI) can stop answering */
export const processes = { skip: process.platform === 'win32' && (() => { try { children(process.pid, '.'); return false; } catch { return 'the process list does not answer'; } })() };
export let root, scratch;

export function setup() {
  scratch = mkdtempSync(join(tmpdir(), 'of-exports-'));
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
  /* the problems the failing exports here record go to this home's log, not to the person's (Studio's report reads it) */
  process.env.OPENFILM_HOME = join(scratch, 'home');
  root = join(scratch, 'Tiny');
  mkdirSync(join(root, 'assets', 'audio', 'sfx'), { recursive: true });
  mkdirSync(join(root, 'assets', 'audio', 'music'), { recursive: true });
  writeFileSync(join(root, 'title.html'), `<!doctype html><body style="margin:0;background:#123"><div id="t" style="font:60px sans-serif;color:#fff">Hi</div>
<script>window.film={duration:1,width:320,height:180,frame(t){document.getElementById('t').style.marginLeft=(t*100)+'px'}}</script></body>`);
  /* a badge on a transparent page: what a transparent export of one clip is for */
  writeFileSync(join(root, 'badge.html'), `<!doctype html><body style="margin:0"><div style="position:absolute;left:100px;top:50px;width:80px;height:60px;background:#f80"></div>
<script>window.film={duration:0.5,width:320,height:180,frame(t){}}</script></body>`);
  if (hasFfmpeg) {
    const tone = (hz, file) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=1`, join(root, file)]);
    tone(330, 'assets/tone.wav');
    tone(660, 'assets/audio/sfx/click.wav');
    tone(220, 'assets/audio/music/bed.wav');
  }
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'badge.html', id: 'badge', at: 0.5 }] },
    { clips: [{ src: 'title.html', id: 'title' }] },
    { clips: [{ src: 'assets/tone.wav', id: 'tone' }, { src: 'assets/audio/sfx/click.wav', id: 'click', at: 0.5, time: [0, 0.3] }] },
    { clips: [{ src: 'assets/audio/music/bed.wav', id: 'bed', volume: 0.5 }] },
  ] }));
}

export const project = (name = 'Tiny', path = root) => ({ id: 'p', name, path });
/** Where a project's exports go: `exports` in its own folder. */
export const exportFolder = (path = root) => projectExportsFolder(path);


export const CUES = [{ startMs: 0, durMs: 900, text: 'Hello there', speaker: 'Ann' }, { startMs: 800, durMs: 800, text: 'And welcome' }];
/* the person turned subtitles off in the editor: an export asked to burn them still does */
export const subtitles = async () => ({ cues: CUES, style: { ...parseFilmSubtitleStyle(null), on: false } });
export const until = (exports, id, done, projectId='p') => new Promise((resolve,reject) => {
  const deadline=Date.now()+180000;
  const tick = () => {
    const job=exports.list(projectId).find(j=>j.id===id);
    if (!job || Date.now()>deadline) return reject(Error('Missing or stalled export '+id+' in '+projectId));
    if (done(job)) resolve(job); else setTimeout(tick,50);
  };
  tick();
});
export const ended = (exports, job) => until(exports, job.id, (j) => ['done', 'failed', 'cancelled'].includes(j.status),job.project);
/** Run one export to its end; it has to succeed. */
export async function exported(ask, name, path = root) {
  const exports = createExports({ captions: subtitles });
  const done = await ended(exports, exports.start(project(name, path), ask));
  assert.equal(done.status, 'done', done.error);
  return done;
}
export const probe = (file, entries) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', entries, '-of', 'csv=p=0', file]).toString().trim().replace(/,+$/, '');
/** The first frame's pixels, as RGB rows. */
export function firstFrame(file) {
  const [w, h] = probe(file, 'stream=width,height').split(',').map(Number);
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return { w, h, at: (x, y) => [...rgb.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)] };
}
export const near = (rgb, want, by = 14) => rgb.every((v, i) => Math.abs(v - want[i]) <= by);
/** The names in a zip, from its central directory. */
export function zipNames(file) {
  const buf = readFileSync(file);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = buf.readUInt32LE(end + 16);
  const names = [];
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const len = buf.readUInt16LE(at + 28);
    names.push(buf.subarray(at + 46, at + 46 + len).toString('utf8'));
    at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return { names, buf };
}
/** The entries of a stored zip, by name. */
export function zipEntries(file) {
  const buf = readFileSync(file);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = buf.readUInt32LE(end + 16);
  const out = new Map();
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const len = buf.readUInt16LE(at + 28);
    const size = buf.readUInt32LE(at + 20);
    const local = buf.readUInt32LE(at + 42);
    const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.set(buf.subarray(at + 46, at + 46 + len).toString('utf8'), buf.subarray(data, data + size));
    at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}
/** Each text parsed as XML by Chromium: null when well formed, else what is wrong; and `query(text)` run on each document. */
export async function parseXml(texts, query = () => null) {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    return await page.evaluate(([list, fn]) => list.map((text) => {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      const error = doc.getElementsByTagName('parsererror')[0];
      return { error: error ? error.textContent : null, found: error ? null : new Function('doc', `return (${fn})(doc)`)(doc) };
    }), [texts, String(query)]);
  } finally {
    await browser.close();
  }
}
export const frameCount = (file) => parseInt(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file]).toString(), 10);































































/** A film of three pages long enough to be ended partway, for a draft. */
export function threePages(name) {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  const page = (hue) => `<!doctype html><body style="margin:0;width:320px;height:180px"><script>window.film={duration:4,width:320,height:180,frame(t){
document.body.style.background='hsl('+Math.round(${hue}+t*60)+',70%,40%)'}}</script></body>`;
  for (const [i, id] of ['a', 'b', 'c'].entries()) writeFileSync(join(dir, `${id}.html`), page(i * 100));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'a.html', id: 'a' }, { src: 'b.html', id: 'b', at: 4 }, { src: 'c.html', id: 'c', at: 8 }] }] }));
  const drafts = join(scratch, `${name} drafts`);
  mkdirSync(drafts, { recursive: true });
  return { dir, drafts, exports: createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) }) };
}











/** A project with every part of .film/, and what never goes in an export. */
export function fullProject() {
  const dir = join(mkdtempSync(join(tmpdir(), 'of-project-')), 'My Film');
  const put = (rel, text = rel) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text); };
  put('film.html', filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  put('scenes/one.html');
  put('assets/audio/vo/line.mp3');
  put('.film/id', 'abc123\n');
  put('.film/opened', '');
  put('.film/subtitles.json', '{}');
  put('.film/history/HEAD', 'ref: refs/heads/main');
  put('.film/chat/sessions.json', '{}');
  put('.film/chat/agent/s.jsonl');
  put('.film/logs/t1.jsonl');
  put('.film/cache/posters/x.jpg');
  put('.git/HEAD');
  put('node_modules/x/index.js');
  put('.DS_Store');
  /* footage linked in from elsewhere: the export carries the file itself (links need Developer Mode on Windows:
     without it the footage is a copy — EPERM there, EBADF on some builds, EACCES/ENOTSUP elsewhere) */
  const outside = join(dir, '..', 'shoot.mov');
  writeFileSync(outside, 'footage');
  try { symlinkSync(outside, join(dir, 'assets', 'shoot.mov')); } catch (e) {
    if (!['EPERM', 'EBADF', 'EACCES', 'ENOTSUP', 'UNKNOWN'].includes(e.code ?? '')) throw e;
    writeFileSync(join(dir, 'assets', 'shoot.mov'), 'footage');
  }
  return dir;
}

