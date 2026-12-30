import {createHash} from 'node:crypto';
import {mkdir,open} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {recoverMedia} from './hgc-sequence.mjs';
import fs from 'node:fs/promises';

const chunk = 2 ** 20;

// A lower bound, not a reservation. SQLite overhead and other writers can
// still cause ENOSPC after this check, so keep the staged write safeguards.
export async function requireHgcSpace(parent,minimum) {
  const info=await fs.statfs(parent,{bigint:true}).catch(error=>{
    if (!['ENOSYS','ENOTSUP','EOPNOTSUPP'].includes(error.code)) throw error;
  });
  if (!info || info.bsize<=0n || info.bavail<0n) return;
  const free=info.bavail*info.bsize;
  if (free<minimum) {
    const mb=BigInt(chunk);
    throw Object.assign(Error('目标磁盘空间不足，至少需要 '+((minimum+mb-1n)/mb)+' MiB，当前可用 '+(free/mb)+' MiB。请选择其他位置。'),{code:'ENOSPC'});
  }
}

export async function portableBytes(root,data,db=null) {
  let size=0n;
  const query=db?.prepare('SELECT size FROM embedded_media WHERE src=?');
  const missing=await recoverMedia(db ? null : root,root,data.get('film.html'),async(src,path)=>{
    if (query) {
      const bytes=query.get(src)?.size;
      if (!Number.isSafeInteger(bytes) || bytes<0) throw Error('缺少素材 '+src);
      size+=BigInt(bytes);
    } else size+=(await fs.stat(path,{bigint:true})).size;
  },db && !includesBoards(db) ? [] : data);
  if (missing.length) throw Error('无法完整收集素材 '+missing.slice(0,5).join('、'));
  return size;
}

export function includesBoards(db) {
  return !!db.prepare("SELECT 1 FROM pragma_table_info('embedded_media') WHERE name='media_version'").get();
}

export async function packMedia(db,root,data) {
  const html=data.get('film.html');
  db.exec(`CREATE TABLE embedded_media(src TEXT PRIMARY KEY,size INTEGER NOT NULL,digest TEXT NOT NULL,media_version INTEGER NOT NULL DEFAULT 2) STRICT;
    CREATE TABLE media_chunks(src TEXT,idx INTEGER,bytes BLOB NOT NULL,PRIMARY KEY(src,idx)) STRICT`);
  const insert=db.prepare('INSERT INTO media_chunks VALUES(?,?,?)');
  const record=db.prepare('INSERT INTO embedded_media(src,size,digest) VALUES(?,?,?)');
  const missing=await recoverMedia(root,null,html,async(src,path)=>{
    const f=await open(path,'r');
    try {
      const before=await f.stat();
      const hash=createHash('sha256');
      let i=0,size=0;
      for await (const bytes of f.createReadStream({highWaterMark:chunk,autoClose:false})) {
        insert.run(src,i++,bytes);
        hash.update(bytes);
        size+=bytes.length;
      }
      const after=await f.stat();
      if (size!==before.size || after.size!==size || after.mtimeMs!==before.mtimeMs)
        throw Error('素材已变化 '+src);
      record.run(src,size,hash.digest('hex'));
    } finally { await f.close(); }
  },data);
  if (missing.length) throw Error('无法完整收集素材 '+missing.slice(0,5).join('、'));
  /* 内部动效成片留档（.film/motion-renders/<sha>.mp4）：一并打进便携包，恢复早期动效源时能换回它那一版的 MP4。 */
  const archiveDir = join(root, '.film', 'motion-renders');
  const entries = await fs.readdir(archiveDir).catch(() => []);
  for (const name of entries) {
    if (!/^[0-9a-f]{64}\.mp4$/i.test(name)) continue;
    const path = join(archiveDir, name);
    const stat = await fs.lstat(path).catch(() => null);
    if (!stat?.isFile()) continue;
    const key = `.film/motion-renders/${name}`;
    const f = await open(path, 'r');
    try {
      const hash = createHash('sha256');
      let i = 0, size = 0;
      for await (const bytes of f.createReadStream({ highWaterMark: chunk, autoClose: false })) {
        insert.run(key, i++, bytes);
        hash.update(bytes);
        size += bytes.length;
      }
      record.run(key, size, hash.digest('hex'));
    } finally { await f.close(); }
  }
}

export async function unpackMedia(db,root,data) {
  const html=data.get('film.html');
  const query=db.prepare('SELECT size,digest FROM embedded_media WHERE src=? AND length(digest)=64');
  const chunks=db.prepare('SELECT idx,bytes FROM media_chunks WHERE src=? AND length(bytes) BETWEEN 1 AND ? ORDER BY idx');
  const missing=await recoverMedia(null,root,html,async(src,path)=>{
    const row=query.get(src);
    if (!row || !Number.isSafeInteger(row.size) || row.size<0) throw Error('缺少素材 '+src);
    await mkdir(dirname(path),{recursive:true});
    const f=await open(path,'wx');
    try {
      const hash=createHash('sha256');
      let size=0,i=0;
      for (const {idx,bytes} of chunks.iterate(src,chunk)) {
        size+=bytes.length;
        if (idx!==i++ || size>row.size) throw Error('素材分块异常 '+src);
        hash.update(bytes);
        await f.writeFile(bytes);
      }
      if (size!==row.size || hash.digest('hex')!==row.digest) throw Error('素材校验失败 '+src);
    } finally { await f.close(); }
  },includesBoards(db) ? data : []);
  if (missing.length) throw Error('不支持的素材路径');
}
