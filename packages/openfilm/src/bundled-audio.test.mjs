import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ffmpegPrograms} from './ffmpeg-bin.mjs';

test('audio channel detection works when only the app runtime has ffprobe',async t=>{
  const {dir,ffmpeg}=ffmpegPrograms();
  if (!dir) return t.skip('no local bundled runtime');
  const root=await mkdtemp(join(tmpdir(),'runtime audio-'));
  const file=join(root,'stereo.wav');
  execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','0.1',file]);
  const script='import {audioChannels} from '+JSON.stringify(new URL('./shared.mjs',import.meta.url).href)+';console.log(audioChannels(process.argv[1]))';
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>key.toLowerCase()!=='path'));
  const result=execFileSync(process.execPath,['--input-type=module','-e',script,file],{
    cwd:root,env:{...env,PATH:root,OPENFILM_FFMPEG_DIR:dir},encoding:'utf8',
  });
  assert.equal(result.trim(),'2');
});
