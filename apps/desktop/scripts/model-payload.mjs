import {createHash} from 'node:crypto';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';

// Keep tokenizers, WASM and runtime glue with the editor. The optional offline
// overlay mirrors installed resources so model lookup and offline mode stay identical.
export function stageModels({library,stage,overlay}) {
  const manifest=name=>JSON.parse(readFileSync(join(library,name),'utf8'));
  const local=manifest('local-models.json').models;
  const common=manifest('models.json');
  const groups=['birefnet-lite','whisper-small'].map(id=>local.find(m=>m.id===id)?.files);
  groups.push(common.files,common.models);
  const seen=new Map();
  let bundled=0, external=0;
  const weights=[];
  for (const files of groups) {
    if (!Array.isArray(files)||!files.length) throw Error('Missing required model manifest entries');
    for (const {path,bytes,sha256} of files) {
      const parts=path.split('/');
      if (parts[0]!=='models'||parts.some(p=>!p||p==='.'||p==='..'||/[\\:]/.test(p))) throw Error('Invalid model path '+path);
      if (seen.has(path)) {
        if(seen.get(path)!==sha256+':'+bytes) throw Error('Conflicting model manifest '+path);
        continue;
      }
      seen.set(path,sha256+':'+bytes);
      const payload=readFileSync(join(library,...parts));
      if(payload.length!==bytes || createHash('sha256').update(payload).digest('hex')!==sha256)
        throw Error('Model integrity check failed '+path);
      const split=overlay && /\.(onnx|gguf)$/i.test(path);
      const base=split?join(overlay,'resources','app.asar.unpacked'):stage;
      const target=join(base,'node_modules','hhai-studio','library',...parts);
      mkdirSync(dirname(target),{recursive:true});
      writeFileSync(target,payload);
      if(split){external+=bytes;weights.push({path,bytes,sha256});}
      else bundled+=bytes;
    }
  }
  if(overlay) writeFileSync(join(overlay,'weights-manifest.json'),JSON.stringify(weights,null,2));
  return {bundled,external,files:seen.size,weights:weights.length};
}
