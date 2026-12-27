#!/usr/bin/env node
// @ts-check
/**
 * `npm run dev`: Studio from this checkout, beside an installed OpenFilm. Its state and exports are in .dev/
 * (git-ignored), its projects in the same library as every OpenFilm's (the one ~/.hhai-studio says, by default
 * ~/.hhai-studio/projects), and it listens on port 4848 (OPENFILM_STUDIO_PORT for another). The editor is rebuilt when
 * studio/ui changes (reload the page); Studio restarts when studio/server or src change. It opens a sample project in
 * your browser (OPENFILM_NO_BROWSER=1: it only prints the address). Ctrl+C stops it all.
 *
 * It also writes .dev/bin/openfilm (and openfilm.cmd on Windows): this checkout's command on this Studio, for your own
 * agent to try your changes with.
 */
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEV = join(ROOT, '.dev');
const env = {
  ...process.env,
  OPENFILM_HOME: join(DEV, 'home'),
  OPENFILM_EXPORTS: join(DEV, 'exports'),
  /* the person's library, wherever they chose to keep it (src/locations.mjs) */
  OPENFILM_SHARED_HOME: process.env.OPENFILM_SHARED_HOME || join(homedir(), '.hhai-studio'),
  OPENFILM_STUDIO_PORT: process.env.OPENFILM_STUDIO_PORT || '4848',
  OPENFILM_NO_UPDATE_CHECK: '1',
  /* Studio itself, without the supervisor `openfilm open` gives it: this script starts it again when its code changes */
  OPENFILM_STUDIO_WORKER: '1',
};

/* one `pnpm dev` per checkout: two would share .dev/home and fight over the port, the loser taking another one and
   writing it into run.json, so the agent's `openfilm` (and its browser) would point at a Studio that moves on every
   restart and is refused in between */
mkdirSync(DEV, { recursive: true });
const LOCK = join(DEV, 'dev.pid');
const holder = (() => { try { return Number(readFileSync(LOCK, 'utf8').trim()) || null; } catch { return null; } })();
const alive = (/** @type {number} */ pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
if (holder && holder !== process.pid && alive(holder)) {
  console.error(`pnpm dev is already running for this checkout (pid ${holder}). Use that one, or stop it first: kill ${holder}`);
  process.exit(1);
}
writeFileSync(LOCK, `${process.pid}\n`);
process.on('exit', () => {
  try { if (Number(readFileSync(LOCK, 'utf8').trim()) === process.pid) rmSync(LOCK); } catch { /* gone already */ }
});

/* this checkout's `openfilm` on this Studio, for your agent: the same environment, and it names itself in the manual */
const BIN = join(DEV, 'bin');
mkdirSync(BIN, { recursive: true });
const CLI = join(ROOT, 'bin', 'openfilm.mjs');
const SHARED = ['OPENFILM_HOME', 'OPENFILM_LIBRARY', 'OPENFILM_SHARED_HOME', 'OPENFILM_EXPORTS', 'OPENFILM_STUDIO_PORT', 'OPENFILM_NO_UPDATE_CHECK', 'OPENFILM_SKILLS_INDEX'].filter((k) => env[k]);
const sh = join(BIN, 'openfilm');
writeFileSync(sh, `#!/bin/sh\n${SHARED.map((k) => `export ${k}='${env[k]}'`).join('\n')}\nOPENFILM_RUN="${sh}" exec '${process.execPath}' '${CLI}' "$@"\n`);
chmodSync(sh, 0o755);
if (process.platform === 'win32') {
  writeFileSync(join(BIN, 'openfilm.cmd'), `@echo off\r\n${SHARED.map((k) => `set "${k}=${env[k]}"`).join('\r\n')}\r\nset "OPENFILM_RUN=%~f0"\r\n"${process.execPath}" "${CLI}" %*\r\n`);
}

const command = process.platform === 'win32' ? join(BIN, 'openfilm.cmd') : sh;

/* a small film to open: one page, drawn by frame(t) */
const SAMPLE = join(DEV, 'sample');
if (!existsSync(join(SAMPLE, 'film.html'))) {
  mkdirSync(SAMPLE, { recursive: true });
  writeFileSync(join(SAMPLE, 'film.html'), `<meta name="viewport" content="width=1920, height=1080">
<section>
  <iframe src="title.html"></iframe>
</section>
`);
  writeFileSync(join(SAMPLE, 'title.html'), `<!doctype html>
<style>
  body { margin: 0; width: 1920px; height: 1080px; background: #0b0d12; display: grid; place-items: center; }
  h1 { font: 700 120px system-ui, sans-serif; color: #fff; }
</style>
<h1 id="title">Hello, OpenFilm</h1>
<script type="module">
const title = document.getElementById('title');
window.film = {
  duration: 4,
  frame(t) {
    const k = Math.min(1, t / 1.2);
    title.style.opacity = String(k);
    title.style.transform = \`translateY(\${(1 - k) * 40}px)\`;
  },
};
</script>
`);
}

/** @type {import('node:child_process').ChildProcess[]} */
const children = [];
const run = (/** @type {string[]} */ args) => {
  const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: 'inherit' });
  children.push(child);
  child.once('exit', () => { const i = children.indexOf(child); if (i >= 0) children.splice(i, 1); });
  return child;
};

/* the editor: built again on every change to studio/ui; Studio serves the files from disk */
run([join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--watch', '--config', 'studio/ui/vite.config.ts']);

/* Studio, started again when its code changes (pages open on it reconnect by themselves) */
let server = run(['studio/server/main.mjs']);
let timer = /** @type {NodeJS.Timeout | undefined} */ (undefined);
/** @type {string | null} */ let pending = null;
/* fs.watch on Windows also fires for plain reads and attribute touches, so a `Get-Item`, a virus scan or a backup
   pass used to print "changed: restarting Studio" and kill a running job for a file nobody edited. Only a real
   content change may restart: every file keeps a sha1 of what Studio was started with, and a change means the bytes
   differ. The first sighting of a path (startup prime) only records it. */
const prints = new Map();
const digestOf = (/** @type {string} */ abs) => {
  try { return createHash('sha1').update(readFileSync(abs)).digest('hex'); }
  catch { return null; } // gone, or still being written: next event decides
};
const prime = (/** @type {string} */ abs) => {
  let entries;
  try { entries = readdirSync(abs, { withFileTypes: true }); } catch { return; }
  for (const one of entries) {
    const child = join(abs, one.name);
    if (one.isDirectory()) { if (one.name !== 'node_modules') prime(child); continue; }
    const sha = digestOf(child);
    if (sha) prints.set(child, sha);
  }
};
for (const dir of ['studio/server', 'src']) prime(join(ROOT, dir));
const restart = (/** @type {string | null} */ abs, /** @type {string} */ label) => {
  if (!abs || /\.test\.|\.d\.mts$/.test(label)) return;
  const sha = digestOf(abs);
  if (sha === null) return; // 删了或正写到一半：不是一次可以重启的内容变更
  const seen = prints.has(abs);
  if (seen && prints.get(abs) === sha) return; // 只是被读/改了时间戳，内容没动
  prints.set(abs, sha);
  if (!seen) return; // 第一次见到它：只记指纹（启动时已被 prime 收过，这里是新出现的文件）
  pending = label;
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log(`\n${pending} changed: restarting Studio`);
    const old = server;
    /* one that stopped by itself (an error on load) is simply started again */
    if (old.exitCode != null || old.signalCode != null) server = run(['studio/server/main.mjs']);
    else { old.once('exit', () => { server = run(['studio/server/main.mjs']); }); old.kill(); }
  }, 300);
};
for (const dir of ['studio/server', 'src']) {
  watch(join(ROOT, dir), { recursive: true }, (_, file) => restart(file && join(ROOT, dir, file), file && `${dir}/${file}`));
}

/* once Studio says where it listens (run.json), open the sample in it */
const runFile = join(env.OPENFILM_HOME, 'run.json');
for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
  let up;
  try { up = JSON.parse(readFileSync(runFile, 'utf8')); } catch { continue; }
  if (up.pid !== server.pid) continue;
  const quiet = Boolean(process.env.OPENFILM_NO_BROWSER);
  const res = await fetch(`${up.origin}/api/open`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-studio-key': up.key },
    body: JSON.stringify({ path: SAMPLE, now: !quiet, fallback: 0 }),
  }).catch((e) => ({ ok: false, json: async () => ({ error: e.message }) }));
  const said = await res.json();
  console.log(res.ok ? `\nStudio (dev)  ${said.url}\nhome          ${env.OPENFILM_HOME}\nyour agent    tell it to run ${command}: this checkout, on this Studio\n` : `\ncould not open the sample: ${said.error}\n`);
  break;
}

const stop = () => {
  for (const child of children) child.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
