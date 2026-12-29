import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filmHtml} from './film-doc.mjs';
import {picturePlan,pictureChunks,pictureSegment,frameGrid,canKeepOnGpu,encodeWithDecoder,expandedPicturePlan,pictureGeomFilter,insetClipPercents} from './native-picture.mjs';

test('CUDA bypass requires unmodified NVENC frames at normal speed',()=>{
  const format={video:['-c:v','h264_nvenc'],pix:'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p'};
  assert.equal(canKeepOnGpu(format,1),true);
  assert.equal(canKeepOnGpu(format,0.5),false);
  assert.equal(canKeepOnGpu({...format,pix:'scale=1920:1080,'+format.pix},1),false);
  assert.equal(canKeepOnGpu({...format,video:['-c:v','libx264']},1),false);
});

test('CUDA failure retries once without hardware decode, cancellation never retries',async()=>{
  const calls=[];
  const controller=new AbortController();
  const run=async cuda=>{calls.push(cuda);if(cuda)throw Error('decoder unavailable')};
  assert.equal(await encodeWithDecoder(run,true,controller.signal),'retry');
  assert.deepEqual(calls,[true,false]);
  await assert.rejects(encodeWithDecoder(async cuda=>{
    controller.abort();
    await run(cuda);
  },true,controller.signal),/decoder unavailable/);
  assert.deepEqual(calls,[true,false,true]);
  await assert.rejects(encodeWithDecoder(async cuda=>{throw Error(cuda?'gpu':'cpu')},true),/cpu/);
});
const plainPicture = (html,size,duration)=>picturePlan(html,size,duration,30)?.[0].src ?? null;

const stage = {w:1920,h:1080};
test('storage errors do not switch decoders or retry encoding',async()=>{
  for (const failure of [Error('ffmpeg: No space left on device'),Error('磁盘空间不足'),
    Object.assign(Error('quota'),{code:'EDQUOT'}),Error('conversion',{cause:Object.assign(Error(),{code:'ENOSPC'})})]) {
    const calls=[];
    await assert.rejects(encodeWithDecoder(async cuda=>{calls.push(cuda);throw failure},true),e=>e===failure);
    assert.deepEqual(calls,[true]);
  }
});
test('single worker NVENC batches stay within one shot and never merge browser chunks',()=>{
  const chunks=Array.from({length:7},(_,i)=>({a:i*30,b:i*30+30}));
  const plan=[{a:0,b:100},{a:100,b:150},{a:150,b:210,browser:true}];
  assert.deepEqual(pictureChunks(chunks,plan,90),[
    {a:0,b:90},{a:90,b:100},{a:100,b:150},{a:150,b:180},{a:180,b:210},
  ]);
  assert.equal(chunks[0].b,30);
});
test('trimmed contiguous clips split only at cuts inside the selected range',()=>{
  const doc = at=>filmHtml({stage,tracks:[{clips:[
    {id:'a',src:'a.mp4',at:0,time:[1,2.2]},
    {id:'b',src:'b.mp4',at,time:[0.5,2.3]},
  ]}]});
  const plan=picturePlan(doc(1.2),stage,3,30);
  assert.deepEqual(plan,[{src:'a.mp4',a:0,b:36,offset:30},{src:'b.mp4',a:36,b:90,offset:-21}]);
  assert.deepEqual(pictureChunks([{a:15,b:30},{a:30,b:45}],plan),[{a:15,b:30},{a:30,b:36},{a:36,b:45}]);
  assert.equal(picturePlan(doc(1.3),stage,3.1,30),null);
  assert.equal(picturePlan(doc(1.2),stage,3,25),null);
});
const film = filmHtml({stage,tracks:[{clips:[{id:'v',src:'assets/source.mp4',at:0,time:[0,3]}]}]});
test('plain full-stage clip is eligible only with the original size and duration',()=>{
  assert.equal(plainPicture(film,stage,3),'assets/source.mp4');
  assert.equal(plainPicture(film,{w:1280,h:720},3),null);
  assert.equal(plainPicture(film,stage,2),null);
});
test('reject overlay, custom styles, retime, cut, traversal and custom script',()=>{
  for (const changed of [
    film.replace('</section>','<video id="v2" src="b.mp4"></video></section>'),
    film.replace('<video','<video style="opacity:0.5"'),
    film.replace('<video','<video data-speed="0.5"'),
    film.replace('#t=0,','#t=1,'),
    film.replace('assets/','../'),
    film.replace('</body>','<script></script></body>'),
  ]) assert.equal(plainPicture(changed,stage,3),null);
});
test('music, detached sound and clip gain leave picture cuts unchanged',()=>{
  const video={id:'v',src:'素材/镜头 一.mp4',time:[0,3],volume:0.6};
  const music={id:'m',src:'配乐.wav',time:[0,2],at:0.25,volume:0.3};
  const sound={id:'s',src:'另一个.mp4',sound:true,time:[0,1],at:1};
  const make=(tracks)=>filmHtml({stage,tracks});
  const html=make([{clips:[music]},{clips:[video]},{clips:[sound]}]);
  assert.deepEqual(picturePlan(make([{clips:[music]},{clips:[video,sound]}]),stage,3,30),[
    {src:video.src,a:0,b:30,offset:0},{browser:true,a:30,b:60},{src:video.src,a:60,b:90,offset:0},
  ]);
  assert.deepEqual(picturePlan(html,stage,3,30),[{src:video.src,a:0,b:90,offset:0}]);
  assert.equal(picturePlan(html.replace('<audio','<audio style="display:block"'),stage,3,30),null);
  assert.equal(picturePlan(make([{clips:[music]}]),stage,3,30),null);
  assert.deepEqual(picturePlan(make([{clips:[video]},{clips:[{...sound,sound:false}]}]),stage,3,30),
    [{src:video.src,a:0,b:90,offset:0}]);
});

test('opaque inserts hide lower cuts and return to the correct source frame',()=>{
  const insert={id:'insert',src:'top.mp4',at:1,time:[0.5,1.5]};
  const bottom=[{id:'a',src:'one.mp4',time:[0,1.5]},{id:'b',src:'two.mp4',at:1.5,time:[1,2.5]}];
  const plan=clip=>picturePlan(filmHtml({stage,tracks:[{clips:[clip]},{clips:bottom}]}),stage,3,30);
  assert.deepEqual(plan(insert),[
    {src:'one.mp4',a:0,b:30,offset:0},
    {src:'top.mp4',a:30,b:60,offset:-15},
    {src:'two.mp4',a:60,b:90,offset:-15},
  ]);
  assert.equal(plan({...insert,style:'opacity:0.5'}),null);
  for (const effect of [{style:'opacity: 0.5'},{box:{x:80,y:90,w:480,h:270}},{style:'filter: grayscale(1)'}]) {
    assert.deepEqual(plan({...insert,...effect}),[
      {src:'one.mp4',a:0,b:30,offset:0},
      {browser:true,a:30,b:60},
      {src:'two.mp4',a:60,b:90,offset:-15},
    ]);
  }
  assert.equal(plan({...insert,at:1.01}),null);
  assert.equal(picturePlan(filmHtml({stage,tracks:[{clips:[...bottom,insert]}]}),stage,3,30),null);
});
test('constant rates preserve source frame offsets and reject fractional output lengths',()=>{
  const movie=(speed,end=2)=>filmHtml({stage,tracks:[{clips:[
    {id:'a',src:'a.mp4',at:0,time:[0,1]},
    {id:'b',src:'b.mp4',at:1,time:[0,end],speed},
  ]}]});
  for(const speed of [0.5,2,3,4]){
    assert.deepEqual(picturePlan(movie(speed),stage,1+2/speed,30)?.[1],
      {src:'b.mp4',a:30,b:30+60/speed,speed,offset:-30*speed});
  }
  assert.equal(picturePlan(movie(1.5),stage,1+2/1.5,30),null);
  assert.equal(picturePlan(movie(4,1),stage,1.25,30),null);
});
test('shaped fades are composited only at the edges, with original source timing',()=>{
  const make=fade=>picturePlan(filmHtml({stage,tracks:[{clips:[{
    id:'fade',src:'clip.mp4',time:[1,4],overrides:[{fade,curve:[0.5,-0.2]}],
  }]}]}),stage,3,30);
  assert.deepEqual(make([0.25,0.5]),[
    {browser:true,a:0,b:8},{src:'clip.mp4',a:8,b:75,offset:30},{browser:true,a:75,b:90},
  ]);
  assert.equal(make([3,3]),null);
});
test('same-lane overlaps keep the original crossfade and both trimmed offsets',()=>{
  const html=filmHtml({stage,tracks:[{clips:[
    {id:'a',src:'left.mp4',time:[0,2]},
    {id:'b',src:'right.mp4',at:1.5,time:[1,2.5]},
  ]}]});
  assert.deepEqual(picturePlan(html,stage,3,30),[
    {src:'left.mp4',a:0,b:45,offset:0},
    {browser:true,a:45,b:60},
    {src:'right.mp4',a:60,b:90,offset:-15},
  ]);
});
test('two-hour edit resolves late ranges across 2400 cuts',()=>{
  const clips=Array.from({length:2400},(_,i)=>({id:'v'+i,src:'v.mp4',at:i*3,time:[0,3]}));
  const plan=picturePlan(filmHtml({stage,tracks:[{clips}]}),stage,7200,30);
  assert.equal(plan.length,2400);
  const end=7200*30;
  const parts=pictureChunks([{a:end-95,b:end}],plan);
  assert.deepEqual(parts,[{a:end-95,b:end-90},{a:end-90,b:end}]);
  assert.equal(pictureSegment(plan,parts[1]).offset,90-end);
  assert.equal(pictureSegment(plan,{a:end-95,b:end}),null);
});

test('packet grid accepts reordered frames and rejects missing, duplicate and off-grid times',()=>{
  const valid=times=>{
    const grid=frameGrid(25,4);
    for(const time of times) grid.accept(time);
    return grid.complete();
  };
  assert.equal(valid(['0','0.12','0.04','0.08']),true);
  for(const last of ['0','0.081','0.16','N/A','']) assert.equal(valid(['0','0.12','0.04',last]),false);
  assert.equal(valid(['0','0.12','0.04']),false);
});

test('expanded plan keeps 4K box/inset clip direct at 854x480 with even-rounded geometry', () => {
  const st = { w: 1920, h: 1080 }, size = { w: 854, h: 480 };
  const html = filmHtml({ stage: st, tracks: [{ clips: [
    { id: 'v', src: 'assets/4k.mp4', box: { x: 0, y: 0, w: 1920 }, style: 'clip-path: inset(0% 0.24% 11.11% 0%)' },
  ] }] });
  const plan = expandedPicturePlan(html, st, size, 120, 25);
  assert.ok(plan && plan.length === 1 && !plan[0].browser);
  assert.equal(plan[0].src, 'assets/4k.mp4');
  assert.equal(plan[0].a, 0);
  assert.equal(plan[0].b, 3000);
  assert.deepEqual(plan[0]._geomArgs.inset, [0, 0.24, 11.11, 0]);
  const vf = pictureGeomFilter({ at: { x: 0, y: 0, w: 1920, h: 1080 }, inset: plan[0]._geomArgs.inset }, st, size);
  assert.ok(vf.includes('scale=854:480:') && vf.includes('crop=852:427:0:0') && vf.includes('pad=854:480:0:0:color=black'), vf);
  assert.deepEqual(insetClipPercents('clip-path: circle(40%)'), null);
  assert.deepEqual(insetClipPercents(undefined), [0, 0, 0, 0]);
});

test('expanded plan localizes gaps, overlaps and fade edges to merged browser intervals', () => {
  const st = { w: 1920, h: 1080 }, size = { w: 854, h: 480 };
  // gap between two cuts stays local and merged
  const gap = expandedPicturePlan(filmHtml({ stage: st, tracks: [{ clips: [
    { id: 'a', src: 'a.mp4', time: [0, 1] },
    { id: 'b', src: 'b.mp4', at: 2, time: [0, 1] },
  ] }] }), st, size, 3, 25);
  assert.deepEqual(gap.map(({ browser, src, a, b }) => ({ browser: Boolean(browser), src, a, b })), [
    { browser: false, src: 'a.mp4', a: 0, b: 25 },
    { browser: true, src: undefined, a: 25, b: 50 },
    { browser: false, src: 'b.mp4', a: 50, b: 75 },
  ]);
  // overlap on one lane：两层原生叠加（P3），不再交给页面
  const ov = expandedPicturePlan(filmHtml({ stage: st, tracks: [{ clips: [
    { id: 'a', src: 'a.mp4', time: [0, 2] },
    { id: 'b', src: 'b.mp4', at: 1.5, time: [1, 2.5] },
  ] }] }), st, size, 3, 30);
  assert.deepEqual(ov.map(({ browser, src, a, b, layers }) => ({ browser: Boolean(browser), src, a, b, layers: layers?.length ?? 0 })), [
    { browser: false, src: 'a.mp4', a: 0, b: 45, layers: 0 },
    { browser: false, src: undefined, a: 45, b: 60, layers: 2 },
    { browser: false, src: 'b.mp4', a: 60, b: 90, layers: 0 },
  ]);
  // fades no longer fall back to the page: the ends are alpha ramps computed from fadeGain (P4)
  const fd = expandedPicturePlan(filmHtml({ stage: st, tracks: [{ clips: [
    { id: 'f', src: 'f.mp4', time: [0, 3], overrides: [{ fade: [0.25, 0.5] }] },
  ] }] }), st, size, 3, 30);
  assert.ok(!fd.some((p) => p.browser), 'a fading clip stays native');
  assert.equal(fd[0].a, 0);
  assert.equal(fd.at(-1).b, 90);
  assert.ok(fd[0].layers?.[0]?.alpha, 'the first slice ramps alpha in');
  assert.ok(fd.at(-1).layers?.[0]?.alpha, 'the last slice ramps alpha out');
  assert.ok(fd.some((p) => !p.layers?.[0]?.alpha), 'the middle stays fully opaque');
  // non-16:9 output aspect is refused rather than stretched/cropped blindly
  assert.equal(expandedPicturePlan(filmHtml({ stage: st, tracks: [{ clips: [{ id: 'a', src: 'a.mp4', time: [0, 1] }] }] }), st, { w: 640, h: 480 }, 1, 25), null);
});

