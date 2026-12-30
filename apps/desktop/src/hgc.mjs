// HGC compatibility stage. The project directory stays authoritative.
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, open, mkdtemp, mkdir, writeFile, cp, realpath, rename, unlink, rm } from 'node:fs/promises';
import { dirname, join, extname, relative, isAbsolute, sep } from 'node:path';
import { sequenceOf, materialize, sourcesOf, partPath, motionPath, maxParts, maxMotions } from './hgc-sequence.mjs';
import { packMedia, unpackMedia, includesBoards, portableBytes, requireHgcSpace } from './hgc-media.mjs';
import {identifyMedia,planMedia,fingerprint} from './hgc-relink.mjs';
import {encodeSnapshot,decodeSnapshot} from './hgc-codec.mjs';

const files = ['film.html', '.film/settings.json', '.film/subtitles.json',
  '.film/markers.json', '.film/mix.json', '.film/multicam.json',
  '.film/graphic-templates.json', '.film/voice-presets.json', '.film/canvas.json'];
const boardPath = /^\.film\/canvases\/(?!main\.json$)(?!con\.|aux\.|prn\.|nul\.|(?:com|lpt)\d\.)[a-z0-9]{1,32}\.json$/;
const maxBoards = 100;
const limit = 32 * 1024 * 1024;
const hash = (/** @type {Uint8Array} */ b) => createHash('sha256').update(b).digest('hex');

/** @param {string} root */
export async function metadataFiles(root) {
  const meta = await lstat(join(root, '.film')).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (meta && !meta.isDirectory()) throw Error('工程配置目录无效');
  if (!meta) return files;
  const dir = join(root,'.film','canvases');
  const folder = await lstat(dir).catch(e=>{ if (e.code !== 'ENOENT') throw e; });
  const boards = [];
  if (folder) {
    if (!folder.isDirectory()) throw Error('画布目录无效');
    boards.push(...(await readdir(dir)).map(name=>'.film/canvases/'+name)
      .filter(name=>boardPath.test(name)).sort());
    if (boards.length > maxBoards) throw Error('画布数量超出限制');
  }
  return [...files,...boards,...await motionFiles(root)];
}

/** Motion projects kept beside the timeline: `.film/motion/<id>.bae` (motion-store.mjs writes them). */
async function motionFiles(root) {
  const dir = join(root,'.film','motion');
  const folder = await lstat(dir).catch(e=>{ if (e.code !== 'ENOENT') throw e; });
  if (!folder) return [];
  if (!folder.isDirectory()) throw Error('动效目录无效');
  const names = (await readdir(dir)).map(name=>'.film/motion/'+name)
    .filter(name=>motionPath(name)).sort();
  if (names.length > maxMotions) throw Error('动效数量超出限制');
  return names;
}

// Follow only referenced compound timelines, including references to siblings.
// A missing child remains a reported offline link, never a reason to read outside the project.
async function snapshotFiles(root, loaded, watch) {
  const names=await metadataFiles(root);
  const stat=path=>lstat(path).catch(e=>{ if (e.code!=='ENOENT') throw e; });
  const folder=await stat(join(root,'parts'));
  if (!folder?.isDirectory()) return names;
  const pending=new Set(['film.html']);
  let total=0;
  for (const name of pending) {
    if (name!=='film.html') watch?.add(name);
    let path=root;
    for (const dir of name.split('/').slice(0,-1)) {
      path=join(path,dir);
      if (!(await stat(path))?.isDirectory()) { path=null; break; }
    }
    if (!path) continue;
    const file=join(root,name);
    const info=await stat(file);
    if (!info?.isFile()) continue;
    total+=info.size;
    if (info.size>limit || total>limit*3) throw Error('子时间线数据过大');
    const bytes=await readFile(file);
    loaded.set(name,bytes);
    for (const src of sourcesOf(name,bytes) ?? []) {
      if (partPath(src)) pending.add(src);
      if (pending.size>maxParts+1) throw Error('子时间线数量超出限制');
    }
  }
  return [...names,...[...loaded.keys()].filter(partPath).sort()];
}

async function snapshot(root, watch = undefined) {
  const parts = [];
  const loaded=new Map();
  let total = 0;
  for (const name of await snapshotFiles(root,loaded,watch)) {
    const path = join(root, name);
    const info = await lstat(path).catch((e) => {
      if (name === 'film.html' || e.code !== 'ENOENT') throw e;
    });
    if (!info) continue;
    if (!info.isFile() || info.size > limit) throw Error('工程文件异常或过大 ' + name);
    total += info.size;
    if (total > limit*3) throw Error('工程快照数据超过 96 MiB');
    const bytes = loaded.get(name) ?? await readFile(path);
    if (bytes.length !== info.size) throw Error('保存期间文件发生变化 '+name);
    parts.push([name, bytes.toString('base64')]);
  }
  return Buffer.from(JSON.stringify(parts));
}

/** @param {string} file @param {boolean} save */
async function database(file, save, create = save, staging = false) {
  if (extname(file).toLowerCase() !== (staging ? '.partial' : '.hgc')) throw Error('请选择 .hgc 文件');
  const { DatabaseSync } = await import('node:sqlite');
  let fresh = false;
  if (create) {
    try {
      const handle = await open(file, 'wx');
      await handle.close();
      fresh = true;
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error;
    }
  }
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || (!fresh && !stat.size)) throw Error('无效工程文件');
  const db = new DatabaseSync(file, { readOnly: !save, timeout: 1500 });
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    if (fresh) db.exec(`BEGIN IMMEDIATE;
      PRAGMA application_id=0x48474331;
      PRAGMA user_version=3;
      CREATE TABLE revisions(id INTEGER PRIMARY KEY, at TEXT NOT NULL, digest TEXT NOT NULL, payload BLOB NOT NULL) STRICT;
      COMMIT`);
    if (db.prepare('PRAGMA application_id').get()?.application_id !== 0x48474331 ||
        ![2,3].includes(db.prepare('PRAGMA user_version').get()?.user_version) ||
        db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='revisions' AND type='table'").get()?.n !== 1 ||
        db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type IN ('trigger','view')").get()?.n !== 0)
      throw Error('无法识别的 HGC 格式或版本');
    if (save && portable(db)) throw Error('便携工程需先打开为工作副本');
    return db;
  } catch (e) { db.close(); throw e; }
}

/** @param {string} root */
export async function saveHgc(root, automatic = false, rapid = false, {watch, recovery} = {}) {
  const file = join(root, 'Project.hgc');
  if (automatic) {
    const info = await lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
    if (!info) return null;
  }
  const data = await snapshot(root,watch);
  const digest = hash(data);
  const db = await database(file, true, !automatic && !recovery);
  try {
    if (automatic && !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='automatic_revisions'").get()) return null;
    db.exec('BEGIN IMMEDIATE');
    db.exec('CREATE TABLE IF NOT EXISTS automatic_revisions(id INTEGER PRIMARY KEY, digest TEXT NOT NULL) STRICT');
    const version=db.prepare('PRAGMA user_version').get().user_version;
    const last = db.prepare('SELECT id,digest,at FROM revisions ORDER BY id DESC LIMIT 1').get();
    if (recovery) {
      if (!last || last.id!==recovery.id || last.digest!==recovery.base || digest!==recovery.current)
        throw Error('工程或历史版本已变化，请重新打开并核对');
      const previous=db.prepare('SELECT payload FROM revisions WHERE id=? AND length(payload)<=?').get(last.id,limit*5);
      decodeSnapshot(previous?.payload,last.digest,version);
      db.prepare('DELETE FROM automatic_revisions WHERE id=?').run(last.id);
    }
    if (last?.digest === digest) {
      const stored = db.prepare('SELECT payload FROM revisions WHERE id=?').get(last.id)?.payload;
      decodeSnapshot(stored,digest,version);
      if (!automatic) db.prepare('DELETE FROM automatic_revisions WHERE id=?').run(last.id);
    } else {
      const now = new Date();
      const result = db.prepare('INSERT INTO revisions(at,digest,payload) VALUES(?,?,?)').run(now.toISOString(), digest, version===3 ? encodeSnapshot(data) : data);
      // Automatic checkpoints share the last explicitly indexed version. Do not
      // re-read video files or duplicate thousands of rows on every edit.
      if (last && hasIdentities(db)) {
        db.exec('CREATE TABLE IF NOT EXISTS identity_base(revision INTEGER PRIMARY KEY,base INTEGER NOT NULL) STRICT');
        const base=identityBase(db,last.id);
        if (db.prepare('SELECT 1 FROM media_identity WHERE revision=? LIMIT 1').get(base))
          db.prepare('INSERT INTO identity_base VALUES(?,?)').run(result.lastInsertRowid,base);
      }
      if (automatic) {
        // Keep the newest edit in each 30-second window. A manual save removes
        // its automatic marker, so neither pinned nor initial versions rotate here.
        if (rapid && last && Math.floor(Date.parse(String(last.at))/30000) === Math.floor(now.getTime()/30000)) {
          db.prepare('DELETE FROM revisions WHERE id=? AND digest=? AND (id,digest) IN (SELECT id,digest FROM automatic_revisions)').run(last.id,last.digest);
        }
        db.prepare('INSERT INTO automatic_revisions(id,digest) VALUES(?,?)').run(result.lastInsertRowid,digest);
        db.exec(`DELETE FROM revisions WHERE (id,digest) IN
          (SELECT id,digest FROM automatic_revisions ORDER BY id DESC LIMIT -1 OFFSET 30);
          DELETE FROM automatic_revisions WHERE id NOT IN (SELECT id FROM revisions)`);
        if (hasIdentities(db) && last)
          db.exec('DELETE FROM identity_base WHERE revision NOT IN (SELECT id FROM revisions)');
      }
    }
    const revision = db.prepare('SELECT max(id) AS id FROM revisions').get()?.id;
    if (version===2) db.exec('CREATE TABLE IF NOT EXISTS sequences(revision INTEGER PRIMARY KEY, document TEXT NOT NULL, exact INTEGER NOT NULL) STRICT');
    if (automatic && version===2) db.exec('DELETE FROM sequences WHERE revision NOT IN (SELECT id FROM revisions)');
    if (version===2 && !db.prepare('SELECT 1 FROM sequences WHERE revision=?').get(revision)) {
      const sequence=sequenceOf(Buffer.from(JSON.parse(data.toString())[0][1],'base64'));
      if (sequence) db.prepare('INSERT INTO sequences VALUES(?,?,?)').run(revision,sequence.sequence,Number(sequence.exact));
    }
    if (hash(await snapshot(root)) !== digest) throw Error('保存期间工程发生变化，请稍后重试');
    db.exec('COMMIT');
    return { file, revision, digest };
  } finally { db.close(); }
}

/** @param {string} file */
function portable(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='embedded_media'").get();
}

function hasIdentities(db) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='media_identity'").get();
}

function identityBase(db,id) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='identity_base'").get()) return id;
  return db.prepare('SELECT base FROM identity_base WHERE revision=?').get(id)?.base ?? id;
}

export async function indexHgcMedia({file,revision,digest}) {
  const root=dirname(file);
  const bytes=await snapshot(root);
  if (hash(bytes)!==digest) throw Error('快照已保存，工程已变化，请重新保存以记录素材指纹');
  const data=new Map(JSON.parse(bytes.toString()).map(([name,b64])=>[name,Buffer.from(b64,'base64')]));
  const {records,missing}=await identifyMedia(root,data);
  await storeIdentities({file,revision,digest},records);
  return {count:records.length,missing};
}

async function storeIdentities({file,revision,digest},records) {
  const db=await database(file,true);
  try {
    db.exec('BEGIN IMMEDIATE');
    if (db.prepare('SELECT digest FROM revisions WHERE id=?').get(revision)?.digest!==digest)
      throw Error('版本已变化，请重新选择');
    db.exec('CREATE TABLE IF NOT EXISTS media_identity(revision INTEGER,src TEXT,size INTEGER,sha TEXT,PRIMARY KEY(revision,src)) STRICT');
    const read=db.prepare('SELECT sha FROM media_identity WHERE revision=? AND src=?');
    const insert=db.prepare('INSERT INTO media_identity VALUES(?,?,?,?)');
    for (const {src,size,sha} of records) {
      const previous=read.get(revision,src);
      if (previous && previous.sha!==sha) throw Error('素材已替换，保留原版本指纹 '+src);
      if (!previous) insert.run(revision,src,size,sha);
    }
    const base=identityBase(db,revision);
    if (base!==revision) {
      db.prepare('INSERT OR IGNORE INTO media_identity SELECT ?,src,size,sha FROM media_identity WHERE revision=?').run(revision,base);
      db.prepare('DELETE FROM identity_base WHERE revision=?').run(revision);
    }
    db.exec('COMMIT');
  } finally { db.close(); }
}

/**
 * A portable copy: one `.hgc` file with the media packed into it. Without `target` it makes a folder of its own under
 * `parent` (`HGC-xxxxxx/Portable.hgc`); with `target` it writes exactly that file — what 文件 › 另存为 uses, so the
 * person gets the path they picked instead of a folder they did not ask for.
 */
export async function exportPortable(root, parent, target = undefined) {
  const data = await snapshot(root);
  const parts=new Map(JSON.parse(data.toString()).map(([name,value])=>[name,Buffer.from(value,'base64')]));
  await requireHgcSpace(parent,BigInt(data.length)+await portableBytes(root,parts));
  const folder = target ? dirname(target) : await mkdtemp(join(parent,'HGC-'));
  const file = target ?? join(folder,'Portable.hgc');
  const pending = file + '.partial';
  const db = await database(pending,true,true,true);
  try {
    db.exec('BEGIN IMMEDIATE');
    db.prepare('INSERT INTO revisions(at,digest,payload) VALUES(?,?,?)').run(new Date().toISOString(),hash(data),encodeSnapshot(data));
    await packMedia(db,root,parts);
    const hgcPath = join(root,'Project.hgc');
    if (await lstat(hgcPath).catch(() => null)) {
      const sourceDb = await database(hgcPath, false);
      try {
        if (sourceDb.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='motion_render'").get()) {
          const mm = new Map();
          for (const r of sourceDb.prepare('SELECT bae_sha,motion_id,mp4_sha,size FROM motion_render').iterate())
            mm.set(r.bae_sha, { sha: r.mp4_sha, size: r.size, motionId: r.motion_id });
          insertMotionRenders(db, mm);
        }
      } finally { sourceDb.close(); }
    }
    if (!data.equals(await snapshot(root))) throw Error('打包期间工程已修改');
    db.exec('COMMIT');
  } finally { db.close(); }
  await rename(pending,file);
  return file;
}

export async function inspectHgc(file) {
  const root = dirname(file);
  const db = await database(file, false);
  try {
    const row = db.prepare('SELECT id,digest,payload FROM revisions WHERE length(payload) <= ? AND id=(SELECT max(id) FROM revisions)').get(limit * 5);
    const saved=decodeSnapshot(row?.payload,row?.digest,db.prepare('PRAGMA user_version').get().user_version);
    if (portable(db)) return {root,revision:row.id,changed:true,portable:true,linkedMedia:includesBoards(db),digest:row.digest};
    const current = await snapshot(root).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!current) return { root, revision: row.id, changed: true, missingTimeline: true };
    const digest=hash(current);
    if (digest===row.digest) return {root,revision:row.id,changed:false};
    const before=new Map(saved.parts);
    const now=new Map(JSON.parse(current.toString()));
    const changes=new Set();
    for (const name of new Set([...before.keys(),...now.keys()])) {
      if (before.get(name)!==now.get(name))
        changes.add(labels[files.indexOf(name)] ?? (typeof name==='string' && partPath(name)?'子时间线': motionPath(name)?'动效工程':'其他工程数据'));
    }
    const usable=sequenceOf(Buffer.from(now.get('film.html'),'base64'));
    return {root,revision:row.id,changed:true,changes:[...changes],
      ...(usable && file===join(root,'Project.hgc') ? {recovery:{id:row.id,base:row.digest,current:digest}} : {})};
  } finally { db.close(); }
}

/** @param {string} file @param {number} [offset] */
export async function revisionsHgc(file, offset = 0) {
  const db = await database(file, false);
  try {
    return db.prepare('SELECT id,substr(at,1,24) AS at,digest FROM revisions ORDER BY id DESC LIMIT 6 OFFSET ?').all(offset);
  } finally { db.close(); }
}

async function readRevision(file,id,digest) {
  if (!Number.isSafeInteger(id) || id < 1) throw Error('无效版本号');
  const db = await database(file, false);
  let parts;
  let sequence;
  let timeline;
  const identities=new Map();
  const motionRenders=new Map();
  const embedded = portable(db);
  try {
    const row = db.prepare('SELECT payload,digest FROM revisions WHERE id=? AND length(payload)<=?').get(id, limit*5);
    if (!row || row.digest !== digest) throw Error('版本已变化或快照损坏');
    ({parts,timeline}=decodeSnapshot(row.payload,digest,db.prepare('PRAGMA user_version').get().user_version));
    if (!embedded && hasIdentities(db)) {
      for (const item of db.prepare('SELECT src,size,sha FROM media_identity WHERE revision=?').iterate(identityBase(db,id)))
        identities.set(item.src,item);
    }
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='motion_render'").get()) {
      for (const r of db.prepare('SELECT bae_sha,motion_id,mp4_sha,size FROM motion_render').iterate())
        motionRenders.set(r.bae_sha,{sha:r.mp4_sha,size:r.size,motionId:r.motion_id});
    }
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='sequences' AND type='table'").get())
      sequence=db.prepare('SELECT document FROM sequences WHERE revision=? AND exact=1 AND length(document)<=?').get(id,limit)?.document;
  } finally { db.close(); }
  if (!Array.isArray(parts) || parts.length > files.length+maxBoards+maxParts+maxMotions || parts[0]?.[0] !== files[0])
    throw Error('快照结构异常');
  const data = new Map();
  for (const part of parts) {
    if (!Array.isArray(part) || part.length !== 2 || typeof part[0] !== 'string' ||
        (!files.includes(part[0]) && !boardPath.test(part[0]) && !partPath(part[0]) && !motionPath(part[0])) || data.has(part[0]) || typeof part[1] !== 'string')
      throw Error('快照文件清单无效');
    const bytes = Buffer.from(part[1], 'base64');
    if (bytes.length > limit || bytes.toString('base64') !== part[1]) throw Error('快照数据异常');
    data.set(part[0], bytes);
  }
  if (typeof sequence==='string') {
    const reconstructed=materialize(sequence);
    if (!reconstructed.equals(data.get(files[0]))) throw Error('时间线与原始快照不一致');
    data.set(files[0],reconstructed);
  }
  return {data,embedded,identities,motionRenders,structured:!!timeline || typeof sequence==='string'};
}

function ensureMotionRenderTable(db) {
  db.exec('CREATE TABLE IF NOT EXISTS motion_render(bae_sha TEXT PRIMARY KEY, motion_id TEXT NOT NULL, mp4_sha TEXT NOT NULL, size INTEGER NOT NULL, at TEXT NOT NULL) STRICT');
}

function insertMotionRenders(db, map) {
  if (!map || !map.size) return;
  ensureMotionRenderTable(db);
  const stmt = db.prepare('INSERT OR REPLACE INTO motion_render VALUES(?,?,?,?,?)');
  const at = new Date().toISOString();
  for (const [baeSha, r] of map) stmt.run(baeSha, r.motionId ?? '', r.sha, r.size ?? 0, at);
}

/** Internal verified render archive inside the project: `.film/motion-renders/<mp4Sha>.mp4`. */
async function archiveRenderBlob(root, sha, fromPath) {
  const dir = join(root, '.film', 'motion-renders');
  await mkdir(dir, { recursive: true });
  const dest = join(dir, sha.toLowerCase() + '.mp4');
  if (await lstat(dest).catch(() => null)) return dest;
  const tmp = `${dest}.${process.pid}.${Date.now()}.partial`;
  try {
    await writeFile(tmp, await readFile(fromPath), { flag: 'wx' });
    await rename(tmp, dest);
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
  return dest;
}

/** Read a verified blob back out of a portable .hgc's embedded_media / media_chunks. */
function readEmbeddedBlob(db, key, expected) {
  try {
    const row = db.prepare('SELECT size,digest FROM embedded_media WHERE src=? AND length(digest)=64').get(key);
    if (!row || !Number.isSafeInteger(row.size) || row.size < 0) return null;
    const chunks = db.prepare('SELECT idx,bytes FROM media_chunks WHERE src=? ORDER BY idx').all(key);
    const parts = [];
    let size = 0;
    for (let i = 0; i < chunks.length; i += 1) {
      if (chunks[i].idx !== i) return null;
      size += chunks[i].bytes.length;
      if (size > row.size) return null;
      parts.push(chunks[i].bytes);
    }
    const buf = Buffer.concat(parts);
    if (buf.length !== row.size || hash(buf) !== row.digest) return null;
    if (expected && (hash(buf) !== expected.sha || (expected.size && buf.length !== expected.size))) return null;
    return buf;
  } catch { return null; }
}

/** Remember which verified MP4 render belongs to a specific `.film/motion/<id>.bae` content hash, and archive its bytes. */
export async function recordMotionRender(root, { baeSha, motionId, mp4Sha, size, mp4Path }) {
  if (!baeSha || !mp4Sha) return;
  const db = await database(join(root, 'Project.hgc'), true);
  try { insertMotionRenders(db, new Map([[baeSha, { motionId, sha: mp4Sha, size }]])); }
  finally { db.close(); }
  /* 把这一版成片字节留档到工程内部（固定名 assets/motion/<id>.mp4 被后续版本覆盖后，旧版本恢复仍能找到自己的 MP4）。 */
  const src = mp4Path || (motionId ? join(root, 'assets', 'motion', motionId + '.mp4') : '');
  if (src) {
    try {
      const fp = await fingerprint(src);
      if (fp.sha === mp4Sha) await archiveRenderBlob(root, mp4Sha, src);
    } catch { /* 留档失败不推翻已记录映射；恢复时按缺失提示重渲 */ }
  }
}

const labels=['时间线','工程设置','字幕样式','标记','混音','多机位','图形模板','配音预设','画布'];
const independent=new Set(['.film/markers.json','.film/subtitles.json','.film/graphic-templates.json','.film/voice-presets.json']);

// Compare immutable snapshots. Unsaved changes in the editor are never used as a base.
export async function compareHgc(file,id,digest) {
  const [latest]=await revisionsHgc(file);
  if (!latest || latest.id===id) return null;
  const selected=await readRevision(file,id,digest);
  const base=await readRevision(file,latest.id,latest.digest);
  if (base.embedded || selected.embedded) return null;
  const changes=[],choices=[];
  for (const name of new Set([...selected.data.keys(),...base.data.keys()])) {
    const old=selected.data.get(name),current=base.data.get(name);
    if (old && current && old.equals(current)) continue;
    const label=labels[files.indexOf(name)] ?? (partPath(name) ? '子时间线 '+name.slice(6,-10) : '画布文件');
    changes.push(label+(old ? current ? '已修改' : '仅旧版有' : '仅新版有'));
    if (old && independent.has(name)) choices.push({name,label});
  }
  return {base:{id:latest.id,digest:latest.digest},changes:[...new Set(changes)],choices};
}

/** Restore only known data files into a fresh folder. Never execute the archived HTML here.
 * @param {string} file @param {number} id @param {string} digest
 * @param {{unresolved:string[],structured:boolean}} [report] @param {string} [destination]
 * @param {string} [mediaRoot] @param {{base:{id:number,digest:string},name:string}} [partial] */
export async function restoreHgc(file, id, digest, report = { unresolved: [], structured: false }, destination = undefined, mediaRoot = undefined, partial = undefined) {
  let version=await readRevision(file,id,digest);
  if (partial) {
    const {base,name}=partial;
    if (version.embedded || !independent.has(name) || !version.data.has(name)) throw Error('不支持单独恢复此内容');
    const selected=version.data.get(name);
    const [latest]=await revisionsHgc(file);
    if (latest?.id!==base.id || latest.digest!==base.digest) throw Error('最新版本已变化，请重新比较');
    version=await readRevision(file,base.id,base.digest);
    if (version.embedded) throw Error('便携工程不支持局部恢复');
    version.data.set(name,selected);
    const ordered=[...files,...[...version.data.keys()].filter(n=>boardPath.test(n)||partPath(n)||motionPath(n)).sort()];
    const parts=ordered.filter(n=>version.data.has(n)).map(n=>[n,version.data.get(n).toString('base64')]);
    digest=hash(Buffer.from(JSON.stringify(parts)));
  }
  const {data,embedded,identities,motionRenders,structured}=version;
  report.structured=structured;
  const source = dirname(file);
  if (mediaRoot && !(await lstat(mediaRoot)).isDirectory()) throw Error('请选择普通素材目录');
  const parent = destination ? await realpath(destination) : dirname(source);
  if (destination && !embedded) {
    const path = relative(await realpath(source), parent);
    if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep))
      throw Error('请选择当前工程以外的文件夹');
  }
  let minimum=0n;
  const plan=embedded ? null : await planMedia(mediaRoot || source,data,identities,!!mediaRoot,motionRenders);
  if (plan) minimum+=plan.bytes;
  for (const bytes of data.values()) minimum+=BigInt(bytes.length+4*Math.ceil(bytes.length/3));
  if (embedded) {
    const db=await database(file,false);
    try { minimum+=await portableBytes(parent,data,db); }
    finally { db.close(); }
  }
  await requireHgcSpace(parent,minimum);
  const root = await mkdtemp(join(parent, partial ? 'HGC-v'+partial.base.id+'-from-v'+id+'-' : 'HGC-v' + id + '-'));
  try {
    await mkdir(join(root, '.film'));
    if (embedded) {
      const media = await database(file,false);
      try {
        await unpackMedia(media,root,data);
        /* 动效成片防错配：若便携包导出时固定名 MP4 已是另一版，按当前恢复 .bae 的渲染指纹从内部留档 blob 换回。 */
        const htmlText = data.get('film.html')?.toString('utf8') ?? '';
        for (const name of [...data.keys()].filter((n) => motionPath(n))) {
          const id = name.slice('.film/motion/'.length, -'.bae'.length);
          const mp4Rel = `assets/motion/${id}.mp4`;
          if (!htmlText.includes(mp4Rel)) continue;
          const expected = motionRenders?.get(hash(data.get(name))) ?? null;
          if (!expected) continue;
          const outPath = join(root, 'assets', 'motion', id + '.mp4');
          const have = await fingerprint(outPath).catch(() => null);
          if (have && have.sha === expected.sha && (!expected.size || have.size === expected.size)) {
            await archiveRenderBlob(root, expected.sha, outPath).catch(() => {});
            continue;
          }
          const blob = readEmbeddedBlob(media, `.film/motion-renders/${expected.sha.toLowerCase()}.mp4`, expected);
          if (blob) {
            await mkdir(dirname(outPath), { recursive: true });
            const tmpOut = `${outPath}.restore.partial`;
            await writeFile(tmpOut, blob);
            await rename(tmpOut, outPath);
            await archiveRenderBlob(root, expected.sha, outPath).catch(() => {});
          } else {
            await unlink(outPath).catch((e) => { if (e.code !== 'ENOENT') throw e; });
            if (!report.unresolved.includes(mp4Rel)) report.unresolved.push(mp4Rel);
          }
        }
      }
      finally { media.close(); }
    } else if (plan) {
      if (plan.collect) await cp(join(source,'assets'), join(root,'assets'), {
          recursive: true, force: false, errorOnExist: true,
          filter: async path => {
            if (!plan.include(path)) return false;
            const item = await lstat(path);
            if (!item.isDirectory() && !item.isFile()) throw Error('素材含链接或特殊文件，请先核实来源');
            return true;
          },
        });
      report.unresolved=await plan.copy(root);
    }
    if ([...data.keys()].some(name=>boardPath.test(name))) await mkdir(join(root,'.film','canvases'));
    if ([...data.keys()].some(name=>motionPath(name))) await mkdir(join(root,'.film','motion'),{recursive:true});
    for (const [name, bytes] of data) {
      if (partPath(name)) await mkdir(dirname(join(root,name)),{recursive:true});
      if (name !== files[0]) await writeFile(join(root, name), bytes, {flag:'wx'});
    }
    await writeFile(join(root, files[0]), data.get(files[0]), {flag:'wx'});
    const result = await saveHgc(root);
    if (identities.size) await storeIdentities(result,identities.values());
    if (motionRenders?.size) {
      const restoredDb = await database(result.file, true);
      try { insertMotionRenders(restoredDb, motionRenders); } finally { restoredDb.close(); }
    }
    if ((await revisionsHgc(result.file))[0]?.digest !== digest) throw Error('副本回读校验失败');
    return root;
  } catch (e) {
    throw Error('恢复未完成，保留临时副本 ' + root + '。' + String(e));
  }
}
