/** Exercise the real desktop mixer bridge in an isolated project. */
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from 'hhai-studio/film-doc';
import { DESKTOP, buildShell, prepare } from './app.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';

if (!process.env.SKIP_BUILD) buildShell();
const dir = join(DESKTOP, '.dev', `audio-desk-${Date.now()}`);
prepare(dir);
const film = join(dir, 'projects', 'sound');
mkdirSync(film);
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=330:duration=10',join(film,'tone.wav')]);
writeFileSync(join(film, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id:'tone', src:'tone.wav', time:[0,10] }] }] }));
const { PATH } = await loginShellEnvironment();
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'), args: [DESKTOP], cwd: DESKTOP,
  env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir },
});
app.process().stderr.on('data', chunk => { if (/error|failed/i.test(String(chunk))) console.log(String(chunk).slice(0,240)); });
let page;
try {
  for (let attempt = 0; attempt < 450; attempt++) {
    page = app.context().pages().find((p) => p.url().startsWith('http://127.0.0.1:'));
    if (page) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.ok(page,JSON.stringify(app.context().pages().map(p=>p.url().split('?')[0])));
  await page.getByRole('button',{name:'sound',exact:true}).first().click();
  const project = () => app.context().pages().find(p => p.url().includes('/projects/'));
  for (let n=0; n<300 && !project(); n++) await page.waitForTimeout(100);
  page = project();
  assert.ok(page);
  page.setDefaultTimeout(15000);
  const button = page.locator('button[aria-label="音频编辑窗口"],button[aria-label="Audio window"]');
  await button.click();
  const findDesk = () => app.context().pages().find(p => p.url().includes('panel=mixer'));
  for (let n=0; n<100 && !findDesk(); n++) await page.waitForTimeout(100);
  const desk = findDesk();
  assert.ok(desk);
  desk.setDefaultTimeout(12000);
  await desk.locator('[data-mix-embedded] input[type=range]').first().waitFor();
  await desk.keyboard.press('Space');
  await desk.waitForFunction(() => document.querySelector('header .tabular-nums')?.textContent > '0:00.100');
  await desk.keyboard.press('Space');
  assert.equal(await desk.locator('#of-chat').evaluate(el => el.childElementCount),0);
  const moved = await app.evaluate(({screen,BaseWindow}) => {
    const win = BaseWindow.getAllWindows().find(w => w.contentView.children.some(v => v.webContents?.getURL().includes('panel=mixer')));
    if (!win) throw Error('No mixer window');
    const before = screen.getDisplayMatching(win.getBounds());
    const next = screen.getAllDisplays().find(d => d.id !== before.id);
    if (!next) return null;
    const {x,y,width,height} = next.workArea;
    win.setBounds({x:x+10,y:y+10,width:Math.min(width-20,900),height:Math.min(height-20,650)});
    return [next.id,screen.getDisplayMatching(win.getBounds()).id];
  });
  if (moved) assert.equal(moved[0],moved[1]);
  console.log(moved ? 'Moved mixer across displays' : 'One display, skipped movement');
  const recovery = await app.evaluate(async ({screen,BaseWindow,powerMonitor}) => {
    const win = BaseWindow.getAllWindows().find(w => w.contentView.children.some(v => v.webContents?.getURL().includes('panel=mixer')));
    const edge = Math.max(...screen.getAllDisplays().map(d => d.bounds.x + d.bounds.width));
    const before = win.getBounds();
    try {
      win.setBounds({...before,x:edge+300});
      const outside = win.getBounds().x >= edge;
      powerMonitor.emit('resume');
      for (let i=0; i<40 && win.getBounds().x>=edge; i++) await new Promise(resolve=>setTimeout(resolve,50));
      const b = win.getBounds(), a = screen.getDisplayMatching(b).workArea;
      return {outside, visible:b.x>=a.x && b.y>=a.y && b.x+80<=a.x+a.width && b.y+32<=a.y+a.height};
    } finally { win.setBounds(before); }
  });
  assert.ok(recovery.visible,JSON.stringify(recovery));
  console.log(recovery.outside ? 'Mixer restored after simulated resume' : 'OS constrained offscreen position');

  await desk.locator('[data-mix-embedded] input[type=range]').first().press('ArrowLeft');
  await desk.waitForResponse(r => r.request().method()==='PUT' && r.url().endsWith('/mix') && r.ok());
  await page.locator('button[aria-label="收回音频窗口"],button[aria-label="Dock audio"]').click();
  await button.waitFor();
  console.log('Electron audio desk passed');
} finally {
  await app.close();
}
