import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { ffmpegPrograms } from './ffmpeg-bin.mjs';
import { conformArgs, conformFilter, conformKey, conformReasons, conformSource, probeStreams } from './compose-conform.mjs';

const run = promisify(execFile);

const good = {
  codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, pix_fmt: 'yuv420p',
  avg_frame_rate: '30/1', field_order: 'progressive', color_space: 'bt709', color_transfer: 'bt709',
  color_primaries: 'bt709', color_range: 'tv', sample_aspect_ratio: '1:1', duration: '2.0',
};
const audio = { codec_type: 'audio', codec_name: 'aac' };

test('已经合格的源片不需要归一', () => {
  assert.deepEqual(conformReasons([good], 30), []);
});

test('每一条拒绝理由都认得出来', () => {
  assert.ok(conformReasons([good, audio], 30).includes('源片带音轨（或多余流）'));
  assert.ok(conformReasons([{ ...good, avg_frame_rate: '2997/100' }], 30).some((r) => r.startsWith('帧率')));
  /* 真实录屏里的 5621760/187427 = 29.9944：对页面路径只差 0.0056，但按帧索引合成一分钟就错位一帧，必须归一 */
  assert.ok(conformReasons([{ ...good, avg_frame_rate: '5621760/187427' }], 30).some((r) => r.startsWith('帧率')));
  assert.ok(conformReasons([{ ...good, color_space: 'unknown', color_transfer: 'unknown', color_primaries: 'unknown' }], 30).includes('色彩未标 bt709'));
  assert.ok(conformReasons([{ ...good, color_range: 'pc' }], 30).includes('range 不是 tv'));
  assert.ok(conformReasons([{ ...good, codec_name: 'hevc' }], 30).includes('编码 hevc'));
  assert.ok(conformReasons([{ ...good, field_order: 'tt' }], 30).includes('隔行 tt'));
  assert.ok(conformReasons([{ ...good, sample_aspect_ratio: '4:3' }], 30).includes('SAR 4:3'));
  assert.ok(conformReasons([{ ...good, pix_fmt: 'yuv420p10le' }], 30).includes('像素格式 yuv420p10le'));
  assert.deepEqual(conformReasons([audio], 30), ['没有视频流']);
  /* 帧率未知时不能当成「合格」 */
  assert.ok(conformReasons([{ ...good, avg_frame_rate: '0/0' }], 30).some((r) => r.startsWith('帧率')));
});

test('滤镜链顺序：解隔行 → 重采样 → 缩放 → SAR → 色彩 → 像素格式', () => {
  const bad = { ...good, field_order: 'tt', color_space: 'unknown', color_transfer: 'unknown', color_primaries: 'unknown', color_range: 'pc' };
  const chain = conformFilter({ fps: 30, w: 1280, h: 720, streams: [bad] }).split(',');
  assert.equal(chain[0], 'yadif=0:-1:0');
  assert.equal(chain[1], 'fps=30');
  assert.ok(chain[2].startsWith('scale=1920:1080'));
  assert.equal(chain[3], 'setsar=1');
  assert.ok(chain.indexOf('setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv')
    < chain.indexOf('scale=out_color_matrix=bt709:out_range=tv'));
  assert.equal(chain.at(-1), 'format=yuv420p');
});

test('色彩本来就对的源片不再插色彩滤镜（少一次色域转换）', () => {
  const chain = conformFilter({ fps: 30, w: 1920, h: 1080, streams: [good] });
  assert.ok(!chain.includes('setparams'));
  assert.ok(!chain.includes('out_color_matrix'));
});

test('尺寸未知时按导出尺寸缩放，不写 setsar', () => {
  const chain = conformFilter({ fps: 25, w: 1280, h: 720, streams: [{ ...good, width: 0, height: 0 }] });
  assert.ok(chain.includes('scale=1280:720:flags=lanczos'));
  assert.ok(!chain.includes('setsar'));
  assert.ok(chain.includes('fps=25'));
});

test('缓存键：同输入稳定，换帧率/尺寸/修改时间就变', () => {
  const size = { w: 1920, h: 1080 };
  const a = conformKey({ source: 'a.mp4', stamp: { mtimeMs: 1, size: 2 }, size, fps: 30 });
  assert.equal(a, conformKey({ source: 'a.mp4', stamp: { mtimeMs: 1, size: 2 }, size, fps: 30 }));
  assert.notEqual(a, conformKey({ source: 'a.mp4', stamp: { mtimeMs: 1, size: 2 }, size, fps: 25 }));
  assert.notEqual(a, conformKey({ source: 'a.mp4', stamp: { mtimeMs: 1, size: 2 }, size: { w: 1280, h: 720 }, fps: 30 }));
  assert.notEqual(a, conformKey({ source: 'a.mp4', stamp: { mtimeMs: 9, size: 2 }, size, fps: 30 }));
  assert.match(a, /^[0-9a-f]{16}-30-1920x1080\.mp4$/);
});

test('归一命令只要视频流、不要音轨，产物 mp4 可逐帧对齐', () => {
  const args = conformArgs({ input: 'in.mp4', output: 'out.mp4', filter: 'fps=30,format=yuv420p' });
  assert.equal(args[args.indexOf('-map') + 1], '0:v:0');
  assert.ok(args.includes('-an'));
  assert.equal(args[args.indexOf('-crf') + 1], '4');
  assert.equal(args[args.indexOf('-pix_fmt') + 1], 'yuv420p');
  assert.equal(args.at(-1), 'out.mp4');
});

test('真跑一次：29.97 帧率 + 音轨的源片，归一成 30 fps、无音轨，第二次走缓存', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'conform-'));
  try {
    const src = join(dir, 'src.mp4');
    await run(ffmpegPrograms().ffmpeg, [
      '-v', 'error', '-nostdin', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=29.97:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src,
    ], { windowsHide: true });
    const size = { w: 320, h: 240 };
    const first = await conformSource(dir, 'src.mp4', { fps: 30, size, cacheDir: join(dir, 'cache') });
    assert.equal(first.conformed, true);
    assert.equal(first.cached, false);
    assert.ok(first.reasons.length > 0);
    const streams = await probeStreams(first.path);
    assert.equal(streams.length, 1);
    assert.equal(streams[0].codec_type, 'video');
    assert.equal(streams[0].pix_fmt, 'yuv420p');
    assert.equal(streams[0].avg_frame_rate, '30/1');
    assert.deepEqual(conformReasons(streams, 30), []);
    const before = (await stat(first.path)).mtimeMs;
    const second = await conformSource(dir, 'src.mp4', { fps: 30, size, cacheDir: join(dir, 'cache') });
    assert.equal(second.cached, true);
    assert.equal((await stat(second.path)).mtimeMs, before);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
