import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {open,opendir,lstat,mkdir,copyFile} from 'node:fs/promises';
import {dirname,join,extname,relative,sep} from 'node:path';
import {recoverMedia} from './hgc-sequence.mjs';
import {motionIdOf} from '../../../packages/openfilm/src/motion-ref.mjs';

export async function fingerprint(path) {
  const file=await open(path,'r');
  try {
    const before=await file.stat({bigint:true});
    if (!before.isFile()) throw Error('素材类型异常');
    const hash=createHash('sha256');
    for await (const bytes of file.createReadStream({autoClose:false,highWaterMark:1024*1024})) hash.update(bytes);
    const after=await file.stat({bigint:true});
    if (before.size!==after.size || before.mtimeNs!==after.mtimeNs) throw Error('计算指纹时素材已变化');
    return {size:Number(after.size),sha:hash.digest('hex')};
  } finally { await file.close(); }
}

export async function identifyMedia(root,data) {
  const records=[];
  const missing=await recoverMedia(root,null,data.get('film.html'),async(src,path)=>{
    records.push({src,...await fingerprint(path)});
  },data);
  return {records,missing};
}

async function ordinary(root,path) {
  let current=root;
  const parts=relative(root,path).split(sep);
  for (const [i,name] of parts.entries()) {
    if (!name || name.startsWith('.')) return false;
    current=join(current,name);
    const stat=await lstat(current).catch(()=>null);
    if (i===parts.length-1) return !!stat?.isFile();
    if (!stat?.isDirectory()) return false;
  }
  return false;
}

// Only search the selected tree for verified content. Never guess by basename.
async function search(root,pending) {
  const wanted=new Map();
  for (const item of pending) {
    const key=item.ext+'|'+item.record.size;
    if (!wanted.has(key)) wanted.set(key,new Map());
    const hashes=wanted.get(key);
    if (!hashes.has(item.record.sha)) hashes.set(item.record.sha,[]);
    hashes.get(item.record.sha).push(item);
  }
  const dirs=[root];
  while (dirs.length && wanted.size) {
    const dir=dirs.pop();
    if (!(await lstat(dir).catch(()=>null))?.isDirectory()) continue;
    const entries=await opendir(dir).catch(()=>null);
    if (!entries) continue;
    for await (const entry of entries) {
      if (!wanted.size) break;
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const path=join(dir,entry.name);
      if (entry.isDirectory()) { dirs.push(path); continue; }
      if (!entry.isFile()) continue;
      const stat=await lstat(path).catch(()=>null);
      if (!stat?.isFile()) continue;
      const key=extname(path).toLowerCase()+'|'+stat.size;
      const hashes=wanted.get(key);
      if (!hashes) continue;
      const match=await fingerprint(path).catch(()=>null);
      if (!match || !hashes.has(match.sha)) continue;
      for (const item of hashes.get(match.sha)) item.from=path;
      hashes.delete(match.sha);
      if (!hashes.size) wanted.delete(key);
    }
  }
}

export async function planMedia(source,data,records,searchMoved,motionRenders) {
  const items=[];
  const handled=new Set();
  const key=path=>process.platform==='win32'?path.toLowerCase():path;
  const addItem=async(src,path)=>{
    if (items.some((i)=>i.src===src)) return;
    const record=records.get(src);
    const target=relative(source,path);
    handled.add(key(path));
    /* 动效成片固定在 assets/motion/<id>.mp4：恢复某版 .bae 时，只有指纹与该版 .bae 已验证渲染一致的文件
       才能落进副本。找不到匹配指纹（或还没记录过指纹）一律进 unresolved 提示重渲，绝不拿当前目录
       另一版的 MP4 冒充这一版。 */
    const mid=motionIdOf(src);
    const baeBytes=mid?data.get('.film/motion/'+mid+'.bae'):undefined;
    if (mid && baeBytes) {
      const baeSha=createHash('sha256').update(baeBytes).digest('hex');
      const expected=motionRenders?.get(baeSha) ?? record ?? null;
      const item={src,target,record:expected,ext:extname(target).toLowerCase(),from:null,mid:true,archived:false};
      if (expected && await ordinary(source,path)) {
        const fp=await fingerprint(path).catch(()=>null);
        if (fp && fp.sha===expected.sha && (!expected.size || fp.size===expected.size)) item.from=path;
      }
      /* 固定名 assets/motion/<id>.mp4 已被新版覆盖时，回工程内部留档 .film/motion-renders/<expected.sha>.mp4 找这一版的字节 */
      if (!item.from && expected?.sha) {
        const archPath=join(source,'.film','motion-renders',String(expected.sha).toLowerCase()+'.mp4');
        const fp=await fingerprint(archPath).catch(()=>null);
        if (fp && fp.sha===expected.sha && (!expected.size || fp.size===expected.size)) {
          item.from=archPath;
          item.archived=true;
        }
      }
      items.push(item);
      return;
    }
    const item={src,target,record,ext:extname(target).toLowerCase(),from:null};
    if (await ordinary(source,path) && (!record || (await fingerprint(path).catch(()=>null))?.sha===record.sha))
      item.from=path;
    items.push(item);
  };
  const unresolved=await recoverMedia(null,source,data.get('film.html'),async(src,path)=>{ await addItem(src,path); });
  /* 兜底保护：film.html 无法被 sourcesOf 解析（自定义页面等）时 recoverMedia 不回调 visit，目录树兜底仍不能原样拷入未核验的新版动效成片 */
  for (const name of data.keys()) {
    const m=/^\.film\/motion\/([^/\\]+)\.bae$/.exec(name);
    if (!m) continue;
    const mp4Rel=`assets/motion/${m[1]}.mp4`;
    if (!items.some((i)=>i.src===mp4Rel)) await addItem(mp4Rel,join(source,'assets','motion',m[1]+'.mp4'));
  }
  if (searchMoved) await search(source,items.filter(i=>i.record && !i.from));
  let bytes=0n;
  for (const item of items) {
    if (item.from) bytes+=(await lstat(item.from,{bigint:true})).size;
  }
  // The normal restore also collects unreferenced assets. Do not count a
  // referenced path twice or bring back an identity mismatch via the tree.
  const include=path=>!handled.has(key(path));
  const assets=join(source,'assets');
  const dirs=[];
  if (!searchMoved) {
    const info=await lstat(assets).catch(error=>{if(error.code!=='ENOENT')throw error;});
    if (info && !info.isDirectory()) throw Error('素材目录为链接或无效目录');
    if (info) dirs.push(assets);
  }
  const collect=dirs.length>0;
  while (dirs.length) {
    const dir=dirs.pop();
    for await (const entry of await opendir(dir)) {
      const file=join(dir,entry.name);
      if (!include(file)) continue;
      const stat=await lstat(file,{bigint:true});
      if (stat.isDirectory()) dirs.push(file);
      else if (stat.isFile()) bytes+=stat.size;
      else throw Error('素材含链接或特殊文件，请先核实来源');
    }
  }
  return {bytes,collect,include,async copy(root){
    for (const {src,target,record,from,archived,mid} of items) {
      if (!from || (!archived && !await ordinary(source,from))) { unresolved.push(src); continue; }
      const out=join(root,target);
      await mkdir(dirname(out),{recursive:true});
      await copyFile(from,out,constants.COPYFILE_EXCL);
      if (record && (await fingerprint(out)).sha!==record.sha) throw Error('恢复时素材内容发生变化 '+src);
      /* 恢复出来的副本也带上这份验证过的成片留档，之后再次恢复早期版本仍能直接拿到 */
      if (mid && record?.sha) {
        const archOut=join(root,'.film','motion-renders',String(record.sha).toLowerCase()+'.mp4');
        await mkdir(dirname(archOut),{recursive:true});
        await copyFile(from,archOut,constants.COPYFILE_EXCL).catch((e)=>{ if(e.code!=='EEXIST') throw e; });
      }
    }
    return unresolved;
  }};
}
