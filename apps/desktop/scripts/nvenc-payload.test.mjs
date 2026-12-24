import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {stageNvenc} from './nvenc-payload.mjs';

test('standard build stays slim and malformed NVENC options fail before copying',async()=>{
  const root=await mkdtemp(join(tmpdir(),'nvenc-test-'));
  const option='--nvenc-from='+root;
  assert.equal(await stageNvenc([],root,'win32','x64'),false);
  for (const options of [['--nvenc-from'],['--nvenc-from=relative'],[option,option]])
    await assert.rejects(stageNvenc(options,root,'win32','x64'),/Expected one/);
  await assert.rejects(stageNvenc([option],root,'win32','arm64'),/Expected one/);
  assert.deepEqual(await readdir(root),[]);
});

test('unexpected encoder content stops staging',async()=>{
  const root=await mkdtemp(join(tmpdir(),'nvenc-test-'));
  await mkdir(join(root,'bin'));
  await writeFile(join(root,'bin','ffmpeg.exe'),'wrong version');
  await assert.rejects(stageNvenc(['--nvenc-from='+root],root,'win32','x64'),/hash mismatch/);
});
