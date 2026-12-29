import {readFilmFile,filmHtml} from 'hhai-studio/film-doc';
import {constants} from 'node:fs';
import {copyFile,lstat,mkdir} from 'node:fs/promises';
import {dirname,join,posix} from 'node:path';

export const maxParts=512;
export const maxMotions=64;
/** A motion project's own file: `.film/motion/<id>.bae`, the id lower case ASCII (see motion-store.mjs). */
export function motionPath(name) {
  return name.length<64 && /^\.film\/motion\/[a-z0-9]{1,32}\.bae$/.test(name);
}
export function partPath(name) {
  return name.length<2048 && name.split('/').length<=33 &&
    /^(?:parts\/(?!(?:con|aux|nul|prn|com\d|lpt\d)\/)[\p{L}\p{N}_-]+\/)+film\.html$/iu.test(name);
}

// Resolve against the containing timeline. Never let a nested reference escape
// the project, even if the path is URL-encoded.
export function sourcesOf(name,bytes) {
  const sequence=sequenceOf(bytes);
  if (!sequence) return null;
  return sequence.media.map(src=>{
    if (typeof src!=='string') return '';
    try {
      const path=decodeURIComponent(src.split('#')[0]);
      if (name==='film.html' && !partPath(path)) return src;
      if (!path || path.startsWith('/') || /[\\:]/.test(path)) return src;
      return posix.join(posix.dirname(name),path).replaceAll('%','%25');
    } catch { return src; }
  });
}

// Keep the original byte stream for pages with custom markup or styles.
export function sequenceOf(bytes) {
  try {
    const {doc,problems}=readFilmFile(bytes.toString('utf8'));
    if (!doc || problems.length) return null;
    const sequence=JSON.stringify({version:1,stage:doc.stage,tracks:doc.tracks});
    const media=[...new Set(doc.tracks.flatMap(track=>track.clips.map(c=>c.src)).filter(Boolean))];
    return {sequence,media,exact:materialize(sequence).equals(bytes)};
  } catch { return null; }
}

export function materialize(sequence) {
  const {version,stage,tracks}=JSON.parse(sequence);
  if (version!==1) throw Error('时间线格式不兼容');
  return Buffer.from(filmHtml({stage,tracks}));
}

// Board paths are literal filenames. Do not scan prompts, notes, or other free text.
function linkedMedia(data,unresolved) {
  const paths = new Set();
  const add = path => {
    if (typeof path === 'string' && path) paths.add(path.replaceAll('%','%25'));
  };
  for (const [name,bytes] of data) {
    const multicam = name === '.film/multicam.json';
    if (!multicam && name !== '.film/canvas.json' && !name.startsWith('.film/canvases/')) continue;
    try {
      const doc = JSON.parse(bytes.toString('utf8'));
      if (multicam) {
        for (const group of doc.groups ?? []) {
          for (const angle of group.angles ?? []) add(angle.src);
        }
      } else {
        for (const node of doc.nodes ?? []) {
          add(node.path);
          if (!node.make) continue;
          for (const version of node.versions ?? []) add(version);
          add(node.opts?.mask);
          add(node.opts?.markup);
        }
      }
    } catch { unresolved.push(name); }
  }
  return paths;
}

// Only copy ordinary local media, never scripts, device paths or linked folders.
export async function recoverMedia(source,root,bytes,visit,data = [],assetsAlreadyCopied = true) {
  const unresolved=[];
  const media=[];
  const timelines=new Map([['film.html',bytes]]);
  for (const [name,child] of data) if (partPath(name)) timelines.set(name,child);
  for (const [name,child] of timelines) {
    const sources=sourcesOf(name,child);
    if (!sources) unresolved.push(name==='film.html'?'自定义页面，请手动核对素材':name);
    for (const src of sources ?? []) if (!timelines.has(src)) media.push(src);
  }
  const seen = new Set();
  for (const src of [...media,...linkedMedia(data,unresolved)]) {
    let pieces;
    try { pieces=decodeURIComponent(src).split('/'); }
    catch { unresolved.push(src); continue; }
    if (pieces.some(p=>!p || p.startsWith('.') || /[\\:*?"<>|\x00-\x1f]|[. ]$/.test(p) ||
        /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)) ||
        !/\.(mp4|mov|mkv|webm|avi|m4v|mp3|wav|aac|flac|ogg|opus|m4a|png|jpe?g|webp|gif|bmp|avif|tiff?)$/i.test(src)) {
      unresolved.push(src);
      continue;
    }
    const targetKey=pieces.join('/');
    if (seen.has(targetKey)) continue;
    seen.add(targetKey);
    if (visit && !source) {
      await visit(src,join(root,...pieces));
      continue;
    }
    let from=source;
    try {
      for (let i=0;i<pieces.length;i++) {
        from=join(from,pieces[i]);
        const s=await lstat(from);
        if (i===pieces.length-1 ? !s.isFile() : !s.isDirectory()) throw Error('unavailable');
      }
    } catch { unresolved.push(src); continue; }
    if (visit) {
      await visit(src,from);
      continue;
    }
    if (assetsAlreadyCopied && pieces[0]==='assets') continue;
    const target=join(root,...pieces);
    await mkdir(dirname(target),{recursive:true});
    await copyFile(from,target,constants.COPYFILE_EXCL);
  }
  return unresolved;
}
