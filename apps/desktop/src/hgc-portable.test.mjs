import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rename,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {filmHtml} from 'hhai-studio/film-doc';
import {portableJob} from './hgc-portable.mjs';
import {inspectHgc,exportPortable,restoreHgc,saveHgc} from './hgc.mjs';
import fs from 'node:fs/promises';
import {autoVersions} from './hgc-auto.mjs';

test('另存为写人挑的那个文件：给了目标路径就不再自己建 HGC- 文件夹',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'hgc-save-as-'));
  const root=join(dir,'project');
  await mkdir(root,{recursive:true});
  const html=filmHtml({stage:{w:1280,h:720},tracks:[{clips:[{id:'v1',src:'a.mp4',at:0,time:[0,1]}]}]});
  await writeFile(join(root,'film.html'),html);
  await writeFile(join(root,'a.mp4'),'video');
  const target=join(dir,'另存为.hgc');
  assert.equal(await exportPortable(root,dir,target),target,'返回的就是人挑的那个文件');
  assert.deepEqual((await readdir(dir)).sort(),['project','另存为.hgc'],'没有多出一个 HGC- 目录');
  assert.equal((await inspectHgc(target)).portable,true,'写出来的是便携工程，素材在里面');
  const copy=await portableJob('open',target,dir);
  assert.equal(await readFile(join(copy,'a.mp4'),'utf8'),'video');
});

test('nested cuts travel with their source media and retain independent version history',async()=>{
  const parent=await mkdtemp(join(tmpdir(),'hgc-nested-'));
  const root=join(parent,'project');
  const child='parts/镜头/film.html', nested='parts/镜头/parts/近景/film.html';
  const film=src=>filmHtml({stage:{w:1280,h:720},tracks:[{clips:[{id:'v1',src,at:0,time:[0,1]}]}]});
  await mkdir(join(root,'parts/镜头/parts/近景'),{recursive:true});
  await mkdir(join(root,'parts/unused'));
  await writeFile(join(root,'parts/unused/film.html'),'private');
  await writeFile(join(root,'film.html'),film(child));
  await writeFile(join(root,child),film('parts/近景/film.html'));
  const original=film('../../../../a.mp4');
  await writeFile(join(root,nested),original);
  await writeFile(join(root,'a.mp4'),'video');
  const saved=await saveHgc(root);
  const file=await exportPortable(root,parent);
  const autosave=autoVersions();
  await autosave([root]);
  await autosave([root]);
  await autosave([root]);
  assert.equal((await inspectHgc(saved.file)).revision,1);
  await writeFile(join(root,nested),film('../../../../../outside.mp4'));
  assert.equal((await inspectHgc(saved.file)).changed,true);
  await autosave([root]);
  assert.equal((await inspectHgc(saved.file)).revision,2);
  await assert.rejects(exportPortable(root,parent),/无法完整收集/);
  const {digest}=await inspectHgc(file);
  await rename(root,join(parent,'offline'));
  const restored=await restoreHgc(file,1,digest);
  assert.equal(await readFile(join(restored,nested),'utf8'),original);
  assert.equal(await readFile(join(restored,'a.mp4'),'utf8'),'video');
  assert.deepEqual(await readdir(join(restored,'parts')),['镜头']);
});

test('low capacity blocks portable creation and recovery before creating any destination',async t=>{
  const parent=await mkdtemp(join(tmpdir(),'hgc-capacity-'));
  const source=join(parent,'project'),target=join(parent,'target');
  await mkdir(source);
  await mkdir(target);
  const html=filmHtml({stage:{w:1280,h:720},tracks:[{clips:[
    {id:'v1',src:'a.mp4',at:0,time:[0,1]},
    {id:'v2',src:'a.mp4',at:1,time:[0,1]},
  ]}]});
  await writeFile(join(source,'film.html'),html);
  await writeFile(join(source,'a.mp4'),Buffer.alloc(2**20,47));
  const saved=await saveHgc(source);
  const space=t.mock.method(fs,'statfs',async()=>({bsize:4096n,bavail:128n}));
  const low=error=>error.code==='ENOSPC' && error.message.includes('空间不足');
  await assert.rejects(exportPortable(source,target),low);
  await assert.rejects(restoreHgc(saved.file,1,saved.digest,undefined,target),low);
  await assert.rejects(restoreHgc(saved.file,1,saved.digest,undefined,target,source),low);
  assert.deepEqual(await readdir(target),[]);
  space.mock.mockImplementation(async()=>({bsize:4096n,bavail:384n}));
  await mkdir(join(source,'assets'));
  await writeFile(join(source,'assets','unused.wav'),Buffer.alloc(2**20,21));
  await assert.rejects(restoreHgc(saved.file,1,saved.digest,undefined,target),low);
  const file=await exportPortable(source,parent);
  const info=await inspectHgc(file),original=await readFile(file);
  space.mock.mockImplementation(async()=>({bsize:4096n,bavail:128n}));
  const restore=()=>restoreHgc(file,info.revision,info.digest,undefined,target);
  await assert.rejects(restore(),low);
  assert.deepEqual(await readdir(target),[]);
  assert.ok(original.equals(await readFile(file)));
  space.mock.restore();
  const copy=await restore();
  assert.equal(await readFile(join(copy,'film.html'),'utf8'),html);
  assert.ok((await readFile(join(copy,'a.mp4'))).equals(await readFile(join(source,'a.mp4'))));
});

test('single portable HGC survives relocation, rejects missing and corrupt media',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'便携 HGC '));
  const root=join(folder,'original');
  await mkdir(join(root,'assets'),{recursive:true});
  const html=filmHtml({stage:{w:1280,h:720},tracks:[{clips:[
    {id:'v1',src:'assets/a.mp4',at:0,time:[0,1]},
  ]}]});
  await writeFile(join(root,'film.html'),html);
  await mkdir(join(root,'.film','canvases'),{recursive:true});
  await writeFile(join(root,'.film','mix.json'),'{"master":{"gain":-3}}');
  await writeFile(join(root,'.film','canvases','s1.json'),'{"nodes":[]}');
  await assert.rejects(portableJob('export',root,folder),/无法完整收集/);
  assert.ok(!(await readdir(folder,{recursive:true})).some(name=>name.endsWith('.hgc')));
  const bytes=Buffer.alloc(2350001,42);
  await writeFile(join(root,'assets/a.mp4'),bytes);
  const file=join(folder,'移动.hgc');
  await rename(await portableJob('export',root,folder),file);
  await rename(root,join(folder,'offline'));
  assert.equal((await inspectHgc(file)).portable,true);
  const copy=await portableJob('open',file,folder);
  assert.equal(await readFile(join(copy,'film.html'),'utf8'),html);
  assert.equal(await readFile(join(copy,'.film','mix.json'),'utf8'),'{"master":{"gain":-3}}');
  assert.equal(await readFile(join(copy,'.film','canvases','s1.json'),'utf8'),'{"nodes":[]}');
  assert.ok(bytes.equals(await readFile(join(copy,'assets/a.mp4'))));
  assert.equal((await inspectHgc(join(copy,'Project.hgc'))).changed,false);
  const db=new DatabaseSync(file);
  db.exec('UPDATE media_chunks SET bytes=zeroblob(length(bytes)) WHERE idx=1');
  db.close();
  await assert.rejects(portableJob('open',file,folder),/素材校验失败/);
});
test('board history, masks and camera sources travel once without collecting prose or unrelated files',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'移动剪辑-'));
  const source=join(dir,'source');
  const meta=join(source,'.film');
  await mkdir(join(meta,'canvases'),{recursive:true});
  await mkdir(join(source,'media'));
  await writeFile(join(source,'film.html'),filmHtml({stage:{w:1280,h:720},tracks:[{clips:[
    {id:'a',src:'media/a.mp4',at:0,time:[0,1]},
  ]}]}));
  const refs=['a.mp4','机位 2.mov','100%原图.png','历史.wav','mask.png','注释.png'];
  for(const name of [...refs,'private.jpg']) await writeFile(join(source,'media',name),name);
  await writeFile(join(meta,'canvas.json'),JSON.stringify({nodes:[{path:'media/a.mp4'},{text:'media/private.jpg'}]}));
  await writeFile(join(meta,'canvases','a2.json'),JSON.stringify({nodes:[
    {make:'image',path:'media/100%原图.png',versions:['media/历史.wav','media/100%原图.png'],
     opts:{mask:'media/mask.png',markup:'media/注释.png'},prompt:'media/private.jpg'},
  ]}));
  const camera=src=>writeFile(join(meta,'multicam.json'),JSON.stringify({groups:[{angles:[{src}]}]}));
  await camera('../outside.mov');
  await assert.rejects(portableJob('export',source,dir),/无法完整收集/);
  await camera('media/机位 2.mov');
  const file=await portableJob('export',source,dir);
  assert.equal((await inspectHgc(file)).linkedMedia,true);
  await rename(source,join(dir,'offline'));
  const copy=await portableJob('open',file,dir);
  for(const name of refs) assert.equal(await readFile(join(copy,'media',name),'utf8'),name);
  await assert.rejects(readFile(join(copy,'media','private.jpg')),{code:'ENOENT'});
  const db=new DatabaseSync(file);
  assert.equal(db.prepare('SELECT count(*) n FROM embedded_media').get().n,refs.length);
  db.exec('ALTER TABLE embedded_media DROP COLUMN media_version');
  db.close();
  assert.equal((await inspectHgc(file)).linkedMedia,false);
  const old=await portableJob('open',file,dir);
  assert.equal(await readFile(join(old,'media','a.mp4'),'utf8'),'a.mp4');
});
