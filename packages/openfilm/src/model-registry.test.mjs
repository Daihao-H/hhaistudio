// @ts-check
/**
 * The model registry (src/model-registry.mjs), by §9.1's E3-a … E3-f: a folder of models is named by its root and the
 * path inside it, moving it to another computer keeps every model recognised, a missing or half-copied file is said
 * before an engine starts, a root that is gone is skipped, a huge folder's scan is bounded, a relative path cannot climb
 * out, and the build gate refuses an unregistered development path. Made in folders of its own: no `F:\` is needed.
 */
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import {
  discoverLibrary, MAX_SCAN_FILES, forgetIndex, modelPathOf, modelProblem, relPathSafe, scanId, scanModelRoot, scanModels, scanRef,
} from './model-registry.mjs';

const home = mkdtempSync(join(tmpdir(), 'model-index-'));
const before0 = process.env.OPENFILM_HOME;
before(() => { process.env.OPENFILM_HOME = home; forgetIndex(); });
after(() => {
  if (before0 === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = before0;
  forgetIndex();
  rmSync(home, { recursive: true, force: true });
});

/** A folder holding the files named (each one byte, or the text given); the caller removes it. @param {Record<string, string>} files */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'model-root-'));
  for (const [rel, text] of Object.entries(files)) {
    const at = join(root, rel);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  return root;
}

const MUSIC = 'ACE-Step1.5-GGUF/turbo/ace-step-1.5-turbo-q8_0.gguf';
const SFX = 'Stable-Audio-GGUF/stable-audio-3-small-sfx-q8_0.gguf';
const TTS = 'MOSS-TTS-Nano-100M-GGUF/moss-tts-nano-100m-q8_0.gguf';
/** A weight of 100 bytes, so a half copy can be said as "40 of 100". */
const FULL = 'x'.repeat(100);

test('E3-a: one root holds three families; ids carry the folder, not the machine path', () => {
  const root = tree({ [MUSIC]: 'm', [SFX]: 's', [TTS]: 't' });
  try {
    const { entries } = scanModels({ roots: [root] });
    const kinds = new Set(entries.map((one) => one.kind));
    assert.deepEqual([...kinds].sort(), ['music', 'sfx', 'tts']);
    const id = scanId(root, MUSIC);
    assert.ok(id.startsWith('scan:'));
    assert.ok(!id.includes(`${root}${MUSIC}`), 'the id is not the absolute file path');
    assert.deepEqual(scanRef(id), { root, relPath: MUSIC, legacy: false });
    assert.equal(modelPathOf(id)?.abs, join(root, ...MUSIC.split('/')));
    /* the folder moved: the same files under another root are the same relative paths, and each still resolves */
    const moved = mkdtempSync(join(tmpdir(), 'model-root-moved-'));
    try {
      cpSync(root, moved, { recursive: true });
      const again = scanModels({ roots: [moved] }).entries;
      assert.deepEqual(again.map((one) => one.relPath).sort(), [MUSIC, SFX, TTS].sort());
      assert.equal(modelPathOf(scanId(moved, MUSIC))?.abs, join(moved, ...MUSIC.split('/')));
    } finally { rmSync(moved, { recursive: true, force: true }); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('E3-b: a file that is there but shorter than the index says is refused before an engine starts', () => {
  const root = tree({ [SFX]: FULL });
  try {
    scanModelRoot(root, { fresh: true });
    const id = scanId(root, SFX);
    assert.equal(modelProblem(id), null);
    writeFileSync(join(root, ...SFX.split('/')), FULL.slice(0, 40));
    assert.equal(statSync(join(root, ...SFX.split('/'))).size, 40);
    const problem = modelProblem(id);
    assert.equal(problem?.code, 'model-incomplete');
    assert.match(problem?.message ?? '', /不完整/);
    assert.match(problem?.message ?? '', /应为/);
    /* gone: said as missing, with the file's name */
    rmSync(join(root, ...SFX.split('/')));
    assert.equal(modelProblem(id)?.code, 'model-missing');
    assert.match(modelProblem(id)?.message ?? '', /已不在/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('E3-c: a root that is not there is skipped and warned of; the next root is still read', () => {
  const gone = join(tmpdir(), 'model-root-none-such-folder-xyz');
  const root = tree({ [TTS]: 't' });
  try {
    const answer = scanModels({ roots: [gone, root] });
    assert.deepEqual(answer.warnings, [{ root: gone, code: 'root-missing' }]);
    assert.deepEqual(answer.entries.map((one) => one.family), ['moss_tts_nano']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('E3-d: a folder over the file limit is read partially, quickly, and says so', () => {
  /** @type {Record<string, string>} */
  const files = {};
  for (let i = 0; i < 200; i += 1) files[`many/pace_${i}.gguf`] = 'x';
  const root = tree(files);
  try {
    const answer = scanModels({ roots: [root], maxFiles: 40 });
    assert.equal(answer.partial, true);
    assert.ok(answer.entries.length <= 40, `${answer.entries.length} entries`);
    assert.ok(MAX_SCAN_FILES >= 20_000);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('E3-e: a relative path that would climb out is refused, in every shape', () => {  const root = tree({ 'weights/ok.gguf': 'x' });
  try {
    for (const rel of ['../ok.gguf', '..\\ok.gguf', 'weights/../../ok.gguf', 'C:\\Windows\\evil.gguf', '\\\\server\\share\\x.gguf', '']) {
      assert.equal(relPathSafe(rel), false, rel);
      assert.equal(modelPathOf(scanId(root, rel)), null, rel);
    }
    assert.equal(relPathSafe('weights/ok.gguf'), true);
    assert.ok(modelPathOf(scanId(root, 'weights/ok.gguf')));
    /* an absolute path written as a legacy id is still understood (§3.3-4), but never as a relative one */
    const legacy = `scan:${encodeURIComponent(join(root, 'weights', 'ok.gguf'))}`;
    assert.equal(scanRef(legacy)?.legacy, true);
    assert.ok(modelPathOf(legacy));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a voice service install (VoiceLab, IndexTTS 2) is not a folder of models', () => {
  const root = tree({
    'BreezeTTS2_V3/python/python.exe': 'p',
    'BreezeTTS2_V3/app/server/app.py': 'a',
    'BreezeTTS2_V3/app/weights/breeze-tts-2/model.safetensors': 'w',
    'IndexTTS2.0_v4/server.py': 's',
    'IndexTTS2.0_v4/start_server.bat': 'b',
    'IndexTTS2.0_v4/checkpoints/gpt.pth': 'g',
    'IndexTTS2.0_v4/checkpoints/s2mel.pth': 'm',
    'keep/moss-tts-nano-100m-q8_0.gguf': 'k',
  });
  try {
    const { entries } = scanModels({ roots: [root], fresh: true });
    assert.deepEqual(entries.map((one) => one.relPath), ['keep/moss-tts-nano-100m-q8_0.gguf']);
    assert.ok(!entries.some((one) => one.family === 'index_tts2' || one.family === 'breeze_tts'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a version 2 index is dropped, and a service install is never a root of weights', () => {
  const gone = join(tmpdir(), 'model-root-gone-for-index-xyz');
  const root = tree({
    'BreezeTTS2_V3/python/python.exe': 'p',
    'BreezeTTS2_V3/app/server/app.py': 'a',
    'BreezeTTS2_V3/app/weights/breeze-tts-2/model.safetensors': 'w',
  });
  const service = join(root, 'BreezeTTS2_V3');
  /* an entry as version 2 wrote them: a service's own checkpoint, listed as a TTS model called "gpt" */
  /** @param {string} at */
  const entry = (at) => ({ root: at, relPath: 'checkpoints/gpt.pth', family: 'index_tts2', name: 'gpt', quant: null, size: 1, sha256: null, kind: 'tts' });
  writeFileSync(join(home, 'models-index.json'), JSON.stringify({
    version: 2,
    roots: {
      [gone.toLowerCase()]: { mtimeMs: 1, at: 1, partial: false, entries: [entry(gone)] },
      [service.toLowerCase()]: { mtimeMs: 1, at: 1, partial: false, entries: [entry(service)] },
    },
  }));
  try {
    forgetIndex();
    assert.deepEqual(scanModels({ roots: [root], fresh: true }).entries, [], 'the service folder holds no weights of its own');
    assert.deepEqual(scanModels({ roots: [service], fresh: true }).entries, [], 'a service folder is not a root of weights');
    const written = JSON.parse(readFileSync(join(home, 'models-index.json'), 'utf8'));
    assert.equal(written.version, 4, 'the old index was replaced');
    assert.ok(!JSON.stringify(written).includes('"gpt"'), 'no historical checkpoint is kept');
    assert.ok(!(gone.toLowerCase() in written.roots), 'a root that is gone is forgotten');
    assert.ok(!(service.toLowerCase() in written.roots), 'a service folder is never a root');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('library import separates services, skips embedded voices, respects cancellation and limits', async () => {
  const root = tree({[MUSIC]:'m',[SFX]:'s',[TTS]:'t','voice/server.py':'','voice/start_server.bat':'',
    'voice/secret.gguf':'x','ace/acemusic.exe':'','ace/models/gpt.pth':'x','other.onnx':'z'});
  try {
    const result = await discoverLibrary(root);
    assert.equal(result.partial,false);
    assert.deepEqual(result.services.map(s=>s.kind).sort(),['ace','indextts2']);
    assert.equal(result.entries.length,4);
    assert.deepEqual(result.entries.map(e=>e.kind).filter(Boolean).sort(),['music','sfx','tts']);
    assert.equal((await discoverLibrary(root,{limit:1})).partial,true);
    assert.equal(scanModelRoot(root).entries.length,4);
    await assert.rejects(discoverLibrary(root,{signal:AbortSignal.abort()}),{name:'AbortError'});
  } finally { rmSync(root,{recursive:true,force:true}); }
});
test('inventory reads config without enabling unknown weights, reuses samples and invalidates changed copies',async()=>{
  const root=tree({'a/config.json':'{"model_type":"qwen2"}','a/model.gguf':'same','b/model.gguf':'same','c/model.gguf':'diff'});
  try {
    const first=await discoverLibrary(root);
    assert.deepEqual(first.architectures,[{name:'qwen2',dir:'a'}]);
    assert.deepEqual(first.duplicates.map(g=>g.sort()),[['a/model.gguf','b/model.gguf']]);
    assert.ok(first.entries.every(e=>!e.kind));
    assert.equal((await discoverLibrary(root)).reused,3);
    writeFileSync(join(root,'b','model.gguf'),'changed');
    assert.deepEqual((await discoverLibrary(root)).duplicates,[]);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
test('ComfyUI 的图片 / 视频 / 3D 权重按用途分开认（照 Z:\\MX 的实际目录形态，2026-12-23）', () => {
  const root = tree({
    'Ideogram-4.6/diffusion_models/ideogram_4.6_int8_convrot.safetensors': 'i',
    'HHMX/image/vae/flux2-vae_small.safetensors': 'v',
    'video/minimax-h3/diffusion_models/MiniMax-H3-FL2VA-Pruned-Q3_K_M.gguf': 'h',
    'video/minimax-h3/text_encoders/Qwen3vl_32b_h3-Q3_K_M.gguf': 'q',
    '3D/diffusion_models/pixal3d_int8_convrot.safetensors': 'p',
    '3D/mia/bw.pth': 'b',
    '3D/background_removal/birefnet.safetensors': 'r',
  });
  try {
    const kinds = Object.fromEntries(scanModels({ roots: [root], fresh: true }).entries.map((one) => [one.relPath, one.kind]));
    assert.equal(kinds['Ideogram-4.6/diffusion_models/ideogram_4.6_int8_convrot.safetensors'], 'image', 'Ideogram 4.6 是图片权重');
    assert.equal(kinds['HHMX/image/vae/flux2-vae_small.safetensors'], 'image', 'Flux 的 VAE 也归图片');
    assert.equal(kinds['video/minimax-h3/diffusion_models/MiniMax-H3-FL2VA-Pruned-Q3_K_M.gguf'], 'video', 'MiniMax H3 是视频权重');
    assert.equal(kinds['video/minimax-h3/text_encoders/Qwen3vl_32b_h3-Q3_K_M.gguf'], 'video', '它的文本编码器跟着视频走');
    assert.equal(kinds['3D/diffusion_models/pixal3d_int8_convrot.safetensors'], '3d', 'Pixal3D 是 3D 权重');
    assert.equal(kinds['3D/mia/bw.pth'], '3d', '名字认不出的，按 3D 目录算 3D');
    assert.equal(kinds['3D/background_removal/birefnet.safetensors'], 'cutout', 'BiRefNet 是去背景');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('incremental import refreshes nested membership and clears the last stale model across restart',async()=>{
  const root=tree({[MUSIC]:FULL,[TTS]:FULL});
  try {
    const first=await discoverLibrary(root);
    assert.ok(first.readFolders>=4);
    const same=await discoverLibrary(root);
    assert.equal(same.readFolders,0);
    assert.equal(same.reusedFolders,first.readFolders);
    writeFileSync(join(root,MUSIC),'short');
    assert.equal((await discoverLibrary(root)).entries.find(x=>x.relPath===MUSIC).size,5);
    rmSync(join(root,MUSIC));
    const changed=await discoverLibrary(root);
    assert.equal(changed.readFolders,1);
    assert.ok(changed.reusedFolders>=3);
    assert.deepEqual(changed.entries.map(x=>x.relPath),[TTS]);
    rmSync(join(root,TTS));
    assert.equal((await discoverLibrary(root,{limit:1})).partial,true);
    assert.equal(scanModelRoot(root).entries.length,1);
    assert.deepEqual((await discoverLibrary(root)).entries,[]);
    forgetIndex();
    assert.deepEqual(scanModelRoot(root).entries,[]);
  } finally { rmSync(root,{recursive:true,force:true}); }
});
