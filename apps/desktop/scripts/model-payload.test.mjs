import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {stageModels} from './model-payload.mjs';

test('full and split installs produce the same verified offline library',()=>{
  const root=mkdtempSync(join(tmpdir(),'model-payload-'));
  const library=join(root,'library');
  mkdirSync(join(library,'models'),{recursive:true});
  const files=['cutout.onnx','asr.onnx','search.onnx','voice.gguf','runtime.wasm'].map(name=>{
    const path='models/'+name;
    writeFileSync(join(library,path),name);
    return {path,bytes:name.length,sha256:createHash('sha256').update(name).digest('hex')};
  });
  writeFileSync(join(library,'local-models.json'),JSON.stringify({models:[
    {id:'birefnet-lite',files:[files[0]]},{id:'whisper-small',files:[files[1],files[4]]}
  ]}));
  writeFileSync(join(library,'models.json'),JSON.stringify({files:[files[2],files[4]],models:[files[3]]}));
  const stage=join(root,'core'),overlay=join(root,'models'),full=join(root,'full');
  assert.equal(stageModels({library,stage:full}).weights,0);
  assert.equal(stageModels({library,stage,overlay}).weights,4);
  for(const {path} of files){
    const at=join('node_modules','hhai-studio','library',path);
    const split=join(overlay,'resources','app.asar.unpacked',at);
    assert.equal(existsSync(split),!path.endsWith('.wasm'));
    assert.equal(existsSync(join(stage,at)),path.endsWith('.wasm'));
    assert.deepEqual(readFileSync(join(full,at)),readFileSync(existsSync(split)?split:join(stage,at)));
  }
  writeFileSync(join(library,files[0].path),'broken');
  assert.throws(()=>stageModels({library,stage:join(root,'invalid')}),/integrity/);
});
