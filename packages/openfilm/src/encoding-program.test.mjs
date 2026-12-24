import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { encoders, hardwareEncoder, encodingProgram, broken, hardwareOptions } from './encoders.mjs';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { ffmpeg } from './shared.mjs';

test('verified NVENC is scoped by runtime and codec, software jobs retain their own binary', async t => {
  const primary = ffmpegPrograms().ffmpeg;
  const args = hardwareOptions('h264_nvenc', 2000000);
  assert.equal(encodingProgram(args,primary),primary);
  const chip = await hardwareEncoder('h264',await encoders());
  if (chip !== 'h264_nvenc') return t.skip('NVENC unavailable');
  const bin = encodingProgram(args, primary);
  t.diagnostic('primary='+primary+' verified='+bin);
  assert.equal(encodingProgram(args,'other-runtime'),'other-runtime');
  assert.equal(encodingProgram([...args,'-c:v','libx264'],primary),primary);
  assert.equal(encodingProgram(['-c:v','hevc_nvenc'],primary),primary);
  const job = ffmpeg(['-f','lavfi','-i','testsrc2=size=640x360:rate=30','-frames:v','10',...args,'-f','null','-']);
  assert.equal(job.proc.spawnfile,bin);
  await job.done;
  if (primary !== bin) {
    assert.throws(()=>execFileSync(primary,['-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate=30','-frames:v','10',...args,'-f','null','-'],{stdio:'pipe'}),/required nvenc API version/i);
  }
  broken(chip);
  assert.equal(encodingProgram(args,primary),primary);
  assert.equal(await hardwareEncoder('h264',new Set([chip])),null);
});
