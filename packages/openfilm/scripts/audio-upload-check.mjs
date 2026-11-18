#!/usr/bin/env node
// @ts-check
/**
 * A walk through the local file layer of an uploaded sample: 校验 → 转码 → 落盘 → 读出 → 删除 → 清理.
 *
 *   node scripts/audio-upload-check.mjs <文件> [--voices <目录>] [--work <目录>] [--keep]
 *
 * It uses a voice folder and a work folder of its own (the ones it is told, else ones under the temp folder), so it
 * never touches the person's own voices. With `--keep` the voice is left where it is, and its folder is printed.
 *
 * Everything it does is printed as it happens, so the run is evidence on its own.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { prepareSample, NORMALIZED, SAMPLE_RULES, transcodeCommand } from '../src/audio-sample.mjs';
import { cleanStaleWorkDirs, cleanWorkDir, makeWorkDir, workDirs } from '../src/audio-work.mjs';
import { deleteVoice, listVoices, readVoice, saveVoice } from '../src/voices.mjs';
import { ffmpegPrograms } from '../src/ffmpeg-bin.mjs';

const argv = process.argv.slice(2);
const argOf = (name, fallback = '') => {
  const at = argv.indexOf(name);
  return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
};
const has = (name) => argv.includes(name);
/** With --keep the voice is left where it is; without it, the script takes its own voice away again. */
const keep = has('--keep');

const file = argv.find((a) => !a.startsWith('--') && argv[argv.indexOf(a) - 1]?.startsWith('--') !== true);
if (!file) {
  console.error('用法：node scripts/audio-upload-check.mjs <音频文件> [--voices <目录>] [--work <目录>] [--keep]');
  process.exit(2);
}

const voicesRoot = resolve(argOf('--voices', join(tmpdir(), 'hhai-audio-check-voices')));
const workRoot = resolve(argOf('--work', join(tmpdir(), 'hhai-audio-check-work')));
mkdirSync(voicesRoot, { recursive: true });
process.env.OPENFILM_VOICES = voicesRoot;
process.env.OPENFILM_AUDIO_WORK = workRoot;

const line = (t = '') => console.log(t);
const step = (t) => line(`\n── ${t} ──`);

line('HHAIStudio · 上传样本本地层自检');
line('='.repeat(64));
line(`样本文件 : ${resolve(file)}`);
line(`音色目录 : ${voicesRoot}`);
line(`工作目录 : ${workRoot}`);
const programs = ffmpegPrograms();
line(`ffmpeg   : ${programs.ffmpeg}${programs.dir ? '' : '（用的是 PATH 上的）'}`);

step('0. 先扫一遍上一次留下的工作目录');
const stale = cleanStaleWorkDirs({ root: workRoot });
line(`  清掉了 ${stale.length} 个残留（主人进程已经不在了的）`);
for (const d of stale) line(`    ${d}`);

const work = makeWorkDir('check', { root: workRoot });
let voiceId = '';
let failed = false;
let rejected = false;
try {
  step('1. 校验（可解码 / 时长 / 声道 / 采样率）');
  const out = join(work, 'reference.wav');
  let made;
  try {
    made = await prepareSample(resolve(file), { out, programs });
  } catch (e) {
    failed = true;
    rejected = true;
    const err = /** @type {{ code?: string, message?: string, action?: string }} */ (e);
    line(`  [拒绝] ${err.message ?? e}`);
    if (err.action) line(`         怎么办：${err.action}`);
    if (err.code) line(`         编号：${err.code}`);
    throw e;
  }
  line(`  [通过] 时长 ${made.duration.toFixed(2)} 秒 · 源 ${made.source.sampleRate} Hz / ${made.source.channels} 声道 / ${made.source.format}`);
  line(`         峰值 ${made.peakDb === null ? '未知' : `${made.peakDb.toFixed(1)} dB`}`);

  step('2. 转码（统一成每个引擎都吃的那一份）');
  line(`  目标 : ${NORMALIZED.sampleRate} Hz · ${NORMALIZED.bitDepth} bit · ${NORMALIZED.channels} 声道 · ${NORMALIZED.container}`);
  line(`  实际 : ${made.sampleRate} Hz · ${made.channels} 声道`);
  line(`  命令 : ${transcodeCommand(resolve(file), out)}`);

  step('3. 落盘（一个音色）');
  const voice = await saveVoice({
    name: `自检音色 ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`,
    reference: made.path,
    duration: made.duration,
    sampleRate: made.sampleRate,
    channels: made.channels,
    source: 'local-clone',
    engine: 'audio.cpp / IndexTTS2（选型未定，这里只记谁做的）',
    model: null,
    params: { sampleRate: made.source.sampleRate, channels: made.source.channels, peakDb: made.peakDb },
    programs,
  });
  voiceId = voice.id;
  line(`  音色 id : ${voice.id}`);
  line(`  目录   : ${voice.folder}`);
  for (const name of ['reference.wav', 'meta.json', 'waveform.png']) {
    const at = join(voice.folder, name);
    line(`    ${name.padEnd(14)} ${existsSync(at) ? `${readFileSync(at).length} B` : '（没有）'}`);
  }

  step('4. 列出来，再读回来');
  const voices = listVoices({ root: voicesRoot });
  line(`  音色数 : ${voices.length}`);
  for (const v of voices) line(`    ${v.id}  ${v.name}  ${v.duration ?? '?'} 秒  ${v.engine ?? '?'}`);
  const back = readVoice(voice.id);
  line(`  读回 : ${back ? `${back.name} / ${back.duration} 秒 / ${back.sampleRate} Hz / 引擎 ${back.engine}` : '读不到！'}`);

  step(keep ? '5. 留下这个音色（--keep）' : '5. 删除这个音色（只删它自己那一个文件夹）');
  if (keep) {
    line(`  留着 : ${voice.folder}`);
  } else {
    const gone = deleteVoice(voice.id);
    line(`  删除 : ${gone ? '成功' : '没有删掉'}`);
    line(`  目录还在 = ${existsSync(join(voicesRoot, voice.id))}`);
    voiceId = '';
  }
} catch (e) {
  failed = true;
  if (!rejected) {
    const err = /** @type {{ message?: string }} */ (e);
    line(`\n  [出错] ${err.message ?? e}`);
  }
} finally {
  /* 中途出错时，自己建的那个音色不能留在目录里当半成品 */
  if (voiceId && !keep) {
    try {
      deleteVoice(voiceId);
      line(`  [清理] 出错前建的那个音色已经删掉 : ${voiceId}`);
      voiceId = '';
    } catch { /* gone */ }
  }
  step('6. 清理工作目录');
  cleanWorkDir(work, { root: workRoot });
  line(`  本次的工作目录已删 : ${!existsSync(work)}（${work}）`);
  const left = workDirs({ root: workRoot });
  line(`  工作目录里别人的/旧的残留 : ${left.length} 个`);
  for (const d of left) line(`    ${d.dir}  主人=${d.owner ?? '无'}  还在跑=${d.running}`);
}

line('');
line('='.repeat(64));
line(failed ? (rejected ? '结论：样本被拒绝（原因见上面）' : '结论：中途出错（原因见上面）') : '结论：走完一遍，样本可用');
if (voiceId) line(`（音色还留着：${voiceId}）`);
process.exit(failed ? 1 : 0);
