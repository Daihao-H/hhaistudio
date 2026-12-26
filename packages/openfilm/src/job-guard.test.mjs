// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jobGuardPaths, findCscPath, jobGuardEnabled, ensureEngineJobGuard, assignToEngineJob } from './job-guard/job-guard.mjs';

process.env.HHAI_JOB_GUARD = '1';

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
async function waitFor(cond, ms, what) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`timeout waiting: ${what}`);
}
function killPid(pid) {
  try { execFileSync('taskkill', ['/pid', String(pid), '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* gone */ }
}

test('jobGuardPaths isolates pipe name by owner pid; csc lookup works on Windows', { skip: !jobGuardEnabled() }, () => {
  const a = jobGuardPaths({ homeDir: 'C:\\Temp\\hh', ownerPid: 111 });
  const b = jobGuardPaths({ homeDir: 'C:\\Temp\\hh', ownerPid: 222 });
  assert.notEqual(a.pipe, b.pipe);
  assert.equal(a.pipePath, `\\\\.\\pipe\\${a.pipe}`);
  assert.ok(findCscPath());
});

test('Job Guard: engine survives Studio child kill, and is cleaned by OS when owner (main process) dies', { skip: !jobGuardEnabled(), timeout: 60000 }, async () => {
  const homeDir = mkdtempSync(join(tmpdir(), 'hh-job-guard-test-'));
  /** @type {import('node:child_process').ChildProcess[]} */
  const spawned = [];
  /** @type {number[]} */
  const pids = [];
  try {
    // 1. 模拟 Electron 主进程（owner）
    const fakeMain = spawn(process.execPath, ['-e', 'setInterval(()=>{},10000)'], { stdio: 'ignore', windowsHide: true });
    spawned.push(fakeMain);
    const ownerPid = Number(fakeMain.pid);
    assert.ok(pidAlive(ownerPid));

    // 2. 确保守护器起来了
    const ensured = await ensureEngineJobGuard({ homeDir, ownerPid });
    assert.equal(ensured.ok, true, `guard failed: ${ensured.reason}`);

    // 3. 起一个独立引擎进程（模拟 ComfyUI/llama）
    const engine = spawn(process.execPath, ['-e', 'setInterval(()=>{},10000)'], { stdio: 'ignore', windowsHide: true, detached: true });
    spawned.push(engine);
    engine.unref();
    const enginePid = Number(engine.pid);
    pids.push(enginePid);
    await waitFor(() => pidAlive(enginePid), 3000, 'engine alive');

    // 4. 起一个“假 Studio”，把引擎交给 Job Guard
    const script = `import(${JSON.stringify(new URL('./job-guard/job-guard.mjs', import.meta.url).href)}).then(m=>m.assignToEngineJob(${enginePid},{homeDir:${JSON.stringify(homeDir)},ownerPid:${ownerPid}})).then(r=>{console.log(JSON.stringify(r));process.exit(r.ok?0:2);}).catch(e=>{console.error('ERR',e&&e.stack||e);process.exit(3);})`;
    const fakeStudio = spawn(process.execPath, ['-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    spawned.push(fakeStudio);
    pids.push(Number(fakeStudio.pid));
    let out = '';
    fakeStudio.stdout?.on('data', (d) => { out += String(d); });
    fakeStudio.stderr?.on('data', (d) => { out += String(d); });
    const code = await new Promise((resolve) => fakeStudio.once('exit', resolve));
    assert.equal(code, 0, `assign failed: ${out}`);
    assert.ok(pidAlive(enginePid), 'engine still alive after assign');

    // 5. 硬杀“假 Studio”（若它是引擎父进程，先杀掉它）→ 引擎必须活着（Studio 重启保活）
    killPid(Number(fakeStudio.pid));
    await waitFor(() => !pidAlive(Number(fakeStudio.pid)), 3000, 'studio killed');
    await new Promise((r) => setTimeout(r, 400));
    assert.ok(pidAlive(enginePid), 'engine MUST survive Studio crash');

    // 6. 硬杀 owner（Electron 主进程退出/被杀）→ 守护器退出，Job KILL_ON_JOB_CLOSE 把引擎清掉
    killPid(ownerPid);
    await waitFor(() => !pidAlive(ownerPid), 3000, 'owner killed');
    await waitFor(() => !pidAlive(enginePid), 8000, 'engine cleaned up when owner died');
    assert.equal(pidAlive(enginePid), false, 'engine must not remain as orphan holding GPU');
  } finally {
    for (const pid of [...pids, ...spawned.map((c) => Number(c.pid))]) killPid(pid);
    rmSync(homeDir, { recursive: true, force: true });
  }
});
