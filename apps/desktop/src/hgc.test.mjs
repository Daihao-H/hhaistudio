import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { saveHgc, inspectHgc, restoreHgc, revisionsHgc } from './hgc.mjs';
import { rename, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { autoVersions, checkpointQueue, projectFiles } from './hgc-auto.mjs';

test('desktop project seeding protects existing files and only forks valid working history', async () => {
  const root = await mkdtemp(join(tmpdir(),'hgc-seed-'));
  const file = join(root,'Project.hgc');
  await writeFile(join(root,'film.html'),'<main>cut</main>');
  assert.equal(await projectFiles.freshCopy(root),false);
  await projectFiles.seed(root);
  assert.equal(await projectFiles.freshCopy(root),true);
  assert.equal((await inspectHgc(file)).revision,1);
  await assert.rejects(projectFiles.seed(root),/already exists/);
  await writeFile(file,'unrelated');
  await assert.rejects(projectFiles.freshCopy(root));
  await assert.rejects(projectFiles.seed(root));
  assert.equal(await readFile(file,'utf8'),'unrelated');
});

test('checkpoint batches edits and drains late changes even during a failed save', async () => {
  const batches=[];
  const q=checkpointQueue(async roots=>{
    batches.push(roots);
    if (batches.length===1) {
      await Promise.resolve();
      q.changed('late');
      throw Error('busy');
    }
  });
  q.changed('a');
  q.changed('a');
  q.changed('b');
  await assert.rejects(q.flush(),AggregateError);
  assert.deepEqual(batches,[['a','b'],['late']]);
});

test('detaching the last watcher flushes edits before the debounce expires', async () => {
  const {createWatchers}=await import('../../../packages/openfilm/studio/server/watch.mjs');
  const root=await fixture();
  const {file}=await saveHgc(root);
  const q=checkpointQueue();
  const watchers=createWatchers({onDetach:q.changed});
  const stop=watchers.subscribe(root,()=>{});
  watchers.subscribe(root,()=>{});
  try {
    await writeFile(join(root,'film.html'),'last edit');
    stop();
    await q.flush();
    assert.equal((await inspectHgc(file)).revision,1);
  } finally { watchers.closeAll(); }
  await q.flush();
  assert.equal((await inspectHgc(file)).revision,2);
  assert.equal((await inspectHgc(file)).changed,false);
});
import { filmHtml } from 'hhai-studio/film-doc';
import { recoverMedia } from './hgc-sequence.mjs';

test('interrupted checkpoint: pin both edits atomically and reject stale choices',async()=>{
  const root=await fixture();
  const timeline=join(root,'film.html');
  const edit=n=>writeFile(timeline,filmHtml({stage:{w:1280,h:720},tracks:[
    {clips:[{id:'video',src:'a.mp4',at:0,time:[0,n]}]}
  ]}));
  await edit(1);
  const {file}=await saveHgc(root);
  await edit(2);
  const previous=await saveHgc(root,true);
  await edit(3);
  const info=await inspectHgc(file);
  assert.deepEqual(info.changes,['时间线']);
  assert.ok(info.recovery);
  const preserve=()=>saveHgc(root,false,false,{recovery:info.recovery});
  await edit(4);
  await assert.rejects(preserve(),/已变化/);
  assert.equal((await revisionsHgc(file)).length,2);
  await edit(3);
  const latest=await preserve();
  assert.equal(latest.revision,3);
  await assert.rejects(preserve(),/已变化/);
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    assert.equal(db.prepare('SELECT count(*) n FROM automatic_revisions').get().n,0);
  } finally {db.close();}
  const copy=await restoreHgc(file,2,previous.digest);
  assert.match(await readFile(join(copy,'film.html'),'utf8'),/#t=0,2/);
  assert.match(await readFile(timeline,'utf8'),/#t=0,3/);
});

test('structured sequence restores only referenced local media and reports missing media',async()=>{
  const root=await fixture();
  const html=filmHtml({stage:{w:1280,h:720},tracks:[{clips:[
    {id:'v1',src:'Media/a.mp4',at:0,time:[0,1]},
    {id:'v2',src:'missing.mp4',at:1,time:[0,1]},
  ]}]});
  await mkdir(join(root,'Media'));
  await writeFile(join(root,'film.html'),html);
  await writeFile(join(root,'Media/a.mp4'),'clip');
  await writeFile(join(root,'Media/b.mp4'),'unrelated');
  const {file}=await saveHgc(root);
  const [revision]=await revisionsHgc(file);
  const report={unresolved:[],structured:false};
  const copy=await restoreHgc(file,1,revision.digest,report);
  assert.equal(report.structured,true);
  assert.deepEqual(report.unresolved,['missing.mp4']);
  assert.equal(await readFile(join(copy,'film.html'),'utf8'),html);
  assert.equal(await readFile(join(copy,'Media/a.mp4'),'utf8'),'clip');
  const destination=await mkdtemp(join(tmpdir(),'HGC 收集 '));
  const collected=await restoreHgc(file,1,revision.digest,report,destination);
  assert.ok(collected.startsWith(join(await realpath(destination),'HGC-v1-')));
  assert.equal(await readFile(join(collected,'Media/a.mp4'),'utf8'),'clip');
  assert.deepEqual(report.unresolved,['missing.mp4']);
  await assert.rejects(restoreHgc(file,1,revision.digest,report,join(root,'Media')),/工程以外/);
  await assert.rejects(readFile(join(copy,'Media/b.mp4')),{code:'ENOENT'});
  const bad=Buffer.from(html.replace('Media/a.mp4','%2e%2e/outside.mp4'));
  assert.ok((await recoverMedia(root,copy,bad)).length);
});
test('alternate media root copies only referenced nested assets and reports gaps',async()=>{
  const root=await fixture(), media=await fixture();
  const html=filmHtml({stage:{w:1280,h:720},tracks:[{clips:[
    {id:'v1',src:'assets/raw/a.mp4',at:0,time:[0,1]},
    {id:'v2',src:'missing.mp4',at:1,time:[0,1]},
  ]}]});
  await writeFile(join(root,'film.html'),html);
  await mkdir(join(media,'assets/raw'),{recursive:true});
  await writeFile(join(media,'assets/raw/a.mp4'),'linked');
  await writeFile(join(media,'assets/raw/b.mp4'),'unrelated');
  const {file}=await saveHgc(root);
  const [revision]=await revisionsHgc(file);
  const report={unresolved:[],structured:false};
  const copy=await restoreHgc(file,1,revision.digest,report,undefined,media);
  assert.equal(await readFile(join(copy,'assets/raw/a.mp4'),'utf8'),'linked');
  await assert.rejects(readFile(join(copy,'assets/raw/b.mp4')),{code:'ENOENT'});
  assert.deepEqual(report.unresolved,['missing.mp4']);
});

test('manual identity survives renames and rejects same-size replacements without rebinding',async()=>{
  const {indexHgcMedia}=await import('./hgc.mjs');
  const root=await fixture(), media=await fixture();
  await writeFile(join(root,'film.html'),filmHtml({stage:{w:1280,h:720},tracks:[{clips:[
    {id:'v1',src:'a.mp4',at:0,time:[0,1]},
    {id:'v2',src:'b.mp4',at:1,time:[0,1]},
  ]}]}));
  await writeFile(join(root,'a.mp4'),'real');
  await writeFile(join(root,'b.mp4'),'lost');
  const saved=await saveHgc(root);
  assert.equal((await indexHgcMedia(saved)).count,2);
  await writeFile(join(root,'a.mp4'),'fake');
  await assert.rejects(indexHgcMedia(saved),/保留原版本/);
  await mkdir(join(media,'新目录'));
  await writeFile(join(media,'新目录/改名.MP4'),'real');
  await writeFile(join(media,'a.mp4'),'fake');
  await writeFile(join(media,'b.mp4'),'fake');
  const report={unresolved:[],structured:false};
  const copy=await restoreHgc(saved.file,1,saved.digest,report,undefined,media);
  assert.deepEqual(report.unresolved,['b.mp4']);
  assert.equal(await readFile(join(copy,'a.mp4'),'utf8'),'real');
  await assert.rejects(readFile(join(copy,'b.mp4')),{code:'ENOENT'});
});

test('indexed assets stay protected through autosave rotation, default restore and another recovery', async()=>{
  const {indexHgcMedia}=await import('./hgc.mjs');
  const root=await fixture();
  const html=filmHtml({stage:{w:1280,h:720},tracks:[{clips:[
    {id:'v1',src:'assets/raw/a.mp4',at:0,time:[0,1]},
    {id:'v2',src:'assets/b.mp4',at:1,time:[0,1]},
  ]}]});
  await writeFile(join(root,'film.html'),html);
  await mkdir(join(root,'assets/raw'),{recursive:true});
  await writeFile(join(root,'assets/raw/a.mp4'),'good');
  await writeFile(join(root,'assets/b.mp4'),'second');
  await writeFile(join(root,'assets/spare.mp4'),'unused');
  const first=await saveHgc(root);
  await indexHgcMedia(first);
  await mkdir(join(root,'.film'),{recursive:true});
  let last;
  for(let i=0;i<33;i++){
    await writeFile(join(root,'.film/markers.json'),JSON.stringify([i]));
    last=await saveHgc(root,true);
  }
  await writeFile(join(root,'assets/raw/a.mp4'),'fake');
  const report={unresolved:[],structured:false};
  const copy=await restoreHgc(first.file,last.revision,last.digest,report);
  assert.deepEqual(report.unresolved,['assets/raw/a.mp4']);
  await assert.rejects(readFile(join(copy,'assets/raw/a.mp4')),{code:'ENOENT'});
  assert.equal(await readFile(join(copy,'assets/b.mp4'),'utf8'),'second');
  assert.equal(await readFile(join(copy,'assets/spare.mp4'),'utf8'),'unused');
  const moved=await fixture();
  await writeFile(join(moved,'renamed.mp4'),'good');
  const repaired=await restoreHgc(join(copy,'Project.hgc'),1,last.digest,report,undefined,moved);
  assert.equal(await readFile(join(repaired,'assets/raw/a.mp4'),'utf8'),'good');
  assert.deepEqual(report.unresolved,['assets/b.mp4']);
  const manual=await saveHgc(root);
  await indexHgcMedia(manual);
  const updated=await restoreHgc(first.file,manual.revision,manual.digest,report);
  assert.deepEqual(report.unresolved,[]);
  assert.equal(await readFile(join(updated,'assets/raw/a.mp4'),'utf8'),'fake');
  await restoreHgc(first.file,1,first.digest,report);
  assert.deepEqual(report.unresolved,['assets/raw/a.mp4']);
});

test('partial recovery keeps latest cuts, restores one independent file and rejects stale selection',async()=>{
  const {compareHgc}=await import('./hgc.mjs');
  const root=await fixture();
  await mkdir(join(root,'.film'),{recursive:true});
  const names=['markers','subtitles','voice-presets','graphic-templates'];
  const write=async version=>{
    await writeFile(join(root,'film.html'),'cut '+version);
    for (const name of names) await writeFile(join(root,'.film',name+'.json'),JSON.stringify({version}));
  };
  await write(1);
  const first=await saveHgc(root);
  await write(2);
  await saveHgc(root);
  const {base,choices,changes}=await compareHgc(first.file,1,first.digest);
  assert.equal(base.id,2);
  assert.equal(choices.length,4);
  assert.ok(changes.includes('时间线已修改'));
  const recover=name=>restoreHgc(first.file,1,first.digest,undefined,undefined,undefined,{base,name});
  await assert.rejects(recover('film.html'),/不支持/);
  for (const {name} of choices) {
    const copy=await recover(name);
    assert.equal(await readFile(join(copy,'film.html'),'utf8'),'cut 2');
    for (const item of choices) {
      assert.equal(JSON.parse(await readFile(join(copy,item.name),'utf8')).version,item.name===name?1:2);
      assert.equal(JSON.parse(await readFile(join(root,item.name),'utf8')).version,2);
    }
    assert.equal((await inspectHgc(join(copy,'Project.hgc'))).changed,false);
  }
  await write(3);
  await saveHgc(root,true);
  await assert.rejects(recover(choices[0].name),/重新比较/);
});

test('HGC3 stores a single native timeline and rejects damaged compressed data before restore',async()=>{
  const root=await fixture();
  const html=filmHtml({stage:{w:1280,h:720},tracks:[{clips:[
    {id:'one',src:'a.mp4',at:0,time:[1,3]},
    {id:'two',src:'b.mp4',at:2,time:[0,1]},
  ]}]});
  await writeFile(join(root,'film.html'),html);
  const saved=await saveHgc(root);
  const db=new DatabaseSync(saved.file);
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,3);
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='sequences'").get().n,0);
    const bytes=Buffer.from(db.prepare('SELECT payload FROM revisions').get().payload);
    assert.equal(bytes.subarray(0,4).toString(),'HGC3');
    const {inflateRawSync}=await import('node:zlib');
    const decoded=JSON.parse(inflateRawSync(bytes.subarray(37)).toString());
    assert.deepEqual(decoded.timeline.tracks[0].clips.map(c=>c.id),['one','two']);
    assert.ok(!decoded.files.some(([name])=>name==='film.html'));
    bytes[bytes.length-1]^=1;
    db.prepare('UPDATE revisions SET payload=?').run(bytes);
  } finally { db.close(); }
  await assert.rejects(inspectHgc(saved.file),/损坏/);
  await assert.rejects(restoreHgc(saved.file,1,saved.digest),/损坏/);
  await assert.rejects(saveHgc(root),/损坏/);
  assert.equal(await readFile(join(root,'film.html'),'utf8'),html);
});

test('HGC2 remains writable without silently converting existing history',async()=>{
  const root=await fixture(),file=join(root,'Project.hgc');
  const original=await readFile(join(root,'film.html'));
  const data=Buffer.from(JSON.stringify([['film.html',original.toString('base64')]]));
  const digest=createHash('sha256').update(data).digest('hex');
  const db=new DatabaseSync(file);
  try {
    db.exec('PRAGMA application_id=0x48474331;PRAGMA user_version=2;CREATE TABLE revisions(id INTEGER PRIMARY KEY,at TEXT,digest TEXT,payload BLOB)');
    db.prepare('INSERT INTO revisions VALUES(1,?,?,?)').run(new Date().toISOString(),digest,data);
  } finally {db.close();}
  assert.equal((await inspectHgc(file)).changed,false);
  const html=filmHtml({stage:{w:1280,h:720},tracks:[{clips:[{id:'a',src:'a.mp4',time:[0,1]}]}]});
  await writeFile(join(root,'film.html'),html);
  const next=await saveHgc(root);
  assert.equal(next.revision,2);
  const check=new DatabaseSync(file,{readOnly:true});
  try {
    assert.equal(check.prepare('PRAGMA user_version').get().user_version,2);
    assert.equal(check.prepare('SELECT count(*) n FROM sequences WHERE exact=1').get().n,1);
  } finally {check.close();}
  const restored=await restoreHgc(file,1,digest);
  assert.ok(original.equals(await readFile(join(restored,'film.html'))));
});

test('custom page retains the exact original bytes',async()=>{
  const root=await fixture();
  const html='<html><body><script>window.custom=1</script></body></html>';
  await writeFile(join(root,'film.html'),html);
  const {file}=await saveHgc(root);
  const [revision]=await revisionsHgc(file);
  const report={unresolved:[],structured:false};
  const copy=await restoreHgc(file,1,revision.digest,report);
  assert.equal(report.structured,false);
  assert.equal(await readFile(join(copy,'film.html'),'utf8'),html);
});
import { applicationMenuTemplate } from './menu.mjs';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hgc-剪辑-'));
  await mkdir(join(root, '.film'));
  await writeFile(join(root, 'film.html'), '<video src="clip.mp4"></video>');
  return root;
}
test('worker skips legacy folders and unchanged edits and keeps project histories separate',async()=>{
  const root=await fixture(),legacy=await fixture(),other=await fixture();
  const {file}=await saveHgc(root);
  const second=await saveHgc(other);
  const check=autoVersions();
  await check([legacy,root,other]);
  await writeFile(join(root,'film.html'),'edited');
  await Promise.all([check([legacy,root,other]),check([root])]);
  await check([legacy,root,other]);
  assert.equal((await inspectHgc(file)).revision,2);
  assert.equal((await inspectHgc(second.file)).revision,1);
  await assert.rejects(readFile(join(legacy,'Project.hgc')),{code:'ENOENT'});
});
test('auto rotation retains original and manually pinned versions',async()=>{
  const root=await fixture();
  const {file}=await saveHgc(root);
  for(let n=1;n<=36;n++){
    await writeFile(join(root,'film.html'),String(n));
    await saveHgc(root,true);
    if(n===2) await saveHgc(root);
  }
  const db=new DatabaseSync(file,{readOnly:true});
  try {
    assert.equal(db.prepare('SELECT count(*) n FROM automatic_revisions').get().n,30);
    assert.equal(db.prepare('SELECT count(*) n FROM revisions').get().n,32);
    assert.deepEqual(db.prepare('SELECT id FROM revisions ORDER BY id LIMIT 3').all().map(x=>x.id),[1,3,8]);
  } finally {db.close();}
});
test('recover previous HGC after missing timeline and damaged newest revision without copying identity', async () => {
  const root = await fixture();
  await mkdir(join(root,'assets'));
  await writeFile(join(root,'assets/音频.wav'), 'media');
  await writeFile(join(root,'.film/id'), 'old');
  await writeFile(join(root,'.film/settings.json'), '{"fps":30}');
  const {file} = await saveHgc(root);
  const film = join(root,'film.html');
  for(let i=2;i<=8;i++){
    await writeFile(film,String(i));
    await saveHgc(root);
  }
  assert.deepEqual((await revisionsHgc(file)).map(r=>r.id),[8,7,6,5,4,3]);
  const rows = await revisionsHgc(file,5);
  assert.deepEqual(rows.map(r=>r.id),[3,2,1]);
  const digest = String(rows[2].digest);
  const first = await restoreHgc(file,1,digest);
  assert.equal(await readFile(film,'utf8'),'8');
  await rename(film,join(root,'moved.html'));
  assert.equal((await inspectHgc(file)).changed,true);
  const db = new DatabaseSync(file);
  db.exec("UPDATE revisions SET digest='changed' WHERE id=8");
  db.close();
  await assert.rejects(inspectHgc(file),/损坏/);
  const second = await restoreHgc(file,1,digest);
  assert.notEqual(first,second);
  assert.equal(await readFile(join(second,'film.html'),'utf8'),'<video src="clip.mp4"></video>');
  assert.equal(await readFile(join(second,'assets/音频.wav'),'utf8'),'media');
  assert.equal(await readFile(join(second,'.film/settings.json'),'utf8'),'{"fps":30}');
  await assert.rejects(readFile(join(second,'.film/id')), {code:'ENOENT'});
  assert.equal((await inspectHgc(join(second,'Project.hgc'))).changed,false);
  await assert.rejects(restoreHgc(file,2,digest),/变化/);
});
test('detached HGC restores into a chosen directory and continues editing independently',async()=>{
  const source=await fixture();
  const film=join(source,'film.html');
  await writeFile(film,'<section>第一版</section>');
  const {file}=await saveHgc(source);
  const detached=join(await mkdtemp(join(tmpdir(),'hgc-detached-')),'独立工程.hgc');
  await writeFile(detached,await readFile(file));
  assert.equal((await inspectHgc(detached)).missingTimeline,true);
  const [revision]=await revisionsHgc(detached);
  const destination=await realpath(await mkdtemp(join(tmpdir(),'hgc-restore-')));
  const copy=await restoreHgc(detached,revision.id,revision.digest,undefined,destination);
  assert.ok(copy.startsWith(join(destination,'HGC-v1-')));
  assert.equal(await readFile(join(copy,'film.html'),'utf8'),'<section>第一版</section>');
  await writeFile(join(copy,'film.html'),'<section>第二版</section>');
  const edited=await saveHgc(copy);
  assert.equal((await inspectHgc(edited.file)).revision,2);
  assert.equal((await inspectHgc(detached)).revision,1);
  assert.equal(await readFile(film,'utf8'),'<section>第一版</section>');
});

test('reject untrusted paths even with matching payload hash',async()=>{
  const {file}=await saveHgc(await fixture());
  const payload=Buffer.from(JSON.stringify([['film.html','YQ=='],['../outside','YQ==']]));
  const digest=createHash('sha256').update(payload).digest('hex');
  const db=new DatabaseSync(file);
  db.prepare('UPDATE revisions SET payload=?,digest=?').run(payload,digest);
  db.close();
  await assert.rejects(restoreHgc(file,1,digest),/清单/);
});
test('HGC round trip, unchanged deduplication and retained revisions', async () => {
  const root = await fixture();
  const { file } = await saveHgc(root);
  assert.deepEqual(await inspectHgc(file), { root, revision: 1, changed: false });
  assert.equal((await saveHgc(root)).revision, 1);
  await writeFile(join(root, '.film/settings.json'), '{"fps":24}');
  assert.equal((await inspectHgc(file)).changed, true);
  assert.equal((await saveHgc(root)).revision, 2);
  await writeFile(join(root, '.film/subtitles.json'), '{}');
  assert.equal((await saveHgc(root)).revision, 3);
  const db = new DatabaseSync(file);
  try {
    const rows = db.prepare('SELECT payload FROM revisions ORDER BY id').all();
    assert.equal(rows.length, 3);
    const parts = JSON.parse(Buffer.from(rows[0].payload).toString());
    assert.deepEqual(Buffer.from(parts[0][1], 'base64'), await readFile(join(root, 'film.html')));
    db.exec("UPDATE revisions SET digest='bad' WHERE id=3");
  } finally { db.close(); }
  await assert.rejects(inspectHgc(file), /损坏/);
});
test('HGC rejects unrelated files and future versions without overwrite', async () => {
  const root = await fixture();
  const file = join(root, 'Project.hgc');
  await writeFile(file, 'unrelated');
  await assert.rejects(saveHgc(root));
  assert.equal(await readFile(file,'utf8'), 'unrelated');
  const other = await fixture();
  const saved = await saveHgc(other);
  const db = new DatabaseSync(saved.file);
  db.exec('PRAGMA user_version=999');
  db.close();
  await assert.rejects(saveHgc(other), /版本/);
  await assert.rejects(inspectHgc(saved.file), /版本/);
});
test('HGC menu routes both actions, retaining folder shortcut', () => {
  const calls = [];
  const menu = applicationMenuTemplate({productName:'HHAIStudio',language:'zh',tabs:{},hgc:x=>calls.push(x)},'win32');
  const items=menu.flatMap(m=>m.submenu || []);
  assert.ok(items.some(i=>i.accelerator==='CmdOrCtrl+O'));
  for(const item of items.filter(i=>i.label?.includes('HGC'))) item.click();
  assert.deepEqual(calls,[false,true]);
});
test('rapid checkpoints keep the latest per interval without rotating manual pins',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1700000010000});
  const root=await fixture();
  const {file}=await saveHgc(root);
  for (let i=1;i<=5;i++) {
    if (i===5) t.mock.timers.tick(30000);
    await writeFile(join(root,'film.html'),String(i));
    await saveHgc(root,true,true);
    if (i===2) await saveHgc(root);
  }
  assert.deepEqual((await revisionsHgc(file)).map(r=>r.id),[6,5,3,1]);
  assert.equal((await inspectHgc(file)).changed,false);
});
test('metadata-only edits, multiple canvases and board removal round-trip without private state',async()=>{
  const root=await fixture();
  const {file}=await saveHgc(root);
  const capture=autoVersions();
  await capture([root]);
  const meta=join(root,'.film');
  await mkdir(join(meta,'canvases'));
  const names=['mix','markers','multicam','voice-presets','graphic-templates','canvas','canvases/c018','canvases/a2'];
  for(const name of names) await writeFile(join(meta,name+'.json'),JSON.stringify({name}));
  await writeFile(join(meta,'id'),'private');
  await writeFile(join(meta,'canvases','extra.backup.json'),'private');
  await capture([root]);
  const [rev]=await revisionsHgc(file);
  assert.equal(rev.id,2);
  await rename(join(meta,'canvases','a2.json'),join(meta,'removed.json'));
  await capture([root]);
  assert.equal((await inspectHgc(file)).revision,3);
  const copy=await restoreHgc(file,rev.id,rev.digest);
  for(const name of names) assert.equal(await readFile(join(copy,'.film',name+'.json'),'utf8'),JSON.stringify({name}));
  for(const name of ['id','canvases/extra.backup.json','removed.json'])
    await assert.rejects(readFile(join(copy,'.film',name)),{code:'ENOENT'});
});
