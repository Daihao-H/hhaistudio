/** Exercise the real desktop mixer bridge in an isolated project. */
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from 'hhai-studio/film-doc';
import { DESKTOP, buildShell, prepare } from './app.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';

if (!process.env.SKIP_BUILD) buildShell();
const dir = join(DESKTOP, '.dev', `signal-${Date.now()}`);
prepare(dir);
const film = join(dir, 'projects', 'sound');
mkdirSync(film);
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=1000:duration=45',join(film,'tone.wav')]);
console.log(dir);
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=45',join(film,'bed.wav')]);
writeFileSync(join(film, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id:'tone', src:'tone.wav', time:[0,45] }] },{clips:[{id:'bed',src:'bed.wav',time:[0,45]}]}] }));
const { PATH } = await loginShellEnvironment();
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'), args: [DESKTOP,'--mute-audio'], cwd: DESKTOP,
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
  await app.context().addInitScript(()=>{
    const original=AudioNode.prototype.connect;
    AudioNode.prototype.connect=function(dest,...args){
      if(dest===this.context.destination){
        const meter=this.context.createAnalyser();
        original.call(this,meter);
        const samples=new Float32Array(meter.fftSize);
        window.signalPeak=()=>{ meter.getFloatTimeDomainData(samples);return Math.max(...samples); };
      }
      return original.call(this,dest,...args);
    };
  });

  await page.getByRole('button',{name:'sound',exact:true}).first().click();
  const project = () => app.context().pages().find(p => p.url().includes('/projects/'));
  for (let n=0; n<300 && !project(); n++) await page.waitForTimeout(100);
  page = project();
  assert.ok(page);
  page.setDefaultTimeout(15000);
  page.on('console',msg=>{if(/dynamics|worklet/i.test(msg.text())) console.log(msg.text().slice(0,160));});
  const button = page.locator('button[aria-label="音频编辑窗口"],button[aria-label="Audio window"]');
  await button.click();
  const findDesk = () => app.context().pages().find(p => p.url().includes('panel=mixer'));
  for (let n=0; n<100 && !findDesk(); n++) await page.waitForTimeout(100);
  let desk = findDesk();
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
  const btn=name=>desk.getByRole('button',{name,exact:true});
  const strip=id=>desk.locator('input[aria-label="电平 '+id+'"]').locator('..');
  const save=()=>desk.getByText('已保存',{exact:true}).waitFor();
  for(const name of ['Voice','Music']){
    await btn('新建总线').click();
    await desk.getByLabel('总线名称').fill(name);
    await btn('新建总线').click();
    await desk.locator('[data-bus="'+name+'"]').waitFor();
  }
  const tone=strip('tone'), bed=strip('bed');
  for(const [source,bus] of [[tone,'Voice'],[bed,'Music']]){
    await source.getByLabel('加一路发送').click();
    await source.locator('select[aria-label="发送"]').selectOption(bus);
  }
  const mute=s=>s.getByRole('button',{name:'M',exact:true}).click();
  await mute(bed);
  await mute(strip('Voice'));
  await save();
  await desk.locator('header button').first().click();
  await page.waitForFunction(()=>window.signalPeak?.()>0.01);
  const level=async (label,lo,hi)=>{
    await page.waitForTimeout(750);
    const peak=await page.evaluate(()=>window.signalPeak());
    console.log(label,peak);
    assert.ok(peak>=lo && peak<=hi,label); return peak;
  };
  const base=await level('dry',0.122,0.128);
  await mute(strip('Voice'));
  await level('bus return',base*1.22,base*1.28);
  await mute(strip('Voice'));
  await tone.getByLabel('加一段').click();
  const set=async(name,v)=>tone.locator('input[aria-label="'+name+'"]').fill(String(v));
  await set('dB',6);
  await level('EQ',base*1.92,base*2.08);
  await tone.getByLabel('压缩').check();
  await set('threshold',-35);
  await level('compression',0.01,0.1);
  await tone.getByLabel('压缩').uncheck();
  await tone.getByLabel('噪声门').check();
  await set('gate threshold',-5);
  await level('gate',0,0.005);
  await tone.getByLabel('噪声门').uncheck();
  await tone.getByLabel('限制器').check();
  await set('ceiling',-20);
  await level('limiter',0.095,0.105);
  await desk.locator('header button').first().click();
  await tone.getByLabel('限制器').uncheck();
  await mute(bed);
  await mute(strip('Voice'));
  await save();
  await page.locator('button[aria-label="收回音频窗口"]').click();
  await button.waitFor();
  for(let n=0;n<40 && !desk.isClosed();n++) await page.waitForTimeout(100);
  assert.ok(desk.isClosed(),'docked mixer renderer must close');
  console.log('old renderer released');
  await page.reload();
  await button.click();
  for(let i=0;i<120 && !findDesk();i++) await page.waitForTimeout(100);
  desk=findDesk();
  desk.setDefaultTimeout(12000);
  assert.equal(await strip('tone').getByLabel('dB',{exact:true}).inputValue(),'6');
  assert.equal(await strip('bed').locator('select[aria-label="发送"]').inputValue(),'Music');
  console.log('reload OK');
  const folder=join(dir,'exports');
  mkdirSync(folder);
  await desk.evaluate(folder=>{
    const request=window.fetch.bind(window);
    window.fetch=async (url,opts)=>{
      if(opts?.method!=='POST'||!String(url).includes('/exports'))return request(url,opts);
      const response=await request(url,{...opts,body:JSON.stringify({...JSON.parse(opts.body),folder})});
      window.lastExport={url,body:await response.clone().json()};
      return response;
    };
  },folder);
  for(const kind of ['按轨道','按总线']){
    console.log(kind,await btn(kind).count(),await btn(kind).first().isEnabled());
    await desk.evaluate(()=>window.lastExport=null);
    await btn(kind).click();
    await desk.waitForTimeout(1000);
    // Verify the completed files as well as the queue acknowledgement.
    await desk.waitForFunction(()=>!!window.lastExport);
    const {url,body}=await desk.evaluate(()=>window.lastExport);
    assert.ok(body.exports,body.error);
    const id=body.exports[0].id;
    let job;
    for(let n=0;n<80;n++){
      await desk.waitForTimeout(250);
      job=await desk.evaluate(async({url,id})=>(await (await fetch(url)).json()).exports.find(j=>j.id===id),{url,id});
      if(job?.finishedAt) break;
    }
    console.log(kind,job?.status,job?.error);
    assert.equal(job.outputs.length,2);
    for(const path of job.outputs){
      const result=execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',path]);
      const data=execFileSync('ffmpeg',['-v','error','-ss','2','-i',path,'-t','0.3','-ac','1','-f','f32le','pipe:1']);
      const samples=new Float32Array(data.buffer,data.byteOffset,data.byteLength/4);
      console.log(path.split(/[\\/]/).pop(),Number(result),Math.max(...samples));
      const target=path.endsWith('tone.wav') ? 0.2494 : path.endsWith('bed.wav') ? 0.125 : path.endsWith('Voice.wav') ? 0.06265 : 0.0314;
      assert.ok(Math.abs(Number(result)-45)<0.05 && Math.abs(Math.max(...samples)-target)<0.001);
    }
  }
  const old=desk;
  await strip('tone').getByLabel('电平 tone',{exact:true}).press('ArrowLeft');
  await app.evaluate(({BaseWindow})=>{
    const win=BaseWindow.getAllWindows().find(w=>w.contentView.children.some(v=>v.webContents?.getURL().includes('panel=mixer')));
    win.close();
  });
  await button.waitFor();
  for(let n=0;n<40 && !old.isClosed();n++) await page.waitForTimeout(100);
  assert.ok(old.isClosed(),'native close must release renderer');
  await button.click();
  for(let n=0;n<120 && !findDesk();n++) await page.waitForTimeout(100);
  desk=findDesk();
  const restored=await strip('tone').getByLabel('电平 tone',{exact:true}).inputValue();
  console.log('rapid close restored',restored);
  assert.equal(restored,'-0.5');
  await btn('删除总线 Voice').click();
  await btn('删除总线').click();
  await save();
  assert.equal(await strip('tone').locator('select[aria-label="发送"]').count(),0);
  assert.equal(await strip('bed').locator('select[aria-label="发送"]').inputValue(),'Music');
  await desk.evaluate(()=>{
    const original=window.fetch.bind(window);
    window.fetch=(url,opts)=>window.failMix && opts?.method==='PUT' && String(url).endsWith('/mix')
      ? Promise.resolve(new Response('{}',{status:503})) : original(url,opts);
    window.failMix=true;
  });
  const dock=page.locator('button[aria-label="收回音频窗口"]');
  await strip('tone').getByLabel('电平 tone',{exact:true}).press('ArrowLeft');
  await dock.click();
  await desk.getByText('保存失败',{exact:true}).waitFor({timeout:5000});
  assert.equal(await strip('tone').getByLabel('电平 tone',{exact:true}).inputValue(),'-1');
  assert.ok(!desk.isClosed());
  await desk.evaluate(()=>{window.failMix=false;});
  await btn('重试保存').click();
  await save();
  await strip('tone').getByLabel('电平 tone',{exact:true}).press('ArrowLeft');
  await dock.click();
  await button.waitFor();
  const stored=JSON.parse(readFileSync(join(film,'.film','mix.json'),'utf8'));
  assert.equal(stored.tracks.find(t=>t.id==='tone').gainDb,-1.5);
  assert.equal(stored.buses.length,1);
  console.log('Failed save protected, retry and rapid dock persisted');
  console.log('Mixer signal OK');
} finally {
  await app.close();
}
